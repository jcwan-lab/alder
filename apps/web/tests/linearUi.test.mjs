import test from "node:test";
import assert from "node:assert/strict";
import { bucket, timestamp, workflowDate, workflowTitle } from "../src/features/workflows/workflowModel.ts";
import { paths, viewMode } from "../src/app/navigation/paths.ts";

test("shared screens retain the view until a chat or resident route is selected", () => {
  const resident = viewMode(paths.allWorkflows, "default");
  assert.equal(resident, "resident");
  assert.equal(viewMode(paths.models, resident), "resident");
  assert.equal(viewMode(paths.newChat, resident), "default");
  assert.equal(viewMode(paths.messages, "default"), "resident");
});

test("the workflow date uses the local creation day with no clock or relative label", () => {
  const created = new Date(2026, 0, 4, 23, 59).getTime();
  const source = { created: new Date(2025, 11, 31, 0, 1).getTime() };
  assert.equal(workflowDate(timestamp({ created_at_ms: created, source })), "2026-01-04");
  assert.equal(workflowDate(timestamp({ created_at_ms: null, source })), "2025-12-31");
  for (const created_at_ms of [undefined, null, -1, 0, NaN, 8_640_000_000_000_001]) {
    assert.equal(workflowDate(timestamp({ created_at_ms })), "");
  }
});

test("workflow filters keep paused and unsuccessful tasks out of completed", () => {
  for (const phase of ["queued", "running", "blocked"]) assert.equal(bucket(phase), "active");
  for (const phase of ["waiting", "paused", "failed", "cancelled"]) assert.equal(bucket(phase), "other");
  assert.equal(bucket("completed"), "completed");
});

test("workflow list and chat panel use the same concise Feishu labels", () => {
  const zh = (_, text) => text;
  const item = { origin: "feishu", goal: "飞书 · 工作任务 / Feishu task" };
  assert.equal(workflowTitle(item, zh), "飞书 · 工作任务");
  assert.equal(workflowTitle({ ...item, question: "问题", brief: "摘要" }, zh), "摘要");
  assert.equal(workflowTitle({ ...item, question: "问题" }, zh), "问题");
});
