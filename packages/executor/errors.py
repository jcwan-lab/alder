"""Domain errors for sandbox path policy and transactional execution."""


class ExecutorError(Exception):
    """Base error for deterministic sandbox execution."""


class SandboxEscapeError(ExecutorError):
    """Raised when a path attempts to escape the authorized SandboxRoot."""


class SymlinkEscapeError(SandboxEscapeError):
    """Raised when a symlink resolves outside the authorized SandboxRoot."""


class ProtectedPathError(ExecutorError):
    """Raised when an operation targets a protected system file or directory."""


class HashMismatchError(ExecutorError):
    """Raised when a file changed on disk since inspection or commit."""


class TargetConflictError(ExecutorError):
    """Raised when a target path already exists or collides within a batch."""


class ApprovalError(ExecutorError):
    """The batch is empty or contains a row without explicit approval."""


class RecoveryRequiredError(ExecutorError):
    """The journal or disk state cannot support a safe automatic transition."""
