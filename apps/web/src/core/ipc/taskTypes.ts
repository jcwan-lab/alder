import type { GroupBy, RunKind, TaskPhase, TaskStatus, StudySource, StudyGoal } from "../enums/index.ts";
import type { Input } from "../preview/research.ts";
import { codes, measurements, localDifferences, type Difference } from "../preview/comparisons.ts";

export type Snapshot = {
  run_id: string;
  conversation_id: string;
  message_id: string;
  kind: RunKind;
  goal: StudyGoal | null;
  source: StudySource;
  keep: boolean;
  status: TaskStatus;
  phase: TaskPhase;
  version: number;
  last_seq: number;
  size: number;
};
export type Metric = {
  dimension: GroupBy;
  excluded: boolean;
  group: number;
  count: number;
  median: number;
  left: number;
  right: number;
};
export type Result = { metrics: Metric[]; differences: Difference[] };

export function observations(input: Input) {
  const accounts = codes(input.posts.map((p) => p.account[0]));
  const topics = codes(input.posts.map((p) => p.topic[0]));
  return input.posts.map((p, i) => [accounts[i], topics[i], p.likes]);
}
export function numericInput(input: Input) {
  if (input.source === "sample") return {};
  return { confirmed: true, rows: observations(input), measurements: measurements(input.facts ?? []) };
}

// Bind the numeric response to the exact local rows before rendering labels or evidence.
export function validateResult(input: Input, result: Result): Result {
  const invalid = () => {
    throw new Error("invalid_artifact");
  };
  if (input.facts) {
    const expected = localDifferences(input.facts);
    if (
      result.metrics.length ||
      result.differences.length !== expected.length ||
      result.differences.some(
        (d, i) => d.index !== i || d.delta !== expected[i].delta || d.baseline !== expected[i].baseline,
      )
    )
      invalid();
  } else {
    if (result.differences.length) invalid();
    const rows = observations(input);
    const max = Math.max(...rows.map((r) => r[2]));
    const peak = rows.filter((r) => r[2] === max).length === 1 && rows.length > 1;
    let total = 0;
    for (const excluded of peak ? [false, true] : [false]) {
      for (const dimension of ["account", "topic"] as const) {
        const groups = new Map<number, number[]>();
        rows.forEach((row, i) => {
          if (excluded && row[2] === max) return;
          const g = row[dimension === "account" ? 0 : 1];
          if (!groups.has(g)) groups.set(g, []);
          groups.get(g)!.push(i);
        });
        for (const m of result.metrics.filter((m) => m.excluded === excluded && m.dimension === dimension)) {
          const ids = groups.get(m.group);
          if (!ids || ids.length !== m.count) throw new Error("invalid_group");
          ids.sort((a, b) => rows[a][2] - rows[b][2]);
          if (
            ids[Math.floor((ids.length - 1) / 2)] !== m.left ||
            ids[Math.floor(ids.length / 2)] !== m.right ||
            m.median !== (rows[m.left][2] + rows[m.right][2]) / 2
          )
            invalid();
          groups.delete(m.group);
          total++;
        }
        if (groups.size) invalid();
      }
    }
    if (!total || total !== result.metrics.length) invalid();
  }
  return result;
}
