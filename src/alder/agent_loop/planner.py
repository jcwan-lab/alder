"""Provider-neutral decision boundary. The desktop sample uses a deterministic planner."""

from typing import Protocol

from alder.agent_loop.state import Decision, Step


class Planner(Protocol):
    def decide(self, goal: str, steps: tuple[Step, ...]) -> Decision:
        """Return validated tool arguments or a terminal answer."""
