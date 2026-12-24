"""File approvals, decision recovery and journal safety against temporary fixtures."""

import json
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from uuid import uuid4

import pytest
from pydantic import ValidationError

from alder.contracts.enums import ApprovalStatus, RunKind, StudyGoal, StudySource
from alder.contracts.execution import DryRunReport
from alder.contracts.filing import (
    Approval,
    Choice,
    FileSnapshot,
    FileStart,
    HistoryQuery,
    Layout,
    Resolve,
    Revision,
    Stage,
)
from alder.contracts.plan import ApprovalDecisionItem, ApprovalRequest, ChangeOp
from alder.contracts.tasks import Control, RunQuery, RunRef, StartRun, Subscription
from alder.executor.engine import SandboxExecutor
from alder.executor.sandbox import SandboxPolicy
from alder.storage.task_store import TaskStore
from apps.sidecar.__main__ import dispatch
from apps.sidecar.protocol import Failure, Reply
from apps.sidecar.services.filing import Filing
from apps.sidecar.services.task_session import TaskSession
from apps.sidecar.services.tasks import Conflict, PlanConflict, TaskService

OWNER = "f" * 32


def request(root_id: str | None = None) -> FileStart:
    return FileStart(
        request_id=uuid4().hex, message_id=uuid4().hex, conversation_id=OWNER, root_id=root_id
    )


def ref(s: FileSnapshot) -> RunRef:
    return RunRef(run_id=s.run_id, conversation_id=s.conversation_id)


def control(s: FileSnapshot) -> Control:
    return Control(**ref(s).model_dump(), version=s.version)


def resolve(s: FileSnapshot) -> Resolve:
    assert s.decision_id
    return Resolve(
        **control(s).model_dump(),
        decision_id=s.decision_id,
        decision_version=s.decision_version,
        choice=Choice(option=Layout.TYPE),
    )


def revise(s: FileSnapshot) -> Revision:
    assert s.plan
    return Revision(
        **control(s).model_dump(),
        plan_id=s.plan.plan_id,
        plan_version=s.plan.plan_version,
        choice=Choice(folder="Docs"),
    )


def wait(files: Filing, s: FileSnapshot) -> FileSnapshot:
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        state = files.get(ref(s))
        if state.stage != Stage.PLANNING:
            return state
        time.sleep(0.01)
    pytest.fail("inspection did not finish")


def approval(s: FileSnapshot, *, reject: bool = False, edit: str | None = None) -> Approval:
    assert s.plan
    rows = []
    for op in s.plan.ops:
        if op.target_relpath:
            status = ApprovalStatus.APPROVED
            target = None
            if reject or rows:
                status = ApprovalStatus.REJECTED
            elif edit:
                status = ApprovalStatus.EDITED_AND_APPROVED
                target = edit
            rows.append(
                ApprovalDecisionItem(
                    op_id=op.op_id, approval_status=status, edited_target_relpath=target
                )
            )
    return Approval(
        **control(s).model_dump(),
        approval=ApprovalRequest(
            run_id=s.run_id,
            plan_id=s.plan.plan_id,
            plan_version=s.plan.plan_version,
            decisions=tuple(rows),
        ),
    )


@pytest.mark.parametrize(
    "bad",
    [
        {},
        {"folder": " "},
        {"folder": "../x"},
        {"option": "other"},
        {"option": "type", "folder": "x"},
        {"option": "type", "role": "assistant"},
    ],
)
def test_answer_schema(bad: dict[str, str]) -> None:
    with pytest.raises(ValidationError):
        Choice.model_validate(bad)


