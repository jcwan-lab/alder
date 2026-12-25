import { RunStatus } from "../../core/enums/index.ts";

export const paths = {
  home: "/workbench",
  capabilities: "/capabilities",
  conversation: "/conversations/:conversationId",
  run: "/runs/:runId",
  workspaces: "/workspaces",
  station: "/workspaces/stations/:stationId",
  newProject: "/workspaces/stations/:stationId/new",
  stationEditor: "/workspaces/stations/:stationId/editor",
  project: "/workspaces/:projectId",
  projectEditor: "/workspaces/:projectId/editor",
  projectChats: "/workspaces/:projectId/conversations",
  projectChat: "/workspaces/:projectId/conversations/new",
  history: "/history",
  reports: "/history?view=reports",
  runs: "/history?view=runs",
  pending: "/history?status=waiting_approval",
  settings: "/settings",
  models: "/settings/models",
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
    | "projectEditor"
    | "projectChats"
    | "projectChat",
  id: string,
) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new Error("Invalid record ID");
  return paths[kind].replace(/:[^/]+/, id);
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
