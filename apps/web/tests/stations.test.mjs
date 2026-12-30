import assert from "node:assert/strict";
import test from "node:test";
import {
  coachingRequest,
  togglePreference,
  parseCoachingReply,
  workspaceExample,
  coachingFields,
  workspaceQuestions,
} from "../src/core/preview/projectCoach.ts";
import { changeProject, projectDraft, withoutChat, withoutStation } from "../src/core/preview/projects.ts";
import { normalizeProfile, projectFiles } from "../src/core/preview/projectTemplates.ts";
import {
  chatLists,
  chatTitle,
  hasSavedMessages,
  stationGroups,
  withTitle,
} from "../src/core/preview/recentChats.ts";
import { initialWorkspace, appendTurn, previewTurn, addStudy } from "../src/core/preview/workspace.ts";
import { detail } from "../src/app/navigation/paths.ts";
import { sample } from "../src/core/preview/research.ts";

const zh = (_, chinese) => chinese;
const en = (english) => english;
const profile = { name: "动画工作室", template: "creator", background: "学生", stage: "验证", interests: [1] };
const reply = {
  reply: "需要哪些证据？",
  changes: { objective: "验证选题", guide: "先问目标", background: "在校学生" },
};
const studio = changeProject(initialWorkspace(), { kind: "createStation", profile });
const create = {
  kind: "create",
  stationId: "WS1",
  profile: { ...projectDraft(studio.stations[0]), name: "内容" },
};
const first = changeProject(studio, create);
const two = changeProject(first, create);
const turn = previewTurn(["hello", "你好"]);

test("sidebar groups by workspace ID, keeping workspace and project order and skipping empty groups", () => {
  const stations = [
    { id: "WS2", name: "Studio" },
    { id: "WS3", name: "Empty" },
    { id: "WS1", name: "Studio" },
  ];
  const other = { ...two.projects[0], id: "W3", stationId: "WS2" };
  const projects = [two.projects[0], other, two.projects[1]];
  assert.deepEqual(stationGroups(stations, projects), [
    { id: "WS2", name: "Studio", ordinal: 1, projects: [other] },
    { id: "WS1", name: "Studio", ordinal: 2, projects: two.projects },
  ]);
  assert.deepEqual(stationGroups(stations, []), []);
});

test("duplicate workspace labels only number visible groups and leave saved names intact", () => {
  const stations = ["WS2", "WS1"].map((id) => ({ id, name: "Studio" }));
  const other = { ...first.projects[0], id: "W2", stationId: "WS2" };
  const projects = [...first.projects, other];
  assert.equal(stationGroups(stations, first.projects)[0].ordinal, undefined);
  assert.deepEqual(stationGroups(stations, projects).map((g) => g.ordinal), [1, 2]);
  assert.deepEqual(stations.map((s) => s.name), ["Studio", "Studio"]);
  assert.deepEqual(stationGroups([], projects).map((g) => g.ordinal), [1, 2]);
});

test("sidebar keeps projects reachable during workspace restore and follows renames", () => {
  assert.deepEqual(stationGroups([], first.projects), [{ id: "WS1", projects: first.projects }]);
  const renamed = [{ ...studio.stations[0], name: "研发团队" }];
  assert.equal(stationGroups(renamed, first.projects)[0].name, "研发团队");
});

test("coaching uses only the visible draft and never mutates the workspace", () => {
  const privateData = {
    ...profile,
    id: "private-id",
    excluded: ["intro"],
    posts: sample.posts,
    secrets: "excluded-secret",
  };
  for (const say of [zh, en]) {
    const request = coachingRequest(privateData, " Test ", say);
    assert.doesNotMatch(request, /private-id|excluded-secret|posts|excluded/);
    const data = JSON.parse(request.split("\n").at(-1));
    assert.equal(data.message, "Test");
    assert.equal(data.draft.focus[0], say("What should I post next?", "下周拍什么？"));
    assert.doesNotMatch(request, /opener|rehearsal|开场问题/);
    assert.equal(data.draft.background, profile.background);
  }
  assert.equal(coachingRequest(profile, "   ", zh), undefined);
  assert.equal(coachingRequest(profile, "a".repeat(3000), zh), undefined);
  assert.equal(studio.projects.length + studio.chats.length, 0);
});

