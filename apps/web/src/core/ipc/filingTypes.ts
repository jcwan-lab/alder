import { ApprovalStatus, RunStatus } from "../enums/index.ts";
import type { Copy, Run } from "../preview/workspace.ts";

export const stages = {
  question: [RunStatus.INSPECTING, "Choose a layout", "等待选择"],
  planning: [RunStatus.INSPECTING, "Inspecting", "巡检中"],
  review: [RunStatus.WAITING_APPROVAL, "Pending review", "待审批"],
  applying: [RunStatus.COMMITTING, "Applying", "应用中"],
  applied: [RunStatus.COMMITTED, "Applied", "已应用"],
  undoing: [RunStatus.COMMITTING, "Undoing", "撤销中"],
  undone: [RunStatus.ROLLED_BACK, "Undone", "已撤销"],
  rejected: [RunStatus.REJECTED, "Rejected", "已驳回"],
  empty: [RunStatus.COMPLETED, "Nothing to move", "无需移动"],
  failed: [RunStatus.FAILED, "Inspection stopped", "巡检停止"],
  uncertain: [RunStatus.FAILED, "Check folder and journal", "需核对目录与日志"],
  revoked: [RunStatus.CANCELLED, "Access revoked", "已撤权"],
} as const;
type Stage = keyof typeof stages;
export type Choice = { option: "type" | "archive" } | { folder: string };
export type Op = {
  op_id: string;
  source_relpath: string;
  target_relpath: string | null;
  reason: string;
  source_sha256: string;
};
type Plan = { plan_id: string; run_id: string; plan_version: number; ops: Op[] };
export type FileSnapshot = {
  run_id: string;
  conversation_id: string;
  message_id: string;
  version: number;
  stage: Stage;
  demo: boolean;
  label: string | null;
  decision_id: string | null;
  decision_version: number;
  plan: Plan | null;
  changed: number;
  events: { seq: number; stage: Stage }[];
  preference_id?: string | null;
  preference_version?: number | null;
  preference_stale?: boolean;
  directory_scope_id?: string | null;
  applied_choice?: Choice | null;
};
export function stageLabel(s: FileSnapshot): Copy {
  const [, en, zh] = stages[s.stage];
  return [en, zh];
}
export function fileRecord(s: FileSnapshot, chatId: string): Run {
  const title: Copy = s.demo
    ? ["Practice folder", "练习目录"]
    : s.label
      ? [s.label, s.label]
      : ["Local folder", "本机目录"];
  return { id: s.run_id, chatId, title, status: stages[s.stage][0], changes: {}, source: "sidecar", file: s };
}
export function batch(s: FileSnapshot, selection: Record<string, string>, reject = false) {
  const p = s.plan;
  if (!p || s.stage !== "review" || p.run_id !== s.run_id) throw new Error("plan_conflict");
  const rows = p.ops.filter((o) => o.target_relpath !== null);
  if (
    !rows.length ||
    (!reject && !Object.keys(selection).length) ||
    Object.keys(selection).some((id) => !rows.some((o) => o.op_id === id))
  )
    throw new Error("invalid_selection");
  const decisions = rows.map((o) => {
    const target = reject ? undefined : selection[o.op_id];
    if (target === undefined) return { op_id: o.op_id, approval_status: ApprovalStatus.REJECTED };
    if (!target.trim()) throw new Error("invalid_target");
    return target === o.target_relpath
      ? { op_id: o.op_id, approval_status: ApprovalStatus.APPROVED }
      : {
          op_id: o.op_id,
          approval_status: ApprovalStatus.EDITED_AND_APPROVED,
          edited_target_relpath: target,
        };
  });
  return { run_id: s.run_id, plan_id: p.plan_id, plan_version: p.plan_version, decisions };
}
