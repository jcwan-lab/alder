"""Verify that a live delta crosses the service boundary before the next SSE frame exists."""

import json
from collections.abc import AsyncIterator, Iterator

import httpx
import pytest
import test_project_tools as scenarios
from test_coordinator import event
from test_project_tools import Scenario, result
from test_tool_gateway import chunk
from test_work_context import ask, preview, request
from test_work_sessions import Simulation

from alder.contracts.coordinator import Disable
from alder.contracts.tool_calling import Object, ProtocolKind
from alder.contracts.work import Phase
from alder.models.local_chat import LocalChat, ModelUnavailable
from alder.models.tool_stream import GeminiToolSignatures, ToolStream
from alder.storage.history import PlanConflict
from apps.sidecar.services.project_chat import ProjectTurnUnavailable
from apps.sidecar.services.project_stream import ProjectStream

pytest_plugins = ("test_work_sessions",)
model_name = scenarios.model_name
project = scenarios.sim
real_stream = LocalChat.stream_complete


def sse(frame: Object) -> bytes:
    return ("data: " + json.dumps(frame, ensure_ascii=False) + "\n\n").encode()


@pytest.mark.parametrize("case", ["unindexed", "stop", "mixed", "cutoff", "length", "duplicate"])
def test_tool_stream_rejects_ambiguous_or_incomplete_calls(case: str) -> None:
    gemini = case not in ("unindexed", "stop")
    stream = ToolStream(ProtocolKind.CHAT, GeminiToolSignatures() if gemini else None)
    call = scenarios.call("list_workspace_files")
    if case == "stop":
        call["index"] = 0
    if case == "cutoff":
        call["function"] = {"name": "list_workspace_files", "arguments": "{"}
    with pytest.raises((ValueError, KeyError)):
        stream.feed(chunk({"tool_calls": [call]}))
        if case == "mixed":
            stream.feed(chunk({"tool_calls": [{**call, "index": 0}]}))
        if case == "duplicate":
            stream.feed(chunk({"tool_calls": [call]}))
        stream.feed(chunk({}, "length" if case == "length" else "stop"))
        stream.finish()


def test_gemini_parallel_unindexed_calls_keep_their_own_signatures() -> None:
    signatures = GeminiToolSignatures()
    stream = ToolStream(ProtocolKind.CHAT, signatures)
    calls = [scenarios.call("search_workspace", query=query) for query in ("alpha", "beta")]
    calls[0]["extra_content"] = {"google": {"thought_signature": "opaque"}}
    stream.feed(chunk({"tool_calls": calls}))
    stream.feed(chunk({}, "stop"))
    assert [item.call_id for item in stream.finish().calls] == [call["id"] for call in calls]
    first: Object = {"id": calls[0]["id"]}
    second: Object = {"id": calls[1]["id"]}
    signatures.restore([{"role": "assistant", "tool_calls": [second, first]}])
    assert first["extra_content"] == calls[0]["extra_content"]
    assert "extra_content" not in second


@pytest.mark.parametrize("history", ["", "你好"])
@pytest.mark.parametrize("indexed,finish", [(False, "stop"), (True, "stop"), (False, "tool_calls")])
def test_gemini_streamed_inventory(
    project: Scenario, monkeypatch: pytest.MonkeyPatch, history: str, indexed: bool, finish: str
) -> None:
    chunks: list[str] = []
    steps: list[str] = []
    actions = [scenarios.call("list_workspace_files")]
    if history:
        actions.insert(0, scenarios.call("select_evidence", source="repository_files"))

    async def respond(_: httpx.AsyncHTTPTransport, req: httpx.Request) -> httpx.Response:
        number = len(project.requests)
        project.requests.append(json.loads(req.content))
        assert project.requests[-1]["stream"] is True
        if number:
            assert f"opaque-{number - 1}" in str(project.requests[-1]["messages"])
        if number < len(actions):
            call = actions[number]
            if indexed:
                call["index"] = 0
            call["extra_content"] = {"google": {"thought_signature": f"opaque-{number}"}}
            body = sse(chunk({"role": "assistant", "tool_calls": [call]}))
            body += sse(chunk({"role": "assistant"}, finish))
        else:
            assert "main.py" in str(project.requests[-1]["messages"])
            body = sse(chunk({"content": "main.py"}, "stop"))
        return httpx.Response(
            200,
            headers={"Content-Type": "text/event-stream"},
            stream=httpx.ByteStream(body + b"data: [DONE]\n\n"),
        )

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", respond)
    answer = project.send(
        history, question="列出项目结构", on_delta=chunks.append, on_step=steps.append
    )
    assert answer.text == "main.py" and chunks == ["main.py"]
    assert steps.count("workspace_search") == 1
    assert len(project.requests) == len(actions) + 1


