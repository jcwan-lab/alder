"""One graph with explicit safe boundaries and no network or file tools."""

from collections.abc import Callable
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from alder.contracts.enums import GroupBy, RunKind, StudyGoal, TaskPhase
from alder.contracts.tasks import Checkpoint, Observation, SampleReport
from alder.runtime.runner import GraphRun
from alder.tools.comparisons import differences, examples
from alder.tools.creator_metrics import compare

SAMPLE = tuple(
    Observation(i // 4, 0 if i % 4 < 2 else 1, likes)
    for i, likes in enumerate((20, 30, 40, 210, 40, 60, 80, 100, 10, 20, 30, 40))
)


class Progress(TypedDict):
    checkpoint: Checkpoint


def step(checkpoint: Checkpoint, inspect: Callable[[], SampleReport]) -> Checkpoint:
    entry = checkpoint.start
    phase = checkpoint.phase
    rows = entry.rows or SAMPLE
    if entry.kind == RunKind.SAMPLE_INSPECTION:
        if phase != TaskPhase.INSPECTION:
            raise ValueError("Unexpected inspection stage")
        return checkpoint.model_copy(update={"phase": TaskPhase.DONE, "inspection": inspect()})
    if entry.goal is None:
        raise ValueError("Missing goal")
    if entry.goal not in (StudyGoal.IDEAS, StudyGoal.PEERS):
        if phase == TaskPhase.CHECKING:
            return checkpoint.model_copy(update={"phase": TaskPhase.COMPARING})
        values = entry.measurements or examples(entry.goal)
        if phase == TaskPhase.COMPARING:
            return checkpoint.model_copy(
                update={"phase": TaskPhase.VERIFYING, "differences": differences(values)}
            )
        if phase != TaskPhase.VERIFYING or len(checkpoint.differences) != len(values):
            raise ValueError("Incomplete comparison")
        return checkpoint.model_copy(update={"phase": TaskPhase.DONE})
    if phase == TaskPhase.CHECKING:
        return checkpoint.model_copy(update={"phase": TaskPhase.ACCOUNTS})
    if phase in (TaskPhase.ACCOUNTS, TaskPhase.TOPICS):
        accounts = phase == TaskPhase.ACCOUNTS
        metrics = compare(rows, GroupBy.ACCOUNT if accounts else GroupBy.TOPIC)
        return checkpoint.model_copy(
            update={
                "phase": TaskPhase.TOPICS if accounts else TaskPhase.VERIFYING,
                "metrics": checkpoint.metrics + metrics,
            }
        )
    if phase != TaskPhase.VERIFYING:
        raise ValueError("Unexpected research stage")
    for dimension in GroupBy:
        groups = [m for m in checkpoint.metrics if m.dimension == dimension and not m.excluded]
        if sum(m.count for m in groups) != len(rows):
            raise ValueError("Incomplete coverage")
    return checkpoint.model_copy(update={"phase": TaskPhase.DONE})


def execute(
    initial: Checkpoint,
    commit: Callable[[Checkpoint], Checkpoint],
    inspect: Callable[[], SampleReport],
) -> None:
    def advance(state: Progress) -> Progress:
        return Progress(checkpoint=commit(step(state["checkpoint"], inspect)))

    def route(state: Progress) -> str:
        return END if state["checkpoint"].phase == TaskPhase.DONE else "advance"

    graph = StateGraph(Progress)
    graph.add_node("advance", advance)
    graph.add_edge(START, "advance")
    graph.add_conditional_edges("advance", route)
    GraphRun(graph, recursion_limit=6).start(Progress(checkpoint=initial))
