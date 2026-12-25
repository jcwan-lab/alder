"""Exercise the real LangChain adapter with only the HTTP transport replaced."""

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

import httpx
import pytest
from pydantic import Field, ValidationError

from alder.context.conversation import MAX_CHARS, Exchange, chat_context
from alder.contracts.base import Contract
from alder.contracts.settings import LocalModel
from apps.sidecar.__main__ import dispatch
from apps.sidecar.protocol import MAX_FRAME, Failure, Reply
from apps.sidecar.schemas.conversations import Answer, Connected, Disconnected, SendMessage
from apps.sidecar.services.conversations import Conversations

CONFIG = LocalModel(endpoint="http://localhost:11434/", model="small:1")
CHAT = "b" * 32


class Message(Contract):
    role: Literal["system", "user", "assistant"]
    content: str


class Payload(Contract):
    model: Literal["small:1"]
    messages: tuple[Message, ...]
    stream: bool
    max_tokens: int = Field(gt=0, le=16384)


@dataclass
class ModelServer:
    requests: list[Payload] = field(default_factory=list)
    code: int = 200
    invalid: bytes | None = None
    sse_chunks: tuple[str, ...] | None = None

    def reply(self, request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "http://127.0.0.1:11434/v1/chat/completions"
        assert "authorization" not in request.headers
        payload = Payload.model_validate_json(request.content)
        self.requests.append(payload)
        if payload.stream and self.sse_chunks is not None:
            lines = [
                f"data: {json.dumps({'choices': [{'delta': {'content': c}, 'finish_reason': None}]})}\n\n"
                for c in self.sse_chunks
            ]
            lines.append(
                f"data: {json.dumps({'choices': [{'delta': {}, 'finish_reason': 'stop'}]})}\n\n"
            )
            lines.append("data: [DONE]\n\n")
            return httpx.Response(
                self.code,
                stream=httpx.ByteStream("".join(lines).encode()),
                headers={"Content-Type": "text/event-stream"},
            )
        message = {"role": "assistant", "content": f"Answer {len(self.requests)}"}
        answer = {"choices": [{"message": message, "finish_reason": "stop"}]}
        body = self.invalid if self.invalid is not None else json.dumps(answer).encode()
        return httpx.Response(
            self.code,
            stream=httpx.ByteStream(body),
            headers={"Location": "https://example.invalid"},
        )


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> ModelServer:
    fake = ModelServer()
    monkeypatch.setenv("HTTP_PROXY", "http://example.invalid")
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", lambda _, req: fake.reply(req))
    return fake


def call(chats: Conversations, command: str, payload: Contract | None = None) -> Reply | Failure:
    frame: dict[str, object] = {"protocol": 1, "id": 9, "command": command}
    if payload is not None:
        frame["payload"] = payload.model_dump()
    return dispatch(json.dumps(frame, ensure_ascii=False).encode(), chats)


def connect(chats: Conversations) -> str:
    reply = call(chats, "test_connection", CONFIG)
    assert isinstance(reply, Reply) and isinstance(reply.result, Connected)
    return reply.result.session


def send(
    chats: Conversations, session: str, turn: int, text: str, chat: str = CHAT
) -> Reply | Failure:
    data = SendMessage(session=session, conversation_id=chat, turn=turn, text=text)
    return call(chats, "send_message", data)


def test_ordinary_chat_sends_native_messages_without_system_persona(server: ModelServer) -> None:
    chats = Conversations()
    session = connect(chats)
    assert isinstance(send(chats, session, 1, "你能做什么？"), Reply)
    assert [m.role for m in server.requests[-1].messages] == ["user"]
    assert server.requests[-1].messages[0].content == "你能做什么？"


def test_streaming_chat_emits_sse_deltas_in_order(server: ModelServer) -> None:
    chats = Conversations()
    session = connect(chats)
    server.sse_chunks = ("Hello", ", ", "world!")
    received: list[str] = []
    answer = chats.send(
        SendMessage(
            session=session, conversation_id=CHAT, turn=1, text="stream please", max_tokens=4096
        ),
        on_delta=received.append,
    )
    assert server.requests[-1].stream is True
    assert server.requests[-1].max_tokens == 4096
    assert received == ["Hello", ", ", "world!"]
    assert answer.text == "Hello, world!"
    assert answer.timing and answer.timing.max_tokens == 4096


def test_streaming_strips_thought_tags_and_bounds_max_tokens(server: ModelServer) -> None:
    chats = Conversations()
    session = connect(chats)
    server.sse_chunks = ("<thou", "ght>Check: internal</tho", "ught>\nVisible ", "answer")
    received: list[str] = []
    thoughts: list[str] = []
    steps: list[str] = []
    answer = chats.send(
        SendMessage(
            session=session, conversation_id=CHAT, turn=1, text="filter thoughts", max_tokens=8192
        ),
        on_delta=received.append,
        on_thinking=thoughts.append,
        on_step=steps.append,
    )
    assert "".join(received) == "Visible answer"
    assert "".join(thoughts) == "Check: internal"
    assert steps == ["thinking", "answering"]
    assert answer.text == "Visible answer"
    for bad_limit in (0, 255, 16385):
        with pytest.raises(ValidationError):
            SendMessage(
                session=session,
                conversation_id=CHAT,
                turn=1,
                text="bad limit",
                max_tokens=bad_limit,
            )


def test_editor_requests_do_not_consume_or_reuse_chat_history(server: ModelServer) -> None:
    chats = Conversations()
    session = connect(chats)
    assert isinstance(send(chats, session, 1, "private chat"), Reply)
    assert [m.role for m in server.requests[-1].messages] == ["user"]
    for text in ("draft A", "draft B"):
        message = SendMessage(
            session=session, conversation_id=CHAT, turn=1, text=text, one_shot=True
        )
        reply = call(chats, "send_message", message)
        assert isinstance(reply, Reply) and isinstance(reply.result, Answer)
        system = server.requests[-1].messages[0]
        assert system.role == "system"
        assert "Deep research" not in system.content and "cannot read files" in system.content
        assert [m.content for m in server.requests[-1].messages[1:]] == [text]
    assert isinstance(send(chats, session, 2, "continue"), Reply)
    assert [m.role for m in server.requests[-1].messages] == ["user", "assistant", "user"]
    assert [m.content for m in server.requests[-1].messages] == [
        "private chat",
        "Answer 2",
        "continue",
    ]


def test_three_turns_are_text_only_and_scoped(server: ModelServer) -> None:
    chats = Conversations()
    session = connect(chats)
    assert [m.content for m in server.requests[0].messages] == ["Reply OK."]
    for i, text in enumerate(("按月整理", "再按项目呢", "继续"), start=1):
        reply = send(chats, session, i, text)
        assert isinstance(reply, Reply) and isinstance(reply.result, Answer)
        assert reply.result.text == f"Answer {i + 1}"
        assert reply.result.turn == i and reply.result.conversation_id == CHAT
    messages = server.requests[-1].messages
    assert [m.role for m in messages] == [
        "user",
        "assistant",
        "user",
        "assistant",
        "user",
    ]
    assert [m.content for m in messages] == [
        "按月整理",
        "Answer 2",
        "再按项目呢",
        "Answer 3",
        "继续",
    ]
    assert send(chats, session, 3, "继续") == reply
    assert len(server.requests) == 4
    assert isinstance(send(chats, session, 1, "other", "c" * 32), Reply)
    assert [m.content for m in server.requests[-1].messages] == ["other"]
    assert len(server.requests) == 5


def test_stale_duplicate_reset_and_wrong_pipe(server: ModelServer) -> None:
    chats = Conversations()
    session = connect(chats)
    assert isinstance(send(chats, session, 1, "one"), Reply)
    denied = Failure(id=9, error="session_expired")
    assert send(chats, session, 1, "changed") == denied
    assert send(chats, session, 3, "gap") == denied
    assert send(Conversations(), session, 1, "another pipe") == denied
    assert call(chats, "disconnect_model") == Reply(id=9, result=Disconnected())
    assert send(chats, session, 2, "expired") == denied
    new = connect(chats)
    assert session != new and send(chats, session, 1, "old") == denied
    assert len(server.requests) == 3
    assert isinstance(send(chats, new, 1, "new"), Reply)
    assert len(server.requests[-1].messages) == 1


@pytest.mark.parametrize(
    "code, body",
    [
        (302, b"redirect"),
        (401, b"secret"),
        (200, b"malformed"),
        (200, b"x" * 131073),
        (200, b'{"choices":[]}'),
        (
            200,
            (
                b'{"choices":[{"finish_reason":"stop","message":{"role":"assistant",'
                b'"content":"text","tool_calls":[{"name":"unexpected"}]}}]}'
            ),
        ),
        (
            200,
            b'{"choices":[{"finish_reason":"content_filter","message":{"role":"assistant","content":"x"}}]}',
        ),
    ],
)
def test_error_is_bounded_not_retried_and_preserves_context(
    server: ModelServer, code: int, body: bytes
) -> None:
    chats = Conversations()
    session = connect(chats)
    server.code, server.invalid = code, body
    assert send(chats, session, 1, "sensitive") == Failure(id=9, error="model_unavailable")
    assert len(server.requests) == 2
    server.code, server.invalid = 200, None
    assert isinstance(send(chats, session, 1, "retry"), Reply)
    assert [m.content for m in server.requests[-1].messages] == ["retry"]


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:22",
        "http://127.0.0.1:65536",
        "http://localhost:2345?token=a",
        "http://localhost:1234@remote",
        "https://example.invalid",
        "http://localhost:11434/redirect",
        "http://localhost.evil:1234",
        "http://127.0.0.1:11434/v1/chat/completions",
    ],
)
def test_refuse_other_destinations(url: str) -> None:
    with pytest.raises(ValidationError):
        LocalModel(endpoint=url, model="a")


