"""Saved Feishu drafts are project material, even with an empty message inbox."""

from pathlib import Path

import pytest
from test_feishu_routing import FIRST, GOAL, Replay
from test_work_context import ask, chat, copy_request, request

from alder.contracts.coordinator import Disable
from alder.contracts.feishu import Stop
from alder.contracts.work import Phase, ReferenceErrorCode
from apps.sidecar.__main__ import _route
from apps.sidecar.protocol import Failure, WorkRequest
from apps.sidecar.services.task_session import TaskSession
from apps.sidecar.services.tasks import TaskService
from apps.sidecar.services.work_context import ReferenceConflict


@pytest.mark.parametrize("profile", [None, "alpha"])
def test_reference_after_restart_without_receiving(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, profile: str | None
) -> None:
    db = tmp_path / "test.db"
    with TaskService(db) as tasks:
        r = Replay(tasks, monkeypatch)
        r.control(r.allow)
        r.push(FIRST)
        done = r.wait(GOAL, Phase.COMPLETED)
        r.control(Stop(op="disconnect", connection=r.allow.connection))
        assert not tasks.routing.active
        assert r.work.handle(r.pool, request(r, done)).preview
        if profile:
            tasks.coordinator.handle(
                r.pool, r.bg.model_copy(update={"revision": 1, "profile": profile})
            )
        r.pool.disconnect()
    with TaskService(db) as reopened:
        assert not reopened.routing.active and not reopened.coordinator.grant
        r.tasks = reopened
        r.session = r.pool.connect(r.server).session
        r.client = r.pool.get(r.session)
        r.catalog = r.client.discover(r.session).revision
        r.target = r.target.model_copy(
            update={
                "session": r.session,
                "selection": r.target.selection.model_copy(update={"revision": r.catalog}),
            }
        )
        q = request(r, done)
        preview = reopened.work.handle(r.pool, q).preview
        assert preview and preview.material.draft and preview.material.citations
        assert reopened.work.handle(r.pool, copy_request(r, done)).handoff
        prompts = chat(monkeypatch)
        answer = r.client.send(ask(r, q, preview), reopened)
        assert answer.text == "private answer"
        assert len(prompts) == 1 and preview.material.draft in prompts[0]
        assert len(r.sent) == 1 and not reopened.routing.active


def test_project_removal_rejects_existing_token_and_reports_reason(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ALDER_APP_DATA", str(tmp_path))
    session = TaskSession()
    try:
        tasks = session.open()
        r = Replay(tasks, monkeypatch)
        r.control(r.allow)
        r.push(FIRST)
        done = r.wait(GOAL, Phase.COMPLETED)
        q = request(r, done)
        preview = r.work.handle(r.pool, q).preview
        assert preview
        tasks.coordinator.handle(
            r.pool, r.bg.model_copy(update={"revision": 1, "projects": (r.alt,)})
        )
        prompts = chat(monkeypatch)
        with pytest.raises(ReferenceConflict, match="work_access_revoked"):
            r.client.send(ask(r, q, preview), tasks)
        assert not prompts
        for payload in (q, copy_request(r, done)):
            result = _route(
                WorkRequest(protocol=1, id=7, command="work_sessions", payload=payload),
                r.pool,
                session,
            )
            assert result == Failure(id=7, error=ReferenceErrorCode.ACCESS)
        tasks.coordinator.handle(r.pool, r.bg.model_copy(update={"revision": 2}))
        assert r.work.handle(r.pool, q).preview
        tasks.coordinator.handle(r.pool, Disable(op="disable", revision=3))
        with pytest.raises(ReferenceConflict, match="work_access_revoked"):
            r.work.handle(r.pool, q)
    finally:
        session.close()
