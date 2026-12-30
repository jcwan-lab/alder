import type { Chat } from "./workspace.ts";
import type { Project, Report, Station } from "./research.ts";

type StationGroup = { id: string; name?: string; ordinal?: number; projects: Project[] };

// Follow workspace order and preserve the original project order within each group.
export function stationGroups(stations: readonly Station[], projects: readonly Project[]) {
  const groups = new Map<string, StationGroup>();
  for (const { id, name } of stations) groups.set(id, { id, name, projects: [] });
  for (const project of projects) {
    const group = groups.get(project.stationId);
    if (group) group.projects.push(project);
    else groups.set(project.stationId, { id: project.stationId, projects: [project] });
  }
  const visible = [...groups.values()].filter((group) => group.projects.length > 0);
  const previous = new Map<string | undefined, StationGroup>();
  for (const group of visible) {
    const last = previous.get(group.name);
    if (last) {
      last.ordinal ??= 1;
      group.ordinal = last.ordinal + 1;
    }
    previous.set(group.name, group);
  }
  return visible;
}

// Keep activity order within each project.
export function chatLists(projects: readonly Project[], chats: readonly Chat[]) {
  const byProject = new Map(projects.map((project) => [project.id, [] as Chat[]]));
  const independent: Chat[] = [];
  for (const chat of chats) {
    if (!chat.projectId) independent.push(chat);
    else byProject.get(chat.projectId)?.push(chat);
  }
  return { byProject, independent };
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
