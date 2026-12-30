import test from "node:test";
import assert from "node:assert/strict";
import { archive, emptyDesktop, restoreDesktop } from "../src/core/preview/desktop.ts";
import { initialWorkspace, appendTurn } from "../src/core/preview/workspace.ts";
import { withoutProject } from "../src/core/preview/projects.ts";
import { previous, retrySource } from "../src/core/preview/turnContext.ts";

const source = { item: "a".repeat(32), run: "b".repeat(32), number: 1 };
const turn = {
  workSource: source,
  privateTurn: true,
  retained: true,
  phase: "answered",
  user: ["Question", "Question"],
  answer: ["Reply", "Reply"],
  timing: { epoch: 1, model: "alpha", endpoint: "local", reusable: false },
};

function desktop() {
  const project = { id: "project", stationId: "project", revision: 1, mainConversationId: "chat" };
  const state = appendTurn({ ...initialWorkspace(), projects: [project] }, "chat", turn, project.id);
  return { ...emptyDesktop(), ...archive(state) };
}

test("work links survive restart without entering the next chat or retry", () => {
  const [chat] = restoreDesktop(desktop()).chats;
  assert.deepEqual(chat.turns[0].workSource, source);
  assert.equal(retrySource(chat.turns[0]), "reference");
  assert.deepEqual(previous(chat, "local", "alpha", true, 1), []);
});

test("work links reject credentials, malformed revisions and unrelated chats", () => {
  for (const workSource of [
    { ...source, token: "secret" },
    { ...source, number: 0 },
    { ...source, run: "wrong" },
  ]) {
    const data = desktop();
    data.chats[0].turns[0] = { ...turn, workSource };
    assert.throws(() => restoreDesktop(data));
  }
  const data = desktop();
  delete data.chats[0].projectId;
  assert.throws(() => restoreDesktop(data));
});
test("deleting the project removes work links from retained transcripts", () => {
  const state = restoreDesktop(desktop());
  const next = withoutProject({ ...state, projects: [{ id: "project" }] }, "project");
  const data = { ...emptyDesktop(), ...archive(next) };
  const [chat] = restoreDesktop(data).chats;
  assert.equal(chat.projectId, undefined);
  assert.equal(chat.turns[0].workSource, undefined);
  assert.equal(chat.turns[0].privateTurn, true);
});
