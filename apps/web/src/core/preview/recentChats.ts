import type { Chat } from "./workspace.ts";
import type { Project, Report } from "./research.ts";

// Both views use appendTurn's latest-activity order. A project can be empty,
// and its older chats must stay reachable beyond the recent list's cutoff.
export function chatLists(projects: readonly Project[], chats: readonly Chat[]) {
  const byProject = new Map(projects.map((project) => [project.id, [] as Chat[]]));
  for (const chat of chats) {
    if (chat.projectId) byProject.get(chat.projectId)?.push(chat);
  }
  return { byProject, recent: chats.slice(0, 5) };
}

export const titleLimit = 80;

export function chatTitle(input: string): string | undefined {
  const title = input.trim();
  if (!title || Array.from(title).length > titleLimit || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(title)) return;
  return title;
}

// A user-supplied title stays verbatim in both languages. Never edit a source turn.
export function withTitle(chat: Chat, title: string): Chat {
  return { ...chat, renamed: true, title: [title, title] };
}

export function hasSavedMessages(chat: Chat, reports: readonly Report[]): boolean {
  if (chat.projectId) return false;
  return (
    chat.turns.some((turn) => !!turn.messageId) ||
    reports.some((report) => report.chatId === chat.id && report.backend?.keep)
  );
}
