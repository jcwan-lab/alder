import { invoke } from "@tauri-apps/api/core";
import { current, key } from "./tasks";
import type { Snapshot } from "./taskTypes";
import { batch, type Choice, type FileSnapshot } from "./filingTypes";

export type Grant = { root_id: string; label: string };
export const authorize = () => invoke<Grant | null>("authorize_root");
const ref = (s: FileSnapshot) => ({ run_id: s.run_id, conversation_id: s.conversation_id });
const control = (s: FileSnapshot) => ({ ...ref(s), version: s.version });
export const read = (s: FileSnapshot) => invoke<FileSnapshot>("get_file_run", { payload: ref(s) });
export const follow = (s: FileSnapshot) =>
  invoke<FileSnapshot>("subscribe_file_run", { payload: { ...ref(s), after_seq: s.version } });
export const choose = (
  s: FileSnapshot,
  choice: Choice,
  appliedPref?: { preference_id: string; preference_version: number },
) =>
  s.stage === "question"
    ? invoke<FileSnapshot>("resolve_decision", {
        payload: {
          ...control(s),
          choice,
          decision_id: s.decision_id,
          decision_version: s.decision_version,
          ...(appliedPref ?? {}),
        },
      })
    : invoke<FileSnapshot>("revise_plan", {
        payload: { ...control(s), choice, plan_id: s.plan?.plan_id, plan_version: s.plan?.plan_version },
      });
export const approve = (s: FileSnapshot, selection: Record<string, string>, reject = false) =>
  invoke<FileSnapshot>("approve_plan", { payload: { ...control(s), approval: batch(s, selection, reject) } });
export const revoke = (s: FileSnapshot) => invoke<FileSnapshot>("revoke_root", { payload: control(s) });
export const undo = (s: FileSnapshot) => invoke<FileSnapshot>("rollback_run", { payload: control(s) });
export async function start(conversation_id: string, root_id: string | null) {
  const payload = { request_id: key(), message_id: key(), conversation_id, root_id };
  try {
    return await invoke<FileSnapshot>("start_file_run", { payload });
  } catch (error) {
    const found = await invoke<FileSnapshot>("get_file_run", {
      payload: { run_id: payload.request_id, conversation_id },
    });
    if (found.message_id !== payload.message_id) throw error;
    return found;
  }
}
type Message = {
  seq: number;
  message_id: string;
  conversation_id: string;
  text: string | null;
  answer: string | null;
  timing?: import("./chat").ReplyTiming | null;
  receipt?: import("./chat").Receipt | null;
  run_id: string | null;
  file_task: boolean;
};
type Entry = Message & { file?: FileSnapshot; study?: Snapshot };
type Page = { messages: Message[]; next_after: number | null };
type Index = {
  older_pending: number;
  conversations: { conversation_id: string; last_seq: number; pending: number; title?: string | null }[];
  next_before: number | null;
};
export async function renameConversation(conversation_id: string, title: string, onlyIfUntitled = false) {
  const result = await invoke<{ conversation_id: string; title: string }>("rename_conversation", {
    payload: { conversation_id, title, only_if_untitled: onlyIfUntitled },
  });
  if (result.conversation_id !== conversation_id || result.title !== title) throw new Error("invalid_title");
}

export async function deleteConversation(conversation_id: string) {
  const result = await invoke<{ conversation_id: string }>("delete_conversation", {
    payload: { conversation_id },
  });
  if (result.conversation_id !== conversation_id) throw new Error("invalid_conversation");
}

export async function history(before: number) {
  const index = await invoke<Index>("list_conversations", { payload: { before, limit: 20 } });
  const entries: Entry[] = [];
  for (const { conversation_id, last_seq } of index.conversations) {
    let after = 0;
    while (after < last_seq) {
      const page = await invoke<Page>("get_conversation", { payload: { conversation_id, after } });
      for (const message of page.messages) {
        if (message.seq !== after + 1 || message.conversation_id !== conversation_id)
          throw new Error("invalid_history");
        after = message.seq;
        if (message.run_id) {
          const payload = { conversation_id, run_id: message.run_id };
          if (message.file_task) {
            const file = await invoke<FileSnapshot>("get_file_run", { payload });
            if (file.message_id !== message.message_id) throw new Error("invalid_file");
            entries.push({ ...message, file });
          } else {
            const study = await current(payload);
            if (!study.keep || study.message_id !== message.message_id) throw new Error("invalid_study");
            entries.push({ ...message, study });
          }
        } else entries.push(message);
      }
      if (page.next_after === null) break;
      if (!page.messages.length || page.next_after !== after) throw new Error("invalid_cursor");
    }
  }
  return {
    entries,
    conversations: index.conversations,
    next_before: index.next_before,
    older_pending: index.older_pending,
  };
}
