"""Replay group messages locally with scripted model decisions and a virtual clock."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError
from test_feishu_personal import follow
from test_feishu_routing import GOAL, Replay
from test_feishu_topics import send

from alder.contracts.coordinator import Budget
from alder.contracts.feishu import PersonalRoute, Reason, Windows
from alder.contracts.work import ListWork, Page, Phase
from apps.sidecar.services.tasks import TaskService


class GroupReplay(Replay):
    def page(self) -> Page:
        return self.work.handle(self.pool, ListWork(op="list", project=self.alt))


def test_thread_permission_is_strict_and_only_for_groups() -> None:
    row = {"chat_id": "oc_team", "peer": None, "project_ids": []}
    assert not PersonalRoute.model_validate(row).follow_thread
    for invalid in ("true", 1, None, []):
        with pytest.raises(ValidationError):
            PersonalRoute.model_validate({**row, "follow_thread": invalid})
    with pytest.raises(ValidationError):
        PersonalRoute.model_validate({**row, "peer": "ou_alice", "follow_thread": True})


def test_group_follows_one_authorized_thread_across_participants(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = GroupReplay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(r, preview=True, include_self=True, follow_thread=True)
        first = send(r, grant, "小林，请排查结算超时", chat="oc_team", kind="work")
        assert first.session
        r.wait(GOAL, Phase.COMPLETED)
        assert (
            send(r, grant, "会不会是索引？", chat="oc_team", own=True, parent="om_1").session
            == first.session
        )
        update = send(
            r, grant, "慢查询没增加，重试翻倍", chat="oc_team", sender="ou_bob", parent="om_2"
        )
        assert update.reason == Reason.LINKED and update.session == first.session
        assert json.loads(r.sent[-1])["topics"]["1"]["same_requester"] is False
        assert all(s not in r.sent[-1] for s in ["ou_bob", "om_1", "oc_team"])
        assert (
            send(r, grant, "先查重试", chat="oc_team", sender="ou_carol", root="om_1").session
            == first.session
        )
        assert (
            send(r, grant, "午饭吃什么", chat="oc_team", kind="chatter", parent="om_1").reason
            == Reason.FILTERED
        )
        assert len(r.page().sessions) == len(r.calls) == 1


@pytest.mark.parametrize("kind", ["work", "change", "cancel"])
def test_reply_consent_cannot_authorize_work_or_mutate_a_task(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, kind: str
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = GroupReplay(tasks, monkeypatch)
        grant = follow(r, preview=True, follow_thread=True)
        first = send(r, grant, "小林，请整理检查清单", chat="oc_team", kind="work")
        r.wait(GOAL, Phase.COMPLETED)
        reply = send(r, grant, "取消评审，先不用准备", chat="oc_team", kind=kind, parent="om_1")
        assert reply.reason == Reason.THREAD_ONLY and not reply.session
        assert not json.loads(r.sent[-1])["linked_work"]
        outsider = send(
            r,
            grant,
            "小林，取消这次评审",
            chat="oc_team",
            sender="ou_bob",
            kind="cancel",
            parent="om_1",
        )
        assert not outsider.session and outsider.reason == Reason.REVIEW
        assert (
            send(r, grant, "补充周末数据", chat="oc_team", parent="om_1").session == first.session
        )
        assert len(r.calls) == len(r.page().sessions) == 1


def test_scope_and_expiry_filter_group_replies_before_model_access(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = GroupReplay(tasks, monkeypatch)
        grant = follow(r, preview=True, follow_thread=True, windows=Windows(follow_minutes=5))
        assert send(r, grant, "小林，请排查结算", chat="oc_team", kind="work").session
        assert send(r, grant, "小林，另请检查搜索", chat="oc_team", kind="work").session
        for row in (
            send(r, grant, "无回复关系", chat="oc_team"),
            send(r, grant, "其他群聊", chat="oc_auto", parent="om_1"),
            send(r, grant, "无关回复", chat="oc_team", parent="om_999"),
            send(r, grant, "跨项目 ASR", chat="oc_team", parent="om_1"),
            send(r, grant, "冲突", chat="oc_team", parent="om_1", root="om_2"),
        ):
            assert row.reason == Reason.LOCAL_FILTER
        r.link.now += 301
        assert send(r, grant, "过期", chat="oc_team", parent="om_1").reason == Reason.LOCAL_FILTER
        assert len(r.sent) == 2


def test_group_background_only_uses_eligible_messages_and_smart_can_match_without_reply(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = GroupReplay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(r, preview=True, follow_thread=True)
        send(r, grant, "未授权群消息", chat="oc_team", kind="notice")
        send(r, grant, "小林，昨晚重试翻倍", chat="oc_team", kind="notice")
        first = send(r, grant, "小林，帮我排查一下", chat="oc_team", kind="work", background=(1,))
        assert first.session and "昨晚重试翻倍" in r.sent[-1]
        r.wait(GOAL, Phase.COMPLETED)
        assert "昨晚重试翻倍" in r.prompts[0]
        send(r, grant, "仅允许跟进", chat="oc_team", parent="om_3", kind="notice")
        send(r, grant, "小林，检查新问题", chat="oc_team", kind="notice")
        assert "仅允许跟进" not in r.sent[-1]
        assert all("未授权群消息" not in s for s in r.sent + r.prompts)
        second = send(r, grant, "小林，请排查 ASR 超时", chat="oc_smart", project=1, kind="work")
        assert second.session and second.session != first.session
        later = send(r, grant, "ASR 超时与缓存有关", chat="oc_smart", project=1, sender="ou_bob")
        assert later.session == second.session
        assert "昨晚重试翻倍" not in r.sent[-1]
