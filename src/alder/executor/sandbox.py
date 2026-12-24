"""A single path policy for preflight, commit and undo."""

import errno
import hashlib
import os
import stat
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from alder.sandbox.policy import DIRECTORY_FLAGS, PathPolicy

from .errors import HashMismatchError, ProtectedPathError, SandboxEscapeError
from .rename import rename_exclusive


class SandboxPolicy(PathPolicy):
    @contextmanager
    def _parent(self, path: Path, created: list[str] | None = None) -> Iterator[int]:
        """Re-open each component with no-follow, including after mkdir."""
        if created is None:
            with self.open_directory(path.parent) as fd:
                yield fd
            return

        fd = os.open(self.root, DIRECTORY_FLAGS)
        try:
            info = os.fstat(fd)
            if (info.st_dev, info.st_ino) != (self.device, self.inode):
                raise SandboxEscapeError("Root changed")
            parent = Path()
            for part in path.parent.relative_to(self.root).parts:
                parent /= part
                try:
                    child = os.open(part, DIRECTORY_FLAGS, dir_fd=fd)
                except FileNotFoundError:
                    os.mkdir(part, mode=0o700, dir_fd=fd)
                    created.append(parent.as_posix())
                    child = os.open(part, DIRECTORY_FLAGS, dir_fd=fd)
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