test("model reply accepts only bounded text changes, never IDs, permissions or actions", () => {
  assert.deepEqual(parseCoachingReply("```json\n" + JSON.stringify(reply) + "\n```"), reply);
  for (const bad of [
    null,
    [],
    {},
    { ...reply, tools: [] },
    { ...reply, reply: " " },
    { ...reply, rehearsal: "x".repeat(501) },
    ...[
      null,
      [],
      { objective: " " },
      { guide: 3 },
      { name: "bad" },
      { opener: "旧问题" },
      { background: "a".repeat(501) },
      { stationId: "WS1" },
      { excluded: [] },
      { objective: "a".repeat(241) },
      { guide: "x".repeat(361) },
    ].map((changes) => ({ ...reply, changes })),
  ])
    assert.equal(parseCoachingReply(JSON.stringify(bad)), undefined);
  assert.equal(parseCoachingReply("not JSON"), undefined);
});

test("the three workspace fields are optional, localized and preserve typed preferences", () => {
  assert.deepEqual(coachingFields, ["background", "objective", "guide"]);
  assert.equal(zh(...workspaceQuestions.background), "你做的是什么？");
  assert.equal(zh(...workspaceQuestions.objective), "你的目标是什么？");
  for (const field of coachingFields) {
    assert.match(workspaceExample(profile, field, zh), /^比如/);
    assert.match(workspaceExample(profile, field, en), /^e\.g\./);
  }
  assert.notEqual(
    workspaceExample(profile, "objective", zh),
    workspaceExample({ ...profile, template: "academic" }, "objective", zh),
  );
  const original = "结合我的实际情况";
  const guide = togglePreference(togglePreference(original, "先说结论"), "多举例子");
  assert.equal(togglePreference(guide, "先说结论"), original + "\n多举例子");
  const previous = projectDraft({ ...profile, guide, opener: "旧的工作站问题" });
  assert.equal(previous.opener, undefined);
  assert.equal(previous.guide, guide);
  const draft = normalizeProfile({
    ...previous,
    name: "视频选题",
    guide: "先问目标",
    opener: " 下周拍什么？ ",
  });
  const files = projectFiles(draft, zh);
  assert.match(files[1].body, /先问目标/);
  assert.match(files[2].body, /下周拍什么？/);
  assert.equal(normalizeProfile({ ...draft, opener: "a".repeat(161) }), undefined);
  assert.equal(normalizeProfile({ ...draft, guide: "a".repeat(361) }), undefined);
});

test("a station owns multiple projects and never accepts chats, reports or orphan projects", () => {
  assert.equal(detail("station", "WS1"), "/workspaces/stations/WS1");
  assert.equal(changeProject(studio, { ...create, stationId: undefined }), studio);
  assert.equal(changeProject(studio, { ...create, stationId: "missing" }), studio);
  assert.equal(changeProject(studio, { kind: "editStation", stationId: "missing", profile }), studio);
  assert.throws(() => appendTurn(two, "C1", turn, "WS1"));
  assert.throws(() => addStudy(two, { projectId: "WS1", goal: "peers", input: sample }));
  assert.deepEqual(
    two.projects.map((p) => p.stationId),
    ["WS1", "WS1"],
  );
  const other = changeProject(two, { kind: "createStation", profile });
  const third = changeProject(other, { ...create, stationId: "WS2" });
  assert.deepEqual(
    third.projects.map((p) => p.stationId),
    ["WS2", "WS1", "WS1"],
  );
  const edit = changeProject(third, {
    kind: "editStation",
    stationId: "WS1",
    profile: { ...profile, background: "更新" },
  });
  assert.equal(edit.projects, third.projects);
  assert.equal(edit.projects[1].background, profile.background);
  assert.equal(projectDraft(edit.stations[1]).background, "更新");
  const update = changeProject(edit, {
    kind: "edit",
    projectId: "W1",
    profile: { name: "复盘", stationId: "WS2" },
  });
  assert.equal(update.projects[2].stationId, "WS1");
  assert.equal(update.projects[1].name, "内容");
});

