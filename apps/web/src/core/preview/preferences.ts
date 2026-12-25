import type {
  Preference,
  PreferenceCreate,
  PreferenceKind,
  PreferenceRef,
  PreferenceUpdate,
  ScopeType,
} from "../ipc/preferences.ts";
import type { Goal } from "./research.ts";

export type MatchOutcome = "disabled" | "overridden" | "none" | "matched" | "conflict";

export type MatchResult = {
  outcome: MatchOutcome;
  applied?: Preference;
  candidates: readonly Preference[];
  matchedScope?: "project" | "station";
};

function ruleKey(pref: Pick<Preference, "filing" | "research">): string {
  return JSON.stringify({ filing: pref.filing ?? null, research: pref.research ?? null });
}

export function validPreferenceNote(note?: string | null): string | undefined {
  if (note === undefined || note === null) return undefined;
  const trimmed = note.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 160 || /[\x00-\x1f\u2028\u2029]/.test(trimmed)) return undefined;
  return trimmed;
}

export function matchPreference(options: {
  scopeType: ScopeType;
  scopeId: string;
  kind: PreferenceKind;
  preferences: readonly Preference[];
  enabled: boolean;
  explicitOverride?: boolean;
}): MatchResult {
  if (!options.enabled) return { outcome: "disabled", candidates: [] };
  const eligible = options.preferences.filter(
    (p) =>
      p.status === "active" &&
      p.scope_type === options.scopeType &&
      p.scope_id === options.scopeId &&
      p.kind === options.kind,
  );
  if (!eligible.length) return { outcome: "none", candidates: [] };
  if (options.explicitOverride) return { outcome: "overridden", candidates: eligible };
  const signatures = new Set(eligible.map(ruleKey));
  if (signatures.size > 1) return { outcome: "conflict", candidates: eligible };
  const chosen = [...eligible].sort((a, b) =>
    a.confirmed_at === b.confirmed_at
      ? b.version - a.version
      : b.confirmed_at.localeCompare(a.confirmed_at),
  )[0];
  return { outcome: "matched", applied: chosen, candidates: eligible };
}

export function matchWorkspacePreference(options: {
  projectId: string;
  stationId?: string;
  goal: Goal;
  preferences: readonly Preference[];
  enabled: boolean;
  explicitOverride?: boolean;
}): MatchResult {
  // Window-local W1/WS1 labels are never durable identities, including on fallback.
  if (!options.enabled) return { outcome: "disabled", candidates: [] };
  if (![options.projectId, options.stationId].every((id) => id && /^[a-f0-9]{32}$/.test(id)))
    return { outcome: "none", candidates: [] };
  const goalPrefs = options.preferences.filter(
    (p) => p.kind === "research_default" && p.research?.goal === options.goal,
  );
  const projectMatch = matchPreference({
    scopeType: "project",
    scopeId: options.projectId,
    kind: "research_default",
    preferences: goalPrefs,
    enabled: options.enabled,
    explicitOverride: options.explicitOverride,
  });
  if (projectMatch.outcome !== "none" || !options.stationId) {
    return projectMatch.outcome === "matched"
      ? { ...projectMatch, matchedScope: "project" }
      : projectMatch;
  }
  const stationMatch = matchPreference({
    scopeType: "workspace",
    scopeId: options.stationId,
    kind: "research_default",
    preferences: goalPrefs,
    enabled: options.enabled,
    explicitOverride: options.explicitOverride,
  });
  return stationMatch.outcome === "matched"
    ? { ...stationMatch, matchedScope: "station" }
    : stationMatch;
}

export function upsertLocalPreference(
  existing: readonly Preference[],
  input: PreferenceCreate,
  id: string,
  now = new Date().toISOString(),
): { list: Preference[]; saved: Preference } {
  const incomingKey = ruleKey({ filing: input.filing ?? null, research: input.research ?? null });
  if (input.source_run_id) {
    const duplicate = existing.find(
      (p) =>
        p.scope_type === input.scope_type &&
        p.scope_id === input.scope_id &&
        p.kind === input.kind &&
        p.source_run_id === input.source_run_id &&
        ruleKey(p) === incomingKey,
    );
    if (duplicate) return { list: [...existing], saved: duplicate };
  }
  const saved: Preference = {
    preference_id: id,
    scope_type: input.scope_type,
    scope_id: input.scope_id,
    scope_label: input.scope_label.trim(),
    kind: input.kind,
    status: "active",
    version: 1,
    source_run_id: input.source_run_id ?? null,
    confirmed_at: now,
    filing: input.filing ?? null,
    research: input.research ?? null,
  };
  return { list: [saved, ...existing], saved };
}

export function applyLocalPreferenceUpdate(
  existing: readonly Preference[],
  change: PreferenceUpdate,
): { list: Preference[]; updated: Preference } {
  const current = existing.find((p) => p.preference_id === change.preference_id);
  if (!current || current.version !== change.version) throw new Error("plan_conflict");
  const updated: Preference = {
    ...current,
    status: change.status ?? current.status,
    filing: change.filing !== undefined ? change.filing : current.filing,
    research: change.research !== undefined ? change.research : current.research,
    version: current.version + 1,
  };
  return {
    list: existing.map((p) => (p.preference_id === updated.preference_id ? updated : p)),
    updated,
  };
}

export function removeLocalPreference(
  existing: readonly Preference[],
  ref: PreferenceRef,
): Preference[] {
  const current = existing.find((p) => p.preference_id === ref.preference_id);
  if (!current || current.version !== ref.version) throw new Error("plan_conflict");
  return existing.filter((p) => p.preference_id !== ref.preference_id);
}
