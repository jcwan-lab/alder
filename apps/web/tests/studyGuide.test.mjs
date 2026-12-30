import assert from "node:assert/strict";
import test from "node:test";
import { scopePath } from "../src/app/navigation/paths.ts";
import { initialWorkspace, previewTurn } from "../src/core/preview/workspace.ts";
import { tableDraft, goals, parseTable } from "../src/core/preview/research.ts";
import {
  sameStudy,
  studySteps,
  studyStatus,
} from "../src/core/preview/taskView.ts";

test("a new workspace has no sample conversations or pending approvals", () => {
  assert.deepEqual(initialWorkspace(), { chats: [], runs: [], reports: [], projects: [], stations: [] });
});

test("legacy goal names stay readable and research prompts remain ordinary chat", () => {
  const cases = {
    peers: ["帮我分析同行", "Compare creators"],
    ideas: ["下周拍什么", "What should I post?"],
    products: ["我想做竞品对比", "Compare companies"],
    models: ["比较两个模型的差异", "Compare AI models"],
    technology: ["技术方案选型", "Technical options"],
    industry: ["行业报告交叉验证", "Cross-check industry reports"],
  };
  assert.deepEqual(Object.keys(goals).sort(), Object.keys(cases).sort());
  for (const phrases of Object.values(cases)) {
    for (const message of phrases) {
      const turn = previewTurn([message, message]);
      assert.equal(turn.research, undefined);
      assert.equal(turn.runId, undefined);
    }
  }
});

test("table detection keeps the original values for explicit sharing", () => {
  const rows = "账号,作品ID,选题,7天点赞\n甲,01,模型对比,0";
  assert.equal(tableDraft("帮我分析同行\r\n" + rows), rows);
  assert.equal(parseTable(tableDraft(rows)).input.posts[0].likes, 0);
  assert.equal(parseTable(tableDraft(rows + "\n乙,02,教程,")).error, "likes");
  assert.equal(tableDraft("Compare models"), "");
  const data = "Subject\tMetric\tValue\tUnit\tContext\tSource\na\tx\t1\tms\tA\t1";
  assert.equal(tableDraft(data), data);
});
const snap = {
  run_id: "A",
  conversation_id: "C",
  message_id: "M",
  kind: "research",
  source: "sample",
  goal: "models",
  version: 4,
  last_seq: 5,
  phase: "comparing",
  status: "paused",
  keep: true,
};
test("only matching, non-regressing snapshots update the card", () => {
  assert.equal(sameStudy(snap, { ...snap, version: 5, last_seq: 6 }), true);
  for (const patch of [
    { run_id: "B" },
    { conversation_id: "D" },
    { message_id: "N" },
    { goal: "peers" },
    { source: "paste" },
    { kind: "sample_inspection" },
    { keep: false },
    { version: 3 },
    { last_seq: 4 },
  ]) {
    assert.equal(sameStudy(snap, { ...snap, ...patch }), false);
  }
});

test("progress follows the calculation branch and reports failed sync honestly", () => {
  const report = { backend: snap, goal: "models" };
  assert.equal(studySteps(report).index, 1);
  assert.equal(studySteps(report).labels.length, 4);
  assert.equal(studySteps({ goal: "peers" }).index, 4);
  assert.equal(studyStatus(report)[1], "已暂停 · 继续研究");
  assert.equal(studyStatus({ ...report, syncFailed: true })[1], "刷新状态");
  assert.equal(studyStatus({ goal: "models" })[1], "查看报告");
  assert.equal(scopePath("S1"), "/runs/S1?view=permissions");
  assert.throws(() => scopePath("S1?view=report"));
});
