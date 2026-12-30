"""No credentials, network calls or billing needed for model selection tests."""

import json
from dataclasses import dataclass, field
from pathlib import Path
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from alder.contracts.model_options import Effort, ModelCatalog, ReplyTiming, Selection
from apps.sidecar.__main__ import dispatch
from apps.sidecar.protocol import Failure, Reply
from apps.sidecar.schemas.conversations import Answer, Connected
from apps.sidecar.services.conversations import Conversations

LITE = "gemini-3.1-flash-lite"
GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai"


@dataclass
class Server:
    key: str = field(default_factory=lambda: uuid4().hex)
    requests: list[httpx.Request] = field(default_factory=list)
    entries: list[str] = field(default_factory=lambda: [LITE, "gemini-2.5-flash"])
    status: int = 200

    def respond(self, req: httpx.Request) -> httpx.Response:
        self.requests.append(req)
        assert req.headers["authorization"] == f"Bearer {self.key}"
        assert self.key not in str(req.url) and self.key.encode() not in req.content
        if req.method == "GET":
            assert not req.content
            data = {"data": [{"id": model} for model in self.entries]}
        else:
            data = {
                "model": json.loads(req.content)["model"],
                "service_tier": "standard",
                "choices": [
                    {"finish_reason": "stop", "message": {"role": "assistant", "content": "OK"}}
                ],
            }
        return httpx.Response(self.status, stream=httpx.ByteStream(json.dumps(data).encode()))


def invoke(chats: Conversations, command: str, **payload: object) -> Reply | Failure:
    return dispatch(
        json.dumps({"protocol": 1, "id": 1, "command": command, "payload": payload}).encode(), chats
    )


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Server:
    remote = Server()
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", lambda _, req: remote.respond(req))
    return remote


def connect(
    chats: Conversations,
    server: Server,
    provider: str = "Gemini",
    endpoint: str = GEMINI,
    model: str = LITE,
) -> str:
    response = invoke(
        chats,
        "test_connection",
        provider=provider,
        endpoint=endpoint,
        model=model,
        api_key=server.key,
    )
    assert isinstance(response, Reply) and isinstance(response.result, Connected)
    return response.result.session


def discover(chats: Conversations, session: str) -> ModelCatalog:
    reply = invoke(chats, "list_models", session=session)
    assert isinstance(reply, Reply) and isinstance(reply.result, ModelCatalog)
    return reply.result


@pytest.mark.parametrize(
    ("name", "levels", "invalid"),
    [
        ("gemini-4-carbon", ("low", "medium", "high"), "xhigh"),
        ("gemini-4-neon", ("low", "medium", "high", "xhigh"), "minimal"),
        ("gemini-4-hydrogen", ("low", "medium", "high", "xhigh"), "off"),
        ("gemini-helium", ("minimal", "low", "medium", "high", "xhigh"), "max"),
    ],
)
def test_gemini_4_discovery_and_selection(
    server: Server, name: str, levels: tuple[Effort, ...], invalid: Effort
) -> None:
    chats = Conversations()
    session = connect(chats, server)
    server.entries = [
        "models/" + name,
        name,
        "gemini-4-live",
        "gemini-4-live-translate",
        "gemini-4-carbon-image",
        "gemini-4-argon",
        "gemini-4-unknown",
    ]
    catalog = discover(chats, session)
    (entry,) = catalog.models
    assert entry.model == name and entry.efforts == levels and not entry.fast
    args = {"session": session, "conversation_id": uuid4().hex, "text": "q", "turn": 1}
    choice = Selection(revision=catalog.revision, model=name, effort=invalid)
    assert invoke(chats, "send_message", **args, selection=choice.model_dump()) == Failure(
        id=1, error="selection_invalid"
    )
    assert len(server.requests) == 2
    choice = Selection(revision=catalog.revision, model=name, effort=levels[-1])
    reply = invoke(chats, "send_message", **args, selection=choice.model_dump())
    assert isinstance(reply, Reply) and isinstance(reply.result, Answer)
    sent = json.loads(server.requests[-1].content)
    assert sent["model"] == name and sent["reasoning_effort"] == levels[-1]
    assert "service_tier" not in sent


