"""Synthetic time and model calls through production Feishu routing and work references."""

import json
from collections.abc import Callable
from pathlib import Path
from threading import Event
from time import monotonic, sleep

import pytest
from test_feishu_discussion import GOAL_EDIT
from test_feishu_group_threads import GroupReplay
from test_feishu_personal import follow
from test_feishu_routing import GOAL, Replay
from test_feishu_topics import send
from test_work_context import ask, chat, copy_request, preview, request

from alder.contracts.coordinator import Budget, Disable
from alder.contracts.feishu import Analyze, Drive, Reason, Stop, Windows
from alder.contracts.work import Inspect, Page, Phase, Summary
from alder.storage.history import PlanConflict
from apps.sidecar.services import feishu_refresh
from apps.sidecar.services.feishu_intent import Edit
from apps.sidecar.services.tasks import TaskService

FACT = Edit(kind="fact", text="重试翻倍")
DECISION = Edit(kind="decision", text="先查重试")
REVISED = "先核实重试次数，排查结算超时。"


def response(text: str = REVISED, quote: str = FACT.text) -> str:
    return json.dumps({"draft": text, "evidence": [{"source": "instruction", "quote": quote}]})


def wait_for(test: Callable[[], bool]) -> None:
    limit = monotonic() + 3
    while not test():
        if monotonic() > limit:
            raise AssertionError("Timed out waiting for simulated refresh")
        sleep(0.005)


def tick(r: Replay, seconds: int) -> None:
    r.link.now += seconds
    r.tasks.feishu.changed.set()


def inspect(r: Replay) -> Page:
    (item,) = r.page().sessions
    return r.work.handle(
        r.pool,
        Inspect(
            op="inspect", project=r.ref, work_session_id=item.work_session_id, run_id=item.run_id
        ),
    )


def start(r: Replay, *, waiting: bool = False) -> tuple[Analyze, Summary]:
    grant = follow(r, preview=True, include_self=True, windows=Windows(follow_minutes=5))
    msg = send(r, grant, "请排查结算超时，准备评审稿", kind="work", notes=(GOAL_EDIT,))
    assert msg.session
    return grant, r.wait(GOAL, Phase.RUNNING if waiting else Phase.COMPLETED)


def state(r: Replay) -> str:
    update = inspect(r).draft_update
    return update.state if update else ""


def test_first_draft_and_three_updates_share_one_refresh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        gate = r.hold[GOAL] = Event()
        try:
            grant, first = start(r, waiting=True)
            for edit in (FACT, Edit(kind="constraint", text="只看昨晚"), DECISION):
                assert send(r, grant, edit.text, notes=(edit,)).session == first.work_session_id
            tick(r, 20)
            assert state(r) == "queued" and len(r.calls) == 1
            # Distinct responses for the blocked initial call and the later update.
            r.replies[GOAL] = response("首稿，排查结算超时", "排查结算超时")
        finally:
            gate.set()
        r.wait(GOAL, Phase.COMPLETED)
        r.replies[GOAL] = response()
        tick(r, 10)
        wait_for(lambda: len(r.calls) == 2)
        wait_for(lambda: state(r) == "synced")
        assert len(r.page().sessions) == 1
        latest = inspect(r)
        assert latest.detail and latest.detail.revision == 2
        assert latest.draft_update and latest.draft_update.updated_at_ms
        assert (
            len(latest.draft_update.events) == 3
            and latest.detail.delivery
            and latest.detail.delivery.draft == REVISED
        )
        prompt = json.loads(r.prompts[1])
        assert prompt["previous"] == "首稿，排查结算超时"
        assert all(t in prompt["instruction"] for t in ("重试翻倍", "只看昨晚", "先查重试"))
        assert not any(t in r.prompts[1] for t in ("om_1", "ou_alice", "oc_dm"))


def test_copy_preview_and_actual_chat_receive_the_latest_verified_context(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant, first = start(r)
        q = request(r, first)
        original = preview(r, q)
        send(r, grant, FACT.text, notes=(FACT,))
        with pytest.raises(PlanConflict):
            r.work.context.take(ask(r, q, original))
        earlier = preview(r, q)
        assert earlier.material.discussion and "尚未更新" in earlier.material.discussion
        copied = r.work.handle(r.pool, copy_request(r, first)).handoff
        assert copied and FACT.text in copied.text and "尚未更新" in copied.text
        r.replies[GOAL] = response()
        tick(r, 29)
        assert state(r) == "queued"
        tick(r, 1)
        wait_for(lambda: state(r) == "synced")
        (latest,) = r.page().sessions
        assert latest.revision == 2 and latest.source == first.source
        assert inspect(r).detail and len(r.calls) == 2
        for stale in (q, copy_request(r, first)):
            with pytest.raises(PlanConflict):
                r.work.handle(r.pool, stale)
        fresh = r.work.handle(r.pool, copy_request(r, latest)).handoff
        assert fresh and REVISED in fresh.text and FACT.text in fresh.text
        assert "尚未更新" not in fresh.text and REVISED not in copied.text
        target = request(r, latest)
        packet = preview(r, target)
        assert packet.material.draft == REVISED
        prompts = chat(monkeypatch)
        r.client.send(ask(r, target, packet), tasks)
        assert len(prompts) == 1 and REVISED in prompts[0] and FACT.text in prompts[0]
        assert all(
            k not in prompts[0] for k in ("om_1", "oc_dm", first.work_session_id, "尚未更新")
        )


def test_continuous_discussion_caps_delay_and_repetition_does_not_redraft(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=180000))
        grant, first = start(r)
        send(r, grant, FACT.text, notes=(FACT,))
        r.replies[GOAL] = response()
        for i in range(5):
            r.link.now += 21
            text = f"新增数据第{i}项"
            send(r, grant, text, notes=(Edit(kind="fact", text=text),))
        tick(r, 9)
        assert state(r) == "queued"
        tick(r, 1)
        wait_for(lambda: state(r) == "synced")
        assert len(r.calls) == 2 and "新增数据第4项" in r.prompts[-1]
        row = send(r, grant, "还是重试翻倍", notes=(FACT,))
        assert row.reason == Reason.UNCHANGED
        tick(r, 35)
        assert state(r) == "synced" and len(r.calls) == 2
        assert r.page().sessions[0].work_session_id == first.work_session_id


