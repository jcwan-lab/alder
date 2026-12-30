"""Single-owner SQLite snapshots and ordered events. Non-retained tasks stay in RAM."""

import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from alder.contracts.enums import TaskStatus
from alder.contracts.settings import ModelProfile, ProfileState
from alder.contracts.tasks import Checkpoint, Event, RunPage, RunQuery, Subscription

from .history import Conflict, History, append, migrate
from .projects import migrate_projects
from .workspaces import migrate_project_roots

__all__ = ["Conflict", "TaskStore"]


class TaskStore:
    """All access serialized by TaskService, with SQL CAS as the durable guard."""

    def __init__(self, path: Path | None = None) -> None:
        self.db = sqlite3.connect(path or ":memory:", check_same_thread=False, timeout=1)
        self.db.row_factory = sqlite3.Row
        self.persistent = path is not None
        try:
            self.db.execute("PRAGMA temp_store=MEMORY")
            self.db.execute("PRAGMA locking_mode=EXCLUSIVE")
            self.db.execute("BEGIN EXCLUSIVE")
            version = self.db.execute("PRAGMA user_version").fetchone()[0]
            if not 0 <= version <= 7:
                raise ValueError("Unsupported task schema")
            if path is not None and 0 < version < 7:
                # EXCLUSIVE locking mode keeps ownership across this commit.
                # SQLite backup cannot run inside our write transaction.
                self.db.commit()
                snapshot = path.with_name(f"{path.name}.v{version}.{uuid4().hex}.bak")
                self.backup(snapshot)
                self.db.execute("BEGIN EXCLUSIVE")
            if version == 0:
                if self.db.execute("SELECT 1 FROM sqlite_master WHERE type='table'").fetchone():
                    raise ValueError("Not an empty database")
                self._tables("main")
            if version < 2:
                migrate(self.db)
            self.history = History(self.db)
            self.db.execute("""CREATE TABLE IF NOT EXISTS model_profile (
                singleton INTEGER PRIMARY KEY CHECK(singleton=1), metadata TEXT NOT NULL)""")
            self.db.execute("""CREATE TABLE IF NOT EXISTS additional_model_profiles (
                provider TEXT PRIMARY KEY, metadata TEXT NOT NULL)""")
            if version < 3:
                # History installs reply timings, model receipts and title indexes
                # on both early and late v2 databases without rewriting messages.
                self.db.execute("PRAGMA user_version=3")
            # Legacy project documents are read-only archives. Removing a project
            # must never cascade into its documents, versions or save receipts.
            if version:
                self.db.execute("DROP TRIGGER IF EXISTS erase_project_artifacts")
            if version < 6:
                migrate_projects(self.db)
                self.db.execute("PRAGMA user_version=6")
            if version < 7:
                migrate_project_roots(self.db)
                self.db.execute("PRAGMA user_version=7")
            self._tables("temp")
            self.db.commit()
        except Exception:
            self.db.close()
            raise

    def _tables(self, schema: str) -> None:
        self.db.execute(f"""CREATE TABLE {schema}.tasks (
            position INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
            message TEXT UNIQUE NOT NULL, seq INTEGER NOT NULL CHECK(seq>0),
            status TEXT NOT NULL, payload TEXT NOT NULL)""")
        self.db.execute(f"""CREATE TABLE {schema}.events (
            id TEXT NOT NULL, seq INTEGER NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(id,seq))""")

    def close(self) -> None:
        self.db.close()

    def read_profile(self) -> ProfileState:
        row = self.db.execute("SELECT metadata FROM model_profile WHERE singleton=1").fetchone()
        others = self.db.execute("SELECT metadata FROM additional_model_profiles ORDER BY rowid")
        return ProfileState(
            profile=ModelProfile.model_validate_json(row[0]) if row else None,
            others=tuple(ModelProfile.model_validate_json(r[0]) for r in others),
        )

    def write_profile(self, state: ProfileState) -> ProfileState:
        if not self.persistent:
            raise Conflict
        with self.db:
            self.db.execute("DELETE FROM additional_model_profiles")
            self.db.executemany(
                "INSERT INTO additional_model_profiles VALUES(?,?)",
                ((p.provider, p.model_dump_json()) for p in state.others),
            )
            if state.profile is None:
                self.db.execute("DELETE FROM model_profile WHERE singleton=1")
            else:
                self.db.execute(
                    "INSERT INTO model_profile VALUES(1,?) "
                    "ON CONFLICT(singleton) DO UPDATE SET metadata=excluded.metadata",
                    (state.profile.model_dump_json(),),
                )
            return self.read_profile()

    def backup(self, target: Path) -> None:
        with target.open("xb"):
            target.chmod(0o600)
        with closing(sqlite3.connect(target)) as other:
            self.db.backup(other)

    def _load_row(self, schema: str, row: sqlite3.Row) -> Checkpoint:
        run_id = row["id"]
        value = Checkpoint.model_validate_json(row["payload"])
        if (
            value.start.request_id != run_id
            or value.start.keep != (schema == "main")
            or value.seq != row["seq"]
            or value.status != row["status"]
            or value.start.message_id != row["message"]
        ):
            raise Conflict
        if (
            value.start.keep
            and not self.db.execute(
                "SELECT 1 FROM messages WHERE id=? AND owner=? AND run_id=?",
                (value.start.message_id, value.start.conversation_id, run_id),
            ).fetchone()
        ):
            raise Conflict
        latest = self.db.execute(
            f"SELECT seq,payload FROM {schema}.events WHERE id=? ORDER BY seq DESC LIMIT 1",
            (run_id,),
        ).fetchone()
        if (
            not latest
            or latest["seq"] != value.seq
            or Event.model_validate_json(latest["payload"])
            != Event(
                run_id=run_id,
                conversation_id=value.start.conversation_id,
                seq=value.seq,
                status=value.status,
                phase=value.phase,
            )
        ):
            raise Conflict
        return value

    def find(self, run_id: str) -> Checkpoint | None:
        for schema in ("temp", "main"):
            row = self.db.execute(f"SELECT * FROM {schema}.tasks WHERE id=?", (run_id,)).fetchone()
            if row:
                return self._load_row(schema, row)
        return None

    def unfinished(self) -> list[str]:
        return [
            r[0]
            for r in self.db.execute(
                "SELECT id FROM main.tasks WHERE status IN (?,?)",
                (TaskStatus.PENDING, TaskStatus.RUNNING),
            )
        ]

    def retained(self, query: RunQuery) -> RunPage:
        rows = self.db.execute(
            """SELECT * FROM main.tasks WHERE (?=0 OR position<?)
            ORDER BY position DESC LIMIT ?""",
            (query.before, query.before, query.limit + 1),
        ).fetchall()
        runs = [self._load_row("main", row).snapshot() for row in rows[: query.limit]]
        return RunPage(
            runs=tuple(runs),
            next_before=rows[query.limit - 1]["position"] if len(rows) > query.limit else None,
        )

    def save(self, state: Checkpoint) -> None:
        key = state.start.request_id
        schema = "main" if state.start.keep else "temp"
        event = Event(
            run_id=key,
            conversation_id=state.start.conversation_id,
            seq=state.seq,
            status=state.status,
            phase=state.phase,
        )
        with self.db:
            if state.seq == 1:
                if self.db.execute(
                    "SELECT 1 FROM messages WHERE id=? OR run_id=?", (state.start.message_id, key)
                ).fetchone():
                    raise Conflict
                if state.start.keep:
                    append(self.db, state.start.conversation_id, state.start.message_id, run_id=key)
                for table in ("main.tasks", "temp.tasks"):
                    if self.db.execute(
                        f"SELECT 1 FROM {table} WHERE message=? OR id=?",
                        (state.start.message_id, key),
                    ).fetchone():
                        raise Conflict
                self.db.execute(
                    f"INSERT INTO {schema}.tasks (id,message,seq,status,payload) VALUES(?,?,?,?,?)",
                    (key, state.start.message_id, state.seq, state.status, state.model_dump_json()),
                )
            else:
                updated = self.db.execute(
                    f"""UPDATE {schema}.tasks SET seq=?,status=?,payload=?
                    WHERE id=? AND seq=?""",
                    (state.seq, state.status, state.model_dump_json(), key, state.seq - 1),
                )
                if updated.rowcount != 1:
                    raise Conflict
            self.db.execute(
                f"INSERT INTO {schema}.events VALUES(?,?,?)",
                (key, event.seq, event.model_dump_json()),
            )

    def replay(self, request: Subscription, keep: bool) -> tuple[Event, ...]:
        schema = "main" if keep else "temp"
        rows = self.db.execute(
            f"SELECT payload FROM {schema}.events WHERE id=? AND seq>? ORDER BY seq LIMIT 32",
            (request.run_id, request.after_seq),
        )
        events = tuple(Event.model_validate_json(row[0]) for row in rows)
        for seq, event in enumerate(events, request.after_seq + 1):
            if (
                event.seq != seq
                or event.run_id != request.run_id
                or event.conversation_id != request.conversation_id
            ):
                raise Conflict
        return events
