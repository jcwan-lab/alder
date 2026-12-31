"""Replay verified note edits through the message, workflow and persistence boundaries."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError
from test_feishu_group_threads import GroupReplay
from test_feishu_personal import follow
from test_feishu_routing import GOAL, Replay
from test_feishu_topics import send

from alder.contracts.coordinator import Budget
from alder.contracts.feishu import Reason, ValidationIssue, Windows
from alder.contracts.work import Discussion, DiscussionPoint, Inspect, Page, Phase, SourceLocator
from apps.sidecar.services.feishu_intent import Edit
from apps.sidecar.services.tasks import TaskService

GOAL_EDIT = Edit(kind="goal", text="排查结算超时")


def test_verified_notes_survive_expiry_and_restart_without_replaying_the_chat(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    path = tmp_path / "test.db"
    with TaskService(path) as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=160000))
        grant = follow(r, preview=True, include_self=True, windows=Windows(context_minutes=5))
        prior = send(r, grant, "注意这次只看昨晚，前文尾巴", kind="notice")
        first = send(
            r,
            grant,
            "请排查结算超时，准备评审稿",
            kind="work",
            background=(1,),
            notes=(GOAL_EDIT, Edit(kind="constraint", text="只看昨晚", source=1)),
        )
        assert first.session
        current = r.wait(GOAL, Phase.COMPLETED)

        def inspect() -> Page:
            return r.work.handle(
                r.pool,
                Inspect(
                    op="inspect",
                    project=r.ref,
                    work_session_id=current.work_session_id,
                    run_id=current.run_id,
                ),
            )

        initial = inspect()
        assert [p.kind for p in initial.discussion] == ["goal", "constraint"]
        assert initial.discussion[1].source.event == prior.event
        assert all(p.available for p in initial.discussion)
        assert not r.page().discussion
        hypothesis = send(
            r,
            grant,
            "可能是慢查询？未摘录语句",
            own=True,
            notes=(Edit(kind="hypothesis", text="可能是慢查询"),),
        )
        assert hypothesis.session == first.session
        assert inspect().discussion[-1].from_self
        r.link.now += 301
        assert not any(p.available for p in inspect().discussion)
        corrected = send(
            r,
            grant,
            "慢查询没有增加，重试翻倍",
            notes=(
                Edit(kind="fact", text="慢查询没有增加", replace=3),
                Edit(kind="fact", text="重试翻倍"),
            ),
        )
        assert corrected.session == first.session
        topic = json.loads(r.sent[-1])["topics"]["1"]
        assert topic["turns"] == [] and topic["notes"][2]["kind"] == "hypothesis"
        assert "未摘录语句" not in r.sent[-1]
        assert [p.text for p in inspect().discussion] == [
            "排查结算超时",
            "只看昨晚",
            "慢查询没有增加",
            "重试翻倍",
        ]
        repeated = send(
            r, grant, "再补充一次，重试翻倍", notes=(Edit(kind="fact", text="重试翻倍", replace=4),)
        )
        assert repeated.reason == Reason.UNCHANGED
        assert inspect().discussion[-1].source.event == corrected.event
        final = send(
            r, grant, "决定先查重试，索引先不动", notes=(Edit(kind="decision", text="先查重试"),)
        )
        assert final.session == first.session
        assert "重试翻倍" in r.sent[-1] and "可能是慢查询" not in r.sent[-1]
        page = inspect()
        assert page.discussion[-1].available and not page.discussion[0].available
        assert page.detail == initial.detail
        assert len(r.calls) == 1 and len(r.sent) == 6
        head = r.detail(current)
        saved = r.work.store.discussion(head)
        assert saved and saved.through.event == final.event
        assert all(
            t not in saved.model_dump_json()
            for t in (
                "未摘录语句",
                "前文尾巴",
                "可能是慢查询",
                "ou_me",
                "ou_alice",
                "oc_dm",
                "om_1",
            )
        )
    with TaskService(path) as reopened:
        assert reopened.work.store.discussion(head) == saved


def test_invalid_batch_never_partially_updates_and_cancel_erases_notes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=180000))
        grant = follow(r, preview=True)
        first = send(
            r,
            grant,
            "请排查结算超时，只查白天",
            kind="work",
            notes=(GOAL_EDIT, Edit(kind="constraint", text="只查白天")),
        )
        assert first.session
        head = r.detail(r.wait(GOAL, Phase.COMPLETED))
        saved = r.work.store.discussion(head)
        assert saved
        valid = Edit(kind="fact", text="已重试")
        for invalid in (
            Edit(kind="fact", text="并未提及"),
            Edit(kind="fact", text="已重试", source=1),
            Edit(kind="decision", text="换方案"),
            Edit(kind="withdrawn", text="换方案"),
            Edit(kind="constraint", text="换方案", replace=1),
            Edit(kind="constraint", text="换方案", replace=3),
            Edit(kind="conflict", text="换方案", replace=2),
        ):
            rejected = send(r, grant, "已重试，换方案？", notes=(valid, invalid))
            assert rejected.validation == ValidationIssue.NOTES
            assert r.work.store.discussion(head) == saved
        send(
            r,
            grant,
            "撤回白天的限制",
            notes=(Edit(kind="withdrawn", text="撤回白天的限制", replace=2),),
        )
        changed = r.work.store.discussion(head)
        assert changed and changed.points[1].kind == "withdrawn"
        assert send(r, grant, "取消评审", kind="cancel", parent="om_1").reason == Reason.CANCELLED
        assert r.work.store.db.execute("SELECT COUNT(*) FROM work_discussions").fetchone()[0] == 0


def test_unselected_background_cannot_supply_a_summary_source(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(r, preview=True)
        send(r, grant, "只看昨晚的记录", kind="notice")
        send(r, grant, "只看昨晚的趋势", kind="notice")
        invalid = send(
            r,
            grant,
            "请排查结算超时",
            kind="work",
            background=(1,),
            notes=(GOAL_EDIT, Edit(kind="constraint", text="只看昨晚", source=2)),
        )
        assert invalid.validation == ValidationIssue.NOTES
        assert not r.calls and not r.page().sessions


def test_group_keeps_conflicting_options_separate_and_ignores_unrelated_messages(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = GroupReplay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(r, preview=True, include_self=True, follow_thread=True)
        first = send(
            r, grant, "小林，请排查结算超时", chat="oc_team", kind="work", notes=(GOAL_EDIT,)
        )
        assert first.session
        current = r.wait(GOAL, Phase.COMPLETED)
        mine = send(
            r,
            grant,
            "建议先查索引",
            chat="oc_team",
            own=True,
            parent="om_1",
            notes=(Edit(kind="option", text="先查索引"),),
        )
        other = send(
            r,
            grant,
            "我反对，应该先查重试",
            chat="oc_team",
            sender="ou_bob",
            parent="om_2",
            notes=(Edit(kind="conflict", text="我反对，应该先查重试"),),
        )
        assert first.session == mine.session == other.session
        outside = send(
            r,
            grant,
            "大家同意先查索引",
            chat="oc_team",
            sender="ou_carol",
            notes=(Edit(kind="decision", text="大家同意先查索引"),),
        )
        assert outside.reason == Reason.LOCAL_FILTER
        page = r.work.handle(
            r.pool,
            Inspect(
                op="inspect", project=r.alt, work_session_id=first.session, run_id=current.run_id
            ),
        )
        assert [(p.kind, p.source.event, p.from_self) for p in page.discussion] == [
            ("goal", first.event, False),
            ("option", mine.event, True),
            ("conflict", other.event, False),
        ]
        assert len(r.sent) == 3 and len(r.calls) == 1


def test_empty_edits_advance_progress_without_renewing_the_workflow(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch, budget=Budget(tokens=150000))
        grant = follow(r, preview=True, windows=Windows(follow_minutes=5))
        first = send(r, grant, "请排查结算超时", kind="work", notes=(GOAL_EDIT,))
        assert first.session
        head = r.detail(r.wait(GOAL, Phase.COMPLETED))
        r.link.now += 270
        row = send(r, grant, "又确认了一遍", notes=())
        assert row.reason == Reason.UNCHANGED
        saved = r.work.store.discussion(head)
        assert saved and saved.through.event == row.event and len(saved.points) == 1
        r.link.now += 35
        late = send(r, grant, "最终重试翻倍", notes=(Edit(kind="fact", text="重试翻倍"),))
        assert not late.session and "topics" not in json.loads(r.sent[-1])
        assert r.work.store.discussion(head) == saved


def test_stored_discussion_requires_one_goal_and_one_chat() -> None:
    locator = SourceLocator(chat="a" * 32, event="b" * 32, created=123)
    goal = DiscussionPoint(kind="goal", text="核实", source=locator, from_self=False)
    fact = DiscussionPoint(kind="fact", text="已经重试", source=locator, from_self=True)
    wrong_chat = fact.model_copy(update={"source": locator.model_copy(update={"chat": "c" * 32})})
    for points in ((), (fact,), (goal, goal), (goal, wrong_chat), (goal,) + (fact,) * 16):
        with pytest.raises(ValidationError):
            Discussion(through=locator, points=points)
    for events in ((), (locator.event, locator.event), ("c" * 32,)):
        with pytest.raises(ValidationError):
            Discussion(
                through=locator, points=(goal, fact), draft_pending=True, changed_events=events
            )
    for invalid in ("", "越" * 73, "两行\n文字"):
        with pytest.raises(ValidationError):
            Edit(kind="fact", text=invalid)
    with pytest.raises(ValidationError):
        Edit.model_validate({"kind": "fact", "text": "已经重试", "replace": True})
