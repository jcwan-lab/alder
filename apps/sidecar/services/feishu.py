"""Live text stays in memory. Hashed receipts survive replay and process restarts."""

from collections import deque
from collections.abc import Callable
from dataclasses import dataclass, field
from hashlib import sha256
from sqlite3 import Connection
from threading import Event, RLock, Timer
from time import time
from uuid import uuid4

from alder.contracts.feishu import (
    Deliver,
    Follow,
    GroupTrigger,
    PersonalScope,
    Phase,
    Read,
    Request,
    State,
)
from alder.contracts.projects import ProjectRecord, ProjectRef
from alder.contracts.work import SourceLocator
from alder.storage.history import PlanConflict

LIMIT = 100


@dataclass(frozen=True)
class Pending:
    seq: int
    created: int
    root: str | None
    parent: str | None
    message_id: str
    chat_id: str
    sender: str
    expires: int
    text: str = field(repr=False)
    candidates: tuple[ProjectRef, ...]
    fixed: bool
    direct: bool
    from_self: bool
    self_chat: bool
    mention: str | None
    trigger: GroupTrigger
    sender_name: str | None
    follow_thread: bool = False
    event: str = field(default_factory=lambda: uuid4().hex)

    def locator(self, owner: str) -> SourceLocator:
        return SourceLocator(
            chat=sha256(f"{owner}:{self.chat_id}".encode()).hexdigest()[:32],
            event=self.event,
            created=self.created,
        )

    @property
    def bound(self) -> ProjectRef | None:
        return self.candidates[0] if self.fixed else None


