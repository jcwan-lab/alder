"""One execution, one private thread. No knowledge of models, tools or file operations."""

from threading import Lock

from langchain_core.runnables import RunnableConfig
from langgraph.graph import StateGraph
from langgraph.types import Command, GraphOutput
from langgraph.typing import StateLike
from langsmith import tracing_context

from .checkpoints import MemoryCheckpoints


class GraphRun[State: StateLike]:
    def __init__(
        self,
        graph: StateGraph[State, None, State, State],
        *,
        recursion_limit: int,
        checkpoints: MemoryCheckpoints | None = None,
    ) -> None:
        self._graph = graph.compile(checkpointer=checkpoints.saver if checkpoints else None)
        self._config: RunnableConfig = {"recursion_limit": recursion_limit}
        if checkpoints:
            self._config["configurable"] = {"thread_id": checkpoints.thread_id}
        self._started = False
        self._pending: str | None = None
        self._lock = Lock()

    def start(self, initial: State) -> GraphOutput[State]:
        with self._lock:
            if self._started:
                raise RuntimeError("Already started")
            self._started = True
            return self._invoke(initial)

    def resume(self, interrupt_id: str, answer: str) -> GraphOutput[State]:
        """Resume a single question only after service-level authorization."""
        with self._lock:
            if not self._pending or interrupt_id != self._pending or not answer.strip():
                raise ValueError("Invalid or stale interrupt")
            self._pending = None
            return self._invoke(Command(resume={interrupt_id: answer}))

    def _invoke(self, value: State | Command) -> GraphOutput[State]:
        with tracing_context(enabled=False):
            output = self._graph.invoke(value, self._config, version="v2")
        if len(output.interrupts) > 1:
            raise RuntimeError("Concurrent questions not supported")
        if output.interrupts:
            self._pending = output.interrupts[0].id
        return output
