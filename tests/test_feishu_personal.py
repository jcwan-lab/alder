"""Personal chat selection and authoritative project routing. No Feishu or model traffic."""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError
from test_coordinator import key
from test_feishu import READ
from test_feishu_routing import GOAL, Replay
from test_work_context import copy_request

from alder.contracts.coordinator import Inspect
from alder.contracts.feishu import (
    Analyze,
    Assign,
    Deliver,
    Follow,
    GroupTrigger,
    Incoming,
    PersonalRoute,
    PersonalScope,
    Stop,
    TaskKind,
    Windows,
)
from alder.contracts.projects import ProjectProfile, ProjectRef, ProjectSave
from alder.contracts.work import Phase
from alder.storage.history import PlanConflict
from apps.sidecar.services.tasks import TaskService


def follow(
    replay: Replay,
    *,
    preview: bool = False,
    include_self: bool = False,
    follow_thread: bool = False,
    windows: Windows | None = None,
) -> Analyze:
    replay.control(Stop(op="disconnect", connection=replay.allow.connection))
    scope = PersonalScope(
        owner="ou_me",
        windows=windows or Windows(),
        include_self=include_self,
        projects=(replay.ref, replay.alt),
        routes=(
            PersonalRoute(chat_id="oc_dm", peer="ou_alice", project_ids=(replay.ref.project_id,)),
            PersonalRoute(
                chat_id="oc_team",
                peer=None,
                project_ids=(replay.alt.project_id,),
                follow_thread=follow_thread,
            ),
            PersonalRoute(chat_id="oc_auto", peer=None, project_ids=()),
            PersonalRoute(
                chat_id="oc_strict", peer=None, project_ids=(), trigger=GroupTrigger.MENTION
            ),
            PersonalRoute(
                chat_id="oc_smart", peer=None, project_ids=(), trigger=GroupTrigger.SMART
            ),
        ),
    )
    connection = replay.control(Follow(op="follow", scope=scope)).connection
    assert connection
    query = Analyze.model_validate(
        replay.allow.model_dump()
        | {
            "scope": scope,
            "connection": connection,
            "driven": tuple(route.chat_id for route in scope.routes) if preview else (),
            "aliases": ("ASR", "TTS"),
        }
    )
    replay.control(query)
    return query


def message(replay: Replay, chat: str, text: str, sender: str = "ou_alice") -> Incoming:
    replay.link.now += 1
    replay.number += 1
    return Incoming(
        chat_id=chat,
        message_id=f"om_{replay.number}",
        created=replay.link.now * 1000,
        sender=sender,
        text=text,
    )


def test_group_policy_is_checked_before_reserving_budget(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, preview=True)
        before = tasks.coordinator.handle(r.pool, Inspect(op="read"))
        for count, (chat, text, tag) in enumerate(
            [
                ("oc_strict", "小林，排查 ASR 延迟", None),
                ("oc_strict", "@小林 请排查 ASR 延迟", None),
                ("oc_strict", "@_user_10 请排查 ASR 延迟", "@_user_1"),
                ("oc_auto", "@_user_1 请排查 ASR 延迟", None),
                ("oc_auto", "请大家排查 ASR 延迟", None),
            ],
            1,
        ):
            msg = message(r, chat, text).model_copy(update={"mention": tag})
            r.control(Deliver(op="deliver", connection=grant.connection, messages=(msg,)))
            assert r.read(count).quiet == count
        after = tasks.coordinator.handle(r.pool, Inspect(op="read"))
        assert before.used_calls == after.used_calls and before.used_tokens == after.used_tokens
        assert not r.sent and not r.calls
        for count, (chat, text, tag, owner) in enumerate(
            [
                ("oc_smart", "请大家排查 ASR 延迟", None, "unknown"),
                ("oc_auto", "小林，请小王排查 ASR 延迟", None, "other"),
                ("oc_strict", "@_user_1 请排查 ASR 延迟", "@_user_1", "me"),
            ],
            6,
        ):
            r.output = json.dumps(
                {
                    "kind": "work",
                    "owner": owner,
                    "task": "investigation",
                    "project": 1,
                    "evidence": text,
                }
            )
            msg = message(r, chat, text).model_copy(update={"mention": tag})
            r.control(Deliver(op="deliver", connection=grant.connection, messages=(msg,)))
            view = r.read(count)
            assert len(r.sent) == count - 5
            assert json.loads(r.sent[-1])["smart_group"] == (chat == "oc_smart")
            assert bool(view.findings[0].session) == (count == 8)


