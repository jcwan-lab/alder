"""Exercise the desktop's durable identity and the two-step memory protocol."""

import sqlite3
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import ValidationError

from alder.contracts.enums import StudyGoal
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
from alder.contracts.projects import (
    MemoryDecision,
    MemoryDraft,
    ProjectProfile,
    ProjectRecord,
    ProjectRef,
    ProjectSave,
)
from alder.contracts.workspaces import WorkspaceProfile, WorkspaceQuery, WorkspaceSave
from alder.memory.matcher import MatchOutcome
from alder.storage.history import Conflict, PlanConflict
from alder.storage.preferences import PreferenceStore
from apps.sidecar.services.tasks import TaskService


def station(service: TaskService, root: Path) -> str:
    root.mkdir()
    pick = service.inspect_workspace(root)
    return service.save_workspace(
        WorkspaceSave(
            workspace_id=pick.workspace_id,
            editing=False,
            profile=WorkspaceProfile(name="Studio", template="creator", guide="Old"),
        )
    ).workspace_id


def create(station_id: str) -> ProjectSave:
    return ProjectSave(
        request_id=uuid4().hex,
        station_id=station_id,
        profile=ProjectProfile(name="Same name", template="creator", objective="Original"),
    )


def draft(p: ProjectRecord) -> MemoryDraft:
    return MemoryDraft(
        project_id=p.project_id,
        station_id=p.station_id,
        revision=p.revision,
        source="user_message",
        field="objective",
        value="Study interaction",
    )


def rule(p: ProjectRecord) -> PreferenceCreate:
    return PreferenceCreate(
        scope_type=ScopeType.PROJECT,
        scope_id=p.project_id,
        station_id=p.station_id,
        scope_label=p.profile.name,
        kind=PreferenceKind.RESEARCH_DEFAULT,
        research=ResearchRule(goal=StudyGoal.PEERS, default_view="data"),
    )


