import type { ModeState } from "../ipc/coordinator";
import type { Project } from "./research";

export const maxBackgroundProjects = 12;

// Draft only. Never substitute these IDs for the live grant sent to the receiver.
export function backgroundProjects(
  mode: Pick<ModeState, "projects" | "selected_project_ids">,
  projects: Pick<Project, "id" | "revision">[],
) {
  const available = projects.filter(p => p.revision).map(p => p.id);
  const limited = mode.projects.length ? mode.projects.map(p => p.project_id) : mode.selected_project_ids;
  if (limited) return limited.filter(id => available.includes(id));
  // Don't silently pick an arbitrary subset when the entire list won't fit.
  return available.length <= maxBackgroundProjects ? available : [];
}
