"""File branch of TaskService. Only a claimed, persisted decision can reach M1."""

import sqlite3
from hashlib import sha256
from pathlib import Path, PurePosixPath
from threading import RLock
from uuid import uuid4

from alder.contracts.enums import UndoStatus
from alder.contracts.execution import UndoLog
from alder.contracts.filing import (
    Approval,
    Choice,
    FileSnapshot,
    FileStart,
    FileState,
    Grant,
    Resolve,
    Revision,
    Stage,
)
from alder.contracts.preferences import ScopeType
from alder.contracts.sandbox import ReadScope, ReadStep, Root
from alder.contracts.tasks import Control, RunRef, Subscription
from alder.executor.engine import SandboxExecutor
from alder.executor.errors import ExecutorError
from alder.executor.sandbox import SandboxPolicy
from alder.runtime.scheduler import Scheduler
from alder.sandbox.grants import ReadGrant
from alder.sandbox.policy import PathPolicy
from alder.storage.history import Conflict, PlanConflict
from alder.storage.task_store import TaskStore
from alder.storage.undo_store import SQLiteUndoStore
from apps.sidecar.services.preferences import Preferences
from apps.sidecar.services.sandboxes import planning_scope

ERRORS = (ExecutorError, OSError, ValueError, sqlite3.Error)


def policy_for[P: PathPolicy](root: Root, policy_type: type[P]) -> P:
    try:
        policy = policy_type(Path(root.path))
    except ERRORS as exc:
        raise PlanConflict from exc
    if policy.identity != root:
        raise PlanConflict
    return policy


def fingerprint(log: UndoLog) -> str:
    return sha256(log.model_dump_json().encode()).hexdigest()


