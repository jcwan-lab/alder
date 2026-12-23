import hashlib
from pathlib import Path

from packages.contracts.enums import ApprovalStatus, ChangeOpType
from packages.contracts.plan import ChangeOp
from packages.executor.sandbox import SandboxPolicy


def snapshot(root: Path) -> dict[str, str | None]:
    return {
        p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
        if p.is_file()
        else None
        for p in root.rglob("*")
    }


def operation(src: str, dst: str, *, approved: bool = True) -> ChangeOp:
    return ChangeOp(
        op_id=src,
        op_type=ChangeOpType.MOVE,
        source_relpath=src,
        source_sha256=hashlib.sha256(src.encode()).hexdigest(),
        target_relpath=dst,
        reason="Archive",
        confidence=0.9,
        approval_status=ApprovalStatus.APPROVED if approved else ApprovalStatus.PENDING,
    )


def seed(box: SandboxPolicy, count: int) -> list[ChangeOp]:
    ops = [operation(str(i), f"archive/items/{i}") for i in range(count)]
    for op in ops:
        (box.root / op.source_relpath).write_text(op.source_relpath)
    return ops
