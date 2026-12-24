import assert from "node:assert/strict";
import test from "node:test";
import {
  localProjects,
  localQuestions,
  parseRecommendations,
  recommendationRequest,
} from "../src/core/preview/recommendations.ts";
import { templateIds } from "../src/core/preview/projectTemplates.ts";

const zh = (_, s) => s;
const en = (s) => s;
const profile = {
  id: "private-id",
  name: "动画工作室",
  folder: "secret-path",
  guide: "private-style",
  template: "creator",
  objective: "研究同行",
  background: "学生",
  interests: [0],
  opener: "old-opener",
};

test("all templates offer localized projects and editable starter questions", () => {
  for (const template of templateIds) {
    for (const say of [zh, en]) {
      const ideas = localProjects({ name: "Studio", template }, say);
      assert.equal(new Set(ideas.map((i) => i.name)).size, 3);
      for (const idea of ideas) {
        const questions = localQuestions({ ...idea, template }, say);
        assert.equal(new Set(questions).size, 3);
        assert.ok(questions.every((q) => /[?？]$/.test(q)));
      }
    }
  }
  assert.equal(localProjects(profile, zh)[0].name, "同行研究");
  assert.equal(localProjects({ ...profile, objective: "每周复盘" }, zh)[0].name, "运营复盘");
  assert.match(localQuestions({ ...profile, name: "灵感库" }, zh)[0], /点子/);
});

test("only approved fields from the current scope enter a recommendation request", () => {
  for (const kind of ["questions", "projects"]) {
    const request = recommendationRequest(kind, profile, zh);
    assert.doesNotMatch(request, /secret-path|private-id|old-opener|private-style/);
    const data = JSON.parse(request.split("\n").at(-1));
    assert.equal(data.name, kind === "questions" ? profile.name : undefined);
    assert.equal(data.background, kind === "projects" ? profile.background : undefined);
    assert.equal(data.objective, profile.objective);
  }
});

test("recommendations cannot specify actions, identifiers, oversized fields or duplicates", () => {
  const idea = { name: "创意", objective: "找灵感" };
  for (const bad of [
    [],
    [idea, idea],
    [{ ...idea, id: "fake" }],
    [null],
    [{ ...idea, name: "x".repeat(33) }],
    [{ ...idea, objective: " " }],
  ]) {
    assert.equal(parseRecommendations("projects", JSON.stringify({ projects: bad })), undefined);
  }
  for (const bad of [[], [" a ", "a"], ["a", "b", "c", "d"], [null], [" "], ["x".repeat(141)], ["x\ny"]]) {
    assert.equal(parseRecommendations("questions", JSON.stringify({ questions: bad })), undefined);
  }
  assert.equal(parseRecommendations("projects", '{"projects":[],"action":"write"}'), undefined);
  assert.equal(parseRecommendations("projects", '{"questions":["abc"]}'), undefined);
  assert.deepEqual(parseRecommendations("projects", JSON.stringify({ projects: [idea] })), {
    kind: "projects",
    items: [idea],
  });
  assert.deepEqual(parseRecommendations("questions", '{"questions":[" 首先做什么？ "]}'), {
    kind: "questions",
    items: ["首先做什么？"],
  });
});
