"""Trusted inspection contracts. Entries and live readers never cross IPC."""

from dataclasses import dataclass
from enum import StrEnum
from typing import Protocol

from .base import Contract, Count, Positive, Text
from .tasks import Key


class Root(Contract):
    path: Text
    device: Count
    inode: Count


class ReadStep(StrEnum):
    SAMPLE = "sample"
    PLANNING = "planning"


class ReadScope(Contract):
    run_id: Key
    step: ReadStep
    version: Positive
    root: Root


@dataclass(frozen=True)
class Entry:
    relpath: str
    is_dir: bool
    size: int
    modified_ns: int
    inode: int
    changed_ns: int
    scope_id: str


@dataclass(frozen=True)
class Inventory:
    entries: tuple[Entry, ...]
    truncated: bool


class Reader(Protocol):
    def check_access(self) -> None: ...
    def scan(self, depth: int) -> Inventory: ...
    def read(self, entry: Entry) -> bytes: ...
