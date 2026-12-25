import { invoke } from "@tauri-apps/api/core";
import { normalizeProfile, type ProjectProfile } from "../preview/projectTemplates.ts";
import type { Station } from "../preview/research";

export type FolderSource = {
  document: "README.md" | "AGENTS.md" | "BACKGROUND.md";
  state: "read" | "missing" | "skipped";
  excerpt: string;
  truncated: boolean;
  redactions: { entity_type: string; count: number }[];
};
export type FolderPreview = { workspace_id: string; label: string; sources: FolderSource[] };
export type WorkspaceRecord = {
  blank?: boolean;
  workspace_id: string;
  label: string;
  profile: ProjectProfile;
};
type Page = { workspaces: WorkspaceRecord[]; next_after: number | null };

export const inspectWorkspace = () => invoke<FolderPreview | null>("inspect_workspace");
export const discardWorkspace = (workspace_id: string) =>
  invoke("discard_workspace", { payload: { workspace_id } });
export async function deleteWorkspace(workspace_id: string) {
  const result = await invoke<{ workspace_id: string }>("delete_workspace", {
    payload: { workspace_id },
  });
  if (result.workspace_id !== workspace_id) throw new Error("invalid_workspace");
}

export function station(record: WorkspaceRecord): Station {
  const profile = normalizeProfile({ ...record.profile, opener: undefined });
  if (!profile || !record.label || (record.blank !== undefined && typeof record.blank !== "boolean") || !/^[0-9a-f]{32}$/.test(record.workspace_id))
    throw new Error("invalid_workspace");
  return { ...profile, id: record.workspace_id, folder: record.blank ? undefined : record.label };
}

export async function saveWorkspace(
  workspace_id: string,
  profile: ProjectProfile,
  editing: boolean,
  blank = false,
) {
  const clean = normalizeProfile(profile);
  if (!clean) throw Error("invalid_workspace");
  const result = await invoke<WorkspaceRecord>("save_workspace", {
    payload: {
      workspace_id,
      profile: { ...clean, template: clean.template ?? "custom" },
      editing,
      allow_search: !editing && !blank,
      blank,
    },
  });
  if (blank ? !result.blank : result.workspace_id !== workspace_id) throw new Error("invalid_workspace");
  return station(result);
}

export async function listWorkspaces(): Promise<Station[]> {
  const stations: Station[] = [];
  let after = 0;
  for (;;) {
    const page: Page = await invoke<Page>("list_workspaces", { payload: { after } });
    stations.push(...page.workspaces.map(station));
    if (page.next_after === null) return stations;
    if (!Number.isSafeInteger(page.next_after) || page.next_after <= after)
      throw new Error("invalid_cursor");
    after = page.next_after;
  }
}
