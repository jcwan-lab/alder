"""Authorization-checked preference service. Never infers or grants tool capabilities."""

from pathlib import Path
from threading import RLock

from alder.contracts.enums import TaskStatus
from alder.contracts.filing import Stage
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
from alder.memory.matcher import MatchResult, resolve_preference
from alder.sandbox.policy import PathPolicy, SandboxError
from alder.storage.history import Conflict, PlanConflict
from alder.storage.preferences import PreferenceStore
from alder.storage.projects import ProjectStore
from alder.storage.task_store import TaskStore
from alder.storage.workspaces import WorkspaceStore


class Preferences:
    """Owns confirmed preference lifecycle and in-memory match cache invalidation."""

    def __init__(
        self, store: TaskStore, lock: RLock, projects: ProjectStore, stations: WorkspaceStore
    ) -> None:
        self._store = store
        self._lock = lock
        self.store = PreferenceStore(store.db)
        self.store.quarantine_unbound()
        self.projects = projects
        self.stations = stations
        self._cache: dict[tuple[ScopeType, str, PreferenceKind], tuple[Preference, ...]] = {}

    def invalidate_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    def _require_persistent(self) -> None:
        if not self._store.persistent:
            raise Conflict

    def confirm(self, request: PreferenceCreate) -> Preference:
        with self._lock:
            self._require_persistent()
            if request.scope_type == ScopeType.DIRECTORY:
                if request.kind != PreferenceKind.FILING_LAYOUT or request.station_id is not None:
                    raise Conflict
                if request.source_run_id is None:
                    raise Conflict
                state = self._store.history.load(request.source_run_id)
                if state is None or state.stage in (Stage.REVOKED, Stage.UNCERTAIN, Stage.FAILED):
                    raise PlanConflict
                identity = f"{state.root.device}:{state.root.inode}"
                if identity != request.scope_id:
                    raise PlanConflict
                try:
                    policy = PathPolicy(Path(state.root.path))
                except (SandboxError, OSError) as exc:
                    raise PlanConflict from exc
                if policy.identity != state.root:
                    raise PlanConflict
            else:
                if request.kind != PreferenceKind.RESEARCH_DEFAULT:
                    raise Conflict
                if request.scope_type == ScopeType.PROJECT:
                    project = self.projects.find(request.scope_id)
                    if project is None or project.station_id != request.station_id:
                        raise PlanConflict
                    label = project.profile.name
                else:
                    station = self.stations.find(request.scope_id)
                    if station is None or request.station_id not in (None, request.scope_id):
                        raise PlanConflict
                    label = station.profile.name
                if request.source_run_id is not None:
                    run = self._store.find(request.source_run_id)
                    if (
                        run is None
                        or run.status != TaskStatus.COMPLETED
                        or request.research is None
                        or run.start.goal != request.research.goal
                    ):
                        raise Conflict
                    if not run.start.keep:
                        request = request.model_copy(update={"source_run_id": None})
                request = request.model_copy(update={"scope_label": label.strip()})
            pref = self.store.create(request)
            self._cache.clear()
            return pref

    def update(self, request: PreferenceUpdate) -> Preference:
        with self._lock:
            self._require_persistent()
            updated = self.store.update(request)
            self._cache.clear()
            return updated

    def forget(self, ref: PreferenceRef) -> PreferenceRef:
        with self._lock:
            self._require_persistent()
            deleted = self.store.delete(ref)
            self._cache.clear()
            return deleted

    def list(self, query: PreferenceQuery) -> PreferencePage:
        with self._lock:
            return self.store.page(query)

    def set_enabled(self, settings: MemorySettings) -> MemorySettings:
        with self._lock:
            self._require_persistent()
            result = self.store.set_enabled(settings)
            self._cache.clear()
            return result

    def match(
        self,
        *,
        scope_type: ScopeType,
        scope_id: str,
        kind: PreferenceKind,
        authorized: bool,
        explicit_override: bool = False,
    ) -> MatchResult:
        """Check authorization first, then match confirmed active rules for this exact scope ID."""
        if not authorized:
            return resolve_preference(
                scope_type=scope_type,
                scope_id=scope_id,
                kind=kind,
                preferences=(),
                memory_enabled=False,
            )
        with self._lock:
            enabled = self.store.is_enabled()
            key = (scope_type, scope_id, kind)
            cached = self._cache.get(key)
            if cached is None:
                cached = self.store.for_scope(scope_type, scope_id, kind)
                self._cache[key] = cached
        return resolve_preference(
            scope_type=scope_type,
            scope_id=scope_id,
            kind=kind,
            preferences=cached,
            memory_enabled=enabled,
            explicit_override=explicit_override,
        )

    def verify_active(
        self,
        preference_id: str,
        preference_version: int,
        *,
        scope_type: ScopeType,
        scope_id: str,
    ) -> bool:
        """Confirm a previously applied preference is still enabled, active, and at the same version."""
        with self._lock:
            if not self.store.is_enabled():
                return False
            current = self.store.find(preference_id)
            return (
                current is not None
                and current.status == PreferenceStatus.ACTIVE
                and current.version == preference_version
                and current.scope_type == scope_type
                and current.scope_id == scope_id
            )
