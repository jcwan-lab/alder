"""Keep the executor error API while sharing path failures with read-only access."""

from alder.sandbox.policy import (
    ProtectedPathError,
    SandboxEscapeError,
    SymlinkEscapeError,
    TargetConflictError,
)
from alder.sandbox.policy import SandboxError as ExecutorError

__all__ = [
    "ApprovalError",
    "ExecutorError",
    "HashMismatchError",
    "ProtectedPathError",
    "RecoveryRequiredError",
    "SandboxEscapeError",
    "SymlinkEscapeError",
    "TargetConflictError",
]


class HashMismatchError(ExecutorError):
    """Raised when a file changed on disk since inspection or commit."""


class ApprovalError(ExecutorError):
    """The batch is empty or contains a row without explicit approval."""


class RecoveryRequiredError(ExecutorError):
    """The journal or disk state cannot support a safe automatic transition."""
