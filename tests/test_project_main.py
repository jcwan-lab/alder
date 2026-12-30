"""Exercise M1 with isolated SQLite databases, never a user's desktop data."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import ValidationError

from alder.contracts.desk import DeskRequest
from alder.contracts.projects import (
    MemoryDecision,
    MemoryDraft,
    ProjectProfile,
    ProjectRef,
    ProjectSave,
)
from alder.contracts.workspaces import WorkspaceQuery
from alder.storage.history import Conflict, PlanConflict
from apps.sidecar.services.tasks import TaskService


def create() -> ProjectSave:
    return ProjectSave(profile=ProjectProfile(name="Same"), request_id=uuid4().hex)


def test_standalone_project_identity_and_idempotent_open(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    request = create()
    with TaskService(path) as service:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, replay = pool.map(service.save_project, (request, request))
        assert first == replay
        second = service.save_project(create())
        assert first.main_conversation_id != second.main_conversation_id
        assert first.project_id != second.project_id
        assert first.station_id == first.project_id
        service.verify_conversation(first.main_conversation_id, first)
        for wrong in (None, second):
            with pytest.raises(PlanConflict):
                service.verify_conversation(first.main_conversation_id, wrong)
        edited = service.save_project(
            ProjectSave(
                request_id=uuid4().hex,
                project_id=first.project_id,
                revision=first.revision,
                profile=ProjectProfile(name="Renamed"),
            )
        )
        assert edited.main_conversation_id == first.main_conversation_id
        draft = MemoryDraft(
            project_id=edited.project_id,
            station_id=edited.station_id,
            revision=edited.revision,
            field="background",
            value="Only A",
            source="manual",
        )
        with pytest.raises(PlanConflict):
            service.preview_memory(draft.model_copy(update={"field": "station_guide"}))
        preview = service.preview_memory(draft)
        changed = service.resolve_memory(
            MemoryDecision(candidate_id=preview.candidate_id, confirm=True)
        ).project
        assert changed and changed.main_conversation_id == first.main_conversation_id

    with sqlite3.connect(path) as db:
        assert db.execute("SELECT count(*) FROM local_workspaces").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM workspace_search_access").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM messages").fetchone()[0] == 0
        with pytest.raises(sqlite3.IntegrityError):
            db.execute(
                "UPDATE local_projects SET main_conversation_id=?", (first.main_conversation_id,)
            )
        db.rollback()
    with TaskService(path) as service:
        assert service.list_projects(WorkspaceQuery()).projects == (changed,)
        service.delete_project(
            ProjectRef(
                project_id=changed.project_id,
                station_id=changed.station_id,
                revision=changed.revision,
            )
        )
        assert service.list_projects(WorkspaceQuery()).projects == (second,)
        with pytest.raises(PlanConflict):
            service.save_project(request)
        with pytest.raises(PlanConflict):
            service.verify_conversation(first.main_conversation_id, changed)


def test_main_id_is_not_client_assignable() -> None:
    with pytest.raises(ValidationError):
        ProjectSave.model_validate({**create().model_dump(), "main_conversation_id": uuid4().hex})
    with pytest.raises(ValidationError):
        ProjectProfile(name=" ")


def legacy(path: Path, *, corrupt: bool = False) -> None:
    with TaskService(path):
        pass
    with sqlite3.connect(path) as db:
        db.execute("DROP TABLE local_projects")
        db.execute("""CREATE TABLE local_projects(position INTEGER PRIMARY KEY, id TEXT,
            station_id TEXT, request_id TEXT, revision INTEGER, profile TEXT)""")
        for i in (1, 2):
            db.execute(
                "INSERT INTO local_projects VALUES(?,?,?,?,?,?)",
                (
                    i,
                    str(1 if corrupt else i) * 32,
                    "a" * 32,
                    str(i + 2) * 32,
                    7,
                    ProjectProfile(name="Same", background=str(i)).model_dump_json(),
                ),
            )
        db.execute("PRAGMA user_version=5")


def test_legacy_migration_keeps_ids_profiles_and_backup(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    legacy(path)
    with TaskService(path) as service:
        (a,) = service.list_projects(WorkspaceQuery()).projects
        (b,) = service.list_projects(WorkspaceQuery(after=1)).projects
        assert (a.project_id, b.project_id) == ("1" * 32, "2" * 32)
        assert a.station_id == b.station_id == "a" * 32
        assert a.revision == b.revision == 7
        assert (a.profile.background, b.profile.background) == ("1", "2")
        assert a.main_conversation_id != b.main_conversation_id
    with TaskService(path) as service:
        assert service.list_projects(WorkspaceQuery()).projects == (a,)
        assert service.list_projects(WorkspaceQuery(after=1)).projects == (b,)
    (backup,) = tmp_path.glob("tasks.sqlite3.v5.*.bak")
    assert backup.stat().st_mode & 0o777 == 0o600
    with sqlite3.connect(backup) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 5
        assert db.execute("SELECT count(*) FROM local_projects").fetchone()[0] == 2


def test_failed_migration_rolls_back(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    legacy(path, corrupt=True)
    with pytest.raises(sqlite3.IntegrityError):
        TaskService(path)
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 5
        assert db.execute("SELECT count(*) FROM local_projects").fetchone()[0] == 2
        assert not db.execute("PRAGMA table_info(projects_v6)").fetchall()


def test_optional_root_is_local_to_the_project_and_starts_without_search(tmp_path: Path) -> None:
    folder = tmp_path / "sample"
    folder.mkdir()
    readme = folder / "README.md"
    readme.write_text("before")
    path = tmp_path / "test.sqlite3"
    with TaskService(path) as service:
        pick = service.inspect_workspace(folder)
        request = create().model_copy(update={"folder_selection": pick.workspace_id})
        readme.write_text("updated after choosing")
        with pytest.raises(Conflict):
            service.save_project(request)
        assert not service.list_projects(WorkspaceQuery()).projects
        pick = service.inspect_workspace(folder)
        request = create().model_copy(update={"folder_selection": pick.workspace_id})
        project = service.save_project(request)
        assert service.save_project(request) == project
        assert project.folder_label == "sample"
        assert not service.list_workspaces(WorkspaceQuery()).workspaces
        other = service.save_project(create())

        def status(key: str) -> bool:
            return service.desk.action(
                DeskRequest(op="search_status", request=uuid4().hex, station_id=key)
            ).readable

        assert not status(project.project_id)
        with pytest.raises(Conflict):
            status(other.project_id)
        service.desk.action(
            DeskRequest(op="allow_local", request=uuid4().hex, station_id=project.project_id)
        )
        assert status(project.project_id)
        assert service.inspect_workspace(folder).workspace_id != pick.workspace_id
    with TaskService(path) as service:
        assert service.save_project(request) == project
        service.delete_project(
            ProjectRef(project_id=project.project_id, station_id=project.station_id, revision=1)
        )
        assert service.list_projects(WorkspaceQuery()).projects == (other,)
        assert service.inspect_workspace(folder).label == "sample"
        assert readme.read_text() == "updated after choosing"
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT count(*) FROM project_search_access").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM project_roots").fetchone()[0] == 0


def test_shared_root_migration_keeps_projects_and_permissions_separate(tmp_path: Path) -> None:
    folder = tmp_path / "shared"
    folder.mkdir()
    path = tmp_path / "projects.sqlite3"

    def readable(service: TaskService, project_id: str) -> bool:
        return service.desk.action(
            DeskRequest(op="search_status", request=uuid4().hex, station_id=project_id)
        ).readable

    with TaskService(path) as service:
        pick = service.inspect_workspace(folder)
        first_request = create().model_copy(update={"folder_selection": pick.workspace_id})
        first = service.save_project(first_request)
        service.desk.action(
            DeskRequest(op="allow_local", request=uuid4().hex, station_id=first.project_id)
        )

    with sqlite3.connect(path) as db:
        db.executescript("""
            ALTER TABLE project_roots RENAME TO new_roots;
            CREATE TABLE project_roots (
                project TEXT PRIMARY KEY, selection TEXT NOT NULL UNIQUE,
                identity TEXT NOT NULL UNIQUE, path TEXT NOT NULL UNIQUE, label TEXT NOT NULL);
            INSERT INTO project_roots SELECT * FROM new_roots;
            DROP TABLE new_roots;
            PRAGMA user_version=6;
        """)

    with TaskService(path) as service:
        assert service.save_project(first_request) == first
        assert readable(service, first.project_id)
        second_pick = service.inspect_workspace(folder)
        assert second_pick.workspace_id != pick.workspace_id
        with pytest.raises(Conflict):
            service.save_project(
                create().model_copy(update={"folder_selection": pick.workspace_id})
            )
        second_request = create().model_copy(update={"folder_selection": second_pick.workspace_id})
        second = service.save_project(second_request)
        assert second == service.save_project(second_request)
        assert second.folder_label == first.folder_label == "shared"
        assert first.station_id != second.station_id
        assert first.main_conversation_id != second.main_conversation_id
        assert not readable(service, second.project_id)
        with pytest.raises(PlanConflict):
            service.verify_conversation(first.main_conversation_id, second)
        service.desk.action(
            DeskRequest(op="allow_local", request=uuid4().hex, station_id=second.project_id)
        )
        service.desk.action(
            DeskRequest(op="stop_search", request=uuid4().hex, station_id=first.project_id)
        )
        assert not readable(service, first.project_id)
        assert readable(service, second.project_id)

    with TaskService(path) as service:
        assert service.save_project(second_request) == second
        assert not readable(service, first.project_id)
        assert readable(service, second.project_id)
        service.delete_project(
            ProjectRef(project_id=first.project_id, station_id=first.station_id, revision=1)
        )
        assert service.list_projects(WorkspaceQuery()).projects == (second,)
        assert readable(service, second.project_id)
    (snapshot,) = tmp_path.glob("projects.sqlite3.v6.*.bak")
    with sqlite3.connect(snapshot) as original:
        assert original.execute("PRAGMA user_version").fetchone()[0] == 6
        assert original.execute("SELECT project FROM project_roots").fetchall() == [
            (first.project_id,)
        ]
    with sqlite3.connect(path) as upgraded:
        assert upgraded.execute("PRAGMA user_version").fetchone()[0] == 7
        assert upgraded.execute("SELECT project FROM project_roots").fetchall() == [
            (second.project_id,)
        ]


def test_shared_root_rejects_replaced_and_moved_folders(tmp_path: Path) -> None:
    folder = tmp_path / "shared"
    folder.mkdir()
    with TaskService(tmp_path / "db") as service:
        pick = service.inspect_workspace(folder)
        service.save_project(create().model_copy(update={"folder_selection": pick.workspace_id}))
        moved = folder.rename(tmp_path / "moved")
        folder.mkdir()
        for candidate in (moved, folder):
            with pytest.raises(Conflict):
                service.inspect_workspace(candidate)


def test_invalid_v6_root_rolls_back_migration(tmp_path: Path) -> None:
    path = tmp_path / "db"
    with TaskService(path):
        pass
    with sqlite3.connect(path) as db:
        db.executescript("""
            DROP TABLE project_roots;
            CREATE TABLE project_roots (
                project TEXT PRIMARY KEY, selection TEXT NOT NULL UNIQUE,
                identity TEXT NOT NULL UNIQUE, path TEXT NOT NULL UNIQUE, label TEXT NOT NULL);
            INSERT INTO project_roots VALUES (NULL, 'a', '1:2', 'demo', 'demo');
            PRAGMA user_version=6;
        """)
    with pytest.raises(sqlite3.IntegrityError):
        TaskService(path)
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 6
        assert db.execute("SELECT count(*) FROM project_roots").fetchone()[0] == 1
        assert not db.execute("PRAGMA table_info(project_roots_v7)").fetchall()
