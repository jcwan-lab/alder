"""SandboxRoot canonicalization, path traversal, and symlink escape policy (M1 target)."""

from pathlib import Path


class SandboxPolicy:
    """Enforces strict containment within an authorized SandboxRoot."""

    def __init__(self, root: Path) -> None:
        self.root = root.resolve()

    def resolve(self, relpath: str) -> Path:
        raise NotImplementedError("SandboxPolicy.resolve is scheduled for M1")

    def assert_within_root(self, candidate: Path) -> None:
        raise NotImplementedError("SandboxPolicy.assert_within_root is scheduled for M1")
