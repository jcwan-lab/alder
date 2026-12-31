"""Event-driven routing. Only the worker calls the model for authorized personal chats."""

import sqlite3
from dataclasses import dataclass, field, replace
from threading import Thread
from typing import TYPE_CHECKING
from uuid import uuid4

from langchain_core.messages import HumanMessage, SystemMessage

from alder.contracts.feishu import (
    Analysis,
    Analyze,
    Assign,
    CreateWorkflow,
    Drive,
    EndAnalysis,
    Finding,
    Inbox,
    LiveRequest,
    MessagePage,
    MessageView,
    PersonalScope,
    Read,
    Reason,
    Request,
    State,
    ValidationIssue,
)
from alder.contracts.model_options import Selection
from alder.contracts.projects import ProjectRef
from alder.contracts.work import Discussion, Origin, Phase, Record, Target
from alder.models.local_chat import ModelUnavailable
from alder.storage.history import PlanConflict

from . import feishu_background as background
from . import feishu_discussion as discussion
from . import feishu_intent as intent
from . import feishu_topics as topics
from .coordinator import Grant, SelectionInvalid, SessionExpired, check_receipt
from .feishu import Pending
from .feishu_refresh import RefreshQueue
from .work import REQUEST_LIMIT, Authorization

if TYPE_CHECKING:
    from .model_sessions import ModelSessions
    from .tasks import TaskService


@dataclass
class LinkedWork:
    ref: ProjectRef
    session: str
    original_seq: int
    latest: int
    deadline: str | None
    event: str
    automatic: bool


@dataclass
class Policy:
    query: Analyze
    scope: PersonalScope
    pool: "ModelSessions"
    grant: Grant
    choice: Selection
    names: tuple[str, ...]
    cursor: int
    start: int
    key: str = field(default_factory=lambda: uuid4().hex)
    # Each value is the last accepted sequence before the chat opted in.
    driven: dict[str, int] = field(default_factory=dict)
    quiet: int = 0
    busy: bool = False
    results: dict[int, Finding] = field(default_factory=dict)
    # Stable reply relationships contain no message text and die with the grant.
    threads: dict[tuple[str, str, str], LinkedWork] = field(default_factory=dict)
    sessions: dict[str, LinkedWork] = field(default_factory=dict)
    following: dict[str, topics.FollowUp] = field(default_factory=dict)

    def candidate_names(self, msg: Pending) -> tuple[str, ...]:
        # The model sees only this chat's choices, numbered in the saved order.
        return tuple(self.names[self.scope.projects.index(ref)] for ref in msg.candidates)

    def linked(self, msg: Pending) -> LinkedWork | None:
        for parent in (msg.parent, msg.root):
            if not parent:
                continue
            link = self.threads.get((msg.chat_id, msg.sender, parent))
            if link and (
                not msg.direct
                or (link.automatic and link.original_seq > self.driven.get(msg.chat_id, msg.seq))
            ):
                return link
        return None

    def drives(self, msg: Pending) -> bool:
        return msg.chat_id in self.driven and msg.seq > self.driven[msg.chat_id]

    def view(self) -> Analysis:
        return Analysis(
            policy=self.key,
            processed=self.cursor - int(self.busy),
            revision=self.grant.revision,
            quiet=self.quiet,
            busy=self.busy,
            findings=tuple(
                row
                for row in reversed(self.results.values())
                if row.reason not in (Reason.LOCAL_FILTER, Reason.FILTERED)
            ),
        )


