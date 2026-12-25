"""Only public model metadata can enter the SQL profile or cross profile IPC."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from alder.contracts.settings import ModelProfile, ProfileState
from apps.sidecar.__main__ import dispatch
from apps.sidecar.protocol import Failure, Reply
from apps.sidecar.services.task_session import TaskSession
from apps.sidecar.services.tasks import TaskService


def gemini() -> ModelProfile:
    return ModelProfile(
        provider="Gemini",
        endpoint="https://generativelanguage.googleapis.com/v1beta/openai",
        model="gemini-test",
        has_key=True,
        effort="low",
    )


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("api_key", "not-for-storage"),
        ("cloud_consent", True),
        ("fast", True),
        ("has_key", False),
        ("has_key", 1),
        ("model", "other"),
        ("endpoint", "http://localhost:11434"),
        ("effort", "unknown"),
        ("provider", "unknown"),
    ],
)
def test_model_metadata_boundary(field: str, value: str | bool | int) -> None:
    with pytest.raises(ValidationError):
        ModelProfile.model_validate({**gemini().model_dump(), field: value})


def test_profile_roundtrip_and_forget(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    saved = ProfileState(profile=gemini())
    with TaskService(path) as service:
        assert service.read_profile().profile is None
        assert service.write_profile(saved) == saved
    with TaskService(path) as service:
        assert service.read_profile() == saved
        assert service.read_profile() == saved
        service.write_profile(ProfileState(profile=None))
    with TaskService(path) as service:
        assert service.read_profile().profile is None
        item = ModelProfile(
            provider="Ollama", endpoint="http://localhost:11434", model="local", has_key=False
        )
        assert service.write_profile(ProfileState(profile=item)).profile == item


def test_reject_secret_before_opening_database(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ALDER_APP_DATA", str(tmp_path))
    session = TaskSession()
    try:
        body = {"protocol": 1, "id": 1, "command": "write_profile"}
        profile = gemini().model_dump()
        for invalid in (
            {},
            {"profile": {}},
            {"profile": {**profile, "api_key": "not-for-storage"}},
        ):
            frame = json.dumps({**body, "payload": invalid}).encode()
            assert dispatch(frame, tasks=session) == Failure(id=1, error="invalid_request")
        assert not list(tmp_path.iterdir())
        frame = json.dumps({**body, "payload": {"profile": profile}}).encode()
        reply = dispatch(frame, tasks=session)
        assert isinstance(reply, Reply) and reply.result == ProfileState(profile=gemini())
    finally:
        session.close()
    assert b"not-for-storage" not in (tmp_path / "tasks.sqlite3").read_bytes()


def test_provider_registry_survives_restart(tmp_path: Path) -> None:
    path = tmp_path / "model.sqlite3"
    primary = ModelProfile(
        provider="Ollama",
        endpoint="http://localhost:11434",
        model="alpha:7b",
        has_key=False,
        scoped=True,
    )
    saved = ProfileState(profile=primary, others=(gemini(),))
    with TaskService(path) as service:
        service.write_profile(ProfileState(profile=gemini()))
        assert service.write_profile(saved) == saved
    with TaskService(path) as service:
        assert service.read_profile() == saved
        assert service.write_profile(ProfileState(profile=gemini())).others == ()
    for p in (primary, None):
        with pytest.raises(ValidationError):
            ProfileState(profile=p, others=(primary,))