class Feishu:
    def __init__(
        self,
        verify: Callable[[ProjectRef], ProjectRecord],
        clock: Callable[[], float] = time,
        *,
        db: Connection | None = None,
    ) -> None:
        self.changed = Event()
        self._db = db
        self._replay = False
        self._processed = 0
        if db is not None:
            with db:
                db.execute(
                    "CREATE TABLE IF NOT EXISTS feishu_receipts (event TEXT PRIMARY KEY, created INTEGER NOT NULL)"
                )
        self._verify = verify
        self._clock = clock
        self._lock = RLock()
        self._connection: str | None = None
        self._phase: Phase = "offline"
        self._scope: PersonalScope | None = None
        self._since = 0
        self._pending: deque[Pending] = deque()
        self._seen: dict[bytes, int] = {}
        self._expiry: Timer | None = None
        self._accepted = self._ignored = self._duplicates = self._gaps = 0
        self._revoked = False

    def now_ms(self) -> int:
        return int(self._clock() * 1000)

    def inbox(self) -> tuple[PersonalScope | None, int, tuple[Pending, ...]]:
        with self._lock:
            self._expire()
            return self._scope, self._accepted, tuple(self._pending)

    def control(self, request: Request) -> State:
        # Called with TaskService's lock held.
        with self._lock:
            if isinstance(request, Read):
                pass
            elif isinstance(request, Follow):
                if self._phase != "offline":
                    raise PlanConflict
                for project in request.scope.projects:
                    self._verify(project)
                now = self.now_ms()
                if request.since is not None and not 0 < request.since <= now:
                    raise PlanConflict
                self._scope = request.scope
                self._connection = uuid4().hex
                self._since = request.since or now
                self._replay = request.since is not None
                self._processed = 0
                self._phase = "receiving"
                self._accepted = self._ignored = self._duplicates = self._gaps = 0
                self._revoked = False
            elif request.connection != self._connection:
                raise PlanConflict
            elif isinstance(request, Deliver):
                self._deliver(request)
            elif request.op == "disconnect":
                self.close()
            else:
                raise PlanConflict
            self._expire()
            return State(
                phase=self._phase,
                connection=self._connection,
                scope=self._scope,
                accepted=self._accepted,
                ignored=self._ignored,
                duplicates=self._duplicates,
                pending=len(self._pending),
                revoked=self._revoked,
                gaps=self._gaps,
            )

    def complete(self, msg: Pending) -> None:
        # Called under the service lock, only after a terminal routing decision.
        if self._db is not None:
            with self._db:
                self._db.execute(
                    "INSERT OR IGNORE INTO feishu_receipts VALUES(?,?)", (msg.event, msg.created)
                )
        self._processed = msg.seq

    def _handled(self, event: str) -> bool:
        # A reserved call may have completed remotely before a crash. Never pay twice.
        return (
            self._db is not None
            and self._db.execute(
                "SELECT 1 FROM feishu_receipts WHERE event=? UNION ALL "
                "SELECT 1 FROM synthetic_events WHERE id=? LIMIT 1",
                (event, "feishu:" + event),
            ).fetchone()
            is not None
        )

    def _deliver(self, request: Deliver) -> None:
        scope = self._scope
        if scope is None or self._phase != "receiving":
            raise PlanConflict
        self._expire()
        now = self.now_ms()
        ttl = scope.windows.retention_ms
        self._seen = {k: until for k, until in self._seen.items() if until > now}
        earliest = self._since if self._replay else max(self._since, now - ttl)
        routes = {r.chat_id: r for r in scope.routes}
        projects = {p.project_id: p for p in scope.projects}
        for message in request.messages:
            route = routes.get(message.chat_id)
            from_self = message.sender == scope.owner
            if (
                not route
                or (from_self and not scope.include_self)
                or (not from_self and route.peer and message.sender != route.peer)
                or not earliest <= message.created <= now
            ):
                self._ignored += 1
                continue
            receipt = sha256(
                f"{scope.owner}:{message.chat_id}:{message.message_id}".encode()
            ).digest()
            event = receipt.hex()[:32]
            if receipt in self._seen or self._handled(event):
                self._duplicates += 1
                continue
            if (
                self._db is not None
                and len(self._pending) >= LIMIT
                and self._pending[0].seq <= self._processed
            ):
                self._pending.popleft()
            if len(self._pending) >= LIMIT or (not self._db and len(self._seen) >= LIMIT * 10):
                self._gaps += 1
                continue
            candidates = tuple(projects[k] for k in route.project_ids) or scope.projects
            self._accepted += 1
            self._pending.append(
                Pending(
                    self._accepted,
                    message.created,
                    message.root,
                    message.parent,
                    message.message_id,
                    message.chat_id,
                    message.sender,
                    now + ttl,
                    message.text,
                    event=event,
                    candidates=candidates,
                    fixed=len(route.project_ids) == 1,
                    direct=route.peer is not None,
                    from_self=from_self,
                    self_chat=route.peer == scope.owner,
                    mention=message.mention,
                    trigger=route.trigger,
                    follow_thread=route.follow_thread,
                    sender_name=message.sender_name,
                )
            )
            self._seen[receipt] = now + ttl
            self.changed.set()

    def forget_project(self, key: str) -> None:
        with self._lock:
            if self._scope and any(
                key in (p.project_id, p.station_id) for p in self._scope.projects
            ):
                self._disconnect(revoked=True)

    def close(self) -> None:
        with self._lock:
            self._disconnect()

    def _disconnect(self, revoked: bool = False) -> None:
        self._connection = None
        self._phase = "offline"
        self._scope = None
        self._revoked = revoked
        self._pending.clear()
        self.changed.set()
        if self._expiry:
            self._expiry.cancel()
            self._expiry = None

    def _expire(self) -> None:
        now = self.now_ms()
        while self._pending and self._pending[0].expires <= now:
            self._pending.popleft()
            self.changed.set()
        if self._pending and self._expiry is None:
            timer = Timer(max(0, self._pending[0].expires - now) / 1000, self._tick)
            timer.daemon = True
            self._expiry = timer
            timer.start()

    def _tick(self) -> None:
        with self._lock:
            self._expiry = None
            self._expire()
