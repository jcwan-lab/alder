import { invoke } from "@tauri-apps/api/core";
import type { Binding } from "./desk";

export const pollIntervals = [5, 10, 20, 30, 60] as const;
export type PollSeconds = (typeof pollIntervals)[number];

export async function feishuPolling(payload: { op: "read" } | { op: "set"; seconds: PollSeconds }) {
  const reply = await invoke<unknown>("feishu_polling", { payload });
  const seconds = pollIntervals.find(value => value === reply);
  if (!seconds || (payload.op === "set" && seconds !== payload.seconds)) {
    throw new Error("Invalid polling interval");
  }
  return seconds;
}

export type PersonalRequest =
  | { op: "status" | "setup" | "login" | "logout" | "cancel" | "groups" }
  | { op: "search"; name: string }
  | { op: "start"; generation: number; index: number }
  | { op: "check"; generation: number };

export type PersonalState =
  | { phase: "unavailable" | "setup" | "login" | "cancelled" }
  | { phase: "account"; name: string; permitted: boolean }
  | { phase: "choices"; generation: number; people: { localized_name: string; department: string }[] }
  | { phase: "testing"; generation: number; start: number;
      receipt: { received_at: number | null; truncated: boolean } | null };

export function personalFeishu(payload: PersonalRequest) {
  return invoke<PersonalState>("personal_feishu", { payload });
}

export const defaultGroupTrigger = "mention_or_name";
export type GroupTrigger = "mention" | typeof defaultGroupTrigger | "smart";

export const windowLengths = [5, 10, 15, 30, 60, 120] as const;
export const followLimits = [30, 60, 120, 240, 480] as const;
export type FeishuWindows = {
  context_minutes: typeof windowLengths[number];
  follow_minutes: typeof windowLengths[number];
  max_minutes: typeof followLimits[number];
};

export function windowOptions(field: keyof FeishuWindows, settings: FeishuWindows) {
  if (field === "max_minutes") return followLimits.filter(n => n >= settings.follow_minutes);
  if (field === "follow_minutes") return windowLengths.filter(n => n <= settings.max_minutes);
  return windowLengths;
}

export function followExample({follow_minutes, max_minutes}: FeishuWindows) {
  const time = (minutes: number) =>
    String(10 + Math.floor(minutes / 60)) + ":" + String(minutes % 60).padStart(2, "0");
  const reply = Math.floor(follow_minutes * 2 / 3);
  return {
    initial: time(follow_minutes), reply: time(reply),
    renewed: time(Math.min(reply + follow_minutes, max_minutes)), end: time(max_minutes),
  };
}

export type SourceAction =
  | { op: "windows"; version: string; windows: FeishuWindows }
  | { op: "restore"; projects: Binding[]; revision: number; model: string; endpoint: string }
  | { op: "original"; chat: string; event: string; created: number }
  | { op: "list" | "progress" | "stop" | "messages" }
  | { op: "drive"; version: string; index: number; enabled: boolean }
  | { op: "create_workflow"; version: string; index: number; event: string; project_id: string }
  | { op: "follow_self"; version: string }
  | { op: "search"; name: string; group: boolean }
  | { op: "add"; version: string; index: number; project_ids: string[]; trigger?: GroupTrigger }
  | { op: "bind"; version: string; index: number; project_ids: string[] }
  | { op: "trigger"; version: string; index: number; trigger: GroupTrigger }
  | { op: "follow_thread"; version: string; index: number; enabled: boolean }
  | { op: "remove"; version: string; index: number }
  | { op: "start"; version: string; projects: Binding[]; revision: number; model: string;
      endpoint: string; me: string; timezone: string; include_self: boolean };
export type ValidationIssue =
  | "json" | "duplicate" | "object" | "kind_missing" | "kind" | "owner_missing" | "owner"
  | "evidence_missing" | "evidence" | "quote" | "time" | "time_quote"
  | "task" | "topic" | "background" | "notes" | "project" | "explanation" | "extra";
export type ChatMessage = {
  seq: number; route: number; event: string; created: number;
  from_self: boolean; sender_name: string | null; text: string; mention: string | null;
  explanation: string | null; evidence: string | null; owner: "me" | "other" | "unknown";
  category: "chatter" | "notice" | "other" | "schedule" | "work" | "supplement" | "change" | "cancel" | "unclear" | "blocked" | null;
  task: "investigation" | "research" | "planning" | "writing" | "review" | "general";
  project: string | null; session: string | null; manual: boolean;
  validation?: ValidationIssue | null;
  reason: "queued" | "analyzing" | "local_filter" | "thread_only" | "filtered" | "blocked" | "failed" | "invalid" |
    "exhausted" | "review" | "time" | "unclear_project" | "not_personal" | "schedule" | "linked" |
    "disabled" | "automatic" | "manual" | "background" | "unchanged" | "cancelled" | "stale" | "updated";
};
export type Source = { key?: string; drive: boolean; label: string; group: boolean; project_ids: string[]; trigger: GroupTrigger; follow_thread: boolean };
export type SourceState = {
  windows: FeishuWindows;
  original?: { text: string; created: number; from_self: boolean; sender_name: string | null };
  self_index: number | null; projects: string[]; messages?: ChatMessage[];
  version: string; groups: boolean; sources: Source[]; found: Source[];
  running: boolean; include_self: boolean; interrupted: boolean; accepted: number; gaps: number; checked: number | null;
  analysis: null | {
    busy: boolean; quiet: number;
    findings: { event: string; session: string | null; project: string | null; category: string; result: string; created: number }[];
  };
};
export function personalSources(payload: SourceAction) {
  return invoke<SourceState>("personal_sources", { payload });
}
