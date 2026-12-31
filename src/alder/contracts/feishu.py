"""Only an explicit, live inbox request can return temporary message bodies."""

from enum import StrEnum
from typing import Annotated, Literal, Self
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, StrictBool, field_validator, model_validator

from .base import Contract, Count
from .projects import ProjectRef
from .tasks import Key

type OpenId = Annotated[str, Field(pattern=r"^ou_[a-zA-Z0-9_-]{1,96}$")]
type ChatId = Annotated[str, Field(pattern=r"^oc_[a-zA-Z0-9_-]{1,96}$")]


class Read(Contract):
    op: Literal["read"]


class Stop(Contract):
    op: Literal["disconnect"]
    connection: Key


type Label = Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[^\x00-\x1f]+$")]


class GroupTrigger(StrEnum):
    MENTION = "mention"
    MENTION_OR_NAME = "mention_or_name"
    SMART = "smart"


class PersonalRoute(Contract):
    chat_id: ChatId
    peer: OpenId | None
    trigger: GroupTrigger = GroupTrigger.MENTION_OR_NAME
    follow_thread: StrictBool = False
    # Empty means all authorized projects. A single explicit choice fixes the destination.
    project_ids: tuple[Key, ...] = Field(max_length=12)

    @model_validator(mode="after")
    def validate_route(self) -> Self:
        if self.peer is not None and (
            self.follow_thread or self.trigger != GroupTrigger.MENTION_OR_NAME
        ):
            raise ValueError("Only groups have a trigger policy")
        if len(set(self.project_ids)) != len(self.project_ids):
            raise ValueError("Duplicate candidate project")
        return self


class Windows(Contract):
    context_minutes: Literal[5, 10, 15, 30, 60, 120] = 30
    follow_minutes: Literal[5, 10, 15, 30, 60, 120] = 30
    max_minutes: Literal[30, 60, 120, 240, 480] = 120

    @field_validator("context_minutes", "follow_minutes", "max_minutes", mode="before")
    @classmethod
    def integer_minutes(cls, value: object) -> int:
        if type(value) is not int:
            raise ValueError("Expected whole minutes")
        return value

    @model_validator(mode="after")
    def validate_limit(self) -> Self:
        if self.follow_minutes > self.max_minutes:
            raise ValueError("Follow-up interval exceeds maximum duration")
        return self

    @property
    def retention_ms(self) -> int:
        return self.context_minutes * 60_000


class PersonalScope(Contract):
    owner: OpenId
    include_self: StrictBool = False
    windows: Windows = Windows()
    routes: tuple[PersonalRoute, ...] = Field(min_length=1, max_length=12)
    projects: tuple[ProjectRef, ...] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def unique(self) -> Self:
        projects = {ref.project_id for ref in self.projects}
        self_chats = sum(r.peer == self.owner for r in self.routes)
        if (
            len(projects) != len(self.projects)
            or len({r.chat_id for r in self.routes}) != len(self.routes)
            or self_chats > 1
            or (self_chats and not self.include_self)
            or any(not projects.issuperset(r.project_ids) for r in self.routes)
        ):
            raise ValueError("Invalid personal sources")
        return self


class Follow(Contract):
    op: Literal["follow"]
    since: Count | None = None
    scope: PersonalScope


type MessageId = Annotated[str, Field(pattern=r"^om_[a-zA-Z0-9_-]{1,128}$")]


class Incoming(Contract):
    chat_id: ChatId
    sender: OpenId
    sender_name: Label | None = None
    mention: str | None = Field(default=None, pattern=r"^@_user_[0-9]{1,10}$")
    message_id: MessageId
    created: Count
    parent: MessageId | None = None
    root: MessageId | None = None
    text: str = Field(min_length=1, max_length=4000, pattern=r"\S", repr=False)


class Deliver(Contract):
    op: Literal["deliver"]
    connection: Key
    messages: tuple[Incoming, ...] = Field(min_length=1, max_length=10)


class Analyze(Contract):
    op: Literal["analyze"]
    connection: Key
    scope: PersonalScope
    revision: Count
    model: str = Field(min_length=1, max_length=128)
    endpoint: str = Field(min_length=1, max_length=150)
    me: Label
    timezone: str = Field(min_length=1, max_length=80, pattern=r"^[a-zA-Z0-9_+/-]+$")
    aliases: tuple[Label | None, ...] = Field(max_length=12)
    driven: tuple[ChatId, ...] = Field(default=(), max_length=12)

    @model_validator(mode="after")
    def validate_policy(self) -> Self:
        if len(set(self.driven)) != len(self.driven) or not set(self.driven) <= {
            route.chat_id for route in self.scope.routes
        }:
            raise ValueError("Invalid drive selection")
        if not self.me.strip() or len(self.aliases) != len(self.scope.projects):
            raise ValueError("Review name and project aliases")
        names = [name.strip().casefold() for name in self.aliases if name is not None]
        if "" in names or len(names) != len(set(names)):
            raise ValueError("Ambiguous aliases")
        try:
            ZoneInfo(self.timezone)
        except (ValueError, ZoneInfoNotFoundError) as exc:
            raise ValueError("Invalid timezone") from exc
        return self