def test_recover_question_revision_approval_and_receipt(tmp_path: Path) -> None:
    db = tmp_path / "tasks.db"
    original = request()
    with TaskService(db) as service:
        a = service.files.start(original)
        b = service.files.start(request())
        assert service.files.start(original) == a
        assert a.label
        folder = tmp_path / a.label
        before = {p.name: p.read_bytes() for p in folder.iterdir()}
        assert service.list_conversations(RunQuery()).conversations[0].last_seq == 2
    with TaskService(db) as service:
        f = service.files
        assert f.get(ref(a)) == a
        for changes in (
            {"run_id": b.run_id},
            {"conversation_id": "b" * 32},
            {"decision_version": 2},
            {"version": 9},
            {"decision_id": "c" * 32},
        ):
            with pytest.raises(Conflict):
                f.resolve(resolve(a).model_copy(update=changes))
        first = wait(f, f.resolve(resolve(a)))
        assert first.stage == Stage.REVIEW and first.plan
        with pytest.raises(PlanConflict):
            f.resolve(resolve(a))
        second = wait(f, f.revise(revise(first)))
        assert second.plan and second.plan.plan_version == 2
        assert f.get(ref(b)) == b
        with pytest.raises(PlanConflict):
            f.approve(approval(first))
        assert service.list_conversations(RunQuery()).conversations[0].pending == 1
        events = f.get(Subscription(**ref(a).model_dump(), after_seq=1)).events
        assert [e.seq for e in events] == list(range(2, second.version + 1))
    with TaskService(db) as service:
        f = service.files
        assert f.get(ref(a)) == second
        decision = approval(second, edit="Docs/one.pdf")
        applied = f.approve(decision)
        assert applied.stage == Stage.APPLIED and applied.changed == 1
        assert (folder / "Docs/one.pdf").read_bytes() == before["scan_01.pdf"]
        with pytest.raises(PlanConflict):
            f.approve(decision)
    with TaskService(db) as service:
        assert service.files.get(ref(a)) == applied
        assert service.files.rollback(control(applied)).stage == Stage.UNDONE
        assert {p.name: p.read_bytes() for p in folder.iterdir()} == before
        with pytest.raises(Conflict):
            service.files.rollback(control(applied))


def test_approved_subset_and_revocation(tmp_path: Path) -> None:
    root = tmp_path / "source"
    root.mkdir()
    (root / "a.txt").write_text("alpha")
    (root / "b.txt").write_text("beta")
    (root / "c.txt").write_text("beta")
    data = tmp_path / "data"
    data.mkdir()
    with TaskService(data / "tasks.db") as service:
        f = service.files
        with pytest.raises(Conflict):
            f.authorize(tmp_path)
        grant = f.authorize(root)
        q = f.start(request(grant.root_id))
        with pytest.raises(Conflict):
            f.start(request(grant.root_id))
        s = wait(f, f.resolve(resolve(q)))
        assert s.plan and len(s.plan.ops) == 3
        approve = approval(s)
        with pytest.raises(ValidationError):
            approval(s, edit="../out.txt")
        for dest in ("b.txt", "bad.pdf", ".private/a.txt"):
            with pytest.raises(PlanConflict):
                f.approve(approval(s, edit=dest))
        for ids in ([0], [0, 1, 2]):
            forged = tuple(
                ApprovalDecisionItem(
                    op_id=s.plan.ops[i].op_id, approval_status=ApprovalStatus.APPROVED
                )
                for i in ids
            )
            with pytest.raises(PlanConflict):
                f.approve(
                    Approval(
                        **control(s).model_dump(),
                        approval=approve.approval.model_copy(update={"decisions": forged}),
                    )
                )
        hidden = f.revoke(control(s))
        assert not hidden.plan and not hidden.label
        with pytest.raises(Conflict):
            f.approve(approve)
        assert (root / "a.txt").read_text() == "alpha"
        assert not (data / "filing-undo.sqlite3").exists()


def test_revise_races_approval(tmp_path: Path) -> None:
    with TaskService(tmp_path / "tasks.db") as service:
        f = service.files
        s = wait(f, f.resolve(resolve(f.start(request()))))
        with ThreadPoolExecutor(2) as pool:
            results = [pool.submit(f.approve, approval(s)), pool.submit(f.revise, revise(s))]
        assert sum(isinstance(r.exception(), PlanConflict) for r in results) == 1
        assert wait(f, s).stage in (Stage.APPLIED, Stage.REVIEW)


def test_rejection_and_replaced_root(tmp_path: Path) -> None:
    with TaskService(tmp_path / "tasks.db") as service:
        f = service.files
        s = wait(f, f.resolve(resolve(f.start(request()))))
        assert f.approve(approval(s, reject=True)).stage == Stage.REJECTED
        assert not (tmp_path / "filing-undo.sqlite3").exists()
        q = f.start(request())
        assert q.label
        (tmp_path / q.label).rename(tmp_path / "old")
        (tmp_path / q.label).mkdir()
        with pytest.raises(Conflict):
            f.resolve(resolve(q))
        assert f.get(ref(q)).stage == Stage.UNCERTAIN


