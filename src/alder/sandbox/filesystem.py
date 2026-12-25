"""Trusted read adapter. No paths or scope changes are accepted from the model."""

import os
import stat
from collections.abc import Callable
from pathlib import Path
from uuid import uuid4

from alder.contracts.sandbox import Entry, Inventory, Root
from alder.contracts.workspaces import Document

from .policy import PathPolicy, SandboxError

MAX_ENTRIES = 4096
MAX_BYTES = 8 * 1024 * 1024


def _entry(relpath: str, info: os.stat_result, scope_id: str) -> Entry:
    return Entry(
        relpath,
        stat.S_ISDIR(info.st_mode),
        info.st_size,
        info.st_mtime_ns,
        info.st_ino,
        info.st_ctime_ns,
        scope_id,
    )


class _BoundReader:
    """Step-local read interface. Only the grant owner controls revocation."""

    def __init__(self, root: Root, revoked: Callable[[], bool]) -> None:
        self._policy = PathPolicy(Path(root.path))
        if self._policy.identity != root:
            raise PermissionError("Root changed")
        self._revoked = revoked
        self._scope_id = uuid4().hex

    def check_access(self) -> None:
        if self._revoked():
            raise PermissionError("Inspection revoked")
        info = self._policy.root.lstat()
        if (info.st_dev, info.st_ino) != (self._policy.device, self._policy.inode):
            raise PermissionError("Root changed")

    def read(self, entry: Entry) -> bytes:
        self.check_access()
        if entry.scope_id != self._scope_id or entry.is_dir:
            raise PermissionError("Unknown inspection entry")
        if not 0 <= entry.size <= MAX_BYTES:
            raise PermissionError("File exceeds inspection budget")
        try:
            path = self._policy.resolve(entry.relpath)
            with self._policy.open_directory(path.parent) as fd:
                flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
                with os.fdopen(os.open(path.name, flags, dir_fd=fd), "rb") as stream:
                    info = os.fstat(stream.fileno())
                    if (
                        not stat.S_ISREG(info.st_mode)
                        or info.st_dev != self._policy.device
                        or info.st_nlink != 1
                        or _entry(entry.relpath, info, self._scope_id) != entry
                    ):
                        raise PermissionError("File changed")
                    self.check_access()
                    data = stream.read(entry.size + 1)
                    after = os.stat(path.name, dir_fd=fd, follow_symlinks=False)
                    if (
                        len(data) != entry.size
                        or _entry(entry.relpath, after, self._scope_id) != entry
                    ):
                        raise PermissionError("File changed")
        except SandboxError:
            raise PermissionError("File unavailable") from None
        self.check_access()
        return data


class FileReader(_BoundReader):
    """Inventory and file access for a scoped inspection grant."""

    def scan(self, depth: int, *, skip_dirs: frozenset[str] = frozenset()) -> Inventory:
        self.check_access()
        entries: list[Entry] = []
        remaining = MAX_ENTRIES
        truncated = False

        def visit(directory: Path, levels: int) -> None:
            nonlocal remaining, truncated
            with self._policy.open_directory(directory) as fd, os.scandir(fd) as children:
                for child in children:
                    self.check_access()
                    if not remaining:
                        truncated = True
                        return
                    remaining -= 1
                    relpath = (directory / child.name).relative_to(self._policy.root).as_posix()
                    try:
                        relpath.encode("utf-8")
                        path = self._policy.resolve(relpath)
                        info = child.stat(follow_symlinks=False)
                        is_dir = stat.S_ISDIR(info.st_mode)
                        if (
                            is_dir
                            and skip_dirs
                            and (child.name.startswith(".") or child.name in skip_dirs)
                        ):
                            continue
                        if info.st_dev != self._policy.device:
                            truncated = True
                            continue
                        if not is_dir and (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1):
                            truncated = True
                            continue
                        entries.append(_entry(relpath, info, self._scope_id))
                        if is_dir:
                            if levels > 1:
                                visit(path, levels - 1)
                            else:
                                truncated = True
                    except (SandboxError, OSError, UnicodeError):
                        self.check_access()
                        truncated = True
                        continue

        try:
            visit(self._policy.root, depth)
        except SandboxError:
            raise PermissionError("Directory unavailable") from None
        self.check_access()
        return Inventory(tuple(sorted(entries, key=lambda item: item.relpath)), truncated)


class WorkspaceReader(_BoundReader):
    """One native folder selection. No directory enumeration or task grant."""

    def workspace_entry(self, document: Document) -> Entry | None:
        """Look up one predefined workspace document without walking sibling folders."""
        self.check_access()
        if not isinstance(document, Document):
            raise PermissionError("Unsupported document")
        path = self._policy.resolve(document.value)
        try:
            with self._policy.open_directory(path.parent) as fd:
                info = os.stat(path.name, dir_fd=fd, follow_symlinks=False)
        except FileNotFoundError:
            return None
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_nlink != 1
            or info.st_dev != self._policy.device
            or info.st_size > 64 * 1024
        ):
            raise PermissionError("Unsupported document")
        return _entry(document.value, info, self._scope_id)