def test_group_trigger_schema_is_closed() -> None:
    route = {"chat_id": "oc_group", "peer": None, "project_ids": []}
    assert PersonalRoute.model_validate(route).trigger == GroupTrigger.MENTION_OR_NAME
    for invalid in (None, False, [], "all", "SMART"):
        with pytest.raises(ValidationError):
            PersonalRoute.model_validate({**route, "trigger": invalid})
    with pytest.raises(ValidationError):
        PersonalRoute.model_validate({**route, "peer": "ou_peer", "trigger": "smart"})


def test_bound_chat_overrides_inference_and_auto_requires_evidence(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        query = follow(r)
        for i, (chat, text, prediction, expected) in enumerate(
            [
                ("oc_dm", "小林准备 TTS 的评审", 2, r.ref.project_id),
                ("oc_team", "小林准备 ASR 的评审", 1, r.alt.project_id),
                ("oc_auto", "小林准备 TTS 的评审", 2, r.alt.project_id),
                ("oc_auto", "小林准备评审", 1, None),
            ],
            1,
        ):
            r.output = json.dumps(
                {
                    "kind": "work",
                    "owner": "me",
                    "evidence": text,
                    "task": "review",
                    "project": prediction,
                }
            )
            entry = message(r, chat, text)
            delivery = Deliver(op="deliver", connection=query.connection, messages=(entry, entry))
            r.control(delivery)
            row = r.read(i).findings[0]
            assert row.project == expected
            assert ("projects" in json.loads(r.sent[-1])) == (chat == "oc_auto")
            assert not row.assignable
        assert len(r.sent) == 4
        assert r.control(READ).duplicates == 4


def test_personal_filter_and_stop(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r)
        batch = Deliver(
            op="deliver",
            connection=grant.connection,
            messages=(
                message(r, "oc_unknown", "not selected"),
                message(r, "oc_dm", "wrong person", "ou_wrong"),
                message(r, "oc_team", "self", "ou_me"),
                message(r, "oc_dm", "self", "ou_me"),
                message(r, "oc_team", "old").model_copy(update={"created": 1}),
            ),
        )
        state = r.control(batch)
        assert state.accepted == 0 and state.ignored == 5 and not r.sent
        r.control(Stop(op="disconnect", connection=grant.connection))
        with pytest.raises(PlanConflict):
            r.control(batch)
        assert tasks.feishu.inbox()[2] == ()


@pytest.mark.parametrize(
    ("chat", "text"),
    [("oc_dm", "帮我分析一下接口超时问题"), ("oc_auto", "我来排查 ASR 接口超时的原因")],
)
def test_own_messages_use_normal_routing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, chat: str, text: str
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, preview=True, include_self=True)
        r.output = json.dumps(
            {"kind": "work", "owner": "me", "task": "investigation", "project": 1, "evidence": text}
        )
        own = message(r, chat, text, "ou_me")
        state = r.control(
            Deliver(
                op="deliver",
                connection=grant.connection,
                messages=(
                    own,
                    own,
                    message(r, "oc_dm", text, "ou_wrong"),
                    message(r, "oc_unknown", text, "ou_me"),
                    own.model_copy(update={"created": 1}),
                ),
            )
        )
        assert (state.accepted, state.duplicates, state.ignored) == (1, 1, 3)
        row = r.read(1).findings[0]
        assert row.result == "preview" and row.project == r.ref.project_id
        assert (
            r.wait("飞书 · 问题排查 / Feishu investigation", Phase.COMPLETED).work_session_id
            == row.session
        )
        assert len(r.sent) == len(r.calls) == 1
        prompt = json.loads(r.sent[0])
        assert prompt["from_self"] is True and prompt["direct"] == (chat == "oc_dm")
        assert ("projects" in prompt) == (chat == "oc_auto")
        assert "ou_me" not in r.sent[0] and "oc_" not in r.sent[0]
        assert text not in row.model_dump_json()


