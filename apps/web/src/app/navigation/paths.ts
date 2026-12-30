import { RunStatus } from "../../core/enums/index.ts";
import type { Chat } from "../../core/preview/workspace.ts";
import type { Project } from "../../core/preview/research.ts";

export const paths = {
  home: "/workbench",
  capabilities: "/capabilities",
  newChat: "/conversations/new",
  conversation: "/conversations/:conversationId",
  run: "/runs/:runId",
  workspaces: "/workspaces",
  station: "/workspaces/stations/:stationId",
  newProject: "/workspaces/stations/:stationId/new",
  stationEditor: "/workspaces/stations/:stationId/editor",
  project: "/workspaces/:projectId",
  allWorkflows: "/workflows",
  workflows: "/workspaces/:projectId/workflows",
  workflowSession: "/workspaces/:projectId/workflows/:flowId/sessions/:sessionId",
  projectOverview: "/workspaces/:projectId/overview",
  projectEditor: "/workspaces/:projectId/editor",
  projectChats: "/workspaces/:projectId/conversations",
  projectChat: "/workspaces/:projectId/conversations/new",
  messages: "/messages",
  history: "/history",
  reports: "/history?view=reports",
  runs: "/history?view=runs",
  pending: "/history?status=waiting_approval",
  settings: "/settings",
  models: "/settings/models",
  connections: "/settings/connections",
  preferences: "/settings/preferences",
  privacy: "/settings/privacy",
  runtime: "/settings/runtime",
} as const;

export function detail(
  kind:
    | "run"
    | "conversation"
    | "station"
    | "newProject"
    | "stationEditor"
    | "project"
    | "workflows"
    | "projectOverview"
    | "projectEditor"
    | "projectChats"
    | "projectChat",
  id: string,
) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("Invalid record ID");
  return paths[kind].replace(/:[^/]+/, id);
}

export type ViewMode = "default" | "resident";

// Shared pages (settings, search and the project chooser) preserve the current view.
export function viewMode(pathname: string, previous: ViewMode): ViewMode {
  if (pathname === paths.allWorkflows || pathname === paths.messages || /^\/workspaces\/[^/]+\/workflows(?:\/|$)/.test(pathname)) return "resident";
  if (pathname.startsWith("/conversations/") || /^\/workspaces\/[^/]+\/conversations\/new$/.test(pathname))
    return "default";
  return previous;
}

export function newChatPath(projectId?: string) {
  return projectId ? detail("projectChat", projectId) : paths.newChat;
}

// A deleted project or chat must never reopen as an unbound draft.
export function resolveChatRoute(
  path: string,
  projects: readonly Pick<Project, "id">[],
  chats: readonly Pick<Chat, "id" | "projectId">[],
): { path: string; projectId?: string } | undefined {
  if (path === paths.newChat) return { path };
  const draft = projects.find(p => path === newChatPath(p.id));
  if (draft) return { path, projectId: draft.id };
  const chat = chats.find(c => path === detail("conversation", c.id));
  if (!chat || (chat.projectId && !projects.some(p => p.id === chat.projectId))) return;
  return { path, projectId: chat.projectId };
}

export function projectDestination(mode: ViewMode, id: string, chats: readonly Pick<Chat, "id" | "projectId">[]) {
  if (mode === "resident") return detail("workflows", id);
  const latest = chats.find(c => c.projectId === id);
  return latest ? detail("conversation", latest.id) : newChatPath(id);
}

export function workflowPath(project: string, session: string, origin: "human" | "feishu", before = 0) {
  if (!/^[a-f0-9]{32}$/.test(session) || !Number.isSafeInteger(before) || before < 0)
    throw Error("Invalid workflow session");
  const kind = origin === "human" ? "tasks" : "feishu";
  return detail("workflows", project) + "/" + kind + "/sessions/" + session + (before ? "?before=" + before : "");
}

export function workflowCursor(search: string) {
  const raw = new URLSearchParams(search).get("before");
  if (raw === null) return 0;
  return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined;
}


export function historyPath(params: URLSearchParams) {
  const status = Object.values(RunStatus).find((value) => value === params.get("status"));
  return status
    ? paths.history + "?status=" + status
    : params.get("view") === "runs"
      ? paths.runs
      : params.get("view") === "reports"
        ? paths.reports
        : paths.history;
}

export function reportPath(id: string, view: "report" | "data" | "sources" = "report") {
  return detail("run", id) + "?view=" + view;
}

export function scopePath(id: string) {
  return detail("run", id) + "?view=permissions";
}
