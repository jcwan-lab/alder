"""Per-turn read adapters. No raw paths, storage objects or credentials reach the model."""

from collections.abc import Callable
from uuid import uuid4

from alder.contracts.desk import Citation, ReadPlan, Review
from alder.contracts.model_options import FileReference
from alder.contracts.tool_calling import Binding, Interrupted, ProtocolKind, Status, Stop, ToolMode
from alder.storage.history import Conflict, PlanConflict
from alder.tools.projects import get_project_context, get_project_progress
from alder.tools.redactor import LocalRedactor
from alder.tools.registry import ReadResult, Registry
from alder.tools.workspace import (
    Hit,
    Matches,
    file_kind,
    list_workspace_files,
    read_workspace_file,
    search_workspace,
)

from .desk import AutoAccess
from .tasks import TaskService
from .workspaces import _SECRET


class ProjectReads:
    def __init__(
        self,
        tasks: TaskService,
        review: Review,
        session: str,
        cancelled: Callable[[], bool],
        protocol: ProtocolKind,
        step: Callable[[str], None] | None = None,
        on_attempt: Callable[[str], None] | None = None,
    ) -> None:
        if not review.project or review.epoch is None or not review.project_tools:
            raise PlanConflict
        self.tasks = tasks
        self.review = review
        self.project = review.project
        self.cancelled = cancelled
        self.step = step
        self.access: AutoAccess | None = None
        self.refs: dict[str, int] = {}
        self.pages: dict[str, int] = {}
        self._issued_pages: set[str] = set()
        self.sources: list[FileReference] = []
        self.partial = False
        self._listed = False
        self._source_only = False
        self.registry = Registry(available=self._available, on_attempt=on_attempt)
        grants = {"progress"}
        share: set[str] = set()
        if tasks.desk.enabled():
            grants.add("profile")
        if review.auto_grant:
            grants.add("workspace")
            share.update(
                (
                    "list_workspace_files",
                    "search_workspace",
                    "read_workspace_file",
                    "get_project_context",
                )
            )
        self.scope = Binding(
            request_id=uuid4().hex,
            session=session,
            model=review.model,
            protocol=protocol,
            mode=ToolMode.NATIVE,
            project=self.project,
            epoch=review.epoch,
            purpose="project_chat",
            grants=frozenset(grants),
            share=frozenset(share),
        )
        get_project_context.register(self.registry, self.profile)
        get_project_progress.register(self.registry, self.progress)
        list_workspace_files.register(self.registry, self.files)
        search_workspace.register(self.registry, self.search)
        read_workspace_file.register(self.registry, self.read)

    def _available(self, name: str) -> bool:
        if (
            name == "search_workspace"
            and self._source_only
            and len(self.refs) == 1
            and not self.pages
            and not self.sources
        ):
            # A narrowed inventory resolved to one file. Inspect its issued
            # reference before any broader search can be offered again.
            return False
        if name == "read_workspace_file":
            return bool(self.refs)
        if name == "list_workspace_files":
            return not self._listed or bool(self.pages)
        return True

    def current(self) -> Binding:
        if self.cancelled():
            raise Interrupted(Stop.CANCELLED)
        try:
            self.tasks.desk.verify(self.review)
        except Conflict:
            raise Interrupted(Stop.STALE) from None
        if self.review.auto_grant:
            try:
                self.tasks.desk.check_auto(self.review, self.scope.session)
            except Conflict:
                raise Interrupted(Stop.DENIED) from None
        if self.access:
            try:
                self.access.check()
            except Conflict:
                raise Interrupted(Stop.STALE) from None
        return self.scope

    def profile(self, q: get_project_context.Query) -> ReadResult[get_project_context.Profile]:
        desk = self.tasks.desk
        with desk.lock:
            if not desk.enabled():
                raise PlanConflict
            profile = desk.memories.project(self.project).profile
            values: dict[get_project_context.ProfileField, str] = {}
            for name in q.fields:
                value = getattr(profile, name)
                if value and name not in profile.excluded and not _SECRET.search(value):
                    values[name] = LocalRedactor().redact(value, limit=500).text
        return ReadResult(
            get_project_context.Profile(revision=self.project.revision, values=values),
            status=Status.OK if values else Status.EMPTY,
            partial=len(values) < len(q.fields),
        )

    def progress(self, q: get_project_progress.Query) -> ReadResult[get_project_progress.Progress]:
        records: list[get_project_progress.Receipt] = []
        archived: list[str] = []
        partial = False
        from alder.contracts.enums import TaskStatus
        from alder.contracts.work import Phase

        linked = self.tasks.project_activity(self.project)
        with self.tasks._lock:
            work = self.tasks.work.store.page(self.project)
        if q.since is None and q.until is None:
            for item in work.sessions:
                status = {
                    Phase.QUEUED: TaskStatus.PENDING,
                    Phase.BLOCKED: TaskStatus.PENDING,
                    Phase.WAITING: TaskStatus.PAUSED,
                }.get(item.phase)
                status = status or TaskStatus(item.phase.value)
                if not q.status or status == q.status:
                    records.append(
                        get_project_progress.Receipt(
                            run=item.run_id, status=status, version=item.version, started=None
                        )
                    )
            partial = work.next_before is not None or len(records) > 10
        elif work.sessions:
            partial = True
        for link in linked[:100]:
            if q.since is not None or q.until is not None:
                if link.started is None:
                    partial = True
                    continue
                if not (q.since or 0) <= link.started < (q.until or 2**53 - 1):
                    continue
            try:
                snapshot = self.tasks.get(link.ref)
            except Conflict:
                # Some project studies retain only their report after restart.
                if not q.status and len(archived) < 10:
                    archived.append(link.ref.run_id)
                partial = True
                continue
            if q.status and snapshot.status != q.status:
                continue
            records.append(
                get_project_progress.Receipt(
                    run=snapshot.run_id,
                    version=snapshot.version,
                    status=snapshot.status,
                    started=link.started,
                )
            )
            if len(records) > 10:
                partial = True
                break
        return ReadResult(
            get_project_progress.Progress(receipts=tuple(records[:10]), archived=tuple(archived)),
            status=Status.OK if records or archived else Status.EMPTY,
            partial=partial or len(linked) > 100,
        )

    def _lookup(self, plan: ReadPlan, lines: int = 36) -> ReadResult[Matches]:
        if not self.access:
            if self.step:
                self.step("workspace_search")
            self.access = self.tasks.desk.automatic(self.review, self.scope.session, self.cancelled)
        lease = self.access.lease
        items = self.access.lookup(plan, source_only=self._source_only and plan.tool == "list")
        hits: list[Hit] = []
        for item in items[:10]:
            if item.excerpt and len(self.sources) >= 7:
                self.partial = True
                break
            hit = self._hit(item, lines)
            hits.append(hit)
            if hit.excerpt:
                self.sources.append(FileReference(path=hit.path, first=hit.first, last=hit.last))
        page = None
        if (
            plan.tool == "list"
            and hits
            and (following := items[len(hits) - 1].index + 1) < len(lease.entries)
            and (not self._source_only or len(items) > len(hits))
        ):
            page = "p" + uuid4().hex[:12]
            if page in self._issued_pages:
                raise Interrupted(Stop.STALE)
            self._issued_pages.add(page)
            self.pages[page] = following
        self.partial |= bool(lease.partial or lease.skipped or len(hits) < len(items) or page)
        return ReadResult(
            Matches(files=tuple(hits), next_page=page),
            status=Status.OK if hits else Status.EMPTY,
            partial=self.partial,
        )

    def _hit(self, item: Citation, lines: int) -> Hit:
        # A lease assigns one random version per file. Never let a collision
        # redirect an already issued alias to another entry.
        alias = "f" + item.version[:12]
        if self.refs.setdefault(alias, item.index) != item.index:
            raise Interrupted(Stop.STALE)
        return Hit(
            ref=alias,
            path=item.path,
            kind=file_kind(item.path),
            first=item.first,
            last=min(item.last, item.first + lines - 1),
            excerpt="\n".join(item.excerpt.splitlines()[:lines]),
        )

    def files(self, q: list_workspace_files.Query) -> ReadResult[Matches]:
        if q.page and q.page not in self.pages:
            raise Interrupted(Stop.STALE)
        if q.page and q.source_only is not None and q.source_only != self._source_only:
            raise Interrupted(Stop.INVALID)
        if not q.page:
            self._source_only = bool(q.source_only)
        offset = self.pages.pop(q.page) if q.page else 0
        result = self._lookup(ReadPlan(tool="list", index=offset))
        self._listed = True
        return result

    def search(self, q: search_workspace.Query) -> ReadResult[Matches]:
        return self._lookup(ReadPlan(tool="find" if q.mode == "name" else "search", query=q.query))

    def read(self, q: read_workspace_file.Query) -> ReadResult[Matches]:
        if q.ref not in self.refs:
            raise Interrupted(Stop.STALE)
        return self._lookup(ReadPlan(tool="read", index=self.refs[q.ref], line=q.line), q.lines)
