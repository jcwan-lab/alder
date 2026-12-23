from datetime import UTC, datetime

import pytest

from packages.contracts.enums import ApprovalStatus, ChangeOpType, UndoStatus
from packages.contracts.execution import UndoLog
from packages.contracts.plan import ApprovalDecisionItem, ApprovalRequest, ChangePlan
from packages.executor import sandbox as fs
from packages.executor.engine import SandboxExecutor
from packages.executor.errors import (
    ApprovalError,
    HashMismatchError,
    ProtectedPathError,
    RecoveryRequiredError,
    TargetConflictError,
)
from packages.executor.sandbox import SandboxPolicy
from packages.executor.verifier import PlanVerifier
from packages.storage.undo_store import SQLiteUndoStore

from .helpers import operation, seed, snapshot

executor = SandboxExecutor()


def test_plan_to_undo(box: SandboxPolicy, store: SQLiteUndoStore) -> None:
    (box.root / "scan.pdf").write_text("scan.pdf")
    (box.root / "other").write_text("other")
    before = snapshot(box.root)
    plan = ChangePlan(
        plan_id="p",
        run_id="run",
        plan_version=1,
        created_at=datetime.now(UTC),
        summary="Invoices",
        ops=(
            operation("scan.pdf", "invoices/scan.pdf", approved=False),
            operation("other", "invoices/other", approved=False),
        ),
    )
    assert PlanVerifier().verify(plan, box) == []
    assert executor.dry_run(plan.ops, box).writable_ids == ("scan.pdf", "other")
    assert snapshot(box.root) == before and not store.path.exists()
    approval = ApprovalRequest(
        run_id="run",
        plan_id="p",
        plan_version=1,
        decisions=(
            ApprovalDecisionItem(
                op_id="scan.pdf",
                approval_status=ApprovalStatus.EDITED_AND_APPROVED,
                edited_target_relpath="发票/12月.pdf",
            ),
            ApprovalDecisionItem(op_id="other", approval_status=ApprovalStatus.REJECTED),
        ),
    )
    log = executor.commit(plan.run_id, approval.approved_ops(plan), box, store)
    assert (box.root / "发票/12月.pdf").read_text() == "scan.pdf"
    assert (box.root / "other").read_text() == "other"
    assert executor.rollback(log, box, store).restored_count == 1
    assert snapshot(box.root) == before


def test_ten_changes_round_trip(box: SandboxPolicy, store: SQLiteUndoStore) -> None:
    ops = seed(box, 10)
    (box.root / "archive").mkdir()
    before = snapshot(box.root)
    log = executor.commit("ten", ops, box, store)
    assert log.status == UndoStatus.ACTIVE and len(log.entries) == 10
    assert log.entries[0].created_dirs == ("archive/items",)
    for i in range(10):
        assert (box.root / f"archive/items/{i}").read_text() == str(i)
    restarted = SQLiteUndoStore(store.path)
    assert restarted.load_undo_log("ten") == log
    assert executor.rollback(log, box, restarted).restored_count == 10
    assert snapshot(box.root) == before
    with pytest.raises(RecoveryRequiredError):
        executor.rollback(log, box, restarted)
    with pytest.raises(RecoveryRequiredError):
        executor.commit("ten", ops, box, restarted)


def test_swap_and_inverse(box: SandboxPolicy, store: SQLiteUndoStore) -> None:
    seed(box, 2)
    before = snapshot(box.root)
    ops = [operation("0", "1"), operation("1", "0")]
    log = executor.commit("swap", ops, box, store)
    assert len(log.entries) == 4
    assert (box.root / "1").read_text() == "0" and (box.root / "0").read_text() == "1"
    assert executor.rollback(log, box, store).restored_count == 2
    assert snapshot(box.root) == before


def test_recheck_after_approval(box: SandboxPolicy, store: SQLiteUndoStore) -> None:
    ops = seed(box, 2)
    executor.dry_run(ops, box)
    (box.root / "1").write_text("external")
    before = snapshot(box.root)
    with pytest.raises(HashMismatchError):
        executor.commit("a", ops, box, store)
    assert before == snapshot(box.root) and not store.path.exists()


@pytest.mark.parametrize("target", ["taken", "new", "new/item", "NEW"])
def test_conflict_before_writes(box: SandboxPolicy, store: SQLiteUndoStore, target: str) -> None:
    seed(box, 2)
    (box.root / "taken").write_text("external")
    before = snapshot(box.root)
    with pytest.raises(TargetConflictError):
        executor.commit("a", [operation("0", "new"), operation("1", target)], box, store)
    assert before == snapshot(box.root) and not store.path.exists()


def test_no_unapproved_or_protected_writes(box: SandboxPolicy, store: SQLiteUndoStore) -> None:
    seed(box, 1)
    before = snapshot(box.root)
    op = operation("0", "file", approved=False)
    skip = op.model_copy(update={"op_type": ChangeOpType.SKIP, "target_relpath": None})
    assert executor.dry_run([skip], box).skipped_ids == ("0",)
    for batch in (
        [],
        [op],
        [skip],
        [op.model_copy(update={"approval_status": ApprovalStatus.REJECTED})],
    ):
        with pytest.raises(ApprovalError):
            executor.commit("a", batch, box, store)
    with pytest.raises(ProtectedPathError):
        executor.commit("a", [operation("0", ".git/config")], box, store)
    assert before == snapshot(box.root) and not store.path.exists()


