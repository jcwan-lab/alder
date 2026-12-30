"""Mode preferences are public metadata. Only live requests may carry a session."""

from typing import Annotated, Literal, Self

from pydantic import Field, StrictBool, model_validator

from .base import Contract, Count, Positive
from .enums import TaskStatus
from .model_options import Effort, ModelId, ModelReceipt, OutputLimit, Revision
from .projects import ProjectRef
from .tasks import Key
from .work import Goal, Plan

type Projects = Annotated[tuple[ProjectRef, ...], Field(min_length=1, max_length=12)]


class Mode(Contract):
    provider: Literal[
        "Ollama", "OpenAI compatible", "vLLM", "Gemini", "OpenAI", "DeepSeek", "Claude"
    ]
    endpoint: str = Field(min_length=1, max_length=150)
    model: ModelId
    effort: Effort | None = None
    max_tokens: OutputLimit


class Budget(Contract):
    calls: Annotated[int, Field(strict=True, ge=1, le=1000)] | Literal["unlimited"] = 20
    tokens: Annotated[int, Field(strict=True, ge=512, le=5000000)] | Literal["unlimited"] = 50000

    def allows(self, used_calls: int, used_tokens: int, reserve: int = 1) -> bool:
        """Check the next call against each enabled daily limit."""
        return (self.calls == "unlimited" or used_calls < self.calls) and (
            self.tokens == "unlimited" or used_tokens + reserve <= self.tokens
        )


class Resume(Contract):
    profile: ModelId
    projects: Projects


class Defaults(Contract):
    resume: Resume | None = None
    chat_revision: Count = 0
    background_revision: Count = 0
    conversation: Mode | None = None
    background: Mode | None = None
    budget: Budget = Budget()
    # Only a form preference. Live authorization still requires ConfigureBackground.
    selected_project_ids: Annotated[tuple[Key, ...], Field(min_length=1, max_length=12)] | None = (
        None
    )

    @model_validator(mode="after")
    def unique_selection(self) -> Self:
        ids = self.selected_project_ids
        if ids is not None and len(set(ids)) != len(ids):
            raise ValueError("Duplicate project selection")
        return self


class Inspect(Contract):
    op: Literal["read"]


class Configure(Contract):
    revision: Count
    session: Key
    catalog: Revision
    model: ModelId
    effort: Effort | None = None
    max_tokens: OutputLimit


class ConfigureChat(Configure):
    op: Literal["conversation"]


class ConfigureBackground(Configure):
    op: Literal["background"]
    max_tokens: Annotated[int, Field(strict=True, ge=256, le=4096)] | Literal["unlimited"]
    budget: Budget
    projects: Projects
    profile: ModelId | None = None
    restore: StrictBool = False

    @model_validator(mode="after")
    def unique_projects(self) -> Self:
        if len({ref.project_id for ref in self.projects}) != len(self.projects):
            raise ValueError("Duplicate project")
        return self


class Disable(Contract):
    op: Literal["disable"]
    revision: Count


class Classify(Contract):
    op: Literal["classify"]
    preview: StrictBool = False
    source: Literal["synthetic"]
    revision: Positive
    event_id: Key
    text: str = Field(min_length=1, max_length=1200, pattern=r"\S")


class TaskIntent(Contract):
    action: Literal["cancel", "plan", "continue"]
    plan: Plan | None = None
    target: Goal | None = None
    run_id: Key | None = None

    @model_validator(mode="after")
    def operation(self) -> Self:
        if (self.action == "plan") != bool(self.plan):
            raise ValueError("Missing or unexpected plan")
        if self.action not in ("cancel", "continue") and (self.target or self.run_id):
            raise ValueError("Unexpected cancellation target")
        return self


class TaskProposal(Contract):
    proposal_id: Key
    project: ProjectRef
    intent: TaskIntent
    version: Positive | None = None


class Confirm(Contract):
    op: Literal["confirm"]
    proposal: TaskProposal


class TaskReceipt(Contract):
    proposal_id: Key
    run_id: Key
    status: TaskStatus
    version: Positive


type Request = Annotated[
    Inspect | ConfigureChat | ConfigureBackground | Disable | Classify | Confirm,
    Field(discriminator="op"),
]


class Classification(Contract):
    kind: Literal["chatter", "unclear", "work"]
    project: int | None = Field(default=None, strict=True, ge=1, le=12)

    @model_validator(mode="after")
    def target(self) -> Self:
        if (self.kind == "work") != (self.project is not None):
            raise ValueError("Only an assigned work item may have a project")
        return self


class Outcome(Contract):
    event_id: Key
    kind: Literal["chatter", "unclear", "work", "duplicate", "invalid", "failed"]
    project_id: Key | None = None
    receipt: ModelReceipt | None = None


class State(Defaults):
    task: TaskReceipt | None = None
    status: Literal["off", "ready", "reconnect", "refresh", "unauthorized", "exhausted", "failed"]
    projects: tuple[ProjectRef, ...] = ()
    used_calls: Count
    used_tokens: Count
    outcome: Outcome | None = None

    def can_reserve(self, size: int) -> bool:
        return self.budget.allows(self.used_calls, self.used_tokens, size)
