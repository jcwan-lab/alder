"""Desktop chat data. Server-owned history cannot be supplied by the client."""

from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import Field, StrictBool, field_validator, model_validator

from alder.contracts.base import Contract
from alder.contracts.coordinator import TaskProposal
from alder.contracts.desk import Review
from alder.contracts.memory import MemoryBinding
from alder.contracts.model_options import ModelReceipt, OutputLimit, ReplyTiming, Selection
from alder.contracts.tool_calling import Name, Status, Stop, Usage
from alder.tools.projects.get_project_context import Profile
from alder.tools.projects.get_project_progress import Progress

Token = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Turn = Annotated[int, Field(strict=True, ge=1, le=1_000_000)]


class ChatError(StrEnum):
    AUTH = "model_auth"
    RATE = "model_rate_limited"
    REJECTED = "model_rejected"
    NETWORK = "model_network"
    TIMEOUT = "model_timeout"
    SERVICE = "model_service"
    RESPONSE = "model_unavailable"
    DECISION = "project_decision"
    TOOL = "project_tool"
    ACCESS = "project_access"
    LOOKUP = "project_lookup"
    SUMMARY = "project_summary"
    LIMIT = "project_limit"


class Connected(Contract):
    session: Token


class Disconnected(Contract):
    disconnected: Literal[True] = True


class SendMessage(Contract):
    chat_revision: int | None = Field(default=None, strict=True, ge=1)
    review: Review | None = None
    selection: Selection | None = None
    memory: MemoryBinding | None = None
    request_id: Token | None = None
    max_tokens: OutputLimit | None = None
    one_shot: StrictBool = False
    workspace_review: StrictBool = False
    session: Token
    conversation_id: Token
    turn: Turn
    text: str = Field(min_length=1, max_length=12000, pattern=r"\S")

    @model_validator(mode="after")
    def validate_one_shot(self) -> Self:
        if (
            self.review
            and self.review.work
            and (
                self.one_shot
                or not self.selection
                or self.selection.fast
                or not self.max_tokens
                or self.request_id
                or not self.memory
                or self.memory.mode != "rules"
            )
        ):
            raise ValueError("Work follow-ups require an explicit standard chat destination")
        if (
            self.review
            and self.one_shot
            and (self.review.recent or self.review.notes or not self.review.sources)
        ):
            raise ValueError("Editorial source review requires only approved excerpts")
        if (
            self.review
            and self.review.project
            and not self.one_shot
            and (
                not self.memory
                or self.review.project.project_id != self.memory.project_id
                or self.review.project.station_id != self.memory.station_id
                or self.review.project.revision != self.memory.revision
            )
        ):
            raise ValueError("Different project binding")
        if self.one_shot and (self.selection or self.max_tokens is not None):
            raise ValueError("Editorial calls cannot inherit conversation options")
        if self.memory and (self.one_shot or self.request_id):
            raise ValueError("Memory requires a live project turn")
        if self.workspace_review and not self.one_shot:
            raise ValueError("Workspace reviews must be isolated")
        if self.one_shot and (self.turn != 1 or self.request_id is not None):
            raise ValueError("One-shot requests cannot continue or save a chat")
        return self

    @field_validator("text")
    @classmethod
    def visible_text(cls, value: str) -> str:
        if any(ord(c) < 32 and c not in "\r\n\t" for c in value):
            raise ValueError("Unexpected control character")
        return value


class Invocation(Contract):
    name: Name
    status: Status
    shared: StrictBool
    partial: StrictBool


class ProjectPanel(Contract):
    task: TaskProposal | None = None
    usage: Usage
    stop: Stop
    calls: tuple[Invocation, ...] = Field(max_length=6)
    profile: Profile | None = None
    progress: Progress | None = None
    folder_needed: StrictBool = False


class Answer(Contract):
    panel: ProjectPanel | None = None
    timing: ReplyTiming | None = None
    receipt: ModelReceipt | None = None
    conversation_id: Token
    turn: Turn
    text: str = Field(min_length=1, max_length=24576, pattern=r"\S")
