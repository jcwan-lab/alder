import type { Review } from "../ipc/desk.ts";
import type { Chat, Turn } from "./workspace.ts";

export type DraftSource = "typed" | "project" | "reference" | "restored";
export type InsertDraft = (text: string, source?: "project" | "reference") => void;

// A project starter or retry can use the folder, but isn't a new memory statement.
// Never carry a capability or a previous manual selection into another request.
export function draftPolicy(source: DraftSource, table: boolean, manual: boolean) {
  return {
    privateTurn: table || manual || source === "reference" || source === "restored",
    skipMemory: table || source !== "typed",
  };
}

export function retrySource(turn: Turn): "project" | "reference" {
  return turn.privateTurn || turn.citations?.length ? "reference" : "project";
}

// Only complete turns with a verified destination may return after a restart.
// Derived answers, pasted tables, copies and temporary turns are never restored to the model.
export function previous(
  chat: Chat | undefined,
  endpoint: string,
  model: string,
  save: boolean,
  epoch?: number,
) {
  const recent: NonNullable<Review["recent"]> = [];
  let chars = 0;
  for (const t of [...(chat?.turns ?? [])].reverse()) {
    if (t.artifactEvent || t.localProgress || t.runId || t.phase === "failed" || t.phase === "sending") continue;
    if (chat?.projectId && (epoch === undefined || epoch !== t.timing?.epoch)) break;
    if (
      t.timing?.endpoint !== endpoint ||
      t.timing?.model !== model ||
      !t.timing.reusable ||
      t.privateTurn ||
      t.workSource ||
      Boolean(t.messageId || t.retained) !== save
    )
      break;
    const question = t.user[0],
      answer = t.answer[0];
    chars += question.length + answer.length;
    if (chars > 30000 || recent.length >= 6) break;
    recent.unshift({ question, answer });
  }
  return recent;
}
