"""M4 read-only workflow acceptance on synthetic data, including real interruption."""

import io
import json
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event

import pytest
from pydantic import ValidationError

from alder.contracts.enums import RunKind, StudyGoal, StudySource, TaskPhase, TaskStatus
from alder.contracts.tasks import (
    Checkpoint,
    Control,
    Measurement,
    Observation,
    PageRequest,
    RunQuery,
    RunRef,
    SampleReport,
    Snapshot,
    StartRun,
    Subscription,
)
from alder.runtime.scheduler import Busy, Scheduler
from alder.storage.task_store import Conflict, TaskStore
from apps.sidecar.__main__ import dispatch, serve
from apps.sidecar.protocol import MAX_FRAME, Failure, Reply
from apps.sidecar.schemas.conversations import Disconnected
from apps.sidecar.services.model_sessions import ModelSessions
from apps.sidecar.services.runs import inspect_sample
from apps.sidecar.services.tasks import TaskService


def sample(
    index: int = 1, *, keep: bool = False, pause: bool = False, goal: StudyGoal = StudyGoal.IDEAS
) -> StartRun:
    return StartRun(
        request_id=f"{index:032x}",
        conversation_id="a" * 32,
        message_id=f"{index + 100:032x}",
        kind=RunKind.RESEARCH,
        source=StudySource.SAMPLE,
        goal=goal,
        keep=keep,
        pause_before_analysis=pause,
    )


def ref(s: Snapshot) -> RunRef:
    return RunRef(run_id=s.run_id, conversation_id=s.conversation_id)


def control(s: Snapshot) -> Control:
    return Control(run_id=s.run_id, conversation_id=s.conversation_id, version=s.version)


def page(s: Snapshot, offset: int = 0) -> PageRequest:
    return PageRequest(
        run_id=s.run_id, conversation_id=s.conversation_id, version=s.version, offset=offset
    )


def wait(
    service: TaskService, s: Snapshot, expected: TaskStatus = TaskStatus.COMPLETED
) -> Snapshot:
    limit = time.monotonic() + 6
    while time.monotonic() < limit:
        next_state = service.get(ref(s))
        if next_state.status == expected:
            return next_state
        assert next_state.status in (TaskStatus.PENDING, TaskStatus.RUNNING)
        time.sleep(0.01)
    pytest.fail("worker did not reach a safe boundary")


@pytest.mark.parametrize(
    "changes",
    [
        {"source": "paste", "confirmed": True, "rows": []},
        {"rows": [[0, 0, 42]]},
        {"source": "paste", "rows": [[0, 0, 1]]},
        {"confirmed": True, "source": "paste", "rows": [[0, 0, 1]], "keep": True},
        {"confirmed": True, "source": "paste", "rows": [[0, 0, -1]]},
        {"confirmed": True, "source": "paste", "rows": [[0, 0, True]]},
        {"confirmed": True, "source": "paste", "rows": [[0, 0, "1"]]},
        {"confirmed": True, "source": "paste", "rows": [[1, 0, 1]]},
        {"confirmed": True, "source": "paste", "rows": [[0, 0, 1]] * 501},
        {"kind": "sample_inspection", "goal": "peers"},
        {"goal": "models", "source": "paste", "confirmed": True, "rows": [[0, 0, 1]]},
        {
            "goal": "models",
            "source": "paste",
            "confirmed": True,
            "measurements": [[0, 0, 0, 0, 1], [0, 0, 0, 0, 2]],
        },
        {
            "goal": "models",
            "source": "paste",
            "confirmed": True,
            "measurements": [[0, 0, 0, 0, 1.1]],
        },
        {"request_id": "../x"},
        {"conversation_id": ""},
        {"message_id": None},
        {"path": "/private"},
        {"tools": ["write"]},
        {"role": "system"},
        {"goal": None},
    ],
)
def test_reject_unsafe_or_ambiguous_frames(changes: dict[str, object]) -> None:
    frame = {
        "protocol": 1,
        "id": 9,
        "command": "start_run",
        "payload": {**sample().model_dump(), "keep": False, **changes},
    }
    assert dispatch(json.dumps(frame).encode()) == Failure(id=9, error="invalid_request")


def test_immutable_terminal_and_correlated_replay() -> None:
    with TaskService() as service:
        start = sample()
        initial = service.start(start)
        assert initial.status == TaskStatus.PENDING
        done = wait(service, initial)
        assert service.start(start) == done
        with pytest.raises(Conflict):
            service.start(sample(goal=StudyGoal.PEERS))
        with pytest.raises(Conflict):
            service.start(sample(2).model_copy(update={"message_id": start.message_id}))
        events = service.subscribe(
            Subscription(**ref(done).model_dump(), after_seq=initial.last_seq)
        )
        assert events.snapshot == done
        assert [e.seq for e in events.events] == list(range(2, done.last_seq + 1))
        assert events.events[-1].status == TaskStatus.COMPLETED
        assert not service.subscribe(
            Subscription(**ref(done).model_dump(), after_seq=done.last_seq)
        ).events
        metrics = service.artifact(page(done)).metrics
        assert [m.median for m in metrics[:3]] == [35, 70, 25]
        assert (metrics[1].left, metrics[1].right) == (5, 6)
        assert metrics[3].excluded and metrics[3].median == 30
        with pytest.raises(Conflict):
            service.artifact(page(initial))
        with pytest.raises(Conflict):
            service.artifact(page(done, done.size))
        with pytest.raises(Conflict):
            service.subscribe(Subscription(**ref(done).model_dump(), after_seq=done.last_seq + 1))
        for action in (service.pause, service.resume, service.cancel):
            with pytest.raises(Conflict):
                action(control(done))


