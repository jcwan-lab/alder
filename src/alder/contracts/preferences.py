"""Explicitly confirmed personal preferences. Never store tools, grants or raw content."""

from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import AfterValidator, Field, StrictBool, model_validator

from .base import Contract, Count, Positive
from .enums import StudyGoal
from .filing import Choice
from .tasks import Key


class ScopeType(StrEnum):
    WORKSPACE = "workspace"  # Registered station (existing wire name).
    PROJECT = "project"
    DIRECTORY = "directory"


class PreferenceKind(StrEnum):
    FILING_LAYOUT = "filing_layout"
    RESEARCH_DEFAULT = "research_default"


class PreferenceStatus(StrEnum):
    ACTIVE = "active"
    PAUSED = "paused"


def _trimmed(value: str) -> str:
    if not value.strip() or value != value.strip():
        raise ValueError("Expected trimmed text")
    return value


ScopeId = Annotated[
    str,
    Field(strict=True, min_length=1, max_length=128, pattern=r"^[A-Za-z0-9:_-]+$"),
]
ScopeLabel = Annotated[
    str,
    Field(strict=True, min_length=1, max_length=80, pattern=r"^[^\p{Cc}\p{Zl}\p{Zp}]+$"),
    AfterValidator(_trimmed),
]
RuleNote = Annotated[
    str,
    Field(strict=True, min_length=1, max_length=160, pattern=r"^[^\p{Cc}\p{Zl}\p{Zp}]+$"),
    AfterValidator(_trimmed),
]


class ResearchRule(Contract):
    """Allowed research defaults only. Never alters tools, verification or judge thresholds."""

    goal: StudyGoal
    exclude_outlier: StrictBool = False
    default_view: Literal["report", "data", "sources"] = "report"
    note: RuleNote | None = None


class Preference(Contract):
    preference_id: Key
    scope_type: ScopeType
    scope_id: ScopeId
    scope_label: ScopeLabel
    kind: PreferenceKind
    status: PreferenceStatus = PreferenceStatus.ACTIVE
    version: Positive = 1
    source_run_id: Key | None = None
    confirmed_at: datetime
    filing: Choice | None = None
    research: ResearchRule | None = None

    @model_validator(mode="after")
    def match_kind(self) -> Self:
        if self.kind == PreferenceKind.FILING_LAYOUT:
            if self.filing is None or self.research is not None:
                raise ValueError("Expected a filing layout rule")
        elif self.research is None or self.filing is not None:
            raise ValueError("Expected a research default rule")
        return self


class PreferenceCreate(Contract):
    station_id: Key | None = None
    scope_type: ScopeType
    scope_id: ScopeId
    scope_label: ScopeLabel
    kind: PreferenceKind
    source_run_id: Key | None = None
    filing: Choice | None = None
    research: ResearchRule | None = None

    @model_validator(mode="after")
    def match_kind(self) -> Self:
        if self.kind == PreferenceKind.FILING_LAYOUT:
            if self.filing is None or self.research is not None:
                raise ValueError("Expected a filing layout rule")
        elif self.research is None or self.filing is not None:
            raise ValueError("Expected a research default rule")
        return self


class PreferenceUpdate(Contract):
    preference_id: Key
    version: Positive
    status: PreferenceStatus | None = None
    filing: Choice | None = None
    research: ResearchRule | None = None

    @model_validator(mode="after")
    def has_change(self) -> Self:
        if self.filing is not None and self.research is not None:
            raise ValueError("Cannot mix filing and research rules")
        if self.status is None and self.filing is None and self.research is None:
            raise ValueError("No preference change supplied")
        return self


class PreferenceRef(Contract):
    preference_id: Key
    version: Positive


class PreferenceQuery(Contract):
    after: Count = 0
    scope_type: ScopeType | None = None
    scope_id: ScopeId | None = None

    @model_validator(mode="after")
    def consistent_scope(self) -> Self:
        if (self.scope_type is None) != (self.scope_id is None):
            raise ValueError("Specify both scope_type and scope_id")
        return self


class MemorySettings(Contract):
    enabled: StrictBool


class PreferencePage(Contract):
    enabled: StrictBool
    preferences: tuple[Preference, ...] = Field(max_length=16)
    next_after: Positive | None
