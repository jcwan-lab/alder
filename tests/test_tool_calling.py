"""The same sidecar loop for both provider protocols, with no real credentials or files."""

import asyncio
import json
from collections.abc import AsyncIterator

import pytest
from pydantic import Field, ValidationError

from alder.contracts.base import Contract, Positive
from alder.contracts.projects import ProjectRef
from alder.contracts.tool_calling import (
    Binding,
    Limits,
    Object,
    ProtocolKind,
    ReadPolicy,
    Status,
    Stop,
    ToolMode,
    TurnReply,
    TurnRequest,
)
from alder.tools.registry import ReadResult, Registry
from apps.sidecar.services.tool_calling import run_tool_turn


class Args(Contract):
    page: Positive = Field(le=3)


class Result(Contract):
    total: Positive
    private: str


DEFAULT_LIMITS = Limits()
POLICY = ReadPolicy(
    name="count_items",
    version=1,
    access="read",
    permission="inventory",
    purpose="query",
    max_bytes=1024,
    description="Count saved items",
)
SCOPE = Binding(
    request_id="a" * 32,
    session="b" * 32,
    model="synthetic",
    protocol=ProtocolKind.CHAT,
    mode=ToolMode.NATIVE,
    project=ProjectRef(project_id="c" * 32, station_id="d" * 32, revision=1),
    epoch=1,
    purpose="query",
    grants=frozenset({"inventory"}),
    share=frozenset({"count_items"}),
)


def call(cid: str = "first", args: str = '{"page":1}', name: str = "count_items") -> Object:
    return {"id": cid, "type": "function", "function": {"name": name, "arguments": args}}


def response(*calls: Object, text: str = "finished") -> Object:
    return {
        "choices": [
            {
                "message": {
                    "role": "assistant",
                    "content": None if calls else text,
                    "tool_calls": list(calls),
                },
                "finish_reason": "tool_calls" if calls else "stop",
            }
        ]
    }


class Scenario:
    def __init__(self, *frames: Object, scope: Binding = SCOPE) -> None:
        self.requests: list[Object] = []
        self.reads: list[int] = []
        self.scope = scope
        self.live: Binding | None = scope
        self.cancel = asyncio.Event()
        self.frames = list(frames)
        self.registry = Registry()
        self.registry.register(POLICY, Args, Result, self.read, share_fields=frozenset({"total"}))
        self.status = Status.OK

    async def transport(self, payload: Object) -> AsyncIterator[Object]:
        self.requests.append(payload)
        yield self.frames.pop(0)

    async def read(self, scope: Binding, args: Args) -> ReadResult[Result]:
        assert scope == self.scope
        self.reads.append(args.page)
        return ReadResult(Result(total=2, private="LOCAL_ONLY"), status=self.status)

    async def run(self, limits: Limits = DEFAULT_LIMITS) -> TurnReply:
        return await run_tool_turn(
            TurnRequest(binding=self.scope, limits=limits, question="Inspect"),
            registry=self.registry,
            current=lambda: self.live,
            transport=self.transport,
            cancel=self.cancel,
        )

    def execute(self, limits: Limits = DEFAULT_LIMITS) -> TurnReply:
        return asyncio.run(self.run(limits))


@pytest.mark.parametrize("count", [0, 1, 2])
def test_end_to_end(count: int) -> None:
    frames = [response(call(str(i), json.dumps({"page": i}))) for i in range(1, count + 1)]
    sim = Scenario(*frames, response())
    reply = sim.execute()
    assert reply.stop == Stop.ANSWER and reply.answer == "finished"
    assert sim.reads == list(range(1, count + 1))
    assert reply.usage.requests == len(sim.requests) == count + 1
    assert reply.usage.calls == len(reply.local_results) == count
    wire = json.dumps(sim.requests)
    assert "LOCAL_ONLY" not in wire and "inventory" not in wire and "c" * 32 not in wire
    for i in range(1, count + 1):
        assert '"tool_call_id": "' + str(i) + '"' in json.dumps(sim.requests[i])
    assert reply.usage.reserved_tokens > 0


