import assert from "node:assert/strict";
import test from "node:test";
import { retainedMessages } from "../src/core/preview/desktop.ts";

test("only archived turns contribute to the source index", () => {
  const turns = [
    { retained: true },
    {},
    { runId: "old", retained: true },
    { retained: true },
    { runId: "r", retained: true },
  ];
  const messages = retainedMessages({ turns }, [
    { id: "old", retained: true, syncFailed: true },
    { id: "r", retained: true },
  ]);
  assert.deepEqual(
    turns.map((t) => messages.get(t)),
    [1, undefined, undefined, 2, 3],
  );
});

import { localCommand } from "../src/core/preview/projectActions.ts";
import { previous } from "../src/core/preview/turnContext.ts";
import { archive, emptyDesktop, restoreDesktop } from "../src/core/preview/desktop.ts";

test("only explicit local commands bypass conversation tool selection", () => {
  for (const text of [
    "项目成果有哪些",
    "列出已确认的报告",
    "看看项目进展",
    "打开第二份",
    "项目的成果和目录",
    "What project artifacts do we have?",
    "Show my saved reports",
    "Write a report",
    "List files",
    "Please /artifacts",
    "/artifacts extra",
  ]) {
    assert.equal(localCommand(text), undefined);
  }
  for (const cmd of ["/artifacts", " /成果 ", "/both", "/全部记录"]) assert.equal(localCommand(cmd), undefined);
  assert.equal(localCommand("/progress"), "progress");
});

test("local cards never replay to the model or persist targets, and temporary cards disappear", () => {
  const data = emptyDesktop();
  const local = {
    panel: { profile: { values: { objective: "secret" } } },
    artifactEvent: { history: true },
    user: ["open", "打开"],
    answer: ["local", "本机"],
    privateTurn: true,
    retained: true,
  };
  const chat = {
    id: "chat",
    projectId: "p",
    title: local.user,
    turns: [
      {
        user: ["q", "q"],
        answer: ["a", "a"],
        timing: { endpoint: "host", model: "m", reusable: true, epoch: 1 },
        retained: true,
      },
      local,
      { ...local, retained: false },
    ],
  };
  assert.deepEqual(previous(chat, "host", "m", true, 1), [{ question: "q", answer: "a" }]);
  const saved = archive({ ...data, chats: [chat] });
  assert.equal(saved.chats[0].turns.length, 2);
  assert.ok(!JSON.stringify(saved).includes("secret"));
  assert.deepEqual(restoreDesktop({ ...data, ...saved }).chats[0].turns[1].artifactEvent, {
    history: true,
  });
});

test("detaching a project preserves both legacy and current private queries", () => {
  const data = emptyDesktop();
  const turn = { user: ["query", "查询"], answer: ["local", "本机"], privateTurn: true, retained: true };
  const chat = { id: "chat", title: turn.user, turns: [
    { ...turn, artifactEvent: { history: true } },
    { ...turn, localProgress: true },
  ] };
  const restored = restoreDesktop({ ...data, ...archive({ ...data, chats: [chat] }) });
  assert.deepEqual(restored.chats[0].turns, chat.turns);
  assert.deepEqual(previous(restored.chats[0], "host", "m", true, 1), []);
});
