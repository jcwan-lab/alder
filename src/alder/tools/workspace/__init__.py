"""Lease-bound references. Never accept a path or a raw inventory index."""

from enum import StrEnum
from pathlib import PurePosixPath
from typing import Annotated

from pydantic import Field

from alder.contracts.base import Contract, Count

# Short opaque aliases for the model to copy. Only the host holds the lease.
type FileRef = Annotated[str, Field(pattern=r"^f[0-9a-f]{12}$")]
type PageRef = Annotated[str, Field(pattern=r"^p[0-9a-f]{12}$")]


class FileKind(StrEnum):
    SOURCE = "source"
    DOCUMENT = "document"
    CONFIG = "config"
    OTHER = "other"


def file_kind(path: str) -> FileKind:
    """Label an already authorized relative path without opening the file."""
    match PurePosixPath(path).suffix.lower():
        case ".txt" | ".md" | ".mdx" | ".rst":
            return FileKind.DOCUMENT
        case ".toml" | ".yaml" | ".yml" | ".json":
            return FileKind.CONFIG
        case (
            ".py"
            | ".rs"
            | ".go"
            | ".java"
            | ".c"
            | ".h"
            | ".cpp"
            | ".ts"
            | ".tsx"
            | ".js"
            | ".jsx"
            | ".css"
            | ".html"
            | ".vue"
            | ".swift"
            | ".kt"
            | ".sql"
            | ".rb"
        ):
            return FileKind.SOURCE
        case _:
            return FileKind.OTHER


class Hit(Contract):
    path: str = Field(min_length=1, max_length=512)
    kind: FileKind
    ref: FileRef
    first: Count
    last: Count
    excerpt: str = Field(max_length=1600)


class Matches(Contract):
    files: tuple[Hit, ...] = Field(max_length=10)
    next_page: PageRef | None = None


SHARED = frozenset({"files", "next_page"})
