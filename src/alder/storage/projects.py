"""Durable project profiles and optimistic edits in the application's private database."""

import sqlite3
from pathlib import Path
from uuid import uuid4

from alder.contracts.projects import (
    MemoryPreview,
    MemoryReceipt,
    ProjectPage,
    ProjectProfile,
    ProjectRecord,
    ProjectRef,
    ProjectSave,
)
from alder.contracts.sandbox import Root
from alder.contracts.workspaces import WorkspaceProfile, WorkspaceQuery

from .history import PlanConflict
from .workspaces import WorkspaceStore


def migrate_projects(db: sqlite3.Connection) -> None:
    """Run under TaskStore's exclusive transaction, before installing app triggers."""
    columns = {row[1] for row in db.execute("PRAGMA table_info(local_projects)")}
    if "main_conversation_id" in columns:
        return
    db.execute("""CREATE TABLE projects_v6 (
        position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
        station_id TEXT REFERENCES local_workspaces(id),
        request_id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL CHECK(revision>0),
        profile TEXT NOT NULL,
        main_conversation_id TEXT NOT NULL UNIQUE CHECK(length(main_conversation_id)=32))""")
    if columns:
        db.execute("""INSERT INTO projects_v6
            SELECT position,id,station_id,request_id,revision,profile,lower(hex(randomblob(16)))
            FROM local_projects""")
        db.execute("DROP TABLE local_projects")
    db.execute("ALTER TABLE projects_v6 RENAME TO local_projects")


