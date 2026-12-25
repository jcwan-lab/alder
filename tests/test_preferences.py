"""End-to-end verification of 1.1.0 personal memory and scoped preferences (M1-M3)."""

import json
import time
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import ValidationError

from alder.contracts.enums import ApprovalStatus, StudyGoal
from alder.contracts.filing import (
    Approval,
    Choice,
    FileStart,
    Layout,
    Resolve,
    Revision,
    Stage,
)
from alder.contracts.plan import ApprovalDecisionItem, ApprovalRequest
from alder.contracts.preferences import (
    MemorySettings,
    PreferenceCreate,
    PreferenceKind,
    PreferenceQuery,
    PreferenceRef,
    PreferenceStatus,
    PreferenceUpdate,
    ResearchRule,
    ScopeType,
)
from alder.contracts.tasks import Control, RunRef
from alder.contracts.workspaces import WorkspaceProfile, WorkspaceSave
from alder.memory.matcher import MatchOutcome, summarize_preference
from apps.sidecar.__main__ import dispatch
from apps.sidecar.protocol import Failure, Reply
from apps.sidecar.services.task_session import TaskSession
from apps.sidecar.services.tasks import Conflict, PlanConflict, TaskService


def _key() -> str:
    return uuid4().hex


def _station(service: TaskService, folder: Path) -> str:
    folder.mkdir()
    ref = service.inspect_workspace(folder)
    service.save_workspace(WorkspaceSave(
        workspace_id=ref.workspace_id, editing=False,
        profile=WorkspaceProfile(name="Research", template="creator")
    ))
    return ref.workspace_id


def _wait_stage(service: TaskService, ref: RunRef, target: Stage) -> object:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        snap = service.files.get(ref)
        if snap.stage == target:
            return snap
        assert snap.stage != Stage.FAILED
        time.sleep(0.02)
    raise AssertionError(f"Timed out waiting for stage {target}")


@pytest.mark.parametrize(
    "bad",
    [
        {"tools": ["write_file"]},
        {"endpoint": "http://localhost:11434"},
        {"api_key": "secret"},
        {"approval": True},
        {"root_path": "/etc"},
        {"raw_content": "private invoice"},
    ],
)
def test_preference_contract_rejects_capabilities_and_private_fields(bad: dict[str, object]) -> None:
    payload = {
        "scope_type": "workspace",
        "scope_id": "S1",
        "scope_label": "Demo",
        "kind": "research_default",
        "research": {"goal": "models", "exclude_outlier": False, "default_view": "report"},
        **bad,
    }
    with pytest.raises(ValidationError):
        PreferenceCreate.model_validate(payload)


def test_migration_preserves_existing_runs_and_creates_no_automatic_preferences(
    tmp_path: Path,
) -> None:
    app_data = tmp_path / "app_data"
    app_data.mkdir()
    db_path = app_data / "tasks.sqlite3"
    folder = tmp_path / "receipts"
    folder.mkdir()
    (folder / "note.txt").write_text("hello", encoding="utf-8")

    with TaskService(db_path) as service:
        grant = service.files.authorize(folder)
        run_id = _key()
        conv_id = _key()
        snap = service.files.start(
            FileStart(
                request_id=run_id,
                conversation_id=conv_id,
                message_id=_key(),
                root_id=grant.root_id,
            )
        )
        assert snap.stage == Stage.QUESTION
        # Existing runs never auto-generate preferences.
        page = service.list_preferences(PreferenceQuery())
        assert page.enabled is True
        assert page.preferences == ()

    with TaskService(db_path) as service:
        # Restart keeps both existing run and empty preferences.
        assert service.files.get(RunRef(run_id=run_id, conversation_id=conv_id)).stage == Stage.QUESTION
        assert service.list_preferences(PreferenceQuery()).preferences == ()