def test_project_stream_before_finish_and_tool_round_reset(
    project: Scenario, monkeypatch: pytest.MonkeyPatch
) -> None:
    chunks: list[str] = []
    thoughts: list[str] = []
    steps: list[str] = []

    class Response(httpx.AsyncByteStream):
        async def __aiter__(self) -> AsyncIterator[bytes]:
            if len(project.requests) == 1:
                yield sse(chunk({"content": "正在查看"}))
                assert chunks == ["正在查看"]
                yield sse(
                    chunk(
                        {
                            "tool_calls": [
                                {
                                    "index": 0,
                                    "id": "one",
                                    "type": "function",
                                    "extra_content": {"google": {"thought_signature": "opaque"}},
                                    "function": {"name": "list_workspace_files", "arguments": "{"},
                                }
                            ]
                        }
                    )
                )
                assert steps[-1] == "reset"
                yield sse(chunk({"tool_calls": [{"index": 0, "function": {"arguments": "}"}}]}))
                assert len(project.requests) == 1
                yield sse(chunk({}, "tool_calls"))
            else:
                assert "opaque" in str(project.requests[1]["messages"])
                assert "main.py" in str(project.requests[1]["messages"])
                yield sse(chunk({"content": "<thi"}))
                yield sse(chunk({"content": "nk>分析</think>"}))
                head = sse(chunk({"content": "第一段"}))
                yield head[: head.index("一".encode()) + 1]
                yield head[head.index("一".encode()) + 1 :]
                assert chunks == ["正在查看", "第一段"]
                yield sse(chunk({"content": "第二段"}))
                assert chunks[-1] == "第二段"
                yield sse(chunk({}, "stop"))
            yield b"data: [DONE]\n\n"

    async def respond(_: httpx.AsyncHTTPTransport, req: httpx.Request) -> httpx.Response:
        project.requests.append(json.loads(req.content))
        assert project.requests[-1]["stream"] is True
        return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, stream=Response())

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", respond)
    answer = project.send(on_delta=chunks.append, on_thinking=thoughts.append, on_step=steps.append)
    assert answer.text == "第一段第二段" and answer.panel and answer.panel.calls
    assert thoughts == ["分析"] and steps[-2:] == ["thinking", "answering"]
    assert "opaque" not in answer.model_dump_json()
    assert len(project.requests) == 2


@pytest.mark.parametrize("case", ["json", "malformed", "secret", "cutoff"])
def test_project_fallback_or_fail_closed(
    project: Scenario, monkeypatch: pytest.MonkeyPatch, case: str
) -> None:
    chunks: list[str] = []
    key = project.model.api_key.get_secret_value()

    async def respond(_: httpx.AsyncHTTPTransport, req: httpx.Request) -> httpx.Response:
        project.requests.append(json.loads(req.content))
        if case == "json":
            return httpx.Response(200, stream=httpx.ByteStream(result().encode()))
        if case == "secret":
            body = sse(chunk({"content": key[:10]})) + sse(chunk({"content": key[10:]}, "stop"))
        elif case == "cutoff":
            body = sse(
                chunk(
                    {
                        "tool_calls": [
                            {
                                "index": 0,
                                "id": "one",
                                "function": {"name": "list_workspace_files", "arguments": "{}"},
                            }
                        ]
                    }
                )
            )
        else:
            body = b"data: {bad}\n\n"
        return httpx.Response(
            200, headers={"Content-Type": "text/event-stream"}, stream=httpx.ByteStream(body)
        )

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", respond)
    if case == "json":
        assert project.send(on_delta=chunks.append).text == "Done"
    else:
        with pytest.raises(ProjectTurnUnavailable):
            project.send(on_delta=chunks.append)
    assert not chunks and len(project.requests) == 1