def test_same_group_and_local_only_projection() -> None:
    batch = response(call(), call("second", '{"page":2}'))
    sim = Scenario(batch, response())
    assert sim.execute().answer == "finished" and sim.reads == [1, 2]
    assert json.dumps(sim.requests[-1]).count("tool_call_id") == 2
    private = Scenario(batch, scope=SCOPE.model_copy(update={"share": frozenset()}))
    result = private.execute()
    assert result.stop == Stop.LOCAL and len(private.requests) == 1
    assert result.local_results[0].data["private"] == "LOCAL_ONLY"


def test_messages_protocol_and_result_pairing() -> None:
    sim = Scenario(
        {
            "role": "assistant",
            "stop_reason": "tool_use",
            "content": [
                {"type": "tool_use", "id": "v1", "name": "count_items", "input": {"page": 1}}
            ],
        },
        {
            "role": "assistant",
            "stop_reason": "end_turn",
            "content": [{"type": "text", "text": "done"}],
        },
        scope=SCOPE.model_copy(update={"protocol": ProtocolKind.MESSAGES}),
    )
    assert sim.execute().answer == "done" and sim.reads == [1]
    second = json.dumps(sim.requests[1])
    assert '"tool_use_id": "v1"' in second and "LOCAL_ONLY" not in second


@pytest.mark.parametrize(
    "bad",
    [
        call("bad", "{}"),
        call("bad", '{"page":true}'),
        call("bad", '{"page":"2"}'),
        call("bad", '{"page":4}'),
        call("bad", '{"page":1,"project_id":"x"}'),
        call("bad", '{"page":2,"page":3}'),
        call("bad", '{"page":2,"extra":"x"}'),
        call("bad", '{"page":'),
        call("bad", "[]"),
        call("bad", name="unregistered"),
        call("first", '{"page":2}'),
        call("bad"),
        call("bad", name="ask_user"),
    ],
)
def test_bad_second_call_aborts_entire_group(bad: Object) -> None:
    sim = Scenario(response(call(), bad))
    assert sim.execute().stop in (Stop.DENIED, Stop.INVALID)
    assert not sim.reads and len(sim.requests) == 1


def test_cross_round_no_replay() -> None:
    for repeated in (call("second"), call("first", '{"page":2}')):
        sim = Scenario(response(call()), response(repeated))
        assert sim.execute().stop == Stop.INVALID
        assert sim.reads == [1] and len(sim.requests) == 2


def test_clarification_has_no_access() -> None:
    prompt = call(args='{"question":"Which?","options":["Progress","Saved"]}', name="ask_user")
    sim = Scenario(response(prompt))
    reply = sim.execute()
    assert reply.stop == Stop.ASK and reply.ask and reply.ask.options == ["Progress", "Saved"]
    assert not sim.reads and len(sim.requests) == 1
    duplicate = call(args='{"question":"Which?","options":["one","ONE"]}', name="ask_user")
    assert Scenario(response(duplicate)).execute().stop == Stop.INVALID


def test_registry_and_capability_filter() -> None:
    sim = Scenario()
    with pytest.raises(ValueError):
        sim.registry.register(POLICY, Args, Result, sim.read)
    with pytest.raises(ValueError):
        sim.registry.register(
            POLICY.model_copy(update={"name": "select_evidence"}), Args, Result, sim.read
        )
    with pytest.raises(ValidationError):
        ReadPolicy.model_validate({**POLICY.model_dump(), "access": "write"})
    with pytest.raises(ValidationError):
        ReadPolicy.model_validate({"name": "unknown"})
    for change in [
        {"grants": []},
        {"excluded": ["count_items"]},
        {"purpose": "other"},
        {"project": None},
    ]:
        scoped = Binding.model_validate({**SCOPE.model_dump(), **change})
        test = Scenario(response(call()), scope=scoped)
        assert not test.registry.bind(scoped).definitions
        assert test.execute().stop == Stop.DENIED and not test.reads
    disabled = Scenario(scope=SCOPE.model_copy(update={"mode": ToolMode.DISABLED}))
    assert disabled.execute().stop == Stop.UNAVAILABLE and not disabled.requests


