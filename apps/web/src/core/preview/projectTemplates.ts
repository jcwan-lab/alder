import type { Copy } from "./workspace.ts";
import type { Goal } from "./research.ts";

type Template = {
  title: Copy;
  subtitle: Copy;
  question: Copy;
  guide: Copy;
  prompts: readonly Copy[];
};

export const projectTemplates = {
  creator: {
    title: ["Personal brand", "个人 IP 运营"],
    subtitle: ["Audience, peers and content", "定位、同行与内容选题"],
    question: ["Who is your audience? What do you publish?", "你想吸引哪些人？主要分享什么内容？"],
    guide: [
      "Tell me what viewers liked, then suggest something new to try.",
      "先告诉我观众喜欢什么，再给我几个可以试试的新点子。",
    ],
    prompts: [
      ["Compare creators in my niche", "分析同领域的同行打法"],
      ["What should I post next?", "下周拍什么？"],
      ["Compare accounts by performance", "复盘账号表现"],
    ],
  },
  business: {
    title: ["Products & business", "产品与商业研究"],
    subtitle: ["Customers, markets and competitors", "用户、市场与竞品"],
    question: ["Which customers and markets matter most?", "面向哪些用户和市场？有哪些关注的竞品？"],
    guide: [
      "Compare equivalent plans and distinguish published claims from actual tests.",
      "比较相同地区和套餐的价格，告诉我哪些是宣传，哪些经过实测。",
    ],
    prompts: [
      ["Compare competitors", "比较竞品差异"],
      ["Check industry reports", "核对行业报告"],
      ["Compare products by cost", "对比产品成本"],
    ],
  },
  academic: {
    title: ["Academic research", "学术与科研"],
    subtitle: ["Papers, hypotheses and experiments", "论文、假设与实验"],
    question: ["What hypothesis or experimental conditions matter?", "想验证什么假设？有哪些实验条件？"],
    guide: [
      "Check datasets and experimental conditions. Flag claims that need replication.",
      "先看看实验条件是否一样，告诉我哪些结论还需要验证。",
    ],
    prompts: [
      ["Compare AI models", "对比模型差异"],
      ["Review model benchmarks", "梳理模型评测条件"],
      ["Compare model benchmarks across papers", "比较论文中的模型基准"],
    ],
  },
  engineering: {
    title: ["Engineering", "技术研发"],
    subtitle: ["Architecture and technical choices", "架构、性能与技术选型"],
    question: ["What system and constraints are you working with?", "现有系统和技术约束是什么？"],
    guide: [
      "Check workload, hardware and version before comparing trade-offs.",
      "先确认机器和使用场景，再说每个方案的优缺点。",
    ],
    prompts: [
      ["Compare technical options", "比较技术方案"],
      ["Review the tech stack", "梳理技术选型约束"],
      ["Compare AI models for deployment", "对比模型部署成本"],
    ],
  },
  learning: {
    title: ["Long-term learning", "长期学习"],
    subtitle: ["Learning goals and progress", "学习目标与阶段复盘"],
    question: [
      "What do you know already? How much time can you spend?",
      "现在掌握到什么程度？每周能投入多少时间？",
    ],
    guide: [
      "Adapt explanations to the learner and suggest small checks for understanding.",
      "用我能听懂的话解释，再出一道小题让我试试。",
    ],
    prompts: [
      ["Break down my learning goal", "拆解学习目标"],
      ["Plan a practice session", "安排一次练习"],
      ["Review what I learned", "复盘本周进展"],
    ],
  },
  custom: {
    title: ["Custom", "自定义项目"],
    subtitle: ["Start with your own question", "从自己的问题开始"],
    question: ["What context would be helpful?", "有哪些值得了解的背景？"],
    guide: ["Explain assumptions and distinguish evidence from suggestions.", "告诉我哪些是已知事实，哪些是你的建议。"],
    prompts: [
      ["Clarify my goals", "梳理项目目标"],
      ["Review available evidence", "盘点现有资料"],
      ["Plan my next step", "规划下一步"],
    ],
  },
} as const satisfies Record<string, Template>;

export type TemplateId = keyof typeof projectTemplates;
export const templateIds = Object.keys(projectTemplates) as TemplateId[];
export function templateForGoal(goal?: Goal): TemplateId {
  switch (goal) {
    case "peers":
    case "ideas":
      return "creator";
    case "products":
    case "industry":
      return "business";
    case "technology":
      return "engineering";
    case "models":
      return "academic";
    default:
      return "custom";
  }
}

export const fieldLimits = {
  name: 60,
  summary: 500,
  guide: 360,
  objective: 240,
  background: 500,
  stage: 80,
  opener: 160,
} as const;

