"""One private channel per desktop process. Never pass a path to a model tool."""

import re
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from threading import Event, RLock
from time import monotonic
from uuid import uuid4

from alder.contracts.desk import Citation, DeskRequest, DeskResult, ReadPlan, Review
from alder.contracts.projects import ProjectProfile, ProjectRef
from alder.contracts.sandbox import Entry, Root
from alder.contracts.settings import ChatModelConfig, LocalModel
from alder.contracts.workspaces import Document, WorkspaceProfile
from alder.sandbox.filesystem import FileReader
from alder.sandbox.policy import PathPolicy, SandboxError
from alder.storage.history import PlanConflict
from alder.tools.redactor import LocalRedactor
from alder.tools.workspace import FileKind, file_kind

from .projects import ProjectMemories
from .workspaces import _SECRET

_EXTENSIONS = frozenset(
    [
        ".txt",
        ".md",
        ".mdx",
        ".rst",
        ".py",
        ".rs",
        ".go",
        ".java",
        ".c",
        ".h",
        ".cpp",
        ".ts",
        ".tsx",
        ".js",
        ".jsx",
        ".css",
        ".html",
        ".vue",
        ".swift",
        ".kt",
        ".sql",
        ".rb",
        ".toml",
        ".yaml",
        ".yml",
        ".json",
    ]
)
_SKIP = frozenset(("node_modules", "dist", "target", "build", "vendor", "__pycache__"))


def visible(entry: Entry) -> bool:
    path = Path(entry.relpath)
    return (
        not entry.is_dir
        and entry.size <= 128 * 1024
        and len(entry.relpath) <= 512
        and path.suffix.lower() in _EXTENSIONS
        and not _SECRET.search(entry.relpath)
        and not re.search(r"(?i)credential|secret|private.key|password|[\x00-\x1f]", entry.relpath)
        and not any(p.startswith(".") or p in _SKIP for p in path.parts)
    )


@dataclass
class Lease:
    project: ProjectRef
    reader: FileReader
    entries: tuple[Entry, ...]
    epoch: int
    expires: float
    partial: bool
    skipped: int
    versions: dict[int, str] = field(default_factory=dict)
    quotes: dict[str, Citation] = field(default_factory=dict)
    remaining: int = 2 * 1024 * 1024
    steps: int = 32

    def read(self, i: int) -> list[str]:
        entry = self.entries[i]
        if self.remaining < entry.size:
            raise PlanConflict
        self.remaining -= entry.size
        text = self.reader.read(entry).decode("utf-8-sig")
        if _SECRET.search(text) or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text):
            raise ValueError("Unsupported content")
        return text.splitlines()

    def lookup(
        self, plan: ReadPlan, *, skip_unsupported: bool = False, source_only: bool = False
    ) -> tuple[Citation, ...]:
        if self.steps <= 0:
            raise PlanConflict
        self.steps -= 1
        self.reader.check_access()
        output: list[Citation] = []
        redactor = LocalRedactor()
        start = monotonic()
        for i in range(plan.index, len(self.entries)):
            if monotonic() - start > 2 or len(output) >= 30:
                self.partial = True
                break
            item = self.entries[i]
            path = redactor.redact(item.relpath, limit=512).text
            if plan.tool == "list" and source_only and file_kind(path) != FileKind.SOURCE:
                continue
            citation = Citation(
                index=i, path=path, version=self.versions.setdefault(i, uuid4().hex)
            )
            if plan.tool in ("list", "find"):
                if plan.query.casefold() in path.casefold():
                    output.append(citation)
                continue
            if self.remaining < item.size and (plan.tool == "search" or skip_unsupported):
                self.partial = True
                break
            try:
                lines = self.read(i)
            except (OSError, ValueError):
                self.skipped += 1
                self.reader.check_access()
                if plan.tool == "read":
                    if skip_unsupported:
                        self.partial = True
                        break
                    raise PlanConflict from None
                continue
            begin = plan.line - 1
            if plan.tool == "search":
                match = next(
                    (n for n, line in enumerate(lines) if plan.query.casefold() in line.casefold()),
                    None,
                )
                if match is None:
                    continue
                begin = max(0, match - 2)
            chunk: list[str] = []
            for line in lines[begin : begin + 36]:
                if sum(len(x) + 1 for x in chunk) + len(line) > 1500:
                    if not chunk:
                        chunk.append(line[:1500])
                        self.partial = True
                    break
                chunk.append(line)
            text = redactor.redact("\n".join(chunk), limit=1600).text
            if text.strip():
                token = uuid4().hex
                quote = citation.model_copy(
                    update={
                        "first": begin + 1,
                        "last": begin + len(chunk),
                        "token": token,
                        "excerpt": text,
                    }
                )
                self.quotes[token] = quote
                if len(self.quotes) > 64:
                    del self.quotes[next(iter(self.quotes))]
                output.append(quote)
            if plan.tool == "read" or len(output) >= 4:
                if plan.tool == "search" and i + 1 < len(self.entries):
                    self.partial = True
                break
        self.reader.check_access()
        return tuple(output)


