"""Authorization-checked preference service. Never infers or grants tool capabilities."""

from pathlib import Path
from threading import RLock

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
from alder.storage.task_store import TaskStore


class Preferences:
    """Owns confirmed preference lifecycle and in-memory match cache invalidation."""

    def __init__(self, store: TaskStore, lock: RLock) -> None:
        self._store = store
        self._lock = lock
        self.store = PreferenceStore(store.db)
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
            elif (
                request.source_run_id is not None
                and self._store.find(request.source_run_id) is None
                and self._store.history.load(request.source_run_id) is None
            ):
                raise Conflict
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
