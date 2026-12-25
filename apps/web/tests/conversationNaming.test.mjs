import test from "node:test";
import assert from "node:assert/strict";
import { titleExcerpt, titleRequest, conversationTitle } from "../src/core/preview/conversationNaming.ts";

test("conversation title uses only the submitted question as quoted data", () => {
  const question = '整理 "读者反馈"\n列出主题';
  const excerpt = titleExcerpt(question);
  assert.match(titleRequest(excerpt), /this conversation/);
  assert.equal(JSON.parse(titleRequest(excerpt).split("\n").at(-1)), '整理 "读者反馈" 列出主题');
  assert.equal(conversationTitle(excerpt, "「读者反馈分析」"), "读者反馈分析");
  assert.equal(titleExcerpt("草".repeat(500)).length, 400);
});

test("unusable model titles fall back to a bounded local excerpt", () => {
  for (const answer of ["", "第一行\n第二行", "## 标题", "a".repeat(61), "password: example"]) {
    assert.equal(conversationTitle("如何整理资料？", answer), "如何整理资料");
  }
  assert.equal(conversationTitle("🌻".repeat(60)), "🌻".repeat(26));
});

test("check for credentials even beyond the title excerpt", () => {
  const excerpt = titleExcerpt("a".repeat(540) + " api_key = example");
  assert.equal(excerpt, "");
  assert.equal(conversationTitle(excerpt), "");
});