def test_claude_stream_only_displays_text_and_thinking() -> None:
    from test_tool_gateway import answer

    chunks: list[str] = []
    thoughts: list[str] = []
    stream = ProjectStream(
        ProtocolKind.MESSAGES, None, None, lambda: None, chunks.append, thoughts.append, None
    )
    for frame in answer(ProtocolKind.MESSAGES):
        stream.feed(frame)
    assert chunks == ["done"] and thoughts == ["private"]
    assert stream.finish().text == "done"


@pytest.mark.parametrize("case", ["success", "revoked", "wrong-model"])
def test_work_reference_checked_during_stream(
    sim: Simulation, monkeypatch: pytest.MonkeyPatch, case: str
) -> None:
    sim.tasks.coordinator.handle(sim.pool, sim.bg)
    sim.classify(event().model_copy(update={"preview": True}))
    q = request(sim, sim.wait("消息预演 / Event preview", Phase.COMPLETED))
    message = ask(sim, q, preview(sim, q))
    chunks: list[str] = []
    calls: list[str] = []

    class Response(httpx.SyncByteStream):
        def __iter__(self) -> Iterator[bytes]:
            yield sse(
                {
                    **chunk({"content": "第一段"}),
                    "model": "alpha" if case != "wrong-model" else "other",
                }
            )
            assert chunks == ["第一段"]
            if case == "revoked":
                sim.tasks.coordinator.handle(sim.pool, Disable(op="disable", revision=1))
            yield sse(chunk({"content": "第二段"}))
            assert chunks == ["第一段", "第二段"]
            yield sse(chunk({}, "stop"))
            yield b"data: [DONE]\n\n"

    def respond(_: httpx.HTTPTransport, req: httpx.Request) -> httpx.Response:
        calls.append(req.method)
        body = json.loads(req.content)
        assert body["stream"] and "tools" not in body
        return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, stream=Response())

    monkeypatch.setattr(LocalChat, "stream_complete", real_stream)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", respond)
    if case == "success":
        reply = sim.client.send(message, sim.tasks, on_delta=chunks.append)
        assert reply.text == "".join(chunks) == "第一段第二段"
        assert reply.timing and not reply.timing.reusable
    else:
        with pytest.raises(PlanConflict if case == "revoked" else ModelUnavailable):
            sim.client.send(message, sim.tasks, on_delta=chunks.append)
        assert chunks == (["第一段"] if case == "revoked" else [])
    assert calls == ["POST"]


@pytest.mark.parametrize("case", ["long", "revoke", "cancel"])
def test_project_long_reply_and_interruption(
    project: Scenario, monkeypatch: pytest.MonkeyPatch, case: str
) -> None:
    chunks: list[str] = []
    conversation = "c" * 32

    class Response(httpx.AsyncByteStream):
        async def __aiter__(self) -> AsyncIterator[bytes]:
            yield sse(chunk({"content": "开头"}))
            assert chunks == ["开头"]
            if case == "revoke":
                project.tasks.desk.revoke_station(project.ref.station_id)
            elif case == "cancel":
                project.chat.cancel(project.session, conversation)
            frame = sse(
                {**chunk({"content": "字"}), "model": project.model.model, "created": 12345678}
            )
            for _ in range(1100):
                yield frame
            yield sse(chunk({}, "stop"))

    async def respond(_: httpx.AsyncHTTPTransport, req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, stream=Response())

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", respond)
    if case == "long":
        answer = project.send(conversation_id=conversation, on_delta=chunks.append)
        assert answer.text == "".join(chunks) == "开头" + "字" * 1100
    else:
        with pytest.raises(PlanConflict):
            project.send(conversation_id=conversation, on_delta=chunks.append)
        assert chunks == ["开头"]
