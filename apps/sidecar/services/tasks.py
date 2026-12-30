"""Service owns state changes. Graph workers only propose read-only checkpoints."""

from collections.abc import Callable
from pathlib import Path
from threading import RLock
from types import TracebackType
from typing import TYPE_CHECKING, Self

from alder.contracts.enums import RunKind, TaskPhase, TaskStatus
from alder.contracts.feishu import Request as FeishuQuery
from alder.contracts.feishu import State as FeishuState
from alder.contracts.filing import (
    ConversationRef,
    ConversationsPage,
    ConversationTitle,
    HistoryPage,
    HistoryQuery,
    Message,
)
from alder.contracts.model_options import ModelReceipt, ReplyTiming
from alder.contracts.preferences import (
    MemorySettings,
    Preference,
    PreferenceCreate,
    PreferencePage,
    PreferenceQuery,
    PreferenceRef,
    PreferenceUpdate,
)
from alder.contracts.projects import (
    MemoryDecision,
    MemoryDraft,
    MemoryPreview,
    MemoryReceipt,
    ProjectPage,
    ProjectRecord,
    ProjectRef,
    ProjectSave,
)
from alder.contracts.settings import ProfileState
from alder.contracts.tasks import (
    ArtifactPage,
    Checkpoint,
    Control,
    PageRequest,
    Replay,
    RunPage,
    RunQuery,
    RunRef,
    SampleReport,
    Snapshot,
    StartRun,
    Subscription,
)
from alder.contracts.workspaces import (
    FolderPreview,
    WorkspacePage,
    WorkspaceQuery,
    WorkspaceRecord,
    WorkspaceRef,
    WorkspaceSave,
)
from alder.runtime.scheduler import Busy, Scheduler
from alder.storage.history import PlanConflict
from alder.storage.projects import ProjectStore
from alder.storage.task_store import Conflict, TaskStore
from alder.storage.workspaces import WorkspaceStore

from .coordinator import Coordinator
from .desk import Desk
from .feishu import Feishu
from .feishu_routing import Routing
from .filing import Filing
from .memory import MemoryService
from .preferences import Preferences
from .project_activity import LinkedRun, project_runs
from .projects import ProjectMemories
from .work import WorkManager
from .workspaces import Workspaces

if TYPE_CHECKING:
    from .model_sessions import ModelSessions

__all__ = ["Busy", "Conflict", "PlanConflict", "TaskService"]

ACTIVE = (TaskStatus.PENDING, TaskStatus.RUNNING)


class Superseded(Exception):
    """A control request invalidated this worker's generation."""


def _sample() -> SampleReport:
    from apps.sidecar.services.runs import inspect_sample

    return inspect_sample()


