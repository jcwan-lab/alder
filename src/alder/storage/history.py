"""Ordered messages and file checkpoints. TaskService serializes this connection."""

import sqlite3
from hashlib import sha256

from alder.contracts.filing import (
    ConversationInfo,
    ConversationRef,
    ConversationsPage,
    ConversationTitle,
    FileEvent,
    FileState,
    HistoryPage,
    HistoryQuery,
    Message,
    Stage,
)
from alder.contracts.model_options import ModelReceipt, ReplyTiming
from alder.contracts.tasks import Checkpoint, RunQuery


class Conflict(Exception):
    """Stale state or wrong owner. Don't expose the other task."""


class PlanConflict(Conflict):
    """A decision or plan has been invalidated."""


def migrate(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE messages (
        position INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL,
        id TEXT UNIQUE NOT NULL, seq INTEGER NOT NULL,
        run_id TEXT UNIQUE, text TEXT, answer TEXT, turn INTEGER,
        UNIQUE(owner,seq), CHECK ((run_id IS NULL) != (text IS NULL)))""")
    db.execute("""CREATE TABLE file_runs (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, seq INTEGER NOT NULL,
        stage TEXT NOT NULL, payload TEXT NOT NULL)""")
    db.execute("""CREATE TABLE file_events (
        id TEXT NOT NULL, seq INTEGER NOT NULL CHECK(seq>0), stage TEXT NOT NULL, digest TEXT NOT NULL,
        PRIMARY KEY(id,seq))""")
    for row in db.execute("SELECT payload FROM main.tasks ORDER BY position"):
        start = Checkpoint.model_validate_json(row[0]).start
        if not start.keep:
            raise Conflict
        append(db, start.conversation_id, start.message_id, run_id=start.request_id)
    db.execute("PRAGMA user_version=2")


def append(
    db: sqlite3.Connection,
    owner: str,
    key: str,
    *,
    run_id: str | None = None,
    text: str | None = None,
    turn: int | None = None,
) -> None:
    try:
        db.execute(
            """INSERT INTO messages(owner,id,seq,run_id,text,turn)
            SELECT ?,?,coalesce(max(seq),0)+1,?,?,? FROM messages WHERE owner=?""",
            (owner, key, run_id, text, turn, owner),
        )
    except sqlite3.IntegrityError as exc:
        raise Conflict from exc


class History:
    def __init__(self, db: sqlite3.Connection) -> None:
        self.db = db
        # Additive metadata and indexes for existing v2 stores. Keep message sequence untouched.
        db.execute("""CREATE TABLE IF NOT EXISTS reply_timings (
            message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
            payload TEXT NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS model_receipts (
            message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
            payload TEXT NOT NULL)""")
        db.execute("""CREATE TABLE IF NOT EXISTS conversation_titles (
            owner TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL)""")
        db.execute("CREATE INDEX IF NOT EXISTS idx_messages_owner_pos ON messages(owner, position)")
        db.execute(
            "CREATE INDEX IF NOT EXISTS idx_file_runs_owner_stage ON file_runs(owner, stage)"
        )

    def rename(self, change: ConversationTitle) -> ConversationTitle:
        with self.db:
            result = self.db.execute(
                """INSERT INTO conversation_titles(owner, title)
                   SELECT ?, ? WHERE EXISTS (SELECT 1 FROM messages WHERE owner=?)
                   ON CONFLICT(owner) DO UPDATE SET title=excluded.title WHERE NOT ?""",
                (change.conversation_id, change.title, change.conversation_id, change.only_if_untitled),
            )
            if result.rowcount != 1:
                raise Conflict
        return change

    def delete(self, ref: ConversationRef) -> ConversationRef:
        """Delete one conversation's saved messages and title; block if a file run is active."""
        with self.db:
            active = self.db.execute(
                "SELECT 1 FROM file_runs WHERE owner=? AND stage IN (?,?,?,?,?)",
                (
                    ref.conversation_id,
                    Stage.QUESTION,
                    Stage.PLANNING,
                    Stage.REVIEW,
                    Stage.APPLYING,
                    Stage.UNDOING,
                ),
            ).fetchone()
            if active is not None:
                raise Conflict
            self.db.execute("DELETE FROM messages WHERE owner=?", (ref.conversation_id,))
            self.db.execute("DELETE FROM conversation_titles WHERE owner=?", (ref.conversation_id,))
        return ref

    def conversations(self, query: RunQuery) -> ConversationsPage:
        rows = self.db.execute(
            """SELECT owner,max(position) AS pos,max(seq) AS last_seq,
            (SELECT title FROM conversation_titles t WHERE t.owner=m.owner) AS title,
            (SELECT count(*) FROM file_runs f WHERE f.owner=m.owner AND stage=?) AS pending
            FROM messages m GROUP BY owner HAVING ?=0 OR max(position)<?
            ORDER BY pos DESC LIMIT ?""",
            (Stage.REVIEW, query.before, query.before, query.limit + 1),
        ).fetchall()
        cursor = rows[query.limit - 1]["pos"] if len(rows) > query.limit else None
        older = (
            self.db.execute(
                """SELECT count(*) FROM file_runs WHERE stage=? AND owner IN
            (SELECT owner FROM messages GROUP BY owner HAVING max(position)<?)""",
                (Stage.REVIEW, cursor),
            ).fetchone()[0]
            if cursor
            else 0
        )
        return ConversationsPage(
            older_pending=older,
            conversations=tuple(
                ConversationInfo(
                    conversation_id=r["owner"],
                    last_seq=r["last_seq"],
                    pending=r["pending"],
                    title=r["title"],
                )
                for r in rows[: query.limit]
            ),
            next_before=cursor,
        )

    @staticmethod
    def _message(row: sqlite3.Row) -> Message:
        return Message(
            conversation_id=row["owner"],
            message_id=row["id"],
            seq=row["seq"],
            file_task=bool(row["file_task"]),
            run_id=row["run_id"],
            text=row["text"],
            answer=row["answer"],
            timing=ReplyTiming.model_validate_json(row["timing"]) if row["timing"] else None,
            receipt=ModelReceipt.model_validate_json(row["receipt"]) if row["receipt"] else None,
        )

    def page(self, query: HistoryQuery) -> HistoryPage:
        rows = self.db.execute(
            """SELECT *, (SELECT payload FROM model_receipts WHERE message_id=m.id) AS receipt,
                (SELECT payload FROM reply_timings WHERE message_id=m.id) AS timing,
            EXISTS(SELECT 1 FROM file_runs WHERE id=m.run_id) AS file_task FROM messages m WHERE owner=? AND seq>?
            ORDER BY seq LIMIT 33""",
            (query.conversation_id, query.after),
        )
        items: list[Message] = []
        size = 0
        for row in rows:
            entry = self._message(row)
            if entry.seq != query.after + len(items) + 1:
                raise Conflict
            size += len(entry.model_dump_json().encode()) + 1
            if (items and size > 32000) or size > 250000 or len(items) == 32:
                if not items:
                    raise Conflict
                return HistoryPage(messages=tuple(items), next_after=items[-1].seq)
            items.append(entry)
        if not items:
            raise Conflict
        return HistoryPage(messages=tuple(items), next_after=None)

    def reserve(
        self, owner: str, key: str, text: str, turn: int, *, allow_new: bool
    ) -> Message | None:
        with self.db:
            row = self.db.execute(
                """SELECT *,0 AS file_task,(SELECT payload FROM model_receipts WHERE message_id=m.id) AS receipt,
                (SELECT payload FROM reply_timings WHERE message_id=m.id) AS timing
                FROM messages m WHERE id=?""",
                (key,),
            ).fetchone()
            if row:
                entry = self._message(row)
                if (
                    entry.conversation_id != owner
                    or entry.text != text
                    or row["turn"] != turn
                    or not entry.answer
                ):
                    raise Conflict
                return entry
            if (
                not allow_new
                or self.db.execute("SELECT 1 FROM temp.tasks WHERE message=?", (key,)).fetchone()
            ):
                raise Conflict
            append(self.db, owner, key, text=text, turn=turn)
        return None

    def finish(
        self,
        owner: str,
        key: str,
        answer: str,
        receipt: ModelReceipt | None = None,
        timing: ReplyTiming | None = None,
    ) -> None:
        with self.db:
            changed = self.db.execute(
                """UPDATE messages SET answer=?
                WHERE id=? AND owner=? AND text IS NOT NULL AND answer IS NULL""",
                (answer, key, owner),
            )
            if changed.rowcount != 1:
                raise Conflict
            if timing:
                self.db.execute(
                    "INSERT INTO reply_timings(message_id,payload) VALUES(?,?)",
                    (key, timing.model_dump_json()),
                )
            if receipt:
                self.db.execute(
                    "INSERT INTO model_receipts(message_id,payload) VALUES(?,?)",
                    (key, receipt.model_dump_json()),
                )

    def load(self, key: str) -> FileState | None:
        row = self.db.execute(
            """SELECT r.*,m.id AS msg,m.owner AS linked,e.digest AS digest FROM file_runs r
            LEFT JOIN file_events e ON r.id=e.id AND r.seq=e.seq
            LEFT JOIN messages m ON m.run_id=r.id WHERE r.id=?""",
            (key,),
        ).fetchone()
        if not row:
            return None
        state = FileState.model_validate_json(row["payload"])
        count, last = self.db.execute(
            "SELECT count(*),max(seq) FROM file_events WHERE id=?", (key,)
        ).fetchone()
        if (
            sha256(row["payload"].encode()).hexdigest() != row["digest"]
            or state.start.request_id != key
            or state.start.conversation_id != row["owner"]
            or row["linked"] != row["owner"]
            or state.start.message_id != row["msg"]
            or state.stage != row["stage"]
            or state.seq != row["seq"]
            or count != state.seq
            or last != state.seq
            or self.events(key, state.seq - 1) != (FileEvent(seq=state.seq, stage=state.stage),)
        ):
            raise Conflict
        return state

    def events(self, key: str, after: int) -> tuple[FileEvent, ...]:
        return tuple(
            FileEvent(seq=r[0], stage=r[1])
            for r in self.db.execute(
                "SELECT seq,stage FROM file_events WHERE id=? AND seq>? ORDER BY seq LIMIT 32",
                (key, after),
            )
        )

    def interrupted(self) -> list[str]:
        return [
            r[0]
            for r in self.db.execute(
                "SELECT id FROM file_runs WHERE stage IN (?,?,?)",
                (Stage.PLANNING, Stage.APPLYING, Stage.UNDOING),
            )
        ]

    def check_available(self, key: str, message_id: str) -> None:
        if (
            self.db.execute(
                "SELECT 1 FROM messages WHERE id=? OR run_id=?", (message_id, key)
            ).fetchone()
            or self.db.execute(
                "SELECT 1 FROM temp.tasks WHERE id=? OR message=?", (key, message_id)
            ).fetchone()
        ):
            raise Conflict

    def save(self, state: FileState) -> None:
        key = state.start.request_id
        owner = state.start.conversation_id
        payload = state.model_dump_json()
        digest = sha256(payload.encode()).hexdigest()
        with self.db:
            if state.seq == 1:
                self.check_available(key, state.start.message_id)
                append(self.db, owner, state.start.message_id, run_id=key)
                self.db.execute(
                    "INSERT INTO file_runs VALUES (?,?,?,?,?)",
                    (key, owner, state.seq, state.stage, payload),
                )
            else:
                changed = self.db.execute(
                    """UPDATE file_runs SET seq=?,stage=?,payload=?
                    WHERE id=? AND owner=? AND seq=?""",
                    (state.seq, state.stage, payload, key, owner, state.seq - 1),
                )
                if changed.rowcount != 1:
                    raise PlanConflict
            self.db.execute(
                "INSERT INTO file_events VALUES(?,?,?,?)", (key, state.seq, state.stage, digest)
            )