def test_idempotent_confirm_optimistic_locking_and_restart(tmp_path: Path) -> None:
    db_path = tmp_path / "tasks.sqlite3"
    source_run = _key()
    with TaskService(db_path) as service:
        station_id = _station(service, tmp_path / "studio")
        # Create a workspace research preference without a source run first.
        req = PreferenceCreate(
            scope_type=ScopeType.WORKSPACE,
            scope_id=station_id,
            scope_label="AI Benchmarks",
            kind=PreferenceKind.RESEARCH_DEFAULT,
            research=ResearchRule(
                goal=StudyGoal.MODELS,
                exclude_outlier=True,
                default_view="data",
                note="Compare on same dataset",
            ),
        )
        saved = service.save_preference(req)
        assert saved.version == 1
        assert saved.status == PreferenceStatus.ACTIVE
        assert "exclude_outlier=true" in summarize_preference(saved)

        # Confirming an unknown source_run_id is rejected.
        with pytest.raises(Conflict):
            service.save_preference(req.model_copy(update={"source_run_id": source_run}))

        # Update with valid version succeeds; stale version fails.
        paused = service.update_preference(
            PreferenceUpdate(
                preference_id=saved.preference_id,
                version=1,
                status=PreferenceStatus.PAUSED,
            )
        )
        assert paused.version == 2
        assert paused.status == PreferenceStatus.PAUSED
        with pytest.raises(PlanConflict):
            service.update_preference(
                PreferenceUpdate(
                    preference_id=saved.preference_id,
                    version=1,
                    status=PreferenceStatus.ACTIVE,
                )
            )
        with pytest.raises(PlanConflict):
            service.forget_preference(PreferenceRef(preference_id=saved.preference_id, version=1))

    with TaskService(db_path) as service:
        page = service.list_preferences(PreferenceQuery())
        assert len(page.preferences) == 1
        assert page.preferences[0].preference_id == saved.preference_id
        assert page.preferences[0].version == 2
        assert page.preferences[0].status == PreferenceStatus.PAUSED

        # Forget with matching version deletes permanently.
        service.forget_preference(PreferenceRef(preference_id=saved.preference_id, version=2))
        assert service.list_preferences(PreferenceQuery()).preferences == ()


def test_scope_isolation_explicit_override_and_conflict_detection(tmp_path: Path) -> None:
    db_path = tmp_path / "tasks.sqlite3"
    with TaskService(db_path) as service:
        # Two workspaces with the exact same display name ("Research") but different IDs.
        station_a = _station(service, tmp_path / "a")
        station_b = _station(service, tmp_path / "b")
        pref_a = service.save_preference(
            PreferenceCreate(
                scope_type=ScopeType.WORKSPACE,
                scope_id=station_a,
                scope_label="Research",
                kind=PreferenceKind.RESEARCH_DEFAULT,
                research=ResearchRule(goal=StudyGoal.PEERS, exclude_outlier=True),
            )
        )

        # Exact scope ID matches; same-named sibling workspace B does NOT match.
        hit_a = service.preferences.match(
            scope_type=ScopeType.WORKSPACE,
            scope_id=station_a,
            kind=PreferenceKind.RESEARCH_DEFAULT,
            authorized=True,
        )
        assert hit_a.outcome == MatchOutcome.MATCHED
        assert hit_a.applied == pref_a

        miss_b = service.preferences.match(
            scope_type=ScopeType.WORKSPACE,
            scope_id=station_b,
            kind=PreferenceKind.RESEARCH_DEFAULT,
            authorized=True,
        )
        assert miss_b.outcome == MatchOutcome.NONE

        # Authorization check runs before matching.
        denied = service.preferences.match(
            scope_type=ScopeType.WORKSPACE,
            scope_id=station_a,
            kind=PreferenceKind.RESEARCH_DEFAULT,
            authorized=False,
        )
        assert denied.outcome == MatchOutcome.DISABLED
        assert denied.applied is None

        # Explicit one-time override wins without mutating stored preference.
        overridden = service.preferences.match(
            scope_type=ScopeType.WORKSPACE,
            scope_id=station_a,
            kind=PreferenceKind.RESEARCH_DEFAULT,
            authorized=True,
            explicit_override=True,
        )
        assert overridden.outcome == MatchOutcome.OVERRIDDEN
        assert overridden.applied is None
        still_hit = service.preferences.match(
            scope_type=ScopeType.WORKSPACE,
            scope_id=station_a,
            kind=PreferenceKind.RESEARCH_DEFAULT,
            authorized=True,
        )
        assert still_hit.applied == pref_a

        # Conflicting active rules for the same scope ask the user to choose.
        service.save_preference(
            PreferenceCreate(
                scope_type=ScopeType.WORKSPACE,
                scope_id=station_a,
                scope_label="Research",
                kind=PreferenceKind.RESEARCH_DEFAULT,
                research=ResearchRule(goal=StudyGoal.MODELS, exclude_outlier=False),
            )
        )
        conflict = service.preferences.match(
            scope_type=ScopeType.WORKSPACE,
            scope_id=station_a,
            kind=PreferenceKind.RESEARCH_DEFAULT,
            authorized=True,
        )
        assert conflict.outcome == MatchOutcome.CONFLICT
        assert len(conflict.candidates) == 2

        # Global memory toggle disables matching immediately.
        service.set_memory_enabled(MemorySettings(enabled=False))
        disabled = service.preferences.match(
            scope_type=ScopeType.WORKSPACE,
            scope_id=station_a,
            kind=PreferenceKind.RESEARCH_DEFAULT,
            authorized=True,
        )
        assert disabled.outcome == MatchOutcome.DISABLED


