"""Project work sessions. No tool, filesystem path or model credential in the durable record."""

from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import Field, StrictBool, model_validator

from .base import Contract, Count, Positive
from .model_options import ModelReceipt, OutputLimit, Selection
from .projects import ProjectRef
from .tasks import Key

type Goal = Annotated[str, Field(min_length=1, max_length=180, pattern=r"\S")]
type Note = Annotated[str, Field(min_length=1, max_length=500, pattern=r"\S")]
type Instruction = Annotated[str, Field(min_length=1, max_length=4000, pattern=r"\S")]


class Phase(StrEnum):
    QUEUED = "queued"
    BLOCKED = "blocked"
    WAITING = "waiting"
    RUNNING = "running"
    PAUSED = "paused"
    CANCELLED = "cancelled"
    FAILED = "failed"
    COMPLETED = "completed"


class Origin(StrEnum):
    HUMAN = "human"
    SYNTHETIC = "synthetic"
    FEISHU = "feishu"


class ReferenceErrorCode(StrEnum):
    PROJECT = "work_project_changed"
    ACCESS = "work_access_revoked"
    MISSING = "work_missing"
    CHANGED = "work_changed"
    CANCELLED = "work_cancelled"
    INCOMPLETE = "work_incomplete"
    MATERIAL = "work_material_missing"
    EXPIRED = "work_reference_expired"
    TARGET = "work_target_changed"


class Item(Contract):
    goal: Goal
    constraints: Note | None = None
    acceptance: Note
    depends_on: tuple[Positive, ...] = Field(default=(), max_length=5)
    question: Goal | None = None


class Plan(Contract):
    items: tuple[Item, ...] = Field(min_length=1, max_length=6)

    @model_validator(mode="after")
    def ordered(self) -> Self:
        goals: set[str] = set()
        for index, item in enumerate(self.items, 1):
            deps = item.depends_on
            goal = item.goal.strip().casefold()
            if goal in goals or len(set(deps)) != len(deps) or any(i >= index for i in deps):
                raise ValueError("Use distinct goals and earlier, one-based dependencies")
            goals.add(goal)
        return self


class Target(Contract):
    @property
    def workflow_limit(self) -> OutputLimit:
        return "unlimited" if self.max_tokens == "unlimited" else min(4096, self.max_tokens)

    session: Key
    selection: Selection
    chat_revision: Positive | None = None
    max_tokens: OutputLimit


class Scoped(Contract):
    project: ProjectRef


class ListWork(Scoped):
    op: Literal["list"]
    before: Count = 0
    exclude_synthetic: StrictBool = False


class Inspect(Scoped):
    op: Literal["inspect"]
    work_session_id: Key
    run_id: Key


class Submit(Scoped):
    op: Literal["submit"]
    request_id: Key
    instruction: Instruction
    plan: Plan
    target: Target
    from_proposal: StrictBool = False
    confirmed: StrictBool

    @model_validator(mode="after")
    def approved(self) -> Self:
        if not self.confirmed:
            raise ValueError("Review the plan before submitting")
        return self


class Control(Scoped):
    work_session_id: Key
    run_id: Key
    version: Positive


class Cancel(Control):
    op: Literal["cancel"]


class Continue(Control):
    op: Literal["continue"]
    request_id: Key
    decision: Note
    target: Target


class Pin(Contract):
    work_session_id: Key
    run_id: Key
    revision: Positive


class CopyContext(Scoped):
    op: Literal["copy_context"]
    pin: Pin
    version: Positive
    language: Literal["en", "zh-CN"]


class Handoff(Contract):
    pin: Pin
    version: Positive
    text: str = Field(min_length=1, max_length=2400)


class Prepare(Scoped):
    op: Literal["prepare"]
    pin: Pin
    epoch: Count
    conversation_id: Key
    target: Target


class WorkReference(Contract):
    pin: Pin
    token: Key


class Material(Contract):
    discussion: str | None = Field(default=None, min_length=1, max_length=1800)
    revision: Positive
    origin: Origin
    goal: Goal
    constraints: Note | None
    decision: Note | None
    draft: str = Field(min_length=1, max_length=6000)
    citations: tuple[Note, ...] = Field(min_length=1, max_length=8)


class Preview(Contract):
    reference: WorkReference
    material: Material
    endpoint: str = Field(min_length=1, max_length=150)
    model: str = Field(min_length=1, max_length=128)
    max_tokens: OutputLimit


