"""Lazily open only the fixed application database supplied by the native host."""

import os
from pathlib import Path
from threading import Lock

from .tasks import TaskService


class TaskSession:
    def __init__(self) -> None:
        self._lock = Lock()
        self._service: TaskService | None = None

    def open(self) -> TaskService:
        with self._lock:
            return self._open()

    def _open(self) -> TaskService:
        if self._service is None:
            folder = os.environ.get("ALDER_APP_DATA")
            path = None
            if folder:
                root = Path(folder)
                if not root.is_absolute() or root.is_symlink():
                    raise ValueError("Invalid data directory")
                root.mkdir(mode=0o700, parents=True, exist_ok=True)
                path = root / "tasks.sqlite3"
                if path.is_symlink():
                    raise ValueError("Invalid data file")
            self._service = TaskService(path)
        return self._service

    def close(self) -> None:
        if self._service:
            self._service.close()