@pytest.mark.parametrize("action", ["drive", "stop", "cancel", "expire", "revoke", "newer"])
def test_late_completion_cannot_override_newer_work_or_permissions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, action: str
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant, first = start(r)
        send(r, grant, FACT.text, notes=(FACT,))
        r.replies[GOAL] = response("过期结果")
        gate = r.hold[GOAL] = Event()
        try:
            tick(r, 30)
            wait_for(lambda: len(r.calls) == 2)
            assert state(r) == "updating"
            if action == "drive":
                p = tasks.routing.active
                assert p
                r.control(
                    Drive(
                        op="drive",
                        connection=grant.connection,
                        policy=p.key,
                        chat_id="oc_dm",
                        enabled=False,
                    )
                )
            elif action == "stop":
                r.control(Stop(op="disconnect", connection=grant.connection))
            elif action == "cancel":
                assert (
                    send(r, grant, "取消评审", kind="cancel", parent="om_1").reason
                    == Reason.CANCELLED
                )
            elif action == "revoke":
                tasks.coordinator.handle(r.pool, Disable(op="disable", revision=1))
            elif action == "expire":
                tick(r, 300)
            else:
                send(r, grant, DECISION.text, notes=(DECISION,))
        finally:
            gate.set()
        wait_for(lambda: not r.work.running)
        page = inspect(r)
        assert page.detail and "过期结果" not in page.detail.model_dump_json()
        if action == "cancel":
            assert page.detail.phase == Phase.CANCELLED and not page.discussion
        elif action == "newer":
            assert state(r) == "queued"
            r.replies[GOAL] = response("已按最新决定，先查重试", "先查重试")
            tick(r, 30)
            wait_for(lambda: state(r) == "synced")
            assert r.detail(r.page().sessions[0]).revision == 2
        else:
            assert page.detail.run_id == first.run_id and state(r) == "stale"


@pytest.mark.parametrize("failure", ["budget", "bad_quote", "old_quote", "question", "receipt"])
def test_failed_refresh_keeps_draft_and_has_no_implicit_retry(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    path = tmp_path / "test.db"
    with TaskService(path) as tasks:
        r = Replay(
            tasks, monkeypatch, budget=Budget(tokens=150000, calls=3 if failure == "budget" else 20)
        )
        grant, first = start(r)
        send(r, grant, FACT.text, notes=(FACT,))
        r.wrong_receipt = failure == "receipt"
        r.replies[GOAL] = (
            '{"question":"请重新确认？"}'
            if failure == "question"
            else response(
                quote={"bad_quote": "不存在", "old_quote": GOAL_EDIT.text}.get(failure, FACT.text)
            )
        )
        tick(r, 30)
        wait_for(lambda: state(r) == "stale")
        tick(r, 60)
        assert inspect(r).detail == r.detail(first)
        assert len(r.calls) == (1 if failure == "budget" else 2)
        saved = r.work.store.discussion(r.detail(first))
        assert saved and saved.draft_pending
    with TaskService(path) as tasks:
        head = tasks.work.store.get(r.ref.project_id, first.work_session_id)
        assert head.run_id == first.run_id and not tasks.routing.refresh.jobs
        assert tasks.work.store.discussion(head) == saved


def test_group_update_wakes_without_a_new_message(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Advance only the simulated clock. The routing timer must wake on its own.
    monkeypatch.setattr(feishu_refresh, "QUIET_MS", 80)
    with TaskService(tmp_path / "test.db") as tasks:
        r = GroupReplay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(r, preview=True, follow_thread=True)
        first = send(
            r, grant, "小林，请排查结算超时", chat="oc_team", kind="work", notes=(GOAL_EDIT,)
        )
        r.wait(GOAL, Phase.COMPLETED)
        r.replies[GOAL] = response()
        update = send(
            r, grant, "昨晚重试翻倍", chat="oc_team", parent="om_1", sender="ou_bob", notes=(FACT,)
        )
        assert update.session == first.session
        wait_for(lambda: not tasks.feishu.changed.is_set())
        r.link.now += 1
        wait_for(lambda: r.page().sessions[0].revision == 2)
        assert len(r.calls) == 2 and len(r.sent) == 2 and len(r.page().sessions) == 1


def test_brainstorming_does_not_pay_for_another_draft_after_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant, first = start(r)
        send(r, grant, FACT.text, notes=(FACT,))
        r.replies[GOAL] = response(quote="不存在")
        tick(r, 30)
        wait_for(lambda: state(r) == "stale")
        send(r, grant, "有可能是连接池", notes=(Edit(kind="hypothesis", text="可能是连接池"),))
        assert state(r) == "stale" and not tasks.routing.refresh.jobs
        copied = r.work.handle(r.pool, copy_request(r, first)).handoff
        assert copied and "可能是连接池" in copied.text and "尚未更新" in copied.text
        assert len(r.calls) == 2
