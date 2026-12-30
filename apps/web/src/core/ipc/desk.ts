import { invoke } from "@tauri-apps/api/core";
import type { Project } from "../preview/research";
import { key } from "./tasks";

export type Binding = { project_id: string; station_id: string; revision: number };
export type Note = "objective" | "guide" | "background" | "station_guide" | "stage" | "summary";
export type Plan = {
  tool: "list" | "find" | "search" | "read";
  query?: string;
  index?: number;
  line?: number;
};
export type Citation = {
  index: number;
  path: string;
  version: string;
  first: number;
  last: number;
  excerpt: string;
  token?: string;
};
export type DeskResult = {
  request: string;
  epoch: number;
  enabled: boolean;
  readable: boolean;
  grant?: string;
  items: Citation[];
  partial: boolean;
  skipped: number;
};
export type Review = {
  work?: import("./work").WorkReference;
  task_conversation?: string;
  project_tools?: "en" | "zh";
  auto_grant?: string;
  private_turn?: boolean;
  model: string;
  endpoint: string;
  project?: Binding;
  epoch?: number;
  notes?: Partial<Record<Note, string>>;
  sources?: string[];
  recent?: { question: string; answer: string }[];
};
export type DeskAction =
  | { op: "agent"; project: Binding; grant: string; session: string; prompt: string; model: string }
  | {
      op: "apply";
      project: Binding;
      grant: string;
      epoch: number;
      target: "project" | "station";
      sources: string[];
      value: string;
    }
  | { op: "restore_search" | "allow_search"; station_id: string; session: string }
  | { op: "stop_search" | "search_status" | "allow_local"; station_id: string }
  | { op: "browse"; project: Binding }
  | { op: "enable_auto"; station_id: string; session: string }
  | { op: "disable_auto"; station_id: string; session: string; grant: string }
  | { op: "status" }
  | { op: "open"; project: Binding }
  | { op: "lookup"; project: Binding; grant: string; plan: Plan }
  | { op: "revoke"; project: Binding; grant: string }
  | { op: "forget"; project: Binding; field: Note; epoch: number }
  | { op: "cancel"; session: string; conversation: string };
export function binding(p?: Project): Binding | undefined {
  return p?.revision ? { station_id: p.stationId, project_id: p.id, revision: p.revision } : undefined;
}
export async function deskAction(action: DeskAction) {
  const request = key();
  const response = await invoke<DeskResult>("desk_action", { payload: { ...action, request } });
  if (response.request !== request) throw Error("unmatched_action");
  return response;
}
