import assert from "node:assert/strict";
import test from "node:test";
import { chatError } from "../src/core/chatError.ts";

test("workflow errors distinguish saved access, state and one-use references", () => {
  const codes = ["work_chat_unsaved", "work_access_revoked", "work_project_changed", "work_missing",
    "work_changed", "work_cancelled", "work_incomplete", "work_material_missing",
    "work_reference_expired", "work_target_changed"];
  for (const language of [0, 1]) {
    const messages = codes.map(code => chatError(code)[language]);
    assert.equal(new Set(messages).size, codes.length);
    assert.ok(!messages.includes(chatError(null)[language]));
  }
  assert.match(chatError("work_access_revoked")[1], /项目授权/);
  assert.doesNotMatch(chatError("work_access_revoked")[1], /接收/);
  assert.deepEqual(chatError("work_missing: private input"), chatError(null));
});

test("project diagnostics are localized and distinct from provider rate limits", () => {
  const codes = ["project_decision", "project_tool", "project_access", "project_lookup",
    "project_summary", "project_limit", "model_rejected", "model_service", "model_network",
    "model_auth", "model_timeout", "model_rate_limited", "model_unavailable"];
  for (const language of [0, 1]) {
    const messages = codes.map(code => chatError(code)[language]);
    assert.equal(new Set(messages).size, codes.length);
    assert.ok(!messages.includes(chatError(null)[language]));
  }
  assert.match(chatError("model_rate_limited")[1], /限流/);
  assert.match(chatError("project_lookup")[1], /读取项目资料/);
  assert.doesNotMatch(chatError("project_decision")[1], /配额/);
  assert.deepEqual(chatError("private provider details"), chatError(null));
});
