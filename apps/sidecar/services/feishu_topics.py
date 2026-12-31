"""Track automatic workflows separately from short-lived inbox text."""

from dataclasses import dataclass, field
from hashlib import sha256
from typing import TYPE_CHECKING

from alder.contracts.feishu import Finding, GroupTrigger, Reason, TaskKind, Windows
from alder.contracts.projects import ProjectRef

from . import feishu_intent as intent
from .feishu import Pending

if TYPE_CHECKING:
    from .feishu_routing import Policy


def _digest(text: str) -> bytes:
    return sha256(text.strip().encode()).digest()


@dataclass
class FollowUp:
    """Only identifiers, duplicate fingerprints and timing survive inbox eviction."""

    chat_id: str
    sender: str
    task: TaskKind
    started: int
    expires: int
    anchors: set[str] = field(default_factory=set)
    seen: set[bytes] = field(default_factory=set)

    @classmethod
    def start(cls, msg: Pending, task: TaskKind, now: int, windows: Windows) -> "FollowUp":
        return cls(msg.chat_id, msg.sender, task, now, now + windows.follow_minutes * 60_000)

    def remember(self, msg: Pending) -> None:
        self.anchors.add(msg.message_id)
        self.seen.add(_digest(msg.text))

    def renew(self, msg: Pending, now: int, windows: Windows) -> None:
        if now >= self.expires:
            return
        self.remember(msg)
        self.expires = min(
            self.started + windows.max_minutes * 60_000,
            now + windows.follow_minutes * 60_000,
        )


@dataclass(frozen=True)
class Candidate:
    session: str
    project: ProjectRef
    topic: intent.Topic
    repeated: bool


@dataclass(frozen=True)
class Options:
    candidates: tuple[Candidate, ...] = ()
    conflict: bool = False

    def associate(self, decision: intent.Supplement, row: Finding) -> Finding:
        if decision.topic > len(self.candidates):
            return row
        item = self.candidates[decision.topic - 1]
        if decision.project is not None and decision.project != item.topic.project:
            return row
        if item.repeated or any(t.quote == decision.evidence for t in item.topic.turns):
            return row.model_copy(update={"reason": Reason.UNCHANGED, "result": "unchanged"})
        return row.model_copy(
            update={
                "session": item.session,
                "project": item.project.project_id,
                "reason": Reason.LINKED,
                "result": "noted",
            }
        )


def _turn(msg: Pending, row: Finding, now: int) -> intent.Turn:
    assert row.offset is not None and row.length
    return intent.Turn(
        from_self=msg.from_self,
        seconds_ago=(now - msg.created) // 1000,
        quote=intent.clean(msg)[row.offset : row.offset + row.length],
    )


def options(p: "Policy", msg: Pending, inbox: tuple[Pending, ...], now: int) -> Options:
    if not p.drives(msg):
        return Options()
    replies = {key for key in (msg.parent, msg.root) if key}
    if not intent.should_analyze(p.query, msg) and not (msg.follow_thread and replies):
        return Options()

    # Cross-sender evidence is allowed. Only Policy.linked can authorize a change.
    active = {
        session: follow
        for session, follow in p.following.items()
        if follow.chat_id == msg.chat_id
        and now < follow.expires
        and (
            msg.direct
            or not replies
            or msg.follow_thread
            or msg.trigger == GroupTrigger.SMART
            or follow.sender == msg.sender
        )
        and (not replies or not replies.isdisjoint(follow.anchors))
    }
    if replies and len(active) != 1:
        return Options(conflict=bool(active))
    if not active:
        return Options()
    by_session: dict[str, list[Pending]] = {}
    context: dict[str, list[Pending]] = {}
    for prior in inbox:
        if (
            prior.seq >= msg.seq
            or prior.chat_id != msg.chat_id
            or not p.drives(prior)
            or msg.created < prior.created
        ):
            continue
        row = p.results.get(prior.seq)
        if not row or not row.session or row.offset is None or not row.length:
            continue
        if row.session not in active or row.reason in (Reason.CANCELLED, Reason.MANUAL):
            continue
        if row.reason == Reason.BACKGROUND and not msg.direct and not replies:
            # For unthreaded group discussion, expose task excerpts only.
            continue
        bucket = context if row.reason == Reason.BACKGROUND else by_session
        bucket.setdefault(row.session, []).append(prior)

    mentions = intent.referenced_projects(p.names, intent.clean(msg))
    candidates: list[Candidate] = []
    for session, follow in active.items():
        link = p.sessions[session]
        if (
            link.ref not in msg.candidates
            or link.ref not in p.grant.projects
            or msg.created < link.latest
        ):
            continue
        history = by_session.get(session, [])
        original_live = bool(history and history[0].seq == link.original_seq)
        if mentions and mentions != [p.scope.projects.index(link.ref) + 1]:
            if replies:
                return Options(conflict=True)
            continue
        # Give the model the request and at most two later contributions. Keep
        # identifiers in the local index. A saved fixed binding discloses no label.
        # If replying to an older turn, retain it alongside the newest one.
        parent = next((m for m in history[1:-1] if m.message_id == msg.parent), None)
        recent = history[:1] + ([parent, history[-1]] if parent else history[1:][-2:])
        topic = intent.Topic(
            reply=bool(replies),
            same_requester=None if msg.direct else follow.sender == msg.sender,
            task=None if original_live else follow.task,
            project=None if msg.bound else msg.candidates.index(link.ref) + 1,
            turns=tuple(_turn(m, p.results[m.seq], msg.created) for m in recent),
            background=tuple(
                _turn(m, p.results[m.seq], msg.created) for m in context.get(session, ())
            )
            or None,
        )
        repeated = _digest(msg.text) in follow.seen
        candidates.append(Candidate(session, link.ref, topic, repeated))
        if len(candidates) > intent.MAX_TOPICS:
            # A truncated set could present an ambiguous match as the only choice.
            # An independent, fully evidenced request can still start a workflow.
            return Options()
    return Options(tuple(candidates))
