"""Local M1 journal. Keep the database in trusted application storage outside the sandbox."""

import sqlite3
from contextlib import closing
from pathlib import Path

from packages.contracts.enums import UndoStatus
from packages.contracts.execution import UndoLog
from packages.executor.errors import RecoveryRequiredError


def _overlaps(left: Path, right: Path) -> bool:
    # samefile also handles case aliases on common macOS volumes.
    if left.is_relative_to(right) or right.is_relative_to(left):
        return True
    if not right.exists():
        return False
    return any(right.samefile(p) for p in (left, *left.parents)) or any(
        left.samefile(p) for p in right.parents
    )


class SQLiteUndoStore:
    def __init__(self, path: Path) -> None:
        self.path = path.resolve()

    def load_undo_log(self, run_id: str) -> UndoLog | None:
        if not self.path.exists():
            return None
        with closing(sqlite3.connect(self.path)) as db:
            if not db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='undo_logs'"
            ).fetchone():
                return None
            row = db.execute("SELECT payload FROM undo_logs WHERE run_id=?", (run_id,)).fetchone()
            return UndoLog.model_validate_json(row[0]) if row else None

    def save_undo_log(self, log: UndoLog, *, previous: UndoLog | None) -> None:
        root = Path(log.sandbox_root)
        if any(root.samefile(p) for p in self.path.resolve().parents):
            raise ValueError("Journal must be outside the sandbox")
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("""CREATE TABLE IF NOT EXISTS undo_logs (
                run_id TEXT PRIMARY KEY, root TEXT NOT NULL, status TEXT NOT NULL,
                payload TEXT NOT NULL)""")
            row = db.execute(
                "SELECT payload FROM undo_logs WHERE run_id=?", (log.run_id,)
            ).fetchone()
            current = UndoLog.model_validate_json(row[0]) if row else None
            if current != previous:
                raise RecoveryRequiredError("Duplicate run or stale journal")
            if previous is None or previous.status == UndoStatus.ACTIVE:
                pending = db.execute(
                    "SELECT root FROM undo_logs WHERE status IN (?, ?)",
                    (UndoStatus.PREPARING, UndoStatus.FAILED),
                )
                if any(_overlaps(root, Path(p)) for (p,) in pending):
                    raise RecoveryRequiredError("Unresolved operation on this sandbox")
            db.execute(
                """INSERT INTO undo_logs VALUES (?, ?, ?, ?)
                   ON CONFLICT(run_id) DO UPDATE SET status=excluded.status, payload=excluded.payload""",
                (log.run_id, log.sandbox_root, log.status, log.model_dump_json()),
            )
