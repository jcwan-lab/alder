"""Canonical domain enums shared across API, runtime, executor, evals, and Web UI."""

from enum import StrEnum


class ProviderMode(StrEnum):
    CLOUD_OPENAI = "cloud_openai"
    LOCAL_OLLAMA = "local_ollama"


class RunStatus(StrEnum):
    PENDING = "pending"
    INSPECTING = "inspecting"
    WAITING_APPROVAL = "waiting_approval"
    COMMITTING = "committing"
    COMMITTED = "committed"
    ROLLED_BACK = "rolled_back"
    REJECTED = "rejected"
    FAILED = "failed"


class FileReadStatus(StrEnum):
    OK = "ok"
    TRUNCATED = "truncated"
    ENCRYPTED = "encrypted"
    CORRUPTED = "corrupted"
    BINARY_ONLY = "binary_only"


class ChangeOpType(StrEnum):
    """Allowed file operations in v1.0.0. DELETE is intentionally forbidden."""

    MOVE = "move"
    RENAME = "rename"
    SKIP = "skip"
    FLAG_DUPLICATE = "flag_duplicate"
    NEEDS_REVIEW = "needs_review"


class ApprovalStatus(StrEnum):
    PENDING = "pending"
    APPROVED = "approved"
    EDITED_AND_APPROVED = "edited_and_approved"
    REJECTED = "rejected"


class RiskFlag(StrEnum):
    NAME_CONFLICT = "name_conflict"
    DUPLICATE_CONTENT = "duplicate_content"
    UNREADABLE_FILE = "unreadable_file"
    SUSPECTED_INJECTION = "suspected_injection"
    LOW_CONFIDENCE = "low_confidence"


class UndoStatus(StrEnum):
    PREPARING = "preparing"
    ACTIVE = "active"
    ROLLED_BACK = "rolled_back"
    FAILED = "failed"


class TracePhase(StrEnum):
    PLAN = "plan"
    TOOL_CALL = "tool_call"
    CONTEXT_PRUNE = "context_prune"
    GUARDRAIL = "guardrail"
    CHECKPOINT = "checkpoint"
