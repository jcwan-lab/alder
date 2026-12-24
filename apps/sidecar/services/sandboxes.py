"""Build read scopes from trusted service state, never tool or IPC parameters."""

from pathlib import Path
from uuid import uuid4

from alder.contracts.filing import FileState, Stage
from alder.contracts.sandbox import Entry, Inventory, ReadScope, ReadStep
from alder.sandbox.filesystem import MAX_BYTES, MAX_ENTRIES
from alder.sandbox.grants import ReadGrant
from alder.sandbox.policy import PathPolicy

__all__ = ["MAX_BYTES", "MAX_ENTRIES", "InspectionGrant", "planning_scope"]


def planning_scope(state: FileState) -> ReadScope:
    if state.stage != Stage.PLANNING:
        raise PermissionError("No active planning step")
    return ReadScope(
        run_id=state.start.request_id, step=ReadStep.PLANNING, version=state.seq, root=state.root
    )


class InspectionGrant:
    """Single-use sample owner. Pass only its reader to the graph."""

    def __init__(self, root: Path) -> None:
        scope = ReadScope(
            run_id=uuid4().hex, step=ReadStep.SAMPLE, version=1, root=PathPolicy(root).identity
        )
        self._grant = ReadGrant(scope)
        self.reader = self._grant.bind(scope)

    def revoke(self) -> None:
        self._grant.revoke()

    # Keep the original M2 adapter usable by standalone inspection clients.
    def check_access(self) -> None:
        self.reader.check_access()

    def scan(self, depth: int) -> Inventory:
        return self.reader.scan(depth)

    def read(self, entry: Entry) -> bytes:
        return self.reader.read(entry)
