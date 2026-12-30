"""Offline checks for the opt-in macOS verifier. Never use credentials or a network."""

import hashlib
import json
from io import StringIO
from unittest.mock import Mock

import pytest
from pydantic import SecretStr, ValidationError

from dev import verify_gemini as launcher


def bound() -> list[int]:
    value = json.dumps(launcher.DESTINATION, separators=(",", ":")).encode()
    return list(hashlib.sha256(value).digest())


@pytest.mark.parametrize("binding", [[], [0] * 31, [256] * 32, [True] * 32, ["1"] * 32])
def test_invalid_binding_schema(binding: list[object]) -> None:
    with pytest.raises(ValidationError):
        launcher.Credential.model_validate({"binding": binding, "api_key": "sample"})


@pytest.mark.parametrize("key", ["", "line\nbreak", "a b", "a" * 2049])
def test_invalid_key(key: str) -> None:
    with pytest.raises(ValueError):
        launcher.Credential.model_validate({"binding": bound(), "api_key": key}).validated_key()


def test_read_is_bound_to_destination(monkeypatch: pytest.MonkeyPatch) -> None:
    read = Mock(return_value=json.dumps({"binding": bound(), "api_key": "synthetic"}).encode())
    monkeypatch.setattr(launcher.subprocess, "check_output", read)
    secret = launcher.load_key(scoped=False)
    assert "synthetic" not in repr(secret)
    assert "app.alder.desktop.model" in read.call_args.args[0]
    read.return_value = json.dumps({"binding": [0] * 32, "api_key": "synthetic"}).encode()
    with pytest.raises(ValueError, match="destination"):
        launcher.load_key(scoped=True)
    assert "app.alder.desktop.model.Gemini" in read.call_args.args[0]


def test_session_reuses_key_and_only_starts_fixed_workers(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    terminal = StringIO("arbitrary\nfollow\ncheck\ndelivery\nquit\n")
    monkeypatch.setattr(terminal, "isatty", lambda: True)
    monkeypatch.setattr(launcher.sys, "stdin", terminal)
    monkeypatch.setattr(launcher.sys, "platform", "darwin")
    monkeypatch.setattr(launcher.sys, "argv", ["verify_gemini.py"])
    monkeypatch.setattr(launcher.select, "select", lambda *_: ([terminal], [], []))
    load = Mock(return_value=SecretStr("synthetic-secret"))
    monkeypatch.setattr(launcher, "load_key", load)
    worker = Mock(return_value=Mock(returncode=1))
    monkeypatch.setattr(launcher.subprocess, "run", worker)
    assert launcher.main() == 0
    load.assert_called_once_with(scoped=False)
    assert [c.args[0][-1] for c in worker.call_args_list] == ["follow", "check"]
    for c in worker.call_args_list:
        assert c.kwargs["input"] == b"synthetic-secret"
        assert "synthetic-secret" not in str(c.args) and "env" not in c.kwargs
        assert c.args[0][-2].endswith("/dev/gemini_replay.py")
    assert "synthetic-secret" not in capsys.readouterr().out
    monkeypatch.setattr(launcher.select, "select", lambda *_: ([], [], []))
    assert launcher.main() == 0 and worker.call_count == 2
    with pytest.raises(ValueError):
        launcher.run_suite(load.return_value, "extra")
