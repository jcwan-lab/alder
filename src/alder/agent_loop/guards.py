"""Stop before a repeated read or an over-budget iteration."""

from .state import Step, ToolInput


class LoopStopped(RuntimeError):
    """A scoped call could not be safely completed."""


def check_call(request: ToolInput, steps: tuple[Step, ...], limit: int) -> None:
    if len(steps) >= limit:
        raise LoopStopped("Inspection budget exhausted")
    if any(step.request == request for step in steps):
        raise LoopStopped("Repeated inspection request")
