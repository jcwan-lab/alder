import type { Limit } from "../tokenLimit";
import { invoke } from "@tauri-apps/api/core";
import type { Effort, ModelProfile, Receipt } from "./chat";
import type { Binding } from "./desk";

type Target = {
  session: string;
  catalog: string;
  model: string;
  effort?: Effort;
  max_tokens: Limit;
  revision: number;
};
type Budget = { calls: Limit; tokens: Limit };
export function hasDailyBudget({ budget, used_calls, used_tokens }: ModeState) {
  return (budget.calls === "unlimited" || used_calls < budget.calls) &&
    (budget.tokens === "unlimited" || used_tokens < budget.tokens);
}
export type Mode = ModelProfile & { effort?: Effort | null; max_tokens: Limit };
export type TaskProposal = {
  proposal_id: string;
  project: Binding;
  version?: number | null;
  intent: {
    action: "cancel" | "plan" | "continue";
    plan?: import("./work").WorkPlan | null;
    target?: string | null;
    run_id?: string | null;
  };
};
export type CoordinatorQuery =
  | { op: "read" }
  | ({ op: "conversation" } & Target)
  | ({ op: "background"; projects: Binding[]; budget: Budget; profile?: string; restore?: boolean } & Target)
  | { op: "disable"; revision: number }
  | {
      op: "classify";
      revision: number;
      source: "synthetic";
      preview?: boolean;
      event_id: string;
      text: string;
    }
  | { op: "confirm"; proposal: TaskProposal };

export type ModeState = {
  resume?: { profile: string; projects: Binding[] } | null;
  chat_revision: number;
  background_revision: number;
  conversation?: Mode | null;
  background?: Mode | null;
  budget: Budget;
  used_calls: number;
  used_tokens: number;
  projects: Binding[];
  selected_project_ids?: string[] | null;
  status: "off" | "ready" | "refresh" | "reconnect" | "unauthorized" | "exhausted" | "failed";
  outcome?: {
    event_id: string;
    kind: "chatter" | "unclear" | "work" | "duplicate" | "invalid" | "failed";
    project_id?: string | null;
    receipt?: Receipt | null;
  } | null;
  task?: { proposal_id: string; run_id: string; status: string; version: number } | null;
};
export async function coordinate(payload: CoordinatorQuery): Promise<ModeState> {
  const state = await invoke<ModeState>("coordinate", { payload });
  const selected = state?.selected_project_ids;
  if (
    !Number.isSafeInteger(state?.chat_revision) ||
    !Number.isSafeInteger(state.background_revision) ||
    !Array.isArray(state.projects) ||
    state.projects.length > 12 ||
    (selected != null && (!Array.isArray(selected) || !selected.length || selected.length > 12 ||
      new Set(selected).size !== selected.length || selected.some(id => typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id)))) ||
    (state.outcome && (payload.op !== "classify" || state.outcome.event_id !== payload.event_id)) ||
    (state.task && (payload.op !== "confirm" || state.task.proposal_id !== payload.proposal.proposal_id))
  )
    throw Error("invalid_reply");
  return state;
}
