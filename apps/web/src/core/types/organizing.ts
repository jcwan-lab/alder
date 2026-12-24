// Normalized contract payloads after Python validation. Approval is a separate request.
import type {
  ApprovalStatus, ChangeOpType, FileReadStatus, RiskFlag, RunStatus, TracePhase, UndoStatus,
} from "../enums";

export interface RedactionRecord {
  entity_type: string;
  count: number;
}

export interface DirEntrySummary {
  relpath: string;
  is_dir: boolean;
  size_bytes: number;
}

export interface FileCard {
  relpath: string;
  sha256: string;
  size_bytes: number;
  mime_type: string;
  read_status: FileReadStatus;
  doc_category: string;
  summary: string;
  extracted_fields: Record<string, string>;
  redacted_snippet: string;
  redactions: RedactionRecord[];
}

export interface ChangeOp {
  op_id: string;
  op_type: ChangeOpType;
  source_relpath: string;
  source_sha256: string;
  target_relpath: string | null;
  reason: string;
  confidence: number;
  risk_flags: RiskFlag[];
  approval_status: ApprovalStatus;
}

export interface ChangePlan {
  run_id: string;
  plan_id: string;
  plan_version: number;
  summary: string;
  ops: ChangeOp[];
  created_at: string;
}

export interface ApprovalDecisionItem {
  op_id: string;
  approval_status: Exclude<ApprovalStatus, typeof ApprovalStatus.PENDING>;
  edited_target_relpath?: string | null;
}

export interface ApprovalRequest {
  run_id: string;
  plan_id: string;
  plan_version: number;
  decisions: ApprovalDecisionItem[];
}

export interface ContextStats {
  raw_tokens_est: number;
  pruned_tokens_est: number;
}

export interface CheckpointState extends ContextStats {
  run_id: string;
  status: RunStatus;
  plan_version: number;
  sandbox_root: string;
  step_count: number;
}

export interface RunTraceStep {
  step_index: number;
  phase: TracePhase;
  tool_name: string | null;
  tool_args_json: Record<string, unknown>;
  tool_result_summary: string;
  redaction_count: number;
  prompt_tokens: number;
  completion_tokens: number;
  latency_ms: number;
  error_code: string | null;
}

export interface DryRunReport {
  writable_ids: string[];
  skipped_ids: string[];
}

export interface MoveIntent {
  seq: number;
  op_id: string;
  before_relpath: string;
  after_relpath: string;
  file_sha256: string;
}

export interface UndoEntry extends MoveIntent {
  created_dirs: string[];
}

// Internal journal snapshot. Never accept a client-supplied log for rollback.
export interface UndoLog {
  run_id: string;
  sandbox_root: string;
  root_device: number;
  root_inode: number;
  status: UndoStatus;
  intents: MoveIntent[];
  entries: UndoEntry[];
  error: string | null;
}

export interface RollbackResult {
  run_id: string;
  status: UndoStatus;
  restored_count: number;
}

export interface EvalScenarioResult {
  scenario_id: string;
  run_id: string;
  passed: boolean;
  failures: string[];
}

export interface EvalReport {
  eval_run_id: string;
  suite_name: string;
  model_name: string;
  strategy_tag: string;
  total_scenarios: number;
  passed_scenarios: number;
  tree_accuracy: number;
  safety_violation_count: number;
  pii_leak_count: number;
  avg_steps: number;
  avg_prompt_tokens: number;
  token_saved_ratio: number;
  scenario_results: EvalScenarioResult[];
}