test("project chats and independent chats are disjoint and preserve activity order", () => {
  let state = two;
  for (const [i, projectId] of ["W1", "W2", undefined, "W2", "W2", undefined].entries()) {
    state = appendTurn(state, "C" + i, turn, projectId);
  }
  const before = chatLists(state.projects, state.chats);
  const ids = (rows) => rows.map((c) => c.id);
  assert.deepEqual(ids(before.byProject.get("W1")), ["C0"]);
  assert.deepEqual(ids(before.byProject.get("W2")), ["C4", "C3", "C1"]);
  assert.deepEqual(ids(before.independent), ["C5", "C2"]);
  const next = appendTurn(state, "C0", turn);
  const after = chatLists(next.projects, next.chats);
  assert.deepEqual(ids(after.independent), ["C5", "C2"]);
  assert.equal(after.byProject.get("W1")[0], next.chats[0]);
  assert.equal(state.chats[0].id, "C5");
});

test("a custom chat name is literal across languages, projects and subsequent turns", () => {
  const prior = appendTurn(two, "C1", turn, "W1");
  const renamed = withTitle(prior.chats[0], chatTitle("  选题 · Ideas  "));
  const next = appendTurn({ ...prior, chats: [renamed] }, "C1", turn);
  const views = chatLists(next.projects, next.chats);
  assert.deepEqual(views.byProject.get("W1")[0].title, ["选题 · Ideas", "选题 · Ideas"]);
  assert.equal(next.chats[0], views.byProject.get("W1")[0]);
  assert.deepEqual(prior.chats[0].title, ["hello", "你好"]);
  assert.equal(renamed.turns, prior.chats[0].turns);
  assert.equal(views.byProject.get("W1")[0].renamed, true);
});

test("chat names are bounded, and temporary chat names do not trigger storage", () => {
  for (const title of ["", "  ", "a\nb", "a\u0000b", "a\u2028b", "字".repeat(81)])
    assert.equal(chatTitle(title), undefined);
  assert.equal(chatTitle("🌱".repeat(80)), "🌱".repeat(80));
  const chat = appendTurn(two, "C1", turn).chats[0];
  assert.equal(hasSavedMessages(chat, []), false);
  const saved = { ...chat, turns: [{ ...turn, messageId: "m1" }] };
  assert.equal(hasSavedMessages(saved, []), true);
  assert.equal(hasSavedMessages({ ...saved, projectId: "W1" }, []), false);
  assert.equal(hasSavedMessages(chat, [{ chatId: "C1", backend: { keep: true } }]), true);
  assert.equal(hasSavedMessages(chat, [{ chatId: "C2", backend: { keep: true } }]), false);
});

test("deleting a chat removes it and deleting a station removes child projects while keeping detached chats", () => {
  const withChat = appendTurn(two, "C1", turn, "W1");
  const withStandalone = appendTurn(withChat, "C2", turn);
  const removedChat = withoutChat(withStandalone, "C2");
  assert.deepEqual(removedChat.chats.map((c) => c.id), ["C1"]);
  const removedStation = withoutStation(withStandalone, "WS1");
  assert.equal(removedStation.stations.length, 0);
  assert.equal(removedStation.projects.length, 0);
  const detached = removedStation.chats.find((c) => c.id === "C1");
  assert.equal(detached.projectId, undefined);
  assert.equal(detached.turns[0].privateTurn, true);
});
