from pathlib import Path

import pytest

from alder.agent_loop.engine import run_loop
from alder.agent_loop.guards import LoopStopped
from alder.agent_loop.state import Decision, Finish, Step
from alder.tools.fs_read import ListArgs
from apps.sidecar.services.sandboxes import InspectionGrant


class Answer:
    def decide(self, goal: str, steps: tuple[Step, ...]) -> Decision:
        return Finish(answer=goal)


class Repeat:
    def decide(self, goal: str, steps: tuple[Step, ...]) -> Decision:
        return ListArgs()


def test_no_scope_can_answer_but_cannot_inspect() -> None:
    assert run_loop("Hello", Answer()).steps == ()
    with pytest.raises(LoopStopped, match="not authorized"):
        run_loop("List /", Repeat())


def test_read_only_budget_and_repeat_guard(tmp_path: Path) -> None:
    grant = InspectionGrant(tmp_path)
    with pytest.raises(LoopStopped, match="budget"):
        run_loop("List", Repeat(), reader=grant, max_steps=1)
    with pytest.raises(LoopStopped, match="Repeated"):
        run_loop("List", Repeat(), reader=grant)
    grant.revoke()
    with pytest.raises(PermissionError):
        run_loop("List", Repeat(), reader=grant)
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("limit", [0, -1, 21, True])
def test_invalid_budget(limit: int) -> None:
    with pytest.raises(ValueError):
        run_loop("Hello", Answer(), max_steps=limit)
