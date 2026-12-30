// Only explicit commands and button actions may bypass the selected model.
export function localCommand(text: string): "progress" | undefined {
  switch (text.trim()) {
    case "/progress":
    case "/进展":
      return "progress";
  }
}
export type ProjectPanel = {
  task?: import("../ipc/coordinator.ts").TaskProposal | null;
  stop: "answer" | "local" | "ask_user";
  calls: { name: string; status: string; shared: boolean; partial: boolean }[];
  usage: { requests: number; calls: number; reserved_tokens: number };
  folder_needed: boolean;
  progress?: {
    archived: string[];
    receipts: { run: string; status: string; version: number; started?: number | null }[];
  } | null;
  profile?: { values: Record<string, string>; revision: number } | null;
};