def test_restart_restore_isolation_and_parent_binding(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    with TaskService(path) as service:
        a = station(service, tmp_path / "a")
        b = station(service, tmp_path / "b")
        request = create(a)
        project = service.save_project(request)
        assert service.save_project(request) == project
        with pytest.raises(PlanConflict):
            service.save_project(request.model_copy(update={"station_id": b}))
        with pytest.raises(PlanConflict):
            service.save_project(create(uuid4().hex))
        for scope in ("W1", uuid4().hex):
            with pytest.raises(Conflict):
                service.save_preference(rule(project).model_copy(update={"scope_id": scope}))
        with pytest.raises(Conflict):
            service.save_preference(rule(project).model_copy(update={"station_id": b}))
        pref = service.save_preference(rule(project))
        assert service.save_preference(rule(project)) == pref
        assert len(service.list_preferences(PreferenceQuery()).preferences) == 1

    with TaskService(path) as service:
        other = service.save_project(create(b))
        assert other.project_id != project.project_id
        page = service.list_projects(WorkspaceQuery())
        assert page.projects == (project,) and page.next_after
        assert service.list_projects(WorkspaceQuery(after=page.next_after)).projects == (other,)
        for current, expected in [(project, MatchOutcome.MATCHED), (other, MatchOutcome.NONE)]:
            match = service.preferences.match(
                scope_type=ScopeType.PROJECT,
                scope_id=current.project_id,
                kind=PreferenceKind.RESEARCH_DEFAULT,
                authorized=True,
            )
            assert match.outcome == expected
        edit = ProjectSave(
            **project.model_dump(exclude={"profile", "main_conversation_id", "folder_label"}),
            request_id=uuid4().hex,
            profile=ProjectProfile(name="Renamed", template="creator"),
        )
        with pytest.raises(PlanConflict):
            service.save_project(edit.model_copy(update={"station_id": b}))
        saved = service.save_project(edit)
        assert saved.project_id == project.project_id and saved.revision == 2
        with pytest.raises(PlanConflict):
            service.save_project(edit)


def test_migration_quarantines_w1_even_for_old_reader(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    with TaskService(path) as service:
        parent = station(service, tmp_path / "a")
        # Insert an unverified legacy rule exactly as the old writer did.
        old = service.preferences.store.create(
            PreferenceCreate(
                scope_type=ScopeType.WORKSPACE,
                scope_id="W1",
                scope_label="Studio",
                kind=PreferenceKind.RESEARCH_DEFAULT,
                research=ResearchRule(goal=StudyGoal.PEERS),
            )
        )
        good = service.save_preference(
            PreferenceCreate(
                scope_type=ScopeType.WORKSPACE,
                scope_id=parent,
                scope_label="Studio",
                kind=PreferenceKind.RESEARCH_DEFAULT,
                research=ResearchRule(goal=StudyGoal.PEERS),
            )
        )
    for _ in range(2):
        with TaskService(path) as service:
            isolated, valid = service.list_preferences(PreferenceQuery()).preferences
            assert valid == good
            assert isolated.version == old.version + 1
            assert isolated.status == PreferenceStatus.PAUSED
            assert isolated.scope_id.startswith("unbound:")
            with pytest.raises(PlanConflict):
                service.update_preference(
                    PreferenceUpdate(
                        preference_id=isolated.preference_id,
                        version=isolated.version,
                        status=PreferenceStatus.ACTIVE,
                    )
                )
    with sqlite3.connect(path) as db:
        db.row_factory = sqlite3.Row
        assert PreferenceStore(db).for_scope(ScopeType.WORKSPACE, "W1") == ()
    db.close()
    with TaskService(path) as service:
        service.forget_preference(PreferenceRef(preference_id=old.preference_id, version=2))
        assert service.list_preferences(PreferenceQuery()).preferences == (good,)


def test_preview_reject_replay_and_resume(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    folder = tmp_path / "a"
    with TaskService(path) as service:
        project = service.save_project(create(station(service, folder)))
        change = draft(project)
        with pytest.raises(PlanConflict):
            service.preview_memory(change.model_copy(update={"station_id": uuid4().hex}))
        with pytest.raises(PlanConflict):
            service.preview_memory(change.model_copy(update={"value": "password: demo"}))
        rejected = service.preview_memory(change)
        assert rejected.previous == "Original"
        service.resolve_memory(MemoryDecision(candidate_id=rejected.candidate_id, confirm=False))
        with pytest.raises(PlanConflict):
            service.resolve_memory(MemoryDecision(candidate_id=rejected.candidate_id, confirm=True))
        first = service.preview_memory(change)
        stale = service.preview_memory(change)
        assert service.list_projects(WorkspaceQuery()).projects == (project,)
        accept = MemoryDecision(candidate_id=first.candidate_id, confirm=True)
        receipt = service.resolve_memory(accept)
        assert receipt.project and receipt.project.revision == 2
        assert receipt.project.profile.objective == change.value
        assert service.resolve_memory(accept) == receipt
        with pytest.raises(PlanConflict):
            service.resolve_memory(MemoryDecision(candidate_id=stale.candidate_id, confirm=True))
        abandoned = service.preview_memory(
            draft(receipt.project).model_copy(update={"value": "Unsent"})
        )
    with TaskService(path) as service:
        assert service.resolve_memory(accept) == receipt
        with pytest.raises(PlanConflict):
            service.resolve_memory(
                MemoryDecision(candidate_id=abandoned.candidate_id, confirm=True)
            )
        assert service.list_projects(WorkspaceQuery()).projects == (receipt.project,)
    assert list(folder.iterdir()) == []
    assert b"Unsent" not in path.read_bytes()


def test_scope_change_pause_and_expiry(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    with TaskService(tmp_path / "db") as service:
        parent = station(service, tmp_path / "station")
        p = service.save_project(create(parent))
        change = draft(p).model_copy(update={"field": "station_guide", "value": "Conclusion first"})
        preview = service.preview_memory(change)
        service.set_memory_enabled(MemorySettings(enabled=False))
        with pytest.raises(Conflict):
            service.preview_memory(change)
        service.set_memory_enabled(MemorySettings(enabled=True))
        with pytest.raises(PlanConflict):
            service.resolve_memory(MemoryDecision(candidate_id=preview.candidate_id, confirm=True))
        monkeypatch.setattr("apps.sidecar.services.projects.monotonic", lambda: 0)
        expired = service.preview_memory(change)
        monkeypatch.setattr("apps.sidecar.services.projects.monotonic", lambda: 301)
        with pytest.raises(PlanConflict):
            service.resolve_memory(MemoryDecision(candidate_id=expired.candidate_id, confirm=True))
        first = service.preview_memory(change)
        second = service.preview_memory(change)
        receipt = service.resolve_memory(
            MemoryDecision(candidate_id=first.candidate_id, confirm=True)
        )
        assert receipt.station and receipt.station.profile.guide == change.value
        assert service.list_projects(WorkspaceQuery()).projects == (p,)
        with pytest.raises(PlanConflict):
            service.resolve_memory(MemoryDecision(candidate_id=second.candidate_id, confirm=True))


@pytest.mark.parametrize(
    "bad",
    [
        {"station_id": "WS1"},
        {"project_id": "W1"},
        {"field": "tools"},
        {"source": "assistant"},
        {"value": "  "},
        {"value": "x" * 241},
        {"value": "a\nb"},
        {"revision": True},
        {"approval": True},
    ],
)
def test_invalid_draft(bad: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        MemoryDraft.model_validate(
            {
                "station_id": uuid4().hex,
                "project_id": uuid4().hex,
                "revision": 1,
                "field": "objective",
                "source": "manual",
                "value": "Review",
                **bad,
            }
        )


def test_invalid_project_boundaries() -> None:
    with pytest.raises(ValidationError):
        ProjectSave.model_validate({"profile": {"name": "A", "template": "creator"}})
    with pytest.raises(ValidationError):
        ProjectProfile.model_validate(
            {"name": "A", "template": "creator", "excluded": ["guide", "guide"]}
        )
    with pytest.raises(ValidationError):
        ProjectSave.model_validate({**create(uuid4().hex).model_dump(), "revision": 1})
    with pytest.raises(ValidationError):
        MemoryDecision.model_validate({"candidate_id": uuid4().hex, "confirm": 1})


def test_delete_matches_revision_preserves_siblings_and_rejects_replay(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    folder = tmp_path / "workspace"
    with TaskService(path) as service:
        parent = station(service, folder)
        original = create(parent)
        p = service.save_project(original)
        other = service.save_project(create(parent))
        service.save_preference(rule(p))
        service.save_preference(rule(other))
        marker = folder / "keep.txt"
        marker.write_text("original")
        ref = ProjectRef(project_id=p.project_id, station_id=parent, revision=p.revision)
        for patch in ({"revision": 2}, {"station_id": uuid4().hex}):
            with pytest.raises(PlanConflict):
                service.delete_project(ref.model_copy(update=patch))
        proposal = service.preview_memory(draft(p))
        epoch = service.desk.epoch()
        assert service.delete_project(ref) == ref
        assert service.desk.epoch() > epoch
        with pytest.raises(PlanConflict):
            service.resolve_memory(MemoryDecision(candidate_id=proposal.candidate_id, confirm=True))
        assert marker.read_text() == "original"
    with TaskService(path) as service:
        assert service.list_projects(WorkspaceQuery()).projects == (other,)
        assert [
            item.scope_id for item in service.list_preferences(PreferenceQuery()).preferences
        ] == [other.project_id]
        with pytest.raises(PlanConflict):
            service.save_project(original)
        with pytest.raises(PlanConflict):
            service.delete_project(ref)
        assert service.save_project(create(parent)).station_id == parent


def test_delete_workspace_and_conversation_preserve_user_files(tmp_path: Path) -> None:
    from alder.contracts.filing import ConversationRef, ConversationTitle
    from alder.contracts.tasks import RunQuery
    from alder.contracts.workspaces import WorkspaceRef

    path = tmp_path / "tasks.sqlite3"
    folder = tmp_path / "workspace"
    with TaskService(path) as service:
        parent = station(service, folder)
        marker = folder / "keep.txt"
        marker.write_text("intact")
        child = service.save_project(create(parent))
        service.save_preference(rule(child))
        chat_id = uuid4().hex
        msg_id = uuid4().hex
        service.reserve(chat_id, msg_id, "hello", 1, allow_new=True)
        service.finish(chat_id, msg_id, "world")
        service.rename_conversation(ConversationTitle(conversation_id=chat_id, title="Named"))
        assert len(service.list_conversations(RunQuery()).conversations) == 1

        chat_ref = ConversationRef(conversation_id=chat_id)
        assert service.delete_conversation(chat_ref) == chat_ref
        assert service.list_conversations(RunQuery()).conversations == ()

        ws_ref = WorkspaceRef(workspace_id=parent)
        epoch = service.desk.epoch()
        assert service.delete_workspace(ws_ref) == ws_ref
        assert service.desk.epoch() > epoch
        assert marker.read_text() == "intact"
    with TaskService(path) as service:
        assert service.list_workspaces(WorkspaceQuery()).workspaces == ()
        assert service.list_projects(WorkspaceQuery()).projects == ()
        assert service.list_preferences(PreferenceQuery()).preferences == ()
        with pytest.raises(PlanConflict):
            service.delete_workspace(ws_ref)