def test_gemini_switch_isolated_history_and_receipts(server: Server) -> None:
    chats = Conversations()
    session = connect(chats, server)
    server.entries.extend(
        ["models/" + LITE, "gemini-2.5-flash-image", "gemini-embedding-001", "evil"]
    )
    catalog = discover(chats, session)
    assert str(server.requests[-1].url) == GEMINI + "/models"
    assert [m.model for m in catalog.models] == [LITE, "gemini-2.5-flash"]
    assert catalog.models[0].efforts == ("minimal", "low", "medium", "high")
    a = uuid4().hex
    first = Selection(
        revision=catalog.revision, model=LITE, effort="medium", fast=True, confirmed_model=LITE
    )
    msg = {
        "session": session,
        "conversation_id": a,
        "turn": 1,
        "text": "first",
        "selection": first.model_dump(),
    }
    reply = invoke(chats, "send_message", **msg)
    assert isinstance(reply, Reply) and isinstance(reply.result, Answer)
    assert reply.result.receipt and reply.result.receipt.actual == "standard"
    assert invoke(chats, "send_message", **msg) == reply and len(server.requests) == 3
    payload = json.loads(server.requests[-1].content)
    assert (payload["service_tier"], payload["reasoning_effort"]) == ("priority", "medium")
    second = Selection(revision=catalog.revision, model="gemini-2.5-flash")
    msg.update(turn=2, text="second", selection=second.model_dump())
    reply = invoke(chats, "send_message", **msg)
    assert isinstance(reply, Reply) and isinstance(reply.result, Answer)
    assert reply.result.receipt and reply.result.receipt.history_turns == 1
    payload = json.loads(server.requests[-1].content)
    assert payload["model"] == second.model and "service_tier" not in payload
    assert "reasoning_effort" not in payload
    assert [m["content"] for m in payload["messages"]] == ["first", "OK", "second"]
    for isolated in (False, True):
        invoke(
            chats,
            "send_message",
            session=session,
            conversation_id=uuid4().hex,
            turn=1,
            text="other",
            one_shot=isolated,
        )
        payload = json.loads(server.requests[-1].content)
        assert payload["model"] == LITE and len(payload["messages"]) == (2 if isolated else 1)
        assert "service_tier" not in payload and "reasoning_effort" not in payload


def test_stale_disallowed_and_invalid_options_never_sent(server: Server) -> None:
    chats = Conversations()
    session = connect(chats, server)
    catalog = discover(chats, session)
    args = {"session": session, "conversation_id": uuid4().hex, "text": "q", "turn": 1}
    for patch in (
        {"effort": "off"},
        {"model": "unknown"},
        {"revision": uuid4().hex},
        {"model": "gemini-2.5-flash", "fast": True, "confirmed_model": "gemini-2.5-flash"},
    ):
        selection = {"model": LITE, "revision": catalog.revision, **patch}
        assert invoke(chats, "send_message", **args, selection=selection) == Failure(
            id=1, error="selection_invalid"
        )
    for patch in (
        {"fast": True},
        {"confirmed_model": LITE},
        {"fast": 1},
        {"effort": "bad"},
        {"endpoint": "other"},
    ):
        with pytest.raises(ValidationError):
            Selection.model_validate({"model": LITE, "revision": catalog.revision, **patch})
    assert len(server.requests) == 2
    server.entries = []
    assert not discover(chats, session).models
    old = Selection(model=LITE, revision=catalog.revision).model_dump()
    assert invoke(chats, "send_message", **args, selection=old) == Failure(
        id=1, error="selection_invalid"
    )
    assert invoke(chats, "send_message", **args, selection=old, one_shot=True) == Failure(
        id=1, error="invalid_request"
    )
    chats.disconnect()
    assert invoke(chats, "list_models", session=session) == Failure(id=1, error="session_expired")
    assert len(server.requests) == 3


@pytest.mark.parametrize("status", [302, 401, 403, 429, 503])
def test_catalog_failure_does_not_retry_or_disclose_key(server: Server, status: int) -> None:
    chats = Conversations()
    session = connect(chats, server)
    server.status = status
    expected = (
        "catalog_denied"
        if status in (401, 403)
        else "catalog_limited"
        if status == 429
        else "model_unavailable"
    )
    assert invoke(chats, "list_models", session=session) == Failure(id=1, error=expected)
    assert len(server.requests) == 2


