import assert from "node:assert/strict";
import test from "node:test";
import { detail, historyPath, paths } from "../src/app/navigation/paths.ts";
import { RunStatus } from "../src/core/enums/index.ts";
import { validLocalEndpoint, validLocalModel } from "../src/core/localModel.ts";
import { matchesFocus, prioritize, samplePrompt, scenarios } from "../src/core/preview/fileOrganization.ts";
import {
  filingDemo,
  nextPrefixedId,
  previewTurn,
  transition,
  validChanges,
} from "../src/core/preview/workspace.ts";

test("model connections are restricted to loopback ports and local model IDs", () => {
  assert.ok(validLocalEndpoint("http://localhost:11434"));
  assert.ok(validLocalEndpoint("http://127.0.0.1:8000/v1/"));
  for (const url of [
    "https://remote.invalid",
    "http://localhost:8080@other",
    "http://localhost:8080/v1?q=1",
    "http://localhost:65536",
    "http://localhost:80",
  ]) {
    assert.equal(validLocalEndpoint(url), false);
  }
  assert.ok(validLocalModel("sample/small:1"));
  for (const name of ["", "small:cloud", "example-cloud", "a b", "x".repeat(129)]) {
    assert.equal(validLocalModel(name), false);
  }
});

test("conversation and run IDs occupy exactly one route segment", () => {
  assert.equal(detail("conversation", "C1"), "/conversations/C1");
  assert.equal(detail("run", "R7"), "/runs/R7");
  for (const id of ["", "../settings", "R7?view=runs", "a".repeat(65)]) {
    assert.throws(() => detail("run", id), /Invalid record ID/);
  }
});

test("history keeps valid status filters and discards unknown fields", () => {
  const normalize = (query) => historyPath(new URLSearchParams(query));
  assert.equal(normalize("view=runs&status=waiting_approval"), paths.pending);
  assert.equal(normalize("view=runs&status=invalid"), paths.runs);
  assert.equal(normalize("unknown=1"), paths.history);
});

test("preview rejects empty, ambiguous and conflicting changes", () => {
  const [run] = filingDemo().runs;
  for (const changes of [
    {},
    { "scan_03.pdf": "December/Unknown.pdf" },
    { "scan_01.pdf": "../Railway.pdf" },
    { "scan_01.pdf": "SCAN_02.pdf" },
    { "scan_01.pdf": "December/A.pdf", "scan_02.pdf": "December/a.pdf" },
  ]) {
    assert.equal(validChanges(run, changes), false);
    assert.equal(transition(run, RunStatus.COMMITTED, changes), run);
  }
});

test("only a committed preview can be undone and terminal states reject replay", () => {
  const [run] = filingDemo().runs;
  const changes = { "scan_01.pdf": "December/Railway.pdf" };
  assert.equal(transition(run, RunStatus.ROLLED_BACK), run);
  const committed = transition(run, RunStatus.COMMITTED, changes);
  assert.equal(committed.status, RunStatus.COMMITTED);
  const undone = transition(committed, RunStatus.ROLLED_BACK);
  assert.equal(undone.status, RunStatus.ROLLED_BACK);
  const rejected = transition(run, RunStatus.REJECTED);
  assert.equal(rejected.status, RunStatus.REJECTED);
  for (const finished of [undone, rejected]) {
    assert.equal(transition(finished, RunStatus.COMMITTED, changes), finished);
  }
});

test("every bilingual file scenario suggests its own review without starting a run", () => {
  assert.equal(paths.capabilities, "/capabilities");
  for (const { id, prompt, question } of scenarios) {
    for (const text of prompt) {
      const turn = previewTurn([text, text]);
      assert.equal(turn.focus, id);
      assert.equal(turn.runId, undefined);
    }
    for (const text of question) assert.doesNotMatch(text, /示例|sample/i);
  }
  for (const text of [...samplePrompt, "帮我整理一下下载目录", "Organize my downloads"]) {
    assert.equal(previewTurn([text, text]).focus, "all");
  }
});

test("unrelated chat and edited drafts do not open the sample guide", () => {
  for (const text of [
    "你好",
    "整理一下这篇文章",
    "论文查重",
    "我想买车票",
    "Tell me a story",
    "Repeat the question",
  ]) {
    const turn = previewTurn([text, text]);
    assert.equal(turn.focus, undefined);
    assert.equal(turn.runId, undefined);
  }
});

test("review priority keeps all four files and leaves the original plan untouched", () => {
  const [run] = filingDemo().runs;
  const files = run.report.files;
  const before = structuredClone(run);
  for (const [focus, first] of [
    ["duplicates", "scan_02_copy.pdf"],
    ["archive", "scan_01.pdf"],
    ["undated", "scan_03.pdf"],
  ]) {
    const ordered = prioritize(files, focus);
    assert.equal(ordered[0].name, first);
    assert.deepEqual(new Set(ordered), new Set(files));
    assert.equal(ordered.filter((file) => matchesFocus(file, focus)).length, focus === "archive" ? 2 : 1);
  }
  assert.deepEqual(prioritize(files, "all"), files);
  assert.deepEqual(run, before);
});

test("prefixed IDs avoid collisions when existing records are non-sequential", () => {
  assert.equal(nextPrefixedId("C", [], 1), "C1");
  assert.equal(nextPrefixedId("R", [], 7), "R7");
  assert.equal(nextPrefixedId("C", ["C2"], 1), "C3");
  assert.equal(nextPrefixedId("S", ["S1", "S3", "S4"], 1), "S5");
});
