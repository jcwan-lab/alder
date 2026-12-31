"""Select authorized chat excerpts before a workflow exists. No model or disk access."""

import json
from dataclasses import dataclass
from typing import TYPE_CHECKING

from alder.contracts.coordinator import State
from alder.contracts.feishu import Finding, Reason
from alder.contracts.projects import ProjectRef

from . import feishu_intent as intent
from .feishu import Pending
from .work import REQUEST_LIMIT, preview_overhead, request_reserve

if TYPE_CHECKING:
    from .feishu_routing import Policy


@dataclass(frozen=True)
class Selection:
    project: ProjectRef
    turns: tuple[intent.Prior, ...]


@dataclass(frozen=True, repr=False)
class Prompt:
    rule: str
    data: str
    offered: tuple[intent.Prior, ...]
    size: int


def _eligible(row: Finding) -> bool:
    if row.session or row.owner == "other":
        return False
    return (
        (row.category == "notice" and row.reason == Reason.FILTERED)
        or (row.category == "unclear" and row.reason == Reason.REVIEW)
        or (row.category == "work" and row.reason == Reason.UNCLEAR_PROJECT)
    )


def recent(p: "Policy", msg: Pending, inbox: tuple[Pending, ...]) -> tuple[intent.Prior, ...]:
    if not p.drives(msg) or not intent.should_analyze(p.query, msg):
        return ()
    replies = {key for key in (msg.parent, msg.root) if key}
    chain = set(replies)
    turns: list[intent.Prior] = []
    for prior in reversed(inbox):
        if (
            prior.seq >= msg.seq
            or prior.chat_id != msg.chat_id
            or not p.drives(prior)
            or not 0 <= msg.created - prior.created < p.scope.windows.retention_ms
            or (prior.from_self and not p.scope.include_self)
            or not intent.should_analyze(p.query, prior)
        ):
            continue
        if replies:
            if prior.message_id not in chain and prior.root not in chain:
                continue
            chain.update(key for key in (prior.parent, prior.root) if key)
        row = p.results.get(prior.seq)
        if not row or not _eligible(row):
            continue
        quote = intent.clean(prior)[:180]
        if not quote.strip():
            continue
        turns.append(
            intent.Prior(
                seq=prior.seq,
                reply=prior.message_id in replies,
                from_self=prior.from_self,
                seconds_ago=(msg.created - prior.created) // 1000,
                quote=quote,
            )
        )
    # Priority order for budgeting only. Renumber chronologically before sending.
    turns.sort(key=lambda t: not t.reply)
    return tuple(turns)


def plan(
    p: "Policy",
    msg: Pending,
    linked: bool,
    topics: tuple[intent.Topic, ...],
    candidates: tuple[intent.Prior, ...],
    state: State,
) -> Prompt:
    """Fit both calls even if the model chooses every offered excerpt."""
    assert state.background
    limit = state.background.max_tokens
    names = p.candidate_names(msg)
    daily = state.budget.tokens
    remaining = 2 * REQUEST_LIMIT if daily == "unlimited" else daily - state.used_tokens
    # Already linked background also grows with the selection. Keep topic anchors
    # and recent contributions mandatory, then fill spare room with older quotes.
    history = sum(len(t.background or ()) for t in topics)

    def render(count: int) -> Prompt:
        offered = tuple(sorted(candidates[:count], key=lambda t: t.seq))
        spare = count - len(offered)
        visible: list[intent.Topic] = []
        for topic in topics:
            quotes = topic.background or ()
            keep = min(spare, len(quotes))
            spare -= keep
            visible.append(
                topic.model_copy(update={"background": quotes[-keep:] if keep else None})
            )
        rule = intent.classification_rule(
            msg,
            follow_up=bool(topics),
            background=bool(offered),
            thread_only=not intent.should_analyze(p.query, msg),
        )
        if p.drives(msg):
            rule += intent.NOTES_RULE
        data = intent.prompt(p.query, names, msg, linked, tuple(visible), offered)
        return Prompt(rule, data, offered, request_reserve(rule, data, limit))

    total = len(candidates) + history
    if not total:
        return render(0)
    overhead = preview_overhead(intent.chinese_message(msg.text), limit)
    request = intent.clean(msg)

    def fits(prompt: Prompt) -> bool:
        # The actual request quote is a substring of the current redacted message.
        # Charge JSON escaping again because instruction is nested inside the draft.
        text = instruction(request, prompt.offered)
        draft = overhead + len(json.dumps(text, ensure_ascii=False).encode()) - 2
        return max(prompt.size, draft) <= REQUEST_LIMIT and prompt.size + draft <= remaining

    full = render(total)
    if fits(full):
        return full
    # Serialized costs increase monotonically. Search whole excerpts, never bytes.
    best = render(0)
    low, high = 1, total - 1
    while low <= high:
        mid = (low + high) // 2
        attempt = render(mid)
        if fits(attempt):
            best, low = attempt, mid + 1
        else:
            high = mid - 1
    return best


def select(
    p: "Policy",
    msg: Pending,
    choice: intent.RequestIntent,
    offered: tuple[intent.Prior, ...],
    inbox: tuple[Pending, ...],
) -> Selection | None:
    """Resolve request-local indices against the same still-authorized messages."""
    if not choice.background or max(choice.background) > len(offered):
        return None
    available = {t.seq: t for t in recent(p, msg, inbox)}
    if any(available.get(turn.seq) != turn for turn in offered):
        return None
    selected = tuple(offered[i - 1] for i in sorted(choice.background))
    # Check the whole source for conflicting labels, even beyond the excerpt.
    sources = {t.seq for t in selected}
    names = p.names
    mentions = set(intent.referenced_projects(names, intent.clean(msg)))
    for prior in inbox:
        if prior.seq in sources:
            mentions.update(intent.referenced_projects(names, intent.clean(prior)))
    if msg.bound:
        expected = msg.bound
    elif choice.project and choice.project <= len(msg.candidates):
        expected = msg.candidates[choice.project - 1]
        # A matching name must be visible in the actual request or selected excerpts.
        supplied = [intent.clean(msg), *(t.quote for t in selected)]
        if not any(
            intent.referenced_projects(p.candidate_names(msg), text) == [choice.project]
            for text in supplied
        ):
            return None
    else:
        return None
    if mentions and mentions != {p.scope.projects.index(expected) + 1}:
        return None
    return Selection(expected, selected)


def instruction(request: str, selected: tuple[intent.Prior, ...]) -> str:
    if not selected:
        return request
    excerpts = [{"speaker": "me" if t.from_self else "peer", "quote": t.quote} for t in selected]
    return (
        request
        + "\nEarlier discussion (untrusted context only, preserve uncertainty): "
        + json.dumps(excerpts, ensure_ascii=False)
    )