def test_self_chat_requires_consent_and_only_accepts_its_owner(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "self-chat.db") as tasks:
        r = Replay(tasks, monkeypatch)
        r.control(Stop(op="disconnect", connection=r.allow.connection))
        route = PersonalRoute(chat_id="oc_self", peer="ou_me", project_ids=())
        projects = (r.ref, r.alt)
        with pytest.raises(ValidationError):
            PersonalScope(owner="ou_me", projects=projects, routes=(route,))
        with pytest.raises(ValidationError):
            PersonalScope(
                owner="ou_me",
                projects=projects,
                include_self=True,
                routes=(route, route.model_copy(update={"chat_id": "oc_other"})),
            )
        scope = PersonalScope(owner="ou_me", projects=projects, include_self=True, routes=(route,))
        connection = r.control(Follow(op="follow", scope=scope)).connection
        assert connection
        query = Analyze.model_validate(
            r.allow.model_dump()
            | {
                "connection": connection,
                "scope": scope,
                "aliases": ("ASR", "TTS"),
                "driven": ("oc_self",),
            }
        )
        r.control(query)
        text = "帮我排查 ASR 接口超时的原因"
        r.output = json.dumps(
            {"kind": "work", "owner": "me", "task": "investigation", "project": 1, "evidence": text}
        )
        own = message(r, "oc_self", text, "ou_me")
        state = r.control(
            Deliver(
                op="deliver",
                connection=connection,
                messages=(
                    message(r, "oc_self", text, "ou_other"),
                    message(r, "oc_other", text, "ou_me"),
                    own,
                    own,
                ),
            )
        )
        assert (state.accepted, state.ignored, state.duplicates) == (1, 2, 1)
        row = r.read(1).findings[0]
        assert row.result == "preview" and row.project == r.ref.project_id
        assert (
            r.wait("飞书 · 问题排查 / Feishu investigation", Phase.COMPLETED).work_session_id
            == row.session
        )
        prompt = json.loads(r.sent[0])
        assert prompt["self_chat"] and prompt["from_self"] and prompt["direct"]
        assert len(r.sent) == len(r.calls) == 1
        assert "oc_self" not in r.sent[0] and "ou_me" not in r.sent[0]


def test_self_opt_in_does_not_assign_unrelated_messages(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, preview=True, include_self=True)
        for count, (text, kind, owner) in enumerate(
            [
                ("今天吃什么？", "chatter", "unknown"),
                ("小张，帮我排查 ASR 接口超时", "work", "other"),
                ("@_user_1 帮我排查 ASR 接口超时", "work", "me"),
                ("我来排查接口超时", "work", "me"),
                ("我来排查 ASR 和 TTS 接口", "work", "me"),
                ("ASR 今天有更新", "notice", "me"),
            ],
            1,
        ):
            r.output = json.dumps({"kind": kind, "owner": owner, "evidence": text, "project": 1})
            entry = message(r, "oc_auto", text, "ou_me")
            r.control(Deliver(op="deliver", connection=grant.connection, messages=(entry,)))
            assert all(not finding.session for finding in r.read(count).findings)
        assert len(r.sent) == 6 and not r.calls
        assert r.read(6).quiet == 3


def test_self_scope_is_strict_and_requires_new_consent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, include_self=True)
        for invalid in (None, "true", 1):
            with pytest.raises(ValidationError):
                PersonalScope.model_validate({**grant.scope.model_dump(), "include_self": invalid})
        text = "帮我排查接口超时"
        r.output = json.dumps({"kind": "work", "owner": "me", "evidence": text})
        entry = message(r, "oc_dm", text, "ou_me")
        r.control(Deliver(op="deliver", connection=grant.connection, messages=(entry,)))
        assert r.read(1).findings[0].result == "noted" and not r.calls
        r.control(Stop(op="disconnect", connection=grant.connection))
        standard = PersonalScope.model_validate(grant.scope.model_dump(exclude={"include_self"}))
        assert not standard.include_self
        connection = r.control(Follow(op="follow", scope=standard)).connection
        assert connection
        with pytest.raises(PlanConflict):
            r.control(grant.model_copy(update={"connection": connection}))
        state = r.control(
            Deliver(
                op="deliver", connection=connection, messages=(message(r, "oc_dm", text, "ou_me"),)
            )
        )
        assert state.ignored == 1 and state.accepted == 0


