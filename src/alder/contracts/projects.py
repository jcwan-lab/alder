"""Project identities belong to a registered station. No filesystem handles cross IPC."""

from typing import Annotated, Literal, Self

from pydantic import Field, StrictBool, model_validator

from .base import Contract, Positive
from .tasks import Key
from .workspaces import Note, WorkspaceProfile, WorkspaceRecord


class ProjectProfile(WorkspaceProfile):
    summary: Note | None = Field(None, max_length=500)
    excluded: tuple[Literal["intro", "guide", "background"], ...] = ()

    @model_validator(mode="after")
    def unique_roles(self) -> Self:
        if len(set(self.excluded)) != len(self.excluded):
            raise ValueError("Duplicate role")
        return self


class ProjectSave(Contract):
    station_id: Key
    profile: ProjectProfile
    request_id: Key
    project_id: Key | None = None
    revision: Positive | None = None

    @model_validator(mode="after")
    def editing(self) -> Self:
        if (self.revision is None) != (self.project_id is None):
            raise ValueError("Edit requires identity and revision")
        return self


class ProjectRef(Contract):
    station_id: Key
    project_id: Key
    revision: Positive


class ProjectRecord(ProjectRef):
    profile: ProjectProfile


class ProjectPage(Contract):
    projects: tuple[ProjectRecord, ...] = Field(max_length=1)
    next_after: Positive | None


MemoryField = Literal["objective", "background", "guide", "station_guide"]
MemorySource = Literal["user_message", "manual", "report_review"]
MemoryText = Annotated[
    str, Field(strict=True, min_length=1, max_length=500, pattern=r"^[^\p{Cc}]+$")
]


class MemoryDraft(ProjectRef):
    field: MemoryField
    source: MemorySource
    value: MemoryText

    @model_validator(mode="after")
    def allowed_value(self) -> Self:
        limit = {"objective": 240, "background": 500}.get(self.field, 360)
        if not self.value.strip() or len(self.value) > limit or self.value.strip() != self.value:
            raise ValueError("Invalid memory value")
        return self


class MemoryPreview(MemoryDraft):
    candidate_id: Key
    previous: Note | None = Field(None, max_length=500)


class MemoryDecision(Contract):
    candidate_id: Key
    confirm: StrictBool


class MemoryReceipt(Contract):
    candidate_id: Key
    project: ProjectRecord | None = None
    station: WorkspaceRecord | None = None
