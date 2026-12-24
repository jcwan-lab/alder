"""Read-only task protocol. No path, prompt, credentials or arbitrary tool input."""

from typing import Annotated, Literal, NamedTuple, Self

from pydantic import Field, model_validator

from .base import Contract, Count, Positive
from .enums import GroupBy, RunKind, StudyGoal, StudySource, TaskPhase, TaskStatus

Key = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Index = Annotated[int, Field(strict=True, ge=0, lt=500)]
Likes = Annotated[int, Field(strict=True, ge=0, lt=10**12)]


class Observation(NamedTuple):
    account: Index
    topic: Index
    likes: Likes


ScaledValue = Annotated[int, Field(strict=True, ge=-(10**14), le=10**14)]


class Measurement(NamedTuple):
    subject: Index
    metric: Index
    unit: Index
    context: Index
    value: ScaledValue  # Fixed point, 4 decimal places.


class Difference(Contract):
    index: Index
    baseline: Index | None
    delta: Annotated[int, Field(strict=True, ge=-2 * 10**14, le=2 * 10**14)] | None


class RunRef(Contract):
    run_id: Key
    conversation_id: Key


class StartRun(Contract):
    request_id: Key
    conversation_id: Key
    message_id: Key
    kind: RunKind
    goal: StudyGoal | None = None
    source: StudySource
    rows: tuple[Observation, ...] = Field(default=(), max_length=500)
    measurements: tuple[Measurement, ...] = Field(default=(), max_length=500)
    confirmed: bool = Field(default=False, strict=True)
    keep: bool = Field(default=False, strict=True)
    pause_before_analysis: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def scope(self) -> Self:
        if self.kind == RunKind.SAMPLE_INSPECTION:
            if (
                self.goal
                or self.source != StudySource.SAMPLE
                or self.keep
                or self.pause_before_analysis
            ):
                raise ValueError("Inspection is limited to temporary receipts")
        elif not self.goal:
            raise ValueError("Missing research goal")
        if self.source == StudySource.PASTE:
            creators = self.goal in (StudyGoal.IDEAS, StudyGoal.PEERS)
            if (
                not self.confirmed
                or self.keep
                or bool(self.rows) != creators
                or bool(self.measurements) == creators
            ):
                raise ValueError("Only confirmed transient observations are allowed")
            for index, row in enumerate(self.rows):
                if row.account > index or row.topic > index:
                    raise ValueError("Unknown group")
            seen: set[tuple[int, int, int, int]] = set()
            for index, item in enumerate(self.measurements):
                key = (item.subject, item.metric, item.unit, item.context)
                if max(key) > index or key in seen:
                    raise ValueError("Unknown or duplicate observation")
                seen.add(key)
        elif self.rows or self.measurements or self.confirmed:
            raise ValueError("Unexpected sample override")
        return self


class Control(RunRef):
    version: Positive


class Subscription(RunRef):
    after_seq: Count


class PageRequest(Control):
    offset: Count


class RunQuery(Contract):
    before: Count = 0
    limit: Annotated[int, Field(strict=True, ge=1, le=40)] = 20


class Snapshot(RunRef):
    message_id: Key
    kind: RunKind
    goal: StudyGoal | None
    source: StudySource
    keep: bool
    status: TaskStatus
    phase: TaskPhase
    version: Positive
    last_seq: Positive
    size: Count


class Event(RunRef):
    seq: Positive
    status: TaskStatus
    phase: TaskPhase


class Replay(Contract):
    events: tuple[Event, ...] = Field(max_length=32)
    snapshot: Snapshot


class RunPage(Contract):
    runs: tuple[Snapshot, ...] = Field(max_length=40)
    next_before: Positive | None


class Metric(Contract):
    dimension: GroupBy
    excluded: bool = Field(strict=True)
    group: Index
    count: Positive
    median: float = Field(strict=True, ge=0, lt=10**12)
    left: Index
    right: Index


class SampleFile(Contract):
    name: Literal["scan_01.pdf", "scan_02.pdf", "scan_02_copy.pdf", "scan_03.pdf"]
    evidence: str = Field(min_length=1, max_length=160)
    duplicate: bool = Field(strict=True)


class SampleReport(Contract):
    files: tuple[SampleFile, ...] = Field(min_length=4, max_length=4)
    steps: int = Field(strict=True, ge=1, le=20)


class ArtifactPage(PageRequest):
    metrics: tuple[Metric, ...] = Field(max_length=96)
    differences: tuple[Difference, ...] = Field(max_length=96)
    next_offset: Positive | None
    inspection: SampleReport | None = None


class Checkpoint(Contract):
    """Next safe node and its typed inputs, never executable graph serialization."""

    graph_version: Literal[1]
    start: StartRun
    status: TaskStatus
    phase: TaskPhase
    seq: Positive
    differences: tuple[Difference, ...] = Field(default=(), max_length=500)
    metrics: tuple[Metric, ...] = Field(default=(), max_length=2000)
    inspection: SampleReport | None = None

    @model_validator(mode="after")
    def consistent(self) -> Self:
        if (self.status == TaskStatus.COMPLETED) != (self.phase == TaskPhase.DONE):
            raise ValueError("Terminal phase mismatch")
        if self.start.kind == RunKind.SAMPLE_INSPECTION:
            if (
                self.phase not in (TaskPhase.INSPECTION, TaskPhase.DONE)
                or self.metrics
                or self.differences
                or bool(self.inspection) != (self.phase == TaskPhase.DONE)
            ):
                raise ValueError("Invalid inspection")
        else:
            creator = self.start.goal in (StudyGoal.IDEAS, StudyGoal.PEERS)
            phases = (TaskPhase.ACCOUNTS, TaskPhase.TOPICS) if creator else (TaskPhase.COMPARING,)
            if self.inspection or self.phase not in (
                *phases,
                TaskPhase.CHECKING,
                TaskPhase.VERIFYING,
                TaskPhase.DONE,
            ):
                raise ValueError("Invalid research phase")
            if self.differences if creator else self.metrics:
                raise ValueError("Wrong artifact type")
            if bool(self.metrics or self.differences) != (
                self.phase in (TaskPhase.TOPICS, TaskPhase.VERIFYING, TaskPhase.DONE)
            ):
                raise ValueError("Missing or unexpected artifact")
        return self

    def snapshot(self) -> Snapshot:
        entry = self.start
        return Snapshot(
            run_id=entry.request_id,
            conversation_id=entry.conversation_id,
            message_id=entry.message_id,
            kind=entry.kind,
            goal=entry.goal,
            source=entry.source,
            keep=entry.keep,
            status=self.status,
            phase=self.phase,
            version=self.seq,
            last_seq=self.seq,
            size=len(self.metrics) + len(self.differences)
            if self.status == TaskStatus.COMPLETED
            else 0,
        )
