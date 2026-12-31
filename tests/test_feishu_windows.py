"""Virtual-clock checks for independent inbound retention and follow-up deadlines."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError
from test_feishu_messages import inbox
from test_feishu_personal import follow, message
from test_feishu_routing import GOAL, Replay
from test_feishu_topics import FIRST, SECOND, send

from alder.contracts.coordinator import Budget
from alder.contracts.feishu import Deliver, Reason, Windows
from alder.contracts.work import Phase
from apps.sidecar.services.tasks import TaskService


def test_timing_configuration_is_bounded() -> None:
    assert Windows().model_dump() == {
        "context_minutes": 30,
        "follow_minutes": 30,
        "max_minutes": 120,
    }
    for invalid in (
        {"context_minutes": 0},
        {"context_minutes": 30.0},
        {"follow_minutes": "5"},
        {"max_minutes": True},
        {"max_minutes": 15},
        {"max_minutes": 30, "follow_minutes": 60},
        {"max_minutes": 481},
        {"scope": "all"},
    ):
        with pytest.raises(ValidationError):
            Windows.model_validate(invalid)


def test_default_dm_window_before_and_after_one_clear_request(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(r, preview=True, include_self=True)
        send(r, grant, "上周的超时已经解决", kind="notice")
        r.link.now += 15 * 60
        send(r, grant, "昨晚数据库耗时正常", kind="notice")
        r.link.now += 15 * 60
        task = send(r, grant, "帮我排查昨晚的结算超时", kind="work", background=(1,))
        assert task.session and task.reason == Reason.AUTOMATIC
        assert "上周" not in r.sent[-1]
        r.wait(GOAL, Phase.COMPLETED)
        assert "昨晚数据库耗时正常" in json.loads(r.prompts[0])["instruction"]
        r.link.now += 20 * 60
        assert send(r, grant, "我先排查重试", own=True).session == task.session
        r.link.now += 20 * 60
        assert send(r, grant, "重试次数翻倍", parent="om_4").session == task.session
        assert "我先排查重试" in r.sent[-1] and "结算超时" not in r.sent[-1]
        assert len(r.calls) == 1


def test_follow_survives_message_eviction_and_respects_hard_stop(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(
            r,
            preview=True,
            include_self=True,
            windows=Windows(context_minutes=5, follow_minutes=15, max_minutes=30),
        )
        initial = send(r, grant, FIRST, kind="work")
        assert initial.session
        r.wait(GOAL, Phase.COMPLETED)
        start = r.link.now
        r.link.now = start + 299
        assert len(inbox(r, grant).rows) == 1
        r.link.now += 1
        assert not inbox(r, grant).rows
        # The first reply is 10 minutes in. Raw text is already gone.
        r.link.now = start + 599
        assert send(r, grant, "只看昨天的数据", parent="om_1", own=True).session == initial.session
        assert FIRST not in r.sent[-1] and json.loads(r.sent[-1])["topics"]["1"]["turns"] == []
        # A reply to this new anchor extends beyond the original idle deadline.
        r.link.now = start + 1199
        assert send(r, grant, "重试次数翻倍", parent="om_2").session == initial.session
        assert "只看昨天的数据" not in r.sent[-1]
        r.link.now = start + 1798
        assert send(r, grant, "补充一下曲线", parent="om_3").session == initial.session
        assert not send(r, grant, "补充指标", parent="om_1").session
        assert "topics" not in json.loads(r.sent[-1])
        assert len(r.calls) == 1 and r.page().sessions[0].phase == Phase.COMPLETED


def test_idle_expiry_despite_live_messages_chatter_and_repetition(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(r, preview=True, windows=Windows(context_minutes=60, follow_minutes=5))
        first = send(r, grant, FIRST, kind="work")
        start = r.link.now
        r.link.now = start + 239
        assert send(r, grant, "新增一项检查", parent="om_1").session == first.session
        r.link.now = start + 500
        assert send(r, grant, "新增一项检查", parent="om_1").reason == Reason.UNCHANGED
        assert send(r, grant, "收到", kind="notice").reason == Reason.FILTERED
        assert send(r, grant, "吃饭吗", kind="chatter").reason == Reason.FILTERED
        assert not send(r, grant, "无法关联", topic=2).session
        r.link.now = start + 539
        assert not send(r, grant, "晚到补充", parent="om_1").session
        assert "topics" not in json.loads(r.sent[-1])
        assert len(tasks.feishu.inbox()[2]) == 7
        assert len(r.calls) == 1


@pytest.mark.parametrize("kind", ["work", "supplement"])
def test_old_workflow_expires_during_classification_without_blocking_a_new_task(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, preview=True, windows=Windows(follow_minutes=5))
        first = send(r, grant, FIRST, kind="work")
        r.wait(GOAL, Phase.COMPLETED)
        r.link.now += 295
        item = message(r, "oc_dm", SECOND if kind == "work" else "只分析昨晚的错误")
        fields = {"owner": "me", "task": "review"} if kind == "work" else {"topic": 1}
        r.output = json.dumps({"kind": kind, "evidence": item.text, **fields})
        r.entered.clear()
        r.resume.clear()
        try:
            r.control(Deliver(op="deliver", connection=grant.connection, messages=(item,)))
            assert r.entered.wait(2)
            assert "topics" in json.loads(r.sent[-1])
            r.link.now += 5
        finally:
            r.resume.set()
        r.read(2)
        latest = inbox(r, grant).rows[0]
        if kind == "work":
            assert (
                latest.reason == Reason.AUTOMATIC
                and latest.session
                and latest.session != first.session
            )
            assert len(r.page().sessions) == 2
        else:
            assert latest.reason == Reason.REVIEW and not latest.session
            assert len(r.page().sessions) == 1


def test_group_renewal_still_requires_trigger_and_sender_match(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, preview=True, windows=Windows(follow_minutes=5))
        first = send(r, grant, "小林请整理检查清单", chat="oc_team", kind="work")
        assert first.session
        r.link.now += 200
        assert (
            send(r, grant, "另外看错误率", chat="oc_team", parent="om_1").reason
            == Reason.LOCAL_FILTER
        )
        assert len(r.sent) == 1
        assert (
            send(r, grant, "小林，另外看错误率", chat="oc_team", parent="om_1").session
            == first.session
        )
        r.link.now += 150
        assert (
            send(r, grant, "小林，把周末分开看", chat="oc_team", parent="om_3").session
            == first.session
        )
        other = message(r, "oc_team", "小林，补充", "ou_bob").model_copy(update={"parent": "om_1"})
        r.output = json.dumps({"kind": "supplement", "topic": 1, "evidence": other.text})
        r.control(Deliver(op="deliver", connection=grant.connection, messages=(other,)))
        r.read(5)
        assert "topics" not in json.loads(r.sent[-1]) and not inbox(r, grant).rows[0].session
