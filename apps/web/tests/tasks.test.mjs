import test from "node:test";
import assert from "node:assert/strict";
import {
  headers,
  parseFacts,
  measurements,
  exampleFacts,
  localDifferences,
} from "../src/core/preview/comparisons.ts";
import { numericInput, validateResult } from "../src/core/ipc/taskTypes.ts";
import { sample, analyze, parseTable } from "../src/core/preview/research.ts";
import { addStudy, initialWorkspace } from "../src/core/preview/workspace.ts";

test("models, products, industry and technology keep mismatched conditions out of the comparison", () => {
  for (const [goal, delta] of [
    ["models", 3],
    ["products", -10],
    ["industry", 15],
    ["technology", -25],
  ]) {
    const input = exampleFacts(goal);
    assert.equal(input.facts.length, 5);
    const differences = localDifferences(input.facts);
    assert.equal(differences[1].delta, delta * 10000);
    assert.equal(differences[2].baseline, null);
    assert.equal(differences[4].baseline, 3);
    assert.deepEqual(numericInput(input), {});
    assert.equal(validateResult(input, { metrics: [], differences }).differences.length, 5);
    const wrong = differences.map((d) => ({ ...d, baseline: 0 }));
    assert.throws(() => validateResult(input, { metrics: [], differences: wrong }));
  }
});
test("a measurement table sends no entity name, source label, prompt or file path", () => {
  const raw = headers[1] + "\n甲,评分,0,分,v1,私有文档\n乙,评分,-1.2345,分,v1,未公开表格";
  const { input } = parseFacts(raw);
  assert.deepEqual(numericInput(input), {
    confirmed: true,
    rows: [],
    measurements: [
      [0, 0, 0, 0, 0],
      [1, 0, 0, 0, -12345],
    ],
  });
  const saved = addStudy(initialWorkspace(), { input, goal: "models" });
  assert.doesNotMatch(JSON.stringify(saved.chats), /私有|未公开/);
  assert.equal(saved.reports[0].facts.length, 2);
  const { input: creator } = parseTable("账号,作品ID,选题,7天点赞\n甲,1,新,0\n甲,2,旧,42");
  assert.deepEqual(numericInput(creator), {
    confirmed: true,
    rows: [
      [0, 0, 0],
      [0, 1, 42],
    ],
    measurements: [],
  });
});
test("columns can be reordered; unit, benchmark, statistic or currency changes split the group", () => {
  const raw =
    "Unit\tSubject\tContext\tMetric\tValue\tSource\r\nms\ta\tdev\tP95\t10\t1\r\nms\tb\ttest\tP95\t1\t2\ns\tc\tdev\tP95\t2\t3\nms\td\tdev\tP50\t3\t4";
  const { input } = parseFacts(raw);
  assert.equal(measurements(input.facts).length, 4);
  assert.ok(localDifferences(input.facts).every((row) => row.delta === null));
});
test("ambiguous, repeated and malformed data never produces a comparison", () => {
  const base = headers[0] + "\nA,Latency,1.5,ms,v1,t1";
  assert.equal(parseFacts(base + "\nA,Latency,3,ms,v1,t2").error, "repeated");
  assert.equal(parseFacts(base.replace("Subject", "Unit")).error, "columns");
  for (const bad of ["", "NaN", "-Infinity", "1e5", "=1+1", "1.23456"]) {
    assert.equal(parseFacts(base.replace("1.5", bad)).error, "fact");
  }
  assert.equal(parseFacts(base.slice(0, -2)).error, "fact");
});
test("report binding rejects stale, missing and out-of-scope evidence", () => {
  const metrics = [];
  const ids = numericInput({ ...sample, source: "paste" }).rows;
  for (const dimension of ["account", "topic"]) {
    for (const excluded of [false, true]) {
      for (const g of analyze(sample.posts, dimension, excluded).groups) {
        const left = g.left.line - 2,
          right = g.right.line - 2;
        metrics.push({
          dimension,
          excluded,
          group: ids[left][dimension === "account" ? 0 : 1],
          count: g.rows.length,
          median: g.median,
          left,
          right,
        });
      }
    }
  }
  const result = validateResult(sample, { metrics, differences: [] });
  assert.equal(analyze(sample.posts, "account", true, result.metrics).groups[0].median, 30);
  for (const broken of [
    metrics.slice(1),
    [...metrics, metrics[0]],
    metrics.map((m) => ({ ...m, left: 499 })),
    metrics.map((m) => ({ ...m, median: 42 })),
  ]) {
    assert.throws(() => validateResult(sample, { metrics: broken, differences: [] }));
  }
});
test("reopening a saved study does not create a second chat or file approval", () => {
  const backend = { run_id: "a".repeat(32), conversation_id: "b".repeat(32), goal: "models", keep: true };
  const study = { input: exampleFacts("models"), goal: "models", backend };
  const old = initialWorkspace();
  const next = addStudy(old, study);
  assert.equal(addStudy(next, study), next);
  assert.equal(next.reports[0].chatId, backend.conversation_id);
  assert.equal(old.runs, next.runs);
});
