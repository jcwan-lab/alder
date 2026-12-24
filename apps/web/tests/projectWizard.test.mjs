import assert from "node:assert/strict";
import test from "node:test";
import {
  projectFiles,
  projectTemplates,
  templateIds,
  templateForGoal,
  normalizeProfile,
  futureFolders,
} from "../src/core/preview/projectTemplates.ts";
import { changeProject, reportProject } from "../src/core/preview/projects.ts";
import { goals, sample } from "../src/core/preview/research.ts";
import {
  initialWorkspace,
  appendTurn,
  addStudy,
  previewTurn,
  conversationScope,
} from "../src/core/preview/workspace.ts";
import { detail } from "../src/app/navigation/paths.ts";
const en = (english) => english;
const zh = (_, chinese) => chinese;
const profile = { name: "我的动画工作室", template: "creator" };
const turn = previewTurn(["Compare creators", "分析同行"]);
const study = { goal: "peers", input: sample };
const first = changeProject(
  changeProject(initialWorkspace(), { kind: "createStation", profile: { name: "Studio" } }),
  { kind: "create", stationId: "WS1", profile },
);
const two = changeProject(first, {
  kind: "create",
  stationId: "WS1",
  profile: { ...profile, background: "B" },
});
test("six localized templates and their starter questions produce only the minimal drafts", () => {
  assert.equal(templateIds.length, 6);
  for (const template of templateIds) {
    const t = projectTemplates[template];
    for (const copy of [t.title, t.subtitle, t.question, t.guide, ...t.prompts]) {
      assert.equal(copy.length, 2);
      assert.ok(copy.every((s) => s.trim()));
    }
    for (const say of [en, zh]) {
      const files = projectFiles({ ...profile, template }, say);
      assert.deepEqual(
        files.map((f) => f.path),
        ["README.md", "AGENTS.md"],
      );
      assert.ok(files[1].body.includes(say(...t.guide)));
    }
  }
  assert.deepEqual(Object.keys(futureFolders), [
    "sources",
    "research",
    "ideas",
    "decisions",
    "plans",
    "progress",
  ]);
  assert.deepEqual(Object.keys(goals).map(templateForGoal), [
    "academic",
    "business",
    "business",
    "engineering",
    "creator",
    "creator",
  ]);
});
test("selection and edited profile remain local and do not retain cleared fields", () => {
  const draft = {
    ...profile,
    objective: "  goal  ",
    background: "<script>demo</script>",
    stage: "验证",
    interests: [1, 1],
    excluded: ["guide"],
  };
  const edited = changeProject(two, { kind: "edit", projectId: "W1", profile: draft });
  const project = edited.projects.find((p) => p.id === "W1");
  assert.deepEqual(project.interests, [1]);
  assert.deepEqual(project.excluded, ["guide"]);
  const files = projectFiles(project, zh);
  assert.equal(files[2].path, "BACKGROUND.md");
  assert.match(files[2].body, /验证/);
  assert.match(files[2].body, /下周拍什么/);
  assert.match(files[2].body, /<script>demo/);
  const changed = changeProject(edited, { kind: "edit", projectId: "W1", profile });
  assert.equal(projectFiles(changed.projects[1], zh).length, 2);
  assert.equal(changed.projects[0].background, "B");
  assert.equal(changed.chats.length + changed.reports.length, 0);
});
test("unknown template, invalid choices and excessive inputs are rejected", () => {
  for (const invalid of [
    { template: "unknown" },
    { interests: [-1] },
    { interests: [0.5] },
    { interests: [3] },
    { background: "x".repeat(501) },
    { stage: "s".repeat(81) },
    { excluded: ["arbitrary"] },
  ]) {
    assert.equal(normalizeProfile({ ...profile, ...invalid }), undefined);
  }
});
test("project chat starts on first turn, then research keeps that scope without a prior report", () => {
  const chat = appendTurn(two, "C1", turn, "W1");
  assert.equal(chat.chats.length, 1);
  assert.equal(chat.chats[0].projectId, "W1");
  assert.equal(chat.reports.length, 0);
  assert.throws(() => conversationScope(chat, "C1", "W2"));
  assert.throws(() => conversationScope(chat, "missing"));
  assert.throws(() => appendTurn(chat, "C1", turn, "W2"));
  assert.throws(() => addStudy(chat, { ...study, chatId: "C1", projectId: "W2" }));
  const next = addStudy(chat, { ...study, chatId: "C1" });
  assert.equal(next.reports[0].projectId, "W1");
  assert.equal(next.chats.length, 1);
  assert.equal(next.chats[0].turns.length, 2);
  assert.equal(next.chats[0].projectId, "W1");
  assert.equal(appendTurn(next, "C1", turn).chats[0].projectId, "W1");
  assert.equal(appendTurn(next, "C2", turn).chats[0].projectId, undefined);
});
test("adding an unscoped report to a project keeps the original chat independent", () => {
  const once = addStudy(two, study);
  const id = once.chats[0].id;
  const linked = changeProject(once, { kind: "link", reportId: once.reports[0].id, projectId: "W2" });
  assert.equal(reportProject(linked.reports[0]), "W2");
  assert.equal(conversationScope(linked, id), undefined);
  assert.throws(() => conversationScope(linked, id, "W2"));
  assert.equal(detail("projectChats", "W1"), "/workspaces/W1/conversations");
  assert.throws(() => detail("projectChats", "../W2"));
});
