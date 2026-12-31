import type { Limit } from "../tokenLimit";
import { invoke } from "@tauri-apps/api/core";
import type { Binding } from "./desk";
import type { Selection, Receipt } from "./chat";

export type WorkItem = {
  goal: string;
  acceptance: string;
  constraints?: string | null;
  question?: string | null;
  depends_on: number[];
};
export type WorkPlan = { items: WorkItem[] };
export type Target = { session: string; selection: Selection; chat_revision?: number; max_tokens: Limit };
type Reference = { work_session_id: string; run_id: string };
export type WorkPhase =
  | "queued"
  | "blocked"
  | "waiting"
  | "running"
  | "paused"
  | "failed"
  | "completed"
  | "cancelled";
export type SourceLocator = { chat: string; event: string; created: number };
export type DiscussionPoint = {
  kind: "goal" | "fact" | "constraint" | "option" | "hypothesis" | "decision" | "question" | "conflict" | "withdrawn";
  text: string;
  source: SourceLocator;
  from_self: boolean;
  available: boolean;
};
export type WorkSummary = Reference & {
  created_at_ms?: number | null;
  source?: SourceLocator | null;
  brief?: string | null;
  revision: number;
  version: number;
  goal: string;
  phase: WorkPhase;
  origin: "human" | "synthetic" | "feishu";
  question?: string | null;
  dependencies: string[];
  model: string;
  endpoint: string;
};
export type WorkDetail = WorkSummary & {
  instruction?: string | null;
  constraints?: string | null;
  acceptance: string;
  decision?: string | null;
  previous_run_id?: string | null;
  inputs: (Reference & { revision: number })[];
  source_event?: string | null;
  provider: string;
  max_tokens: Limit;
  project: Binding;
  delivery?: {
    draft?: string | null;
    evidence: { source: string; index?: number | null; quote: string }[];
  } | null;
  receipt?: Receipt | null;
};
export type WorkPin = Reference & { revision: number };
export type WorkReference = { pin: WorkPin; token: string };
export type WorkPreview = {
  reference: WorkReference;
  material: {
    discussion?: string | null;
    revision: number;
    origin: "human" | "synthetic" | "feishu";
    goal: string;
    constraints?: string | null;
    decision?: string | null;
    draft: string;
    citations: string[];
  };
  endpoint: string;
  model: string;
  max_tokens: Limit;
};
export function pinOf({ work_session_id, run_id, revision }: WorkPin): WorkPin {
  return { work_session_id, run_id, revision };
}
export type DraftUpdate = {
  state: "queued" | "updating" | "stale" | "synced";
  events: string[];
  updated_at_ms?: number | null;
};
export type WorkPage = {
  draft_update?: DraftUpdate | null;
  discussion?: DiscussionPoint[];
  handoff?: {pin: WorkPin; version: number; text: string} | null;
  head?: WorkPin | null;
  preview?: WorkPreview | null;
  project: Binding;
  sessions: WorkSummary[];
  detail?: WorkDetail | null;
  next_before?: number | null;
  active: number;
  waiting: number;
};
export type WorkQuery = { project: Binding } & (
  | { op: "copy_context"; pin: WorkPin; version: number; language: "en" | "zh-CN" }
  | { op: "list"; before?: number; exclude_synthetic: true }
  | {
      op: "prepare";
      pin: WorkPin;
      epoch: number;
      conversation_id: string;
      target: Target;
    }
  | ({ op: "inspect" } & Reference)
  | {
      op: "submit";
      plan: WorkPlan;
      instruction: string;
      request_id: string;
      target: Target;
      confirmed: true;
      from_proposal: boolean;
    }
  | ({ op: "cancel"; version: number } & Reference)
  | ({ op: "continue"; version: number; request_id: string; decision: string; target: Target } & Reference)
);
export async function work(payload: WorkQuery) {
  const page = await invoke<WorkPage>("work_sessions", { payload });
  if (
    page.project.project_id !== payload.project.project_id ||
    page.project.station_id !== payload.project.station_id ||
    page.project.revision !== payload.project.revision ||
    !Array.isArray(page.sessions) ||
    page.sessions.length > 12 ||
    (payload.op === "copy_context"
      ? (!page.handoff || page.sessions.length > 0 || !!page.detail ||
        page.handoff.pin.work_session_id !== payload.pin.work_session_id ||
        page.handoff.pin.run_id !== payload.pin.run_id ||
        page.handoff.pin.revision !== payload.pin.revision ||
        page.handoff.version !== payload.version ||
        !page.handoff.text.trim() || Array.from(page.handoff.text).length > 2400)
      : !!page.handoff) ||
    (payload.op === "prepare" &&
      (!page.preview ||
        page.preview.model !== payload.target.selection.model ||
        page.preview.max_tokens !== payload.target.max_tokens ||
        page.preview.reference.pin.work_session_id !== payload.pin.work_session_id ||
        page.preview.reference.pin.run_id !== payload.pin.run_id ||
        page.preview.material.revision !== payload.pin.revision ||
        page.preview.reference.pin.revision !== payload.pin.revision)) ||
    (payload.op === "inspect" &&
      (page.detail?.run_id !== payload.run_id || page.detail.work_session_id !== payload.work_session_id))
  )
    throw Error("invalid_reply");
  if (payload.op !== "inspect" && payload.op !== "list" && payload.op !== "prepare" && payload.op !== "copy_context")
    notifyWork(payload.project.project_id);
  return page;
}

export function notifyWork(id: string) {
  window.dispatchEvent(new CustomEvent("alder-work", { detail: id }));
}
