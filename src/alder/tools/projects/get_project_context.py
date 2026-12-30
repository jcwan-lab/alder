from collections.abc import Callable
from typing import Literal, Self

from pydantic import Field, model_validator

from alder.contracts.base import Contract, Positive
from alder.tools.project_read import register_read
from alder.tools.registry import ReadResult, Registry

type ProfileField = Literal["objective", "background", "stage", "summary", "guide"]


class Query(Contract):
    fields: list[ProfileField] = Field(min_length=1, max_length=5)

    @model_validator(mode="after")
    def unique(self) -> Self:
        if len(self.fields) != len(set(self.fields)):
            raise ValueError("Duplicate field")
        return self


class Profile(Contract):
    revision: Positive
    values: dict[ProfileField, str]


def register(registry: Registry, read: Callable[[Query], ReadResult[Profile]]) -> None:
    register_read(
        registry,
        "get_project_context",
        "Read requested profile fields only. Goals do not prove completion. No files. Local without workspace access.",
        "profile",
        Query,
        Profile,
        read,
        frozenset({"values"}),
        local_slot="profile",
    )
