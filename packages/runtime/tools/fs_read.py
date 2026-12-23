"""Bounded directory views. Only inspection-local references leave the reader."""

from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Annotated, Protocol
from uuid import uuid4

from pydantic import Field

from packages.contracts.base import Contract, Count
from packages.contracts.files import RedactionRecord
from packages.runtime.redactor import LocalRedactor

FileRef = Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]


@dataclass(frozen=True)
class Entry:
    relpath: str
    is_dir: bool
    size: int
    modified_ns: int
    inode: int
    changed_ns: int


@dataclass(frozen=True)
class Inventory:
    entries: tuple[Entry, ...]
    truncated: bool


class Reader(Protocol):
    def check_access(self) -> None: ...
    def scan(self, depth: int) -> Inventory: ...
    def read(self, entry: Entry) -> bytes: ...


class ListArgs(Contract):
    depth: int = Field(default=2, strict=True, ge=1, le=5)
    offset: int = Field(default=0, strict=True, ge=0, le=4096)
    limit: int = Field(default=25, strict=True, ge=1, le=50)


class DisplayEntry(Contract):
    ref: FileRef | None
    untrusted_path: str = Field(max_length=256)
    path_truncated: bool
    suffix: str
    is_dir: bool
    size_bytes: Count
    modified_ns: int
    redactions: tuple[RedactionRecord, ...]


class DirectoryPage(Contract):
    entries: tuple[DisplayEntry, ...]
    files_in_scope: Count
    next_offset: Count | None
    truncated: bool


class Inspection:
    """One instance per authorized run, never reused after a scope change."""

    def __init__(self, reader: Reader) -> None:
        self.reader = reader
        self.redactor = LocalRedactor()
        self._files: dict[str, Entry] = {}
        self._refs: dict[Entry, str] = {}
        self._scans: dict[int, Inventory] = {}

    def page(self, args: ListArgs) -> DirectoryPage:
        self.reader.check_access()
        if args.depth not in self._scans:
            self._scans[args.depth] = self.reader.scan(args.depth)
        inventory = self._scans[args.depth]
        end = args.offset + args.limit
        entries = []
        for item in inventory.entries[args.offset : end]:
            ref = None
            if not item.is_dir:
                ref = self._refs.setdefault(item, uuid4().hex)
                self._files[ref] = item
            display = self.redactor.redact(item.relpath)
            entries.append(
                DisplayEntry(
                    ref=ref,
                    untrusted_path=display.text[:256],
                    path_truncated=len(display.text) > 256,
                    suffix=PurePosixPath(display.text).suffix[:16] if ref else "",
                    size_bytes=item.size,
                    modified_ns=item.modified_ns,
                    is_dir=item.is_dir,
                    redactions=display.records,
                )
            )
        self.reader.check_access()
        return DirectoryPage(
            entries=tuple(entries),
            files_in_scope=sum(not item.is_dir for item in inventory.entries),
            next_offset=end if end < len(inventory.entries) else None,
            truncated=inventory.truncated or end < len(inventory.entries),
        )

    def resolve(self, ref: str) -> Entry:
        self.reader.check_access()
        entry = self._files.get(ref)
        if entry is None:
            raise PermissionError("Unknown inspection reference")
        return entry