@pytest.mark.parametrize(
    "goal", [StudyGoal.MODELS, StudyGoal.PRODUCTS, StudyGoal.INDUSTRY, StudyGoal.TECHNOLOGY]
)
def test_only_compare_compatible_measurements(goal: StudyGoal) -> None:
    rows = (
        Measurement(0, 0, 0, 0, 0),
        Measurement(1, 0, 0, 0, -12500),
        Measurement(2, 0, 1, 0, 100),
        Measurement(3, 0, 0, 1, 10),
        Measurement(4, 1, 0, 0, 100),
    )
    start = StartRun.model_validate(
        {
            **sample(goal=goal).model_dump(),
            "measurements": rows,
            "source": "paste",
            "confirmed": True,
        }
    )
    with TaskService() as service:
        result = service.artifact(page(wait(service, service.start(start))))
        assert not result.metrics
        assert [item.delta for item in result.differences] == [0, -12500, None, None, None]


def test_transient_500_rows_paginate_and_never_recover(tmp_path: Path) -> None:
    path = tmp_path / "tasks.db"
    rows = tuple(Observation(i, i, 999999999999 - i) for i in range(500))
    request = StartRun.model_validate(
        {**sample().model_dump(), "rows": rows, "source": "paste", "confirmed": True}
    )
    with TaskService(path) as service:
        finished = wait(service, service.start(request))
        assert finished.size == 1998
        offset = 0
        while True:
            part = service.artifact(page(finished, offset))
            assert len(Reply(id=999, result=part).model_dump_json().encode()) + 1 <= MAX_FRAME
            offset += len(part.metrics)
            if part.next_offset is None:
                break
            assert part.next_offset == offset
        assert offset == finished.size
        assert not service.list_runs(RunQuery()).runs
    assert b"999999999999" not in path.read_bytes()
    with TaskService(path) as service, pytest.raises(Conflict):
        service.get(ref(finished))


def test_pause_restart_isolation_and_control_race(tmp_path: Path) -> None:
    path = tmp_path / "tasks.db"
    with TaskService(path) as service:
        r1 = wait(service, service.start(sample(keep=True, pause=True)), TaskStatus.PAUSED)
        r2 = wait(service, service.start(sample(2, keep=True, pause=True)), TaskStatus.PAUSED)
        assert r1.phase == TaskPhase.ACCOUNTS
        assert r1.run_id != r2.run_id
    with TaskService(path) as service:
        latest = service.list_runs(RunQuery(limit=1))
        assert latest.runs == (r2,) and latest.next_before
        assert service.list_runs(RunQuery(before=latest.next_before)).runs == (r1,)
        with pytest.raises(Conflict):
            service.resume(control(r1).model_copy(update={"conversation_id": "e" * 32}))
        with pytest.raises(Conflict):
            service.artifact(page(r1))
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [
                pool.submit(action, control(r1)) for action in (service.resume, service.cancel)
            ]
        assert sum(isinstance(f.exception(), Conflict) for f in futures) == 1
        assert service.get(ref(r2)) == r2
        done = wait(service, service.resume(control(r2)))
        with pytest.raises(Conflict):
            service.resume(control(r2))
    with TaskService(path) as service:
        assert service.get(ref(r2)) == done
        assert service.artifact(page(done)).metrics[0].median == 35


def test_interrupted_running_checkpoint_is_paused_and_backed_up(tmp_path: Path) -> None:
    path = tmp_path / "tasks.db"
    saved = tmp_path / "backup.db"
    store = TaskStore(path)
    first = Checkpoint(
        graph_version=1,
        start=sample(keep=True),
        status=TaskStatus.PENDING,
        phase=TaskPhase.CHECKING,
        seq=1,
    )
    store.save(first)
    running = first.model_copy(
        update={"seq": 2, "status": TaskStatus.RUNNING, "phase": TaskPhase.ACCOUNTS}
    )
    store.save(running)
    store.backup(saved)
    store.close()
    with TaskService(saved) as service:
        paused = service.get(ref(first.snapshot()))
        assert paused.status == TaskStatus.PAUSED and paused.version == 3
        assert wait(service, service.resume(control(paused))).status == TaskStatus.COMPLETED
    with sqlite3.connect(path) as db:
        db.execute("DELETE FROM events WHERE seq=2")
    with pytest.raises(Conflict):
        TaskService(path)


def test_future_schema_is_rejected(tmp_path: Path) -> None:
    path = tmp_path / "tasks.db"
    with sqlite3.connect(path) as db:
        db.execute("PRAGMA user_version=99")
    with pytest.raises(ValueError, match="Unsupported"):
        TaskService(path)


