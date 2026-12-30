import { TaskStatus, TaskPhase } from "../enums/index.ts";
import type { Snapshot } from "../ipc/taskTypes.ts";
import type { Copy } from "./workspace.ts";
import type { Report } from "./research.ts";
import { comparison } from "./comparisons.ts";

export function sameStudy(old: Snapshot, next: Snapshot) {
  return (
    old.run_id === next.run_id &&
    old.conversation_id === next.conversation_id &&
    old.message_id === next.message_id &&
    old.goal === next.goal &&
    old.source === next.source &&
    old.kind === next.kind &&
    old.keep === next.keep &&
    next.version >= old.version &&
    next.last_seq >= old.last_seq
  );
}

const phases: Record<TaskPhase, Copy> = {
  checking: ["Check data", "检查资料"],
  accounts: ["Accounts", "对比账号"],
  topics: ["Topics", "对比选题"],
  comparing: ["Match metrics", "对齐口径"],
  verifying: ["Check results", "核对计算"],
  done: ["Report", "生成报告"],
  inspection: ["Inspect", "巡检"],
};

export function studySteps(report: Report) {
  const order: TaskPhase[] = comparison(report.goal)
    ? [TaskPhase.CHECKING, TaskPhase.COMPARING, TaskPhase.VERIFYING, TaskPhase.DONE]
    : [TaskPhase.CHECKING, TaskPhase.ACCOUNTS, TaskPhase.TOPICS, TaskPhase.VERIFYING, TaskPhase.DONE];
  return {
    labels: order.map((phase) => phases[phase]),
    index: order.indexOf(report.backend?.phase ?? TaskPhase.DONE),
  };
}

export function studyStatus(report: Report): Copy {
  if (report.syncFailed) return ["Refresh status", "刷新状态"];
  const snap = report.backend;
  switch (snap?.status) {
    case TaskStatus.PAUSED:
      return ["Paused · Resume", "已暂停 · 继续研究"];
    case TaskStatus.CANCELLED:
      return ["Cancelled", "已取消"];
    case TaskStatus.FAILED:
      return ["Analysis stopped", "分析停止"];
    case TaskStatus.PENDING:
      return ["Queued", "等待执行"];
    case TaskStatus.RUNNING:
      return phases[snap.phase];
    default:
      return ["View report", "查看报告"];
  }
}
