import assert from "node:assert/strict";
import test from "node:test";
import { station } from "../src/core/ipc/workspaces.ts";
import { recentTasks } from "../src/core/preview/recentChats.ts";
import { workspaceOrigin, projectDraft } from "../src/core/preview/projects.ts";

const record = {
  workspace_id: "a".repeat(32),
  profile: { name: "Research", template: "custom" },
  label: "Research",
};

test("same name and template, different registered origins survive reload and access changes", () => {
  const folder = station({ ...record, blank: false });
  const blank = station({ ...record, workspace_id: "b".repeat(32), blank: true });
  assert.equal(workspaceOrigin(blank), "from_scratch");
  assert.equal(workspaceOrigin(folder), "existing_folder");
  assert.equal(workspaceOrigin(station(record)), "existing_folder"); // pre-blank folder records
  assert.equal(workspaceOrigin({ id: "WS1", name: "Research" }), "from_scratch");
  assert.deepEqual(station(JSON.parse(JSON.stringify(record))), folder);
  assert.equal(workspaceOrigin({ ...folder, name: "Renamed", readable: false }), "existing_folder");
  assert.ok(!("folder" in projectDraft(folder)));
  assert.throws(() => station({ ...record, blank: "false" }), /invalid_workspace/);
});

test("recent tasks follow chat activity only within their parent, keeping empty tasks", () => {
  const projects = ["first", "empty", "latest", "other"].map((id) => ({
    id,
    name: "Same title",
    stationId: id === "other" ? "B" : "A",
  }));
  const chats = ["other", undefined, "latest", "first", "latest"].map((projectId, i) => ({
    id: String(i),
    projectId,
  }));
  const list = recentTasks("A", projects, chats);
  assert.deepEqual(
    list.map(({ project, count }) => [project.id, count]),
    [
      ["latest", 2],
      ["first", 1],
      ["empty", 0],
    ],
  );
  assert.equal(projects[0].id, "first");
  assert.deepEqual(recentTasks("C", projects, chats), []);
});
