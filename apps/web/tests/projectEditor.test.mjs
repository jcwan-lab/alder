import assert from "node:assert/strict";
import test from "node:test";
import { detail } from "../src/app/navigation/paths.ts";
import {
  applyRevision,
  withPadding,
  fieldSelection,
  rewriteRequest,
  revisionPatch,
  hasChanges,
} from "../src/core/preview/projectEditor.ts";
import { normalizeProfile, projectFiles } from "../src/core/preview/projectTemplates.ts";
import { initialWorkspace } from "../src/core/preview/workspace.ts";
import { changeProject } from "../src/core/preview/projects.ts";
const zh = (_, cn) => cn;
const en = (english) => english;
const profile = {
  name: "Private name",
  summary: "Private summary",
  guide: "Private guide",
  objective: "Draft goal",
  background: "Draft. 🙌 Draft. Private.",
  stage: "Start",
  opener: "Ready?",
  interests: [0],
};
const [intro, guide, file] = projectFiles(profile, en);
const start = file.body.lastIndexOf("Draft");
const selected = { file, quote: { start, end: start + 5 } };

test("whole document includes exactly the chosen Markdown, applies multiple edits together", () => {
  for (const say of [en, zh]) {
    const doc = projectFiles(profile, say)[2];
    const prompt = rewriteRequest({ file: doc }, " Keep tone ", say);
    assert.doesNotMatch(prompt, /Private name|Private guide|Private summary/);
    assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)), {
      file: "BACKGROUND.md",
      scope: "document",
      passage: doc.body,
      instruction: "Keep tone",
    });
    const replacement = doc.body.replace("Draft goal", "New goal").replace("Start", "In progress");
    const patch = revisionPatch({ file: doc, replacement }, doc);
    assert.deepEqual(patch, { objective: "New goal", stage: "In progress" });
    assert.equal(projectFiles({ ...profile, ...patch }, say)[2].body, replacement);
  }
});

test("quote request contains only selected text and replaces just the correct repeated occurrence", () => {
  for (const say of [en, zh]) {
    const prompt = rewriteRequest(selected, " Keep tone ", say);
    assert.doesNotMatch(prompt, /Private|Ready|Start|🙌/);
    assert.deepEqual(JSON.parse(prompt.split("\n").at(-1)), {
      file: file.path,
      scope: "quote",
      passage: "Draft",
      instruction: "Keep tone",
    });
  }
  assert.equal(withPadding(" Draft \n", "Update"), " Update \n");
  const raw = "  " + profile.background + " ";
  const i = raw.lastIndexOf("Draft");
  assert.deepEqual(fieldSelection(file, "background", raw, { start: i, end: i + 5 }), selected.quote);
  const patch = revisionPatch({ ...selected, replacement: "Updated" }, file);
  assert.equal(
    applyRevision({ ...profile, background: raw }, patch).background,
    "  Draft. 🙌 Updated. Private. ",
  );
  const padding = fieldSelection(file, "background", raw, { start: 0, end: 1 });
  assert.equal(rewriteRequest({ file, quote: padding }, "", en), undefined);
  assert.deepEqual(revisionPatch({ ...selected, replacement: "Updated" }, file), {
    background: "Draft. 🙌 Updated. Private.",
  });
});

test("preview quote can cross Markdown sections without modifying the rest", () => {
  const quote = { start: file.body.indexOf("goal"), end: file.body.indexOf("🙌") - 2 };
  const replacement = file.body
    .slice(quote.start, quote.end)
    .replace("goal", "purpose")
    .replace("Draft", "Changed");
  assert.deepEqual(revisionPatch({ file, quote, replacement }, file), {
    objective: "Draft purpose",
    background: "Changed. 🙌 Draft. Private.",
  });
  assert.equal(
    revisionPatch({ file, quote, replacement: replacement.replace("## Background", "") }, file),
    undefined,
  );
});

