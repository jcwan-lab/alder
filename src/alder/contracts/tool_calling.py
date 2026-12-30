"""Turn-bound contracts. Only definitions, calls and explicitly shared results go on wire."""

from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import Field, JsonValue, StrictBool, model_validator

from .base import Contract, Count, Positive
from .coordinator import TaskIntent
from .model_options import ModelId, Revision
from .projects import ProjectRef

SELECT_EVIDENCE = "select_evidence"

type Object = dict[str, JsonValue]
type Name = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{0,63}$")]
type CallId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,128}$")]
type Question = Annotated[str, Field(min_length=1, max_length=12000, pattern=r"\S")]
type Option = Annotated[str, Field(max_length=120, pattern=r"\S")]


class ProtocolKind(StrEnum):
    CHAT = "chat_completions"
    MESSAGES = "messages"


class ToolMode(StrEnum):
    NATIVE = "native"
    JSON = "verified_json"
    DISABLED = "disabled"


class Status(StrEnum):
    OK = "ok"
    EMPTY = "empty"
    DENIED = "denied"
    STALE = "stale"
    INVALID = "invalid"
    UNAVAILABLE = "unavailable"
    LIMIT = "limit"


class Stop(StrEnum):
    ANSWER = "answer"
    LOCAL = "local"
    ASK = "ask_user"
    CANCELLED = "cancelled"
    STALE = "stale"
    INVALID = "invalid"
    UNAVAILABLE = "unavailable"
    LIMIT = "limit"
    DENIED = "denied"


class Interrupted(Exception):
    def __init__(self, reason: Stop) -> None:
        self.reason = reason
        super().__init__(reason.value)


class Binding(Contract):
    """Host snapshot, including the effective allowlists for this purpose and recipient."""

    request_id: Revision
    session: Revision
    model: ModelId
    protocol: ProtocolKind
    mode: ToolMode = ToolMode.DISABLED
    project: ProjectRef | None = None
    epoch: Count
    purpose: Name
    grants: frozenset[Name] = frozenset()
    excluded: frozenset[Name] = frozenset()
    share: frozenset[Name] = frozenset()


class Limits(Contract):
    requests: Positive = Field(default=4, le=16)
    calls: Positive = Field(default=6, le=32)
    seconds: float = Field(default=30, strict=True, gt=0, le=120)
    result_bytes: Positive = Field(default=32768, le=131072)
    token_budget: Positive = Field(default=64000, le=1000000)
    output_reserve: Positive = Field(default=1024, le=16384)


class Definition(Contract):
    name: Name
    description: Annotated[str, Field(max_length=512, pattern=r"\S")]
    parameters: Object


class ToolCall(Contract):
    call_id: CallId
    name: Name
    arguments: Object


class Clarification(Contract):
    question: Annotated[str, Field(max_length=240, pattern=r"\S")]
    options: list[Option] = Field(min_length=2, max_length=5)

    @model_validator(mode="after")
    def distinct(self) -> Self:
        if len({o.strip().casefold() for o in self.options}) != len(self.options):
            raise ValueError("Duplicate choice")
        return self


class Decision(Contract):
    text: Annotated[str, Field(max_length=24576, pattern=r"\S")] | None = None
    calls: tuple[ToolCall, ...] = Field(default=(), max_length=8)

    @model_validator(mode="after")
    def one_action(self) -> Self:
        if bool(self.text) == bool(self.calls):
            raise ValueError("Expected an answer or calls")
        if len({c.call_id for c in self.calls}) != len(self.calls):
            raise ValueError("Duplicate call ID")
        if len(self.calls) > 1 and any(c.name == Stop.ASK for c in self.calls):
            raise ValueError("Cannot combine a question with data access")
        return self


class ToolResult(Contract):
    call_id: CallId
    status: Status
    source: Name
    data: Object
    partial: StrictBool = False


class Exchange(Contract):
    calls: tuple[ToolCall, ...] = Field(min_length=1, max_length=8)
    results: tuple[ToolResult, ...]

    @model_validator(mode="after")
    def paired(self) -> Self:
        ids = [c.call_id for c in self.calls]
        if len(set(ids)) != len(ids) or ids != [r.call_id for r in self.results]:
            raise ValueError("Unpaired tool result")
        return self


class Usage(Contract):
    requests: Count
    calls: Count
    result_bytes: Count
    reserved_tokens: Count
    elapsed_ms: Count


class TurnReply(Contract):
    task: TaskIntent | None = None
    request_id: Revision
    stop: Stop
    usage: Usage
    answer: str | None = None
    ask: Clarification | None = None
    local_results: tuple[ToolResult, ...] = ()


class ReadPolicy(Contract):
    name: Name
    description: Annotated[str, Field(max_length=512, pattern=r"\S")]
    version: Positive
    permission: Name
    purpose: Name
    access: Literal["read"]
    max_bytes: Positive = Field(le=32768)
    project_required: StrictBool = True


class TurnRequest(Contract):
    binding: Binding
    question: Question
    limits: Limits = Limits()
    stream: StrictBool = False
