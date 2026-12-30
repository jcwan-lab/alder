"""Test Gemini through the Sidecar boundary without external calls or stored credentials."""

import json
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from langchain_core.messages import HumanMessage
from pydantic import SecretStr

from alder.contracts.memory import MemoryBinding, MemoryQuery
from alder.contracts.model_options import Effort, OutputLimit, Selection
from alder.contracts.projects import ProjectProfile, ProjectSave
from alder.contracts.settings import GeminiModel
from alder.contracts.workspaces import WorkspaceProfile, WorkspaceSave
from alder.models.local_chat import LocalChat, ModelUnavailable
from apps.sidecar.__main__ import dispatch
from apps.sidecar.protocol import Failure, Reply
from apps.sidecar.schemas.conversations import Answer, Connected, SendMessage
from apps.sidecar.services.conversations import Conversations
from apps.sidecar.services.tasks import TaskService

BASE = "https://generativelanguage.googleapis.com/v1beta/openai"


@pytest.mark.parametrize("limit", [None, "unlimited"])
def test_gemini_4_stream_preserves_selection_on_thought_fallback(
    monkeypatch: pytest.MonkeyPatch,
    limit: OutputLimit | None,
) -> None:
    config = GeminiModel(
        provider="Gemini",
        endpoint=BASE,
        model="gemini-3.1-flash-lite",
        api_key=SecretStr(uuid4().hex),
    )
    choice = Selection(revision=uuid4().hex, model="gemini-helium", effort="minimal")
    requests: list[httpx.Request] = []

    def respond(transport: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        requests.append(req)
        if len(requests) == 1:
            return httpx.Response(400)
        event = {"choices": [{"delta": {"content": "OK"}, "finish_reason": "stop"}]}
        return httpx.Response(
            200,
            headers={"Content-Type": "text/event-stream"},
            stream=httpx.ByteStream(f"data: {json.dumps(event)}\n\ndata: [DONE]\n\n".encode()),
        )

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", respond)
    model = LocalChat(server=config)
    chunks: list[str] = []
    try:
        model.stream_complete(
            [HumanMessage(content="Hello")], choice, output_limit=limit, on_delta=chunks.append
        )
    finally:
        model.close()
    assert "".join(chunks) == "OK"
    first, retry = (json.loads(req.content) for req in requests)
    assert first.pop("extra_body") == {"google": {"thinking_config": {"include_thoughts": True}}}
    assert retry == first and retry["model"] == choice.model
    if limit == "unlimited":
        assert "max_tokens" not in retry and "max_completion_tokens" not in retry
    else:
        assert retry["max_tokens"] == 4096
    assert retry["reasoning_effort"] == "minimal" and "google" not in retry


@pytest.mark.parametrize(
    ("name", "effort"), [("gemini-3.1-flash-lite", "medium"), ("gemini-helium", "minimal")]
)
@pytest.mark.parametrize("status", [200, 400])
def test_gemini_single_call_skips_optional_thought_extension(
    monkeypatch: pytest.MonkeyPatch, name: str, effort: Effort, status: int
) -> None:
    config = GeminiModel(
        provider="Gemini",
        endpoint=BASE,
        model="gemini-3.1-flash-lite",
        api_key=SecretStr(uuid4().hex),
    )
    choice = Selection(revision=uuid4().hex, model=name, effort=effort)
    requests: list[httpx.Request] = []

    def respond(transport: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        requests.append(req)
        event = {"choices": [{"delta": {"content": "OK"}, "finish_reason": "stop"}]}
        return httpx.Response(
            status,
            headers={"Content-Type": "text/event-stream"},
            stream=httpx.ByteStream(f"data: {json.dumps(event)}\n\ndata: [DONE]\n\n".encode()),
        )

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", respond)
    model = LocalChat(server=config)
    messages = [HumanMessage(content="Draft")]
    chunks: list[str] = []
    try:
        if status == 400:
            with pytest.raises(ModelUnavailable):
                model.stream_complete(
                    messages, choice, on_delta=chunks.append, allow_thought_retry=False
                )
            assert not chunks
        else:
            text, receipt = model.stream_complete(
                messages, choice, on_delta=chunks.append, allow_thought_retry=False
            )
            assert text == "".join(chunks) == "OK"
            assert receipt and receipt.model == name and receipt.effort == effort
    finally:
        model.close()
    assert len(requests) == 1
    body = json.loads(requests[0].content)
    assert body["model"] == name and body["reasoning_effort"] == effort
    assert "google" not in body and "extra_body" not in body


def probe(chats: Conversations, **changes: object) -> Reply | Failure:
    payload = {
        "provider": "Gemini",
        "endpoint": BASE,
        "model": "gemini-3.1-flash-lite",
        "api_key": uuid4().hex,
        **changes,
    }
    return dispatch(
        json.dumps(
            {"protocol": 1, "id": 8, "command": "test_connection", "payload": payload}
        ).encode(),
        chats,
    )


@pytest.mark.parametrize(
    "bad",
    [
        {"endpoint": "http://localhost:8000/v1"},
        {"endpoint": BASE + "/extra"},
        {"endpoint": BASE + "?other"},
        {"provider": "Ollama"},
        {"provider": None},
        {"model": "local"},
        {"model": "gemini-../test"},
        {"api_key": None},
        {"api_key": ""},
        {"api_key": "bad\nheader"},
    ],
)
def test_gemini_rejects_invalid_configuration(
    bad: dict[str, object], monkeypatch: pytest.MonkeyPatch
) -> None:
    def unexpected(transport: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        pytest.fail("invalid request reached the transport")

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", unexpected)
    assert probe(Conversations(), **bad) == Failure(id=8, error="invalid_request")


def test_gemini_chat_and_probe(monkeypatch: pytest.MonkeyPatch) -> None:
    key = uuid4().hex
    config = GeminiModel.model_validate(
        {"provider": "Gemini", "endpoint": BASE, "model": "gemini-3.1-flash-lite", "api_key": key}
    )
    assert key not in repr(config) and key not in config.model_dump_json()
    requests: list[str] = []

    def respond(transport: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        assert req.method == "POST" and str(req.url) == BASE + "/chat/completions"
        assert req.headers["authorization"] == "Bearer " + key and key.encode() not in req.content
        data = json.loads(req.content)
        assert data["model"] == config.model and data["stream"] is False and "tools" not in data
        requests.append(data["messages"][-1]["content"])
        body = json.dumps(
            {
                "choices": [
                    {"message": {"role": "assistant", "content": "OK"}, "finish_reason": "stop"}
                ]
            }
        ).encode()
        return httpx.Response(200, stream=httpx.ByteStream(body))

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", respond)
    chats = Conversations()
    result = probe(chats, api_key=key)
    assert isinstance(result, Reply) and isinstance(result.result, Connected)
    msg = SendMessage(
        session=result.result.session, conversation_id=uuid4().hex, turn=1, text="Hello"
    )
    assert isinstance(chats.send(msg), Answer)
    assert requests == ["Reply OK.", "Hello"]
    chats.disconnect()


@pytest.mark.parametrize("code", [302, 401, 429])
def test_gemini_failures_never_follow_or_echo(code: int, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def reject(transport: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        calls.append(str(req.url))
        return httpx.Response(
            code,
            headers={"Location": "https://example.invalid"},
            stream=httpx.ByteStream(b"private detail"),
        )

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", reject)
    assert probe(Conversations()) == Failure(id=8, error="model_unavailable")
    assert calls == [BASE + "/chat/completions"]


def test_gemini_memory_is_a_separate_request(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    text = "每星期发两篇"
    key = uuid4().hex
    calls: list[str] = []

    def respond(transport: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        assert str(req.url) == BASE + "/chat/completions"
        assert req.headers["authorization"] == "Bearer " + key
        messages = json.loads(req.content)["messages"]
        calls.append(messages[-1]["content"])
        content = "OK"
        if len(calls) == 3:
            assert [m["role"] for m in messages] == ["system", "user"]
            assert json.loads(calls[-1]) == {"text": text, "priors": []}
            content = json.dumps(
                {
                    "items": [
                        {
                            "field": "objective",
                            "intent": "lasting",
                            "quote": text,
                            "prior_ref": None,
                            "relation": "new",
                        }
                    ]
                }
            )
        body = json.dumps(
            {
                "choices": [
                    {"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}
                ]
            }
        ).encode()
        return httpx.Response(200, stream=httpx.ByteStream(body))

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", respond)
    chats = Conversations()
    reply = probe(chats, api_key=key)
    assert isinstance(reply, Reply) and isinstance(reply.result, Connected)
    with TaskService(tmp_path / "db") as tasks:
        folder = tmp_path / "station"
        folder.mkdir()
        station = tasks.save_workspace(
            WorkspaceSave(
                workspace_id=tasks.inspect_workspace(folder).workspace_id,
                editing=False,
                profile=WorkspaceProfile(name="Station", template="creator"),
            )
        )
        project = tasks.save_project(
            ProjectSave(
                station_id=station.workspace_id,
                request_id=uuid4().hex,
                profile=ProjectProfile(
                    name="Project", template="creator", background="private background"
                ),
            )
        )
        binding = MemoryBinding(
            station_id=project.station_id,
            project_id=project.project_id,
            revision=project.revision,
            mode="model",
        )
        message = SendMessage(
            session=reply.result.session,
            conversation_id=uuid4().hex,
            turn=1,
            text=text,
            memory=binding,
        )
        chats.send(message, tasks)
        assert calls == ["Reply OK.", text]
        result = chats.suggest(
            MemoryQuery(
                station_id=project.station_id,
                project_id=project.project_id,
                revision=project.revision,
                session=message.session,
                turn=1,
                conversation_id=message.conversation_id,
                request_id=uuid4().hex,
            ),
            tasks,
        )
        assert result.engine == "model" and result.items[0].quote == text
        assert len(calls) == 3
    chats.disconnect()
