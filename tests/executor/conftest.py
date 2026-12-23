from pathlib import Path

import pytest

from packages.executor.sandbox import SandboxPolicy
from packages.storage.undo_store import SQLiteUndoStore


@pytest.fixture
def box(tmp_path: Path) -> SandboxPolicy:
    root = tmp_path / "box"
    root.mkdir()
    return SandboxPolicy(root)


@pytest.fixture
def store(tmp_path: Path) -> SQLiteUndoStore:
    return SQLiteUndoStore(tmp_path / "journal.sqlite3")
