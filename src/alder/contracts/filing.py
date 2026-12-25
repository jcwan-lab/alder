"""Durable file workflow. Only the host can supply a root, never the WebView."""

from enum import StrEnum
from pathlib import PurePosixPath
from typing import Annotated, Literal, Self

from pydantic import AfterValidator, Field, StrictBool, model_validator

from .base import Contract, Count, Positive, Sha256, Text
from .enums import ChangeOpType
from .model_options import ModelReceipt, ReplyTiming
from .plan import ApprovalRequest, ChangePlan
from .sandbox import Root
from .tasks import Control, Key, RunRef


class Stage(StrEnum):
    QUESTION = "question"
    PLANNING = "planning"
    REVIEW = "review"
    APPLYING = "applying"
    APPLIED = "applied"
    UNDOING = "undoing"
    UNDONE = "undone"
    REJECTED = "rejected"
    EMPTY = "empty"
    FAILED = "failed"
    UNCERTAIN = "uncertain"
    REVOKED = "revoked"


class Layout(StrEnum):
    TYPE = "type"
    ARCHIVE = "archive"


class HostSelection(Contract):
    path: str = Field(pattern=r"^/", max_length=4096)


class Grant(Contract):
    root_id: Key
    label: Text


class FileStart(Contract):
    request_id: Key
    conversation_id: Key
    message_id: Key
    root_id: Key | None  # null explicitly requests the isolated demo


class Choice(Contract):
    option: Layout | None = None
    folder: str | None = Field(default=None, pattern=r"^[\p{L}\p{N}_ -]{1,40}$")

    @model_validator(mode="after")
    def exclusive(self) -> Self:
        if (self.folder is None) == (self.option is None):
            raise ValueError("Choose a layout or a folder name")
        if self.folder is not None and self.folder.strip() != self.folder:
            raise ValueError("Invalid folder name")
        return self


class Resolve(Control):
    decision_id: Key
    decision_version: Positive
    choice: Choice
    preference_id: Key | None = None
    preference_version: Positive | None = None

    @model_validator(mode="after")
    def paired_preference(self) -> Self:
        if (self.preference_id is None) != (self.preference_version is None):
            raise ValueError("Specify both preference_id and preference_version")
        return self


class Revision(Control):
    plan_id: Key
    plan_version: Positive
    choice: Choice


class Approval(Control):
    approval: ApprovalRequest

    @model_validator(mode="after")
    def limited(self) -> Self:
        if self.approval.run_id != self.run_id or len(self.approval.decisions) > 12:
            raise ValueError("Unexpected approval")
        return self


class FileEvent(Contract):
    seq: Positive
    stage: Stage


class FileSnapshot(RunRef):
    message_id: Key
    version: Positive
    stage: Stage
    label: str | None
    demo: bool
    decision_id: Key | None
    decision_version: Positive
    plan: ChangePlan | None
    changed: Count
    events: tuple[FileEvent, ...] = Field(default=(), max_length=32)
    preference_id: Key | None = None
    preference_version: Positive | None = None
    preference_stale: bool = False
    directory_scope_id: str | None = None
    applied_choice: Choice | None = None


