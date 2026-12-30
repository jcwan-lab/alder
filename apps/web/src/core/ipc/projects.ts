import { invoke } from "@tauri-apps/api/core";
import { normalizeProfile, type ProjectProfile } from "../preview/projectTemplates";
import type { Project, Station } from "../preview/research";
import { station, type WorkspaceRecord } from "./workspaces";
import { key } from "./tasks";

type Binding = { project_id: string; station_id: string; revision: number };
type Record = Binding & { main_conversation_id: string; folder_label?: string | null; profile: ProjectProfile };
type Page = { projects: Record[]; next_after: number | null };
const validId = /^[a-f0-9]{32}$/;

function project(record: Record): Project {
  const profile = normalizeProfile(record.profile);
  if (!profile || !validId.test(record.main_conversation_id) || !validId.test(record.project_id) || !validId.test(record.station_id) ||
      !Number.isSafeInteger(record.revision) || record.revision < 1)
    throw new Error("invalid_project");
  return { ...profile, id: record.project_id, mainConversationId: record.main_conversation_id, folder: record.folder_label ?? undefined, stationId: record.station_id, revision: record.revision };
}

export async function listProjects(): Promise<Project[]> {
  const items: Project[] = [];
  let after = 0;
  for (;;) {
    const page: Page = await invoke("list_projects", { payload: { after } });
    items.push(...page.projects.map(project));
    if (page.next_after === null) return items.reverse();
    if (!Number.isSafeInteger(page.next_after) || page.next_after <= after || !page.projects.length)
      throw new Error("invalid_cursor");
    after = page.next_after;
  }
}

export async function deleteProject(project: Project) {
  if (!project.revision) throw new Error("invalid_binding");
  const payload: Binding = {
    project_id: project.id, station_id: project.stationId, revision: project.revision,
  };
  const deleted = await invoke<Binding>("delete_project", { payload });
  if (deleted.project_id !== project.id || deleted.station_id !== project.stationId ||
      deleted.revision !== project.revision) throw new Error("invalid_binding");
}

export async function saveProject(stationId: string | undefined, profile: ProjectProfile, current?: Project, requestId = key(), folderSelection?: string) {
  if (current && (!current.revision || current.stationId !== stationId)) throw new Error("invalid_binding");
  const normalized = normalizeProfile(profile);
  if (!normalized) throw new Error("invalid_profile");
  const record = await invoke<Record>("save_project", { payload: {
    station_id: stationId, folder_selection: folderSelection, request_id: requestId, project_id: current?.id, revision: current?.revision,
    profile: { ...normalized, template: normalized.template ?? "custom" },
  } });
  if (record.station_id !== (stationId ?? record.project_id) || (current && (record.project_id !== current.id || record.main_conversation_id !== current.mainConversationId)))
    throw new Error("invalid_binding");
  return project(record);
}

export type MemoryField = "objective" | "background" | "guide" | "station_guide";
export type MemorySource = "user_message" | "manual" | "report_review";
export type MemoryDraft = Binding & { field: MemoryField; source: MemorySource; value: string };
export type MemoryPreview = MemoryDraft & { candidate_id: string; previous: string | null };
type Receipt = { candidate_id: string; project: Record | null; station: WorkspaceRecord | null };

export const previewMemory = (payload: MemoryDraft) => invoke<MemoryPreview>("preview_memory", { payload });
export const discardMemory = (candidate_id: string) =>
  invoke("resolve_memory", { payload: { candidate_id, confirm: false } }).catch(() => undefined);

export async function confirmMemory(review: MemoryPreview): Promise<Project | Station> {
  const result = await invoke<Receipt>("resolve_memory", {
    payload: { candidate_id: review.candidate_id, confirm: true },
  });
  if (result.candidate_id !== review.candidate_id) throw new Error("invalid_receipt");
  if (review.field === "station_guide" && result.station?.workspace_id === review.station_id)
    return station(result.station);
  if (review.field !== "station_guide" && result.project?.project_id === review.project_id &&
      result.project.station_id === review.station_id && result.project.revision === review.revision + 1)
    return project(result.project);
  throw new Error("invalid_binding");
}

export type MemoryMode = "rules" | "model" | "compare";
export type MemoryBinding = Binding & { mode: MemoryMode };
export type MemoryProposal = {
  field: Exclude<MemoryField, "station_guide">;
  previous: string | null;
  value: string;
  quote: string;
  relation: "new" | "supplement" | "conflict" | "unknown";
};
type Query = Binding & { request_id: string; conversation_id: string } &
  ({ session: string; turn: number } | { demo_text: string });
type Suggestions = Binding & {
  request_id: string;
  engine: "rules" | "model" | "fallback";
  items: MemoryProposal[];
};
export type Hint = MemoryProposal & Pick<Suggestions, "engine">;

export async function suggestMemory(payload: Query): Promise<Hint[]> {
  const result = await invoke<Suggestions>("suggest_memory", { payload });
  if (result.project_id !== payload.project_id || result.station_id !== payload.station_id ||
      result.revision !== payload.revision || result.request_id !== payload.request_id)
    throw new Error("invalid_binding");
  return result.items.map(item => ({ ...item, engine: result.engine }));
}
