import assert from "node:assert/strict";
import test from "node:test";
import { changeProject, reportProject, withoutProject } from "../src/core/preview/projects.ts";
import { sample } from "../src/core/preview/research.ts";
import { addStudy, initialWorkspace } from "../src/core/preview/workspace.ts";

const study = { goal: "peers", input: sample };
const initial = addStudy(
  changeProject(initialWorkspace(), { kind: "createStation", profile: { name: "Studio" } }),
  study,
);
const { id: reportId, chatId } = initial.reports[0];
const profile = { name: "  研究  ", objective: " 关注教程 " };
const create = { kind: "create", stationId: "WS1", profile, reportId };

test("a confirmed draft links once without changing the conversation, sample or task", () => {
  const state = changeProject(initial, create);
  assert.deepEqual(state.projects, [{ id: "W1", stationId: "WS1", name: "研究", objective: "关注教程" }]);
  assert.equal(reportProject(state.reports[0]), "W1");
  assert.equal(state.chats, initial.chats);
  assert.equal(state.runs, initial.runs);
  assert.equal(state.reports.length, 1);
  assert.equal(state.reports[0].posts, sample.posts);
  assert.equal(state.reports[0].projectId, undefined);
  assert.equal(state.reports[0].chatId, chatId);
  assert.equal(changeProject(state, create), state);
  const continued = addStudy(state, { ...study, chatId });
  assert.equal(reportProject(continued.reports[0]), undefined);
  assert.equal(reportProject(continued.reports[1]), "W1");
  assert.equal(initialWorkspace().projects.length, 0);
});

test("same names have distinct IDs, and linking never overwrites a goal or moves a scoped report", () => {
  const first = changeProject(initial, { kind: "create", stationId: "WS1", profile });
  const both = changeProject(first, { kind: "create", stationId: "WS1", profile: { name: "研究" } });
  const link = { kind: "link", projectId: "W1", reportId };
  const linked = changeProject(both, link);
  assert.equal(linked.projects, both.projects);
  assert.equal(reportProject(linked.reports[0]), "W1");
  assert.equal(changeProject(linked, { ...link, projectId: "W2" }), linked);
  const scoped = addStudy(linked, { ...study, projectId: "W2" });
  assert.equal(changeProject(scoped, { ...link, reportId: scoped.reports[0].id }), scoped);
  const edited = changeProject(scoped, {
    kind: "edit",
    projectId: "W2",
    profile: { name: "B", objective: " " },
  });
  assert.equal(edited.projects[0].name, "B");
  assert.equal(edited.projects[0].objective, undefined);
  assert.equal(edited.projects[1].objective, "关注教程");
  assert.equal(edited.reports, scoped.reports);
});

test("one-time choice only dismisses this prompt and leaves manual linking available", () => {
  const skipped = changeProject(initial, { kind: "dismiss", reportId });
  assert.equal(skipped.projects, initial.projects);
  assert.equal(skipped.reports[0].dismissedProjectPrompt, true);
  const next = addStudy(skipped, study);
  assert.equal(next.reports[0].dismissedProjectPrompt, undefined);
  const added = changeProject(next, create);
  assert.equal(reportProject(added.reports[1]), "W1");
  assert.equal(added.reports[1].dismissedProjectPrompt, false);
});

test("invalid drafts, missing targets and unfinished reports cannot leave orphan workspaces", () => {
  for (const bad of [{ name: " " }, { name: "n".repeat(61) }, { name: "x", objective: "g".repeat(241) }]) {
    assert.equal(changeProject(initial, { ...create, profile: bad }), initial);
  }
  assert.equal(changeProject(initial, { ...create, reportId: "missing" }), initial);
  assert.equal(changeProject(initial, { kind: "link", projectId: "missing", reportId }), initial);
  for (const patch of [
    { syncFailed: true },
    { backend: { status: "paused" } },
    { backend: { status: "failed" } },
  ]) {
    const state = { ...initial, reports: [{ ...initial.reports[0], ...patch }] };
    assert.equal(changeProject(state, create), state);
  }
});

test("saved samples retain their own retention policy when attached", () => {
  const backend = { status: "completed", keep: true };
  const restored = { ...initial, reports: [{ ...initial.reports[0], backend }] };
  const state = changeProject(restored, create);
  assert.equal(reportProject(state.reports[0]), "W1");
  assert.equal(state.reports[0].backend, backend);
});

test("removing a project detaches its chats and reports without replaying private turns", () => {
  const state = changeProject(initial, create);
  const chat = { ...state.chats[0], projectId: "W1" };
  const other = { ...chat, id: "C2", projectId: "W2" };
  const result = withoutProject({ ...state, chats: [chat, other] }, "W1");
  assert.equal(result.projects.length, 0);
  assert.equal(result.stations, state.stations);
  assert.equal(result.chats[0].projectId, undefined);
  assert.equal(result.chats[0].turns[0].privateTurn, true);
  assert.equal(result.chats[1], other);
  assert.equal(result.reports[0].id, reportId);
  assert.equal(reportProject(result.reports[0]), undefined);
  assert.equal(withoutProject(result, "W1"), result);
});
