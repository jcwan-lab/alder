"""The intent covers every physical rename, including temporary names."""

from typing import Self

from pydantic import Field, model_validator

from .base import Contract, Count, Positive, RelPath, Sha256, Text
from .enums import UndoStatus


class DryRunReport(Contract):
    writable_ids: tuple[Text, ...]
    skipped_ids: tuple[Text, ...]


class MoveIntent(Contract):
    seq: Positive
    op_id: Text
    before_relpath: RelPath
    after_relpath: RelPath
    file_sha256: Sha256


class UndoEntry(MoveIntent):
    created_dirs: tuple[RelPath, ...] = ()


class UndoLog(Contract):
    run_id: Text
    sandbox_root: str = Field(pattern="^/")
    root_device: Count
    root_inode: Count
    status: UndoStatus
    intents: tuple[MoveIntent, ...] = Field(min_length=1)
    entries: tuple[UndoEntry, ...] = ()
    error: Text | None = None

    @model_validator(mode="after")
    def check_prefix(self) -> Self:
        if len(self.entries) > len(self.intents) or (
            self.status == UndoStatus.ACTIVE and len(self.entries) != len(self.intents)
        ):
            raise ValueError("Invalid journal length")
        for seq, intent in enumerate(self.intents, 1):
            if intent.seq != seq:
                raise ValueError("Unordered intent")
        for intent, entry in zip(self.intents, self.entries):
            if intent.model_dump() != entry.model_dump(exclude={"created_dirs"}):
                raise ValueError("Journal entry differs from intent")
            if any(not entry.after_relpath.startswith(d + "/") for d in entry.created_dirs):
                raise ValueError("Unexpected directory in journal")
        return self


class RollbackResult(Contract):
    run_id: Text
    status: UndoStatus
    restored_count: Count