type Request = Annotated[
    ListWork | Inspect | CopyContext | Prepare | Submit | Cancel | Continue,
    Field(discriminator="op"),
]


class Evidence(Contract):
    source: Literal["instruction", "decision", "previous", "dependency"]
    index: Positive | None = Field(default=None, le=5)
    quote: str = Field(min_length=1, max_length=180, pattern=r"\S")

    @model_validator(mode="after")
    def reference(self) -> Self:
        if (self.source == "dependency") != (self.index is not None):
            raise ValueError("Only dependency references take an index")
        return self


class Delivery(Contract):
    draft: str | None = Field(default=None, min_length=1, max_length=6000, pattern=r"\S")
    evidence: tuple[Evidence, ...] = Field(default=(), max_length=8)
    question: Goal | None = None

    @model_validator(mode="after")
    def shape(self) -> Self:
        if self.question:
            if self.draft or self.evidence:
                raise ValueError("A pending decision is not a result")
        elif not self.draft or not self.evidence:
            raise ValueError("Draft and evidence required")
        return self


class Dependency(Contract):
    work_session_id: Key
    run_id: Key
    revision: Positive


class SourceLocator(Contract):
    chat: Key
    event: Key
    created: Positive


type PointKind = Literal[
    "goal",
    "fact",
    "constraint",
    "option",
    "hypothesis",
    "decision",
    "question",
    "conflict",
    "withdrawn",
]
type ShortPoint = Annotated[str, Field(min_length=1, max_length=72, pattern=r"^[^\r\n]+$")]


class DiscussionPoint(Contract):
    kind: PointKind
    text: ShortPoint = Field(repr=False)
    source: SourceLocator
    from_self: StrictBool


class Discussion(Contract):
    draft_pending: StrictBool = False
    updated_at_ms: Positive | None = None
    changed_events: tuple[Key, ...] = Field(default=(), max_length=16)
    through: SourceLocator
    points: tuple[DiscussionPoint, ...] = Field(min_length=1, max_length=16)

    @model_validator(mode="after")
    def consistent(self) -> Self:
        if self.draft_pending and not self.changed_events:
            raise ValueError("Pending draft requires a source")
        if len(set(self.changed_events)) != len(self.changed_events) or not set(
            self.changed_events
        ).issubset(p.source.event for p in self.points):
            raise ValueError("Invalid update sources")
        if any(p.source.chat != self.through.chat for p in self.points):
            raise ValueError("Mixed conversations")
        if sum(p.kind == "goal" for p in self.points) != 1:
            raise ValueError("Expected a single goal")
        return self


class DiscussionView(DiscussionPoint):
    available: StrictBool


class Summary(Dependency):
    created_at_ms: Positive | None = Field(default=None, le=8_640_000_000_000_000)
    source: SourceLocator | None = None
    goal: Goal
    phase: Phase
    version: Positive
    origin: Origin
    question: Goal | None = None
    dependencies: tuple[Key, ...] = Field(default=(), max_length=5)
    model: str = Field(min_length=1, max_length=128)
    endpoint: str = Field(min_length=1, max_length=150)


class ListEntry(Summary):
    brief: str | None = Field(default=None, min_length=1, max_length=96, pattern=r"^[^\r\n]+$")


class Record(Summary):
    project: ProjectRef
    epoch: Count
    provider: str = Field(min_length=1, max_length=40)
    max_tokens: OutputLimit
    config_revision: Positive | None = None
    instruction: Instruction | None = None
    constraints: Note | None = None
    acceptance: Note
    decision: Note | None = None
    previous_run_id: Key | None = None
    inputs: tuple[Dependency, ...] = Field(default=(), max_length=5)
    source_event: Key | None = None
    delivery: Delivery | None = None
    receipt: ModelReceipt | None = None


class DraftUpdate(Contract):
    state: Literal["queued", "updating", "stale", "synced"]
    events: tuple[Key, ...] = Field(min_length=1, max_length=16)
    updated_at_ms: Positive | None = None


class Page(Scoped):
    draft_update: DraftUpdate | None = None
    discussion: tuple[DiscussionView, ...] = Field(default=(), max_length=16)
    handoff: Handoff | None = None
    preview: Preview | None = None
    head: Pin | None = None
    sessions: tuple[ListEntry, ...] = Field(default=(), max_length=12)
    detail: Record | None = None
    next_before: Positive | None = None
    active: Count
    waiting: Count