def test_expired_catalog_requires_refresh_before_sending(
    server: Server, monkeypatch: pytest.MonkeyPatch
) -> None:
    chats = Conversations()
    session = connect(chats, server)
    clock = 100.0
    monkeypatch.setattr("apps.sidecar.services.conversations.monotonic", lambda: clock)
    catalog = discover(chats, session)
    clock += catalog.ttl
    selection = Selection(model=LITE, revision=catalog.revision).model_dump()
    args = {"session": session, "conversation_id": uuid4().hex, "turn": 1, "text": "q"}
    assert invoke(chats, "send_message", **args, selection=selection) == Failure(
        id=1, error="selection_invalid"
    )
    assert len(server.requests) == 2
    selection["revision"] = discover(chats, session).revision
    assert isinstance(invoke(chats, "send_message", **args, selection=selection), Reply)
    assert len(server.requests) == 4


@pytest.mark.parametrize(("token", "pages"), [("https://invalid.example", 1), ("again", 2)])
def test_unsafe_or_repeated_pagination_aborts(
    server: Server, monkeypatch: pytest.MonkeyPatch, token: str, pages: int
) -> None:
    chats = Conversations()
    session = connect(chats, server)

    def repeat(_: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        server.requests.append(req)
        assert str(req.url).split("?")[0] == GEMINI + "/models"
        body = {"data": [{"id": LITE}], "nextPageToken": token}
        return httpx.Response(200, stream=httpx.ByteStream(json.dumps(body).encode()))

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", repeat)
    assert invoke(chats, "list_models", session=session) == Failure(id=1, error="model_unavailable")
    assert len(server.requests) == pages + 1


OPENAI = "https://api.openai.com/v1"
DEEP = "https://api.deepseek.com"
CLAUDE = "https://api.anthropic.com/v1"


@pytest.mark.parametrize(
    ("provider", "endpoint", "model", "effort", "fast"),
    [
        ("OpenAI", OPENAI, "gpt-5.4-mini", "xhigh", True),
        ("DeepSeek", DEEP, "deepseek-flash", "high", False),
        ("Claude", CLAUDE, "claude-opus-5-5", "medium", True),
    ],
)
def test_provider_protocols(
    monkeypatch: pytest.MonkeyPatch,
    server: Server,
    provider: str,
    endpoint: str,
    model: str,
    effort: str,
    fast: bool,
) -> None:
    claude = provider == "Claude"

    def handle(_: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        server.requests.append(req)
        assert server.key not in str(req.url) and server.key.encode() not in req.content
        if claude:
            assert "authorization" not in req.headers
            assert req.headers["x-api-key"] == server.key and req.headers["anthropic-version"]
        else:
            assert req.headers["authorization"] == "Bearer " + server.key
        data: dict[str, object]
        if req.method == "GET":
            assert str(req.url).split("?")[0] == endpoint + "/models" and not req.content
            if claude and "after_id" not in req.url.params:
                data = {
                    "data": [{"id": "claude-sonnet-4-6"}],
                    "has_more": True,
                    "last_id": "claude-sonnet-4-6",
                }
            else:
                if claude:
                    assert req.url.params["after_id"] == "claude-sonnet-4-6"
                data = {
                    "data": [
                        {
                            "id": model,
                            "effort": {"supported_levels": ["low", "high", "max"]},
                            "max_tokens": 64000,
                        },
                        {"id": "gpt-image-1"},
                        {"id": "embed-only"},
                    ]
                }
        elif claude:
            assert str(req.url) == endpoint + "/messages"
            data = {
                "role": "assistant",
                "stop_reason": "end_turn",
                "model": model,
                "usage": {"speed": "fast"},
                "content": [
                    {"type": "thinking", "thinking": "private"},
                    {"type": "text", "text": "OK"},
                ],
            }
        else:
            assert str(req.url) == endpoint + "/chat/completions"
            data = {
                "model": model,
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {
                            "role": "assistant",
                            "content": "OK",
                            "reasoning_content": "private",
                        },
                    }
                ],
            }
        return httpx.Response(200, stream=httpx.ByteStream(json.dumps(data).encode()))

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", handle)
    chats = Conversations()
    session = connect(chats, server, provider, endpoint, model)
    catalog = discover(chats, session)
    assert len(catalog.models) == (2 if claude else 1)
    assert catalog.models[-1].fast is fast
    choice = {
        "revision": catalog.revision,
        "model": model,
        "fast": fast,
        "effort": effort,
        "confirmed_model": model if fast else None,
    }
    reply = invoke(
        chats,
        "send_message",
        session=session,
        conversation_id=uuid4().hex,
        text="Question",
        turn=1,
        selection=choice,
    )
    assert isinstance(reply, Reply) and isinstance(reply.result, Answer)
    assert reply.result.text == "OK" and "private" not in reply.model_dump_json()
    assert reply.result.receipt and reply.result.receipt.actual == ("fast" if claude else None)
    sent = json.loads(server.requests[-1].content)
    assert sent["model"] == model
    if claude:
        assert "system" not in sent and sent["messages"] == [
            {"role": "user", "content": "Question"}
        ]
        assert sent["output_config"] == {"effort": "medium"} and sent["speed"] == "fast"
        assert "service_tier" not in sent and "reasoning_effort" not in sent
    elif provider == "DeepSeek":
        assert sent["thinking"] == {"type": "enabled"} and "service_tier" not in sent
        assert sent["reasoning_effort"] == "high" and "medium" not in catalog.models[0].efforts
    else:
        assert sent["max_completion_tokens"] and "max_tokens" not in sent
        assert sent["service_tier"] == "priority" and sent["reasoning_effort"] == "xhigh"
        assert not sent["store"]

    response = invoke(
        chats,
        "send_message",
        session=session,
        conversation_id=uuid4().hex,
        text="Uncapped",
        turn=1,
        selection=choice,
        max_tokens="unlimited",
    )
    assert isinstance(response, Reply) and isinstance(response.result, Answer)
    sent = json.loads(server.requests[-1].content)
    assert "max_completion_tokens" not in sent
    if claude:
        assert sent["max_tokens"] == 64000
    else:
        assert "max_tokens" not in sent


