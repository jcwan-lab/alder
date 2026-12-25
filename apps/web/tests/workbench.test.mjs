import test from "node:test";
import assert from "node:assert/strict";
import { migrateLegacy } from "../src/core/preview/migrate.ts";
import { previous, draftPolicy, retrySource } from "../src/core/preview/turnContext.ts";
import { restoreDesktop, emptyDesktop } from "../src/core/preview/desktop.ts";

test("ordinary retries and starters keep project lookup without reusing files or creating memory", () => {
  const retry = retrySource({ phase: "failed" });
  assert.equal(retry, "project");
  assert.deepEqual(draftPolicy(retry, false, false), { privateTurn: false, skipMemory: true });
  assert.equal(draftPolicy("typed", false, false).privateTurn, false);
  for (const source of [
    "restored", "reference",
    retrySource({ phase: "failed", privateTurn: true }),
    retrySource({ phase: "failed", citations: [{ path: "README.md" }] }),
  ]) assert.equal(draftPolicy(source, false, false).privateTurn, true);
  assert.equal(draftPolicy(retry, true, false).privateTurn, true);
  assert.equal(draftPolicy(retry, false, true).privateTurn, true);
});

test("interrupted migration replays saved nonces and preserves same-named owners", async () => {
  const profile = { name: "same", template: "custom" };
  const data = {
    ...emptyDesktop(),
    stations: [
      { id: "WS1", ...profile },
      { id: "WS2", ...profile },
    ],
    projects: [
      { id: "W1", stationId: "WS1", ...profile },
      { id: "W2", stationId: "WS2", ...profile },
    ],
    drafts: [
      ["draft:W2", "a"],
      ["draft:WS1", "b"],
    ],
    choices: [{ scope: "draft:W1", model: "small", provider: "Ollama" }],
    chats: [
      {
        id: "chat",
        title: ["saved", "saved"],
        projectId: "W1",
        turns: [{ retained: true, user: ["q", "q"], answer: ["a", "a"] }],
      },
    ],
    route: "/workspaces/W2/conversations",
  };
  let i = 0,
    last;
  const registry = new Map();
  const issue = (nonce) => {
    if (!registry.has(nonce)) registry.set(nonce, { id: String(10 + registry.size).padStart(32, "0") });
    return registry.get(nonce);
  };
  const api = {
    key: () => String(++i).padStart(32, "a"),
    persist: async (value) => {
      last = value;
    },
    station: async (k) => issue(k),
    project: async (k) => issue(k),
  };
  await assert.rejects(
    migrateLegacy(data, {
      ...api,
      project: async (k) => {
        issue(k);
        throw Error("interrupted");
      },
    }),
  );
  restoreDesktop(last);
  const fixed = await migrateLegacy(last, api);
  assert.equal(i, 4);
  assert.equal(registry.size, 4);
  assert.equal(fixed.chats[0].projectId, "12".padStart(32, "0"));
  assert.equal(fixed.choices[0].scope, "draft:" + fixed.chats[0].projectId);
  assert.equal(fixed.route, "/workspaces/" + fixed.drafts[0][0].slice(6) + "/conversations");
  assert.equal(fixed.stations.length, 0);
  assert.equal(fixed.projects.length, 0);
  assert.equal(restoreDesktop(fixed).chats.length, 1);
  assert.deepEqual(await migrateLegacy(fixed, api), fixed);
  assert.throws(() =>
    restoreDesktop({ ...data, projects: [{ ...data.projects[0], stationId: "missing" }] }),
  );
});
test("history stays scoped to destination, retention and reusable turns", () => {
  const base = {
    messageId: "saved",
    user: ["q", "q"],
    answer: ["a", "a"],
    timing: { endpoint: "here", model: "m", reusable: true },
  };
  const read = (t, save = true) => previous({ turns: [base, t] }, "here", "m", save);
  assert.equal(read(base).length, 2);
  assert.equal(read(base, false).length, 0);
  for (const timing of [
    { ...base.timing, model: "n" },
    { ...base.timing, endpoint: "there" },
    { ...base.timing, reusable: false },
    undefined,
  ]) {
    assert.equal(read({ ...base, timing }).length, 0);
  }
  assert.equal(read({ ...base, messageId: undefined, retained: false }).length, 0);
  assert.equal(read({ ...base, messageId: undefined, retained: true }).length, 2);
  assert.equal(previous({ turns: Array(12).fill(base) }, "here", "m", true).length, 6);
});
