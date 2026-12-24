import type { Copy } from "./workspace.ts";
import type { Goal, Input } from "./research.ts";

export type ComparisonGoal = Exclude<Goal, "ideas" | "peers">;
export function comparison(goal: Goal): goal is ComparisonGoal {
  return goal !== "ideas" && goal !== "peers";
}

export type Fact = { subject: Copy; metric: Copy; unit: Copy; context: Copy; value: number; source: Copy };
export type Difference = { index: number; baseline: number | null; delta: number | null };
type Template = {
  check: Copy;
  subjects: Copy[];
  metrics: Copy[];
  units: Copy[];
  contexts: Copy[];
  values: number[];
};
const same = (text: string): Copy => [text, text];
export const templates: Record<ComparisonGoal, Template> = {
  models: {
    check: [
      "Include dataset version, test split, hardware and inference settings.",
      "在口径中写明数据集版本、测试划分、硬件和推理设置。",
    ],
    subjects: [same("Aster v1"), same("Birch v2"), same("Cedar v1")],
    metrics: [
      ["Accuracy", "准确率"],
      ["P95 latency", "P95 延迟"],
    ],
    units: [same("%"), same("ms")],
    contexts: [same("Bench v1 · test · GPU A · FP16"), same("Bench v2 · test · GPU A · FP16")],
    values: [82, 85, 91, 120, 145],
  },
  products: {
    check: [
      "Match region, plan tier, billing cycle and effective date.",
      "对齐地区、套餐档位、计费周期和生效日期。",
    ],
    subjects: [
      ["Product A · Pro", "产品 A · 专业版"],
      ["Product B · Pro", "产品 B · 专业版"],
      ["Product C · Pro", "产品 C · 专业版"],
    ],
    metrics: [
      ["Price per seat", "每席单价"],
      ["Storage per seat", "每席存储"],
    ],
    units: [["CNY/month", "元/月"], same("GB")],
    contexts: [
      ["CN · monthly · 2025 Q1", "中国 · 月付 · 2025 Q1"],
      ["CN · annual · 2025 Q1", "中国 · 年付 · 2025 Q1"],
    ],
    values: [49, 39, 25, 20, 15],
  },
  industry: {
    check: [
      "Match geography, period, scope and currency basis. Separate estimates from actuals.",
      "对齐地区、统计期、业务范围和币值，区分预测与实际值。",
    ],
    subjects: [
      ["Agency A", "机构甲"],
      ["Agency B", "机构乙"],
      ["Agency C", "机构丙"],
    ],
    metrics: [
      ["Market size", "市场规模"],
      ["Annual growth", "同比增长"],
    ],
    units: [["CNY 100M", "亿元"], same("%")],
    contexts: [
      ["CN · 2025 · retail · actual", "中国 · 2025 · 零售 · 实际"],
      ["CN · 2026 · retail · forecast", "中国 · 2026 · 零售 · 预测"],
    ],
    values: [120, 135, 160, 12, 16],
  },
  technology: {
    check: [
      "Match software version, hardware, input size and concurrency.",
      "注明软件版本，对齐硬件、输入规模和并发数。",
    ],
    subjects: [same("Engine A v1"), same("Engine B v2"), same("Engine C v3")],
    metrics: [
      ["P95 latency", "P95 延迟"],
      ["Peak memory", "峰值内存"],
    ],
    units: [same("ms"), same("MiB")],
    contexts: [same("4 CPU · 1k rows · 8 clients"), same("8 CPU · 1k rows · 8 clients")],
    values: [100, 75, 52, 512, 640],
  },
};
export const headers: Copy = ["Subject,Metric,Value,Unit,Context,Source", "对象,指标,数值,单位,口径,来源"];
export function exampleFacts(goal: ComparisonGoal): Input {
  const t = templates[goal];
  const facts = t.values.map((v, i): Fact => {
    const m = Number(i > 2);
    return {
      subject: t.subjects[i % 3],
      metric: t.metrics[m],
      value: v * 10000,
      unit: t.units[m],
      context: t.contexts[Number(i === 2)],
      source: [
        "Example " + ((i % 3) + 1) + " · Table " + (m + 1),
        "示例资料 " + ((i % 3) + 1) + " · 表 " + (m + 1),
      ],
    };
  });
  return { source: "sample", posts: [], facts };
}
export function parseFacts(
  text: string,
): { input: Input } | { error: "size" | "columns" | "fact" | "repeated"; line?: number } {
  if (text.length > 64000) return { error: "size" };
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "").split("\n");
  if (lines.length < 2 || lines.length > 501) return { error: "size" };
  const sep = lines[0].includes("\t") ? "\t" : ",";
  const names = lines[0].split(sep).map((x) => x.trim().toLowerCase());
  const indices = headers[0]
    .toLowerCase()
    .split(",")
    .map((en, i) => names.findIndex((n) => n === en || n === headers[1].split(",")[i]));
  if (names.length !== 6 || indices.includes(-1)) return { error: "columns" };
  const seen = new Set<string>();
  const facts: Fact[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(sep).map((x) => x.trim().normalize());
    const line = i + 1;
    if (cells.length !== 6 || cells.some((x) => !x || x.length > 180 || /[\x00-\x1f]/.test(x)))
      return { error: "fact", line };
    const [s, m, v, u, c, src] = indices.map((n) => cells[n]);
    if (!/^-?\d{1,10}(\.\d{1,4})?$/.test(v)) return { error: "fact", line };
    const id = JSON.stringify([s, m, u, c]);
    if (seen.has(id)) return { error: "repeated", line };
    seen.add(id);
    facts.push({
      subject: same(s),
      metric: same(m),
      value: Math.round(Number(v) * 10000),
      unit: same(u),
      context: same(c),
      source: same(src),
    });
  }
  return { input: { source: "paste", posts: [], facts } };
}
export function codes(labels: readonly string[]) {
  const map = new Map<string, number>();
  return labels.map((label) => {
    if (!map.has(label)) map.set(label, map.size);
    return map.get(label)!;
  });
}
export function measurements(facts: readonly Fact[]) {
  const fields = (["subject", "metric", "unit", "context"] as const).map((k) =>
    codes(facts.map((f) => f[k][0])),
  );
  return facts.map((f, i) => [...fields.map((field) => field[i]), f.value]);
}
export function localDifferences(facts: readonly Fact[]): Difference[] {
  const rows = measurements(facts);
  const keys = rows.map((r) => r.slice(1, 4).join("/"));
  return keys.map((k, index) => {
    const baseline = keys.indexOf(k);
    if (baseline === keys.lastIndexOf(k)) return { index, baseline: null, delta: null };
    return { index, baseline, delta: facts[index].value - facts[baseline].value };
  });
}
