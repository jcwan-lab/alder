import type { ProjectProfile } from "./projectTemplates.ts";
import type { Fact } from "./comparisons.ts";
import type { Snapshot, Metric } from "../ipc/taskTypes.ts";
import type { Difference } from "./comparisons.ts";
import type { Copy } from "./workspace.ts";

// Existing reports and running tasks remain readable while new preset launches are paused.
export const researchPresetsEnabled = false;

export const goals = {
  models: ["Compare AI models", "学术研究 · 模型对比"],
  products: ["Compare companies and products", "公司与竞品分析"],
  industry: ["Cross-check industry reports", "行业报告交叉验证"],
  technology: ["Evaluate technical options", "技术方案选型"],
  ideas: ["Content ideas and experiments", "内容选题与实验"],
  peers: ["Creator research", "同行研究"],
} as const;
export type Goal = keyof typeof goals;
export type Station = ProjectProfile & { id: string; folder?: string };
export type Project = ProjectProfile & { id: string; stationId: string; revision?: number };
export type Post = {
  line: number;
  account: Copy;
  work: string;
  topic: Copy;
  likes: number;
};
export type Input = { source: "sample" | "paste"; posts: readonly Post[]; facts?: readonly Fact[] };
export type Report = Input & {
  retained?: boolean;
  id: string;
  title: Copy;
  chatId: string;
  projectId?: string;
  // A link added after delivery does not change the original conversation's scope.
  linkedProjectId?: string;
  dismissedProjectPrompt?: boolean;
  goal: Goal;
  backend?: Snapshot;
  syncFailed?: boolean;
  metrics?: Metric[];
  differences?: Difference[];
};

const sampleAccounts: Copy[] = [
  ["You", "自己"],
  ["Peer A", "同行甲"],
  ["Peer B", "同行乙"],
];
const sampleTopics: Copy[] = [
  ["Build logs", "项目实战"],
  ["Tutorials", "教程拆解"],
];
export const sample: Input = {
  source: "sample",
  posts: [
    [20, 30, 40, 210],
    [40, 60, 80, 100],
    [10, 20, 30, 40],
  ].flatMap((values, i) =>
    values.map((likes, j) => ({
      line: i * 4 + j + 2,
      account: sampleAccounts[i],
      work: String.fromCharCode(65 + i) + (j + 1),
      topic: sampleTopics[j < 2 ? 1 : 0],
      likes,
    })),
  ),
};

export const problems = {
  columns: ["Include the six headers shown above.", "请保留上方六个表头。"],
  fact: [
    "Fill all six fields (up to 180 characters each). Use numbers with up to four decimals.",
    "六列均需填写，每项不超过 180 字符。数值最多 10 位整数、4 位小数。",
  ],
  repeated: [
    "Duplicate subject and metric in the same unit and context.",
    "同一对象、指标、单位和口径出现重复记录。",
  ],
  size: ["Use 1–500 rows and up to 64,000 characters.", "请输入 1 至 500 行作品，最多 64,000 个字符。"],
  header: [
    "Include four unique headers: Account, Post ID, Topic, 7-day likes.",
    "请使用四个不同的表头：账号、作品ID、选题、7天点赞。",
  ],
  row: [
    "Use four nonempty fields of up to 80 characters each.",
    "请填写四列，每项不能为空或超过 80 个字符。",
  ],
  likes: [
    "Use the whole number of likes after seven days. Leave no blanks.",
    "请填写发布七天后的点赞数，需为非负整数，不能留空。",
  ],
  duplicate: ["Duplicate post ID for this account.", "同一账号的作品 ID 重复。"],
} as const;
type Parsed = { input: Input } | { error: keyof typeof problems; line?: number };

// A deliberately small paste format. Never evaluate formulas, load links or read the clipboard.
export function parseTable(text: string): Parsed {
  if (text.length > 64000) return { error: "size" };
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  if (lines.length < 2 || lines.length > 501) return { error: "size" };
  const separator = lines[0].includes("\t") ? "\t" : ",";
  const names = lines[0].split(separator).map((s) => s.toLowerCase().replace(/\s/g, ""));
  const fields = [
    ["账号", "account"],
    ["作品id", "postid"],
    ["选题", "topic"],
    ["7天点赞", "7-daylikes"],
  ];
  const indexes = fields.map((options) => names.findIndex((n) => options.includes(n)));
  if (names.length !== 4 || indexes.includes(-1)) return { error: "header" };
  const posts: Post[] = [];
  const ids = new Set<string>();
  for (let i = 1; i < lines.length; i++) {
    const line = i + 1;
    const cells = lines[i].split(separator).map((x) => x.trim().normalize());
    if (cells.length !== 4) return { error: "row", line };
    const [account, work, topic, count] = indexes.map((index) => cells[index]);
    if (!/^\d{1,12}$/.test(count)) return { error: "likes", line };
    if (cells.some((x) => !x || x.length > 80 || /[\x00-\x1f]/.test(x))) return { error: "row", line };
    const key = JSON.stringify([account, work]);
    if (ids.has(key)) return { error: "duplicate", line };
    ids.add(key);
    posts.push({ line, account: [account, account], work, topic: [topic, topic], likes: Number(count) });
  }
  return { input: { source: "paste", posts } };
}

