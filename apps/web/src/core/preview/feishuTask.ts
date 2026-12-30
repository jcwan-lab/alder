import type { Copy } from "./workspace.ts";

type Template = { title: Copy; purpose: Copy };

// Only known goals from the sidecar are safe to use as chat titles.
const templates = new Map<string, Template>([
  ["飞书 · 工作任务 / Feishu task", {
    title: ["Feishu · Task", "飞书 · 工作任务"],
    purpose: ["Outline the requested deliverable, missing information and next steps.", "梳理交付目标、信息缺口和下一步。"],
  }],
  ["飞书 · 问题排查 / Feishu investigation", {
    title: ["Feishu · Investigation", "飞书 · 问题排查"],
    purpose: ["Separate symptoms from hypotheses. Suggest checks and evidence needed to verify each cause.", "区分现象与原因假设，列出验证步骤和所需证据。"],
  }],
  ["飞书 · 调研分析 / Feishu research", {
    title: ["Feishu · Research", "飞书 · 调研分析"],
    purpose: ["Compare options, trade-offs and evidence gaps. Do not invent findings or sources.", "比较可选方案、取舍与证据缺口，不编造结论或来源。"],
  }],
  ["飞书 · 方案规划 / Feishu planning", {
    title: ["Feishu · Planning", "飞书 · 方案规划"],
    purpose: ["Propose steps, dependencies, risks and decisions. Do not commit on anyone's behalf.", "列出步骤、依赖、风险和待确认的决定。"],
  }],
  ["飞书 · 内容起草 / Feishu writing", {
    title: ["Feishu · Writing", "飞书 · 内容起草"],
    purpose: ["Draft the requested text using supplied facts. Mark missing details explicitly.", "依据已有事实起草内容，标明待补充的信息。"],
  }],
  ["飞书 · 评审准备 / Feishu review", {
    title: ["Feishu · Review preparation", "飞书 · 评审准备"],
    purpose: ["Draft a review checklist, missing inputs and next decision.", "准备评审清单，列出材料缺口与待决定事项。"],
  }],
]);

export function feishuTask(goal: string): Template {
  return templates.get(goal) ?? templates.get("飞书 · 工作任务 / Feishu task")!;
}
