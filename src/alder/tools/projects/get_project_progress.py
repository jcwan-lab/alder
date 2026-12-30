from collections.abc import Callable
from typing import Literal, Self

from pydantic import Field, model_validator

from alder.contracts.base import Contract, Count, Positive
from alder.contracts.enums import TaskStatus
from alder.contracts.tasks import Key
from alder.tools.project_read import register_read
from alder.tools.registry import ReadResult, Registry


class Query(Contract):
    status: Literal["completed", "pending", "running", "paused", "cancelled", "failed"] | None = (
        None
    )
    since: Count | None = Field(None, le=2**53 - 1)
    until: Positive | None = Field(None, le=2**53 - 1)

    @model_validator(mode="after")
    def interval(self) -> Self:
        if (self.since or 0) >= (self.until or 2**53 - 1):
            raise ValueError("Invalid interval")
        return self


class Receipt(Contract):
    run: Key
    status: TaskStatus
    version: Positive
    started: Count | None


class Progress(Contract):
    archived: tuple[Key, ...] = Field(default=(), max_length=10)
    receipts: tuple[Receipt, ...] = Field(max_length=10)


def register(registry: Registry, read: Callable[[Query], ReadResult[Progress]]) -> None:
    register_read(
        registry,
        "get_project_progress",
        "Show local execution receipts for project work sessions and research tasks. For completed runs use "
        "status=completed. This cannot assess code features.",
        "progress",
        Query,
        Progress,
        read,
        local_slot="progress",
    )
