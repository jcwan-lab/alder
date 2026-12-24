// Canonical domain enums mirrored from src/alder/contracts/enums.py.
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
  COMPLETED: "completed",
  CANCELLED: "cancelled",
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

export const RunKind = {
  RESEARCH: "research",
  SAMPLE_INSPECTION: "sample_inspection",
} as const;
export type RunKind = (typeof RunKind)[keyof typeof RunKind];

export const TaskStatus = {
  PENDING: "pending",
  RUNNING: "running",
  PAUSED: "paused",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
  FAILED: "failed",
} as const;
export type TaskStatus = (typeof TaskStatus)[keyof typeof TaskStatus];

export const TaskPhase = {
  CHECKING: "checking",
  ACCOUNTS: "accounts",
  TOPICS: "topics",
  COMPARING: "comparing",
  VERIFYING: "verifying",
  INSPECTION: "inspection",
  DONE: "done",
} as const;
export type TaskPhase = (typeof TaskPhase)[keyof typeof TaskPhase];

export const StudySource = {
  SAMPLE: "sample",
  PASTE: "paste",
} as const;
export type StudySource = (typeof StudySource)[keyof typeof StudySource];

export const StudyGoal = {
  IDEAS: "ideas",
  PEERS: "peers",
  MODELS: "models",
  PRODUCTS: "products",
  INDUSTRY: "industry",
  TECHNOLOGY: "technology",
} as const;
export type StudyGoal = (typeof StudyGoal)[keyof typeof StudyGoal];

export const GroupBy = {
  ACCOUNT: "account",
  TOPIC: "topic",
} as const;
export type GroupBy = (typeof GroupBy)[keyof typeof GroupBy];