def test_gemini_unlimited_omits_field_even_with_thinking(server: Server) -> None:
    chats = Conversations()
    session = connect(chats, server)
    catalog = discover(chats, session)
    reply = invoke(
        chats,
        "send_message",
        session=session,
        conversation_id=uuid4().hex,
        text="Question",
        turn=1,
        max_tokens="unlimited",
        selection={"revision": catalog.revision, "model": LITE, "effort": "high"},
    )
    assert isinstance(reply, Reply) and isinstance(reply.result, Answer)
    sent = json.loads(server.requests[-1].content)
    assert "max_tokens" not in sent and "max_completion_tokens" not in sent


@pytest.mark.parametrize(
    ("provider", "endpoint", "model"),
    [
        ("OpenAI", GEMINI, "gpt-5.4-mini"),
        ("Claude", OPENAI, "claude-sonnet-4-6"),
        ("DeepSeek", CLAUDE, "deepseek-flash"),
        ("Gemini", DEEP, LITE),
        ("OpenAI", OPENAI, "claude-x"),
    ],
)
def test_reject_cross_provider(server: Server, provider: str, endpoint: str, model: str) -> None:
    assert invoke(
        Conversations(),
        "test_connection",
        provider=provider,
        endpoint=endpoint,
        api_key=server.key,
        model=model,
    ) == Failure(id=1, error="invalid_request")
    assert not server.requests


@pytest.mark.parametrize(
    "fields",
    [
        {"elapsed_ms": 0},
        {"completed_at_ms": 1},
        {"completed_at_ms": 0, "elapsed_ms": 1},
        {"completed_at_ms": 1, "elapsed_ms": -1},
        {"completed_at_ms": 1, "elapsed_ms": True},
        {"completed_at_ms": 1, "elapsed_ms": 0, "unknown": "extra"},
    ],
)
def test_invalid_reply_timing(fields: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        ReplyTiming.model_validate(fields)


def test_saved_receipt_restores_without_authorizing_new_calls(
    server: Server, tmp_path: Path
) -> None:
    from alder.contracts.filing import HistoryQuery
    from apps.sidecar.schemas.conversations import SendMessage
    from apps.sidecar.services.tasks import TaskService

    chats = Conversations()
    session = connect(chats, server)
    catalog = discover(chats, session)
    message = SendMessage(
        session=session,
        conversation_id=uuid4().hex,
        request_id=uuid4().hex,
        turn=1,
        text="kept",
        selection=Selection(model=LITE, revision=catalog.revision, effort="high"),
    )
    path = tmp_path / "db"
    with TaskService(path) as tasks:
        answer = chats.send(message, tasks)
        assert chats.send(message, tasks) == answer
    with TaskService(path) as tasks:
        saved = tasks.get_conversation(HistoryQuery(conversation_id=message.conversation_id))
        assert saved.messages[0].receipt == answer.receipt and answer.receipt
        assert answer.timing and answer.timing == saved.messages[0].timing
        assert answer.timing.completed_at_ms > 0 and answer.timing.elapsed_ms >= 0
    assert len(server.requests) == 3
    for value in (server.key, session, catalog.revision):
        assert value.encode() not in path.read_bytes()