def test_undo_refuses_external_edit(tmp_path: Path) -> None:
    with TaskService(tmp_path / "tasks.db") as service:
        f = service.files
        s = wait(f, f.resolve(resolve(f.start(request()))))
        a = f.approve(approval(s, edit="Docs/one.pdf"))
        assert a.label
        target = tmp_path / a.label / "Docs/one.pdf"
        target.write_bytes(b"external")
        assert f.rollback(control(a)).stage == Stage.UNCERTAIN
        assert target.read_bytes() == b"external"


def test_crash_after_claim_never_replays(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    def interrupt(*args: object) -> None:
        raise SystemExit

    monkeypatch.setattr(SandboxExecutor, "commit", interrupt)
    db = tmp_path / "tasks.db"
    with TaskService(db) as service:
        f = service.files
        s = wait(f, f.resolve(resolve(f.start(request()))))
        with pytest.raises(SystemExit):
            f.approve(approval(s))
    with TaskService(db) as service:
        assert service.files.get(ref(s)).stage == Stage.UNCERTAIN
        with pytest.raises(Conflict):
            service.files.approve(approval(s))


def test_legacy_retained_task_migration(tmp_path: Path) -> None:
    db = tmp_path / "tasks.db"
    with TaskService(db) as service:
        start = request()
        service.start(
            StartRun(
                request_id=start.request_id,
                conversation_id=OWNER,
                message_id=start.message_id,
                kind=RunKind.RESEARCH,
                source=StudySource.SAMPLE,
                goal=StudyGoal.IDEAS,
                keep=True,
            )
        )
    with sqlite3.connect(db) as sql:
        sql.executescript(
            "DROP TABLE messages; DROP TABLE file_runs; DROP TABLE file_events; PRAGMA user_version=1;"
        )
    with TaskService(db) as service:
        messages = service.get_conversation(HistoryQuery(conversation_id=OWNER)).messages
        assert (
            len(messages) == 1
            and messages[0].run_id == start.request_id
            and not messages[0].file_task
        )
        with pytest.raises(Conflict):
            service.files.start(start)


def test_malformed_commands_are_bound_and_redacted(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ALDER_APP_DATA", str(tmp_path))
    session = TaskSession()
    try:

        def call(command: str, payload: dict[str, object]) -> Reply | Failure:
            return dispatch(
                json.dumps(
                    {"id": 3, "protocol": 1, "command": command, "payload": payload}
                ).encode(),
                tasks=session,
            )

        s = call("start_file_run", request().model_dump())
        assert isinstance(s, Reply) and isinstance(s.result, FileSnapshot)
        assert str(tmp_path) not in s.model_dump_json()
        assert call(
            "resolve_decision", {**resolve(s.result).model_dump(), "choice": {}}
        ) == Failure(id=3, error="invalid_request")
        assert call("start_file_run", {**request().model_dump(), "path": "/tmp"}) == Failure(
            id=3, error="invalid_request"
        )
        assert isinstance(call("revoke_root", control(s.result).model_dump()), Reply)
        assert call("resolve_decision", resolve(s.result).model_dump()) == Failure(
            id=3, error="plan_conflict"
        )
    finally:
        session.close()


def test_bounded_history_and_missing_events(tmp_path: Path) -> None:
    db = tmp_path / "tasks.db"
    with TaskService(db) as service:
        for i in range(35):
            key = uuid4().hex
            service.reserve(OWNER, key, "x" * 3000, i + 1, allow_new=True)
            service.finish(OWNER, key, "字" * 4096)
        s = service.files.start(request())
        a = wait(service.files, service.files.resolve(resolve(s)))
        after = 0
        while True:
            page = service.get_conversation(HistoryQuery(conversation_id=OWNER, after=after))
            assert len(Reply(id=1, result=page).model_dump_json().encode()) < 32768
            assert page.messages[0].seq == after + 1
            if page.next_after is None:
                assert page.messages[-1].run_id == s.run_id and page.messages[-1].seq == 36
                break
            after = page.next_after
    with sqlite3.connect(db) as sql:
        sql.execute("DELETE FROM file_events WHERE seq=2")
    with TaskService(db) as service, pytest.raises(Conflict):
        service.files.approve(approval(a))


def test_interrupted_planning_reissues_question_without_rescanning(tmp_path: Path) -> None:
    db = tmp_path / "tasks.db"
    with TaskService(db) as service:
        question = service.files.start(request())
    store = TaskStore(db)
    state = store.history.load(question.run_id)
    assert state
    store.history.save(
        state.model_copy(
            update={
                "stage": Stage.PLANNING,
                "seq": 2,
                "choice": Choice(option=Layout.TYPE),
                "revision": 1,
            }
        )
    )
    store.close()
    with TaskService(db) as service:
        fresh = service.files.get(ref(question))
        assert fresh.stage == Stage.QUESTION and fresh.decision_version == 2
        assert fresh.decision_id != question.decision_id
        with pytest.raises(PlanConflict):
            service.files.resolve(resolve(question).model_copy(update={"version": fresh.version}))
        assert wait(service.files, service.files.resolve(resolve(fresh))).stage == Stage.REVIEW


def test_both_halves_of_a_swap_require_explicit_approval(tmp_path: Path) -> None:
    with TaskService(tmp_path / "tasks.db") as service:
        f = service.files
        s = wait(f, f.resolve(resolve(f.start(request()))))
        assert s.plan and s.label
        a, b = s.plan.ops[:2]
        decision = approval(s, edit=b.source_relpath)
        with pytest.raises(PlanConflict):
            f.approve(decision)
        items = list(decision.approval.decisions)
        items[1] = ApprovalDecisionItem(
            op_id=b.op_id,
            approval_status=ApprovalStatus.EDITED_AND_APPROVED,
            edited_target_relpath=a.source_relpath,
        )
        full = Approval(
            **control(s).model_dump(),
            approval=decision.approval.model_copy(update={"decisions": tuple(items)}),
        )
        first = tmp_path / s.label / a.source_relpath
        second = tmp_path / s.label / b.source_relpath
        before = (first.read_bytes(), second.read_bytes())
        applied = f.approve(full)
        assert applied.changed == 2 and (second.read_bytes(), first.read_bytes()) == before
        f.rollback(control(applied))
        assert (first.read_bytes(), second.read_bytes()) == before


def test_revocation_during_preflight_prevents_claim(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    entered, release = Event(), Event()
    original = SandboxExecutor.dry_run

    def block(
        self: SandboxExecutor, ops: tuple[ChangeOp, ...], sandbox: SandboxPolicy
    ) -> DryRunReport:
        entered.set()
        assert release.wait(timeout=4)
        return original(self, ops, sandbox)

    with TaskService(tmp_path / "tasks.db") as service, ThreadPoolExecutor(1) as pool:
        f = service.files
        s = wait(f, f.resolve(resolve(f.start(request()))))
        monkeypatch.setattr(SandboxExecutor, "dry_run", block)
        result = pool.submit(f.approve, approval(s))
        assert entered.wait(timeout=3)
        f.revoke(control(s))
        release.set()
        with pytest.raises(PlanConflict):
            result.result(timeout=3)
        assert not (tmp_path / "filing-undo.sqlite3").exists()


def test_do_not_trust_changed_proposal_even_with_same_id(tmp_path: Path) -> None:
    path = tmp_path / "tasks.db"
    with TaskService(path) as service:
        f = service.files
        s = wait(f, f.resolve(resolve(f.start(request()))))
    with sqlite3.connect(path) as db:
        db.execute(
            "UPDATE file_runs SET payload=replace(payload,'PDF/scan_01.pdf','other/scan_01.pdf')"
        )
    with TaskService(path) as service, pytest.raises(Conflict):
        service.files.approve(approval(s))


def test_authorized_empty_folder_has_read_only_outcome(tmp_path: Path) -> None:
    root = tmp_path / "empty"
    root.mkdir()
    data = tmp_path / "data"
    data.mkdir()
    with TaskService(data / "tasks.db") as service:
        f = service.files
        s = wait(f, f.resolve(resolve(f.start(request(f.authorize(root).root_id)))))
        assert s.stage == Stage.EMPTY and s.plan is None
        assert not (data / "filing-undo.sqlite3").exists()


def test_pending_badge_includes_unloaded_conversations(tmp_path: Path) -> None:
    with TaskService(tmp_path / "tasks.db") as service:
        f = service.files
        wait(f, f.resolve(resolve(f.start(request()))))
        f.start(request().model_copy(update={"conversation_id": "a" * 32}))
        page = service.list_conversations(RunQuery(limit=1))
        assert page.next_before and page.older_pending == 1
        older = service.list_conversations(RunQuery(limit=1, before=page.next_before))
        assert older.older_pending == 0 and older.conversations[0].pending == 1
        assert older.conversations[0].conversation_id == OWNER


@pytest.mark.parametrize("outcome", ["review", "revoked", "failed"])
def test_reader_lifetime_and_late_plan(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, outcome: str
) -> None:
    from alder.agent_loop.workflows import filing
    from alder.contracts.plan import ChangePlan
    from alder.contracts.sandbox import Reader

    original = filing.propose
    captured: list[Reader] = []
    ready, release = Event(), Event()

    def hold(reader: Reader, run_id: str, version: int, choice: Choice) -> ChangePlan | None:
        plan = original(reader, run_id, version, choice)
        captured.append(reader)
        ready.set()
        if not release.wait(5) or outcome == "failed":
            raise RuntimeError("Synthetic workflow failure")
        return plan

    monkeypatch.setattr(filing, "propose", hold)
    with TaskService(tmp_path / "tasks.db") as service:
        files = service.files
        pending = files.resolve(resolve(files.start(request())))
        try:
            assert ready.wait(5)
            (reader,) = captured
            assert not hasattr(reader, "revoke")
            assert not hasattr(reader, "move")
            reader.check_access()
            if outcome == "revoked":
                assert files.revoke(control(pending)).stage == Stage.REVOKED
                with pytest.raises(PermissionError):
                    reader.scan(1)
        finally:
            release.set()
        result = wait(files, pending)
        assert result.stage == Stage(outcome)
        assert bool(result.plan) == (outcome == "review")
        with pytest.raises(PermissionError):
            reader.check_access()

    with TaskService(tmp_path / "tasks.db") as reopened:
        saved = reopened.files.get(ref(pending))
        assert saved.stage == Stage(outcome)
        assert bool(saved.plan) == (outcome == "review")
        assert len(captured) == 1


def test_queued_grant_invalidated_by_shutdown(tmp_path: Path) -> None:
    from alder.runtime.scheduler import Scheduler

    scheduler = Scheduler(workers=1, backlog=1)
    release = Event()

    def hold_worker() -> None:
        release.wait(5)

    scheduler.submit(hold_worker)
    db = tmp_path / "tasks.db"
    with TaskService(db, scheduler=scheduler) as service:
        try:
            files = service.files
            pending = files.resolve(resolve(files.start(request())))
            files.close()
        finally:
            release.set()
    with TaskService(db) as reopened:
        saved = reopened.files.get(ref(pending))
        assert saved.stage == Stage.QUESTION
        assert wait(reopened.files, reopened.files.resolve(resolve(saved))).stage == Stage.REVIEW


def test_queued_planning_refuses_replaced_directory(tmp_path: Path) -> None:
    from alder.runtime.scheduler import Scheduler

    root, data = tmp_path / "source", tmp_path / "app"
    root.mkdir()
    data.mkdir()
    scheduler = Scheduler(workers=1, backlog=1)
    release = Event()

    def hold_worker() -> None:
        release.wait(5)

    scheduler.submit(hold_worker)
    with TaskService(data / "tasks.db", scheduler=scheduler) as service:
        files = service.files
        try:
            question = files.start(request(files.authorize(root).root_id))
            pending = files.resolve(resolve(question))
            root.rename(tmp_path / "original")
            root.mkdir()
            (root / "different.txt").write_text("unapproved")
        finally:
            release.set()
        # The snapshot check or the worker can detect replacement first.
        result = wait(files, pending)
        assert result.stage in (Stage.FAILED, Stage.UNCERTAIN)
        assert result.plan is None
        assert (root / "different.txt").read_text() == "unapproved"
        assert not (data / "filing-undo.sqlite3").exists()
