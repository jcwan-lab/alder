"""Compose the decision graph, the read-only tool set and its execution environment."""

from alder.contracts.sandbox import Reader
from alder.runtime.runner import GraphRun
from alder.tools.registry import inspection_tools

from .graph import build_loop
from .nodes import Nodes
from .planner import Planner
from .state import Finish, LoopResult, LoopState


def run_loop(
    goal: str, planner: Planner, *, reader: Reader | None = None, max_steps: int = 20
) -> LoopResult:
    if not goal.strip() or type(max_steps) is not int or not 1 <= max_steps <= 20:
        raise ValueError("Invalid goal or inspection budget")
    nodes = Nodes(planner, inspection_tools(reader), max_steps)
    graph = build_loop(nodes)
    run = GraphRun(graph, recursion_limit=2 * max_steps + 4)
    initial: LoopState = {"goal": goal, "steps": ()}
    result = run.start(initial).value
    if reader is not None:
        reader.check_access()
    final = Finish.model_validate(result["decision"])
    return LoopResult(answer=final.answer, steps=result["steps"])
