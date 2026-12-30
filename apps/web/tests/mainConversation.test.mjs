import test from "node:test";
import assert from "node:assert/strict";
import { archive, emptyDesktop, restoreDesktop } from "../src/core/preview/desktop.ts";
import { initialWorkspace, appendTurn } from "../src/core/preview/workspace.ts";
import { changeProject, projectQueryTarget, restoreProjectChats, withoutChat, withoutProject } from "../src/core/preview/projects.ts";
import { localCommand } from "../src/core/preview/projectActions.ts";

const project = { id: "alpha", name: "Same", stationId: "legacy", revision: 1, mainConversationId: "mainA" };
const second = { ...project, id: "beta", mainConversationId: "mainB" };
const saved = { user: ["Hello", "你好"], answer: ["OK", "好"], retained: true };

test("local commands stay in the selected chat or start a new chat", () => {
  const other = { id: "discussion", projectId: project.id, turns: [saved] };
  const free = { id: "free", turns: [saved] };
  let state = restoreProjectChats({ ...initialWorkspace(), projects: [project, second], chats: [free, other] });
  for (const command of ["/进展", "/progress"]) {
    const target = projectQueryTarget(state, project.id, other.id, "fresh");
    assert.equal(target, other.id);
    assert.equal(localCommand(command), "progress");
    const turn = { ...saved, privateTurn: true, localProgress: true };
    state = appendTurn(state, target, turn, project.id);
  }
  assert.equal(state.chats.length, 2);
  assert.equal(state.chats[0].turns.length, 3);
  assert.equal(projectQueryTarget(state, second.id, undefined, "fresh"), "fresh");
  assert.equal(projectQueryTarget(state, second.id, other.id, "fresh"), undefined);
  assert.equal(projectQueryTarget(state, project.id, free.id, "fresh"), undefined);
  assert.equal(projectQueryTarget(state, "deleted", undefined, "fresh"), undefined);
});

test("legacy conversations use the first question and preserve manual titles", () => {
  const main = { id: "mainA", projectId: "alpha", renamed: true, cleared: 2,
    title: ["Same · Main conversation", "Same · 主会话"], turns: [saved] };
  const restored = restoreProjectChats({ ...initialWorkspace(), projects: [project], chats: [main] });
  assert.deepEqual(restored.chats, [{ ...main, title: saved.user }]);
  const renamed = { ...main, title: ["Plan", "计划"] };
  assert.deepEqual(restoreProjectChats({ ...restored, chats: [renamed] }).chats, [renamed]);
  assert.equal(restoreProjectChats(restored), restored);
});

test("restoration never adds empty conversations", () => {
  let old = { ...initialWorkspace(), projects: [project, second] };
  for (const id of ["one", "two", "three"]) old = appendTurn(old, id, saved, project.id);
  const state = restoreProjectChats(old);
  assert.equal(state.chats.length, 3);
  assert.deepEqual(state.chats.slice(0, 3), old.chats);
  assert.deepEqual(restoreProjectChats(state), state);
  const data = archive(state);
  assert.equal(data.chats.length, 3);
  const next = restoreDesktop({ ...emptyDesktop(), ...data });
  const restored = restoreProjectChats({ ...next, projects: state.projects });
  assert.deepEqual(restored.chats.map(c => c.id), state.chats.map(c => c.id));
});

test("reject duplicate or mismatched main bindings before displaying project content", () => {
  const state = { ...initialWorkspace(), projects: [project, second] };
  assert.throws(() => restoreProjectChats({ ...state, projects: [project, {...second, mainConversationId: "mainA"}] }));
  assert.throws(() => restoreProjectChats(appendTurn(state, "mainB", saved, project.id)));
  assert.throws(() => restoreProjectChats(appendTurn(state, "mainA", saved, second.id)));
});

test("clear removes the selected transcript only and temporary turns are never archived", () => {
  let state = restoreProjectChats({ ...initialWorkspace(), projects: [project, second] });
  state = appendTurn(state, "mainA", saved, project.id);
  state = appendTurn(state, "mainA", {...saved, retained:false}, project.id);
  state = appendTurn(state, "mainB", saved, second.id);
  assert.equal(archive(state).chats.find(c => c.id === "mainA").turns.length, 1);
  const cleared = withoutChat(state, "mainA");
  assert.equal(cleared.chats.find(c => c.id === "mainA"), undefined);
  assert.deepEqual(cleared.chats.find(c => c.id === "mainB").turns, [saved]);
  assert.deepEqual(archive(cleared).chats.map(c => c.id), ["mainB"]);
  assert.equal(withoutProject(cleared, project.id).chats.length, 1);
});

test("standalone preview creates no station and rename does not replace the main chat", () => {
  const create = {kind: "standalone", profile: {name:"Demo"}};
  const state = changeProject(initialWorkspace(), create);
  assert.equal(state.stations.length, 0);
  const [first] = state.projects;
  const renamed = changeProject(state, {kind:"edit", projectId:first.id, profile:{name:"Changed"}});
  assert.equal(renamed.projects[0].mainConversationId, first.mainConversationId);
  const history = appendTurn(renamed, first.mainConversationId, saved, first.id);
  const next = changeProject(withoutProject(history, first.id), create);
  assert.notEqual(next.projects[0].mainConversationId, first.mainConversationId);
  assert.equal(next.chats.find(c => c.id === first.mainConversationId).projectId, undefined);
});
