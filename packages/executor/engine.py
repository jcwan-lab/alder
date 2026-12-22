"""Deterministic WAL transactional commit and reverse-order rollback engine (M1 target)."""

from typing import Protocol

from packages.executor.sandbox import SandboxPolicy


class UndoStore(Protocol):
    """Persistence boundary for pre-written UndoLogs."""

    def save_undo_log(self, undo_log: object) -> None: ...


class SandboxExecutor:
    """Executes approved ChangeOps with pre-written UndoLogs and safe rollback."""

    def dry_run(self, ops: list[object], sandbox: SandboxPolicy) -> object:
        raise NotImplementedError("SandboxExecutor.dry_run is scheduled for M1")

    def commit(
        self,
        run_id: str,
        ops: list[object],
        sandbox: SandboxPolicy,
        store: UndoStore,
    ) -> object:
        raise NotImplementedError("SandboxExecutor.commit is scheduled for M1")

    def rollback(
        self,
        undo_log: object,
        sandbox: SandboxPolicy,
        store: UndoStore,
    ) -> object:
        raise NotImplementedError("SandboxExecutor.rollback is scheduled for M1")
