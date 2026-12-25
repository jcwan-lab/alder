import assert from "node:assert/strict";
import test from "node:test";
import { extractSuggestions, parseSuggestion, proactiveSuggestions, safeExcerpt, suggestionKey } from "../src/core/preview/memory.ts";

test("extract one field per explicit statement, never promote a one-off instruction", () => {
  assert.deepEqual(extractSuggestions("这次先看三天。我的目标是每周更新。先给结论。先给结论。"), [
    { field: "objective", value: "我的目标是每周更新" },
    { field: "guide", value: "先给结论" },
  ]);
  assert.deepEqual(extractSuggestions("I am a student. My goal is practice. I prefer summaries"), [
    { field: "background", value: "I am a student" },
    { field: "objective", value: "My goal is practice" },
    { field: "guide", value: "I prefer summaries" },
  ]);
  assert.deepEqual(extractSuggestions("Hello"), []);
  assert.equal(safeExcerpt("token: demo"), false);
});

test("a model can quote selected text but cannot invent values, expand scope or confirm", () => {
  const quote = {field:"guide",value:"先给结论"};
  assert.deepEqual(parseSuggestion(JSON.stringify(quote), "请先给结论"), quote);
  for (const patch of [{field:"station_guide"}, {value:"凭空编造"}, {confirm:true}, {tools:[]}, {value:""}]) {
    assert.equal(parseSuggestion(JSON.stringify({...quote,...patch}), "请先给结论"), undefined);
  }
  assert.equal(parseSuggestion("not json", "hello"), undefined);
});


const project = { id: "a".repeat(32), stationId: "b".repeat(32), revision: 1, name: "Studio" };
const pitch = "我正在运营一个面向年轻女性的动漫 IP，希望半年内积累一万粉丝。以后给我建议的时候，尽量先说结论，再展开分析。";

test("a natural project turn suggests one change per field, goals first, without losing qualifiers", () => {
  assert.deepEqual(proactiveSuggestions(pitch, project), [
    {field:"objective",value:"希望半年内积累一万粉丝"},
    {field:"background",value:"我正在运营一个面向年轻女性的动漫 IP"},
    {field:"guide",value:"以后给我建议的时候，尽量先说结论，再展开分析"},
  ]);
  assert.deepEqual(proactiveSuggestions("My goal is to publish weekly. I prefer summaries.", project), [
    {field:"objective",value:"My goal is to publish weekly"},
    {field:"guide",value:"I prefer summaries"},
  ]);
  assert.equal(proactiveSuggestions("我的目标是持续更新。我的目标是每周两期。", project).length, 1);
  assert.equal(proactiveSuggestions("我想每周更新两期，先给结论。",project).length,2);
});

test("automatic hints skip one-offs, questions, quoted material, secrets, system content and unbound projects", () => {
  for (const text of ["请帮我找一份报告", "我的目标是什么？", "我希望你帮我比较两个产品", "我想知道有什么不同",
    "这次先给结论", "我的目标是保密，不要记住", "我在想要不要换个项目", "I am looking for a report",
    "My goal is weekly. token: secure", "我在做研究。密码是示例", "我正在做测试，邮箱是me@example.org",
    "My goal is to win?", "I want to know more", "My goal is to publish, just for today.",
    "项目背景 · 我在创业\n研究目标 · 增长", "引文：\n我的目标是每周更新", "例如，我的目标是每周更新", "先给我看看这个数据"]) {
    assert.deepEqual(proactiveSuggestions(text,project), [],text);
  }
  for (const scope of [undefined, {...project,revision:undefined}, {...project,id:"W1"}, {...project,stationId:"WS1"}])
    assert.deepEqual(proactiveSuggestions(pitch,scope),[]);
});

test("already saved or dismissed suggestions stay quiet within their project only", () => {
  const [hint] = proactiveSuggestions("我的目标是每周更新。",project);
  const muted = new Set([suggestionKey(project.id,hint)]);
  assert.deepEqual(proactiveSuggestions(hint.value,{...project,objective:"每周更新。"}),[]);
  assert.deepEqual(proactiveSuggestions(hint.value,project,muted),[]);
  assert.deepEqual(proactiveSuggestions(hint.value,{...project,id:"c".repeat(32)},muted),[hint]);
});

test("shared offline examples match the Python service baseline", async () => {
  const { readFile } = await import("node:fs/promises");
  const fixtures = new URL("../../../tests/fixtures/memory_rules.json", import.meta.url);
  for (const [message, expected] of JSON.parse(await readFile(fixtures, "utf8"))) {
    assert.deepEqual(proactiveSuggestions(message, project), expected);
  }
});
