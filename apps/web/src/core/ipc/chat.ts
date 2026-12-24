import { invoke } from "@tauri-apps/api/core";

export type LocalModel = { model: string; endpoint: string };
export type ModelProfile = LocalModel & { provider: string };
export type SavedProfile = ModelProfile & { has_key: boolean };
export type ConnectRequest = ModelProfile & {
  remember: boolean;
  use_saved: boolean;
  api_key?: string;
};
export const readProfile = () => invoke<SavedProfile | null>("get_model_profile");
export const forgetProfile = () => invoke<void>("forget_model_profile");

export type ChatOptions = { one_shot: true; workspace_review?: true; request_id?: never } | { one_shot?: false; request_id?: string };
export type ChatRequest = ChatOptions & {
  session: string;
  conversation_id: string;
  turn: number;
  text: string;
};
type Answer = Pick<ChatRequest, "conversation_id" | "turn" | "text">;

export const connectModel = (payload: ConnectRequest) =>
  invoke<{ session: string }>("test_connection", { payload });
export const disconnectModel = () => invoke<{ disconnected: true }>("disconnect_model");
export const sendMessage = (payload: ChatRequest) => invoke<Answer>("send_message", { payload });
