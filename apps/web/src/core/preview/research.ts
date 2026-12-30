import type { ProjectProfile } from "./projectTemplates.ts";
import type { Fact } from "./comparisons.ts";
import type { Snapshot, Metric } from "../ipc/taskTypes.ts";
import type { Difference } from "./comparisons.ts";
import type { Copy } from "./workspace.ts";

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
export type Project = ProjectProfile & { id: string; stationId: string; mainConversationId?: string; folder?: string; revision?: number };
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

type Parsed =
  | { input: Input }
  | { error: "size" | "header" | "row" | "likes" | "duplicate"; line?: number };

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
