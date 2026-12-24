"""Shared root identity, path checks and non-creating directory traversal."""

import os
import stat
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from alder.contracts.base import relative_path
from alder.contracts.sandbox import Root

DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


class SandboxError(Exception):
    """Base error for sandbox policy and deterministic execution."""


class SandboxEscapeError(SandboxError):
    """Raised when a path attempts to escape the authorized SandboxRoot."""


class SymlinkEscapeError(SandboxEscapeError):
    """Raised when a symlink resolves outside the authorized SandboxRoot."""


class ProtectedPathError(SandboxError):
    """Raised when an operation targets a protected system file or directory."""


class TargetConflictError(SandboxError):
    """Raised when a target path already exists or collides within a batch."""


class PathPolicy:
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

    @property
    def identity(self) -> Root:
        return Root(path=str(self.root), device=self.device, inode=self.inode)

    @contextmanager
    def open_directory(self, directory: Path) -> Iterator[int]:
        """Walk an already validated directory. Never create missing components."""
        fd = os.open(self.root, DIRECTORY_FLAGS)
        try:
            info = os.fstat(fd)
            if (info.st_dev, info.st_ino) != (self.device, self.inode):
                raise SandboxEscapeError("Root changed")
            for part in directory.relative_to(self.root).parts:
                if part.startswith("."):
                    raise ProtectedPathError(part)
                child = os.open(part, DIRECTORY_FLAGS, dir_fd=fd)
                os.close(fd)
                fd = child
                if os.fstat(fd).st_dev != self.device:
                    raise SandboxEscapeError("Cross-device parent")
            yield fd
        finally:
            os.close(fd)
