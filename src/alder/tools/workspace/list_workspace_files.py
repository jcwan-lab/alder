from collections.abc import Callable

from pydantic import StrictBool

from alder.contracts.base import Contract
from alder.tools.project_read import register_read
from alder.tools.registry import ReadResult, Registry

from . import SHARED, Matches, PageRef


class Query(Contract):
    page: PageRef | None = None
    source_only: StrictBool | None = None


def register(registry: Registry, read: Callable[[Query], ReadResult[Matches]]) -> None:
    register_read(
        registry,
        "list_workspace_files",
        "For implemented functionality or code refactors set source_only=true. "
        "For a general file list or documentation use {}. Read by ref. "
        "Continue with page=next_page alone.",
        "workspace",
        Query,
        Matches,
        read,
        SHARED,
    )
