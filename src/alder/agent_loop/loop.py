"""Ephemeral decision loop for a single conversation request."""

from collections.abc import Callable
from typing import Protocol

from alder.contracts.coordinator import TaskIntent
from alder.contracts.tool_calling import (
    SELECT_EVIDENCE,
    Clarification,
    Decision,
    Definition,
    Exchange,
    Interrupted,
    Status,
    Stop,
    ToolMode,
    ToolResult,
    TurnReply,
)
from alder.runtime.turn import Turn
from alder.tools.projects import propose_task
from alder.tools.registry import BoundTools

from .evidence import select_tools, selection_definition


class DecisionModel(Protocol):
    async def decide(
        self,
        question: str,
        definitions: tuple[Definition, ...],
        history: tuple[Exchange, ...],
        output: int,
        reserve: Callable[[int], None],
    ) -> Decision: ...


async def run_turn(
    turn: Turn,
    model: DecisionModel,
    tools: BoundTools,
    question: str,
    *,
    select_evidence: bool = False,
    allow_tasks: bool = False,
) -> TurnReply:
    if turn.binding.mode != ToolMode.NATIVE or not turn.binding.project:
        allow_tasks = False
    history: list[Exchange] = []
    local: list[ToolResult] = []
    seen: set[tuple[str, bytes]] = set()
    ids: set[str] = set()

    def finish(
        reason: Stop,
        answer: str | None = None,
        ask: Clarification | None = None,
        task: TaskIntent | None = None,
    ) -> TurnReply:
        return TurnReply(
            request_id=turn.binding.request_id,
            stop=reason,
            usage=turn.usage(),
            answer=answer,
            task=task,
            ask=ask,
            local_results=tuple(local),
        )

    async def decide() -> Decision:
        definitions = (
            (selection_definition(tools),) if select_evidence and not history else tools.definitions
        )
        if allow_tasks and not history:
            definitions = (*definitions, propose_task.DEFINITION)
        return await model.decide(
            question, definitions, tuple(history), turn.limits.output_reserve, turn.reserve
        )

    try:
        if tools.scope != turn.binding:
            raise Interrupted(Stop.STALE)
        while True:
            if select_evidence and history and turn.requests == turn.limits.requests - 1:
                # A shared read needs another request to interpret its results.
                tools = tools.local_only()
            decision = await turn.wait(decide)
            turn.check()
            if decision.text is not None:
                return finish(Stop.ANSWER, answer=decision.text)
            calls = decision.calls
            if any(c.call_id in ids for c in calls):
                raise Interrupted(Stop.INVALID)
            if any(c.name == propose_task.NAME for c in calls):
                if not allow_tasks or history or len(calls) != 1:
                    raise Interrupted(Stop.DENIED)
                intent = TaskIntent.model_validate(calls[0].arguments)
                turn.record(len(calls[0].model_dump_json().encode()))
                turn.check()
                turn.calls += 1
                return finish(Stop.LOCAL, task=intent)
            if calls[0].name == Stop.ASK:
                return finish(
                    Stop.ASK, ask=Clarification.model_validate(calls[0].arguments, strict=True)
                )
            if select_evidence and not history:
                tools = select_tools(tools, calls)
                # Pair the control call for native protocols. No business read,
                # local card or authorization token is part of this exchange.
                call = calls[0]
                ids.add(call.call_id)
                ack = ToolResult(
                    call_id=call.call_id,
                    source=SELECT_EVIDENCE,
                    status=Status.OK,
                    data={"selected": True},
                )
                turn.record(len(ack.model_dump_json().encode()))
                history.append(Exchange(calls=calls, results=(ack,)))
                continue
            if turn.calls + len(calls) > turn.limits.calls:
                raise Interrupted(Stop.LIMIT)

            # Validate the entire batch before the first read, including repeated actions.
            reads = [tools.prepare(c) for c in calls]
            for read in reads:
                if read.fingerprint in seen:
                    raise Interrupted(Stop.INVALID)
                ids.add(read.call.call_id)
                seen.add(read.fingerprint)

            # A local-only result terminates the group. Never perform additional
            # reads whose projections would have to be discarded in that group.
            if len({bool(read.share_fields) for read in reads}) > 1:
                raise Interrupted(Stop.INVALID)
            # Each local card can present only one result in this reply.
            slots = [read.local_slot for read in reads if read.local_slot is not None]
            if len(set(slots)) != len(slots):
                raise Interrupted(Stop.INVALID)

            shared: list[ToolResult] = []
            for read in reads:
                turn.check()
                turn.calls += 1
                result = await turn.wait(read.execute)
                turn.check()
                if result.status not in (Status.OK, Status.EMPTY):
                    raise Interrupted(Stop(result.status.value))
                turn.record(len(result.model_dump_json().encode()))
                local.append(result)
                projection = read.project(result)
                if projection is not None:
                    shared.append(projection)
            if len(shared) != len(calls):
                # Never send an incomplete group or let the model infer a private result.
                return finish(Stop.LOCAL)
            history.append(Exchange(calls=calls, results=tuple(shared)))
    except Interrupted as exc:
        if exc.reason in (Stop.CANCELLED, Stop.DENIED, Stop.STALE):
            local.clear()
        return finish(exc.reason)
    except (ValueError, TypeError, KeyError, RecursionError, OverflowError):
        return finish(Stop.INVALID)
    except (OSError, RuntimeError):
        # Transport and handler exceptions may contain private arguments.
        return finish(Stop.UNAVAILABLE)
