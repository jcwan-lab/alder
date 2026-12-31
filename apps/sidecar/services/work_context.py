"""Single-use, destination-bound previews of immutable work revisions."""

from dataclasses import dataclass
from time import monotonic
from typing import TYPE_CHECKING
from uuid import uuid4

from alder.contracts.work import (
    CopyContext,
    Handoff,
    Material,
    Origin,
    Page,
    Phase,
    Prepare,
    Preview,
    Record,
    WorkReference,
)
from alder.contracts.work import ReferenceErrorCode as Code
from alder.storage.history import PlanConflict
from alder.tools.redactor import LocalRedactor
from apps.sidecar.schemas.conversations import SendMessage

from .feishu_intent import chinese_message
from .work_brief import discussion_text, handoff_text

if TYPE_CHECKING:
    from .model_sessions import ModelSessions
    from .work import WorkManager


class ReferenceConflict(PlanConflict):
    def __init__(self, code: Code) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Approval:
    pool: "ModelSessions"
    request: Prepare
    expires: float
    material: Material


class WorkContext:
    def __init__(self, manager: "WorkManager") -> None:
        self.manager = manager
        self.pending: dict[str, Approval] = {}

    def _resolve(self, pool: "ModelSessions", q: Prepare) -> Record:
        tasks = self.manager.tasks
        if self.manager.closed or tasks.desk.epoch() != q.epoch:
            raise ReferenceConflict(Code.PROJECT)
        try:
            tasks.verify_conversation(q.conversation_id, q.project)
        except PlanConflict as exc:
            raise ReferenceConflict(Code.PROJECT) from exc
        record = self._record(q)
        if record.phase != Phase.COMPLETED:
            raise ReferenceConflict(Code.INCOMPLETE)
        self._check_source(pool, record)
        return record

    def _record(self, q: Prepare | CopyContext) -> Record:
        try:
            record = self.manager.store.get(
                q.project.project_id,
                q.pin.work_session_id,
                q.pin.run_id if isinstance(q, Prepare) else None,
            )
        except PlanConflict as exc:
            raise ReferenceConflict(Code.MISSING) from exc
        if record.project != q.project:
            raise ReferenceConflict(Code.PROJECT)
        if record.phase == Phase.CANCELLED:
            raise ReferenceConflict(Code.CANCELLED)
        if record.revision != q.pin.revision or record.run_id != q.pin.run_id:
            raise ReferenceConflict(Code.CHANGED)
        return record

    def _check_saved_feishu(self, record: Record) -> None:
        # A later cancellation or reassignment invalidates even an older completed pin.
        head = self.manager.store.get(record.project.project_id, record.work_session_id)
        if head.phase == Phase.CANCELLED:
            raise ReferenceConflict(Code.CANCELLED)
        if head.origin != Origin.FEISHU or head.project != record.project:
            raise ReferenceConflict(Code.PROJECT)
        coordinator = self.manager.coordinator
        grant = coordinator.grant
        if grant:
            if grant.epoch != self.manager.tasks.desk.epoch():
                raise ReferenceConflict(Code.ACCESS)
            allowed = record.project in grant.projects
        else:
            settings = coordinator._defaults()
            # A saved grant survives a restart. For a connection with no saved
            # profile, only the issuing revision itself proves prior access.
            allowed = (
                record.project in settings.resume.projects
                if settings.resume
                else settings.background is not None
                and record.config_revision == settings.background_revision
            )
        if not allowed:
            raise ReferenceConflict(Code.ACCESS)

    def _check_source(self, pool: "ModelSessions", record: Record) -> None:
        tasks = self.manager.tasks
        if record.phase == Phase.COMPLETED and (
            not record.receipt
            or record.receipt.model != record.model
            or not record.delivery
            or not record.delivery.draft
            or not record.delivery.evidence
        ):
            raise ReferenceConflict(Code.MATERIAL)
        if record.origin == Origin.FEISHU and record.phase == Phase.COMPLETED:
            self._check_saved_feishu(record)
            return
        if record.origin == Origin.FEISHU and not tasks.routing.permits(record):
            raise ReferenceConflict(Code.ACCESS)
        if record.origin != Origin.HUMAN:
            coordinator = self.manager.coordinator
            grant = coordinator.grant
            if (
                not grant
                or record.project not in grant.projects
                or grant.revision != record.config_revision
            ):
                raise ReferenceConflict(Code.ACCESS)
            coordinator._binding(pool, coordinator._defaults(), grant)

    def copy_context(self, pool: "ModelSessions", q: CopyContext, name: str) -> Page:
        """Read exactly the displayed head under the manager lock, without minting a token."""
        record = self._record(q)
        if record.version != q.version:
            raise ReferenceConflict(Code.CHANGED)
        self._check_source(pool, record)
        text = handoff_text(
            record,
            name,
            chinese=q.language == "zh-CN",
            summary=self.manager.store.discussion(record),
        )
        return Page(
            project=q.project,
            handoff=Handoff(pin=q.pin, version=q.version, text=text),
            active=0,
            waiting=0,
        )

    def _material(self, record: Record) -> Material:
        discussion = None
        if record.origin == Origin.FEISHU:
            store = self.manager.store
            if store.get(record.project.project_id, record.work_session_id).run_id != record.run_id:
                raise ReferenceConflict(Code.CHANGED)
            summary = store.discussion(record)
            if summary:
                discussion = discussion_text(
                    summary,
                    chinese=any(
                        chinese_message(p.text) for p in summary.points if p.kind == "goal"
                    ),
                )
        delivery = record.delivery
        if not delivery or not delivery.draft:
            raise PlanConflict
        redact = LocalRedactor().redact
        return Material(
            discussion=discussion,
            revision=record.revision,
            origin=record.origin,
            goal=redact(record.goal, limit=180).text,
            constraints=redact(record.constraints, limit=500).text if record.constraints else None,
            decision=redact(record.decision, limit=500).text if record.decision else None,
            draft=redact(delivery.draft, limit=6000).text,
            citations=tuple(redact(e.quote, limit=180).text for e in delivery.evidence),
        )

    def review(self, pool: "ModelSessions", q: Prepare) -> Page:
        # Manager holds the shared database lock throughout the read and grant.
        record = self._resolve(pool, q)
        store = self.manager.store
        model = self.manager.resolve_chat(pool, q.target)
        reference = WorkReference(pin=q.pin, token=uuid4().hex)
        preview = Preview(
            reference=reference,
            material=self._material(record),
            model=q.target.selection.model,
            endpoint=model.server.endpoint,
            max_tokens=q.target.max_tokens,
        )
        self.pending = {
            key: a
            for key, a in self.pending.items()
            if a.expires > monotonic() and a.request.conversation_id != q.conversation_id
        }
        if len(self.pending) >= 64:
            self.pending.pop(next(iter(self.pending)))
        self.pending[reference.token] = Approval(pool, q, monotonic() + 300, preview.material)
        return store.page(q.project, detail=record).model_copy(update={"preview": preview})

    def take(self, message: SendMessage) -> Approval:
        with self.manager.lock:
            review = message.review
            if not review or not review.work:
                raise PlanConflict
            approval = self.pending.pop(review.work.token, None)
            if not approval or approval.expires <= monotonic():
                raise ReferenceConflict(Code.EXPIRED)
            q = approval.request
            if (
                q.pin != review.work.pin
                or q.conversation_id != message.conversation_id
                or q.project != review.project
                or q.epoch != review.epoch
                or q.target.session != message.session
                or q.target.selection != message.selection
                or q.target.max_tokens != message.max_tokens
                or q.target.chat_revision != message.chat_revision
            ):
                raise ReferenceConflict(Code.TARGET)
            # A new summary may arrive before the draft changes. Do not send unseen text.
            if self._material(self._resolve(approval.pool, q)) != approval.material:
                raise ReferenceConflict(Code.CHANGED)
            return approval

    def check_live(self, approval: Approval) -> Record:
        """Check the one-use grant without rebuilding the redacted prompt per delta."""
        with self.manager.lock:
            q = approval.request
            self.manager.resolve_chat(approval.pool, q.target)
            return self._resolve(approval.pool, q)

    def verify(self, approval: Approval) -> Material:
        self.check_live(approval)
        return approval.material
