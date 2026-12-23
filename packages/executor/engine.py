"""Pre-write all intents, record completed moves and compensate in reverse."""

from collections.abc import Sequence
from typing import Protocol

from packages.contracts.enums import ApprovalStatus, UndoStatus
from packages.contracts.execution import DryRunReport, RollbackResult, UndoEntry, UndoLog
from packages.contracts.plan import ChangeOp

from .errors import ApprovalError, RecoveryRequiredError, TargetConflictError
from .sandbox import SandboxPolicy
from .verifier import move_intents, preflight


class UndoStore(Protocol):
    """A single trusted store must serialize transitions for all runs on one root."""

    def load_undo_log(self, run_id: str) -> UndoLog | None: ...

    def save_undo_log(self, log: UndoLog, *, previous: UndoLog | None) -> None:
        """Atomically compare with previous, reject conflicting runs, and persist."""
        ...


def _check_inverse(entries: Sequence[UndoEntry], sandbox: SandboxPolicy) -> None:
    # Model the reverse sequence without touching disk, including temporary slots.
    vacant: set[str] = set()
    restored: set[str] = set()
    for entry in reversed(entries):
        src, dst = entry.after_relpath, entry.before_relpath
        if src not in restored:
            sandbox.check_hash(src, entry.file_sha256)
        target = sandbox.resolve(dst)
        if not target.parent.is_dir() or (dst not in vacant and target.exists()):
            raise TargetConflictError(dst)
        vacant.add(src)
        restored.add(dst)


def _reverse(entries: Sequence[UndoEntry], sandbox: SandboxPolicy) -> None:
    for entry in reversed(entries):
        sandbox.move(entry.after_relpath, entry.before_relpath, entry.file_sha256, create=False)
        sandbox.check_hash(entry.before_relpath, entry.file_sha256)
        sandbox.prune(entry.created_dirs)


class SandboxExecutor:
    def dry_run(self, ops: Sequence[ChangeOp], sandbox: SandboxPolicy) -> DryRunReport:
        return preflight(tuple(ops), sandbox)

    def commit(
        self, run_id: str, ops: Sequence[ChangeOp], sandbox: SandboxPolicy, store: UndoStore
    ) -> UndoLog:
        batch = tuple(ChangeOp.model_validate(op) for op in ops)
        if not batch or any(
            op.target_relpath is None
            or op.approval_status
            not in (ApprovalStatus.APPROVED, ApprovalStatus.EDITED_AND_APPROVED)
            for op in batch
        ):
            raise ApprovalError("Only explicitly approved writes may be committed")
        if store.load_undo_log(run_id) is not None:
            raise RecoveryRequiredError("Run already recorded")
        self.dry_run(batch, sandbox)
        log = UndoLog(
            run_id=run_id,
            sandbox_root=str(sandbox.root),
            root_device=sandbox.device,
            root_inode=sandbox.inode,
            status=UndoStatus.PREPARING,
            intents=move_intents(batch, sandbox),
        )
        store.save_undo_log(log, previous=None)
        completed: list[UndoEntry] = []
        try:
            for step in log.intents:
                dirs = sandbox.move(
                    step.before_relpath, step.after_relpath, step.file_sha256, create=True
                )
                completed.append(UndoEntry(**step.model_dump(), created_dirs=dirs))
                updated = log.model_copy(update={"entries": tuple(completed)})
                store.save_undo_log(updated, previous=log)
                log = updated
                sandbox.check_hash(step.after_relpath, step.file_sha256)
            active = log.model_copy(update={"status": UndoStatus.ACTIVE})
            store.save_undo_log(active, previous=log)
            return active
        except Exception as exc:
            # The last move may have succeeded while persisting its entry failed.
            self._restore(log, completed, sandbox, store, error=type(exc).__name__)
            raise

    def rollback(
        self, undo_log: UndoLog, sandbox: SandboxPolicy, store: UndoStore
    ) -> RollbackResult:
        log = store.load_undo_log(undo_log.run_id)
        if (
            log is None
            or log != undo_log
            or log.status != UndoStatus.ACTIVE
            or (log.sandbox_root, log.root_device, log.root_inode)
            != (str(sandbox.root), sandbox.device, sandbox.inode)
        ):
            raise RecoveryRequiredError("Expected the current active journal for this sandbox")
        _check_inverse(log.entries, sandbox)
        claimed = log.model_copy(update={"status": UndoStatus.PREPARING})
        store.save_undo_log(claimed, previous=log)
        self._restore(claimed, log.entries, sandbox, store)
        return RollbackResult(
            run_id=log.run_id,
            status=UndoStatus.ROLLED_BACK,
            restored_count=len({entry.op_id for entry in log.entries}),
        )

    def _restore(
        self,
        log: UndoLog,
        entries: Sequence[UndoEntry],
        sandbox: SandboxPolicy,
        store: UndoStore,
        *,
        error: str | None = None,
    ) -> None:
        snapshot = log.model_copy(update={"entries": tuple(entries), "error": error})
        try:
            _reverse(entries, sandbox)
        except Exception as exc:
            failed = snapshot.model_copy(
                update={
                    "status": UndoStatus.FAILED,
                    "error": f"{error or 'Rollback'} / {type(exc).__name__}",
                }
            )
            store.save_undo_log(failed, previous=log)
            raise RecoveryRequiredError("Unsafe to continue rollback") from exc
        restored = snapshot.model_copy(update={"status": UndoStatus.ROLLED_BACK})
        store.save_undo_log(restored, previous=log)