class ProjectStore:
    def __init__(self, db: sqlite3.Connection) -> None:
        self.db = db
        migrate_projects(db)

        db.execute("""CREATE TABLE IF NOT EXISTS deleted_project_requests (
            request_id TEXT PRIMARY KEY)""")
        db.execute("""CREATE TABLE IF NOT EXISTS memory_confirmations (
            candidate_id TEXT PRIMARY KEY, station_id TEXT NOT NULL,
            project_id TEXT NOT NULL, revision INTEGER NOT NULL,
            field TEXT NOT NULL, source TEXT NOT NULL,
            confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)""")

    def receipt(self, key: str, stations: WorkspaceStore) -> MemoryReceipt | None:
        row = self.db.execute(
            "SELECT * FROM memory_confirmations WHERE candidate_id=?", (key,)
        ).fetchone()
        if not row:
            return None
        # Replaying a confirmation must never restore an earlier profile or its contents.
        project = self.find(row["project_id"])
        if not project or project.station_id != row["station_id"]:
            raise PlanConflict
        if row["field"] == "station_guide":
            return MemoryReceipt(candidate_id=key, station=stations.find(project.station_id))
        return MemoryReceipt(candidate_id=key, project=project)

    def confirm(self, draft: MemoryPreview, stations: WorkspaceStore) -> MemoryReceipt:
        with self.db:
            project = self.find(draft.project_id)
            if (
                not project
                or project.station_id != draft.station_id
                or project.revision != draft.revision
            ):
                raise PlanConflict
            # Record provenance, never a second copy of the text or the chat transcript.
            self.db.execute(
                "INSERT INTO memory_confirmations(candidate_id,station_id,project_id,revision,field,source)"
                " VALUES (?,?,?,?,?,?)",
                (
                    draft.candidate_id,
                    draft.station_id,
                    draft.project_id,
                    draft.revision,
                    draft.field,
                    draft.source,
                ),
            )
            if draft.field == "station_guide":
                station = stations.find(draft.station_id)
                if station is None or station.profile.guide != draft.previous:
                    raise PlanConflict
                profile = WorkspaceProfile.model_validate(
                    station.profile.model_copy(update={"guide": draft.value})
                )
                self.db.execute(
                    "UPDATE local_workspaces SET profile=? WHERE id=?",
                    (profile.model_dump_json(), draft.station_id),
                )
            else:
                updated = ProjectProfile.model_validate(
                    project.profile.model_copy(update={draft.field: draft.value})
                )
                self._edit(draft.project_id, draft.station_id, draft.revision, updated)
            receipt = self.receipt(draft.candidate_id, stations)
            if receipt is None:
                raise PlanConflict
            return receipt

    def _record(self, row: sqlite3.Row) -> ProjectRecord:
        folder = self.db.execute(
            "SELECT label FROM project_roots WHERE project=?", (row["id"],)
        ).fetchone()
        return ProjectRecord(
            folder_label=folder["label"] if folder else None,
            # Existing scoped IPC uses station_id as a binding key. Standalone
            # projects use their own ID and never create a directory grant.
            station_id=row["station_id"] or row["id"],
            main_conversation_id=row["main_conversation_id"],
            project_id=row["id"],
            revision=row["revision"],
            profile=ProjectProfile.model_validate_json(row["profile"]),
        )

    def find(self, key: str) -> ProjectRecord | None:
        row = self.db.execute(
            "SELECT p.* FROM local_projects p WHERE p.id=?",
            (key,),
        ).fetchone()
        return self._record(row) if row else None

    def selection_replayed(self, request: ProjectSave) -> bool:
        return (
            self.db.execute(
                "SELECT 1 FROM project_roots r JOIN local_projects p ON r.project=p.id "
                "WHERE p.request_id=? AND r.selection=?",
                (request.request_id, request.folder_selection),
            ).fetchone()
            is not None
        )

    def save(self, request: ProjectSave, root: Root | None = None) -> ProjectRecord:
        with self.db:
            if (
                request.station_id is not None
                and request.station_id != request.project_id
                and not self.db.execute(
                    "SELECT 1 FROM local_workspaces WHERE id=?", (request.station_id,)
                ).fetchone()
            ):
                raise PlanConflict
            if request.project_id is None:
                if self.db.execute(
                    "SELECT 1 FROM deleted_project_requests WHERE request_id=?",
                    (request.request_id,),
                ).fetchone():
                    raise PlanConflict
                key = uuid4().hex
                self.db.execute(
                    "INSERT INTO local_projects(id,station_id,request_id,revision,profile,main_conversation_id) "
                    "VALUES (?,?,?,1,?,?) ON CONFLICT(request_id) DO NOTHING",
                    (
                        key,
                        request.station_id,
                        request.request_id,
                        request.profile.model_dump_json(),
                        uuid4().hex,
                    ),
                )
                row = self.db.execute(
                    "SELECT * FROM local_projects WHERE request_id=?", (request.request_id,)
                ).fetchone()
                if request.folder_selection and row["id"] == key:
                    if root is None:
                        raise PlanConflict
                    self.db.execute(
                        "INSERT INTO project_roots VALUES(?,?,?,?,?)",
                        (
                            key,
                            request.folder_selection,
                            f"{root.device}:{root.inode}",
                            root.path,
                            Path(root.path).name,
                        ),
                    )
                link = self.db.execute(
                    "SELECT selection FROM project_roots WHERE project=?", (row["id"],)
                ).fetchone()
                if request.folder_selection != (link["selection"] if link else None):
                    raise PlanConflict
                current = self._record(row)
                if row["station_id"] != request.station_id or current.profile != request.profile:
                    raise PlanConflict
                return current
            if request.revision is None:
                raise PlanConflict
            return self._edit(
                request.project_id,
                request.station_id or request.project_id,
                request.revision,
                request.profile,
            )

    def delete(self, ref: ProjectRef) -> ProjectRef:
        """Remove one exact revision and its private settings, never the workspace files."""
        with self.db:
            row = self.db.execute(
                "DELETE FROM local_projects WHERE id=? AND coalesce(station_id,id)=? AND revision=? "
                "RETURNING request_id",
                (ref.project_id, ref.station_id, ref.revision),
            ).fetchone()
            if row is None:
                raise PlanConflict
            self.db.execute("DELETE FROM project_search_access WHERE project=?", (ref.project_id,))
            self.db.execute("DELETE FROM project_roots WHERE project=?", (ref.project_id,))
            self.db.execute(
                "INSERT INTO deleted_project_requests(request_id) VALUES (?)", (row["request_id"],)
            )
            self.db.execute(
                "DELETE FROM memory_confirmations WHERE project_id=?", (ref.project_id,)
            )
            self.db.execute(
                "DELETE FROM preferences WHERE scope_type='project' AND scope_id=?",
                (ref.project_id,),
            )
        return ref

    def _edit(
        self, key: str, station_id: str, revision: int, profile: ProjectProfile
    ) -> ProjectRecord:
        changed = self.db.execute(
            "UPDATE local_projects SET profile=?,revision=revision+1 "
            "WHERE id=? AND coalesce(station_id,id)=? AND revision=?",
            (profile.model_dump_json(), key, station_id, revision),
        )
        record = self.find(key)
        if changed.rowcount != 1 or record is None:
            raise PlanConflict
        return record

    def page(self, query: WorkspaceQuery) -> ProjectPage:
        # A full profile can contain several multibyte paragraphs and escaped characters.
        rows = self.db.execute(
            "SELECT p.* FROM local_projects p WHERE p.position>? ORDER BY p.position LIMIT 2",
            (query.after,),
        ).fetchall()
        return ProjectPage(
            projects=tuple(self._record(row) for row in rows[:1]),
            next_after=rows[0]["position"] if len(rows) > 1 else None,
        )