test("unusable ranges never become whole-document requests", () => {
  for (const quote of [
    { start: 0, end: 0 },
    { start: -1, end: 2 },
    { start: 5, end: file.body.length + 1 },
    { start: 0.5, end: 6 },
    { start: 0, end: 2 },
  ]) {
    assert.equal(rewriteRequest({ file, quote }, "", zh), undefined);
    assert.equal(revisionPatch({ file, quote, replacement: "Changed" }, file), undefined);
  }
  assert.equal(rewriteRequest(selected, "x".repeat(241), zh), undefined);
  assert.equal(
    rewriteRequest({ file: projectFiles({ name: "N", interests: [1] }, en)[2] }, "", en),
    undefined,
  );
});

test("reject stale, switched, malformed or overlong edits as a unit", () => {
  const changed = projectFiles({ ...profile, stage: "Done" }, en)[2];
  for (const current of [changed, guide, { ...file, path: "README.md" }]) {
    assert.equal(revisionPatch({ ...selected, replacement: "Changed" }, current), undefined);
  }
  for (const replacement of [" ", "x".repeat(500), "a\0b"]) {
    assert.equal(revisionPatch({ ...selected, replacement }, file), undefined);
  }
  for (const replacement of [
    file.body.replace("Start", "two\nlines"),
    file.body.replace("Ready?", "x".repeat(161)),
    file.body.replace("## Goal", "## New"),
    file.body + "\n## Extra",
    file.body.replace("## Background", "## Background\nfoo\n\n## Background"),
    file.body.replace("## Focus", ""),
  ]) {
    assert.equal(revisionPatch({ file, replacement }, file), undefined);
  }
});

test("overview and guide preserve template text and citation rules", () => {
  for (const [doc, field] of [
    [intro, "summary"],
    [guide, "guide"],
  ]) {
    const replacement = doc.body.replace(profile[field], "Polished");
    assert.deepEqual(revisionPatch({ file: doc, replacement }, doc), { [field]: "Polished" });
    assert.equal(revisionPatch({ file: doc, replacement: "Polished" }, doc), undefined);
  }
  assert.equal(
    revisionPatch({ file: intro, replacement: intro.body.replace(profile.name, "Other") }, intro),
    undefined,
  );
  const fallback = projectFiles({ name: "A" }, zh)[1];
  assert.deepEqual(
    revisionPatch({ file: fallback, replacement: fallback.body.replace("告诉我", "列出") }, fallback),
    { guide: "列出哪些是已知事实，哪些是你的建议。" },
  );
});

test("editor changes remain scoped to the selected project and update the three previews", () => {
  const profile = { name: "Notes" };
  const station = changeProject(initialWorkspace(), { kind: "createStation", profile });
  const create = { kind: "create", stationId: "WS1", profile };
  const state = changeProject(changeProject(station, create), create);
  const project = state.projects[1];
  const draft = {
    ...project,
    summary: "Summary",
    background: "Revised notes",
    guide: "Cite sources",
    interests: [1],
  };
  assert.ok(hasChanges(draft, project));
  assert.ok(hasChanges({ ...project, interests: [1] }, project));
  assert.equal(normalizeProfile({ ...draft, summary: "x".repeat(501) }), undefined);
  const next = changeProject(state, { kind: "edit", projectId: project.id, profile: draft });
  assert.equal(next.projects[0], state.projects[0]);
  assert.equal(next.stations, state.stations);
  assert.equal(next.chats, state.chats);
  assert.equal(project.summary, undefined);
  assert.equal(hasChanges(next.projects[1], draft), false);
  const files = projectFiles(next.projects[1], en);
  for (const [i, text] of ["Summary", "Cite sources", "Revised notes"].entries())
    assert.ok(files[i].body.includes(text));
  assert.equal(detail("projectEditor", project.id), "/workspaces/W1/editor");
  assert.throws(() => detail("projectEditor", "../other"));
});
