"""Confirmed metadata in the private app database. No excerpts, runtime tokens or project files."""

import sqlite3
from uuid import uuid4

from alder.contracts.sandbox import Root
from alder.contracts.workspaces import (
    WorkspacePage,
    WorkspaceProfile,
    WorkspaceQuery,
    WorkspaceRecord,
    WorkspaceRef,
    WorkspaceSave,
)

from .history import Conflict, PlanConflict


def migrate_project_roots(db: sqlite3.Connection) -> None:
    """Keep project ownership and one-use selections, allow shared directory identities."""
    db.execute("""CREATE TABLE project_roots_v7 (
        project TEXT PRIMARY KEY NOT NULL, selection TEXT NOT NULL UNIQUE,
        identity TEXT NOT NULL, path TEXT NOT NULL, label TEXT NOT NULL)""")
    if db.execute("PRAGMA table_info(project_roots)").fetchone():
        db.execute("""INSERT INTO project_roots_v7 (project, selection, identity, path, label)
            SELECT project, selection, identity, path, label FROM project_roots""")
        db.execute("DROP TABLE project_roots")
    db.execute("ALTER TABLE project_roots_v7 RENAME TO project_roots")


class WorkspaceStore:
    def __init__(self, db: sqlite3.Connection) -> None:
        self.db = db
        db.execute("""CREATE TABLE IF NOT EXISTS local_workspaces (
            position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
            identity TEXT NOT NULL UNIQUE, path TEXT NOT NULL UNIQUE,
            label TEXT NOT NULL, profile TEXT NOT NULL)""")

        db.execute("""CREATE TABLE IF NOT EXISTS workspace_search_access (
            station TEXT NOT NULL REFERENCES local_workspaces(id) ON DELETE CASCADE,
            identity TEXT NOT NULL, path TEXT NOT NULL, recipient TEXT NOT NULL,
            PRIMARY KEY(station, recipient))""")

        db.execute("""CREATE TABLE IF NOT EXISTS project_search_access (
            project TEXT NOT NULL, identity TEXT NOT NULL, path TEXT NOT NULL,
            recipient TEXT NOT NULL, PRIMARY KEY(project, recipient))""")

    def owns_root(self, key: str) -> bool:
        return (
            self.db.execute("SELECT 1 FROM project_roots WHERE project=?", (key,)).fetchone()
            is not None
        )

    def allows_search(self, station: str, root: Root, recipient: str = "local") -> bool:
        return (
            self.db.execute(
                "SELECT 1 FROM workspace_search_access WHERE station=? AND identity=? "
                "AND path=? AND recipient=? UNION ALL "
                "SELECT 1 FROM project_search_access WHERE project=? AND identity=? "
                "AND path=? AND recipient=?",
                (station, f"{root.device}:{root.inode}", root.path, recipient) * 2,
            ).fetchone()
            is not None
        )

    def _allow(self, station: str, root: Root, recipient: str) -> None:
        if self.owns_root(station):
            self.db.execute(
                "INSERT OR IGNORE INTO project_search_access(project,identity,path,recipient) VALUES(?,?,?,?)",
                (station, f"{root.device}:{root.inode}", root.path, recipient),
            )
            return
        self.db.execute(
            "INSERT OR IGNORE INTO workspace_search_access(station,identity,path,recipient) "
            "VALUES(?,?,?,?)",
            (station, f"{root.device}:{root.inode}", root.path, recipient),
        )

    def allow_search(self, station: str, root: Root, recipient: str) -> None:
        with self.db:
            if self.registered_root(station) != root:
                raise Conflict
            self._allow(station, root, "local")
            if recipient != "local":
                self._allow(station, root, recipient)

    def revoke_search(self, station: str) -> None:
        with self.db:
            self.db.execute("DELETE FROM workspace_search_access WHERE station=?", (station,))
            self.db.execute("DELETE FROM project_search_access WHERE project=?", (station,))
            self.db.execute("UPDATE context_epoch SET value=value+1")

    def blank(self, request: WorkspaceSave) -> WorkspaceRecord:
        # An opaque creation nonce is never used as a file path or an access grant.
        nonce = "blank:" + request.workspace_id
        with self.db:
            self.db.execute(
                "INSERT INTO local_workspaces(id,identity,path,label,profile) VALUES(?,?,?,?,?) "
                "ON CONFLICT(identity) DO NOTHING",
                (
                    uuid4().hex,
                    nonce,
                    nonce,
                    request.profile.name,
                    request.profile.model_dump_json(),
                ),
            )
            row = self.db.execute(
                "SELECT * FROM local_workspaces WHERE identity=?", (nonce,)
            ).fetchone()
            record = self._record(row)
            if not record.blank or record.profile != request.profile:
                raise Conflict
            return record

    def registered_root(self, key: str) -> Root:
        row = self.db.execute(
            "SELECT identity,path FROM local_workspaces WHERE id=? UNION ALL "
            "SELECT identity,path FROM project_roots WHERE project=?",
            (key, key),
        ).fetchone()
        if not row or row["identity"].startswith("blank:"):
            raise Conflict
        device, inode = row["identity"].split(":")
        return Root(path=row["path"], device=int(device), inode=int(inode))

    def check_project_root(self, root: Root) -> None:
        # Reusing the same folder is safe. A replaced directory or a moved inode
        # must not be mistaken for a previously registered root.
        identity = f"{root.device}:{root.inode}"
        if self.db.execute(
            """SELECT 1 FROM (
                SELECT identity, path FROM local_workspaces
                UNION ALL SELECT identity, path FROM project_roots
            ) WHERE (identity = ? AND path <> ?) OR (path = ? AND identity <> ?) LIMIT 1""",
            (identity, root.path, root.path, identity),
        ).fetchone():
            raise Conflict

    def check_new(self, root: Root) -> None:
        if self.db.execute(
            "SELECT 1 FROM local_workspaces WHERE identity=? OR path=? UNION ALL "
            "SELECT 1 FROM project_roots WHERE identity=? OR path=?",
            (f"{root.device}:{root.inode}", root.path) * 2,
        ).fetchone():
            raise Conflict

    @staticmethod
    def _record(row: sqlite3.Row) -> WorkspaceRecord:
        return WorkspaceRecord(
            workspace_id=row["id"],
            blank=row["identity"].startswith("blank:"),
            label=row["label"],
            profile=WorkspaceProfile.model_validate_json(row["profile"]),
        )

    def find(self, key: str) -> WorkspaceRecord | None:
        row = self.db.execute(
            "SELECT id,identity,label,profile FROM local_workspaces WHERE id=?", (key,)
        ).fetchone()
        return self._record(row) if row else None

    def create(self, root: Root, record: WorkspaceRecord, *, allow_search: bool = False) -> None:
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

            if allow_search:
                self._allow(record.workspace_id, root, "local")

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
                workspace_id=request.workspace_id,
                blank=previous.blank,
                label=previous.label,
                profile=request.profile,
            )

    def delete(self, ref: WorkspaceRef) -> WorkspaceRef:
        """Remove one workspace and its private child records; never touch user folders on disk."""
        with self.db:
            if not self.db.execute(
                "SELECT 1 FROM local_workspaces WHERE id=?", (ref.workspace_id,)
            ).fetchone():
                raise PlanConflict
            tables = {
                row[0]
                for row in self.db.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
            project_ids: list[str] = []
            if "local_projects" in tables:
                rows = self.db.execute(
                    "SELECT id, request_id FROM local_projects WHERE station_id=?",
                    (ref.workspace_id,),
                ).fetchall()
                project_ids = [r["id"] for r in rows]
                if "deleted_project_requests" in tables:
                    for row in rows:
                        self.db.execute(
                            "INSERT OR IGNORE INTO deleted_project_requests(request_id) VALUES (?)",
                            (row["request_id"],),
                        )
                self.db.execute(
                    "DELETE FROM local_projects WHERE station_id=?", (ref.workspace_id,)
                )
            if "memory_confirmations" in tables:
                self.db.execute(
                    "DELETE FROM memory_confirmations WHERE station_id=?", (ref.workspace_id,)
                )
                for project_id in project_ids:
                    self.db.execute(
                        "DELETE FROM memory_confirmations WHERE project_id=?", (project_id,)
                    )
            if "preferences" in tables:
                self.db.execute(
                    "DELETE FROM preferences WHERE scope_type='workspace' AND scope_id=?",
                    (ref.workspace_id,),
                )
                for project_id in project_ids:
                    self.db.execute(
                        "DELETE FROM preferences WHERE scope_type='project' AND scope_id=?",
                        (project_id,),
                    )
            self.db.execute(
                "DELETE FROM workspace_search_access WHERE station=?", (ref.workspace_id,)
            )
            if "context_epoch" in tables:
                self.db.execute("UPDATE context_epoch SET value=value+1")
            self.db.execute("DELETE FROM local_workspaces WHERE id=?", (ref.workspace_id,))
        return ref

    def page(self, query: WorkspaceQuery) -> WorkspacePage:
        # At most two full profiles per 32 KiB response, including escaping.
        rows = self.db.execute(
            "SELECT position,id,identity,label,profile FROM local_workspaces WHERE position>? ORDER BY position LIMIT 3",
            (query.after,),
        ).fetchall()
        return WorkspacePage(
            workspaces=tuple(self._record(r) for r in rows[:2]),
            next_after=rows[1]["position"] if len(rows) > 2 else None,
        )
