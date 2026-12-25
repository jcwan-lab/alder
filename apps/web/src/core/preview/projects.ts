import { TaskStatus } from "../enums/index.ts";
import { normalizeProfile, type ProjectProfile } from "./projectTemplates.ts";
import type { Station, Report } from "./research.ts";
import type { PreviewState } from "./workspace.ts";

type Profile = ProjectProfile;
export type ProjectChange =
  | { kind: "createStation"; profile: Profile }
  | { kind: "editStation"; stationId: string; profile: Profile }
  | { kind: "create"; stationId: string; profile: Profile; reportId?: string }
  | { kind: "edit"; profile: Profile; projectId: string }
  | { kind: "link"; projectId: string; reportId: string }
  | { kind: "dismiss"; reportId: string };

// The host derives blank from the persisted identity, even when access is revoked.
// folder holds the original label, never a live grant or a later source selection.
export function workspaceOrigin(station: Station): "existing_folder" | "from_scratch" {
  return station.folder ? "existing_folder" : "from_scratch";
}

export function reportProject(report: Report) {
  return report.projectId ?? report.linkedProjectId;
}

export function nextProjectId(projects: PreviewState["projects"]) {
  let next=projects.length+1;
  while(projects.some(p=>p.id==="W"+next))next++;
  return "W"+next;
}

export function nextStationId(stations: Station[]) {
  let next=stations.length+1;
  while(stations.some(s=>s.id==="WS"+next))next++;
  return "WS"+next;
}

// Copy editable defaults once. Later station edits cannot rewrite a project's context.
export function projectDraft(station: Station): ProjectProfile {
  const { template, objective, background, stage, interests, guide } = station;
  return { name: "", template, objective, background, stage, interests: interests?.slice(), guide };
}

// Keep saved conversations readable without replaying project material in regular chats.
export function withoutProject(state: PreviewState, id: string): PreviewState {
  if (!state.projects.some((p) => p.id === id)) return state;
  return {
    ...state,
    projects: state.projects.filter((p) => p.id !== id),
    chats: state.chats.map((chat) =>
      chat.projectId === id
        ? { ...chat, projectId: undefined, turns: chat.turns.map((turn) => ({ ...turn, privateTurn: true })) }
        : chat,
    ),
    reports: state.reports.map((report) =>
      reportProject(report) === id
        ? { ...report, projectId: undefined, linkedProjectId: undefined }
        : report,
    ),
  };
}

export function withoutChat(state: PreviewState, id: string): PreviewState {
  if (!state.chats.some((c) => c.id === id)) return state;
  return {
    ...state,
    chats: state.chats.filter((c) => c.id !== id),
  };
}

export function withoutStation(state: PreviewState, id: string): PreviewState {
  if (!state.stations.some((s) => s.id === id)) return state;
  const childIds = new Set(state.projects.filter((p) => p.stationId === id).map((p) => p.id));
  return {
    ...state,
    stations: state.stations.filter((s) => s.id !== id),
    projects: state.projects.filter((p) => p.stationId !== id),
    chats: state.chats.map((chat) =>
      chat.projectId && childIds.has(chat.projectId)
        ? { ...chat, projectId: undefined, turns: chat.turns.map((turn) => ({ ...turn, privateTurn: true })) }
        : chat,
    ),
    reports: state.reports.map((report) => {
      const pid = reportProject(report);
      return pid && childIds.has(pid)
        ? { ...report, projectId: undefined, linkedProjectId: undefined }
        : report;
    }),
  };
}

export function changeProject(state: PreviewState, change: ProjectChange): PreviewState {
  if ("stationId" in change && !state.stations.some((s) => s.id === change.stationId)) return state;
  if (change.kind === "createStation" || change.kind === "editStation") {
    const profile = normalizeProfile({ ...change.profile, opener: undefined });
    if (!profile || profile.excluded) return state;
    const stations =
      change.kind === "createStation"
        ? [{ ...profile, id: nextStationId(state.stations) }, ...state.stations]
        : state.stations.map((s) => (s.id === change.stationId ? { ...profile, id: s.id } : s));
    return { ...state, stations };
  }
  if (change.kind === "create" && !change.stationId) return state;
  const reportId = "reportId" in change ? change.reportId : undefined;
  if (reportId !== undefined) {
    const report = state.reports.find((r) => r.id === reportId);
    if (
      !report ||
      reportProject(report) ||
      report.syncFailed ||
      (report.backend && report.backend.status !== TaskStatus.COMPLETED)
    )
      return state;
  }
  let projects = state.projects;
  if ("projectId" in change && !projects.some((p) => p.id === change.projectId)) return state;
  if ("profile" in change) {
    const profile = normalizeProfile(change.profile);
    if (!profile) return state;
    projects =
      change.kind === "create"
        ? [{ id: nextProjectId(projects), stationId: change.stationId, ...profile }, ...projects]
        : projects.map((p) =>
            p.id === change.projectId ? { id: p.id, stationId: p.stationId, ...profile } : p,
          );
  }
  if (reportId === undefined) return { ...state, projects };
  const reports = state.reports.map((report) => {
    if (report.id !== reportId) return report;
    if (change.kind === "dismiss") return { ...report, dismissedProjectPrompt: true };
    const linkedProjectId = change.kind === "create" ? projects[0].id : change.projectId;
    return { ...report, linkedProjectId, dismissedProjectPrompt: false };
  });
  return { ...state, reports, projects };
}
