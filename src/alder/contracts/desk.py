"""Scoped read operations and explicit per-turn context."""

from typing import Annotated, Literal, Self

from pydantic import Field, StrictBool, model_validator

from .base import Contract, Count, Positive
from .projects import ProjectRef
from .tasks import Key
from .work import WorkReference

type DestinationModel = Annotated[
    str, Field(max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/-]*$")
]

type ToolName = Literal["list", "find", "search", "read"]
type FieldName = Literal["objective", "background", "guide", "station_guide", "summary", "stage"]


class ReadPlan(Contract):
    tool: ToolName
    query: str = Field(default="", max_length=120)
    index: Count = Field(default=0, le=4095)
    line: Positive = Field(default=1, le=1000000)

    @model_validator(mode="after")
    def args(self) -> Self:
        if (self.tool in ("find", "search")) != bool(self.query.strip()):
            raise ValueError("Invalid search")
        if self.tool != "read" and self.line != 1:
            raise ValueError("Unexpected line")
        return self


class DeskRequest(Contract):
    op: Literal[
        "allow_local",
        "search_status",
        "restore_search",
        "allow_search",
        "stop_search",
        "browse",
        "enable_auto",
        "disable_auto",
        "status",
        "open",
        "lookup",
        "revoke",
        "cancel",
        "forget",
        "agent",
        "apply",
    ]
    request: Key
    station_id: Key | None = None
    project: ProjectRef | None = None
    path: str | None = Field(None, max_length=4096)
    grant: Key | None = None
    plan: ReadPlan | None = None
    session: Key | None = None
    conversation: Key | None = None
    field: FieldName | None = None
    prompt: str | None = Field(None, min_length=1, max_length=800)
    model: DestinationModel | None = None
    target: Literal["station", "project"] | None = None
    value: str | None = Field(None, min_length=1, max_length=500)
    sources: tuple[Key, ...] | None = Field(None, min_length=1, max_length=4)
    epoch: Count | None = None

    @model_validator(mode="after")
    def operation(self) -> Self:
        required = {
            "agent": {"project", "grant", "session", "prompt", "model"},
            "apply": {"project", "grant", "target", "value", "sources", "epoch"},
            "status": set(),
            "allow_local": {"station_id"},
            "search_status": {"station_id"},
            "restore_search": {"station_id", "session"},
            "allow_search": {"station_id", "session"},
            "stop_search": {"station_id"},
            "browse": {"project"},
            "enable_auto": {"station_id", "session", "path"},
            "disable_auto": {"station_id", "session", "grant"},
            "open": {"project", "path"},
            "lookup": {"project", "grant", "plan"},
            "revoke": {"project", "grant"},
            "cancel": {"session", "conversation"},
            "forget": {"project", "field", "epoch"},
        }
        supplied = {k for k in type(self).model_fields if getattr(self, k) is not None}
        if supplied - {"op", "request"} != required[self.op]:
            raise ValueError("Invalid operation arguments")
        return self


class Citation(Contract):
    index: Count
    path: str = Field(min_length=1, max_length=512)
    version: Key
    first: Count = 0
    last: Count = 0
    excerpt: str = Field(default="", max_length=1600)
    token: Key | None = None


class DeskResult(Contract):
    request: Key
    epoch: Count
    enabled: StrictBool
    readable: StrictBool = False
    grant: Key | None = None
    items: tuple[Citation, ...] = Field(default=(), max_length=30)
    partial: StrictBool = False
    skipped: Count = 0


class QuotedTurn(Contract):
    question: str = Field(min_length=1, max_length=12000)
    answer: str = Field(min_length=1, max_length=24576)


class Review(Contract):
    work: WorkReference | None = None
    task_conversation: Key | None = None
    project_tools: Literal["en", "zh"] | None = None
    auto_grant: Key | None = None
    private_turn: StrictBool = False
    endpoint: str = Field(min_length=1, max_length=150)
    model: DestinationModel
    recent: tuple[QuotedTurn, ...] = Field(default=(), max_length=6)
    notes: dict[FieldName, str] = Field(default_factory=dict, max_length=6)
    sources: tuple[Key, ...] = Field(default=(), max_length=4)
    project: ProjectRef | None = None
    epoch: Count | None = None

    @model_validator(mode="after")
    def scope(self) -> Self:
        if self.work and (
            not self.project
            or self.epoch is None
            or not self.private_turn
            or self.project_tools
            or self.task_conversation
            or self.auto_grant
            or self.recent
            or self.notes
            or self.sources
        ):
            raise ValueError("Work references require a separate project turn")
        if self.task_conversation and not self.project_tools:
            raise ValueError("Task proposals require project tools")
        if self.project_tools and (
            not self.project
            or self.epoch is None
            or self.private_turn
            or self.notes
            or self.sources
        ):
            raise ValueError("Project tools require a dedicated reviewed project turn")
        if self.auto_grant and (self.sources or self.notes or self.private_turn):
            raise ValueError("Separate manual and automatic sources")
        if (self.sources or self.notes or self.auto_grant) and (
            self.project is None or self.epoch is None
        ):
            raise ValueError("Missing project scope")
        if len(set(self.sources)) != len(self.sources) or any(
            not v or len(v) > 500 for v in self.notes.values()
        ):
            raise ValueError("Invalid reference")
        if sum(len(t.question) + len(t.answer) for t in self.recent) > 30000:
            raise ValueError("History exceeds transport budget")
        return self
