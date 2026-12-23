"""Read-only preflight. Re-run on the approved subset after edits."""

import unicodedata
from collections.abc import Sequence
from pathlib import PurePosixPath
from uuid import uuid4

from packages.contracts.execution import DryRunReport, MoveIntent
from packages.contracts.plan import ChangeOp, ChangePlan

from .errors import ExecutorError, TargetConflictError
from .sandbox import SandboxPolicy


def _key(path: str) -> str:
    # Reject ambiguous aliases even if the current volume is case sensitive.
    return unicodedata.normalize("NFC", path).casefold()


def preflight(ops: Sequence[ChangeOp], sandbox: SandboxPolicy) -> DryRunReport:
    sources = {op.source_relpath for op in ops if op.target_relpath is not None}
    ids: set[str] = set()
    seen: set[str] = set()
    targets: set[str] = set()
    for raw in ops:
        op = ChangeOp.model_validate(raw)
        if op.op_id in ids or _key(op.source_relpath) in seen:
            raise TargetConflictError("Duplicate ID or source")
        ids.add(op.op_id)
        seen.add(_key(op.source_relpath))
        sandbox.check_hash(op.source_relpath, op.source_sha256)
        target = op.target_relpath
        if target is None:
            continue
        path = sandbox.resolve(target)
        if _key(target) in targets or (path.exists() and target not in sources):
            raise TargetConflictError(target)
        targets.add(_key(target))
    files = targets | seen
    for target in targets:
        if any(str(parent) in files for parent in PurePosixPath(target).parents):
            raise TargetConflictError(target)
    return DryRunReport(
        writable_ids=tuple(op.op_id for op in ops if op.target_relpath is not None),
        skipped_ids=tuple(op.op_id for op in ops if op.target_relpath is None),
    )


def move_intents(ops: Sequence[ChangeOp], sandbox: SandboxPolicy) -> tuple[MoveIntent, ...]:
    """Free occupied target slots first so cycles are reversible without overwriting."""
    targets = {op.target_relpath for op in ops}
    steps: list[MoveIntent] = []
    staged: dict[str, str] = {}

    def append(op: ChangeOp, src: str, dst: str) -> None:
        steps.append(
            MoveIntent(
                seq=len(steps) + 1,
                op_id=op.op_id,
                before_relpath=src,
                after_relpath=dst,
                file_sha256=op.source_sha256,
            )
        )

    for op in ops:
        if op.source_relpath in targets:
            tmp = f"alder-stage-{uuid4().hex}"
            if sandbox.resolve(tmp).exists() or tmp in targets:
                raise TargetConflictError(tmp)
            staged[op.op_id] = tmp
            append(op, op.source_relpath, tmp)
    for op in ops:
        if op.target_relpath is not None:
            append(op, staged.get(op.op_id, op.source_relpath), op.target_relpath)
    return tuple(steps)


class PlanVerifier:
    def verify(self, plan: ChangePlan, sandbox: SandboxPolicy) -> list[str]:
        try:
            preflight(ChangePlan.model_validate(plan).ops, sandbox)
        except (ExecutorError, ValueError, OSError) as exc:
            return [type(exc).__name__]
        return []