class FileState(Contract):
    graph_version: Literal[1]
    start: FileStart
    root: Root
    seq: Positive
    stage: Stage
    decision_id: Key
    decision_version: Positive
    revision: Count = 0
    choice: Choice | None = None
    plan: ChangePlan | None = None
    approval: ApprovalRequest | None = None
    receipt: Sha256 | None = None
    preference_id: Key | None = None
    preference_version: Positive | None = None

    @model_validator(mode="after")
    def boundary(self) -> Self:
        if self.stage in (Stage.APPLIED, Stage.UNDOING, Stage.UNDONE) and not self.receipt:
            raise ValueError("Missing receipt")
        if self.plan and (
            self.plan.run_id != self.start.request_id
            or self.plan.plan_version != self.revision
            or len(self.plan.ops) > 12
        ):
            raise ValueError("Inconsistent proposal")
        if self.stage == Stage.QUESTION and (self.choice or self.plan or self.approval):
            raise ValueError("Unexpected decision")
        if self.stage == Stage.PLANNING and (not self.choice or self.plan or self.approval):
            raise ValueError("Invalid planning checkpoint")
        if self.stage == Stage.REVIEW and (not self.plan or self.approval):
            raise ValueError("Unexpected approval")
        if self.approval:
            if not self.plan:
                raise ValueError("Missing plan")
            approved = self.approval.approved_ops(self.plan)
            if not approved and self.stage not in (Stage.REJECTED, Stage.REVOKED):
                raise ValueError("No approved writes")
        if (
            self.stage in (Stage.APPLYING, Stage.APPLIED, Stage.UNDOING, Stage.UNDONE)
            and not self.approval
        ):
            raise ValueError("Missing decision")
        return self

    def view(
        self, events: tuple[FileEvent, ...] = (), *, preference_stale: bool = False
    ) -> FileSnapshot:
        visible = self.stage not in (Stage.REVOKED, Stage.UNCERTAIN, Stage.FAILED)
        plan = self.plan if visible else None
        changed = 0
        if plan and self.approval and self.stage in (Stage.APPLIED, Stage.UNDONE, Stage.UNDOING):
            approved = self.approval.approved_ops(plan)
            changed = len(approved)
            # Display actual destinations for edited approvals. Keep the original proposal immutable.
            by_id = {o.op_id: o.target_relpath for o in approved}
            plan = plan.model_copy(
                update={
                    "ops": tuple(
                        op.model_copy(update={"target_relpath": by_id[op.op_id]})
                        if op.op_id in by_id
                        else op.model_copy(
                            update={"target_relpath": None, "op_type": ChangeOpType.SKIP}
                        )
                        for op in plan.ops
                    )
                }
            )
        return FileSnapshot(
            run_id=self.start.request_id,
            conversation_id=self.start.conversation_id,
            message_id=self.start.message_id,
            version=self.seq,
            stage=self.stage,
            label=PurePosixPath(self.root.path).name if visible else None,
            demo=self.start.root_id is None,
            decision_version=self.decision_version,
            decision_id=self.decision_id if self.stage == Stage.QUESTION else None,
            plan=plan,
            changed=changed,
            events=events,
            preference_id=self.preference_id if visible else None,
            preference_version=self.preference_version if visible else None,
            preference_stale=preference_stale if visible else False,
            directory_scope_id=(
                f"{self.root.device}:{self.root.inode}"
                if visible and self.start.root_id is not None
                else None
            ),
            applied_choice=self.choice if visible else None,
        )


def _canonical_title(value: str) -> str:
    if not value.strip() or value != value.strip():
        raise ValueError("Expected a trimmed conversation title")
    return value


Title = Annotated[
    str,
    Field(strict=True, min_length=1, max_length=80, pattern=r"^[^\p{Cc}\p{Zl}\p{Zp}]+$"),
    AfterValidator(_canonical_title),
]


class ConversationTitle(Contract):
    conversation_id: Key
    title: Title
    only_if_untitled: StrictBool = False


class ConversationRef(Contract):
    conversation_id: Key


class HistoryQuery(Contract):
    conversation_id: Key
    after: Count = 0


class Message(Contract):
    timing: ReplyTiming | None = None
    receipt: ModelReceipt | None = None
    conversation_id: Key
    message_id: Key
    seq: Positive
    run_id: Key | None
    file_task: bool
    text: Text | None
    answer: Text | None

    @model_validator(mode="after")
    def content(self) -> Self:
        if (self.receipt or self.timing) and not self.answer:
            raise ValueError("Reply metadata requires a saved answer")
        if (self.run_id is None) == (self.text is None) or (self.answer and not self.text):
            raise ValueError("Expected text or task reference")
        return self


class HistoryPage(Contract):
    messages: tuple[Message, ...]
    next_after: Positive | None


class ConversationInfo(Contract):
    conversation_id: Key
    last_seq: Positive
    pending: Count
    title: Title | None = None


class ConversationsPage(Contract):
    older_pending: Count
    conversations: tuple[ConversationInfo, ...]
    next_before: Positive | None