class Filing:
    """All persisted transitions share the service lock and the same task database."""

    def __init__(
        self,
        store: TaskStore,
        lock: RLock,
        scheduler: Scheduler,
        directory: Path,
        preferences: Preferences | None = None,
    ) -> None:
        self._store = store
        self._history = store.history
        self._lock = lock
        self._scheduler = scheduler
        self._directory = directory.resolve()
        self._preferences = preferences
        self._grants: dict[str, Root] = {}
        self._readers: dict[str, ReadGrant] = {}
        self._executor = SandboxExecutor()
        for key in self._history.interrupted():
            state = self._history.load(key)
            if not state:
                raise Conflict
            if state.stage == Stage.PLANNING:
                self._save(
                    state,
                    Stage.QUESTION,
                    choice=None,
                    decision_id=uuid4().hex,
                    decision_version=state.decision_version + 1,
                )
            else:
                # A write may already have reached disk. No automatic commit or compensation.
                self._save(state, Stage.UNCERTAIN)

    def close(self) -> None:
        """Invalidate even queued readers. Leave interrupted plans for recovery."""
        with self._lock:
            for grant in self._readers.values():
                grant.revoke()
            self._readers.clear()
            self._grants.clear()

    def _journal(self) -> SQLiteUndoStore:
        path = self._directory / "filing-undo.sqlite3"
        if path.is_symlink():
            raise PlanConflict
        return SQLiteUndoStore(path)

    def authorize(self, path: Path) -> Grant:
        with self._lock:
            if not path.is_absolute() or path.is_symlink():
                raise Conflict
            try:
                policy = PathPolicy(path)
            except ERRORS as exc:
                raise Conflict from exc
            if (
                any(
                    policy.root.samefile(parent)
                    for parent in (self._directory, *self._directory.parents)
                )
                or any(self._directory.samefile(parent) for parent in policy.root.parents)
                or policy.root.is_relative_to(self._directory)
                or self._directory.is_relative_to(policy.root)
                or not policy.root.name.isprintable()
            ):
                raise Conflict
            key = uuid4().hex
            self._grants.clear()
            self._grants[key] = policy.identity
            return Grant(root_id=key, label=policy.root.name)

    def _demo(self, key: str) -> Root:
        from evals.demo_seed import receipt_samples

        folder = self._directory / f"sample-{key}"
        folder.mkdir(mode=0o700)
        for name, data in receipt_samples().items():
            with (folder / name).open("xb") as output:
                output.write(data)
        return PathPolicy(folder).identity

    def start(self, request: FileStart) -> FileSnapshot:
        with self._lock:
            key = request.request_id
            previous = self._history.load(key)
            if previous:
                if previous.start != request:
                    raise Conflict
                return self.get(RunRef(run_id=key, conversation_id=request.conversation_id))
            self._history.check_available(key, request.message_id)
            if self._store.find(key) or self._journal().load_undo_log(key):
                raise Conflict
            if request.root_id:
                root = self._grants.get(request.root_id)
                if root is None:
                    raise Conflict
                policy_for(root, PathPolicy)
            else:
                root = self._demo(key)
            state = FileState(
                start=request,
                graph_version=1,
                seq=1,
                root=root,
                stage=Stage.QUESTION,
                decision_id=uuid4().hex,
                decision_version=1,
            )
            self._history.save(state)
            if request.root_id:
                del self._grants[request.root_id]
            return state.view()

    def _save(self, state: FileState, stage: Stage, **changes: object) -> FileState:
        updated = FileState.model_validate(
            state.model_copy(update={**changes, "stage": stage, "seq": state.seq + 1})
        )
        if state.stage == Stage.PLANNING:
            grant = self._readers.get(state.start.request_id)
            if grant:
                grant.revoke()
        self._history.save(updated)
        return updated

    def _owned(self, ref: RunRef) -> FileState:
        state = self._history.load(ref.run_id)
        if not state or state.start.conversation_id != ref.conversation_id:
            raise Conflict
        if isinstance(ref, Control) and state.seq != ref.version:
            raise PlanConflict
        return state

    def _receipt(self, state: FileState) -> UndoLog:
        log = self._journal().load_undo_log(state.start.request_id)
        if (
            not log
            or log.status != UndoStatus.ACTIVE
            or log.run_id != state.start.request_id
            or fingerprint(log) != state.receipt
        ):
            raise PlanConflict
        return log

    def _preference_stale(self, state: FileState) -> bool:
        if state.preference_id is None or state.preference_version is None:
            return False
        if self._preferences is None:
            return True
        scope_id = f"{state.root.device}:{state.root.inode}"
        return not self._preferences.verify_active(
            state.preference_id,
            state.preference_version,
            scope_type=ScopeType.DIRECTORY,
            scope_id=scope_id,
        )

    def get(self, ref: RunRef) -> FileSnapshot:
        with self._lock:
            state = self._owned(ref)
            if state.stage not in (
                Stage.REVOKED,
                Stage.UNCERTAIN,
                Stage.FAILED,
                Stage.APPLYING,
                Stage.UNDOING,
            ):
                try:
                    policy_for(state.root, PathPolicy)
                    if state.stage == Stage.APPLIED:
                        self._receipt(state)
                except (*ERRORS, Conflict):
                    state = self._save(state, Stage.UNCERTAIN)
            stale = state.stage == Stage.REVIEW and self._preference_stale(state)
            if not isinstance(ref, Subscription):
                return state.view(preference_stale=stale)
            if ref.after_seq > state.seq:
                raise Conflict
            return state.view(
                self._history.events(ref.run_id, ref.after_seq), preference_stale=stale
            )

    def revoke(self, ref: Control) -> FileSnapshot:
        with self._lock:
            state = self._owned(ref)
            if state.stage in (Stage.REVOKED, Stage.APPLYING, Stage.UNDOING):
                raise PlanConflict
            if self._preferences is not None:
                self._preferences.invalidate_cache()
            return self._save(state, Stage.REVOKED).view()

    def resolve(self, ref: Resolve) -> FileSnapshot:
        with self._lock:
            state = self._owned(ref)
            if (
                state.stage != Stage.QUESTION
                or state.decision_id != ref.decision_id
                or state.decision_version != ref.decision_version
            ):
                raise PlanConflict
            pref_id = ref.preference_id
            pref_ver = ref.preference_version
            if pref_id is not None and pref_ver is not None:
                scope_id = f"{state.root.device}:{state.root.inode}"
                if not self._preferences or not self._preferences.verify_active(
                    pref_id, pref_ver, scope_type=ScopeType.DIRECTORY, scope_id=scope_id
                ):
                    raise PlanConflict
            return self._begin(state, ref.choice, preference_id=pref_id, preference_version=pref_ver)

    def revise(self, ref: Revision) -> FileSnapshot:
        with self._lock:
            state = self._owned(ref)
            if (
                state.stage != Stage.REVIEW
                or not state.plan
                or state.plan.plan_id != ref.plan_id
                or state.plan.plan_version != ref.plan_version
            ):
                raise PlanConflict
            # Explicit re-planning clears any stale preference attribution.
            return self._begin(state, ref.choice, preference_id=None, preference_version=None)

    def _begin(
        self,
        state: FileState,
        choice: Choice,
        *,
        preference_id: str | None = None,
        preference_version: int | None = None,
    ) -> FileSnapshot:
        key = state.start.request_id
        scope = ReadScope(
            run_id=key, step=ReadStep.PLANNING, version=state.seq + 1, root=state.root
        )
        try:
            grant = ReadGrant(scope)
        except ERRORS as exc:
            raise PlanConflict from exc
        # The worker waits for this lock. Admission or persistence failure must
        # never leave a queued callback with a usable grant.
        try:
            self._scheduler.submit(lambda: self._plan(scope, grant))
            updated = self._save(
                state,
                Stage.PLANNING,
                choice=choice,
                revision=state.revision + 1,
                plan=None,
                preference_id=preference_id,
                preference_version=preference_version,
            )
        except Exception:
            grant.revoke()
            raise
        self._readers[key] = grant
        return updated.view()

    def _plan(self, scope: ReadScope, grant: ReadGrant) -> None:
        key = scope.run_id
        state: FileState | None = None
        try:
            with self._lock:
                if self._readers.get(key) is not grant:
                    return
                current = self._history.load(key)
                if (
                    not current
                    or current.stage != Stage.PLANNING
                    or not current.choice
                    or current.seq != scope.version
                ):
                    return
                state = current
                reader = grant.bind(planning_scope(current))

            from alder.agent_loop.workflows.filing import propose

            plan = propose(reader, key, current.revision, current.choice)
            with self._lock:
                reader.check_access()
                if self._history.load(key) != state:
                    return
                policy_for(state.root, PathPolicy)
                self._save(state, Stage.REVIEW if plan else Stage.EMPTY, plan=plan)
        except Exception:  # noqa: BLE001 - isolate graph failures without leaking user paths.
            with self._lock:
                if state and self._readers.get(key) is grant and self._history.load(key) == state:
                    self._save(state, Stage.FAILED)
        finally:
            with self._lock:
                grant.revoke()
                if self._readers.get(key) is grant:
                    self._readers.pop(key)

    def approve(self, ref: Approval) -> FileSnapshot:
        with self._lock:
            state = self._owned(ref)
            plan = state.plan
            if state.stage != Stage.REVIEW or not plan:
                raise PlanConflict
            if self._preference_stale(state):
                raise PlanConflict
            policy = policy_for(state.root, SandboxPolicy)
            try:
                approved = ref.approval.approved_ops(plan)
                writable = {op.op_id for op in plan.ops if op.target_relpath}
                if {d.op_id for d in ref.approval.decisions} != writable:
                    raise PlanConflict
                if not approved:
                    return self._save(state, Stage.REJECTED, approval=ref.approval).view()
                for op in approved:
                    target = op.target_relpath
                    if (
                        not target
                        or not target.isprintable()
                        or len(target.encode()) > 360
                        or PurePosixPath(target).suffix.lower()
                        != PurePosixPath(op.source_relpath).suffix.lower()
                    ):
                        raise PlanConflict
            except ERRORS as exc:
                raise PlanConflict from exc
        # Keep event reads and revocation responsive during hashing. Claim only the
        # exact proposal that passed preflight, then let M1 recheck the approved subset.
        try:
            self._executor.dry_run(approved, policy)
        except ERRORS as exc:
            raise PlanConflict from exc
        with self._lock:
            if self._owned(ref) != state:
                raise PlanConflict
            policy_for(state.root, PathPolicy)
            journal = self._journal()
            if journal.load_undo_log(ref.run_id):
                raise PlanConflict
            claimed = self._save(state, Stage.APPLYING, approval=ref.approval)
        try:
            log = self._executor.commit(ref.run_id, approved, policy, journal)
        except Exception:  # noqa: BLE001 - never replay an ambiguous filesystem operation.
            with self._lock:
                return self._save(claimed, Stage.UNCERTAIN).view()
        with self._lock:
            return self._save(claimed, Stage.APPLIED, receipt=fingerprint(log)).view()

    def rollback(self, ref: Control) -> FileSnapshot:
        with self._lock:
            state = self._owned(ref)
            if state.stage != Stage.APPLIED:
                raise PlanConflict
            policy = policy_for(state.root, SandboxPolicy)
            log = self._receipt(state)
            journal = self._journal()
            claimed = self._save(state, Stage.UNDOING)
        try:
            self._executor.rollback(log, policy, journal)
        except Exception:  # noqa: BLE001 - preserve the journal on any unexpected failure.
            with self._lock:
                return self._save(claimed, Stage.UNCERTAIN).view()
        with self._lock:
            return self._save(claimed, Stage.UNDONE).view()
