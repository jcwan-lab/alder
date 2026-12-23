"""Trusted read adapter. No paths or scope changes are accepted from the model."""

import os
import stat
from pathlib import Path
from threading import Event

from packages.executor.errors import ExecutorError
from packages.executor.sandbox import SandboxPolicy
from packages.runtime.tools.fs_read import Entry, Inventory

MAX_ENTRIES = 4096
MAX_BYTES = 8 * 1024 * 1024


def _entry(relpath: str, info: os.stat_result) -> Entry:
    return Entry(
        relpath,
        stat.S_ISDIR(info.st_mode),
        info.st_size,
        info.st_mtime_ns,
        info.st_ino,
        info.st_ctime_ns,
    )


class InspectionGrant:
    """Created by the service only after explicit start on an authorized root."""

    def __init__(self, root: Path) -> None:
        self._policy = SandboxPolicy(root)
        self._revoked = Event()

    def revoke(self) -> None:
        self._revoked.set()

    def check_access(self) -> None:
        if self._revoked.is_set():
            raise PermissionError("Inspection revoked")
        info = self._policy.root.lstat()
        if (info.st_dev, info.st_ino) != (self._policy.device, self._policy.inode):
            raise PermissionError("Root changed")

    def scan(self, depth: int) -> Inventory:
        self.check_access()
        entries: list[Entry] = []
        remaining = MAX_ENTRIES
        truncated = False

        def visit(directory: Path, levels: int) -> None:
            nonlocal remaining, truncated
            # Borrow M1's descriptor walk. The last component is never opened.
            with self._policy._parent(directory / "entry") as fd, os.scandir(fd) as children:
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
                        if info.st_dev != self._policy.device:
                            truncated = True
                            continue
                        if not is_dir and (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1):
                            truncated = True
                            continue
                        entries.append(_entry(relpath, info))
                        if is_dir:
                            if levels > 1:
                                visit(path, levels - 1)
                            else:
                                truncated = True
                    except (ExecutorError, OSError, UnicodeError):
                        self.check_access()
                        truncated = True
                        continue

        try:
            visit(self._policy.root, depth)
        except ExecutorError:
            raise PermissionError("Directory unavailable") from None
        self.check_access()
        return Inventory(tuple(sorted(entries, key=lambda item: item.relpath)), truncated)

    def read(self, entry: Entry) -> bytes:
        self.check_access()
        if entry.size > MAX_BYTES:
            raise PermissionError("File exceeds inspection budget")
        try:
            path = self._policy.resolve(entry.relpath)
            with self._policy._parent(path) as fd:
                flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
                with os.fdopen(os.open(path.name, flags, dir_fd=fd), "rb") as stream:
                    info = os.fstat(stream.fileno())
                    if (
                        not stat.S_ISREG(info.st_mode)
                        or info.st_dev != self._policy.device
                        or info.st_nlink != 1
                        or _entry(entry.relpath, info) != entry
                    ):
                        raise PermissionError("File changed")
                    self.check_access()
                    data = stream.read(entry.size + 1)
                    after = os.stat(path.name, dir_fd=fd, follow_symlinks=False)
                    if len(data) != entry.size or _entry(entry.relpath, after) != entry:
                        raise PermissionError("File changed")
        except ExecutorError:
            raise PermissionError("File unavailable") from None
        self.check_access()
        return data
