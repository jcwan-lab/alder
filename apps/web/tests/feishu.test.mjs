import assert from "node:assert/strict";
import test from "node:test";
import { decision, destinations, messageText } from "../src/features/messages/decision.ts";
import { paths, viewMode } from "../src/app/navigation/paths.ts";
import { defaultGroupTrigger, feishuPolling, personalFeishu, personalSources } from "../src/core/ipc/feishuPersonal.ts";
import { hasDailyBudget } from "../src/core/ipc/coordinator.ts";
import { feishuSelection } from "../src/core/preview/feishuSelection.ts";
import { backgroundProjects } from "../src/core/preview/backgroundProjects.ts";

test("re-enabling Feishu respects each remaining daily limit", () => {
  const canEnable = (calls, tokens) => hasDailyBudget({
    budget: { calls, tokens }, used_calls: 20, used_tokens: 50000,
  });
  assert.equal(canEnable("unlimited", "unlimited"), true);
  assert.equal(canEnable(20, "unlimited"), false);
  assert.equal(canEnable("unlimited", 50000), false);
  assert.equal(canEnable(21, 50001), true);
});

test("polling IPC uses supported seconds and rejects mismatched saves", async t => {
  const original = globalThis.window;
  let reply = 20;
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command, { payload }) => {
    assert.equal(command, "feishu_polling");
    if (payload.op === "set") assert.ok([5, 10, 20, 30, 60].includes(payload.seconds));
    return reply;
  } } };
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  assert.equal(await feishuPolling({ op: "read" }), 20);
  for (const seconds of [5, 10, 20, 30, 60]) {
    reply = seconds;
    assert.equal(await feishuPolling({ op: "set", seconds }), seconds);
  }
  await assert.rejects(feishuPolling({ op: "set", seconds: 10 }));
  reply = 0;
  await assert.rejects(feishuPolling({ op: "read" }));
});

test("background and Feishu default to all saved projects before enabling", () => {
  const mode = { projects: [] };
  const rows = [{ id: "cedar", revision: 1 }, { id: "pine", revision: 3 }, { id: "draft" }];
  assert.deepEqual(backgroundProjects(mode, []), []);
  assert.deepEqual(backgroundProjects(mode, rows), ["cedar", "pine"]);
  const one = backgroundProjects(mode, rows.slice(0, 1));
  assert.deepEqual(feishuSelection(null, one), { checked: ["cedar"], projectIds: [] });
  assert.deepEqual(backgroundProjects(mode, Array.from({length: 13}, (_, i) => ({id: String(i), revision: 1}))), []);
});

test("saved restrictions survive missing projects and live grants take precedence", () => {
  const rows = [{ id: "cedar", revision: 1 }, { id: "pine", revision: 3 }];
  const saved = { projects: [], selected_project_ids: ["pine"] };
  assert.deepEqual(backgroundProjects(saved, rows), ["pine"]);
  assert.deepEqual(backgroundProjects(saved, rows.slice(0, 1)), []);
  assert.deepEqual(backgroundProjects({ ...saved, projects: [{project_id: "cedar"}] }, rows), ["cedar"]);
});

test("default checks every grant without converting a single grant to a fixed binding", () => {
  for (const grants of [[], ["cedar"], ["cedar", "pine"]]) {
    assert.deepEqual(feishuSelection(null, grants), { checked: grants, projectIds: [] });
  }
});

test("explicit bindings stay fixed and deselecting the last project cannot broaden access", () => {
  const grants = ["cedar", "pine", "oak"];
  for (const fixed of [["cedar"], ["pine", "cedar"], ["revoked"]]) {
    assert.deepEqual(feishuSelection(fixed, grants), { checked: fixed, projectIds: fixed });
  }
  assert.deepEqual(feishuSelection([], grants), { checked: [], projectIds: undefined });
});

test("personal Feishu uses its own command and checks a selected conversation by generation", async t => {
  const calls = [];
  const original = globalThis.window;
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command, data) => {
    calls.push([command, data]);
    return { phase: "login" };
  } } };
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  for (const payload of [{ op: "status" }, { op: "start", generation: 7, index: 1 },
    { op: "check", generation: 8 }, { op: "logout" }]) {
    await personalFeishu(payload);
  }
  assert.deepEqual(calls, [
    ["personal_feishu", { payload: { op: "status" } }],
    ["personal_feishu", { payload: { op: "start", generation: 7, index: 1 } }],
    ["personal_feishu", { payload: { op: "check", generation: 8 } }],
    ["personal_feishu", { payload: { op: "logout" } }],
  ]);
});