class Routing:
    def __init__(self, tasks: "TaskService") -> None:
        self.tasks = tasks
        self.coord = tasks.coordinator
        self.active: Policy | None = None
        self.worker: Thread | None = None
        self.refresh = RefreshQueue(tasks)

    def _check(self, policy: Policy) -> None:
        source, _, _ = self.tasks.feishu.inbox()
        if (
            self.tasks._closed
            or self.active is not policy
            or policy.scope is not source
            or self.coord.grant is not policy.grant
        ):
            raise PlanConflict
        _, choice = self.coord._binding(policy.pool, self.coord._defaults(), policy.grant)
        if (
            choice != policy.choice
            or intent.labels(policy.query, self.coord._names(policy.scope.projects)) != policy.names
        ):
            raise PlanConflict

    def permits(self, record: Record, key: str | None = None) -> bool:
        policy = self.active
        if not policy or (key and policy.key != key):
            return False
        self._check(policy)
        link = policy.sessions.get(record.work_session_id)
        if not link or record.project != link.ref:
            return False
        head = self.tasks.work.store.get(link.ref.project_id, link.session)
        return head.phase != Phase.CANCELLED and head.origin == Origin.FEISHU

    def stop(self) -> None:
        self.refresh.clear()
        self.active = None
        work = self.tasks.work
        for run, auth in list(work.auth.items()):
            if auth.policy:
                current = next((r for r in work.store.active() if r.run_id == run), None)
                if current:
                    work.cancel_preview(current)
        self.tasks.feishu.changed.set()

    def _current(self) -> Policy | None:
        if policy := self.active:
            try:
                self._check(policy)
            except (PlanConflict, SelectionInvalid, SessionExpired):
                self.stop()
        return self.active

    def handle(self, pool: "ModelSessions", q: Request) -> State:
        source = self.tasks.feishu
        if not isinstance(q, (Analyze, Assign, EndAnalysis, LiveRequest)):
            state = source.control(q)
        else:
            state = source.control(Read(op="read"))
            if state.phase != "receiving" or q.connection != state.connection:
                raise PlanConflict
        current = self._current()
        if isinstance(q, Analyze):
            scope, seq, _ = source.inbox()
            grant = self.coord.grant
            modes = self.coord._state(pool)
            mode = modes.background
            if (
                current
                or not self.tasks._store.persistent
                or not scope
                or scope != q.scope
                or not grant
                or not mode
                or modes.status != "ready"
                or grant.revision != q.revision
                or (mode.endpoint, mode.model) != (q.endpoint, q.model)
                or not all(ref in grant.projects for ref in scope.projects)
            ):
                raise PlanConflict
            _, choice = self.coord._binding(pool, modes, grant)
            names = intent.labels(q, self.coord._names(scope.projects))
            self.active = Policy(
                q,
                scope,
                pool,
                grant,
                choice,
                names,
                seq,
                seq,
                driven={chat: seq for chat in q.driven},
            )
            if not self.worker:
                self.worker = Thread(target=self._run, name="alder-feishu", daemon=True)
                self.worker.start()
            source.changed.set()
        elif isinstance(q, (Assign, EndAnalysis, LiveRequest)):
            if not current or current.key != q.policy:
                raise PlanConflict
            if isinstance(q, EndAnalysis):
                self.stop()
            elif isinstance(q, Drive):
                if not any(r.chat_id == q.chat_id for r in current.scope.routes):
                    raise PlanConflict
                if q.enabled:
                    current.driven.setdefault(q.chat_id, state.accepted)
                else:
                    current.driven.pop(q.chat_id, None)
                    self.refresh.clear(q.chat_id)
                    current.following = {
                        key: item
                        for key, item in current.following.items()
                        if item.chat_id != q.chat_id
                    }
            elif isinstance(q, Inbox):
                state = state.model_copy(update={"messages": self._page(current, q.before)})
            elif isinstance(q, CreateWorkflow):
                self._manual(current, q)
            elif isinstance(q, Assign):
                self._assign(current, q)
            else:
                raise PlanConflict
        return state.model_copy(update={"analysis": self.active.view() if self.active else None})

    @staticmethod
    def _can_create(row: Finding, msg: Pending) -> bool:
        return (
            not row.session
            and row.reason
            not in (
                Reason.BLOCKED,
                Reason.STALE,
                Reason.EXHAUSTED,
                Reason.LINKED,
            )
            and not intent.blocked(msg.text)
        )

    def _page(self, p: Policy, before: int) -> MessagePage:
        routes = {r.chat_id: i for i, r in enumerate(p.scope.routes)}
        messages = [
            m
            for m in reversed(self.tasks.feishu.inbox()[2])
            if m.seq > p.start and (not before or m.seq < before)
        ]
        rows: list[MessageView] = []
        for msg in messages[:6]:
            row = p.results.get(msg.seq)
            evidence = None
            if row and row.offset is not None and row.length:
                evidence = intent.clean(msg)[row.offset : row.offset + row.length]
            reason = (
                row.reason if row else (Reason.ANALYZING if msg.seq == p.cursor else Reason.QUEUED)
            )
            rows.append(
                MessageView(
                    seq=msg.seq,
                    route=routes[msg.chat_id],
                    event=msg.event,
                    created=msg.created,
                    from_self=msg.from_self,
                    sender_name=msg.sender_name,
                    text=msg.text,
                    mention=msg.mention,
                    evidence=evidence,
                    explanation=row.explanation if evidence and row else None,
                    category=row.category
                    if row and (evidence or reason == Reason.FILTERED)
                    else None,
                    owner=row.owner if row else "unknown",
                    task=row.task if row else "general",
                    project=row.project if row else None,
                    session=row.session if row else None,
                    reason=reason,
                    validation=row.validation if row and reason == Reason.INVALID else None,
                    manual=bool(row and self._can_create(row, msg)),
                )
            )
        return MessagePage(rows=tuple(rows), before=rows[-1].seq if len(messages) > 6 else None)

    def _manual(self, p: Policy, q: CreateWorkflow) -> None:
        # One explicit request, original in-memory message only. Never accept UI text.
        msg = next(
            (
                m
                for m in self.tasks.feishu.inbox()[2]
                if m.event == q.event and m.chat_id == q.chat_id
            ),
            None,
        )
        if not msg:
            raise PlanConflict
        row = p.results.get(msg.seq)
        ref = next((r for r in msg.candidates if r.project_id == q.project_id), None)
        if not row or not ref or not self._can_create(row, msg):
            raise PlanConflict
        p.results[msg.seq] = self._prepare(p, msg, row, ref, manual=True)

    def _run(self) -> None:
        changed = self.tasks.feishu.changed
        delay: float | None = None
        while True:
            changed.wait(delay)
            delay = None
            changed.clear()
            with self.tasks._lock:
                if self.tasks._closed:
                    return
                policy = self._current()
                if not policy:
                    continue
                _, _, items = self.tasks.feishu.inbox()
                live = {m.seq for m in items}
                policy.results = {k: v for k, v in policy.results.items() if k in live}
                msg = next((m for m in items if m.seq > policy.cursor), None)
                del items
                delay = self.refresh.dispatch(policy, backlog=msg is not None)
                if not msg:
                    continue
                if msg.seq != policy.cursor + 1:
                    self.stop()
                    continue
                policy.cursor = msg.seq
                policy.busy = True
            try:
                self._process(policy, msg)
            except discussion.UnverifiedNote:
                with self.tasks._lock:
                    if self.active is policy:
                        policy.results[msg.seq] = Finding(
                            event=msg.event,
                            created=msg.created,
                            category="unclear",
                            reason=Reason.INVALID,
                            result="invalid",
                            validation=ValidationIssue.NOTES,
                        )
            except (
                PlanConflict,
                SelectionInvalid,
                SessionExpired,
                ModelUnavailable,
                ValueError,
                sqlite3.Error,
            ):
                with self.tasks._lock:
                    if self.active is policy:
                        policy.results[msg.seq] = Finding(
                            event=msg.event,
                            reason=Reason.FAILED,
                            created=msg.created,
                            category="unclear",
                            result="failed",
                        )
            finally:
                with self.tasks._lock:
                    if self.active is policy:
                        if msg.seq not in policy.results:
                            self.stop()
                        else:
                            try:
                                self.tasks.feishu.complete(msg)
                            except sqlite3.Error:
                                self.stop()
                    policy.busy = False
                del msg
                changed.set()

    def _options(self, p: Policy, msg: Pending) -> topics.Options:
        now = self.tasks.feishu.now_ms()
        p.following = {k: f for k, f in p.following.items() if now < f.expires}
        options = topics.options(p, msg, self.tasks.feishu.inbox()[2], now)
        candidates: list[topics.Candidate] = []
        for item in options.candidates:
            head = self.tasks.work.store.get(item.project.project_id, item.session)
            if (
                head.origin != Origin.FEISHU
                or head.project != item.project
                or head.phase == Phase.CANCELLED
            ):
                return topics.Options(conflict=True)
            saved = self.tasks.work.store.discussion(head)
            if saved:
                notes = tuple(intent.Note(kind=n.kind, text=n.text) for n in saved.points)
                topic = item.topic.model_copy(
                    update={"turns": (), "background": None, "task": None, "notes": notes}
                )
                item = replace(item, topic=topic)
            candidates.append(item)
        return replace(options, candidates=tuple(candidates))

    def _supplement(
        self, p: Policy, msg: Pending, found: intent.Supplement, row: Finding
    ) -> Finding:
        if not row.session or not row.project:
            return row
        follow = p.following[row.session]
        store = self.tasks.work.store
        head = store.get(row.project, row.session)
        previous = store.discussion(head)
        # Legacy and manually created topics have no verified goal to edit.
        if previous:
            if "notes" not in found.model_fields_set:
                raise discussion.UnverifiedNote
            updated = discussion.merge(p.scope.owner, msg, found.notes, previous=previous)
            with store.db:
                store.save_discussion(head, updated)
            if updated.points == previous.points:
                return row.model_copy(update={"reason": Reason.UNCHANGED, "result": "unchanged"})
            if updated.changed_events != previous.changed_events:
                self.refresh.schedule(row.session, msg.chat_id)
        follow.renew(msg, self.tasks.feishu.now_ms(), p.scope.windows)
        return row

    def _process(self, p: Policy, msg: Pending) -> None:
        row = Finding(
            event=msg.event,
            created=msg.created,
            category="unclear",
            result="review",
            project=msg.bound.project_id if msg.bound else None,
        )
        with self.tasks._lock:
            self._check(p)
            if msg not in self.tasks.feishu.inbox()[2]:
                return
            thread_only = not intent.should_analyze(p.query, msg)
            options = self._options(p, msg)
            if thread_only and not (
                msg.follow_thread and (msg.parent or msg.root) and len(options.candidates) == 1
            ):
                p.results[msg.seq] = row.model_copy(update={"reason": Reason.LOCAL_FILTER})
                p.quiet += 1
                return
            if intent.blocked(msg.text):
                p.results[msg.seq] = row.model_copy(
                    update={"category": "blocked", "reason": Reason.BLOCKED, "result": "blocked"}
                )
                return
            linked = None if thread_only else p.linked(msg)
            if linked and (
                msg.created < linked.latest or (not msg.direct and msg.created == linked.latest)
            ):
                p.results[msg.seq] = row.model_copy(
                    update={"reason": Reason.STALE, "result": "stale"}
                )
                return
            names = p.candidate_names(msg)
            settings = self.coord._defaults()
            mode = settings.background
            if not mode:
                raise PlanConflict
            model, choice = self.coord._binding(p.pool, settings, p.grant)
            state = self.coord._state(p.pool)
            prompt = background.plan(
                p,
                msg,
                linked is not None,
                tuple(item.topic for item in options.candidates),
                background.recent(p, msg, self.tasks.feishu.inbox()[2]),
                state,
            )
            if prompt.size > REQUEST_LIMIT or not state.can_reserve(prompt.size):
                p.results[msg.seq] = row.model_copy(
                    update={"reason": Reason.EXHAUSTED, "result": "exhausted"}
                )
                return
            self.coord.reserve_event(p.pool, "feishu:" + row.event, prompt.size)
        answer, receipt = model.complete(
            [SystemMessage(content=prompt.rule), HumanMessage(content=prompt.data)],
            choice,
            output_limit=mode.max_tokens,
        )
        check_receipt(receipt, choice)
        with self.tasks._lock:
            self._check(p)
            if msg not in self.tasks.feishu.inbox()[2]:
                return
            assessment = intent.assess(
                answer,
                msg,
                p.query.timezone,
                driven=p.drives(msg),
                linked=linked is not None,
                offered=len(prompt.offered),
            )
            if isinstance(assessment, ValidationIssue):
                p.results[msg.seq] = row.model_copy(
                    update={"reason": Reason.INVALID, "result": "invalid", "validation": assessment}
                )
                return
            found = assessment.prediction
            quoted = assessment.offset is not None
            row = row.model_copy(
                update={
                    "category": found.kind,
                    "task": found.task if quoted and found.task else "general",
                    "explanation": intent.display_explanation(msg.text, found.explanation)
                    if quoted
                    else None,
                    "owner": found.owner or "unknown",
                    "deadline": assessment.deadline,
                    "offset": assessment.offset,
                    "length": len(found.evidence) if quoted and found.evidence else None,
                }
            )
            if found.kind in ("chatter", "notice", "other") or (
                found.kind in ("work", "schedule") and found.owner == "other"
            ):
                p.results[msg.seq] = row.model_copy(update={"reason": Reason.FILTERED})
                p.quiet += 1
                return
            if found.kind == "blocked":
                row = row.model_copy(update={"reason": Reason.BLOCKED, "result": "blocked"})
            elif options.conflict or (
                options.candidates
                and (found.kind != "work" or msg.parent or msg.root)
                and options != self._options(p, msg)
            ):
                # A stale index invalidates a match, not an independent new request.
                row = row.model_copy(update={"reason": Reason.REVIEW})
            elif isinstance(found, intent.Supplement):
                row = options.associate(found, row)
                row = self._supplement(p, msg, found, row)
            elif thread_only:
                row = row.model_copy(update={"reason": Reason.THREAD_ONLY})
            elif found.kind == "work" and any(item.repeated for item in options.candidates):
                row = row.model_copy(update={"reason": Reason.UNCHANGED, "result": "unchanged"})
            elif (
                found.when
                and not assessment.deadline
                and (isinstance(found, intent.Intent) or found.kind == "schedule")
            ):
                row = row.model_copy(update={"reason": Reason.TIME})
            elif found.kind in ("change", "cancel"):
                if not p.drives(msg):
                    row = row.model_copy(update={"reason": Reason.DISABLED})
                elif found.owner in ("other", "unknown"):
                    row = row.model_copy(update={"reason": Reason.NOT_PERSONAL})
                elif linked and msg.created <= linked.latest:
                    row = row.model_copy(update={"reason": Reason.STALE, "result": "stale"})
                elif isinstance(found, intent.Intent):
                    row = self._change(p, msg, found, row)
            elif found.kind in ("work", "schedule"):
                ref = msg.bound or intent.project_for(msg, names, found)
                eligible = intent.personal_work(found, msg)
                selected: tuple[intent.Prior, ...] = ()
                if eligible and isinstance(found, intent.RequestIntent) and found.background:
                    verified = background.select(
                        p, msg, found, prompt.offered, self.tasks.feishu.inbox()[2]
                    )
                    if not verified:
                        p.results[msg.seq] = row.model_copy(update={"reason": Reason.REVIEW})
                        return
                    ref, selected = verified.project, verified.turns
                # Only a prompt with visible topics distinguishes a fresh
                # request inside a reply from a continuation of the quoted task.
                existing = linked is not None and not options.candidates
                reason = (
                    Reason.SCHEDULE
                    if found.kind == "schedule"
                    else Reason.NOT_PERSONAL
                    if not eligible
                    else Reason.LINKED
                    if existing
                    else Reason.UNCLEAR_PROJECT
                    if not ref
                    else Reason.DISABLED
                )
                row = row.model_copy(update={"reason": reason})
                if eligible and isinstance(found, intent.Intent) and p.drives(msg) and not existing:
                    row = row.model_copy(update={"assignable": msg.bound is None})
                    if ref:
                        summary = None
                        if isinstance(found, intent.RequestIntent) and found.notes:
                            live = {m.seq: m for m in self.tasks.feishu.inbox()[2]}
                            sources = {
                                i: discussion.Evidence(live[t.seq], t.quote)
                                for i, t in enumerate(prompt.offered, 1)
                                if t in selected and t.seq in live
                            }
                            summary = discussion.merge(
                                p.scope.owner, msg, found.notes, background=sources
                            )
                        row = self._prepare(p, msg, row, ref, selected=selected, summary=summary)
                elif ref:
                    row = row.model_copy(update={"project": ref.project_id, "result": "noted"})
            p.results[msg.seq] = row

    def _prepare(
        self,
        p: Policy,
        msg: Pending,
        row: Finding,
        ref: ProjectRef,
        previous: Record | None = None,
        *,
        manual: bool = False,
        selected: tuple[intent.Prior, ...] = (),
        summary: Discussion | None = None,
    ) -> Finding:
        self._check(p)
        if (
            (not manual and not p.drives(msg))
            or ref not in msg.candidates
            or ref not in p.grant.projects
        ):
            raise PlanConflict
        self.tasks._memories.project(ref)
        settings = self.coord._state(p.pool)
        mode = settings.background
        if settings.status != "ready" or not mode:
            return row.model_copy(
                update={
                    "reason": Reason.EXHAUSTED if settings.status == "exhausted" else Reason.FAILED,
                    "result": "exhausted" if settings.status == "exhausted" else "failed",
                    "assignable": False,
                }
            )
        target = Target(session=p.grant.session, selection=p.choice, max_tokens=mode.max_tokens)
        pos = row.offset or 0
        evidence = intent.clean(msg) if manual else intent.clean(msg)[pos : pos + (row.length or 0)]
        selected_seqs = {turn.seq for turn in selected}
        sources = (
            tuple(m for m in self.tasks.feishu.inbox()[2] if m.seq in selected_seqs)
            if selected
            else ()
        )
        if len(sources) != len(selected):
            raise PlanConflict
        evidence = background.instruction(evidence, selected)
        original_seq = msg.seq
        if previous:
            original_seq = p.sessions[previous.work_session_id].original_seq
            original = next(
                (m for m in self.tasks.feishu.inbox()[2] if m.seq == original_seq), None
            )
            first = p.results.get(original_seq)
            if original and first and first.offset is not None and first.length:
                start = first.offset
                quote = intent.clean(original)[start : start + first.length]
                evidence = f"{quote}\nUpdate: {evidence}"
            elif not previous.delivery:
                # After expiry a date alone is insufficient to recreate an unfinished task.
                return row
        auth = Authorization(
            p.pool, target, p.grant, evidence, p.key, chinese=intent.chinese_message(msg.text)
        )
        record = self.tasks.work.preview(
            ref,
            row.event,
            auth,
            previous=previous,
            deadline=row.deadline,
            task=row.task,
            source=msg.locator(p.scope.owner),
            discussion=summary,
        )
        link = LinkedWork(
            ref,
            record.work_session_id,
            original_seq,
            msg.created,
            row.deadline,
            row.event,
            automatic=not manual,
        )
        if previous:
            old = p.sessions[previous.work_session_id]
            for k in list(p.threads):
                if p.threads[k] is old:
                    p.threads[k] = link
            self._retire(p, old)
            if (saved := self.tasks.work.store.discussion(record)) and saved.draft_pending:
                self.refresh.schedule(link.session, msg.chat_id)
        p.threads[(msg.chat_id, msg.sender, msg.message_id)] = link
        p.sessions[link.session] = link
        if not manual:
            now = self.tasks.feishu.now_ms()
            if previous:
                p.following[link.session].renew(msg, now, p.scope.windows)
            else:
                follow = topics.FollowUp.start(msg, row.task, now, p.scope.windows)
                follow.remember(msg)
                if msg.direct:
                    for source in sources:
                        follow.remember(source)
                elif msg.root:
                    # Allow the same group thread, never unrelated pre-task context.
                    follow.anchors.add(msg.root)
                p.following[link.session] = follow
        for turn in selected:
            prior = p.results[turn.seq]
            if prior.reason == Reason.FILTERED:
                p.quiet -= 1
            p.results[turn.seq] = prior.model_copy(
                update={
                    "reason": Reason.BACKGROUND,
                    "result": "noted",
                    "assignable": False,
                    "session": link.session,
                    "project": ref.project_id,
                    "offset": 0,
                    "length": len(turn.quote),
                    "explanation": None,
                }
            )
        return row.model_copy(
            update={
                "project": ref.project_id,
                "session": link.session,
                "result": "preview",
                "reason": Reason.MANUAL
                if manual
                else Reason.UPDATED
                if previous
                else Reason.AUTOMATIC,
                "assignable": not manual and previous is None and msg.bound is None,
            }
        )

    @staticmethod
    def _retire(p: Policy, link: LinkedWork) -> None:
        for seq, row in p.results.items():
            if row.event == link.event:
                p.results[seq] = row.model_copy(
                    update={"assignable": False, "reason": Reason.STALE, "result": "stale"}
                )

    def _change(self, p: Policy, msg: Pending, found: intent.Intent, row: Finding) -> Finding:
        link = p.linked(msg)
        if not link or found.owner != "me" or link.ref not in msg.candidates:
            return row
        follow = p.following.get(link.session)
        if not follow or self.tasks.feishu.now_ms() >= follow.expires:
            return row
        expected = msg.candidates.index(link.ref) + 1
        if found.project is not None and found.project != expected:
            return row.model_copy(update={"reason": Reason.UNCLEAR_PROJECT})
        if not msg.bound:
            # A reply naming a different authorized project cannot change this thread,
            # even when that project was excluded from the model's candidate list.
            mentions = intent.referenced_projects(p.names, intent.clean(msg))
            if mentions and mentions != [p.scope.projects.index(link.ref) + 1]:
                return row.model_copy(update={"reason": Reason.UNCLEAR_PROJECT})
        head = self.tasks.work.store.get(link.ref.project_id, link.session)
        if head.phase == Phase.CANCELLED:
            return row.model_copy(update={"reason": Reason.STALE, "result": "stale"})
        if found.kind == "cancel":
            if not intent.cancellation(found.evidence):
                return row
            self.tasks.work.retract(head, row.event)
            self._retire(p, link)
            link.automatic = False
            self.refresh.discard(link.session)
            p.following.pop(link.session, None)
            link.latest = msg.created
            return row.model_copy(
                update={
                    "reason": Reason.CANCELLED,
                    "result": "cancelled",
                    "session": link.session,
                    "project": link.ref.project_id,
                }
            )
        if not row.deadline:
            return row.model_copy(update={"reason": Reason.TIME})
        if row.deadline == link.deadline:
            link.latest = msg.created
            p.threads[(msg.chat_id, msg.sender, msg.message_id)] = link
            return row.model_copy(
                update={
                    "reason": Reason.UNCHANGED,
                    "result": "unchanged",
                    "session": link.session,
                    "project": link.ref.project_id,
                }
            )
        return self._prepare(p, msg, row, link.ref, head)

    def _assign(self, p: Policy, q: Assign) -> None:
        if q.project not in p.scope.projects or q.project not in p.grant.projects:
            raise PlanConflict
        for msg in self.tasks.feishu.inbox()[2]:
            row = p.results.get(msg.seq)
            if not row or row.event != q.event:
                continue
            if (
                not p.drives(msg)
                or msg.bound
                or q.project not in msg.candidates
                or not row.assignable
                or row.project == q.project.project_id
            ):
                raise PlanConflict
            self._check(p)
            if row.session:
                old = p.sessions.get(row.session)
                if not old or old.event != row.event:
                    raise PlanConflict
                head = self.tasks.work.store.get(old.ref.project_id, old.session)
                if head.phase == Phase.CANCELLED:
                    raise PlanConflict
                self.tasks.work.retract(head, uuid4().hex, corrected=True)
                del p.sessions[old.session]
                self.refresh.discard(old.session)
                p.following.pop(old.session, None)
                p.threads = {k: v for k, v in p.threads.items() if v is not old}
            fresh = row.model_copy(update={"event": uuid4().hex, "project": None, "session": None})
            p.results[msg.seq] = self._prepare(p, msg, fresh, q.project)
            return
        raise PlanConflict