export type Dimension = "account" | "topic";
export function summarize(posts: readonly Post[], by: Dimension) {
  const groups = new Map<string, Post[]>();
  for (const post of posts) {
    const key = post[by][0];
    const rows = groups.get(key);
    if (rows) rows.push(post);
    else groups.set(key, [post]);
  }
  return Array.from(groups.values(), (rows) => {
    rows.sort((a, b) => a.likes - b.likes);
    const left = rows[Math.floor((rows.length - 1) / 2)];
    const right = rows[Math.floor(rows.length / 2)];
    const median = (left.likes + right.likes) / 2;
    return { name: rows[0][by], rows, median, left, right };
  });
}

// Restrict comparisons to the rows currently included in the report.
export function analyze(
  posts: readonly Post[],
  dimension: Dimension,
  excludePeak: boolean,
  metrics?: Metric[],
) {
  const top = Math.max(...posts.map((p) => p.likes));
  const peaks = posts.filter((p) => p.likes === top);
  const peak = posts.length > 1 && peaks.length === 1 ? peaks[0] : undefined;
  const filtered = excludePeak && peak ? posts.filter((p) => p !== peak) : posts;
  function calculate(by: Dimension) {
    if (!metrics) return summarize(filtered, by);
    const rowsByKey = new Map<string, Post[]>();
    for (const row of filtered) {
      const k = row[by][0];
      if (!rowsByKey.has(k)) rowsByKey.set(k, []);
      rowsByKey.get(k)!.push(row);
    }
    return metrics
      .filter((m) => m.dimension === by && m.excluded === excludePeak)
      .map((m) => {
        const left = posts[m.left],
          right = posts[m.right];
        const name = left[by];
        return {
          name,
          median: m.median,
          left,
          right,
          rows: rowsByKey.get(name[0])!.sort((a, b) => a.likes - b.likes),
        };
      });
  }
  const groups = calculate(dimension);
  const topics = (dimension === "topic" ? groups : calculate("topic"))
    .filter((g) => g.rows.length >= 2)
    .sort((a, b) => b.median - a.median);
  const low = Math.min(...groups.map((g) => g.median));
  const high = Math.max(...groups.map((g) => g.median));
  return { groups, peak, topics, low, high };
}

// A suggestion never starts a job. Only inspect the request, not the table body.
export function recommendGoal(text: string): Goal | undefined {
  const line = text.split(/\r?\n/, 1)[0].trim();
  if (
    /模型.{0,12}(对比|比较|评测|差异)|(?:比较|对比|评估).{0,12}模型|论文.{0,8}(模型|基准)|compare (?:ai )?models|model benchmark/i.test(
      line,
    )
  )
    return "models";
  if (
    /竞品|竞争对手|(?:公司|产品).{0,8}(?:比较|对比|分析)|compare (?:products|companies)|competitor/i.test(
      line,
    )
  )
    return "products";
  if (/行业报告|研报|industry reports?|market reports?/i.test(line)) return "industry";
  if (/(比较|对比)技术方案|技术.{0,6}(选型|对比)|选技术|technical options|tech stack/i.test(line))
    return "technology";
  if (/内容选题|下周拍什么|选题建议|选题实验|what should i post|content ideas/i.test(line)) return "ideas";
  if (
    /同行研究|creator research|看看同行|(?:博主|同行|账号).{0,8}(?:对比|表现|分析|流量|打法)|(?:比较|分析|对比).{0,8}(?:博主|同行|账号)|compare (?:creators|accounts)/i.test(
      line,
    )
  )
    return "peers";
}

export function suggestedResearch(text: string) {
  return !!recommendGoal(text) || /深度研究|做个调研|deep research/i.test(text);
}

export function tableDraft(text: string) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < Math.min(2, lines.length); i++) {
    const cells = lines[i]
      .toLowerCase()
      .split(/[,\t]/)
      .map((v) => v.trim());
    if (
      cells.length >= 3 &&
      cells.some((v) =>
        [
          "账号",
          "作品id",
          "account",
          "post id",
          "postid",
          "对象",
          "指标",
          "metric",
          "subject",
          "选题",
          "topic",
          "7天点赞",
          "7-day likes",
        ].includes(v),
      )
    ) {
      return lines.slice(i).join("\n");
    }
  }
  return "";
}