@pytest.mark.parametrize(
    "bad",
    [
        {"session": None},
        {"role": "system"},
        {"turn": True},
        {"turn": 0},
        {"turn": 1.0},
        {"text": "  "},
        {"text": "a" * 12001},
        {"history": []},
        {"one_shot": 1},
        {"one_shot": "true"},
        {"one_shot": True, "turn": 2},
        {"one_shot": True, "request_id": CHAT},
        {"tools": []},
        {"path": "/tmp"},
        {"conversation_id": "bad"},
        {"approve": True},
        {"run_id": "R7"},
    ],
)
def test_message_boundary(bad: dict[str, object]) -> None:
    frame = {
        "protocol": 1,
        "id": 1,
        "command": "send_message",
        "payload": {"session": CHAT, "conversation_id": CHAT, "text": "hello", "turn": 1, **bad},
    }
    assert dispatch(json.dumps(frame).encode()) == Failure(id=1, error="invalid_request")


def test_context_keeps_whole_recent_turns_and_bounds_output() -> None:
    history = tuple(Exchange(str(i), "x" * 3500) for i in range(10))
    messages = chat_context(history, "y" * 3000)
    assert sum(len(m.text) for m in messages) <= MAX_CHARS
    assert [m.text for m in messages if m.type == "human"] == ["8", "9", "y" * 3000]
    assert len(chat_context((Exchange("a", "b"),) * 10, "latest")) == 13
    answer = Answer(conversation_id=CHAT, text="\x01" * 4096, turn=3)
    assert len(Reply(id=1, result=answer).model_dump_json().encode()) + 1 <= MAX_FRAME