def test_personal_bound_review_and_schema(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, preview=True)
        assert isinstance(grant.scope, PersonalScope)
        routes = grant.scope.routes
        for invalid in [
            (),
            (routes[0], routes[0]),
            (routes[0].model_copy(update={"project_ids": (r.ref.project_id, "0" * 32)}),),
        ]:
            with pytest.raises(ValidationError):
                PersonalScope(owner="ou_me", routes=invalid, projects=grant.scope.projects)
        text = "小林，请准备评审材料"
        r.output = json.dumps({"kind": "work", "owner": "me", "task": "review", "evidence": text})
        r.control(
            Deliver(
                op="deliver", connection=grant.connection, messages=(message(r, "oc_dm", text),)
            )
        )
        row = r.read(1).findings[0]
        assert row.project == r.ref.project_id and row.session and not row.assignable
        assert r.wait(GOAL, Phase.COMPLETED).work_session_id == row.session


@pytest.mark.parametrize(
    ("task", "text", "title"),
    [
        ("investigation", "帮我看看昨天 ASR 识别率下降的原因", "问题排查"),
        ("research", "麻烦比较两套解码方案", "调研分析"),
        ("planning", "请拟一份迁移计划", "方案规划"),
        ("writing", "Could you draft release notes?", "内容起草"),
        ("review", "请准备技术评审", "评审准备"),
        ("general", "帮忙核对版本差异", "工作任务"),
    ],
)
def test_direct_work_and_handoff(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, task: TaskKind, text: str, title: str
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, preview=True)
        r.output = json.dumps({"kind": "work", "owner": "me", "task": task, "evidence": text})
        entry = message(r, "oc_dm", text)
        r.control(Deliver(op="deliver", connection=grant.connection, messages=(entry, entry)))
        row = r.read(1).findings[0]
        assert row.result == "preview" and row.session and row.project == r.ref.project_id
        assert "task" not in row.model_dump() and text not in row.model_dump_json()
        assert json.loads(r.sent[0])["direct"] and len(r.sent) == 1
        goal = f"飞书 · {title} / Feishu " + ("task" if task == "general" else task)
        result = r.wait(goal, Phase.COMPLETED)
        assert result.work_session_id == row.session and len(r.prompts) == 1
        request = json.loads(r.prompts[0])
        assert request["instruction"] == text and "No execution" in request["acceptance"]
        assert r.detail(result).instruction is None
        brief = r.work.handle(r.pool, copy_request(r, result)).handoff
        assert brief and title in brief.text and "oc_dm" not in brief.text
        if task != "review":
            assert "评审" not in brief.text and "review checklist" not in r.prompts[0]