def test_forgetting_preference_invalidates_pending_file_approval_and_allows_replan(
    tmp_path: Path,
) -> None:
    app_data = tmp_path / "app_data"
    app_data.mkdir()
    db_path = app_data / "tasks.sqlite3"
    folder_a = tmp_path / "dir_a" / "shared_name"
    folder_b = tmp_path / "dir_b" / "shared_name"
    folder_a.mkdir(parents=True)
    folder_b.mkdir(parents=True)
    (folder_a / "invoice.txt").write_text("Receipt A", encoding="utf-8")
    (folder_b / "invoice.txt").write_text("Receipt B", encoding="utf-8")

    conv_id = _key()
    run1_id = _key()
    run2_id = _key()

    with TaskService(db_path) as service:
        grant_a = service.files.authorize(folder_a)
        service.files.start(
            FileStart(
                request_id=run1_id,
                conversation_id=conv_id,
                message_id=_key(),
                root_id=grant_a.root_id,
            )
        )
        state1 = service._store.history.load(run1_id)
        assert state1 is not None
        scope_a = f"{state1.root.device}:{state1.root.inode}"

        # Save confirmed directory preference bound to folder A's device:inode.
        pref_req = PreferenceCreate(
            scope_type=ScopeType.DIRECTORY,
            scope_id=scope_a,
            scope_label="shared_name",
            kind=PreferenceKind.FILING_LAYOUT,
            source_run_id=run1_id,
            filing=Choice(option=Layout.ARCHIVE),
        )
        pref = service.save_preference(pref_req)
        # Re-confirming from the same run is idempotent.
        assert service.save_preference(pref_req) == pref

        # Start a second run on folder A and resolve using the confirmed preference.
        grant_a2 = service.files.authorize(folder_a)
        snap2 = service.files.start(
            FileStart(
                request_id=run2_id,
                conversation_id=conv_id,
                message_id=_key(),
                root_id=grant_a2.root_id,
            )
        )
        assert snap2.decision_id is not None
        service.files.resolve(
            Resolve(
                run_id=run2_id,
                conversation_id=conv_id,
                version=snap2.version,
                decision_id=snap2.decision_id,
                decision_version=snap2.decision_version,
                choice=Choice(option=Layout.ARCHIVE),
                preference_id=pref.preference_id,
                preference_version=pref.version,
            )
        )
        ref2 = RunRef(run_id=run2_id, conversation_id=conv_id)
        review = _wait_stage(service, ref2, Stage.REVIEW)
        assert review.preference_id == pref.preference_id
        assert review.preference_version == 1
        assert review.preference_stale is False

        # Forget the preference while run2 is waiting for approval.
        service.forget_preference(
            PreferenceRef(preference_id=pref.preference_id, version=pref.version)
        )

    # Restart Sidecar service: old pending plan must be flagged stale and cannot be approved.
    with TaskService(db_path) as service:
        ref2 = RunRef(run_id=run2_id, conversation_id=conv_id)
        stale_snap = service.files.get(ref2)
        assert stale_snap.stage == Stage.REVIEW
        assert stale_snap.preference_stale is True
        assert stale_snap.plan is not None
        decisions = tuple(
            ApprovalDecisionItem(op_id=op.op_id, approval_status=ApprovalStatus.APPROVED)
            for op in stale_snap.plan.ops
            if op.target_relpath
        )
        with pytest.raises(PlanConflict):
            service.files.approve(
                Approval(
                    run_id=run2_id,
                    conversation_id=conv_id,
                    version=stale_snap.version,
                    approval=ApprovalRequest(
                        run_id=run2_id,
                        plan_id=stale_snap.plan.plan_id,
                        plan_version=stale_snap.plan.plan_version,
                        decisions=decisions,
                    ),
                )
            )
        # Zero disk changes occurred.
        assert (folder_a / "invoice.txt").is_file()
        assert not (folder_a / "Archive").exists()

        # Explicit replan clears stale preference attribution, allowing approval and rollback.
        service.files.revise(
            Revision(
                run_id=run2_id,
                conversation_id=conv_id,
                version=stale_snap.version,
                plan_id=stale_snap.plan.plan_id,
                plan_version=stale_snap.plan.plan_version,
                choice=Choice(option=Layout.TYPE),
            )
        )
        replanned = _wait_stage(service, ref2, Stage.REVIEW)
        assert replanned.preference_id is None
        assert replanned.preference_stale is False
        assert replanned.plan is not None
        applied = service.files.approve(
            Approval(
                run_id=run2_id,
                conversation_id=conv_id,
                version=replanned.version,
                approval=ApprovalRequest(
                    run_id=run2_id,
                    plan_id=replanned.plan.plan_id,
                    plan_version=replanned.plan.plan_version,
                    decisions=tuple(
                        ApprovalDecisionItem(op_id=op.op_id, approval_status=ApprovalStatus.APPROVED)
                        for op in replanned.plan.ops
                        if op.target_relpath
                    ),
                ),
            )
        )
        assert applied.stage == Stage.APPLIED
        assert (folder_a / "TXT" / "invoice.txt").is_file()
        undone = service.files.rollback(
            Control(run_id=run2_id, conversation_id=conv_id, version=applied.version)
        )
        assert undone.stage == Stage.UNDONE
        assert (folder_a / "invoice.txt").is_file()

        # Revoking folder A's run blocks saving new directory preferences for it.
        service.files.revoke(
            Control(run_id=run1_id, conversation_id=conv_id, version=1)
        )
        with pytest.raises(PlanConflict):
            service.save_preference(pref_req)


