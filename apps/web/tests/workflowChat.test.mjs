import assert from "node:assert/strict";
import test from "node:test";
import { archive, emptyDesktop, restoreDesktop } from "../src/core/preview/desktop.ts";
import { chatLists, withTitle } from "../src/core/preview/recentChats.ts";
import { restoreProjectChats, withoutChat, withoutProject } from "../src/core/preview/projects.ts";
import { workflowChat } from "../src/core/preview/workflowChat.ts";
import { appendTurn, initialWorkspace } from "../src/core/preview/workspace.ts";

const project = { id: "a".repeat(32), stationId: "s", name: "Cedar", revision: 2, mainConversationId: "b".repeat(32) };
const record = {
  project: { project_id: project.id, station_id: "s", revision: 2 },
  origin: "human", phase: "completed", goal: "Release review", model: "test",
  work_session_id: "c".repeat(32), run_id: "d".repeat(32), revision: 1,
  receipt: { model: "test" }, delivery: { draft: "private draft", evidence: [{ quote: "source" }] },
};
const chat = workflowChat(project, record, "e".repeat(32));
const state = restoreProjectChats({ ...initialWorkspace(), projects: [project], chats: [chat] });
const snapshot = () => JSON.parse(JSON.stringify({ ...emptyDesktop(), ...archive(state) }));

test("project and independent chats keep their own activity order without placeholders", () => {
  const free = Array.from({ length: 9 }, (_, i) => ({ id: "free" + i, turns: [] }));
  const other = { ...project, id: "other", mainConversationId: "second" };
  const normal = { id: "normal", projectId: project.id, turns: [] };
  const { byProject, independent } = chatLists([project, other], [
    normal, ...free, ...state.chats, { id: "missing", projectId: "deleted", turns: [] },
  ]);
  assert.deepEqual(byProject.get(project.id).map(c => c.id), [normal.id, chat.id]);
  assert.deepEqual(byProject.get(other.id), []);
  assert.deepEqual(independent, free);
});

test("a new chat stores only a local source pointer and title before the first message", () => {
  const data = snapshot();
  assert.deepEqual(data.chats, [chat]);
  assert.deepEqual(chat.workflow, { item: record.work_session_id, run: record.run_id, number: 1 });
  assert.doesNotMatch(JSON.stringify(data), /private draft|source|receipt/);
  const loaded = restoreDesktop(data);
  assert.deepEqual(loaded.chats, [chat]);
  const another = workflowChat(project, record, "f".repeat(32));
  assert.notEqual(another.id, chat.id);
  assert.deepEqual(another.workflow, chat.workflow);
  const title = goal => workflowChat(project, { ...record, goal, origin: "feishu" }, chat.id).title[1];
  assert.equal(title("untrusted message"), "飞书 · 工作任务");
  assert.equal(title("飞书 · 评审准备 / Feishu review"), "飞书 · 评审准备");
  assert.equal(title("飞书 · 问题排查 / Feishu investigation"), "飞书 · 问题排查");
  assert.equal(title("飞书 · 内容起草 / Feishu writing"), "飞书 · 内容起草");
});

test("reject mismatched, unfinished or unverified work and malformed stored pointers", () => {
  for (const patch of [
    { origin: "synthetic" }, { phase: "cancelled" }, { phase: "running" }, { receipt: null }, { receipt: { model: "other" } },
    { delivery: { draft: "x", evidence: [] } }, { project: { ...record.project, project_id: "other" } },
    { project: { ...record.project, revision: 3 } }, { project: { ...record.project, station_id: "other" } },
  ]) assert.equal(workflowChat(project, { ...record, ...patch }, chat.id), undefined);
  for (const patch of [{ number: 0 }, { run: null }, { item: "bad" }, { token: "bad" }, { revision: 1 }]) {
    const data = snapshot();
    Object.assign(data.chats[0].workflow, patch);
    assert.throws(() => restoreDesktop(data), /invalid_desktop/);
  }
  for (const patch of [{ projectId: undefined }, { workflow: undefined }, { id: project.mainConversationId }]) {
    const data = snapshot();
    Object.assign(data.chats[0], patch);
    assert.throws(() => restoreProjectChats({ ...restoreDesktop(data), projects: [project] }));
  }
});

test("renaming and sending preserve the reference, removing a project detaches saved history", () => {
  const renamed = withTitle(chat, "Review schedule");
  const turn = { user: ["Hi", "你好"], answer: ["OK", "好"], retained: true };
  const next = appendTurn({ ...state, chats: [renamed] }, chat.id, turn, project.id);
  const restored = restoreDesktop({ ...emptyDesktop(), ...archive(next) });
  assert.deepEqual(restored.chats[0], { ...renamed, turns: [turn] });
  const detached = withoutProject(next, project.id);
  assert.equal(detached.chats[0].workflow, undefined);
  assert.equal(detached.chats[0].turns[0].privateTurn, true);
  assert.equal(withoutProject(state, project.id).chats.length, 0);
  assert.deepEqual(withoutChat(state, chat.id).chats.map(c => c.id), []);
});
