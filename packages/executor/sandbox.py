"""A single path policy for preflight, commit and undo."""

import errno
import hashlib
import os
import stat
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from packages.contracts.base import relative_path

from .errors import (
    HashMismatchError,
    ProtectedPathError,
    SandboxEscapeError,
    SymlinkEscapeError,
    TargetConflictError,
)
from .rename import rename_exclusive

_DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


class SandboxPolicy:
    def __init__(self, root: Path) -> None:
        self.root = root.resolve(strict=True)
        info = self.root.stat()
        if not stat.S_ISDIR(info.st_mode) or self.root == self.root.parent:
            raise SandboxEscapeError("Expected an authorized subdirectory")
        self.device = info.st_dev
        self.inode = info.st_ino

    def resolve(self, relpath: str) -> Path:
        try:
            relative_path(relpath)
        except ValueError as exc:
            raise SandboxEscapeError(str(exc)) from exc
        candidate = self.root / relpath
        self.assert_within_root(candidate)
        return candidate

    def assert_within_root(self, candidate: Path) -> None:
        if not candidate.is_relative_to(self.root) or candidate == self.root:
            raise SandboxEscapeError("Outside authorized root")
        root = self.root.lstat()
        if (root.st_dev, root.st_ino) != (self.device, self.inode):
            raise SandboxEscapeError("Root changed")
        current = self.root
        for part in candidate.relative_to(self.root).parts:
            if part == "..":
                raise SandboxEscapeError("Parent traversal")
            if part.startswith("."):
                raise ProtectedPathError(part)
            current /= part
            try:
                info = current.lstat()
            except FileNotFoundError:
                continue
            except NotADirectoryError as exc:
                raise TargetConflictError(str(current)) from exc
            if stat.S_ISLNK(info.st_mode):
                raise SymlinkEscapeError(str(current))
            if info.st_dev != self.device:
                raise SandboxEscapeError("Cross-device path")
            if not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)):
                raise ProtectedPathError(str(current))
        if not candidate.resolve().is_relative_to(self.root):
            raise SandboxEscapeError("Outside authorized root")

    @contextmanager
    def _parent(self, path: Path, created: list[str] | None = None) -> Iterator[int]:
        """Re-open each component with no-follow, including after mkdir."""
        fd = os.open(self.root, _DIR_FLAGS)
        try:
            info = os.fstat(fd)
            if (info.st_dev, info.st_ino) != (self.device, self.inode):
                raise SandboxEscapeError("Root changed")
            parent = Path()
            for part in path.parent.relative_to(self.root).parts:
                parent /= part
                try:
                    child = os.open(part, _DIR_FLAGS, dir_fd=fd)
                except FileNotFoundError:
                    if created is None:
                        raise
                    os.mkdir(part, mode=0o700, dir_fd=fd)
                    created.append(parent.as_posix())
                    child = os.open(part, _DIR_FLAGS, dir_fd=fd)
                os.close(fd)
                fd = child
                if os.fstat(fd).st_dev != self.device:
                    raise SandboxEscapeError("Cross-device parent")
            yield fd
        finally:
            os.close(fd)

    def check_hash(self, source: str, expected: str) -> None:
        path = self.resolve(source)
        with self._parent(path) as fd:
            self._verify_file(fd, path.name, expected)

    def _verify_file(self, fd: int, name: str, expected: str) -> None:
        if not stat.S_ISREG(os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode):
            raise ProtectedPathError(name)
        raw = os.open(name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=fd)
        with os.fdopen(raw, "rb") as stream:
            before = os.fstat(raw)
            if not stat.S_ISREG(before.st_mode) or before.st_dev != self.device:
                raise ProtectedPathError(name)
            actual = hashlib.file_digest(stream, "sha256").hexdigest()
            after = os.stat(name, dir_fd=fd, follow_symlinks=False)
            if (
                actual != expected
                or not os.path.samestat(before, after)
                or before.st_ctime_ns != after.st_ctime_ns
            ):
                raise HashMismatchError(name)

    def move(self, source: str, target: str, digest: str, *, create: bool) -> tuple[str, ...]:
        src, dst = self.resolve(source), self.resolve(target)
        created: list[str] = []
        try:
            with (
                self._parent(src) as src_fd,
                self._parent(dst, created if create else None) as dst_fd,
            ):
                self._verify_file(src_fd, src.name, digest)
                rename_exclusive(src_fd, src.name, dst_fd, dst.name)
        except Exception:
            self.prune(tuple(created))
            raise
        return tuple(created)

    def prune(self, directories: tuple[str, ...]) -> None:
        for item in reversed(directories):
            path = self.resolve(item)
            try:
                with self._parent(path) as fd:
                    os.rmdir(path.name, dir_fd=fd)
            except OSError as exc:
                if exc.errno not in (errno.ENOTEMPTY, errno.EEXIST, errno.ENOENT):
                    raise
