import type { MemoryField } from "../ipc/projects.ts";
import type { Project } from "./research.ts";

export type Suggestion = { field: Exclude<MemoryField, "station_guide">; value: string };
export const limits = { objective: 240, background: 500, guide: 360, station_guide: 360 };

export function safeExcerpt(text: string, maxLength = 500) {
  return !!text.trim() && [...text].length <= maxLength &&
    !/-----BEGIN .*PRIVATE KEY|\bBearer\s+|\bsk-[a-z0-9_-]{12,}|(?:api[_-]?key|password|secret|token|密钥|密码)["']?\s*[:=]/i.test(text);
}

// Offer only explicit statements from the selected user turn. No background history scan.
export function extractSuggestions(message: string): Suggestion[] {
  const found: Suggestion[] = [];
  for (const part of message.split(/[。！？!?；;\n]|\.\s+|[，,](?=\s*(?:我|希望|以后|请|先给|目标|I\s|please))/i)) {
    const value = part.trim();
    if (!safeExcerpt(value) || /^(本次|这次|仅这|今天|this time|just for|today)/i.test(value)) continue;
    let field: Suggestion["field"];
    if (/^(?:我的目标|项目目标|目标是|我?希望|我想|我计划|my goal|i want|our goal|i plan)/i.test(value))
      field = "objective";
    else if (/^(?:以后|请|我喜欢|我偏好|我不喜欢|先给|回答时|优先|please|i prefer|always|start with)/i.test(value))
      field = "guide";
    else if (/^(?:我在|我正在|我是|我的受众|项目背景|我们在|i am|i'm|we are|my audience)/i.test(value))
      field = "background";
    else continue;
    if (value.length <= limits[field] && !found.some((s) => s.value === value)) found.push({ field, value });
    if (found.length >= 5) break;
  }
  return found;
}

// Only allow a verbatim quote. A model cannot widen scope, authorize a save or invent content.
export function parseSuggestion(reply: string, excerpt: string): Suggestion | undefined {
  try {
    const parsed: unknown = JSON.parse(reply);
    if (!parsed || typeof parsed !== "object" || Object.keys(parsed).length !== 2 ||
        !("field" in parsed) || !("value" in parsed)) return;
    const { field, value } = parsed;
    if ((field !== "objective" && field !== "background" && field !== "guide") ||
        typeof value !== "string" || value !== value.trim() || !safeExcerpt(value) ||
        value.length > limits[field] || !excerpt.includes(value) || /[\r\n]/.test(value)) return;
    return { field, value };
  } catch {
    return;
  }
}

// The automatic path is deliberately narrower than explicit selection.
function normalized(value: string) {
  return value.trim().toLowerCase()
    .replace(/^(?:(?:我的目标|项目目标|目标)(?:是|为|[：:])|(?:my|our) goal is\s+)/, "")
    .replace(/[。.!！\s]+$/, "").trim();
}

export function suggestionKey(projectId: string, item: Suggestion) {
  return [projectId, item.field, normalized(item.value)].join("/");
}

function lasting(item: Suggestion) {
  const { value, field } = item;
  if (/这次|本次|今天|临时|暂时|假如|比如|例如|可能|是否|要不要|[吗呢么]$|(?:this time|just for|today|maybe|for example)\b/i.test(value)) return false;
  if (field === "objective") {
    if (/^(?:我?希望|我想|我计划)(?:你|请|知道|了解|看看?|问|让你|找|比较|对比|研究一下|试试|帮我)/.test(value)) return false;
    return /^(?:(?:我的目标|项目目标|目标)(?:是|为|[：:])|我计划|(?:my|our) goal is |i plan to ).+/i.test(value)
      || /^(?:我?希望|我想|i want ).*(?:每[天周月年]|长期|持续|定期|[周年月]内|坚持|达成|达到|weekly|monthly|daily)/i.test(value);
  }
  if (field === "guide")
    return /^(?:以后|我喜欢|我偏好|我不喜欢|回答时|先给(?:我)?(?:结论|摘要|要点)|i prefer |always |start with )/i.test(value);
  return /^(?:我是|我的受众|我(?:们)?(?:正在|在)(?:做|运营|开发|负责|经营|管理|创作|筹备|研究|学习|创业)|i(?: am|'m) (?:an? |building |running |working on )|we are (?:an? |building |running )|my audience )/i.test(value);
}

export function proactiveSuggestions(message: string, project?: Project, muted?: ReadonlySet<string>): Suggestion[] {
  if (!project?.revision || ![project.id, project.stationId].every(id => /^[a-f0-9]{32}$/.test(id))) return [];
  // Never split a credential, quote, pasted context or opt-out into apparently safe fragments.
  if (!safeExcerpt(message) || /[\r\n\t@`“”「」"<>]|(?:不要|不用|别)(?:记|保存)|密码|密钥|凭据|令牌|\b(?:secret|password|token|do not remember|don't remember)\b/i.test(message)) return [];
  const statements = message.split(/(?<=[。！？!?])/).filter(part => !/[?？]$|例如|比如|假设|假如|这次|仅本次|for example|this time/i.test(part));
  const changes = new Map<Suggestion["field"], Suggestion>();
  for (const part of statements) {
    for (const item of extractSuggestions(part.replace(/\.$/, ""))) {
      if (!lasting(item) || muted?.has(suggestionKey(project.id, item))) continue;
      if (normalized(project[item.field] ?? "") === normalized(item.value)) continue;
      changes.set(item.field, item);
    }
  }
  const order = ["objective", "background", "guide"];
  return [...changes.values()].sort((a,b) => order.indexOf(a.field) - order.indexOf(b.field));
}