def test_live_grant_and_binding() -> None:
    sim = Scenario(response(call()))
    sim.live = None
    assert sim.execute().stop == Stop.DENIED and not sim.requests

    class Revoked(Scenario):
        async def read(self, scope: Binding, args: Args) -> ReadResult[Result]:
            self.live = scope.model_copy(update={"epoch": 2})
            return await super().read(scope, args)

    mid = Revoked(response(call(), call("second", '{"page":2}')))
    reply = mid.execute()
    assert reply.stop == Stop.STALE and not reply.local_results
    assert mid.reads == [1] and len(mid.requests) == 1


@pytest.mark.parametrize(
    ("limits", "requests", "reads"),
    [
        (Limits(requests=1), 1, 1),
        (Limits(calls=1), 2, 1),
        (Limits(result_bytes=1), 1, 1),
        (Limits(token_budget=100), 0, 0),
    ],
)
def test_budgets(limits: Limits, requests: int, reads: int) -> None:
    sim = Scenario(response(call()), response(call("second", '{"page":2}')))
    reply = sim.execute(limits)
    assert reply.stop == Stop.LIMIT
    assert len(sim.requests) == requests and len(sim.reads) == reads


def test_cancel_during_tool_and_expired_model() -> None:
    class Blocked(Scenario):
        async def read(self, scope: Binding, args: Args) -> ReadResult[Result]:
            self.cancel.set()
            await asyncio.sleep(10)
            return await super().read(scope, args)

    class Slow(Scenario):
        async def transport(self, payload: Object) -> AsyncIterator[Object]:
            await asyncio.sleep(10)
            yield response(call())

    sim = Blocked(response(call()))
    assert sim.execute().stop == Stop.CANCELLED and len(sim.requests) == 1
    slow = Slow()
    assert slow.execute(Limits(seconds=0.02)).stop == Stop.LIMIT and not slow.reads


def test_compatibility_is_explicit_and_native_text_is_data() -> None:
    action = '{"calls":[{"call_id":"c","name":"count_items","arguments":{"page":1}}]}'
    sim = Scenario(response(text=action))
    assert sim.execute().answer == action and not sim.reads
    compat = Scenario(
        response(text=action),
        response(text='{"text":"done"}'),
        scope=SCOPE.model_copy(update={"mode": ToolMode.JSON}),
    )
    assert compat.execute().answer == "done" and compat.reads == [1]
    assert "LOCAL_ONLY" not in json.dumps(compat.requests)


@pytest.mark.parametrize(
    "status", [Status.DENIED, Status.INVALID, Status.STALE, Status.UNAVAILABLE, Status.LIMIT]
)
def test_failed_read_never_sends_a_success_receipt(status: Status) -> None:
    sim = Scenario(response(call()))
    sim.status = status
    reply = sim.execute()
    assert reply.stop == Stop(status.value) and not reply.local_results
    assert sim.reads == [1] and len(sim.requests) == 1


def test_malformed_provider_fields_are_not_coerced() -> None:
    for index, content in [(False, None), (0, False), (0, [])]:
        message = {"role": "assistant", "content": content, "tool_calls": [call()]}
        sim = Scenario(
            {"choices": [{"index": index, "message": message, "finish_reason": "tool_calls"}]}
        )
        assert sim.execute().stop == Stop.INVALID and not sim.reads


def test_changed_key_order_is_still_the_same_action() -> None:
    class Filters(Contract):
        fields: dict[str, int]

    sim = Scenario(
        response(call(args='{"fields":{"a":1,"b":2}}')),
        response(call("other", '{"fields":{"b":2,"a":1}}')),
    )

    async def read(scope: Binding, args: Filters) -> ReadResult[Result]:
        return await sim.read(scope, Args(page=args.fields["a"]))

    sim.registry = Registry()
    sim.registry.register(POLICY, Filters, Result, read, share_fields=frozenset({"total"}))
    assert sim.execute().stop == Stop.INVALID and sim.reads == [1]
