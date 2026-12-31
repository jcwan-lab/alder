"""All reads and transactions run under TaskService's shared SQLite lock."""

import sqlite3
from collections.abc import Callable, Iterator

from alder.contracts.projects import ProjectRef
from alder.contracts.work import Discussion, ListEntry, Origin, Page, Phase, Pin, Record, Summary

from .history import PlanConflict

ACTIVE = (Phase.QUEUED, Phase.BLOCKED, Phase.RUNNING)


class WorkStore:
    def __init__(self, db: sqlite3.Connection) -> None:
        self.db = db
        with db:
            db.execute("""CREATE TABLE IF NOT EXISTS work_sessions(
                position INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL,
                id TEXT UNIQUE NOT NULL, head TEXT UNIQUE NOT NULL, phase TEXT NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS work_runs(
                id TEXT PRIMARY KEY, session TEXT NOT NULL, revision INTEGER NOT NULL,
                payload TEXT NOT NULL, UNIQUE(session,revision))""")
            db.execute("""CREATE TABLE IF NOT EXISTS work_requests(
                id TEXT PRIMARY KEY, project TEXT NOT NULL, fingerprint TEXT NOT NULL)""")
            db.execute("""CREATE TABLE IF NOT EXISTS work_discussions(
                session TEXT PRIMARY KEY, payload TEXT NOT NULL)""")
            db.execute("""CREATE TRIGGER IF NOT EXISTS delete_work_discussion
                AFTER DELETE ON work_sessions BEGIN
                DELETE FROM work_discussions WHERE session=OLD.id; END""")
            db.execute("""CREATE TRIGGER IF NOT EXISTS cancel_work_discussion
                AFTER UPDATE OF phase ON work_sessions WHEN NEW.phase='cancelled' BEGIN
                DELETE FROM work_discussions WHERE session=NEW.id; END""")
            db.execute("""CREATE TRIGGER IF NOT EXISTS delete_project_work AFTER DELETE ON local_projects
                BEGIN
                  DELETE FROM work_runs WHERE session IN (SELECT id FROM work_sessions WHERE project=OLD.id);
                  DELETE FROM work_sessions WHERE project=OLD.id;
                  DELETE FROM work_requests WHERE project=OLD.id;
                END""")
            # Existing databases may still have legacy adoption rows.
            if db.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_adoptions'"
            ).fetchone():
                db.execute("""CREATE TRIGGER IF NOT EXISTS clear_work_adoption AFTER DELETE ON work_sessions
                    BEGIN DELETE FROM work_adoptions WHERE session=OLD.id; END""")
            # A request that crossed the provider boundary might already have been billed.
            for record in list(self.active()):
                self.change(record, Phase.PAUSED)

    def discussion(self, record: Record) -> Discussion | None:
        if record.origin != Origin.FEISHU or not record.source:
            return None
        row = self.db.execute(
            """SELECT d.payload FROM work_discussions d JOIN work_sessions s ON s.id=d.session
               WHERE s.project=? AND s.id=? AND s.head=? AND s.phase!='cancelled'""",
            (record.project.project_id, record.work_session_id, record.run_id),
        ).fetchone()
        if row is None:
            return None
        result = Discussion.model_validate_json(row[0])
        if result.through.chat != record.source.chat:
            raise PlanConflict
        return result

    def save_discussion(self, record: Record, value: Discussion) -> None:
        if (
            record.origin != Origin.FEISHU
            or not record.source
            or record.source.chat != value.through.chat
        ):
            raise PlanConflict
        changed = self.db.execute(
            """INSERT INTO work_discussions(session,payload)
               SELECT id,? FROM work_sessions WHERE project=? AND id=? AND head=? AND phase!='cancelled'
               ON CONFLICT(session) DO UPDATE SET payload=excluded.payload""",
            (
                value.model_dump_json(),
                record.project.project_id,
                record.work_session_id,
                record.run_id,
            ),
        )
        if changed.rowcount != 1:
            raise PlanConflict

    def active(self) -> Iterator[Record]:
        rows = self.db.execute(
            """SELECT r.payload FROM work_sessions s
            JOIN work_runs r ON s.head=r.id WHERE s.phase IN (?,?,?) ORDER BY s.position""",
            ACTIVE,
        )
        for row in rows.fetchall():
            yield Record.model_validate_json(row[0])

    def claim(self, project: str, request: str, digest: str) -> bool:
        row = self.db.execute(
            "SELECT project,fingerprint FROM work_requests WHERE id=?", (request,)
        ).fetchone()
        if row:
            if (row[0], row[1]) != (project, digest):
                raise PlanConflict
            return False
        self.db.execute("INSERT INTO work_requests VALUES(?,?,?)", (request, project, digest))
        return True

    def insert(self, record: Record) -> None:
        args = (record.run_id, record.phase, record.work_session_id, record.project.project_id)
        if record.previous_run_id:
            updated = self.db.execute(
                """UPDATE work_sessions SET head=?,phase=?
                WHERE id=? AND project=? AND head=?""",
                (*args, record.previous_run_id),
            )
            if updated.rowcount != 1:
                raise PlanConflict
        else:
            self.db.execute(
                "INSERT INTO work_sessions(head,phase,id,project) VALUES(?,?,?,?)", args
            )
        self.db.execute(
            "INSERT INTO work_runs VALUES(?,?,?,?)",
            (record.run_id, record.work_session_id, record.revision, record.model_dump_json()),
        )

    def get(self, project: str, session: str, run: str | None = None) -> Record:
        row = self.db.execute(
            """SELECT r.payload FROM work_sessions s JOIN work_runs r
            ON r.session=s.id AND r.id=coalesce(?,s.head) WHERE s.project=? AND s.id=?""",
            (run, project, session),
        ).fetchone()
        if not row:
            raise PlanConflict
        return Record.model_validate_json(row[0])

    def match_goal(self, project: str, term: str, *, resume: bool = False) -> Record | None:
        if not term.strip():
            return None
        eligible = (
            (Phase.COMPLETED, Phase.CANCELLED, Phase.FAILED, Phase.WAITING, Phase.PAUSED)
            if resume
            else (*ACTIVE, Phase.WAITING, Phase.PAUSED)
        )
        rows = self.db.execute(
            """SELECT r.payload FROM work_sessions s JOIN work_runs r ON r.id=s.head
            WHERE s.project=? AND s.phase IN (?,?,?,?,?) AND instr(lower(json_extract(r.payload,'$.goal')),lower(?))>0
            LIMIT 2""",
            (project, *eligible, term),
        ).fetchall()
        return Record.model_validate_json(rows[0][0]) if len(rows) == 1 else None

    def current_run(self, project: str, run: str) -> Record | None:
        row = self.db.execute(
            "SELECT id FROM work_sessions WHERE project=? AND head=?", (project, run)
        ).fetchone()
        return self.get(project, row[0]) if row else None

    def change(self, record: Record, phase: Phase, **updates: object) -> Record:
        next_record = Record.model_validate(
            record.model_copy(update={**updates, "phase": phase, "version": record.version + 1})
        )
        result = self.db.execute(
            """UPDATE work_runs SET payload=? WHERE id=?
            AND json_extract(payload,'$.version')=? AND id IN (SELECT head FROM work_sessions WHERE id=?)""",
            (next_record.model_dump_json(), record.run_id, record.version, record.work_session_id),
        )
        if result.rowcount != 1:
            raise PlanConflict
        self.db.execute("UPDATE work_sessions SET phase=? WHERE head=?", (phase, record.run_id))
        return next_record

    def invalidate_review(self, session: str, corrected: bool) -> None:
        if corrected:
            # A wrongly routed project must not retain readable review content.
            self.db.execute(
                """UPDATE work_runs SET payload=json_set(payload,
                '$.phase','cancelled','$.constraints',null,'$.question',null,'$.delivery',null)
                WHERE session=?""",
                (session,),
            )

    def page(
        self,
        ref: ProjectRef,
        before: int = 0,
        detail: Record | None = None,
        *,
        exclude_synthetic: bool = False,
        brief: Callable[[Record], str | None] | None = None,
    ) -> Page:
        rows = self.db.execute(
            """SELECT s.position,r.payload FROM work_sessions s JOIN work_runs r ON s.head=r.id
            WHERE s.project=? AND (?=0 OR s.position<?)
            AND (NOT ? OR json_extract(r.payload, '$.origin') != 'synthetic') ORDER BY s.position DESC LIMIT 13""",
            (ref.project_id, before, before, exclude_synthetic),
        ).fetchall()
        counts = self.db.execute(
            """SELECT count(*) FILTER(WHERE phase IN (?,?)),
            count(*) FILTER(WHERE phase IN (?,?,?)) FROM work_sessions s JOIN work_runs r ON s.head=r.id
            WHERE s.project=? AND (NOT ? OR json_extract(r.payload, '$.origin') != 'synthetic')""",
            (
                Phase.RUNNING,
                Phase.QUEUED,
                Phase.WAITING,
                Phase.PAUSED,
                Phase.FAILED,
                ref.project_id,
                exclude_synthetic,
            ),
        ).fetchone()
        head = self.get(ref.project_id, detail.work_session_id) if detail else None
        entries: list[ListEntry] = []
        for _, payload in rows[:12]:
            record = Record.model_validate_json(payload)
            fields = record.model_dump(include=set(Summary.model_fields))
            entries.append(ListEntry(**fields, brief=brief(record) if brief else None))
        return Page(
            project=ref,
            head=Pin(
                work_session_id=head.work_session_id, run_id=head.run_id, revision=head.revision
            )
            if head
            else None,
            active=counts[0],
            waiting=counts[1],
            detail=detail,
            sessions=tuple(entries),
            next_before=rows[11][0] if len(rows) > 12 else None,
        )