@pytest.mark.parametrize("cancel", [True, False])
def test_late_result_cannot_overwrite_control_or_block_queries(cancel: bool) -> None:
    entered, release = Event(), Event()

    def inspect() -> SampleReport:
        entered.set()
        assert release.wait(timeout=4)
        return inspect_sample()

    req = StartRun(
        request_id="a" * 32,
        message_id="b" * 32,
        conversation_id="c" * 32,
        kind=RunKind.SAMPLE_INSPECTION,
        source=StudySource.SAMPLE,
    )
    with TaskService(inspect=inspect, scheduler=Scheduler(workers=1, backlog=0)) as service:
        initial = service.start(req)
        assert entered.wait(timeout=3)
        running = service.get(ref(initial))
        with pytest.raises(Busy):
            service.start(sample(7))
        with pytest.raises(Conflict):
            service.get(
                RunRef(run_id=sample(7).request_id, conversation_id=sample(7).conversation_id)
            )
        updated = (service.cancel if cancel else service.pause)(control(running))
        release.set()
        assert updated.status == (TaskStatus.CANCELLED if cancel else TaskStatus.PAUSED)
        for _ in range(100):
            try:
                follow = service.start(sample(8))
                break
            except Busy:
                time.sleep(0.01)
        wait(service, follow)
        assert service.get(ref(initial)) == updated


def test_worker_failure_is_redacted() -> None:
    def fail() -> SampleReport:
        raise RuntimeError("sensitive contents")

    with TaskService(inspect=fail) as service:
        request = StartRun(
            request_id="a" * 32,
            message_id="b" * 32,
            conversation_id="c" * 32,
            kind=RunKind.SAMPLE_INSPECTION,
            source=StudySource.SAMPLE,
        )
        failed = wait(service, service.start(request), TaskStatus.FAILED)
        assert "sensitive" not in failed.model_dump_json()
        with pytest.raises(Conflict):
            service.artifact(page(failed))


def test_invalid_identifiers_and_pages() -> None:
    with pytest.raises(ValidationError):
        RunQuery(limit=41)
    with pytest.raises(ValidationError):
        Control(run_id="a" * 32, conversation_id="b" * 32, version=True)
    with pytest.raises(ValidationError):
        PageRequest(run_id="a" * 32, conversation_id="b" * 32, version=1, offset=-1)


def test_slow_model_lane_does_not_block_health_or_tasks(monkeypatch: pytest.MonkeyPatch) -> None:
    release = Event()

    def blocked(_self: ModelSessions) -> Disconnected:
        assert release.wait(timeout=3)
        return Disconnected()

    class Responses(io.BytesIO):
        def write(self, data: bytes) -> int:
            size = super().write(data)
            if json.loads(data)["id"] == 3:
                release.set()
            return size

    monkeypatch.setattr(ModelSessions, "disconnect", blocked)
    monkeypatch.delenv("ALDER_APP_DATA", raising=False)
    reader = io.BytesIO(
        b'{"id":1,"command":"disconnect_model","protocol":1}\n'
        b'{"id":2,"command":"health","protocol":1}\n'
        b'{"id":3,"command":"list_runs","payload":{},"protocol":1}\n'
    )
    writer = Responses()
    serve(reader, writer)
    assert [Reply.model_validate_json(line).id for line in writer.getvalue().splitlines()] == [
        2,
        3,
        1,
    ]


def test_v2_history_backup_and_repeat_open(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    store = TaskStore(path)
    store.close()
    with sqlite3.connect(path) as db:
        db.executescript("""
            DROP TABLE reply_timings;
            DROP TABLE model_receipts;
            INSERT INTO messages(owner,id,seq,text,answer,turn)
                VALUES ('chat','question',1,'sample','reply',1);
            PRAGMA user_version=2;
        """)
    for _ in range(2):
        store = TaskStore(path)
        try:
            assert store.db.execute("PRAGMA user_version").fetchone()[0] == 3
            assert store.db.execute("SELECT answer FROM messages").fetchone()[0] == "reply"
            assert store.db.execute("SELECT count(*) FROM reply_timings").fetchone()[0] == 0
        finally:
            store.close()
    (backup,) = tmp_path.glob("tasks.sqlite3.v2.*.bak")
    assert backup.stat().st_mode & 0o077 == 0
    with sqlite3.connect(backup) as original:
        assert original.execute("PRAGMA user_version").fetchone()[0] == 2
        assert original.execute("SELECT text FROM messages").fetchall() == [("sample",)]


def test_upgrade_rolls_back_incompatible_store(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    with sqlite3.connect(path) as db:
        db.executescript("CREATE TABLE messages (data TEXT); PRAGMA user_version=2;")
        db.execute("INSERT INTO messages VALUES ('keep')")
    with pytest.raises(sqlite3.OperationalError):
        TaskStore(path)
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2
        assert db.execute("SELECT * FROM messages").fetchall() == [("keep",)]
        assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='reply_timings'").fetchall()