@dataclass(frozen=True)
class StationGrant:
    token: str
    root: Root
    recipient: str | None = None
    revoked: Event = field(default_factory=Event)


@dataclass(frozen=True)
class AutoAccess:
    lease: Lease
    notes: dict[str, str]
    check: Callable[[], None]

    def lookup(self, plan: ReadPlan, *, source_only: bool = False) -> tuple[Citation, ...]:
        self.check()
        try:
            return self.lease.lookup(plan, skip_unsupported=True, source_only=source_only)
        except (OSError, SandboxError, ValueError) as exc:
            raise PlanConflict from exc


class Desk:
    def __init__(
        self,
        db: sqlite3.Connection,
        lock: RLock,
        memories: ProjectMemories,
        enabled: Callable[[], bool],
    ) -> None:
        self.db = db
        self.lock = lock
        self.memories = memories
        memories.revision = self.epoch
        self.enabled = enabled
        self.stations: dict[tuple[str, str], StationGrant] = {}
        self.leases: dict[str, Lease] = {}
        with db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS context_epoch(id INTEGER PRIMARY KEY CHECK(id=1),value INTEGER NOT NULL)"
            )
            db.execute("INSERT OR IGNORE INTO context_epoch VALUES(1,1)")
            for table, action in (
                ("memory_settings", "UPDATE"),
                ("preferences", "DELETE"),
                ("preferences", "UPDATE"),
                ("local_projects", "UPDATE"),
                ("local_projects", "DELETE"),
                ("local_workspaces", "UPDATE"),
            ):
                db.execute(
                    f"CREATE TRIGGER IF NOT EXISTS refresh_{table}_{action} AFTER {action} ON {table} BEGIN UPDATE context_epoch SET value=value+1; END"
                )

    def epoch(self) -> int:
        with self.lock:
            return int(self.db.execute("SELECT value FROM context_epoch WHERE id=1").fetchone()[0])

    def check_grant(self, q: DeskRequest) -> Lease:
        with self.lock:
            lease = self.leases.get(q.grant or "")
            if (
                not lease
                or lease.project != q.project
                or self.epoch() != lease.epoch
                or monotonic() >= lease.expires
            ):
                raise PlanConflict
            self.memories.project(lease.project)
            lease.reader.check_access()
            return lease

    @staticmethod
    def _verify_root(root: Root, selected: str | None = None) -> None:
        path = Path(root.path if selected is None else selected)
        if path.is_symlink() or not path.is_absolute() or PathPolicy(path).identity != root:
            raise PlanConflict

    def revoke_project(self, project_id: str) -> None:
        with self.lock:
            for key in list(self.stations):
                if key[0] == project_id:
                    self.stations.pop(key).revoked.set()
            for token, lease in list(self.leases.items()):
                if lease.project.project_id == project_id:
                    del self.leases[token]
            for key, item in list(self.memories.pending.items()):
                if item.preview.project_id == project_id:
                    del self.memories.pending[key]

    def revoke_station(self, station_id: str) -> None:
        with self.lock:
            for key in list(self.stations):
                if key[0] == station_id:
                    self.stations.pop(key).revoked.set()
            self.leases.clear()
            self.memories.clear()

    def action(self, q: DeskRequest, destination: ChatModelConfig | None = None) -> DeskResult:
        try:
            return self._action(q, destination)
        except (SandboxError, OSError, ValueError) as exc:
            raise PlanConflict from exc

    def _action(self, q: DeskRequest, destination: ChatModelConfig | None) -> DeskResult:
        with self.lock:
            now = monotonic()
            epoch = self.epoch()
            self.leases = {
                k: g for k, g in self.leases.items() if now < g.expires and g.epoch == epoch
            }
            result = DeskResult(request=q.request, epoch=epoch, enabled=self.enabled())
            if q.op in ("status", "cancel"):
                return result
            store = self.memories.stations
            if q.station_id and q.op == "stop_search":
                store.revoke_search(q.station_id)
                for key in list(self.stations):
                    if key[0] == q.station_id:
                        self.stations.pop(key).revoked.set()
                self.leases.clear()
                self.memories.clear()
                return result.model_copy(update={"epoch": self.epoch()})
            if q.station_id and q.op in ("search_status", "allow_local"):
                root = store.registered_root(q.station_id)
                readable = store.allows_search(q.station_id, root)
                if q.op == "allow_local":
                    self._verify_root(root)
                    store.allow_search(q.station_id, root, "local")
                    readable = True
                elif readable:
                    self._verify_root(root)
                return result.model_copy(update={"readable": readable})
            if q.station_id and q.session:
                key = (q.station_id, q.session)
                previous = self.stations.get(key)
                if q.op == "disable_auto" and previous and previous.token == q.grant:
                    previous.revoked.set()
                    del self.stations[key]
                    return result
                root = store.registered_root(q.station_id)
                recipient = None
                if q.op == "enable_auto" and q.path:
                    self._verify_root(root, q.path)
                elif q.op in ("allow_search", "restore_search") and destination:
                    # Resolve the recipient from the authenticated connection, never the WebView.
                    recipient = (
                        "local"
                        if isinstance(destination, LocalModel)
                        else f"{destination.provider}|{destination.endpoint}"
                    )
                    readable = store.allows_search(q.station_id, root)
                    if q.op == "restore_search" and not readable:
                        return result
                    self._verify_root(root)
                    if q.op == "allow_search":
                        store.allow_search(q.station_id, root, recipient)
                    result = result.model_copy(update={"readable": True})
                    if not store.allows_search(q.station_id, root, recipient):
                        return result
                    if previous and previous.root == root and previous.recipient == recipient:
                        return result.model_copy(update={"grant": previous.token})
                else:
                    raise PlanConflict
                if previous:
                    previous.revoked.set()
                elif len(self.stations) >= 64:
                    self.stations.pop(next(iter(self.stations))).revoked.set()
                grant = StationGrant(uuid4().hex, root, recipient)
                self.stations[key] = grant
                return result.model_copy(update={"grant": grant.token})
            if not q.project:
                raise PlanConflict
            project = self.memories.project(q.project)
            if q.op == "apply" and q.value and q.sources:
                lease = self.check_grant(q)
                if (
                    q.epoch != epoch
                    or not self.enabled()
                    or _SECRET.search(q.value)
                    or not q.value.strip()
                    or len(set(q.sources)) != len(q.sources)
                ):
                    raise PlanConflict
                for token in q.sources:
                    if token not in lease.quotes:
                        raise PlanConflict
                    lease.read(lease.quotes[token].index)
                with self.db:
                    self.db.execute("BEGIN IMMEDIATE")
                    if self.epoch() != epoch:
                        raise PlanConflict
                    if q.target == "project":
                        updated = ProjectProfile.model_validate(
                            project.profile.model_copy(update={"background": q.value})
                        )
                        self.memories.projects._edit(
                            project.project_id, project.station_id, project.revision, updated
                        )
                    else:
                        owner = self.memories.stations.find(project.station_id)
                        if not owner:
                            raise PlanConflict
                        revised = WorkspaceProfile.model_validate(
                            owner.profile.model_copy(update={"background": q.value})
                        )
                        self.db.execute(
                            "UPDATE local_workspaces SET profile=? WHERE id=?",
                            (revised.model_dump_json(), project.station_id),
                        )
                self.memories.clear()
                return result.model_copy(update={"epoch": self.epoch()})
            if q.op == "forget" and q.field:
                if q.epoch != epoch:
                    raise PlanConflict
                with self.db:
                    if q.field == "station_guide":
                        station = self.memories.stations.find(project.station_id)
                        if not station:
                            raise PlanConflict
                        profile = station.profile.model_copy(update={"guide": None})
                        self.db.execute(
                            "UPDATE local_workspaces SET profile=? WHERE id=? AND profile=?",
                            (
                                profile.model_dump_json(),
                                project.station_id,
                                station.profile.model_dump_json(),
                            ),
                        )
                    else:
                        changed = project.profile.model_copy(update={q.field: None})
                        self.memories.projects._edit(
                            project.project_id, project.station_id, project.revision, changed
                        )
                self.memories.clear()
                return result.model_copy(update={"epoch": self.epoch()})
            if q.op == "revoke":
                self.check_grant(q)
                self.leases.pop(q.grant or "", None)
                with self.db:
                    self.db.execute("UPDATE context_epoch SET value=value+1")
                self.memories.clear()
                return result.model_copy(update={"epoch": self.epoch()})
            if q.op == "browse" or (q.op == "open" and q.path):
                root = store.registered_root(project.station_id)
                if q.op == "browse" and not store.allows_search(project.station_id, root):
                    raise PlanConflict
                self._verify_root(root, q.path)
                if len(self.leases) >= 8:
                    # Supersede the oldest picker instead of blocking the next project.
                    del self.leases[next(iter(self.leases))]
                handle = uuid4().hex
                reader = FileReader(root, lambda: monotonic() >= now + 300)
                inventory = reader.scan(6)
                entries = tuple(item for item in inventory.entries if visible(item))
                omitted = sum(not item.is_dir for item in inventory.entries) - len(entries)
                lease = Lease(
                    q.project, reader, entries, epoch, now + 300, inventory.truncated, omitted
                )
                self.leases[handle] = lease
                plan = ReadPlan(tool="list")
            elif q.grant and q.plan:
                handle = q.grant
                existing = self.leases.get(handle)
                if existing is None or existing.project != q.project:
                    raise PlanConflict
                lease = existing
                plan = q.plan
            else:
                raise PlanConflict
            items = lease.lookup(plan)
            if self.epoch() != epoch:
                raise PlanConflict
            return result.model_copy(
                update={
                    "items": items,
                    "grant": handle,
                    "partial": lease.partial,
                    "skipped": lease.skipped,
                }
            )

    def check_auto(self, review: Review, session: str) -> StationGrant:
        ref = review.project
        if not ref or not review.auto_grant:
            raise PlanConflict
        with self.lock:
            self.memories.project(ref)
            grant = self.stations.get((ref.station_id, session))
            station = self.memories.stations.find(ref.station_id)
            if (
                (not station and not self.memories.stations.owns_root(ref.station_id))
                or not grant
                or grant.revoked.is_set()
                or grant.token != review.auto_grant
                or (
                    grant.recipient is not None
                    and not self.memories.stations.allows_search(
                        ref.station_id, grant.root, grant.recipient
                    )
                )
                or review.epoch != self.epoch()
                or self.memories.stations.registered_root(ref.station_id) != grant.root
            ):
                raise PlanConflict
            return grant

    def automatic(self, review: Review, session: str, cancelled: Callable[[], bool]) -> AutoAccess:
        ref = review.project
        if not ref:
            raise PlanConflict
        with self.lock:
            grant = self.check_auto(review, session)
            project = self.memories.project(ref)
            excluded = project.profile.excluded
            omit = {
                doc.value.casefold()
                for role, doc in (
                    ("intro", Document.README),
                    ("guide", Document.GUIDE),
                    ("background", Document.BACKGROUND),
                )
                if role in excluded
            }
            notes: dict[str, str] = {}
            if self.enabled():
                # New projects copy defaults at creation. Never reintroduce cleared
                # project fields through a later workspace preference change.
                for name in ("objective", "background", "guide", "stage", "summary"):
                    value = getattr(project.profile, name, None)
                    if value and name not in excluded and not _SECRET.search(value):
                        notes[name] = LocalRedactor().redact(value, limit=500).text

        expires = monotonic() + 90

        def revoked() -> bool:
            return cancelled() or grant.revoked.is_set() or monotonic() >= expires

        try:
            reader = FileReader(grant.root, revoked)
            inventory = reader.scan(6, skip_dirs=_SKIP)
        except (OSError, SandboxError, ValueError) as exc:
            raise PlanConflict from exc
        entries = tuple(
            item
            for item in inventory.entries
            if visible(item) and item.relpath.casefold() not in omit
        )
        lease = Lease(ref, reader, entries, self.epoch(), expires, inventory.truncated, 0)

        def check() -> None:
            try:
                reader.check_access()
                for index in {quote.index for quote in lease.quotes.values()}:
                    reader.read(entries[index])
                with self.lock:
                    if revoked() or review.epoch != self.epoch():
                        raise PlanConflict
                    self.memories.project(ref)
                    if self.memories.stations.registered_root(ref.station_id) != grant.root:
                        raise PlanConflict
            except (OSError, SandboxError, ValueError) as exc:
                raise PlanConflict from exc

        check()
        return AutoAccess(lease, notes, check)

    def verify(self, review: Review, *, consume: bool = False) -> tuple[Citation, ...]:
        with self.lock:
            if review.epoch is not None and review.epoch != self.epoch():
                raise PlanConflict
            if not review.project:
                return ()
            project = self.memories.project(review.project)
            if review.notes:
                if not self.enabled():
                    raise PlanConflict
                station = self.memories.stations.find(project.station_id)
                if not station and "station_guide" in review.notes:
                    raise PlanConflict
                for field_name, value in review.notes.items():
                    expected = (
                        station.profile.guide
                        if field_name == "station_guide" and station
                        else getattr(project.profile, field_name)
                    )
                    if expected != value or _SECRET.search(value):
                        raise PlanConflict
            citations: list[Citation] = []
            for token in review.sources:
                lease = next((g for g in self.leases.values() if token in g.quotes), None)
                if (
                    not lease
                    or lease.project != review.project
                    or lease.epoch != review.epoch
                    or monotonic() >= lease.expires
                ):
                    raise PlanConflict
                quote = lease.quotes[token]
                lease.read(quote.index)
                citations.append(quote)
            if consume and review.sources:
                # A completed chat turn ends its file access. A draft still needs
                # revalidation when the user elects to apply it.
                for handle, lease in list(self.leases.items()):
                    if any(token in lease.quotes for token in review.sources):
                        del self.leases[handle]
            return tuple(citations)
