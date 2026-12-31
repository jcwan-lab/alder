import type { ChatMessage, Source, ValidationIssue } from "../../core/ipc/feishuPersonal.ts";

type Say = (en: string, zh: string) => string;

const issues: Record<ValidationIssue, [string, string]> = {
  notes: ["Could not verify the proposed summary changes against their sources.", "摘要变更缺少有效依据，已保留原有内容。"],
  background: ["Invalid or duplicate background references.", "背景消息编号无效或重复。"],
  topic: ["The workflow reference is missing or invalid.", "模型未提供有效的工作流编号。"],
  json: ["The model returned invalid JSON.", "模型返回的 JSON 无法解析。"],
  duplicate: ["The model returned duplicate fields.", "模型返回的 JSON 包含重复字段。"],
  object: ["Expected a single JSON object.", "模型没有返回单个 JSON 对象。"],
  kind_missing: ["The message category is missing.", "模型未返回消息类别。"],
  kind: ["The message category is unrecognized.", "无法识别模型返回的消息类别。"],
  owner_missing: ["The assignee is missing.", "模型未返回任务负责人。"],
  owner: ["The assignee value is invalid.", "模型返回的负责人标记无效。"],
  evidence_missing: ["The model did not quote the message.", "模型没有提供原文引用。"],
  evidence: ["Expected a nonblank quote of up to 180 characters.", "原文引用须为非空文本，且不超过 180 个字符。"],
  quote: ["The quote does not match the message.", "模型引用的内容与消息原文不符。"],
  time: ["The time format or date is invalid.", "模型返回的时间格式或日期无效。"],
  time_quote: ["The time is absent from the quoted text.", "模型提取的时间不在引用原文中。"],
  task: ["The task type is unrecognized.", "无法识别模型返回的任务类型。"],
  project: ["The project number is invalid.", "模型返回的项目编号无效。"],
  explanation: ["The explanation must be a single line of up to 120 characters.", "判断说明须为单行文本，且不超过 120 个字符。"],
  extra: ["The model returned unexpected fields.", "模型返回了未约定的字段。"],
};

export function messageText(message: ChatMessage, say: Say) {
  const { text, mention } = message;
  return mention && /^@_user_\d+$/.test(mention)
    ? text.replace(/@_user_\d+\b/g, token => token === mention ? say("@me", "@我") : token)
    : text;
}

