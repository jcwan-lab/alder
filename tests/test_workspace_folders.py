"""All workspace checks run against synthetic directories and isolated SQLite files."""

import json
import os
from pathlib import Path

import pytest
from pydantic import ValidationError

from alder.contracts.workspaces import (
    SourceState,
    WorkspaceProfile,
    WorkspaceQuery,
    WorkspaceRef,
    WorkspaceSave,
)
from apps.sidecar.__main__ import dispatch
from apps.sidecar.protocol import Failure
from apps.sidecar.services.tasks import Conflict, TaskService

PROFILE = WorkspaceProfile(name="Studio", template="creator", objective="Plan the next study")


def save(key: str) -> WorkspaceSave:
    return WorkspaceSave(workspace_id=key, profile=PROFILE, editing=False)


def test_workspace_confirm_restart_without_reloading_files(tmp_path: Path) -> None:
    root = tmp_path / "Studio"
    root.mkdir()
    (root / "README.md").write_text("Example test@example.invalid " + "x" * 500)
    (root / "AGENTS.md").write_text("api_key: synthetic")
    (root / "BACKGROUND.md").write_text("Audience: students")
    (root / ".hidden").write_text("never inspect me")
    db = tmp_path / "local.sqlite3"
    with TaskService(db) as svc:
        preview = svc.inspect_workspace(root)
        assert not svc.list_workspaces(WorkspaceQuery()).workspaces
        intro, guide, background = preview.sources
        assert intro.truncated and intro.redactions and "EMAIL" in intro.excerpt
        assert "test@example.invalid" not in preview.model_dump_json()
        assert guide.state == SourceState.SKIPPED and not guide.excerpt
        assert background.excerpt == "Audience: students"
        assert str(root) not in preview.model_dump_json()
        request = save(preview.workspace_id)
        result = svc.save_workspace(request)
        assert svc.save_workspace(request) == result
        # The chooser can reuse a folder for a project. Legacy workspaces remain unique.
        second = svc.inspect_workspace(root)
        with pytest.raises(Conflict):
            svc.save_workspace(save(second.workspace_id))
        with pytest.raises(Conflict):
            svc.save_workspace(save("0" * 32))
    assert b"Audience: students" not in db.read_bytes()
    assert "test@example.invalid" in (root / "README.md").read_text()
    root.rename(tmp_path / "moved")
    with TaskService(db) as svc:
        assert svc.list_workspaces(WorkspaceQuery()).workspaces == (result,)
        edited = svc.save_workspace(
            WorkspaceSave(
                workspace_id=result.workspace_id,
                editing=True,
                profile=WorkspaceProfile(name="New", template="creator"),
            )
        )
        assert edited.profile.name == "New" and edited.label == "Studio"


def test_only_top_level_background_is_read_and_tracked(tmp_path: Path) -> None:
    root = tmp_path / "study"
    nested = root / "context"
    nested.mkdir(parents=True)
    legacy = nested / "background.md"
    legacy.write_text("Nested notes")
    with TaskService(tmp_path / "db") as svc:
        preview = svc.inspect_workspace(root)
        assert [item.document.value for item in preview.sources] == [
            "README.md",
            "AGENTS.md",
            "BACKGROUND.md",
        ]
        assert preview.sources[2].state == SourceState.MISSING
        assert "Nested notes" not in preview.model_dump_json()
        background = root / "BACKGROUND.md"
        background.write_text("New notes")
        with pytest.raises(Conflict):
            svc.save_workspace(save(preview.workspace_id))
        updated = svc.inspect_workspace(root)
        assert updated.sources[2].excerpt == "New notes"
        legacy.write_text("Changed elsewhere")
        svc.save_workspace(save(updated.workspace_id))
        assert background.read_text() == "New notes"
        assert legacy.read_text() == "Changed elsewhere"


def test_workspace_unsafe_paths_missing_files_and_stale_selection(tmp_path: Path) -> None:
    root = tmp_path / "empty"
    root.mkdir()
    private = tmp_path / "private"
    private.write_text("unrelated")
    (root / "README.md").symlink_to(private)
    os.link(private, root / "AGENTS.md")
    (root / "BACKGROUND.md").symlink_to(private)
    with TaskService(tmp_path / "db") as svc:
        preview = svc.inspect_workspace(root)
        assert all(item.state == SourceState.SKIPPED for item in preview.sources)
        assert "unrelated" not in preview.model_dump_json()
        svc.discard_workspace(WorkspaceRef(workspace_id=preview.workspace_id))
        with pytest.raises(Conflict):
            svc.save_workspace(save(preview.workspace_id))
        clean = tmp_path / "new"
        clean.mkdir()
        pick = svc.inspect_workspace(clean)
        assert all(item.state == SourceState.MISSING for item in pick.sources)
        (clean / "README.md").write_text("changed")
        with pytest.raises(Conflict):
            svc.save_workspace(save(pick.workspace_id))
        (clean / "README.md").write_bytes(b"X" * 65537)
        second = svc.inspect_workspace(clean)
        assert second.sources[0].state == SourceState.SKIPPED
        clean.rename(tmp_path / "old")
        clean.mkdir()
        with pytest.raises(Conflict):
            svc.save_workspace(save(second.workspace_id))
        assert not svc.list_workspaces(WorkspaceQuery()).workspaces


def test_workspace_expiry_paging_and_duplicate_names(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "db") as svc:
        for i in range(3):
            root = tmp_path / str(i) / "same"
            root.mkdir(parents=True)
            svc.save_workspace(save(svc.inspect_workspace(root).workspace_id))
            assert not list(root.iterdir())
        first = svc.list_workspaces(WorkspaceQuery())
        assert first.next_after and len(first.workspaces) == 2
        second = svc.list_workspaces(WorkspaceQuery(after=first.next_after))
        assert not second.next_after and len(second.workspaces) == 1
        root = tmp_path / "expired"
        root.mkdir()
        preview = svc.inspect_workspace(root)
        monkeypatch.setattr("apps.sidecar.services.workspaces.monotonic", lambda: float("inf"))
        with pytest.raises(Conflict):
            svc.save_workspace(save(preview.workspace_id))


def test_workspace_profile_boundary() -> None:
    for invalid in (
        {"name": "  "},
        {"interests": [1, 1]},
        {"interests": [3]},
        {"path": "/"},
        {"guide": "x" * 361},
        {"template": "undefined"},
    ):
        with pytest.raises(ValidationError):
            WorkspaceProfile.model_validate({**PROFILE.model_dump(), **invalid})
    request = {
        "id": 1,
        "protocol": 1,
        "command": "save_workspace",
        "payload": {"path": "/", "profile": {"name": "test"}},
    }
    assert isinstance(dispatch(json.dumps(request).encode()), Failure)
