"""The desktop receives a fixed error code. Local diagnostics contain no payloads."""

import json
from pathlib import Path

import httpx
import pytest
import test_project_tools as scenarios
from pydantic import ValidationError
from test_project_tools import Scenario, key
from test_tool_gateway import chunk

from alder.contracts.desk import Review
from alder.contracts.memory import MemoryBinding
from alder.contracts.tool_calling import Stop
from alder.models.local_chat import ModelRequestFailed, ModelUnavailable
from apps.sidecar.__main__ import _handle
from apps.sidecar.protocol import Failure, MessageRequest
from apps.sidecar.schemas.conversations import ChatError, SendMessage
from apps.sidecar.services.chat_errors import chat_error
from apps.sidecar.services.project_chat import ProjectTurnUnavailable, ToolAttempt, TurnFailure
from apps.sidecar.services.task_session import TaskSession

model_name = scenarios.model_name
project = scenarios.sim


@pytest.mark.parametrize(
    "case,expected",
    [
        ("invalid", ChatError.DECISION),
        ("arguments", ChatError.TOOL),
        ("summary", ChatError.SUMMARY),
        ("auth", ChatError.AUTH),
        ("quota", ChatError.RATE),
        ("timeout", ChatError.TIMEOUT),
    ],
)
def test_stream_errors_reach_ipc(
    project: Scenario,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    case: str,
    expected: ChatError,
) -> None:
    monkeypatch.setenv("ALDER_APP_DATA", str(tmp_path))
    tasks = TaskSession()
    monkeypatch.setattr(tasks, "open", lambda: project.tasks)
    requests = 0

    async def respond(_: httpx.AsyncHTTPTransport, req: httpx.Request) -> httpx.Response:
        nonlocal requests
        requests += 1
        if case == "timeout":
            raise httpx.ReadTimeout("sensitive")
        if case in ("auth", "quota"):
            return httpx.Response(401 if case == "auth" else 429, content="sensitive")
        body = b"data: sensitive\n\n"
        if case in ("arguments", "summary") and requests == 1:
            arguments = {"page": 42} if case == "arguments" else {}
            call = scenarios.call("list_workspace_files", **arguments)
            body = f"data: {json.dumps(chunk({'tool_calls': [call]}, 'stop'))}\n\n".encode()
        return httpx.Response(
            200, headers={"Content-Type": "text/event-stream"}, stream=httpx.ByteStream(body)
        )

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", respond)
    request = MessageRequest(
        id=1,
        protocol=1,
        command="send_message",
        payload=SendMessage(
            memory=MemoryBinding(**project.ref.model_dump(), mode="rules"),
            session=project.session,
            conversation_id=key(),
            turn=1,
            text="sensitive",
            review=Review(
                project_tools="zh",
                epoch=project.tasks.desk.epoch(),
                model=project.model.model,
                endpoint=project.model.endpoint,
                project=project.ref,
                auto_grant=project.grant,
            ),
        ),
    )
    reply = _handle(request, project.chat, tasks, on_delta=lambda _: None)
    assert reply == Failure(id=1, error=expected)
    assert requests == (2 if case == "summary" else 1)
    log = (tmp_path / "chat-errors.jsonl").read_text()
    row = json.loads(log)
    assert row["requests"] == requests and row["error"] == expected
    assert row["attempts"] == int(case in ("arguments", "summary"))
    assert row["http"] == {"auth": 401, "quota": 429}.get(case)
    for secret in (
        "sensitive",
        project.model.api_key.get_secret_value(),
        project.session,
        str(tmp_path),
        "main.py",
        "list_workspace_files",
    ):
        assert secret not in log + reply.model_dump_json()


def test_log_is_bounded_and_never_follows_links(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ALDER_APP_DATA", str(tmp_path))
    log = tmp_path / "chat-errors.jsonl"
    log.write_bytes(b"X" * 65536)
    failure = TurnFailure(Stop.UNAVAILABLE, 1, (ToolAttempt(1, "sensitive"),))
    assert chat_error(ProjectTurnUnavailable(failure)) == ChatError.LOOKUP
    assert "sensitive" not in log.read_text() and log.stat().st_size < 1024
    target = tmp_path / "target"
    log.rename(target)
    original = target.read_bytes()
    log.symlink_to(target)
    assert chat_error(ModelRequestFailed(503)) == ChatError.SERVICE
    assert chat_error(ModelUnavailable()) == ChatError.RESPONSE
    assert target.read_bytes() == original
    with pytest.raises(ValidationError):
        Failure.model_validate({"id": 1, "error": "provider raw body"})