class EndAnalysis(Contract):
    op: Literal["end_analysis"]
    connection: Key
    policy: Key


class Assign(Contract):
    op: Literal["assign"]
    connection: Key
    policy: Key
    event: Key
    project: ProjectRef


class LiveRequest(Contract):
    connection: Key
    policy: Key


class Drive(LiveRequest):
    op: Literal["drive"]
    chat_id: ChatId
    enabled: StrictBool


class Inbox(LiveRequest):
    op: Literal["inbox"]
    before: Count = 0


class CreateWorkflow(LiveRequest):
    op: Literal["create_workflow"]
    chat_id: ChatId
    event: Key
    project_id: Key


type TaskKind = Literal["investigation", "research", "planning", "writing", "review", "general"]


type Explanation = Annotated[str, Field(min_length=1, max_length=120, pattern=r"^[^\x00-\x1f]+$")]


type Category = Literal[
    "chatter",
    "notice",
    "other",
    "schedule",
    "work",
    "supplement",
    "change",
    "cancel",
    "unclear",
    "blocked",
]
type Result = Literal[
    "noted",
    "review",
    "preview",
    "cancelled",
    "stale",
    "unchanged",
    "invalid",
    "failed",
    "exhausted",
    "blocked",
]


class Reason(StrEnum):
    QUEUED = "queued"
    ANALYZING = "analyzing"
    LOCAL_FILTER = "local_filter"
    THREAD_ONLY = "thread_only"
    FILTERED = "filtered"
    BLOCKED = "blocked"
    FAILED = "failed"
    INVALID = "invalid"
    EXHAUSTED = "exhausted"
    REVIEW = "review"
    TIME = "time"
    UNCLEAR_PROJECT = "unclear_project"
    NOT_PERSONAL = "not_personal"
    SCHEDULE = "schedule"
    LINKED = "linked"
    BACKGROUND = "background"
    DISABLED = "disabled"
    AUTOMATIC = "automatic"
    MANUAL = "manual"
    UNCHANGED = "unchanged"
    CANCELLED = "cancelled"
    STALE = "stale"
    UPDATED = "updated"


class ValidationIssue(StrEnum):
    JSON = "json"
    DUPLICATE = "duplicate"
    OBJECT = "object"
    KIND_MISSING = "kind_missing"
    KIND = "kind"
    OWNER_MISSING = "owner_missing"
    OWNER = "owner"
    EVIDENCE_MISSING = "evidence_missing"
    EVIDENCE = "evidence"
    QUOTE = "quote"
    TIME = "time"
    TIME_QUOTE = "time_quote"
    TASK = "task"
    TOPIC = "topic"
    BACKGROUND = "background"
    NOTES = "notes"
    PROJECT = "project"
    EXPLANATION = "explanation"
    EXTRA = "extra"


class Finding(Contract):
    event: Key
    created: Count
    category: Category
    result: Result
    project: Key | None = None
    session: Key | None = None
    deadline: str | None = Field(default=None, max_length=80)
    owner: Literal["me", "other", "unknown"] = "unknown"
    offset: Count | None = None
    length: Count | None = None
    assignable: bool = False
    # Keep the selected template through a local project correction. Never an IPC input.
    task: TaskKind = Field(default="general", exclude=True)
    explanation: Explanation | None = Field(default=None, exclude=True, repr=False)
    reason: Reason = Field(default=Reason.REVIEW, exclude=True)
    validation: ValidationIssue | None = Field(default=None, exclude=True)


class MessageView(Contract):
    seq: Count
    route: Count
    event: Key
    created: Count
    from_self: StrictBool
    sender_name: Label | None
    text: str = Field(repr=False, max_length=4000)
    mention: str | None
    evidence: str | None = Field(repr=False, max_length=180)
    explanation: Explanation | None = Field(repr=False)
    category: Category | None
    owner: Literal["me", "other", "unknown"]
    task: TaskKind
    project: Key | None
    session: Key | None
    reason: Reason
    validation: ValidationIssue | None = None
    manual: StrictBool

    @model_validator(mode="after")
    def check_validation(self) -> Self:
        if self.validation is not None and self.reason != Reason.INVALID:
            raise ValueError("Validation details require a rejected prediction")
        return self


class MessagePage(Contract):
    rows: tuple[MessageView, ...] = Field(max_length=6)
    before: Count | None = None


class Analysis(Contract):
    processed: Count = 0
    policy: Key
    revision: Count
    quiet: Count
    busy: bool
    findings: tuple[Finding, ...] = Field(max_length=100)


type Request = Annotated[
    Read
    | Stop
    | Analyze
    | EndAnalysis
    | Assign
    | Follow
    | Deliver
    | Drive
    | Inbox
    | CreateWorkflow,
    Field(discriminator="op"),
]
type Phase = Literal["offline", "receiving"]


class State(Contract):
    phase: Phase
    connection: Key | None = None
    scope: PersonalScope | None = None
    accepted: Count = 0
    ignored: Count = 0
    duplicates: Count = 0
    pending: Count = 0
    gaps: Count = 0
    revoked: bool = False
    analysis: Analysis | None = None
    messages: MessagePage | None = None
