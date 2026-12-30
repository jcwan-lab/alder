"""Use real stdio, isolated process and a temporary working directory."""

import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from apps.sidecar.__main__ import dispatch, serve
from apps.sidecar.protocol import MAX_FRAME, Failure, Health, Reply

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize(
    "frame",
    [
        b"not-json",
        b"\xff",
        b"{}",
        b"[]",
        b'{"protocol":1,"id":0,"command":"health"}',
        b'{"protocol":true,"id":1,"command":"health"}',
        b'{"protocol":2,"id":1,"command":"health"}',
        b'{"protocol":1,"id":"1","command":"health"}',
        b'{"protocol":1,"id":1,"command":"run"}',
        b'{"protocol":1,"id":1,"command":"project_artifacts","payload":{"op":"list"}}',
        b'{"protocol":1,"id":1,"command":"health","path":"private"}',
    ],
)
def test_refuse_unknown_input(frame: bytes) -> None:
    reply = dispatch(frame)
    assert isinstance(reply, Failure)
    assert reply.error == "invalid_request"
    assert "private" not in reply.model_dump_json()


def test_bound_frames_and_stop() -> None:
    writer = io.BytesIO()
    serve(io.BytesIO(b"a" * MAX_FRAME + b"\n{}\n"), writer)
    assert Failure.model_validate_json(writer.getvalue()).error == "frame_too_large"


def test_pipe_lifecycle(tmp_path: Path) -> None:
    request = b'{"protocol":1,"id":5,"command":"health"}\n'
    process = subprocess.run(
        [sys.executable, "-m", "apps.sidecar"],
        cwd=tmp_path,
        env={**os.environ, "PYTHONPATH": str(ROOT), "PYTHONDONTWRITEBYTECODE": "1"},
        input=request + b"invalid\n" + request.replace(b"5", b"6"),
        capture_output=True,
        timeout=10,
        check=True,
    )
    first, error, last = process.stdout.splitlines()
    reply = Reply.model_validate_json(first)
    assert reply.id == 5 and isinstance(reply.result, Health)
    assert reply.result.database_backend == "sqlite"
    assert Failure.model_validate_json(error).id is None
    assert Reply.model_validate_json(last).id == 6
    assert list(tmp_path.iterdir()) == []
    assert not process.stderr


def test_desktop_versions_and_transport() -> None:
    import tomllib

    from apps.sidecar.protocol import Health

    native = ROOT / "apps/web/src-tauri"
    version = Health().version
    for path in (ROOT / "pyproject.toml", native / "Cargo.toml"):
        data = tomllib.loads(path.read_text())
        assert (data.get("project") or data["package"])["version"] == version
    assert json.loads((ROOT / "apps/web/package.json").read_text())["version"] == version
    config = json.loads((native / "tauri.conf.json").read_text())
    assert config["version"] == version
    assert config["bundle"]["externalBin"] == ["binaries/alder-sidecar"]
    assert config["build"]["frontendDist"] == "../dist"
    source = "".join((native / "src/main.rs").read_text().split())
    assert source.count("generate_handler![") == 1
    assert (
        "generate_handler![health,desktop_store::load_desktop,desktop_store::save_desktop,inspect_sample,choose_folder_label,"
        "test_connection,profiles::restore_connection,list_models,send_message,coordinate,"
        "feishu_personal::personal_feishu,feishu_personal::sources::personal_sources,feishu_personal::polling::feishu_polling,"
        "work_sessions,disconnect_model,start_run,get_run,list_runs,subscribe_run,get_artifact_page,pause_run,resume_run,cancel_run,"
        "desk_action,inspect_workspace,discard_workspace,delete_workspace,save_workspace,list_workspaces,"
        "save_project,delete_project,list_projects,suggest_memory,preview_memory,resolve_memory,"
        "list_preferences,save_preference,update_preference,forget_preference,set_memory_enabled,"
        "authorize_root,start_file_run,get_file_run,subscribe_file_run,resolve_decision,"
        "revise_plan,approve_plan,rollback_run,revoke_root,list_conversations,get_conversation,rename_conversation,delete_conversation,get_model_profile,list_model_profiles,import_model_profile,set_model_effort,forget_model_profile]"
        in source
    )


def test_inspection_is_limited_to_synthetic_data(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.sidecar.protocol import SampleReport

    monkeypatch.setattr("tempfile.tempdir", str(tmp_path))
    request = b'{"protocol":1,"id":9,"command":"inspect_sample"}'
    for extra in (b',"root":"/"', b',"files":[]', b',"goal":"change"', b',"approve":true'):
        assert isinstance(dispatch(request[:-1] + extra + b"}"), Failure)
    reply = dispatch(request)
    assert isinstance(reply, Reply) and isinstance(reply.result, SampleReport)
    assert reply.id == 9 and reply.result.steps == 6
    assert len(reply.model_dump_json().encode()) + 1 <= MAX_FRAME
    assert [f.name for f in reply.result.files if f.duplicate] == ["scan_02_copy.pdf"]
    assert "Railway" in reply.result.files[0].evidence
    assert not list(tmp_path.iterdir())


def test_routing_header_covers_all_protocol_commands() -> None:
    from typing import get_args

    from apps.sidecar.protocol import (
        CatalogRequest,
        ConnectRequest,
        MessageRequest,
        RoutingHeader,
        SimpleRequest,
        TaskRequest,
    )

    routed = set(get_args(RoutingHeader.model_fields["command"].annotation))
    all_models = (
        SimpleRequest,
        ConnectRequest,
        CatalogRequest,
        MessageRequest,
        *get_args(TaskRequest),
    )
    declared: set[str] = set()
    for model in all_models:
        declared.update(get_args(model.model_fields["command"].annotation))
    assert declared == routed
    for command in ("health", "inspect_sample", "disconnect_model", "test_connection"):
        bad = f'{{"protocol":1,"id":42,"command":"{command}","extra":true}}'.encode()
        assert dispatch(bad) == Failure(id=42, error="invalid_request")
