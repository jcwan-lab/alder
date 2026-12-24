import { TaskStatus, TaskPhase } from "../enums/index.ts";
import type { Snapshot } from "../ipc/taskTypes.ts";
import type { Copy } from "./workspace.ts";
import type { Report, Goal } from "./research.ts";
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

export const questions: Record<Goal, Copy> = {
  models: ["Which model results can you compare fairly?", "哪些实验结果能放在一起比较？"],
  products: ["How do products differ under the same conditions?", "同等条件下，各家产品差在哪？"],
  peers: ["Which accounts and topics deserve a closer look?", "哪些账号和选题值得进一步看？"],
  industry: ["Do industry reports agree on the same question?", "不同报告对同一问题的判断一致吗？"],
  technology: ["How do the options perform under your conditions?", "在你的使用条件下，各个方案表现如何？"],
  ideas: ["Which topics are worth testing again?", "哪些选题值得再试一次？"],
};

export const studyExamples: Record<Goal, Copy> = {
  models: ["Compare accuracy and latency on the same test set.", "在同一测试集上比较准确率和延迟。"],
  products: ["Compare the monthly cost and storage per seat.", "比较不同套餐的每席月费与存储空间。"],
  peers: [
    "Compare likes across three accounts seven days after posting.",
    "比较三个账号发布七天后的点赞表现。",
  ],
  industry: ["Check market size estimates from two agencies.", "核对两家机构给出的市场规模数据。"],
  technology: [
    "Compare response time and peak memory under the same load.",
    "在相同负载下比较响应时间与峰值内存。",
  ],
  ideas: ["Pick two topics to test over the next two weeks.", "从过往作品中挑出两个选题，安排两周对照实验。"],
};
