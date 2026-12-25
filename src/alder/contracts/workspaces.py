"""Private IPC for read-only folder onboarding. Paths never come from the WebView."""

from enum import StrEnum
from typing import Annotated, Self

from pydantic import Field, StrictBool, StringConstraints, model_validator

from .base import Contract, Count, Positive
from .files import RedactionRecord
from .tasks import Key


class Template(StrEnum):
    CREATOR = "creator"
    BUSINESS = "business"
    ACADEMIC = "academic"
    ENGINEERING = "engineering"
    LEARNING = "learning"
    CUSTOM = "custom"


class Document(StrEnum):
    README = "README.md"
    GUIDE = "AGENTS.md"
    BACKGROUND = "BACKGROUND.md"


class SourceState(StrEnum):
    READ = "read"
    MISSING = "missing"
    SKIPPED = "skipped"


class Source(Contract):
    document: Document
    state: SourceState
    excerpt: str = Field(default="", max_length=400)
    truncated: StrictBool = False
    redactions: tuple[RedactionRecord, ...] = ()


Name = Annotated[str, StringConstraints(min_length=1, max_length=60, pattern=r"^[^\p{Cc}]+$")]
Note = Annotated[str, StringConstraints(pattern=r"^[^\x00-\x08\x0b-\x1f]+$")]


class WorkspaceProfile(Contract):
    name: Name
    template: Template
    objective: Note | None = Field(None, max_length=240)
    background: Note | None = Field(None, max_length=500)
    stage: Note | None = Field(None, max_length=80)
    guide: Note | None = Field(None, max_length=360)
    opener: Note | None = Field(None, max_length=160)
    interests: tuple[Annotated[int, Field(strict=True, ge=0, le=2)], ...] = ()

    @model_validator(mode="after")
    def canonical(self) -> Self:
        if not self.name.strip() or len(set(self.interests)) != len(self.interests):
            raise ValueError("Invalid workspace profile")
        return self


class WorkspaceRef(Contract):
    workspace_id: Key


class FolderPreview(WorkspaceRef):
    label: str = Field(min_length=1, max_length=255)
    sources: tuple[Source, ...]


class WorkspaceSave(WorkspaceRef):
    blank: StrictBool = False
    profile: WorkspaceProfile
    editing: StrictBool
    allow_search: StrictBool = False

    @model_validator(mode="after")
    def folder_only(self) -> Self:
        if self.allow_search and (self.blank or self.editing):
            raise ValueError("Only folder registration can grant access")
        return self


class WorkspaceRecord(WorkspaceRef):
    blank: StrictBool = False
    label: str = Field(min_length=1, max_length=255)
    profile: WorkspaceProfile


class WorkspaceQuery(Contract):
    after: Count = 0


class WorkspacePage(Contract):
    workspaces: tuple[WorkspaceRecord, ...]
    next_after: Positive | None