export function decision(message: ChatMessage, source: Source, ui: Say) {
  // The assessment follows the original message, independently of app navigation.
  const input = message.text ?? "";
  const say: Say = /[\u3400-\u9fff]/u.test(input) ? (_, zh) => zh
    : /[a-z]/i.test(input) ? en => en : ui;
  const heading = say("Model assessment", "模型判断");
  const { reason, category, owner, evidence } = message;
  const linked = reason === "linked" && category === "supplement" && !!message.session;
  const reasons = {
    background: say("Used in the first draft for a later request.", "已用于后续委托的首稿。"),
    queued: say("Waiting for analysis", "等待分析"),
    analyzing: say("Analyzing this message", "正在分析这条消息"),
    thread_only: say("Thread replies can only add context to the existing workflow.", "这条回复仅允许补充原工作流，不能新建、改期或取消。"),
    local_filter: source.trigger === "mention"
      ? say("No direct mention. No model call.", "没有 @ 我，未调用模型。")
      : say("No mention or name match. No model call.", "没有 @ 我或点名，未调用模型。"),
    filtered: category === "chatter" ? say("Small talk, no action needed.", "闲聊，无需处理。")
      : category === "notice" ? say("Notice, no action needed.", "普通通知，无需处理。")
      : category === "other" || (owner === "other" && (category === "work" || category === "schedule"))
      ? say("Assigned to someone else.", "任务交给了其他人。")
      : say("No task for you.", "没有交给你的任务。"),
    blocked: say("Blocked by a safety check.", "消息未通过安全检查。"),
    failed: say("Processing failed. Check the connection and model.", "处理失败，请检查连接和模型。"),
    invalid: message.validation ? say(...issues[message.validation])
      : say("The model response failed validation.", "模型返回的结果未通过校验。"),
    exhausted: say("Daily limit reached.", "常驻额度不足。"),
    review: category === "supplement" ? say("Could not confirm a single workflow.", "无法确定对应的工作流。")
      : say("Intent is unclear.", "意图不明确。"),
    time: say("No clear upcoming date or time was found.", "未能确认有效且未过期的日期或时间。"),
    unclear_project: say("Choose the project manually.", "无法确定归属项目，可手动选择。"),
    not_personal: owner === "other" ? say("Assigned to someone else.", "任务交给了其他人。") : owner === "me"
      ? say("Another account was mentioned. Check the assignee.", "消息提及了其他账号，请核对负责人。")
      : say("The assignee is unclear.", "模型未能确定负责人。"),
    schedule: say("Calendar information only.", "仅识别到日程安排。"),
    linked: linked ? say("Added to the discussion. Open the workflow for the latest draft.", "已补充到原工作流，展开可查看最新草稿。")
      : say("Related to an existing workflow.", "与现有工作流相关。"),
    disabled: say("Auto-create was off for this message.", "这条消息未开启自动驱动。"),
    automatic: say("Assignment and project confirmed.", "已确认任务交给你处理，项目归属明确。"),
    manual: say("Only this message was used.", "仅使用了这条消息。"),
    unchanged: say("The workflow is unchanged.", "工作流无需变更。"),
    cancelled: say("The workflow was cancelled.", "工作流已取消。"),
    stale: say("Superseded by a newer message.", "已有更新的消息。"),
    updated: say("Updated the existing workflow.", "已更新原工作流。"),
  };
  const categories = {
    supplement: say("Follow-up", "任务补充"),
    chatter: say("Small talk", "闲聊"), notice: say("Notice", "通知"), other: say("Assigned to someone else", "他人的任务"),
    schedule: say("Schedule", "日程"), work: say("Task", "工作任务"), change: say("Change", "任务变更"),
    cancel: say("Cancellation", "取消任务"), unclear: say("Unclear", "意图不明"), blocked: say("Risk", "风险内容"),
  };
  const tasks = {
    investigation: say("Investigation", "问题排查"), research: say("Research", "调研分析"),
    planning: say("Planning", "方案规划"), writing: say("Writing", "内容起草"),
    review: say("Review", "评审准备"), general: categories.work,
  };
  const assigned = owner === "me" ? say("Assigned to me", "交给我") : owner === "other"
    ? say("Assigned to others", "交给他人") : say("Assignee unclear", "负责人不明");
  const basis = reason !== "background" && category && evidence ? [category === "work" ? tasks[message.task] : categories[category],
    category === "work" || category === "schedule" ? assigned : null, message.explanation?.trim(), "“" + evidence + "”",
  ].filter(Boolean).join(" · ") : null;
  const tone: "done" | "busy" | "quiet" | "skip" = linked || ["automatic", "manual", "updated", "cancelled", "background"].includes(reason) ? "done"
    : ["queued", "analyzing"].includes(reason) ? "busy"
    : ["filtered", "local_filter", "blocked"].includes(reason) ? "quiet" : "skip";
  const status = reason === "background" ? say("Background", "已作背景") :
    linked ? say("Linked", "已关联") : reason === "review" ? say("Needs review", "待核对") :
    reason === "manual" ? say("Created manually", "手动创建") :
    reason === "cancelled" ? say("Cancelled", "已取消") :
    tone === "done" ? say("Triggered", "已触发") : tone === "busy" ? say("Pending", "处理中") :
    tone === "quiet" ? say("Filtered", "已过滤") : say("Not triggered", "未触发");
  return { status, tone, detail: reasons[reason], heading, basis } as const;
}

export function destinations(source: Source, authorized: readonly string[]) {
  return authorized.filter(id => !source.project_ids.length || source.project_ids.includes(id));
}
