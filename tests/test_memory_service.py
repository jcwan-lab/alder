"""Synthetic live turns. No model credentials, external connections or user files."""

import json
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal
from uuid import uuid4

import pytest
from langchain_core.messages import BaseMessage
from pydantic import ValidationError

from alder.contracts.memory import Extraction, MemoryBinding, MemoryQuery
from alder.contracts.preferences import MemorySettings
from alder.contracts.projects import ProjectProfile, ProjectRecord, ProjectSave
from alder.contracts.settings import LocalModel
from alder.contracts.workspaces import WorkspaceProfile, WorkspaceQuery, WorkspaceSave
from alder.memory.extractor import verified
from alder.memory.policy import rules
from alder.memory.resolver import resolve
from alder.models.local_chat import LocalChat, ModelUnavailable
from alder.storage.history import PlanConflict
from apps.sidecar.schemas.conversations import SendMessage
from apps.sidecar.services.conversations import Conversations, SessionExpired
from apps.sidecar.services.tasks import TaskService


def test_shared_rules() -> None:
    cases = json.loads((Path(__file__).parent / "fixtures/memory_rules.json").read_text())
    for text, expected in cases:
        assert [{"field": x.field, "value": x.value} for x in resolve(rules(text), {})] == expected
    assert not resolve(rules("我的目标是每周两篇。我的目标是每周四篇。"), {})
    assert not resolve(rules("我的目标是每周三篇。"), {"objective": "每周三篇"})


def annotation(
    quote: str, relation: str = "new", ref: str | None = None, topic: str = "objective"
) -> dict[str, str | None]:
    return {
        "field": topic,
        "quote": quote,
        "intent": "lasting",
        "relation": relation,
        "prior_ref": ref,
    }


