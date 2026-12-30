import assert from "node:assert/strict";
import test from "node:test";
import { archive, emptyDesktop, restoreDesktop, verifiedChoices } from "../src/core/preview/desktop.ts";
import { initialWorkspace, addStudy, appendTurn, previewTurn } from "../src/core/preview/workspace.ts";
import { changeProject } from "../src/core/preview/projects.ts";
import { sample } from "../src/core/preview/research.ts";
import { TaskStatus } from "../src/core/enums/index.ts";

function fixture() {
  const profile = { name: "Test", objective: "compare", template: "custom" };
  let state = changeProject(initialWorkspace(), { kind: "createStation", profile });
  for (const id of ["W1", "W2"]) {
    state = changeProject(state, { kind: "create", stationId: "WS1", profile });
    state = appendTurn(state, id + "chat", { ...previewTurn([id, id]), retained: true }, id);
  }
  return state;
}
function restart(state) {
  return restoreDesktop(JSON.parse(JSON.stringify({ ...emptyDesktop(), ...archive(state) })));
}

test("repeatable isolated workspace fixture keeps same-named projects, reports and chats separate", () => {
  let state = fixture();
  state = addStudy(state, { chatId: "W1chat", goal: "peers", input: sample, retained: true });
  state = addStudy(state, { goal: "ideas", input: sample, retained: true });
  state = changeProject(state, { kind: "link", reportId: state.reports[0].id, projectId: "W2" });
  const next = restart(restart(state));
  assert.deepEqual(next.projects, state.projects);
  assert.equal(next.chats.find((c) => c.id === "W2chat").projectId, "W2");
  assert.equal(next.reports[1].projectId, "W1");
  assert.equal(next.reports[0].linkedProjectId, "W2");
  assert.equal(next.reports[0].projectId, undefined);
  assert.equal(next.reports[1].posts.length, sample.posts.length);
});

test("temporary turns, titles and incomplete studies never enter the saved snapshot", () => {
  let state = appendTurn(fixture(), "mixed", previewTurn(["private", "private"]));
  state = appendTurn(state, "mixed", { ...previewTurn(["later", "later"]), retained: true });
  state = appendTurn(
    state,
    "W1chat",
    { ...previewTurn(["waiting", "waiting"]), phase: "sending", retained: true },
    "W1",
  );
  state = addStudy(state, {
    goal: "peers",
    input: sample,
    retained: true,
    backend: { run_id: "pending", status: TaskStatus.PAUSED },
  });
  const next = restart(state);
  assert.doesNotMatch(JSON.stringify(next), /private|pending/);
  assert.equal(next.chats.find((c) => c.id === "mixed").title[0], "later");
  assert.equal(next.chats.find((c) => c.id === "W1chat").turns.at(-1).phase, "failed");
});

test("confirmed table reports retain rows only when saving, never restore the task handle", () => {
  const input = { ...sample, source: "paste" };
  const backend = { run_id: "finished", status: TaskStatus.COMPLETED, session: "not-on-disk" };
  const state = addStudy(fixture(), { input, backend, goal: "peers", retained: true, projectId: "W2" });
  assert.equal(restart(state).reports[0].posts.length, sample.posts.length);
  assert.doesNotMatch(JSON.stringify(archive(state)), /not-on-disk/);
  assert.equal(
    restart(addStudy(fixture(), { input, backend, goal: "peers", retained: false })).reports.length,
    0,
  );
});

test("invalid local identities, duplicate records and damaged turns stop restoration", () => {
  const valid = { ...emptyDesktop(), ...archive(fixture()) };
  for (const patch of [
    { save: 1 },
    { projects: [...valid.projects, valid.projects[0]] },
    { chats: [{ id: "C", title: [], turns: [] }] },
    { stations: [{ id: "WS1", name: "bad", folder: "path" }] },
  ]) {
    assert.throws(() => restoreDesktop({ ...valid, ...patch }));
  }
});

test("model preferences are provider scoped and revalidated without paid authorization", () => {
  const catalog = { revision: "new", models: [{ model: "valid", efforts: ["low"], fast: true }] };
  const prefs = ["valid", "gone"].map((model) => ({
    scope: model,
    model,
    provider: "test",
    effort: "low",
    fast: true,
    confirmed_model: model,
  }));
  assert.deepEqual(verifiedChoices(prefs, "other", catalog), {});
  const restored = verifiedChoices(prefs, "test", catalog);
  assert.deepEqual(restored.valid, { revision: "new", effort: "low", fast: false, model: "valid" });
  assert.equal(restored.gone.revision, "");
});

test("unaccepted proposal bodies and update handles stay out of desktop history", () => {
  const state = appendTurn(fixture(), "W1chat", {
    user: ["Write", "写一份计划"], answer: ["Ready", "可预览"], phase: "answered", retained: true,
    panel: { stop: "proposal", candidate: { request_id: "request-secret", target: { artifact_id: "private-id" },
      document: { content: { text: "private-body" } } } },
  }, "W1");
  const archived = archive(state);
  assert.doesNotMatch(JSON.stringify(archived), /private-body|request-secret|private-id/);
  assert.equal(restart(state).chats.find((chat) => chat.id === "W1chat").turns.at(-1).answer[0], "Ready");
});
