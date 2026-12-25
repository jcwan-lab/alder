import test from "node:test";
import assert from "node:assert/strict";
import { suggestedResearch, parseTable, sample, analyze, summarize } from "../src/core/preview/research.ts";
import { addStudy, initialWorkspace, previewTurn } from "../src/core/preview/workspace.ts";
import { detail, paths, historyPath, reportPath } from "../src/app/navigation/paths.ts";

const header = "账号,作品ID,选题,7天点赞\n";
const study = { goal: "ideas", input: sample };

test("sample comparison traces medians back to original rows", () => {
  const { groups, high, low } = analyze(sample.posts, "account", false);
  assert.deepEqual(
    groups.map((g) => g.median),
    [35, 70, 25],
  );
  assert.deepEqual([low, high], [25, 70]);
  assert.deepEqual([groups[1].left.line, groups[1].right.line], [7, 8]);
  assert.deepEqual([groups[1].left.likes, groups[1].right.likes], [60, 80]);
  assert.equal(groups[1].left, sample.posts[5]);
});

test("exclude a unique peak reversibly, avoid dropping either tied maximum", () => {
  const { groups, peak, topics } = analyze(sample.posts, "account", true);
  assert.equal(peak.likes, 210);
  assert.equal(groups[0].median, 30);
  assert.equal(groups[0].left, groups[0].right);
  assert.deepEqual(
    topics.map((t) => t.median),
    [40, 25],
  );
  assert.equal(sample.posts.length, 12);
  assert.equal(analyze(sample.posts, "topic", false).topics[0].median, 60);
  const { input } = parseTable(header + "a,1,x,9\nb,1,y,9");
  const tied = analyze(input.posts, "account", true);
  assert.equal(tied.peak, undefined);
  assert.equal(tied.groups.length, 2);
  assert.equal(tied.topics.length, 0);
  assert.equal(analyze(input.posts.slice(0, 1), "topic", true).groups.length, 1);
});

test("reordered bilingual TSV headers, zero, fractional median and preserved IDs", () => {
  const { input } = parseTable(
    "\ufeffTopic\t7-day likes\tPost ID\tAccount\r\nx\t1\t001\t甲\r\ny\t0\t002\t甲\r\n",
  );
  assert.equal(input.posts[0].work, "001");
  const [g] = summarize(input.posts, "account");
  assert.equal(g.median, 0.5);
  assert.equal(g.left.line, 3);
  assert.equal(input.posts[0].line, 2);
  assert.equal(input.source, "paste");
});

test("reject ambiguous headers, malformed rows and duplicate IDs within an account", () => {
  assert.equal(parseTable("账号,作品ID,账号,7天点赞\na,1,b,2").error, "header");
  assert.equal(parseTable(header + "a,1,,2").error, "row");
  assert.equal(parseTable(header + "a,1,2").error, "row");
  assert.equal(parseTable(header + "a,1," + "x".repeat(81) + ",2").error, "row");
  assert.deepEqual(parseTable(header + " 甲,1,x,40\n甲,1,y,50"), { error: "duplicate", line: 3 });
  for (const v of ["", "-1", "1.5", "=2+3", "1e7", "1234567890123", "未知"]) {
    assert.deepEqual(parseTable(header + "a,1,x," + v), { error: "likes", line: 2 });
  }
});

test("bound the entire paste before analysis, never truncate", () => {
  const rows = Array.from({ length: 500 }, (_, i) => "a," + i + ",x,1").join("\n");
  assert.equal(parseTable(header + rows).input.posts.length, 500);
  for (const s of ["", header, header + rows + "\na,500,x,1", "x".repeat(64001)]) {
    assert.equal(parseTable(s).error, "size");
  }
});

test("asking for guidance is not consent to start a study or open a folder", () => {
  for (const text of ["帮我看看同行", "下周拍什么", "Compare creators"]) {
    const result = previewTurn([text, text]);
    assert.equal(suggestedResearch(text), true);
    assert.equal(result.research, undefined);
    assert.doesNotMatch(result.answer.join(" "), /Deep research|深度研究|Skills →/);
    assert.equal(result.runId, undefined);
    assert.equal(result.focus, undefined);
  }
  assert.equal(previewTurn(["hello", "hello"]).research, undefined);
  assert.throws(() => addStudy(initialWorkspace(), { ...study, input: { source: "paste", posts: [] } }));
});

test("changing data creates an independent report, no file approval or pasted fields in chat", () => {
  const first = addStudy(initialWorkspace(), study);
  const { input } = parseTable(header + "personal-name,100,private-topic,0");
  const next = addStudy(first, { ...study, input });
  assert.deepEqual(
    next.reports.map((r) => [r.source, r.posts.length]),
    [
      ["paste", 1],
      ["sample", 12],
    ],
  );
  assert.equal(first.reports.length, 1);
  assert.equal(next.runs, first.runs);
  assert.doesNotMatch(JSON.stringify(next.chats), /private-topic|personal-name/);
  assert.equal(next.chats[0].turns[0].runId, next.reports[0].id);
});

test("same-named projects remain separate, follow-ups keep their scope", () => {
  const start = {
    ...initialWorkspace(),
    projects: [
      { name: "same", id: "W1" },
      { name: "same", id: "W2" },
    ],
  };
  const first = addStudy(start, { ...study, projectId: "W1" });
  const chatId = first.reports[0].chatId;
  const second = addStudy(first, { ...study, projectId: "W2" });
  const third = addStudy(second, { ...study, chatId });
  assert.deepEqual(
    third.reports.map((r) => r.projectId),
    ["W1", "W2", "W1"],
  );
  assert.equal(third.chats.length, second.chats.length);
  assert.throws(() => addStudy(second, { ...study, chatId, projectId: "W2" }));
  assert.throws(() => addStudy(start, { ...study, projectId: "missing" }));
  assert.throws(() => addStudy(start, { ...study, chatId: "missing" }));
});

test("report and project routes accept IDs only, status wins over report history", () => {
  assert.equal(reportPath("S1", "data"), "/runs/S1?view=data");
  assert.equal(detail("project", "W1"), "/workspaces/W1");
  assert.throws(() => reportPath("test?path=abc"));
  assert.equal(historyPath(new URLSearchParams("view=reports")), paths.reports);
  assert.equal(historyPath(new URLSearchParams("view=reports&status=waiting_approval")), paths.pending);
});
