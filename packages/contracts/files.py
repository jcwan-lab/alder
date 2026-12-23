"""Bounded, redacted facts returned by read-only tools."""

from typing import Annotated

from pydantic import Field

from .base import Contract, Count, Positive, RelPath, Sha256, Text
from .enums import FileReadStatus


class DirEntrySummary(Contract):
    relpath: RelPath
    is_dir: Annotated[bool, Field(strict=True)]
    size_bytes: Count


class RedactionRecord(Contract):
    entity_type: Text
    count: Positive


class FileCard(Contract):
    relpath: RelPath
    sha256: Sha256
    size_bytes: Count
    mime_type: Text
    read_status: FileReadStatus
    doc_category: Text
    summary: str = Field(max_length=300)
    extracted_fields: dict[str, str] = Field(default_factory=dict)
    redacted_snippet: str = Field(default="", max_length=2000)
    redactions: tuple[RedactionRecord, ...] = ()
