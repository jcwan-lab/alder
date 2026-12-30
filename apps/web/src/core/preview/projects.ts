import { TaskStatus } from "../enums/index.ts";
import { normalizeProfile, type ProjectProfile } from "./projectTemplates.ts";
import type { Project, Station, Report } from "./research.ts";
import type { Chat, PreviewState } from "./workspace.ts";

type Profile = ProjectProfile;
export type ProjectChange =
  | { kind: "standalone"; profile: Profile; reportId?: string }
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

export function nextProjectId(projects: PreviewState["projects"], chats: Chat[] = []) {
  let next=projects.length+1;
  while(projects.some(p=>p.id==="W"+next) || chats.some(c=>c.id==="main-W"+next))next++;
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

export function validateMainBindings(projects: readonly Project[], chats: readonly Chat[]) {
  const ids = new Set<string>();
  const known = new Map(chats.map(chat => [chat.id, chat]));
  for (const { id, mainConversationId: main } of projects) {
    if (!main) continue;
    if (ids.has(main) || (known.has(main) && (known.get(main)?.projectId !== id || known.get(main)?.workflow)))
      throw Error("main_conversation_conflict");
    ids.add(main);
  }
}

// SQLite still reserves the legacy ID. Only actual conversations belong in the chat list.
export function restoreProjectChats(state: PreviewState): PreviewState {
  validateMainBindings(state.projects, state.chats);
  const legacy = new Set(state.projects.map(p => p.mainConversationId));
  let changed = false;
  const chats = state.chats.flatMap(chat => {
    if (!legacy.has(chat.id)) return [chat];
    if (!chat.turns.length) {
      changed = true;
      return [];
    }
    if (!/ · (Assistant|Main conversation)$/.test(chat.title[0]) ||
        !/ · (助理|主会话)$/.test(chat.title[1])) return [chat];
    changed = true;
    return [{ ...chat, title: chat.turns[0].user }];
  });
  return changed ? { ...state, chats } : state;
}

export function projectQueryTarget(state: Pick<PreviewState, "projects" | "chats">, projectId: string,
  chatId: string | undefined, freshId: string) {
  if (!state.projects.some(p => p.id === projectId && p.revision)) return;
  if (!chatId) return freshId;
  return state.chats.find(c => c.id === chatId && c.projectId === projectId)?.id;
}

// Keep saved conversations readable without replaying project material in regular chats.
export function withoutProject(state: PreviewState, id: string): PreviewState {
  if (!state.projects.some((p) => p.id === id)) return state;
  return {
    ...state,
    projects: state.projects.filter((p) => p.id !== id),
    chats: state.chats.filter(c => c.projectId !== id || c.turns.length > 0).map((chat) =>
      chat.projectId === id
        ? { ...chat, projectId: undefined, workflow: undefined, turns: chat.turns.map(({workSource: _source, ...turn}) => ({ ...turn, privateTurn: true })) }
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
  const removed = state.chats.find(c => c.id === id);
  if (!removed) return state;
  return restoreProjectChats({
    ...state,
    chats: state.chats.filter(c => c.id !== id),
    reports: state.reports.filter(r => r.chatId !== id),
    runs: state.runs.filter(r => r.chatId !== id),
  });
}

export function withoutStation(state: PreviewState, id: string): PreviewState {
  if (!state.stations.some((s) => s.id === id)) return state;
  const childIds = new Set(state.projects.filter((p) => p.stationId === id).map((p) => p.id));
  return {
    ...state,
    stations: state.stations.filter((s) => s.id !== id),
    projects: state.projects.filter((p) => p.stationId !== id),
    chats: state.chats.filter(c => !c.workflow || !c.projectId || !childIds.has(c.projectId) || c.turns.length).map((chat) =>
      chat.projectId && childIds.has(chat.projectId)
        ? { ...chat, projectId: undefined, workflow: undefined, turns: chat.turns.map(({workSource: _source, ...turn}) => ({ ...turn, privateTurn: true })) }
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
  if (change.kind === "standalone") {
    const profile = normalizeProfile(change.profile);
    if (!profile) return state;
    const id = nextProjectId(state.projects, state.chats);
    const project = { ...profile, id, stationId: id, mainConversationId: "main-" + id };
    const next = restoreProjectChats({ ...state, projects: [project, ...state.projects] });
    return reportId ? changeProject(next, { kind: "link", projectId: id, reportId }) : next;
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
            p.id === change.projectId ? { id: p.id, stationId: p.stationId, mainConversationId: p.mainConversationId, ...profile } : p,
          );
  }
  if (reportId === undefined) return change.kind === "edit"
    ? restoreProjectChats({ ...state, projects }) : { ...state, projects };
  const reports = state.reports.map((report) => {
    if (report.id !== reportId) return report;
    if (change.kind === "dismiss") return { ...report, dismissedProjectPrompt: true };
    const linkedProjectId = change.kind === "create" ? projects[0].id : change.projectId;
    return { ...report, linkedProjectId, dismissedProjectPrompt: false };
  });
  return { ...state, reports, projects };
}