class TaskService:
    def __init__(
        self,
        path: Path | None = None,
        *,
        inspect: Callable[[], SampleReport] = _sample,
        scheduler: Scheduler | None = None,
    ) -> None:
        self._lock = RLock()
        self._closed = False
        self._inspect = inspect
        self._scheduler = scheduler or Scheduler()
        self._store = TaskStore(path)
        self._archive_path = path
        try:
            self._workspaces = Workspaces(WorkspaceStore(self._store.db))
            self._projects = ProjectStore(self._store.db)
            self._memories = ProjectMemories(self._projects, self._workspaces.store)
            self._preferences = Preferences(
                self._store, self._lock, self._projects, self._workspaces.store
            )
            self.desk = Desk(
                self._store.db, self._lock, self._memories, self._preferences.store.is_enabled
            )
            self.coordinator = Coordinator(self)
            self.feishu = Feishu(self._memories.project, db=self._store.db)
            self.memory = MemoryService(
                self._lock,
                self._memories.project,
                lambda: self._store.persistent and self._preferences.store.is_enabled(),
                self.desk.epoch,
            )
            self._files = (
                Filing(self._store, self._lock, self._scheduler, path.parent, self._preferences)
                if path
                else None
            )
            for key in self._store.unfinished():
                state = self._store.find(key)
                if state is None or state.status not in ACTIVE:
                    raise Conflict
                self._advance(state, TaskStatus.PAUSED)
            self.work = WorkManager(self)
            self.routing = Routing(self)
        except Exception:
            self._store.close()
            raise

    def read_profile(self) -> ProfileState:
        with self._lock:
            return self._store.read_profile()

    def write_profile(self, state: ProfileState) -> ProfileState:
        with self._lock:
            return self._store.write_profile(state)

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.close()

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
            self.routing.stop()
            self.feishu.close()
            self._memories.clear()
            if self._files:
                self._files.close()
        self.work.close()
        self._scheduler.shutdown()
        with self._lock:
            self._store.close()

    @property
    def files(self) -> Filing:
        if not self._files:
            raise Conflict
        return self._files

    def inspect_workspace(self, path: Path) -> FolderPreview:
        with self._lock:
            if not self._store.persistent:
                raise Conflict
            return self._workspaces.inspect(path)

    def discard_workspace(self, ref: WorkspaceRef) -> WorkspaceRef:
        with self._lock:
            return self._workspaces.discard(ref)

    def delete_workspace(self, ref: WorkspaceRef) -> WorkspaceRef:
        with self._lock:
            if not self._store.persistent:
                raise Conflict
            self.desk.revoke_station(ref.workspace_id)
            result = self._workspaces.store.delete(ref)
            self.feishu.forget_project(ref.workspace_id)
            self._workspaces.discard(ref)
            self._preferences.invalidate_cache()
            self.memory.revoke()
            return result

    def save_workspace(self, request: WorkspaceSave) -> WorkspaceRecord:
        with self._lock:
            if not self._store.persistent:
                raise Conflict
            return self._workspaces.save(request)

    def project_activity(self, ref: ProjectRef) -> tuple[LinkedRun, ...]:
        with self._lock:
            self._memories.project(ref)
        return project_runs(self._archive_path, ref.project_id)

    def verify_conversation(self, conversation_id: str, project: ProjectRef | None) -> None:
        """A project main conversation cannot be claimed by another chat scope."""
        with self._lock:
            row = self._store.db.execute(
                "SELECT id FROM local_projects WHERE main_conversation_id=?",
                (conversation_id,),
            ).fetchone()
            if row is not None and (project is None or row["id"] != project.project_id):
                raise PlanConflict
            if project is not None:
                self._memories.project(project)

    def feishu_action(
        self, request: FeishuQuery, pool: "ModelSessions | None" = None
    ) -> FeishuState:
        with self._lock:
            if self._closed:
                raise PlanConflict
            if pool is not None:
                return self.routing.handle(pool, request)
            return self.feishu.control(request)

    def save_project(self, request: ProjectSave) -> ProjectRecord:
        with self._lock:
            if not self._store.persistent:
                raise Conflict
            pick = request.folder_selection
            if pick and not self._projects.selection_replayed(request):
                result = self._projects.save(request, self._workspaces.project_root(pick))
                self._workspaces.discard(WorkspaceRef(workspace_id=pick))
                return result
            result = self._projects.save(request)
            if request.project_id is not None:
                self.feishu.forget_project(request.project_id)
            return result

    def delete_project(self, request: ProjectRef) -> ProjectRef:
        with self._lock:
            if not self._store.persistent:
                raise Conflict
            result = self._projects.delete(request)
            self.desk.revoke_project(request.project_id)
            self.coordinator.forget_project(request.project_id)
            self.feishu.forget_project(request.project_id)
            self.work.forget()
            self._preferences.invalidate_cache()
            return result

    def list_projects(self, request: WorkspaceQuery) -> ProjectPage:
        with self._lock:
            return self._projects.page(request)

    def preview_memory(self, request: MemoryDraft) -> MemoryPreview:
        with self._lock:
            if not self._store.persistent or not self._preferences.store.is_enabled():
                raise Conflict
            return self._memories.preview(request)

    def resolve_memory(self, request: MemoryDecision) -> MemoryReceipt:
        with self._lock:
            if request.confirm and not self._preferences.store.is_enabled():
                raise Conflict
            return self._memories.decide(request)

    @property
    def preferences(self) -> Preferences:
        return self._preferences

    def list_preferences(self, query: PreferenceQuery) -> PreferencePage:
        return self._preferences.list(query)

    def save_preference(self, request: PreferenceCreate) -> Preference:
        return self._preferences.confirm(request)

    def update_preference(self, request: PreferenceUpdate) -> Preference:
        return self._preferences.update(request)

    def forget_preference(self, ref: PreferenceRef) -> PreferenceRef:
        return self._preferences.forget(ref)

    def set_memory_enabled(self, settings: MemorySettings) -> MemorySettings:
        with self._lock:
            if not settings.enabled:
                self._memories.clear()
                self.memory.revoke()
            return self._preferences.set_enabled(settings)

    def list_workspaces(self, query: WorkspaceQuery) -> WorkspacePage:
        with self._lock:
            return self._workspaces.store.page(query)

    def list_conversations(self, query: RunQuery) -> ConversationsPage:
        with self._lock:
            return self._store.history.conversations(query)

    def rename_conversation(self, change: ConversationTitle) -> ConversationTitle:
        with self._lock:
            if not self._store.persistent:
                raise Conflict
            return self._store.history.rename(change)

    def delete_conversation(self, ref: ConversationRef) -> ConversationRef:
        with self._lock:
            if not self._store.persistent:
                raise Conflict
            return self._store.history.delete(ref)

    def get_conversation(self, query: HistoryQuery) -> HistoryPage:
        with self._lock:
            return self._store.history.page(query)

    def reserve(
        self, owner: str, key: str, text: str, turn: int, *, allow_new: bool
    ) -> Message | None:
        with self._lock:
            if not self._store.persistent:
                raise Conflict
            return self._store.history.reserve(owner, key, text, turn, allow_new=allow_new)

    def finish(
        self,
        owner: str,
        key: str,
        answer: str,
        receipt: ModelReceipt | None = None,
        timing: ReplyTiming | None = None,
    ) -> None:
        with self._lock:
            self._store.history.finish(owner, key, answer, receipt, timing)

    def _owned(self, ref: RunRef) -> Checkpoint:
        state = self._store.find(ref.run_id)
        if not state or state.start.conversation_id != ref.conversation_id:
            raise Conflict
        if isinstance(ref, Control) and state.seq != ref.version:
            raise Conflict
        return state

    def _advance(self, state: Checkpoint, status: TaskStatus) -> Checkpoint:
        next_state = state.model_copy(update={"status": status, "seq": state.seq + 1})
        next_state = Checkpoint.model_validate(next_state)
        self._store.save(next_state)
        return next_state

    def _schedule(self, state: Checkpoint) -> Snapshot:
        # The worker must acquire our lock before reading. Busy leaves no phantom task.
        if self._closed:
            raise Conflict
        self._scheduler.submit(lambda: self._run(state.start.request_id, state.seq))
        self._store.save(state)
        return state.snapshot()

    def start(self, request: StartRun) -> Snapshot:
        with self._lock:
            other = self._store.find(request.request_id)
            if other:
                if other.start != request:
                    raise Conflict
                return other.snapshot()
            if request.keep and not self._store.persistent:
                raise Conflict
            phase = TaskPhase.CHECKING if request.kind == RunKind.RESEARCH else TaskPhase.INSPECTION
            return self._schedule(
                Checkpoint(
                    graph_version=1, start=request, status=TaskStatus.PENDING, phase=phase, seq=1
                )
            )

    def get(self, ref: RunRef) -> Snapshot:
        with self._lock:
            return self._owned(ref).snapshot()

    def list_runs(self, query: RunQuery) -> RunPage:
        with self._lock:
            return self._store.retained(query)

    def subscribe(self, ref: Subscription) -> Replay:
        with self._lock:
            state = self._owned(ref)
            if ref.after_seq > state.seq:
                raise Conflict
            events = self._store.replay(ref, state.start.keep)
            if len(events) != min(32, state.seq - ref.after_seq):
                raise Conflict
            return Replay(snapshot=state.snapshot(), events=events)

    def artifact(self, ref: PageRequest) -> ArtifactPage:
        with self._lock:
            state = self._owned(ref)
            size = len(state.metrics) + len(state.differences)
            if state.status != TaskStatus.COMPLETED or (ref.offset and ref.offset >= size):
                raise Conflict
            end = ref.offset + 96
            return ArtifactPage(
                run_id=ref.run_id,
                conversation_id=ref.conversation_id,
                version=ref.version,
                offset=ref.offset,
                metrics=state.metrics[ref.offset : end],
                differences=state.differences[ref.offset : end],
                next_offset=end if end < size else None,
                inspection=state.inspection,
            )

    def pause(self, ref: Control) -> Snapshot:
        with self._lock:
            current = self._owned(ref)
            if current.status not in ACTIVE:
                raise Conflict
            return self._advance(current, TaskStatus.PAUSED).snapshot()

    def resume(self, ref: Control) -> Snapshot:
        with self._lock:
            current = self._owned(ref)
            if current.status != TaskStatus.PAUSED:
                raise Conflict
            return self._schedule(
                current.model_copy(update={"seq": current.seq + 1, "status": TaskStatus.PENDING})
            )

    def cancel(self, ref: Control) -> Snapshot:
        with self._lock:
            current = self._owned(ref)
            if current.status not in (*ACTIVE, TaskStatus.PAUSED):
                raise Conflict
            return self._advance(current, TaskStatus.CANCELLED).snapshot()

    def _run(self, key: str, version: int) -> None:
        def active(expected: int) -> Checkpoint:
            state = self._store.find(key)
            if self._closed or not state or state.seq != expected or state.status not in ACTIVE:
                raise Superseded
            return state

        def commit(proposed: Checkpoint) -> Checkpoint:
            nonlocal version
            with self._lock:
                previous = active(version)
                if proposed.start != previous.start or proposed.seq != version:
                    raise Conflict
                finished = proposed.phase == TaskPhase.DONE
                if previous.phase == TaskPhase.CHECKING and previous.start.pause_before_analysis:
                    self._advance(proposed, TaskStatus.PAUSED)
                    raise Superseded
                result = self._advance(
                    proposed, TaskStatus.COMPLETED if finished else TaskStatus.RUNNING
                )
                version = result.seq
                return result

        try:
            with self._lock:
                initial = self._advance(active(version), TaskStatus.RUNNING)
                version = initial.seq
            from alder.agent_loop.workflows.research import execute

            def inspect() -> SampleReport:
                with self._lock:
                    active(version)
                return self._inspect()

            execute(initial, commit, inspect)
        except Superseded:
            return
        except Exception:  # noqa: BLE001 - isolate untrusted node errors without logging their payloads.
            # A late failure cannot overwrite a cancellation, a newer worker or a receipt.
            with self._lock:
                try:
                    self._advance(active(version), TaskStatus.FAILED)
                except Superseded:
                    return
