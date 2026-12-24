"""Confirmed metadata in the private app database. No excerpts, grants or project files."""

import sqlite3

from alder.contracts.sandbox import Root
from alder.contracts.workspaces import (
    WorkspacePage,
    WorkspaceProfile,
    WorkspaceQuery,
    WorkspaceRecord,
    WorkspaceSave,
)

from .history import Conflict


class WorkspaceStore:
    def __init__(self, db: sqlite3.Connection) -> None:
        self.db = db
        db.execute("""CREATE TABLE IF NOT EXISTS local_workspaces (
            position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
            identity TEXT NOT NULL UNIQUE, path TEXT NOT NULL UNIQUE,
            label TEXT NOT NULL, profile TEXT NOT NULL)""")

    def check_new(self, root: Root) -> None:
        if self.db.execute(
            "SELECT 1 FROM local_workspaces WHERE identity=? OR path=?",
            (f"{root.device}:{root.inode}", root.path),
        ).fetchone():
            raise Conflict

    @staticmethod
    def _record(row: sqlite3.Row) -> WorkspaceRecord:
        return WorkspaceRecord(
            workspace_id=row["id"],
            label=row["label"],
            profile=WorkspaceProfile.model_validate_json(row["profile"]),
        )

    def find(self, key: str) -> WorkspaceRecord | None:
        row = self.db.execute(
            "SELECT id,label,profile FROM local_workspaces WHERE id=?", (key,)
        ).fetchone()
        return self._record(row) if row else None

    def create(self, root: Root, record: WorkspaceRecord) -> None:
        with self.db:
            self.check_new(root)
            self.db.execute(
                "INSERT INTO local_workspaces(id,identity,path,label,profile) VALUES(?,?,?,?,?)",
                (
                    record.workspace_id,
                    f"{root.device}:{root.inode}",
                    root.path,
                    record.label,
                    record.profile.model_dump_json(),
                ),
            )

    def edit(self, request: WorkspaceSave) -> WorkspaceRecord:
        with self.db:
            previous = self.find(request.workspace_id)
            if not previous:
                raise Conflict
            self.db.execute(
                "UPDATE local_workspaces SET profile=? WHERE id=?",
                (request.profile.model_dump_json(), request.workspace_id),
            )
            return WorkspaceRecord(
                workspace_id=request.workspace_id, label=previous.label, profile=request.profile
            )

    def page(self, query: WorkspaceQuery) -> WorkspacePage:
        # At most two full profiles per 32 KiB response, including escaping.
        rows = self.db.execute(
            "SELECT position,id,label,profile FROM local_workspaces WHERE position>? ORDER BY position LIMIT 3",
            (query.after,),
        ).fetchall()
        return WorkspacePage(
            workspaces=tuple(self._record(r) for r in rows[:2]),
            next_after=rows[1]["position"] if len(rows) > 2 else None,
        )