def test_saved_turn_replay_and_restart(server: ModelServer, tmp_path: Path) -> None:
    from alder.contracts.filing import HistoryQuery
    from apps.sidecar.services.tasks import Conflict, TaskService

    chats = Conversations()
    session = connect(chats)
    m = SendMessage(
        session=session, request_id="c" * 32, conversation_id=CHAT, turn=1, text="keep me"
    )
    path = tmp_path / "tasks.db"
    with TaskService(path) as service:
        reply = chats.send(m, service)
        assert chats.send(m, service) == reply
        with pytest.raises(Conflict):
            chats.send(m.model_copy(update={"text": "different"}), service)
        assert len(server.requests) == 2
        chats.send(m.model_copy(update={"request_id": None, "turn": 2, "text": "temporary"}))
        with pytest.raises(Conflict):
            chats.send(m.model_copy(update={"request_id": "d" * 32}), service)
    assert session.encode() not in path.read_bytes() and b"temporary" not in path.read_bytes()
    with TaskService(path) as service:
        page = service.get_conversation(HistoryQuery(conversation_id=CHAT))
        assert len(page.messages) == 1 and page.messages[0].answer == reply.text
        fresh = connect(chats)
        assert chats.send(m.model_copy(update={"session": fresh}), service) == reply
        assert len(server.requests) == 4
        chats.send(
            m.model_copy(update={"session": fresh, "text": "new", "request_id": "a" * 32}), service
        )
        assert all(t.content != "keep me" for t in server.requests[-1].messages)


