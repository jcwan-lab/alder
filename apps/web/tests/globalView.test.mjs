import test from "node:test";
import assert from "node:assert/strict";
import {
  viewMode, newChatPath, projectDestination, resolveChatRoute, workflowPath, workflowCursor, paths,
} from "../src/app/navigation/paths.ts";

test("global view follows the selected project across project list, history and settings", () => {
  for (const mode of ["default", "resident"]) {
    for (const shared of [paths.workspaces, paths.models, paths.connections, paths.history]) {
      assert.equal(viewMode(shared, mode), mode);
    }
    for (const id of ["cedar", "pine"]) {
      const dest = projectDestination(mode, id, [{ id: "chat-" + id, projectId: id }, { id: "older", projectId: id }]);
      assert.equal(dest, mode === "resident" ? "/workspaces/" + id + "/workflows" : "/conversations/chat-" + id);
      assert.equal(viewMode(dest, "default"), mode);
      assert.equal(viewMode(dest, "resident"), mode);
    }
  }
  assert.equal(projectDestination("default", "empty", [{ id: "x", projectId: "other" }]), newChatPath("empty"));
  assert.equal(viewMode("/workspaces/cedar/workflows-other", "default"), "default");
  assert.equal(viewMode("/workspaces/cedar/conversations/new", "resident"), "default");
});

test("workflow details preserve scope and pagination without embedding content or permissions", () => {
  const session = "a".repeat(32);
  assert.equal(workflowPath("pine", session, "feishu"), "/workspaces/pine/workflows/feishu/sessions/" + session);
  const page = workflowPath("pine", session, "feishu", 42);
  assert.equal(page, "/workspaces/pine/workflows/feishu/sessions/" + session + "?before=42");
  assert.equal(workflowPath("pine", session, "human"), "/workspaces/pine/workflows/tasks/sessions/" + session);
  assert.equal(viewMode(page, "default"), "resident");
  assert.equal(workflowCursor("?before=42"), 42);
  assert.equal(workflowCursor(""), 0);
  for (const invalid of ["0", "-2", "1.2", "0x10", "9007199254740992", ""]) {
    assert.equal(workflowCursor("?before=" + invalid), undefined);
  }
  assert.throws(() => workflowPath("../pine", session, "human"));
  assert.throws(() => workflowPath("pine", session + "/bad", "feishu"));
  assert.throws(() => workflowPath("pine", session, "human", -3));
});

test("new conversations default to an unbound chat and use project IDs, never folder names", () => {
  assert.equal(newChatPath(), "/conversations/new");
  assert.equal(newChatPath(""), paths.newChat);
  assert.equal(viewMode(newChatPath(), "resident"), "default");
  for (const project of ["cedar", "pine"]) {
    assert.equal(newChatPath(project), "/workspaces/" + project + "/conversations/new");
    assert.notEqual(newChatPath(project), projectDestination("default", project, [{ id: "chat", projectId: project }]));
    assert.equal(viewMode(newChatPath(project), "resident"), "default");
  }
  assert.throws(() => newChatPath("../folder"));
});

test("reopen free and project chats by ID and reject stale chat and project references", () => {
  const projects = [{ id: "cedar" }, { id: "pine" }];
  const chats = [{ id: "free" }, { id: "first", projectId: "cedar" }, { id: "second", projectId: "cedar" }];
  for (const chat of chats) {
    const path = "/conversations/" + chat.id;
    assert.deepEqual(resolveChatRoute(path, projects, chats), { path, projectId: chat.projectId });
    assert.equal(resolveChatRoute(path, projects, []), undefined);
  }
  assert.equal(resolveChatRoute("/conversations/second", [projects[1]], chats), undefined);
  assert.equal(resolveChatRoute(newChatPath("cedar"), [projects[1]], chats), undefined);
  assert.equal(resolveChatRoute(newChatPath("cedar"), projects, chats).projectId, "cedar");
  assert.equal(resolveChatRoute(newChatPath(), [], []).path, paths.newChat);
  assert.equal(resolveChatRoute(paths.workspaces, projects, chats), undefined);
});
