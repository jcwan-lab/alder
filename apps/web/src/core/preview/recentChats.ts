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

// Preserve empty tasks at the end, and order active tasks by their newest conversation.
export function recentTasks(stationId: string, projects: readonly Project[], chats: readonly Chat[]) {
  const tasks = new Map(
    projects
      .filter((project) => project.stationId === stationId)
      .map((project) => [project.id, { project, count: 0, rank: chats.length }]),
  );
  chats.forEach((chat, rank) => {
    const task = chat.projectId && tasks.get(chat.projectId);
    if (!task) return;
    if (!task.count) task.rank = rank;
    task.count++;
  });
  return [...tasks.values()].sort((a, b) => a.rank - b.rank);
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
