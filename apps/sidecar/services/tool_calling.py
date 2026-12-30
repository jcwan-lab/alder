"""Composition root for authorized read-only turns. No public arbitrary-tool IPC."""

import asyncio
from collections.abc import Callable

from alder.agent_loop.loop import run_turn
from alder.contracts.tool_calling import Binding, Object, TurnReply, TurnRequest
from alder.models.tool_gateway import AnswerPayload, StreamFactory, ToolGateway, Transport
from alder.models.tool_stream import ToolStream
from alder.runtime.turn import Turn
from alder.tools.registry import Registry


async def run_tool_turn(
    request: TurnRequest,
    *,
    registry: Registry,
    current: Callable[[], Binding | None],
    transport: Transport,
    cancel: asyncio.Event,
    select_evidence: bool = False,
    allow_tasks: bool = False,
    prepare: Callable[[Object], Object] | None = None,
    answer_only: AnswerPayload | None = None,
    stream_factory: StreamFactory = ToolStream,
) -> TurnReply:
    """The host owns the binding, live grant check and recipient-specific transport."""
    scope = request.binding
    turn = Turn(scope, current, request.limits, cancel)
    gateway = ToolGateway(scope, transport, request.stream, prepare, answer_only, stream_factory)
    return await run_turn(
        turn,
        gateway,
        registry.bind(scope),
        request.question,
        select_evidence=select_evidence,
        allow_tasks=allow_tasks,
    )
