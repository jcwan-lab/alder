import { invoke } from "@tauri-apps/api/core";
import type { Goal } from "../preview/research.ts";
import type { Choice } from "./filingTypes.ts";

export type ScopeType = "project" | "workspace" | "directory";
export type PreferenceKind = "filing_layout" | "research_default";
export type PreferenceStatus = "active" | "paused";
export type ReportView = "report" | "data" | "sources";

export type ResearchRule = {
  goal: Goal;
  exclude_outlier: boolean;
  default_view: ReportView;
  note?: string | null;
};

export type Preference = {
  preference_id: string;
  scope_type: ScopeType;
  scope_id: string;
  scope_label: string;
  kind: PreferenceKind;
  status: PreferenceStatus;
  version: number;
  source_run_id: string | null;
  confirmed_at: string;
  filing: Choice | null;
  research: ResearchRule | null;
};

export type PreferenceCreate = {
  station_id?: string;
  scope_type: ScopeType;
  scope_id: string;
  scope_label: string;
  kind: PreferenceKind;
  source_run_id?: string | null;
  filing?: Choice | null;
  research?: ResearchRule | null;
};

export type PreferenceUpdate = {
  preference_id: string;
  version: number;
  status?: PreferenceStatus | null;
  filing?: Choice | null;
  research?: ResearchRule | null;
};

export type PreferenceRef = {
  preference_id: string;
  version: number;
};

export type PreferencePage = {
  enabled: boolean;
  preferences: Preference[];
  next_after: number | null;
};

export async function listPreferences(): Promise<{ enabled: boolean; preferences: Preference[] }> {
  const preferences: Preference[] = [];
  let after = 0;
  let enabled = true;
  for (let pageCount = 0; pageCount < 64; pageCount++) {
    const page = await invoke<PreferencePage>("list_preferences", { payload: { after } });
    enabled = page.enabled;
    preferences.push(...page.preferences);
    if (page.next_after === null) break;
    if (page.next_after <= after || !page.preferences.length) throw new Error("invalid_cursor");
    after = page.next_after;
  }
  return { enabled, preferences };
}

export function savePreference(payload: PreferenceCreate): Promise<Preference> {
  return invoke<Preference>("save_preference", { payload });
}

export function updatePreference(payload: PreferenceUpdate): Promise<Preference> {
  return invoke<Preference>("update_preference", { payload });
}

export function forgetPreference(payload: PreferenceRef): Promise<PreferenceRef> {
  return invoke<PreferenceRef>("forget_preference", { payload });
}

export function setMemoryEnabled(enabled: boolean): Promise<{ enabled: boolean }> {
  return invoke<{ enabled: boolean }>("set_memory_enabled", { payload: { enabled } });
}