@pytest.mark.parametrize(
    "bad",
    [
        {},
        {"items": None},
        {"items": [{}]},
        {"items": [annotation("a")] * 4},
        {"items": [dict(annotation("a"), confirm=True)]},
        {"items": [annotation("a", topic="station_guide")]},
        {"items": [annotation("a", ref="p4")]},
        {"items": [annotation("")]},
        {"items": [annotation("a\nb")]},
        {"items": [annotation("a", relation="write")]},
    ],
)
def test_model_schema(bad: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        Extraction.model_validate_json(json.dumps(bad), strict=True)


@pytest.mark.parametrize(
    "text,quote",
    [
        ("我不要每周更新", "每周更新"),
        ("本周只发一篇", "本周只发一篇"),
        ("My goal is monthly?", "My goal is monthly"),
        ("我在做音乐", "我是老师"),
        ("今天开始，目标是两期", "目标是两期"),
        ("我想出版", "我想出版 "),
    ],
)
def test_unsupported_or_temporary_quotes(text: str, quote: str) -> None:
    assert not verified(json.dumps({"items": [annotation(quote)]}), text, {})


@dataclass
class Desk:
    tasks: TaskService
    project: ProjectRecord
    chats: Conversations
    session: str
    conversation_id: str = field(default_factory=lambda: uuid4().hex)
    turn: int = 0
    calls: list[list[BaseMessage]] = field(default_factory=list)
    reply: str | None = '{"items":[]}'

    def send(self, text: str, mode: Literal["rules", "model", "compare"] = "model") -> MemoryQuery:
        self.turn += 1
        binding = MemoryBinding(
            station_id=self.project.station_id,
            project_id=self.project.project_id,
            revision=self.project.revision,
            mode=mode,
        )
        self.chats.send(
            SendMessage(
                text=text,
                session=self.session,
                conversation_id=self.conversation_id,
                turn=self.turn,
                memory=binding,
            ),
            self.tasks,
        )
        return MemoryQuery(
            station_id=binding.station_id,
            project_id=binding.project_id,
            revision=binding.revision,
            request_id=uuid4().hex,
            conversation_id=self.conversation_id,
            session=self.session,
            turn=self.turn,
        )


@pytest.fixture
def desk(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Desk]:
    with TaskService(tmp_path / "db") as tasks:
        root = tmp_path / "station"
        root.mkdir()
        station = tasks.save_workspace(
            WorkspaceSave(
                workspace_id=tasks.inspect_workspace(root).workspace_id,
                editing=False,
                profile=WorkspaceProfile(name="Station", template="creator"),
            )
        )
        project = tasks.save_project(
            ProjectSave(
                request_id=uuid4().hex,
                station_id=station.workspace_id,
                profile=ProjectProfile(
                    name="Project",
                    template="creator",
                    objective="每周三篇",
                    background="目标受众是上班族",
                    guide="不公开 · token: example",
                ),
            )
        )
        chats = Conversations()

        def answer(model: LocalChat, messages: list[BaseMessage]) -> str:
            if model.timeout_seconds == 40:
                return "assistant output"
            desk.calls.append(messages)
            if desk.reply is None:
                raise ModelUnavailable
            return desk.reply

        monkeypatch.setattr(LocalChat, "answer", answer)
        session = chats.connect(LocalModel(model="test", endpoint="http://localhost:8765")).session
        desk = Desk(tasks, project, chats, session)
        yield desk
        chats.disconnect()


def test_no_history_no_implicit_consent_no_replay(desk: Desk) -> None:
    q = desk.send("我的目标是每周更新一次。", "rules")
    assert desk.chats.suggest(q, desk.tasks).engine == "rules"
    assert not desk.calls
    text = "读者基本都是新手"
    desk.reply = json.dumps({"items": [annotation(text, topic="background")]})
    query = desk.send(text)
    result = desk.chats.suggest(query, desk.tasks)
    assert result.engine == "model" and result.items[0].relation == "unknown"
    assert len(desk.calls) == 1
    assert [m.type for m in desk.calls[0]] == ["system", "human"]
    assert json.loads(str(desk.calls[0][-1].content)) == {"text": text, "priors": []}
    with pytest.raises(PlanConflict):
        desk.chats.suggest(query.model_copy(update={"request_id": uuid4().hex}), desk.tasks)
    assert len(desk.calls) == 1


@pytest.mark.parametrize(
    "text,relation,expected",
    [
        ("每星期发布三篇", "duplicate", None),
        ("每周两篇", "duplicate", "unknown"),
        ("每月三篇", "duplicate", "unknown"),
        ("每周三期", "duplicate", "unknown"),
        ("不再每周三篇", "duplicate", "unknown"),
        ("每周三篇论文", "duplicate", "unknown"),
        ("以后每周两篇", "conflict", "conflict"),
    ],
)
def test_comparison(desk: Desk, text: str, relation: str, expected: str | None) -> None:
    desk.reply = json.dumps({"items": [annotation(text, relation, "p1")]})
    result = desk.chats.suggest(desk.send(text, "compare"), desk.tasks)
    assert (result.items[0].relation if result.items else None) == expected
    assert json.loads(str(desk.calls[0][-1].content))["priors"] == [
        {"id": "p1", "field": "objective", "value": "每周三篇"},
        {"id": "p2", "field": "background", "value": "目标受众是上班族"},
    ]
    assert desk.tasks.list_projects(WorkspaceQuery(after=0)).projects == (desk.project,)


def test_supplement_and_wrong_prior(desk: Desk) -> None:
    text = "回访发现读者大多是大学生"
    for ref in ("p1", "p3", "p2"):
        desk.reply = json.dumps({"items": [annotation(text, "supplement", ref, "background")]})
        result = desk.chats.suggest(desk.send(text, "compare"), desk.tasks)
        if ref != "p2":
            assert not result.items
        else:
            assert result.items[0].value == "目标受众是上班族；" + text


@pytest.mark.parametrize(
    "text",
    [
        "我想每周学习，不要记住",
        "My goal is to grow. password: example",
        "项目背景 · 我在创业",
        "引文：我是老师",
        "我是老师\n我是学生",
        "我是老师 me@example.org",
        "我是老师 /home/demo",
    ],
)
def test_denial_precedes_network(desk: Desk, text: str) -> None:
    assert not desk.chats.suggest(desk.send(text, "compare"), desk.tasks).items
    assert not desk.calls


@pytest.mark.parametrize(
    "reply", ["invalid", None, '{"items":[]}', json.dumps({"items": [annotation("invented")]})]
)
def test_only_transport_or_format_failure_falls_back(desk: Desk, reply: str | None) -> None:
    desk.reply = reply
    result = desk.chats.suggest(desk.send("我的目标是每周更新"), desk.tasks)
    assert len(desk.calls) == 1
    assert bool(result.items) == (reply in (None, "invalid"))
    assert result.engine == ("fallback" if result.items else "model")


def test_isolation_and_revocation(desk: Desk) -> None:
    query = desk.send("我是老师")
    for patch in (
        {"station_id": uuid4().hex},
        {"turn": 2},
        {"session": uuid4().hex},
        {"project_id": uuid4().hex},
        {"revision": 2},
    ):
        with pytest.raises(PlanConflict):
            desk.chats.suggest(query.model_copy(update=patch), desk.tasks)
    with pytest.raises(ValidationError):
        MemoryQuery.model_validate({**query.model_dump(), "demo_text": "我是老师"})
    with pytest.raises(SessionExpired):
        desk.chats.send(
            SendMessage(
                session=desk.session,
                conversation_id=desk.conversation_id,
                turn=2,
                text="new",
                memory=MemoryBinding(
                    project_id=uuid4().hex,
                    revision=1,
                    mode="model",
                    station_id=desk.project.station_id,
                ),
            ),
            desk.tasks,
        )
    newer = desk.send("我喜欢先看结论")
    with pytest.raises(PlanConflict):
        desk.chats.suggest(query, desk.tasks)
    desk.tasks.set_memory_enabled(MemorySettings(enabled=False))
    desk.tasks.set_memory_enabled(MemorySettings(enabled=True))
    with pytest.raises(PlanConflict):
        desk.chats.suggest(newer, desk.tasks)
    assert not desk.calls


def test_disconnect_during_call(desk: Desk, monkeypatch: pytest.MonkeyPatch) -> None:
    q = desk.send("我的目标是每周更新")

    def stop(model: LocalChat, messages: list[BaseMessage]) -> str:
        desk.chats.disconnect()
        raise ModelUnavailable

    monkeypatch.setattr(LocalChat, "answer", stop)
    with pytest.raises(PlanConflict):
        desk.chats.suggest(q, desk.tasks)


def test_expired_source_and_revised_profile(desk: Desk, monkeypatch: pytest.MonkeyPatch) -> None:
    q = desk.send("我的目标是每周两篇")
    with monkeypatch.context() as clock:
        clock.setattr("apps.sidecar.services.conversations.monotonic", lambda: float("inf"))
        with pytest.raises(PlanConflict):
            desk.chats.suggest(q, desk.tasks)
    q = desk.send("我喜欢简洁的回答")
    desk.tasks.save_project(
        ProjectSave(
            project_id=desk.project.project_id,
            station_id=desk.project.station_id,
            request_id=uuid4().hex,
            revision=1,
            profile=desk.project.profile.model_copy(update={"guide": "短句"}),
        )
    )
    with pytest.raises(PlanConflict):
        desk.chats.suggest(q, desk.tasks)
    assert not desk.calls


def test_rules_demo_and_untrusted_scope(desk: Desk) -> None:
    q = desk.send("我正在做研究")
    demo = MemoryQuery.model_validate(
        {**q.model_dump(), "turn": None, "session": None, "demo_text": "我是老师"}
    )
    result = desk.chats.suggest(demo, desk.tasks)
    assert result.engine == "rules" and result.items[0].field == "background"
    assert not desk.calls
    for patch in (
        {"session": q.session},
        {"turn": 1},
        {"mode": "compare"},
        {"demo_text": "a" * 501},
    ):
        with pytest.raises(ValidationError):
            MemoryQuery.model_validate({**demo.model_dump(), **patch})


def test_long_supplements_are_not_truncated_or_reoffered() -> None:
    quote = "乙" * 140
    old = "甲" * 460
    result = verified(
        json.dumps({"items": [annotation(quote, "supplement", "p2", "background")]}),
        quote,
        {"p2": ("background", old)},
    )
    suggestion = resolve(result, {"background": old})[0]
    assert suggestion.value == old + "；" + quote
    assert not resolve(result, {"background": "原有目标；" + quote})


def test_no_silent_merge_or_promotion_of_uncertain_content(desk: Desk) -> None:
    text = "以后每周发三篇。以后每周发四篇"
    desk.reply = json.dumps({"items": [annotation(s) for s in text.split("。")]})
    assert not desk.chats.suggest(desk.send(text), desk.tasks).items
    for intent in ("once", "unsure"):
        desk.reply = json.dumps({"items": [dict(annotation(text), intent=intent)]})
        assert not desk.chats.suggest(desk.send(text), desk.tasks).items


def test_new_chat_turn_can_finish_while_memory_model_is_blocked(
    desk: Desk, monkeypatch: pytest.MonkeyPatch
) -> None:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    started = Event()
    release = Event()
    first = desk.send("我的目标是每周更新")

    def block(model: LocalChat, messages: list[BaseMessage]) -> str:
        if model.timeout_seconds == 40:
            return "new answer"
        started.set()
        assert release.wait(4)
        return json.dumps({"items": [annotation("我的目标是每周更新")]})

    monkeypatch.setattr(LocalChat, "answer", block)
    with ThreadPoolExecutor(max_workers=1) as executor:
        result = executor.submit(desk.chats.suggest, first, desk.tasks)
        try:
            assert started.wait(2)
            second = desk.send("我是老师", "rules")
            assert desk.chats.suggest(second, desk.tasks).items[0].quote == "我是老师"
        finally:
            release.set()
        with pytest.raises(PlanConflict):
            result.result(timeout=2)
