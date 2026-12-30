from collections.abc import Callable

from pydantic import Field

from alder.contracts.base import Contract, Positive
from alder.tools.project_read import register_read
from alder.tools.registry import ReadResult, Registry

from . import SHARED, FileRef, Matches


class Query(Contract):
    ref: FileRef
    line: Positive = Field(default=1, le=1000000)
    lines: Positive = Field(default=36, le=36)


def register(registry: Registry, read: Callable[[Query], ReadResult[Matches]]) -> None:
    register_read(
        registry,
        "read_workspace_file",
        "For implemented features use the ref on the relevant kind=source row. "
        "Do not read document rows as implementation evidence. For document requests "
        "read the requested document. Copy the selected row's ref exactly. "
        "If excerpts suffice, answer directly. Include exact return values for each branch, "
        "especially boundary cases.",
        "workspace",
        Query,
        Matches,
        read,
        SHARED,
    )
