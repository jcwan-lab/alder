"""Synthetic provider events, including partial streams that must never start a read."""

import asyncio
import json
from collections.abc import AsyncIterator

import pytest
from pydantic import ValidationError

from alder.contracts.base import Contract
from alder.contracts.tool_calling import (
    Binding,
    Exchange,
    Object,
    ProtocolKind,
    ReadPolicy,
    Status,
    Stop,
    ToolCall,
    ToolMode,
    ToolResult,
    TurnReply,
    TurnRequest,
)
from alder.tools.registry import ReadResult, Registry
from apps.sidecar.services.tool_calling import run_tool_turn


class Probe(Contract):
    query: str


def chunk(delta: Object, finish: str | None = None) -> Object:
    return {"id": "response", "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}


def chat_call() -> list[Object]:
    return [
        chunk(
            {
                "role": "assistant",
                "tool_calls": [
                    {
                        "index": 0,
                        "id": "read_1",
                        "type": "function",
                        "function": {"name": "probe", "arguments": '{"query":'},
                    }
                ],
            }
        ),
        chunk({"tool_calls": [{"index": 0, "function": {"arguments": '"sample"}'}}]}),
        chunk({}, "tool_calls"),
    ]


def messages_call() -> list[Object]:
    return [
        {"type": "message_start", "message": {"role": "assistant"}},
        {
            "type": "content_block_start",
            "index": 0,
            "content_block": {"type": "tool_use", "id": "read_1", "name": "probe", "input": {}},
        },
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "input_json_delta", "partial_json": '{"query":'},
        },
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "input_json_delta", "partial_json": '"sample"}'},
        },
        {"type": "content_block_stop", "index": 0},
        {"type": "message_delta", "delta": {"stop_reason": "tool_use"}},
        {"type": "message_stop"},
    ]


def answer(protocol: ProtocolKind) -> list[Object]:
    if protocol == ProtocolKind.CHAT:
        return [
            chunk({"reasoning_content": "private"}),
            chunk({"content": "done"}),
            chunk({}, "stop"),
        ]
    return [
        {"type": "message_start", "message": {"role": "assistant"}},
        {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking"}},
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "thinking_delta", "thinking": "private"},
        },
        {"type": "content_block_stop", "index": 0},
        {"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}},
        {
            "type": "content_block_delta",
            "index": 1,
            "delta": {"type": "text_delta", "text": "done"},
        },
        {"type": "content_block_stop", "index": 1},
        {"type": "message_delta", "delta": {"stop_reason": "end_turn"}},
        {"type": "message_stop"},
    ]


def replay(protocol: ProtocolKind, events: list[Object]) -> TurnReply:
    binding = Binding(
        request_id="a" * 32,
        session="b" * 32,
        epoch=1,
        purpose="probe",
        grants=frozenset({"probe"}),
        share=frozenset({"probe"}),
        model="synthetic",
        protocol=protocol,
        mode=ToolMode.NATIVE,
    )
    registry = Registry()
    sent: list[Object] = []
    reads: list[str] = []

    async def read(scope: Binding, args: Probe) -> ReadResult[Probe]:
        assert scope == binding
        reads.append(args.query)
        return ReadResult(Probe(query='{"name":"delete","arguments":{}}'))

    registry.register(
        ReadPolicy(
            name="probe",
            description="Test read",
            version=1,
            permission="probe",
            access="read",
            purpose="probe",
            max_bytes=512,
            project_required=False,
        ),
        Probe,
        Probe,
        read,
        share_fields=frozenset({"query"}),
    )

    async def transport(payload: Object) -> AsyncIterator[Object]:
        sent.append(payload)
        for event in events if len(sent) == 1 else answer(protocol):
            if len(sent) == 1:
                assert not reads
            yield event
            await asyncio.sleep(0)

    result = asyncio.run(
        run_tool_turn(
            TurnRequest(binding=binding, question="Check", stream=True),
            registry=registry,
            current=lambda: binding,
            transport=transport,
            cancel=asyncio.Event(),
        )
    )
    if result.stop == Stop.ANSWER:
        assert reads == ["sample"] and len(sent) == 2
        pair = "tool_call_id" if protocol == ProtocolKind.CHAT else "tool_use_id"
        assert f'"{pair}": "read_1"' in json.dumps(sent[-1])
        assert "delete" in json.dumps(sent[-1])
        assert "private" not in result.model_dump_json()
    else:
        assert not reads and len(sent) == 1
    return result


@pytest.mark.parametrize("protocol", list(ProtocolKind))
def test_stream_requires_complete_group(protocol: ProtocolKind) -> None:
    frames = chat_call() if protocol == ProtocolKind.CHAT else messages_call()
    assert replay(protocol, frames).answer == "done"
    for end in range(len(frames)):
        assert replay(protocol, frames[:end]).stop == Stop.INVALID


def test_reject_inconsistent_events() -> None:
    first, second, end = chat_call()
    for events in [
        [first, second, chunk({}, "length")],
        [first, second, chunk({}, "stop")],
        [first, second, end, end],
        [first, second, {**end, "id": "other"}],
        [
            first,
            chunk(
                {
                    "tool_calls": [
                        {"index": 0, "id": "other", "function": {"arguments": '"sample"}'}}
                    ]
                }
            ),
            end,
        ],
        [
            first,
            second,
            chunk(
                {
                    "tool_calls": [
                        {
                            "index": 1,
                            "id": "read_2",
                            "function": {"name": "probe", "arguments": "{"},
                        }
                    ]
                }
            ),
            end,
        ],
    ]:
        assert replay(ProtocolKind.CHAT, events).stop == Stop.INVALID
    blocks = messages_call()
    for events in (
        blocks[:4] + blocks[5:],
        blocks[:2] + [{**blocks[2], "index": 1}] + blocks[3:],
        blocks[:-2]
        + [{"type": "message_delta", "delta": {"stop_reason": "max_tokens"}}, blocks[-1]],
    ):
        assert replay(ProtocolKind.MESSAGES, events).stop == Stop.INVALID


def test_response_cap_and_pairing() -> None:
    assert replay(ProtocolKind.CHAT, [chunk({"content": "x" * 131072}, "stop")]).stop == Stop.LIMIT
    call = ToolCall(call_id="first", name="probe", arguments={})
    wrong = ToolResult(call_id="second", source="probe", status=Status.OK, data={})
    for results in ((), (wrong,)):
        with pytest.raises(ValidationError):
            Exchange(calls=(call,), results=results)


def test_nullable_continuation_fields_preserve_original_call() -> None:
    first, _, end = chat_call()
    delta = chunk(
        {
            "tool_calls": [
                {
                    "index": 0,
                    "id": None,
                    "type": None,
                    "function": {"name": None, "arguments": '"sample"}'},
                }
            ]
        }
    )
    events = [first, delta, chunk({"tool_calls": None}), end]
    assert replay(ProtocolKind.CHAT, events).answer == "done"
