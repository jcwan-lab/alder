"""Nodes close over the planner and tool instances. Neither enters graph state."""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

from langchain_core.tools import StructuredTool
from pydantic import ValidationError

from alder.agent_loop.planner import Planner
from alder.tools.doc_inspect import Snippet, SnippetArgs
from alder.tools.fs_read import DirectoryPage, ListArgs
from alder.tools.hash_tools import HashArgs, HashResult

from .guards import LoopStopped, check_call
from .state import Finish, LoopState, Observation, Step, ToolInput

# Closed set of model decisions. A pathname, command name or write action is not a decision.
_OUTPUTS: Mapping[type[ToolInput], type[Observation]] = {
    ListArgs: DirectoryPage,
    HashArgs: HashResult,
    SnippetArgs: Snippet,
}


def route(state: LoopState) -> Literal["inspect", "finish"]:
    return "finish" if isinstance(state["decision"], Finish) else "inspect"


@dataclass(frozen=True)
class Nodes:
    planner: Planner
    tools: tuple[StructuredTool, ...]
    limit: int

    def decide(self, state: LoopState) -> LoopState:
        decision = self.planner.decide(state["goal"], state["steps"])
        return {**state, "decision": decision}

    def inspect(self, state: LoopState) -> LoopState:
        request = state["decision"]
        if not isinstance(request, (ListArgs, HashArgs, SnippetArgs)):
            raise LoopStopped("Unknown decision")
        check_call(request, state["steps"], self.limit)
        tool = next((t for t in self.tools if t.args_schema is type(request)), None)
        if tool is None:
            raise LoopStopped("Tool not authorized")
        try:
            raw = tool.invoke(request.model_dump(mode="json"))
            observation = _OUTPUTS[type(request)].model_validate_json(raw)
        except ValidationError:
            raise LoopStopped("Inspection unavailable") from None
        step = Step(request=request, observation=observation)
        return {**state, "steps": (*state["steps"], step)}
