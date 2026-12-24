"""Execution tests deliberately use a graph with no agent or file tools."""

from typing import TypedDict

import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt

from alder.runtime.checkpoints import MemoryCheckpoints
from alder.runtime.runner import GraphRun


class Question(TypedDict):
    value: str


def test_interrupt_is_scoped_single_use_and_restarts_node() -> None:
    calls: list[str] = []

    def ask(state: Question) -> Question:
        calls.append(state["value"])
        return Question(value=interrupt("Choose"))

    builder = StateGraph(Question)
    builder.add_node("ask", ask)
    builder.add_edge(START, "ask")
    builder.add_edge("ask", END)
    first = GraphRun(builder, recursion_limit=5, checkpoints=MemoryCheckpoints())
    other = GraphRun(builder, recursion_limit=5, checkpoints=MemoryCheckpoints())
    waiting = first.start(Question(value="A"))
    pending = other.start(Question(value="B"))
    token = waiting.interrupts[0].id
    assert pending.interrupts[0].id != token
    with pytest.raises(ValueError):
        other.resume(token, "wrong thread")
    with pytest.raises(ValueError):
        first.resume(token, "  ")
    assert first.resume(token, "month").value["value"] == "month"
    assert calls == ["A", "B", "A"]
    with pytest.raises(ValueError):
        first.resume(token, "replay")
    with pytest.raises(RuntimeError):
        first.start(Question(value="replay"))
    assert other.resume(pending.interrupts[0].id, "project").value["value"] == "project"
