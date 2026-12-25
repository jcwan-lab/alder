"""Durable project profiles and optimistic edits in the application's private database."""

import sqlite3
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
from alder.contracts.workspaces import WorkspaceProfile, WorkspaceQuery

from .history import PlanConflict
from .workspaces import WorkspaceStore


class ProjectStore:
    def __init__(self, db: sqlite3.Connection) -> None:
        self.db = db
        db.execute("""CREATE TABLE IF NOT EXISTS local_projects (
            position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
            station_id TEXT NOT NULL REFERENCES local_workspaces(id),
            request_id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL CHECK(revision>0),
            profile TEXT NOT NULL)""")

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

    @staticmethod
    def _record(row: sqlite3.Row) -> ProjectRecord:
        return ProjectRecord(
            station_id=row["station_id"],
            project_id=row["id"],
            revision=row["revision"],
            profile=ProjectProfile.model_validate_json(row["profile"]),
        )

    def find(self, key: str) -> ProjectRecord | None:
        row = self.db.execute(
            "SELECT p.* FROM local_projects p JOIN local_workspaces w ON p.station_id=w.id "
            "WHERE p.id=?",
            (key,),
        ).fetchone()
        return self._record(row) if row else None

    def save(self, request: ProjectSave) -> ProjectRecord:
        with self.db:
            if not self.db.execute(
                "SELECT 1 FROM local_workspaces WHERE id=?", (request.station_id,)
            ).fetchone():
                raise PlanConflict
            if request.project_id is None:
                if self.db.execute(
                    "SELECT 1 FROM deleted_project_requests WHERE request_id=?",
                    (request.request_id,),
                ).fetchone():
                    raise PlanConflict
                key = uuid4().hex
                self.db.execute(
                    "INSERT INTO local_projects(id,station_id,request_id,revision,profile) "
                    "VALUES (?,?,?,1,?) ON CONFLICT(request_id) DO NOTHING",
                    (
                        key,
                        request.station_id,
                        request.request_id,
                        request.profile.model_dump_json(),
                    ),
                )
                row = self.db.execute(
                    "SELECT * FROM local_projects WHERE request_id=?", (request.request_id,)
                ).fetchone()
                current = self._record(row)
                if current.station_id != request.station_id or current.profile != request.profile:
                    raise PlanConflict
                return current
            if request.revision is None:
                raise PlanConflict
            return self._edit(
                request.project_id, request.station_id, request.revision, request.profile
            )

    def delete(self, ref: ProjectRef) -> ProjectRef:
        """Remove one exact revision and its private settings, never the workspace files."""
        with self.db:
            row = self.db.execute(
                "DELETE FROM local_projects WHERE id=? AND station_id=? AND revision=? "
                "RETURNING request_id",
                (ref.project_id, ref.station_id, ref.revision),
            ).fetchone()
            if row is None:
                raise PlanConflict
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
            "WHERE id=? AND station_id=? AND revision=?",
            (profile.model_dump_json(), key, station_id, revision),
        )
        record = self.find(key)
        if changed.rowcount != 1 or record is None:
            raise PlanConflict
        return record

    def page(self, query: WorkspaceQuery) -> ProjectPage:
        # A full profile can contain several multibyte paragraphs and escaped characters.
        rows = self.db.execute(
            "SELECT p.* FROM local_projects p JOIN local_workspaces w ON p.station_id=w.id "
            "WHERE p.position>? ORDER BY p.position LIMIT 2",
            (query.after,),
        ).fetchall()
        return ProjectPage(
            projects=tuple(self._record(row) for row in rows[:1]),
            next_after=rows[0]["position"] if len(rows) > 1 else None,
        )