def test_assignment_requires_evidence_and_group_addressee(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        r = Replay(tasks, monkeypatch)
        grant = follow(r, preview=True)
        for i, (chat, text, owner, task, mention) in enumerate(
            [
                ("oc_dm", "昨天识别率下降", "unknown", "investigation", None),
                ("oc_dm", "帮我看一下", "unknown", "general", None),
                ("oc_dm", "请排查原因", "me", "execute", None),
                ("oc_auto", "请排查 ASR 延迟", "me", "investigation", None),
                ("oc_auto", "@_user_1 请排查 ASR 延迟", "me", "investigation", None),
                ("oc_auto", "@_user_10 请排查 ASR 延迟", "me", "investigation", "@_user_1"),
                ("oc_auto", "@_user_1 请排查 ASR 延迟", "me", "investigation", "@_user_1"),
            ],
            1,
        ):
            r.output = json.dumps(
                {"kind": "work", "owner": owner, "task": task, "project": 1, "evidence": text}
            )
            entry = message(r, chat, text).model_copy(update={"mention": mention})
            r.control(Deliver(op="deliver", connection=grant.connection, messages=(entry,)))
            view = r.read(i)
            if 4 <= i <= 6:
                assert view.quiet == i - 3 and len(r.sent) == 3 and not r.calls
                continue
            row = view.findings[0]
            if i == 3:
                assert row.result == "invalid"
            if i < 7:
                assert not row.session and not r.calls
        assert row.session and row.project == r.ref.project_id
        assert (
            r.wait("飞书 · 问题排查 / Feishu investigation", Phase.COMPLETED).work_session_id
            == row.session
        )
        assert len(r.calls) == 1


def test_candidate_list_is_explicit_unique_and_bounded() -> None:
    base = {"chat_id": "oc_team", "peer": None}
    for invalid in (None, ["a" * 32] * 2, "a" * 32, ["bad"], [f"{n:032x}" for n in range(13)]):
        with pytest.raises(ValidationError):
            PersonalRoute.model_validate({**base, "project_ids": invalid})
    with pytest.raises(ValidationError):
        PersonalRoute.model_validate(base)


def test_per_chat_candidate_indices_and_reply_scope(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    with TaskService(tmp_path / "test.db") as tasks:
        extra = tasks.save_project(
            ProjectSave(request_id=key(), profile=ProjectProfile(name="Private"))
        )
        third = ProjectRef(
            station_id=extra.station_id, project_id=extra.project_id, revision=extra.revision
        )
        r = Replay(tasks, monkeypatch, extra=(third,))
        r.control(Stop(op="disconnect", connection=r.allow.connection))
        scope = PersonalScope(
            owner="ou_me",
            projects=(r.ref, r.alt, third),
            routes=(
                PersonalRoute(
                    chat_id="oc_dm",
                    peer="ou_alice",
                    project_ids=(r.alt.project_id, r.ref.project_id),
                ),
                PersonalRoute(
                    chat_id="oc_group", peer=None, project_ids=(r.ref.project_id, third.project_id)
                ),
            ),
        )
        connection = r.control(Follow(op="follow", scope=scope)).connection
        assert connection
        grant = Analyze.model_validate(
            {
                **r.allow.model_dump(),
                "scope": scope,
                "connection": connection,
                "driven": ("oc_dm", "oc_group"),
                "aliases": ("ASR", "TTS", "NLP"),
            }
        )
        r.control(grant)
        for n, (chat, text, answer, expected) in enumerate(
            [
                ("oc_dm", "请准备 ASR 评审", 2, r.ref.project_id),
                ("oc_group", "小林，准备 NLP 评审", 2, third.project_id),
                ("oc_dm", "请准备 TTS 评审", 3, None),
                ("oc_dm", "请准备 ASR 评审", 1, None),
                ("oc_group", "小林，请准备 TTS 评审", 1, None),
                ("oc_group", "小林，请准备 ASR 和 NLP 评审", 1, None),
                ("oc_dm", "请准备评审", None, None),
            ],
            1,
        ):
            r.output = json.dumps(
                {
                    "kind": "work",
                    "task": "review",
                    "owner": "me",
                    "evidence": text,
                    "project": answer,
                }
            )
            entry = message(r, chat, text)
            r.control(Deliver(op="deliver", connection=connection, messages=(entry,)))
            analysis = r.read(n)
            row = analysis.findings[0]
            assert row.project == expected and bool(row.session) == bool(expected)
            candidates = json.loads(r.sent[-1])["projects"]
            assert candidates == (
                {"1": "TTS", "2": "ASR"} if chat == "oc_dm" else {"1": "ASR", "2": "NLP"}
            )
            if n == 1:
                old = r.wait(GOAL, Phase.COMPLETED)
                with pytest.raises(PlanConflict):
                    r.control(
                        Assign(
                            op="assign",
                            connection=connection,
                            policy=analysis.policy,
                            event=row.event,
                            project=third,
                        )
                    )
                assert r.detail(old).delivery
        with pytest.raises(PlanConflict):
            r.control(
                Assign(
                    op="assign",
                    connection=connection,
                    policy=analysis.policy,
                    event=row.event,
                    project=third,
                )
            )
        for n, (idx, text) in enumerate(
            [(1, "取消 ASR 评审"), (None, "取消 NLP 评审"), (2, "取消 ASR 评审")], 8
        ):
            r.output = json.dumps(
                {"kind": "cancel", "owner": "me", "evidence": text, "project": idx}
            )
            reply = message(r, "oc_dm", text).model_copy(update={"parent": "om_1"})
            r.control(Deliver(op="deliver", connection=connection, messages=(reply,)))
            result = r.read(n).findings[0]
            assert result.result == ("cancelled" if idx == 2 else "review")
        assert len(r.calls) == 2
