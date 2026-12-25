import type { MemoryBinding } from "./projects";
import { invoke } from "@tauri-apps/api/core";

export type LocalModel = { model: string; endpoint: string };
export type ModelProfile = LocalModel & { provider: string };
export type SavedProfile = ModelProfile & { has_key: boolean; effort?: Effort };
export type ConnectRequest = ModelProfile & {
  cloud_consent?: boolean;
  remember: boolean;
  use_saved: boolean;
  api_key?: string;
};
export const listProfiles = () => invoke<SavedProfile[]>("list_model_profiles");
export const readProfile = () => invoke<SavedProfile | null>("get_model_profile");
export const importProfile = () => invoke<SavedProfile | null>("import_model_profile");
export const saveDefaultEffort = (destination: ModelProfile, effort?: Effort) =>
  invoke<void>("set_model_effort", { payload: { destination, effort: effort ?? null } });
export const forgetProfile = (provider: string) => invoke<void>("forget_model_profile", { provider });

export type ChatOptions = { review?: import("./desk").Review } & (
  | { one_shot: true; workspace_review?: true; request_id?: never }
  | { one_shot?: false; selection?: Selection; request_id?: string; memory?: MemoryBinding }
);
export type ChatRequest = ChatOptions & {
  session: string;
  conversation_id: string;
  turn: number;
  text: string;
};
export type ReplyTiming = {
  auto_sources?: { path: string; first: number; last: number }[];
  auto_partial?: boolean | null;
  epoch?: number;
  input_estimate?: number;
  output_estimate?: number;
  truncated?: boolean;
  omitted?: number;
  endpoint?: string;
  model?: string;
  reusable?: boolean;
  completed_at_ms: number;
  elapsed_ms: number;
};
type Answer = Pick<ChatRequest, "conversation_id" | "turn" | "text"> & {
  receipt?: Receipt;
  timing?: ReplyTiming;
};

export const connectModel = (payload: ConnectRequest) =>
  invoke<{ session: string }>("test_connection", { payload });
export const disconnectModel = (session: string) =>
  invoke<{ disconnected: true }>("disconnect_model", { payload: { session } });
export const sendMessage = (payload: ChatRequest) => invoke<Answer>("send_message", { payload });

export type Effort = "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "off" | "on";
export type ModelEntry = { model: string; efforts: Effort[]; fast: boolean };
export type Catalog = { session: string; revision: string; models: ModelEntry[]; ttl: number };
export type Selection = {
  revision: string;
  model: string;
  effort?: Effort;
  fast: boolean;
  confirmed_model?: string;
};
export type Receipt = {
  model: string;
  reported_model?: string | null;
  effort?: Effort | null;
  fast: boolean;
  actual?: string | null;
  history_turns: number;
};
export const listModels = (session: string) => invoke<Catalog>("list_models", { payload: { session } });
