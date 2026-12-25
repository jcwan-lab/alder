"""Confirmed user preferences in the private app database. Never inferred from old runs."""

import sqlite3
from datetime import UTC, datetime
from uuid import uuid4

from alder.contracts.preferences import (
    MemorySettings,
    Preference,
    PreferenceCreate,
    PreferenceKind,
    PreferencePage,
    PreferenceQuery,
    PreferenceRef,
    PreferenceStatus,
    PreferenceUpdate,
    ScopeType,
)

from .history import Conflict, PlanConflict


class PreferenceStore:
    def __init__(self, db: sqlite3.Connection) -> None:
        self.db = db
        db.execute("""CREATE TABLE IF NOT EXISTS preferences (
            position INTEGER PRIMARY KEY AUTOINCREMENT,
            id TEXT NOT NULL UNIQUE,
            scope_type TEXT NOT NULL,
            scope_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            status TEXT NOT NULL,
            version INTEGER NOT NULL CHECK(version>0),
            source_run_id TEXT,
            payload TEXT NOT NULL)""")
        db.execute(
            "CREATE INDEX IF NOT EXISTS idx_preferences_scope "
            "ON preferences(scope_type, scope_id, kind, status)"
        )
        db.execute("""CREATE TABLE IF NOT EXISTS memory_settings (
            id INTEGER PRIMARY KEY CHECK(id=1),
            enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)))""")
        db.execute("INSERT OR IGNORE INTO memory_settings(id, enabled) VALUES (1, 1)")

    def quarantine_unbound(self) -> None:
        """Keep old window IDs reviewable, but unreachable even by an older W1 client."""
        with self.db:
            rows = self.db.execute(
                "SELECT * FROM preferences WHERE scope_type='workspace' "
                "AND scope_id NOT IN (SELECT id FROM local_workspaces) "
                "AND scope_id NOT LIKE 'unbound:%'"
            ).fetchall()
            for row in rows:
                old = self._decode(row)
                isolated = old.model_copy(
                    update={
                        "scope_id": "unbound:" + old.preference_id,
                        "version": old.version + 1,
                        "status": PreferenceStatus.PAUSED,
                        "source_run_id": None,
                    }
                )
                self.db.execute(
                    "UPDATE preferences SET scope_id=?,version=?,status=?,source_run_id=NULL,"
                    "payload=? WHERE id=?",
                    (
                        isolated.scope_id,
                        isolated.version,
                        isolated.status,
                        isolated.model_dump_json(),
                        old.preference_id,
                    ),
                )

    @staticmethod
    def _decode(row: sqlite3.Row) -> Preference:
        pref = Preference.model_validate_json(row["payload"])
        if (
            pref.preference_id != row["id"]
            or pref.scope_type != row["scope_type"]
            or pref.scope_id != row["scope_id"]
            or pref.kind != row["kind"]
            or pref.status != row["status"]
            or pref.version != row["version"]
            or pref.source_run_id != row["source_run_id"]
        ):
            raise Conflict
        return pref

    def is_enabled(self) -> bool:
        row = self.db.execute("SELECT enabled FROM memory_settings WHERE id=1").fetchone()
        return bool(row["enabled"]) if row else True

    def set_enabled(self, settings: MemorySettings) -> MemorySettings:
        with self.db:
            self.db.execute(
                "INSERT INTO memory_settings(id, enabled) VALUES (1, ?) "
                "ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled",
                (1 if settings.enabled else 0,),
            )
        return settings

    def find(self, preference_id: str) -> Preference | None:
        row = self.db.execute("SELECT * FROM preferences WHERE id=?", (preference_id,)).fetchone()
        return self._decode(row) if row else None

    def for_scope(
        self, scope_type: ScopeType, scope_id: str, kind: PreferenceKind | None = None
    ) -> tuple[Preference, ...]:
        if kind is None:
            rows = self.db.execute(
                "SELECT * FROM preferences WHERE scope_type=? AND scope_id=? ORDER BY position",
                (scope_type, scope_id),
            ).fetchall()
        else:
            rows = self.db.execute(
                "SELECT * FROM preferences WHERE scope_type=? AND scope_id=? AND kind=? "
                "ORDER BY position",
                (scope_type, scope_id, kind),
            ).fetchall()
        return tuple(self._decode(r) for r in rows)

    def create(self, request: PreferenceCreate) -> Preference:
        with self.db:
            # Idempotent re-confirmation from the same source run with identical rule payload.
            if request.source_run_id is not None or request.kind == PreferenceKind.RESEARCH_DEFAULT:
                existing_rows = self.db.execute(
                    "SELECT * FROM preferences WHERE scope_type=? AND scope_id=? "
                    "AND kind=? AND source_run_id IS ?",
                    (request.scope_type, request.scope_id, request.kind, request.source_run_id),
                ).fetchall()
                for row in existing_rows:
                    existing = self._decode(row)
                    if existing.filing == request.filing and existing.research == request.research:
                        return existing
            pref = Preference(
                preference_id=uuid4().hex,
                scope_type=request.scope_type,
                scope_id=request.scope_id,
                scope_label=request.scope_label,
                kind=request.kind,
                status=PreferenceStatus.ACTIVE,
                version=1,
                source_run_id=request.source_run_id,
                confirmed_at=datetime.now(UTC),
                filing=request.filing,
                research=request.research,
            )
            self.db.execute(
                "INSERT INTO preferences"
                "(id, scope_type, scope_id, kind, status, version, source_run_id, payload) "
                "VALUES (?,?,?,?,?,?,?,?)",
                (
                    pref.preference_id,
                    pref.scope_type,
                    pref.scope_id,
                    pref.kind,
                    pref.status,
                    pref.version,
                    pref.source_run_id,
                    pref.model_dump_json(),
                ),
            )
            return pref

    def update(self, request: PreferenceUpdate) -> Preference:
        with self.db:
            current = self.find(request.preference_id)
            if (
                current is None
                or current.version != request.version
                or current.scope_id.startswith("unbound:")
            ):
                raise PlanConflict
            changes: dict[str, object] = {"version": current.version + 1}
            if request.status is not None:
                changes["status"] = request.status
            if request.filing is not None:
                if current.kind != PreferenceKind.FILING_LAYOUT:
                    raise PlanConflict
                changes["filing"] = request.filing
            if request.research is not None:
                if current.kind != PreferenceKind.RESEARCH_DEFAULT:
                    raise PlanConflict
                changes["research"] = request.research
            updated = Preference.model_validate(current.model_copy(update=changes))
            changed = self.db.execute(
                "UPDATE preferences SET status=?, version=?, payload=? WHERE id=? AND version=?",
                (
                    updated.status,
                    updated.version,
                    updated.model_dump_json(),
                    updated.preference_id,
                    request.version,
                ),
            )
            if changed.rowcount != 1:
                raise PlanConflict
            return updated

    def delete(self, ref: PreferenceRef) -> PreferenceRef:
        with self.db:
            changed = self.db.execute(
                "DELETE FROM preferences WHERE id=? AND version=?",
                (ref.preference_id, ref.version),
            )
            if changed.rowcount != 1:
                raise PlanConflict
        return ref

    def page(self, query: PreferenceQuery) -> PreferencePage:
        # Keep response safely under the 32 KiB IPC frame limit.
        if query.scope_type is not None and query.scope_id is not None:
            rows = self.db.execute(
                "SELECT * FROM preferences WHERE position>? AND scope_type=? AND scope_id=? "
                "ORDER BY position LIMIT 17",
                (query.after, query.scope_type, query.scope_id),
            ).fetchall()
        else:
            rows = self.db.execute(
                "SELECT * FROM preferences WHERE position>? ORDER BY position LIMIT 17",
                (query.after,),
            ).fetchall()
        items: list[Preference] = []
        size = 0
        for row in rows[:16]:
            item = self._decode(row)
            encoded = len(item.model_dump_json().encode()) + 2
            if items and size + encoded > 28_000:
                return PreferencePage(
                    enabled=self.is_enabled(),
                    preferences=tuple(items),
                    next_after=rows[len(items) - 1]["position"],
                )
            items.append(item)
            size += encoded
        has_more = len(rows) > len(items)
        return PreferencePage(
            enabled=self.is_enabled(),
            preferences=tuple(items),
            next_after=rows[len(items) - 1]["position"] if has_more and items else None,
        )