def test_sidecar_protocol_preference_roundtrip(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ALDER_APP_DATA", str(tmp_path))
    session = TaskSession()
    try:
        def call(req_id: int, command: str, payload: dict[str, object]) -> Reply | Failure:
            frame = json.dumps({"protocol": 1, "id": req_id, "command": command, "payload": payload})
            return dispatch(frame.encode(), tasks=session)

        saved = call(
            1,
            "save_preference",
            {
                "scope_type": "workspace",
                "scope_id": _station(session.open(), tmp_path / "creator"),
                "scope_label": "Creator Lab",
                "kind": "research_default",
                "research": {
                    "goal": "peers",
                    "exclude_outlier": True,
                    "default_view": "report",
                    "note": "Exclude top viral post",
                },
            },
        )
        assert isinstance(saved, Reply)
        pref_id = saved.result.preference_id  # type: ignore[union-attr]

        listed = call(2, "list_preferences", {"after": 0})
        assert isinstance(listed, Reply)
        assert listed.result.enabled is True  # type: ignore[union-attr]
        assert len(listed.result.preferences) == 1  # type: ignore[union-attr]

        toggled = call(3, "set_memory_enabled", {"enabled": False})
        assert isinstance(toggled, Reply)
        assert toggled.result.enabled is False  # type: ignore[union-attr]

        updated = call(
            4,
            "update_preference",
            {"preference_id": pref_id, "version": 1, "status": "paused"},
        )
        assert isinstance(updated, Reply)
        assert updated.result.version == 2  # type: ignore[union-attr]

        stale = call(5, "forget_preference", {"preference_id": pref_id, "version": 1})
        assert stale == Failure(id=5, error="plan_conflict")

        forgotten = call(6, "forget_preference", {"preference_id": pref_id, "version": 2})
        assert isinstance(forgotten, Reply)
        listed_after = call(7, "list_preferences", {"after": 0})
        assert isinstance(listed_after, Reply)
        assert listed_after.result.preferences == ()  # type: ignore[union-attr]
    finally:
        session.close()