test("source selection uses a versioned row and supports clearing a binding", async t => {
  const original = globalThis.window;
  const calls = [];
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command, data) => {
    calls.push([command, data]);
  } } };
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  const actions = [
    { op: "messages" },
    { op: "drive", version: "v0", index: 0, enabled: true },
    { op: "create_workflow", version: "v1", index: 1, event: "e".repeat(32), project_id: "a".repeat(32) },
    { op: "follow_self", version: "v0" },
    { op: "search", name: "Team", group: true },
    { op: "add", version: "v0", index: 0, project_ids: [], trigger: defaultGroupTrigger },
    { op: "trigger", version: "v1", index: 0, trigger: "mention" },
    { op: "trigger", version: "v2", index: 0, trigger: "smart" },
    { op: "add", version: "v1", index: 0, project_ids: ["a".repeat(32)] },
    { op: "bind", version: "v2", index: 0, project_ids: ["b".repeat(32), "a".repeat(32)] },
    { op: "bind", version: "v3", index: 0, project_ids: [] },
    { op: "remove", version: "v4", index: 0 },
  ];
  for (const action of actions) await personalSources(action);
  assert.equal(defaultGroupTrigger, "mention_or_name");
  assert.deepEqual(calls, actions.map(payload => ["personal_sources", { payload }]));
});

test("messages belong to Resident and cannot broaden a chat's project scope", () => {
  assert.equal(viewMode(paths.messages, "default"), "resident");
  assert.deepEqual(destinations({ project_ids: [] }, ["a", "b"]), ["a", "b"]);
  assert.deepEqual(destinations({ project_ids: ["a", "c"] }, ["a", "b"]), ["a"]);
  assert.deepEqual(destinations({ project_ids: ["c"] }, ["a", "b"]), []);
});

test("show only verified mentions, separate local filtering from model evidence and trigger state", () => {
  const zh = (_, value) => value;
  const source = { trigger: "mention_or_name" };
  const local = decision({ reason: "local_filter" }, source, zh);
  assert.equal(local.status, "已过滤");
  assert.match(local.detail, /未调用模型/);
  assert.equal(local.basis, null);
  const row = { reason: "disabled", category: "work", task: "review", owner: "me",
    explanation: "点名要求评审。", evidence: "请评审", mention: "@_user_1", text: "@_user_10 @_user_1 请评审" };
  assert.equal(messageText(row, zh), "@_user_10 @我 请评审");
  assert.equal(decision(row, source, zh).status, "未触发");
  assert.equal(decision(row, source, zh).basis, "评审准备 · 交给我 · 点名要求评审。 · “请评审”");
  assert.equal(decision({ ...row, evidence: null }, source, zh).basis, null);
  assert.equal(decision({ ...row, reason: "automatic" }, source, zh).status, "已触发");
});

test("casual messages and notices display a quiet classification even without a quote", () => {
  const en = value => value;
  const row = { reason: "filtered", text: "你今天迟到了吗", explanation: "未经核对" };
  for (const [category, label] of [["chatter", "闲聊"], ["notice", "普通通知"]]) {
    const result = decision({ ...row, category }, {}, en);
    assert.equal(result.tone, "quiet");
    assert.equal(result.status, "已过滤");
    assert.equal(result.detail, label + "，无需处理。");
    assert.equal(result.basis, null);
  }
});

test("a rejected model answer reports the specific cause in the language of the message", () => {
  const en = value => value;
  const zh = (_, value) => value;
  const descriptions = {
    json: "无法解析", duplicate: "重复字段", object: "单个 JSON 对象",
    kind_missing: "未返回消息类别", kind: "无法识别", owner_missing: "未返回任务负责人",
    owner: "负责人标记无效", evidence_missing: "没有提供原文引用", evidence: "180",
    quote: "与消息原文不符", time: "日期无效", time_quote: "不在引用原文中",
    task: "任务类型", project: "项目编号", explanation: "120", extra: "未约定的字段",
  };
  for (const [validation, hint] of Object.entries(descriptions)) {
    const row = { reason: "invalid", validation, text: "请评审 Cedar 的 MR" };
    const result = decision(row, {}, en);
    assert.equal(result.status, "未触发");
    assert.ok(result.detail.includes(hint));
    assert.equal(result.basis, null);
    assert.match(decision({ ...row, text: "Review the MR" }, {}, zh).detail, /^[A-Z]/);
  }
  assert.match(decision({ reason: "invalid", text: "测试" }, {}, en).detail, /未通过校验/);
});

test("Chinese Feishu assessment stays Chinese in the English app, including the quote-only fallback", () => {
  const en = value => value;
  const zh = (_, value) => value;
  const source = { trigger: "mention_or_name" };
  const text = "当前cedar 的 本地代码是否可以完结push？";
  const row = { text, reason: "automatic", category: "work", task: "review", owner: "me", evidence: text };
  const result = decision(row, source, en);
  assert.deepEqual(result, decision(row, source, zh));
  assert.equal(result.status, "已触发");
  assert.equal(result.heading, "模型判断");
  assert.equal(result.basis, "评审准备 · 交给我 · “" + text + "”");
  assert.match(decision({ ...row, explanation: "询问代码是否满足提交条件。" }, source, en).basis, /满足提交条件/);
  const english = decision({ ...row, text: "Ready?", evidence: "Ready?" }, source, zh);
  assert.equal(english.heading, "Model assessment");
  assert.equal(english.status, "Triggered");
});
