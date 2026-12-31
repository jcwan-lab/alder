"""Personal inbox lifecycle. No real accounts, model calls or network."""

from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import TypeAdapter, ValidationError

from alder.contracts.feishu import (
    Deliver,
    Follow,
    Incoming,
    PersonalRoute,
    PersonalScope,
    Read,
    Request,
    Stop,
)
from alder.contracts.projects import ProjectProfile, ProjectRef, ProjectSave
from alder.storage.history import PlanConflict
from apps.sidecar.services.feishu import LIMIT, Feishu
from apps.sidecar.services.tasks import TaskService

READ = Read(op="read")


@dataclass
class Clock:
    now: int = 1_800_000_000


@dataclass
class Inbox:
    source: Feishu
    clock: Clock
    start: Follow
    connection: str

    def delivery(self, number: int) -> Deliver:
        msg = Incoming(
            chat_id="oc_dm",
            sender="ou_peer",
            created=self.clock.now * 1000,
            message_id=f"om_{number}",
            text="private sample",
        )
        return Deliver(op="deliver", connection=self.connection, messages=(msg,))


@pytest.fixture
def inbox(tmp_path: Path) -> Iterator[Inbox]:
    clock = Clock()
    with TaskService(tmp_path / "test.db") as service:
        source = service.feishu = Feishu(service._memories.project, lambda: clock.now)
        project = service.save_project(
            ProjectSave(request_id=uuid4().hex, profile=ProjectProfile(name="Demo"))
        )
        ref = ProjectRef(
            station_id=project.station_id, project_id=project.project_id, revision=project.revision
        )
        route = PersonalRoute(chat_id="oc_dm", peer="ou_peer", project_ids=(ref.project_id,))
        start = Follow(
            op="follow", scope=PersonalScope(owner="ou_self", routes=(route,), projects=(ref,))
        )
        connection = source.control(start).connection
        assert connection
        yield Inbox(source, clock, start, connection)


def test_expiry_capacity_and_no_plaintext(inbox: Inbox) -> None:
    source = inbox.source
    for i in range(LIMIT + 1):
        source.control(inbox.delivery(i))
    state = source.control(inbox.delivery(0))
    assert state.accepted == state.pending == LIMIT and state.gaps == state.duplicates == 1
    assert "private sample" not in state.model_dump_json() + repr(source.inbox())
    inbox.clock.now += inbox.start.scope.windows.context_minutes * 60
    assert not source.inbox()[2]
    assert source.control(inbox.delivery(LIMIT + 1)).pending == 1


def test_disconnect_revocation_and_reauthorization(inbox: Inbox) -> None:
    source = inbox.source
    old = inbox.delivery(1)
    source.control(old)
    with pytest.raises(PlanConflict):
        source.control(inbox.start)
    source.control(Stop(op="disconnect", connection=inbox.connection))
    assert not source.inbox()[2]
    key = source.control(inbox.start).connection
    assert key and key != inbox.connection
    with pytest.raises(PlanConflict):
        source.control(old)
    assert source.control(old.model_copy(update={"connection": key})).duplicates == 1
    inbox.connection = key
    assert source.control(inbox.delivery(2)).pending == 1
    source.forget_project(inbox.start.scope.projects[0].project_id)
    state = source.control(READ)
    assert state.revoked and state.phase == "offline" and not state.connection and not state.pending
    with pytest.raises(PlanConflict):
        source.control(inbox.delivery(3))


@pytest.mark.parametrize("op", ["connect", "enable", "pause", "event"])
def test_bot_commands_removed(op: str) -> None:
    with pytest.raises(ValidationError):
        TypeAdapter(Request).validate_python({"op": op})


def test_invalid_delivery(inbox: Inbox) -> None:
    delivery = inbox.delivery(1)
    for messages in ([], list(delivery.messages) * 11, [{"text": "unknown"}]):
        with pytest.raises(ValidationError):
            Deliver.model_validate({**delivery.model_dump(), "messages": messages})
    for change in (
        {"sender": "invalid"},
        {"text": " "},
        {"text": "x" * 4001},
        {"app_secret": "unused"},
    ):
        with pytest.raises(ValidationError):
            Incoming.model_validate({**delivery.messages[0].model_dump(), **change})


def test_replay_deduplicates_acknowledged_and_uncertain_calls_after_restart(
    inbox: Inbox, tmp_path: Path
) -> None:
    path = tmp_path / "receipts.db"
    start = inbox.clock.now * 1000
    follow = inbox.start.model_copy(update={"since": start})
    old = [inbox.delivery(i).messages[0] for i in range(3)]
    inbox.clock.now += 3600
    with TaskService(path) as service:
        source = Feishu(inbox.source._verify, lambda: inbox.clock.now, db=service._store.db)
        connection = source.control(follow).connection
        assert connection
        before = old[0].model_copy(update={"created": start - 1, "message_id": "om_before"})
        request = Deliver(op="deliver", connection=connection, messages=(*old, before))
        state = source.control(request)
        assert state.accepted == 3 and state.ignored == 1
        first, uncertain, _ = source.inbox()[2]
        source.complete(first)
        with service.coordinator.db as db:
            db.execute(
                "INSERT INTO synthetic_events VALUES(?,?,?)",
                ("feishu:" + uncertain.event, "2026-01-01", 100),
            )
        source.close()
    with TaskService(path) as service:
        source = Feishu(inbox.source._verify, lambda: inbox.clock.now, db=service._store.db)
        connection = source.control(follow).connection
        state = source.control(request.model_copy(update={"connection": connection}))
        assert (state.accepted, state.duplicates, state.ignored) == (1, 2, 1)
        assert source.inbox()[2][0].message_id == "om_2"
        assert b"private sample" not in path.read_bytes()
        source.close()
        with pytest.raises(PlanConflict):
            source.control(follow.model_copy(update={"since": inbox.clock.now * 1000 + 1}))