@pytest.mark.parametrize("replace", [True, False])
def test_undo_checks_entire_batch(
    box: SandboxPolicy, store: SQLiteUndoStore, replace: bool
) -> None:
    log = executor.commit("a", seed(box, 2), box, store)
    (box.root / ("archive/items/0" if replace else "0")).write_text("external")
    before = snapshot(box.root)
    with pytest.raises(HashMismatchError if replace else TargetConflictError):
        executor.rollback(log, box, store)
    assert before == snapshot(box.root) and store.load_undo_log("a") == log


def test_racing_target(
    box: SandboxPolicy, store: SQLiteUndoStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    rename = fs.rename_exclusive

    def race(src_fd: int, src: str, dst_fd: int, dst: str) -> None:
        if src == "1":
            (box.root / "archive/items/1").write_text("new arrival")
        rename(src_fd, src, dst_fd, dst)

    monkeypatch.setattr(fs, "rename_exclusive", race)
    with pytest.raises(TargetConflictError):
        executor.commit("race", seed(box, 2), box, store)
    assert (box.root / "archive/items/1").read_text() == "new arrival"
    assert all((box.root / str(i)).read_text() == str(i) for i in range(2))
    journal = store.load_undo_log("race")
    assert journal and journal.status == UndoStatus.ROLLED_BACK and len(journal.entries) == 1


@pytest.mark.parametrize("fail_at", [0, 1, 2])
def test_journal_failure(box: SandboxPolicy, store: SQLiteUndoStore, fail_at: int) -> None:
    class FailOnce(SQLiteUndoStore):
        failed = False

        def save_undo_log(self, log: UndoLog, *, previous: UndoLog | None) -> None:
            if not self.failed and len(log.entries) == fail_at:
                self.failed = True
                raise OSError("Simulated journal error")
            super().save_undo_log(log, previous=previous)

    ops = seed(box, 2)
    before = snapshot(box.root)
    with pytest.raises(OSError):
        executor.commit("a", ops, box, FailOnce(store.path))
    assert before == snapshot(box.root)
    journal = store.load_undo_log("a")
    if fail_at:
        assert journal and journal.status == UndoStatus.ROLLED_BACK
        assert len(journal.entries) == fail_at and journal.error == "OSError"
    else:
        assert journal is None


def test_refuse_forged_log(box: SandboxPolicy, store: SQLiteUndoStore) -> None:
    log = executor.commit("a", seed(box, 1), box, store)
    before = snapshot(box.root)
    with pytest.raises(RecoveryRequiredError):
        executor.rollback(log.model_copy(update={"entries": ()}), box, store)
    assert snapshot(box.root) == before


def test_rollback_blocked_by_external_change_during_commit(
    box: SandboxPolicy, store: SQLiteUndoStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    rename = fs.rename_exclusive

    def interrupt(src_fd: int, src: str, dst_fd: int, dst: str) -> None:
        if src == "1":
            (box.root / "archive/items/0").write_text("modified")
            raise OSError("Second operation failed")
        rename(src_fd, src, dst_fd, dst)

    monkeypatch.setattr(fs, "rename_exclusive", interrupt)
    ops = seed(box, 2)
    with pytest.raises(RecoveryRequiredError):
        executor.commit("unsafe", ops, box, store)
    log = store.load_undo_log("unsafe")
    assert log and log.status == UndoStatus.FAILED
    with pytest.raises(RecoveryRequiredError):
        executor.commit("another", ops[1:], box, store)
    assert (box.root / "archive/items/0").read_text() == "modified"


def test_sandbox_cannot_contain_journal(box: SandboxPolicy) -> None:
    store = SQLiteUndoStore(box.root / "journal.sqlite3")
    ops = seed(box, 1)
    before = snapshot(box.root)
    with pytest.raises(ValueError, match="outside"):
        executor.commit("a", ops, box, store)
    assert before == snapshot(box.root)


def test_rename_and_preserve_arrivals(box: SandboxPolicy, store: SQLiteUndoStore) -> None:
    seed(box, 2)
    rename = operation("0", "zero").model_copy(update={"op_type": ChangeOpType.RENAME})
    log = executor.commit("a", [rename, operation("1", "new/one")], box, store)
    assert (box.root / "zero").read_text() == "0"
    (box.root / "new/external").write_text("keep me")
    executor.rollback(log, box, store)
    assert (box.root / "new/external").read_text() == "keep me"
    assert (box.root / "0").read_text() == "0"


def test_first_move_failure_cleans_directories(
    box: SandboxPolicy, store: SQLiteUndoStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(src_fd: int, src: str, dst_fd: int, dst: str) -> None:
        log = store.load_undo_log("a")
        assert log and log.status == UndoStatus.PREPARING and len(log.intents) == 1
        raise OSError("rename failed")

    monkeypatch.setattr(fs, "rename_exclusive", fail)
    ops = seed(box, 1)
    before = snapshot(box.root)
    with pytest.raises(OSError, match="rename failed"):
        executor.commit("a", ops, box, store)
    assert snapshot(box.root) == before
