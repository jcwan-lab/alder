"""Use real stdio, isolated process and a temporary working directory."""

import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from apps.sidecar.__main__ import dispatch, serve
from apps.sidecar.protocol import MAX_FRAME, Failure, Reply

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
    assert reply.id == 5 and reply.result.database_backend == "sqlite"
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
    assert (native / "src/main.rs").read_text().count("generate_handler![health]") == 1
