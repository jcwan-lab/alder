from collections.abc import Callable
from typing import Literal

from pydantic import Field

from alder.contracts.base import Contract
from alder.tools.project_read import register_read
from alder.tools.registry import ReadResult, Registry

from . import SHARED, Matches


class Query(Contract):
    mode: Literal["name", "content"]
    query: str = Field(max_length=120, pattern=r"\S")


def register(registry: Registry, read: Callable[[Query], ReadResult[Matches]]) -> None:
    register_read(
        registry,
        "search_workspace",
        "Find files by name or literal content. Use returned excerpts if sufficient.",
        "workspace",
        Query,
        Matches,
        read,
        SHARED,
    )
