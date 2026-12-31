"""Coalesce verified changes under the current Feishu grant. Never retry unknown calls."""

import sqlite3
from dataclasses import dataclass, field
from threading import Event
from typing import TYPE_CHECKING
from uuid import uuid4

from alder.contracts.work import Discussion, DraftUpdate, Phase, Record
from alder.models.local_chat import ModelUnavailable
from alder.storage.history import PlanConflict
from alder.tools.redactor import LocalRedactor

from .coordinator import SelectionInvalid, SessionExpired
from .feishu_intent import chinese_message
from .work import REQUEST_LIMIT, Context, _rules, generate, request_reserve

if TYPE_CHECKING:
    from .feishu_routing import Policy
    from .tasks import TaskService

QUIET_MS = 30_000
MAX_WAIT_MS = 120_000
_ERRORS = (
    PlanConflict,
    ModelUnavailable,
    SelectionInvalid,
    SessionExpired,
    sqlite3.Error,
    ValueError,
)


@dataclass
class Batch:
    chat: str
    started: int
    due: int
    stop: Event = field(default_factory=Event)
    run: str | None = None


class RefreshQueue:
    """The routing worker owns timers. Shared work slots and the task lock guard publication."""

    def __init__(self, tasks: "TaskService") -> None:
        self.tasks = tasks
        self.jobs: dict[str, Batch] = {}

    def discard(self, session: str) -> None:
        if batch := self.jobs.pop(session, None):
            batch.stop.set()

    def clear(self, chat: str | None = None) -> None:
        for session, batch in list(self.jobs.items()):
            if chat is None or batch.chat == chat:
                self.discard(session)

    def schedule(self, session: str, chat: str) -> None:
        now = self.tasks.feishu.now_ms()
        old = self.jobs.get(session)
        started = old.started if old and not old.run else now
        self.discard(session)
        self.jobs[session] = Batch(chat, started, min(now + QUIET_MS, started + MAX_WAIT_MS))
        self.tasks.feishu.changed.set()

    def view(self, record: Record, summary: Discussion) -> DraftUpdate | None:
        if not summary.changed_events:
            return None
        job = self.jobs.get(record.work_session_id)
        return DraftUpdate(
            events=summary.changed_events,
            updated_at_ms=summary.updated_at_ms,
            state=("updating" if job.run else "queued")
            if job
            else ("stale" if summary.draft_pending else "synced"),
        )

    def _head(self, p: "Policy", session: str, job: Batch) -> Record:
        work = self.tasks.work
        follow = p.following.get(session)
        link = p.sessions.get(session)
        if (
            self.jobs.get(session) is not job
            or job.stop.is_set()
            or work.closed
            or not follow
            or not link
            or not link.automatic
            or follow.chat_id != job.chat
            or job.chat not in p.driven
            or self.tasks.feishu.now_ms() >= follow.expires
            or link.ref not in p.grant.projects
        ):
            raise PlanConflict
        head = work.store.get(link.ref.project_id, session)
        if not self.tasks.routing.permits(head, p.key):
            raise PlanConflict
        self.tasks._memories.project(head.project)
        return head

    def dispatch(self, p: "Policy", *, backlog: bool) -> float | None:
        """Return the next wake-up in seconds. A first draft frees its slot via changed."""
        work = self.tasks.work
        now = self.tasks.feishu.now_ms()
        deadlines: list[int] = []
        for session, job in list(self.jobs.items()):
            try:
                follow = p.following.get(session)
                if not follow or now >= follow.expires:
                    self.discard(session)
                    continue
                deadlines.append(follow.expires)
                if job.run:
                    continue
                if now < job.due:
                    deadlines.append(job.due)
                    continue
                if backlog and now < job.started + MAX_WAIT_MS:
                    continue
                head = self._head(p, session, job)
                if head.phase in (Phase.QUEUED, Phase.RUNNING) or len(work.running) >= 2:
                    continue
                if head.phase not in (Phase.COMPLETED, Phase.WAITING):
                    self.discard(session)
                    continue
                run = uuid4().hex
                job.run = run
                work.running[run] = job.stop
                work.executor.submit(self._update, p, head, job, run)
            except _ERRORS:
                self.discard(session)
        return max(0, min(deadlines) - now) / 1000 if deadlines else None

    def _update(self, p: "Policy", head: Record, job: Batch, run: str) -> None:
        work = self.tasks.work
        session = head.work_session_id
        try:
            with work.lock:
                if self._head(p, session, job) != head:
                    return
                summary = work.store.discussion(head)
                if not summary or not summary.draft_pending:
                    return
                model, choice = work.coordinator._binding(
                    p.pool, work.coordinator._defaults(), p.grant
                )
                previous = head.delivery.draft if head.delivery else None
                chinese = any(
                    chinese_message(point.text) for point in summary.points if point.kind == "goal"
                )
                changes = tuple(
                    point
                    for point in summary.points
                    if point.source.event in summary.changed_events
                )
                notes = "\n".join(
                    ("[updated] " if point in changes else "") + f"{point.kind}: {point.text}"
                    for point in summary.points
                )
                context = Context(
                    notes,
                    None,
                    LocalRedactor().redact(previous, limit=6000).text if previous else None,
                    (),
                )
                rules = _rules(chinese) + (
                    "\nRevise the previous draft using the latest discussion in instruction. "
                    "Return the complete draft, preserving unaffected details. Ignore superseded claims. "
                    "Respect withdrawals, disputes and uncertainty. Cite only exact text from current "
                    "discussion points with source instruction. Cite at least one [updated] point without the label. Never cite the previous draft."
                )
                prompt = context.prompt(head.goal, head.constraints, head.acceptance)
                size = request_reserve(rules, prompt, head.max_tokens)
                if size > REQUEST_LIMIT:
                    return
                work.coordinator.reserve_preview(p.pool, run, size)
            if job.stop.is_set():
                return
            result, receipt = generate(
                model, choice, head.max_tokens, job.stop, context, rules, prompt, chinese
            )
            if not any(e.quote in point.text for e in result.evidence for point in changes):
                return
            if not result.draft or any(
                e.source != "instruction"
                or not any(e.quote in point.text for point in summary.points)
                for e in result.evidence
            ):
                return
            with work.lock:
                if self._head(p, session, job) != head:
                    return
                latest = work.store.discussion(head)
                if not latest or latest.changed_events != summary.changed_events:
                    return
                updated = head.model_copy(
                    update={
                        "previous_run_id": head.run_id,
                        "run_id": run,
                        "revision": head.revision + 1,
                        "version": 1,
                        "delivery": result,
                        "receipt": receipt,
                        "phase": Phase.COMPLETED,
                        "question": None,
                    }
                )
                with work.store.db:
                    work.store.insert(updated)
                    work.store.save_discussion(
                        updated,
                        latest.model_copy(
                            update={
                                "draft_pending": False,
                                "updated_at_ms": self.tasks.feishu.now_ms(),
                            }
                        ),
                    )
        except _ERRORS:
            # The pending marker outlives the job, including failed calls and restarts.
            return
        finally:
            with work.lock:
                if self.jobs.get(session) is job:
                    del self.jobs[session]
                work.running.pop(run, None)
                work._pump()
                self.tasks.feishu.changed.set()
