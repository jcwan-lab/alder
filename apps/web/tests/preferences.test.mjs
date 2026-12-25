import assert from "node:assert/strict";
import test from "node:test";
import {
  applyLocalPreferenceUpdate,
  matchPreference,
  matchWorkspacePreference,
  removeLocalPreference,
  upsertLocalPreference,
  validPreferenceNote,
} from "../src/core/preview/preferences.ts";

test("preferences isolate same-named workspaces strictly by scope_id", () => {
  const { list } = upsertLocalPreference(
    [],
    {
      scope_type: "workspace",
      scope_id: "W1",
      scope_label: "Creator Study",
      kind: "research_default",
      research: { goal: "peers", exclude_outlier: true, default_view: "report" },
    },
    "a".repeat(32),
    "2026-12-24T12:00:00.000Z",
  );

  const hit = matchPreference({
    scopeType: "workspace",
    scopeId: "W1",
    kind: "research_default",
    preferences: list,
    enabled: true,
  });
  assert.equal(hit.outcome, "matched");
  assert.equal(hit.applied?.research?.exclude_outlier, true);

  const miss = matchPreference({
    scopeType: "workspace",
    scopeId: "W2",
    kind: "research_default",
    preferences: list,
    enabled: true,
  });
  assert.equal(miss.outcome, "none");
  assert.equal(miss.applied, undefined);
});

test("explicit override and global pause never mutate confirmed preferences", () => {
  const { list, saved } = upsertLocalPreference(
    [],
    {
      scope_type: "workspace",
      scope_id: "W1",
      scope_label: "Benchmarks",
      kind: "research_default",
      source_run_id: "b".repeat(32),
      research: { goal: "models", exclude_outlier: false, default_view: "data" },
    },
    "c".repeat(32),
    "2026-12-24T12:00:00.000Z",
  );

  const overridden = matchPreference({
    scopeType: "workspace",
    scopeId: "W1",
    kind: "research_default",
    preferences: list,
    enabled: true,
    explicitOverride: true,
  });
  assert.equal(overridden.outcome, "overridden");
  assert.equal(overridden.applied, undefined);

  const paused = matchPreference({
    scopeType: "workspace",
    scopeId: "W1",
    kind: "research_default",
    preferences: list,
    enabled: false,
  });
  assert.equal(paused.outcome, "disabled");

  const reconfirmed = upsertLocalPreference(
    list,
    {
      scope_type: "workspace",
      scope_id: "W1",
      scope_label: "Benchmarks",
      kind: "research_default",
      source_run_id: "b".repeat(32),
      research: { goal: "models", exclude_outlier: false, default_view: "data" },
    },
    "d".repeat(32),
    "2026-12-24T12:05:00.000Z",
  );
  assert.equal(reconfirmed.list.length, 1);
  assert.equal(reconfirmed.saved.preference_id, saved.preference_id);
});

test("conflicting rules, optimistic version checks, forgetting, and note bounds", () => {
  const first = upsertLocalPreference(
    [],
    {
      scope_type: "workspace",
      scope_id: "W1",
      scope_label: "Studio",
      kind: "research_default",
      research: { goal: "peers", exclude_outlier: true, default_view: "report" },
    },
    "1".repeat(32),
    "2026-12-24T12:00:00.000Z",
  );
  const second = upsertLocalPreference(
    first.list,
    {
      scope_type: "workspace",
      scope_id: "W1",
      scope_label: "Studio",
      kind: "research_default",
      research: { goal: "peers", exclude_outlier: false, default_view: "data" },
    },
    "2".repeat(32),
    "2026-12-24T12:01:00.000Z",
  );

  const conflict = matchPreference({
    scopeType: "workspace",
    scopeId: "W1",
    kind: "research_default",
    preferences: second.list,
    enabled: true,
  });
  assert.equal(conflict.outcome, "conflict");
  assert.equal(conflict.candidates.length, 2);

  const { list: updatedList, updated } = applyLocalPreferenceUpdate(second.list, {
    preference_id: "2".repeat(32),
    version: 1,
    status: "paused",
  });
  assert.equal(updated.version, 2);
  assert.throws(
    () =>
      applyLocalPreferenceUpdate(updatedList, {
        preference_id: "2".repeat(32),
        version: 1,
        status: "active",
      }),
    /plan_conflict/,
  );

  const resolved = matchPreference({
    scopeType: "workspace",
    scopeId: "W1",
    kind: "research_default",
    preferences: updatedList,
    enabled: true,
  });
  assert.equal(resolved.outcome, "matched");
  assert.equal(resolved.applied?.preference_id, "1".repeat(32));

  assert.throws(
    () => removeLocalPreference(updatedList, { preference_id: "2".repeat(32), version: 1 }),
    /plan_conflict/,
  );
  const afterForget = removeLocalPreference(updatedList, {
    preference_id: "2".repeat(32),
    version: 2,
  });
  assert.equal(afterForget.length, 1);

  assert.equal(validPreferenceNote("  Same 7-day window  "), "Same 7-day window");
  assert.equal(validPreferenceNote("   "), undefined);
  assert.equal(validPreferenceNote("bad\nline"), undefined);
  assert.equal(validPreferenceNote("x".repeat(161)), undefined);
});

test("workspace preference falls back from project ID to durable station ID by goal", () => {
  const stationId = "a".repeat(32);
  const { list } = upsertLocalPreference(
    [],
    {
      scope_type: "workspace",
      scope_id: stationId,
      scope_label: "Studio",
      kind: "research_default",
      research: { goal: "peers", exclude_outlier: true, default_view: "data" },
    },
    "f".repeat(32),
    "2026-12-24T12:00:00.000Z",
  );

  const stationHit = matchWorkspacePreference({
    projectId: "b".repeat(32),
    stationId,
    goal: "peers",
    preferences: list,
    enabled: true,
  });
  assert.equal(stationHit.outcome, "matched");
  assert.equal(stationHit.matchedScope, "station");
  assert.equal(stationHit.applied?.research?.default_view, "data");

  // Different goal on the same station does not match.
  const wrongGoal = matchWorkspacePreference({
    projectId: "b".repeat(32),
    stationId,
    goal: "models",
    preferences: list,
    enabled: true,
  });
  assert.equal(wrongGoal.outcome, "none");

  // Project-specific preference overrides station default for that project only.
  const withProject = upsertLocalPreference(
    list,
    {
      scope_type: "project",
      scope_id: "b".repeat(32),
      scope_label: "Project X",
      kind: "research_default",
      research: { goal: "peers", exclude_outlier: false, default_view: "sources" },
    },
    "e".repeat(32),
    "2026-12-24T12:02:00.000Z",
  );
  const projectHit = matchWorkspacePreference({
    projectId: "b".repeat(32),
    stationId,
    goal: "peers",
    preferences: withProject.list,
    enabled: true,
  });
  assert.equal(projectHit.outcome, "matched");
  assert.equal(projectHit.matchedScope, "project");
  assert.equal(projectHit.applied?.research?.default_view, "sources");
});

test("a new window cannot inherit a legacy W1 preference or a parent default", () => {
  const stationId = "a".repeat(32);
  for (const scope_id of ["W1", stationId]) {
    const { list } = upsertLocalPreference([], {
      scope_type: "workspace", scope_id, scope_label: "A", kind: "research_default",
      research: { goal: "peers", default_view: "data", exclude_outlier: true },
    }, "e".repeat(32));
    const hit = matchWorkspacePreference({
      projectId: "W1", stationId, goal: "peers", preferences: list, enabled: true,
    });
    assert.equal(hit.outcome, "none");
  }
});
