"""Exercise a real process boundary without terminating the pytest worker."""

import multiprocessing
import os
from pathlib import Path

import pytest

from packages.contracts.enums import UndoStatus
from packages.contracts.execution import UndoLog
from packages.executor.engine import SandboxExecutor
from packages.executor.errors import RecoveryRequiredError
from packages.executor.sandbox import SandboxPolicy
from packages.storage.undo_store import SQLiteUndoStore

from .helpers import operation, seed, snapshot


class InterruptedStore(SQLiteUndoStore):
    def save_undo_log(self, log: UndoLog, *, previous: UndoLog | None) -> None:
        if log.entries:
            os._exit(71)
        super().save_undo_log(log, previous=previous)


def _child(root: Path, db: Path) -> None:
    SandboxExecutor().commit(
        "interrupted", [operation("0", "new/file")], SandboxPolicy(root), InterruptedStore(db)
    )


def test_process_exit_between_move_and_entry(box: SandboxPolicy, store: SQLiteUndoStore) -> None:
    ops = seed(box, 2)
    child = multiprocessing.get_context("spawn").Process(target=_child, args=(box.root, store.path))
    child.start()
    child.join(timeout=20)
    if child.is_alive():
        child.kill()
        child.join()
        pytest.fail("Child process timed out")
    assert child.exitcode == 71
    persisted = store.load_undo_log("interrupted")
    assert persisted and persisted.status == UndoStatus.PREPARING and not persisted.entries
    assert persisted.intents[0].after_relpath == "new/file"
    assert (box.root / "new/file").read_text() == "0" and not (box.root / "0").exists()
    before = snapshot(box.root)
    executor = SandboxExecutor()
    with pytest.raises(RecoveryRequiredError):
        executor.rollback(persisted, box, store)
    for run_id in ("interrupted", "different"):
        with pytest.raises(RecoveryRequiredError):
            executor.commit(run_id, ops[1:], box, store)
    assert before == snapshot(box.root)
    assert store.load_undo_log("interrupted") == persisted