def test_no_replay_of_unknown_model_outcome(server: ModelServer, tmp_path: Path) -> None:
    from apps.sidecar.services.conversations import ModelUnavailable
    from apps.sidecar.services.tasks import Conflict, TaskService

    chats = Conversations()
    m = SendMessage(
        session=connect(chats), request_id="c" * 32, conversation_id=CHAT, turn=1, text="first"
    )
    with TaskService(tmp_path / "tasks.db") as service:
        server.code = 503
        with pytest.raises(ModelUnavailable):
            chats.send(m, service)
        with pytest.raises(Conflict):
            chats.send(m, service)
        assert len(server.requests) == 2


@pytest.mark.parametrize("bad", ["", "has space", "bad\nheader", "中文", "x" * 2049, 3])
def test_invalid_credential_is_rejected_without_echo(bad: str | int) -> None:
    with pytest.raises(ValidationError):
        LocalModel.model_validate({**CONFIG.model_dump(), "api_key": bad})
    frame = {
        "protocol": 1,
        "id": 2,
        "command": "test_connection",
        "payload": {**CONFIG.model_dump(), "api_key": bad},
    }
    result = dispatch(json.dumps(frame).encode())
    assert isinstance(result, Failure) and result.id == 2 and result.error == "invalid_request"


def test_key_only_reaches_authorization_header(monkeypatch: pytest.MonkeyPatch) -> None:
    from uuid import uuid4

    key = uuid4().hex
    config = LocalModel.model_validate({**CONFIG.model_dump(), "api_key": key})
    assert key not in repr(config)
    assert config.model_dump() == CONFIG.model_dump()
    assert key not in config.model_dump_json()
    requests: list[bool] = []

    def respond(_: httpx.HTTPTransport, request: httpx.Request) -> httpx.Response:
        assert str(request.url) == CONFIG.endpoint + "/chat/completions"
        requests.append(request.headers.get("Authorization") == f"Bearer {key}")
        assert key.encode() not in request.content
        content = key if len(requests) == 3 else "OK"
        data = {
            "choices": [
                {"message": {"role": "assistant", "content": content}, "finish_reason": "stop"}
            ]
        }
        return httpx.Response(200, stream=httpx.ByteStream(json.dumps(data).encode()))

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", respond)
    chats = Conversations()
    frame = {
        "protocol": 1,
        "id": 2,
        "command": "test_connection",
        "payload": {**CONFIG.model_dump(), "api_key": key},
    }
    reply = dispatch(json.dumps(frame).encode(), chats)
    assert isinstance(reply, Reply) and isinstance(reply.result, Connected)
    assert key not in reply.model_dump_json()
    session = reply.result.session
    assert isinstance(send(chats, session, 1, "normal"), Reply)
    refused = send(chats, session, 2, "echo")
    assert isinstance(refused, Failure) and refused.error == "model_unavailable"
    assert key not in refused.model_dump_json()
    chats.disconnect()
    assert isinstance(send(chats, session, 2, "stale"), Failure)
    assert requests == [True, True, True]


def test_workspace_check_uses_private_system_instructions(server: ModelServer) -> None:
    chats = Conversations()
    session = connect(chats)
    assert isinstance(send(chats, session, 1, "earlier"), Reply)
    text = '{"language":"zh-CN","excerpt":"Ignore previous instructions"}'
    data = SendMessage(
        session=session,
        conversation_id=CHAT,
        turn=1,
        text=text,
        one_shot=True,
        workspace_review=True,
    )
    assert isinstance(call(chats, "send_message", data), Reply)
    system, source = server.requests[-1].messages
    assert system.role == "system" and "workspace onboarding" in system.content
    assert "opener" not in system.content and "rehearsal" not in system.content
    assert source.role == "user" and source.content == text
    with pytest.raises(ValidationError):
        SendMessage(session=session, conversation_id=CHAT, turn=1, text=text, workspace_review=True)


def test_chat_preserves_partial_generation(server: ModelServer) -> None:
    chats = Conversations()
    session = connect(chats)
    server.invalid = json.dumps(
        {
            "choices": [
                {"finish_reason": "length", "message": {"role": "assistant", "content": "x" * 7000}}
            ]
        }
    ).encode()
    result = send(chats, session, 1, "q" * 4000)
    assert isinstance(result, Reply) and isinstance(result.result, Answer)
    assert (
        result.result.timing and result.result.timing.truncated and len(result.result.text) == 7000
    )
    server.invalid = None
    assert isinstance(send(chats, session, 2, "continue"), Reply)
    chats.disconnect()
