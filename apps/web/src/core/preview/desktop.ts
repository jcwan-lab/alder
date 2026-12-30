import type { Effort, Selection, Catalog } from "../ipc/chat.ts";
import { validSource } from "./workflowChat.ts";
import { validateResult } from "../ipc/taskTypes.ts";
import { TaskStatus } from "../enums/index.ts";
import { normalizeProfile } from "./projectTemplates.ts";
import { goals, type Report } from "./research.ts";
import { initialWorkspace, type PreviewState, type Copy, type Chat } from "./workspace.ts";

export type ModelPreference = { scope: string; provider: string; model: string; effort?: Effort };
export type DesktopData = Omit<PreviewState, "runs"> & {
  route: string;
  drafts: [string, string][];
  choices: ModelPreference[];
  save: boolean;
};
export function emptyDesktop(): DesktopData {
  return {
    stations: [],
    projects: [],
    chats: [],
    reports: [],
    route: "/workbench",
    drafts: [],
    choices: [],
    save: true,
  };
}

export function verifiedChoices(preferences: ModelPreference[], provider: string, catalog: Catalog) {
  const choices: Record<string, Selection> = {};
  for (const item of preferences) {
    if (item.provider !== provider) continue;
    const entry = catalog.models.find((m) => m.model === item.model);
    const supported = entry && (!item.effort || entry.efforts.includes(item.effort));
    choices[item.scope] = {
      model: item.model,
      effort: item.effort,
      fast: false,
      revision: supported ? catalog.revision : "",
    };
  }
  return choices;
}

const validId = (id: string) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const copy = (c: Copy) => Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === "string");
const unique = (items: { id: string }[]) =>
  Array.isArray(items) &&
  items.every((x) => validId(x.id)) &&
  new Set(items.map((x) => x.id)).size === items.length;
export function restoreDesktop(data: DesktopData): PreviewState {
  const { stations, projects, chats, reports } = data;
  if (
    ![stations, projects, chats, reports].every(unique) ||
    typeof data.save !== "boolean" ||
    typeof data.route !== "string" ||
    !stations.every((s) => /^WS\d+$/.test(s.id) && !s.folder && normalizeProfile(s)) ||
    !projects.every(
      (p) =>
        /^W\d+$/.test(p.id) &&
        !p.revision &&
        stations.some((s) => s.id === p.stationId) &&
        normalizeProfile(p),
    ) ||
    !chats.every(
      (c) =>
        copy(c.title) &&
        (!c.projectId || validId(c.projectId)) &&
        (c.workflow === undefined
          ? c.turns.length > 0
          : !!c.projectId && c.renamed === true && validSource(c.workflow)) &&
        c.turns.every(
          (t) =>
            t.retained === true && t.panel === undefined &&
            (t.workSource === undefined || (
              !!c.projectId && t.privateTurn === true && validSource(t.workSource)
            )) &&
            (t.localProgress === undefined || (t.localProgress === true && t.privateTurn === true)) &&
            (t.artifactEvent === undefined || ((!!c.projectId || t.privateTurn === true) && typeof t.artifactEvent === "object" && t.artifactEvent !== null &&
              "history" in t.artifactEvent && t.artifactEvent.history === true)) &&
            copy(t.user) &&
            copy(t.answer) &&
            (!t.runId || reports.some((r) => r.id === t.runId && r.chatId === c.id)),
        ),
    ) ||
    !reports.every(
      (r) =>
        !r.backend &&
        r.retained === true &&
        Object.hasOwn(goals, r.goal) &&
        copy(r.title) &&
        Array.isArray(r.posts) &&
        chats.some((c) => c.id === r.chatId && c.projectId === r.projectId) &&
        (r.facts
          ? r.facts.length &&
            r.facts.every(
              (f) =>
                copy(f.metric) &&
                copy(f.subject) &&
                copy(f.unit) &&
                copy(f.context) &&
                copy(f.source) &&
                Number.isFinite(f.value),
            )
          : r.posts.length &&
            r.posts.every((p) => copy(p.account) && copy(p.topic) && Number.isFinite(p.likes))),
    ) ||
    !data.drafts.every(([k, v]) => typeof k === "string" && typeof v === "string") ||
    !data.choices.every(
      (m) =>
        /^(draft:)?[a-zA-Z0-9_-]{0,64}$/.test(m.scope) &&
        m.scope !== "__proto__" &&
        typeof m.model === "string" &&
        typeof m.provider === "string",
    )
  )
    throw Error("invalid_desktop");
  for (const r of reports) {
    if (r.metrics || r.differences)
      validateResult(r, { metrics: r.metrics ?? [], differences: r.differences ?? [] });
  }
  return { ...initialWorkspace(), stations, projects, chats, reports };
}

export function keptReport(report: Report) {
  return report.retained && !report.syncFailed && (!report.backend || report.backend.status === TaskStatus.COMPLETED);
}

// Same 1-based positions as desktop.json. Skip ephemeral turns even after a reload.
export function retainedMessages(chat: Chat | undefined, reports: readonly Report[]) {
  const ids = new Set(reports.filter(keptReport).map(r => r.id));
  const turns = chat?.turns.filter(t => t.retained && (!t.runId || ids.has(t.runId))) ?? [];
  return new Map(turns.map((turn, i) => [turn, i + 1]));
}

// Use only the explicit retention decision taken on submit, never the current toggle.
// The task, permission and model session objects are never part of the archive.
export function archive(state: PreviewState) {
  const stations = state.stations.filter((s) => !s.folder && /^WS\d+$/.test(s.id));
  const projects = state.projects.filter(
    (p) => !p.revision && stations.some((s) => s.id === p.stationId),
  );
  const reports: Report[] = [];
  for (const r of state.reports) {
    if (!keptReport(r)) continue;
    const { backend: _, syncFailed: __, ...saved } = r;
    reports.push(saved);
  }
  const ids = new Set(reports.map((r) => r.id));
  const chats: Chat[] = [];
  for (const chat of state.chats) {
    const turns = chat.turns
      .filter((t) => t.retained && (!t.runId || ids.has(t.runId)))
      .map(({ thinking: _th, steps: _st, panel: _panel, manualTools: _manual, ...t }) =>
        t.artifactEvent ? { ...t, artifactEvent: { history: true as const } } :
        t.phase === "sending"
          ? {
              ...t,
              phase: "failed" as const,
              answer: ["Interrupted. Nothing was resent.", "回复中断，未自动重发。"] as Copy,
            }
          : t,
      );
    if (!turns.length && !chat.workflow) continue;
    const { cleared: _cleared, ...savedChat } = chat;
    chats.push({ ...savedChat, turns, title: chat.renamed ? chat.title : turns[0].user });
  }
  return { stations, projects, chats, reports };
}