export type ProjectProfile = {
  summary?: string;
  name: string;
  objective?: string;
  guide?: string;
  opener?: string;
  template?: TemplateId;
  background?: string;
  stage?: string;
  interests?: number[];
  excluded?: FileRole[];
};
export const fileRoles = ["intro", "guide", "background"] as const;
export type FileRole = (typeof fileRoles)[number];
export type TextField = keyof typeof fieldLimits;
type Span = { field: TextField; start: number; end: number };
export type FilePreview = { role: FileRole; path: string; body: string; title: string; spans: Span[] };

export function normalizeProfile(value: ProjectProfile): ProjectProfile | undefined {
  const name = value.name.trim();
  const objective = value.objective?.trim();
  const background = value.background?.trim();
  const stage = value.stage?.trim();
  if (
    (value.summary && value.summary.trim().length > fieldLimits.summary) ||
    (value.guide && value.guide.trim().length > fieldLimits.guide) ||
    (value.opener && value.opener.trim().length > fieldLimits.opener) ||
    !name ||
    name.length > fieldLimits.name ||
    (objective && objective.length > fieldLimits.objective) ||
    (background && background.length > fieldLimits.background) ||
    (stage && stage.length > fieldLimits.stage)
  )
    return;
  const profile: ProjectProfile = { name, objective: objective || undefined };
  if (value.template) {
    if (!templateIds.includes(value.template)) return;
    profile.template = value.template;
  }
  if (value.summary?.trim()) profile.summary = value.summary.trim();
  if (value.guide?.trim()) profile.guide = value.guide.trim();
  if (value.opener?.trim()) profile.opener = value.opener.trim();
  if (background) profile.background = background;
  if (stage) profile.stage = stage;
  if (value.interests?.length) {
    if (
      !value.interests.every(
        (i) =>
          Number.isInteger(i) && i >= 0 && i < projectTemplates[value.template ?? "custom"].prompts.length,
      )
    )
      return;
    profile.interests = [...new Set(value.interests)];
  }
  if (value.excluded?.length) {
    if (!value.excluded.every((role) => fileRoles.includes(role))) return;
    profile.excluded = [...new Set(value.excluded)];
  }
  return profile;
}

export function projectFiles(
  profile: ProjectProfile,
  say: (en: string, zh: string) => string,
): FilePreview[] {
  const template: Template = projectTemplates[profile.template ?? "custom"];
  // Record editable ranges while rendering. Identical text may occur in several fields.
  function document(role: FileRole, path: string, title: string): FilePreview {
    return { role, path, title, body: "", spans: [] };
  }
  function append(file: FilePreview, field: TextField, text: string) {
    const start = file.body.length;
    file.body += text;
    if (text.trim()) file.spans.push({ field, start, end: file.body.length });
  }

  const intro = document("intro", "README.md", say("Overview", "项目介绍"));
  intro.body = "# ";
  append(intro, "name", profile.name.trim());
  intro.body += "\n\n" + say(...template.title);
  if (profile.summary?.trim()) {
    intro.body += "\n\n";
    append(intro, "summary", profile.summary.trim());
  }

  const guide = document("guide", "AGENTS.md", say("Assistant guide", "助手工作指南"));
  guide.body = "# " + say("Working guidelines", "协作方式") + "\n\n- ";
  append(guide, "guide", profile.guide || say(...template.guide));
  guide.body += "\n- " + say("Cite sources and flag missing information.", "保留依据，标明缺失的信息。");

  const notes = document("background", "BACKGROUND.md", say("Background", "项目背景"));
  function heading(title: string) {
    notes.body += (notes.body ? "\n\n" : "") + "## " + title + "\n";
  }
  function section(field: TextField, title: string) {
    const text = profile[field]?.trim();
    if (!text) return;
    heading(title);
    append(notes, field, text);
  }
  section("objective", say("Goal", "研究目标"));
  section("background", notes.title);
  section("opener", say("Opening question", "开场问题"));
  section("stage", say("Stage", "当前阶段"));
  if (profile.interests?.length) {
    heading(say("Focus", "关注方向"));
    notes.body += profile.interests.map((i) => "- " + say(...template.prompts[i])).join("\n");
  }
  return notes.body ? [intro, guide, notes] : [intro, guide];
}

export const futureFolders: Record<string, Copy> = {
  sources: ["Source materials", "原始资料"],
  research: ["Reports and evidence", "报告与证据"],
  ideas: ["Ideas", "灵感"],
  decisions: ["Decisions", "决策"],
  plans: ["Plans", "计划"],
  progress: ["Progress", "进展"],
};
