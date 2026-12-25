"""Rename metadata is separate from message content and activity order."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from alder.contracts.filing import ConversationTitle, HistoryQuery
from alder.contracts.tasks import RunQuery
from apps.sidecar.__main__ import dispatch
from apps.sidecar.protocol import Failure, Reply
from apps.sidecar.services.task_session import TaskSession
from apps.sidecar.services.tasks import Conflict, TaskService

OWNER = "a" * 32


@pytest.mark.parametrize(
    "title", ["", "  ", " x", "a\nb", "x\x00y", "a\u2028b", "名" * 81, 1, None]
)
def test_invalid_titles(title: str | int | None) -> None:
    with pytest.raises(ValidationError):
        ConversationTitle.model_validate({"conversation_id": OWNER, "title": title})


def test_rename_preserves_messages_order_and_cursor(tmp_path: Path) -> None:
    path = tmp_path / "tasks.sqlite3"
    other = "b" * 32
    with TaskService(path) as service:
        change = ConversationTitle(conversation_id=OWNER, title="复盘 · Review")
        with pytest.raises(Conflict):
            service.rename_conversation(change)
        for owner in (OWNER, other):
            service.reserve(owner, owner, "Original", 1, allow_new=True)
            service.finish(owner, owner, "Answer")
        first = service.list_conversations(RunQuery(limit=1))
        original = service.get_conversation(HistoryQuery(conversation_id=OWNER))
        service.rename_conversation(ConversationTitle(conversation_id=OWNER, title="🌱" * 80))
        assert service.rename_conversation(change) == change
        assert first == service.list_conversations(RunQuery(limit=1))
    with TaskService(path) as service:
        index = service.list_conversations(RunQuery())
        assert [c.title for c in index.conversations] == [None, change.title]
        assert service.get_conversation(HistoryQuery(conversation_id=OWNER)) == original
        assert index.conversations[-1].last_seq == 1


def test_automatic_title_cannot_overwrite_manual_rename(tmp_path: Path) -> None:
    auto = ConversationTitle(conversation_id=OWNER, title="First topic", only_if_untitled=True)
    manual = ConversationTitle(conversation_id=OWNER, title="My title")
    with TaskService(tmp_path / "tasks.sqlite3") as service:
        service.reserve(OWNER, OWNER, "Original", 1, allow_new=True)
        service.finish(OWNER, OWNER, "Answer")
        assert service.rename_conversation(auto) == auto
        assert service.rename_conversation(manual) == manual
        with pytest.raises(Conflict):
            service.rename_conversation(auto)
        assert service.list_conversations(RunQuery()).conversations[0].title == manual.title


def test_rename_protocol_rejects_extras_and_missing_fields(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ALDER_APP_DATA", str(tmp_path))
    session = TaskSession()
    try:
        session.open().reserve(OWNER, "c" * 32, "Hello", 1, allow_new=True)

        def rename(**payload: str) -> Reply | Failure:
            frame = {"id": 1, "protocol": 1, "command": "rename_conversation", "payload": payload}
            return dispatch(json.dumps(frame).encode(), tasks=session)

        assert isinstance(rename(conversation_id=OWNER, title="New", only_if_untitled="yes"), Failure)
        assert isinstance(rename(conversation_id=OWNER), Failure)
        assert isinstance(rename(title="New"), Failure)
        assert isinstance(rename(conversation_id=OWNER, title="New", text="Override"), Failure)
        assert isinstance(rename(conversation_id="d" * 32, title="New"), Failure)
        result = rename(conversation_id=OWNER, title="New")
        assert isinstance(result, Reply)
        assert result.result == ConversationTitle(conversation_id=OWNER, title="New")
    finally:
        session.close()
