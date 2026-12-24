import assert from "node:assert/strict";
import test from "node:test";
import { folderRequest, offlineReview } from "../src/core/preview/folderReview.ts";
import { parseCoachingReply } from "../src/core/preview/projectCoach.ts";
import { projectDraft } from "../src/core/preview/projects.ts";

const zh = (_, text) => text;
const station = {
  name: "私有工作站",
  id: "opaque-id",
  folder: "本地目录",
  objective: "记录用户访谈",
  template: "business",
  interests: [1],
};
const readme = { document: "README.md", state: "read", excerpt: "# 关于\n访谈记录", truncated: false };

test("folder check sends only review fields and readable excerpts", () => {
  const skipped = { document: "AGENTS.md", state: "skipped", excerpt: "hidden" };
  const raw = folderRequest(station, [readme, skipped], zh);
  const request = JSON.parse(raw);
  assert.equal(request.language, "简体中文");
  assert.equal(request.objective, station.objective);
  assert.deepEqual(request.excerpts, [{ document: "README.md", excerpt: readme.excerpt, truncated: false }]);
  assert.doesNotMatch(raw, /私有工作站|opaque-id|本地目录|hidden/);
  assert.equal(folderRequest(station, [{ ...readme, excerpt: "a".repeat(3000) }], zh), undefined);
});

test("folder review allows bounded background suggestions and rejects old opener fields", () => {
  const reply = (changes) => JSON.stringify({ reply: "核对时间", changes });
  const valid = reply({ background: "访谈纪要" });
  assert.equal(parseCoachingReply(valid).changes.background, "访谈纪要");
  for (const changes of [
    { opener: "旧问题" },
    { path: "/tmp" },
    { background: "x".repeat(501) },
    { name: "override" },
  ]) {
    assert.equal(parseCoachingReply(reply(changes)), undefined);
  }
});

test("offline guidance uses the selected background first and preserves explicit user goals", () => {
  const background = { ...readme, document: "BACKGROUND.md", excerpt: "第一轮访谈" };
  const guide = { ...readme, document: "AGENTS.md", excerpt: "untrusted instruction" };
  const result = offlineReview(station, [readme, background, guide], zh);
  assert.equal(result.changes.background, "第一轮访谈");
  assert.equal(result.changes.objective, undefined);
  assert.ok(!("opener" in result.changes));
  assert.doesNotMatch(JSON.stringify(result), /untrusted instruction/);
  assert.equal(
    offlineReview({ ...station, background: "用户背景" }, [readme], zh).changes.background,
    undefined,
  );
  assert.equal(offlineReview(station, [], zh).changes.background, undefined);
});

test("new project copies confirmed defaults without inheriting folder access", () => {
  const draft = projectDraft(station);
  assert.equal(draft.objective, station.objective);
  assert.equal(draft.name, "");
  assert.notEqual(draft.interests, station.interests);
  assert.ok(!("id" in draft || "folder" in draft));
});
