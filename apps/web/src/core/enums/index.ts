// Canonical domain enums mirrored from packages/contracts/enums.py.
// Verified automatically by tests/test_enum_sync.py.

export const ProviderMode = {
  CLOUD_OPENAI: "cloud_openai",
  LOCAL_OLLAMA: "local_ollama",
} as const;
export type ProviderMode = (typeof ProviderMode)[keyof typeof ProviderMode];

export const RunStatus = {
  PENDING: "pending",
  INSPECTING: "inspecting",
  WAITING_APPROVAL: "waiting_approval",
  COMMITTING: "committing",
  COMMITTED: "committed",
  ROLLED_BACK: "rolled_back",
  REJECTED: "rejected",
  FAILED: "failed",
} as const;
export type RunStatus = (typeof RunStatus)[keyof typeof RunStatus];

export const FileReadStatus = {
  OK: "ok",
  TRUNCATED: "truncated",
  ENCRYPTED: "encrypted",
  CORRUPTED: "corrupted",
  BINARY_ONLY: "binary_only",
} as const;
export type FileReadStatus = (typeof FileReadStatus)[keyof typeof FileReadStatus];

export const ChangeOpType = {
  MOVE: "move",
  RENAME: "rename",
  SKIP: "skip",
  FLAG_DUPLICATE: "flag_duplicate",
  NEEDS_REVIEW: "needs_review",
} as const;
export type ChangeOpType = (typeof ChangeOpType)[keyof typeof ChangeOpType];

export const ApprovalStatus = {
  PENDING: "pending",
  APPROVED: "approved",
  EDITED_AND_APPROVED: "edited_and_approved",
  REJECTED: "rejected",
} as const;
export type ApprovalStatus = (typeof ApprovalStatus)[keyof typeof ApprovalStatus];

export const RiskFlag = {
  NAME_CONFLICT: "name_conflict",
  DUPLICATE_CONTENT: "duplicate_content",
  UNREADABLE_FILE: "unreadable_file",
  SUSPECTED_INJECTION: "suspected_injection",
  LOW_CONFIDENCE: "low_confidence",
} as const;
export type RiskFlag = (typeof RiskFlag)[keyof typeof RiskFlag];

export const UndoStatus = {
  PREPARING: "preparing",
  ACTIVE: "active",
  ROLLED_BACK: "rolled_back",
  FAILED: "failed",
} as const;
export type UndoStatus = (typeof UndoStatus)[keyof typeof UndoStatus];

export const TracePhase = {
  PLAN: "plan",
  TOOL_CALL: "tool_call",
  CONTEXT_PRUNE: "context_prune",
  GUARDRAIL: "guardrail",
  CHECKPOINT: "checkpoint",
} as const;
export type TracePhase = (typeof TracePhase)[keyof typeof TracePhase];
