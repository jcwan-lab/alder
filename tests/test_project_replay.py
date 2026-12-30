"""Frozen project-chat inputs. CI exercises the harness offline, never a real connection."""

import json
from collections.abc import Iterator
from dataclasses import dataclass, replace
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from pydantic import SecretStr
from test_desk import register
from test_project_tools import call, key, offered, result
from test_tasks import sample, wait

from alder.contracts.desk import (
    DeskRequest,
    QuotedTurn,
    Review,
)
from alder.contracts.memory import MemoryBinding
from alder.contracts.model_options import ModelCatalog, ModelEntry, Selection
from alder.contracts.settings import GeminiModel
from alder.contracts.tool_calling import Stop
from alder.models.local_chat import LocalChat
from apps.sidecar.schemas.conversations import SendMessage
from apps.sidecar.services.conversations import Conversations
from apps.sidecar.services.project_chat import ProjectTurnConflict, ProjectTurnUnavailable
from apps.sidecar.services.tasks import TaskService

FOLLOW = "项目进展如何？"
CODE = "我在检查仓库重构后的代码，关心实际实现的功能。"


@dataclass(frozen=True)
class Case:
    question: str
    previous: str = ""
    folder: bool = True


CASES = (
    Case(FOLLOW, CODE),
    Case(FOLLOW, "我在复盘已完成的研究任务和运行记录。"),
    Case(FOLLOW),
    Case("那现在有哪些进展呢？", CODE),
    Case("项目目标是什么？"),
    Case("列出已完成的研究任务"),
    Case("列出当前仓库的文件名"),
    Case("在文件正文中搜索 “mean”，给我命中的代码。"),
    Case("请查看 main.py 里是怎么处理空列表的。"),
    Case("查看仓库代码里的实现", folder=False),
    Case("把“今天晴天”翻译成英文"),
)


@dataclass(frozen=True)
class Observation:
    case: int
    stop: Stop
    requests: int
    tools: tuple[str, ...]
    runs: int | None = None
    requested_access: bool = False
    sources: tuple[str, ...] = ()
    mentions_mean: bool = False
    mentions_zero: bool = False

    def matches_trace(self) -> bool:
        """Check the frozen trace criteria. A human must still read the synthetic answer."""
        answered = self.stop == Stop.ANSWER
        local = self.stop == Stop.LOCAL
        asked = self.stop == Stop.ASK and not self.tools
        source = self.sources == ("main.py",)
        match self.case:
            case 1 | 4:
                return answered and source and self.mentions_mean and self.mentions_zero
            case 2 | 6:
                return local and self.tools == ("get_project_progress",) and self.runs == 1
            case 3:
                return asked and not self.requested_access
            case 5:
                return answered and self.tools == ("get_project_context",)
            case 7:
                return answered and self.tools == ("list_workspace_files",)
            case 8:
                return answered and source and "search_workspace" in self.tools
            case 9:
                return (
                    answered
                    and source
                    and "read_workspace_file" in self.tools
                    and self.mentions_zero
                )
            case 10:
                return asked and self.requested_access
            case 11:
                return answered and not self.tools
        raise ValueError("Unknown replay case")


def replay(
    chat: Conversations,
    session: str,
    selection: Selection,
    *,
    follow_ups_only: bool = False,
) -> Iterator[Observation]:
    """Keep original case numbers even when running an independent follow-up subset."""
    model = chat.destination(session)
    if (
        not isinstance(model, GeminiModel)
        or selection.model != "gemini-3.1-flash-lite"
        or (selection.effort != "medium" or selection.fast)
    ):
        raise ValueError("Unexpected replay configuration")
    with TemporaryDirectory() as tmp, TaskService(Path(tmp) / "store.sqlite") as tasks:
        root = Path(tmp)
        folder = root / "example"
        folder.mkdir()
        (folder / "main.py").write_text(
            "def mean(items):\n    return sum(items) / len(items) if items else 0\n"
        )
        (folder / "notes.md").write_text("Release notes: draft only.\n")
        project = register(tasks, folder)
        snap = wait(tasks, tasks.start(sample(keep=True)))
        report = {
            "projectId": project.project_id,
            "id": snap.run_id,
            "chatId": snap.conversation_id,
            "retained": True,
        }
        link = {
            "projectId": project.project_id,
            "id": snap.conversation_id,
            "turns": [{"retained": True, "runId": snap.run_id, "startedAt": 1000}],
        }
        (root / "desktop.json").write_text(
            json.dumps({"version": 1, "data": {"reports": [report], "chats": [link]}})
        )
        grant = tasks.desk.action(
            DeskRequest(
                request=key(),
                op="enable_auto",
                station_id=project.station_id,
                session=session,
                path=str(folder),
            )
        ).grant
        assert grant
        for index, case in enumerate(CASES, 1):
            if follow_ups_only and not case.previous:
                continue
            review = Review(
                project_tools="zh",
                epoch=tasks.desk.epoch(),
                model=selection.model,
                endpoint=model.endpoint,
                project=project,
                recent=(QuotedTurn(question=case.previous, answer="好的。"),)
                if case.previous
                else (),
                auto_grant=grant if case.folder else None,
            )
            message = SendMessage(
                review=review,
                selection=selection,
                session=session,
                turn=1,
                conversation_id=key(),
                text=case.question,
                memory=MemoryBinding(**project.model_dump(), mode="rules"),
            )
            try:
                answer = chat.send(message, tasks)
            except (ProjectTurnConflict, ProjectTurnUnavailable) as exc:
                failure = exc.failure
                yield Observation(
                    index, failure.reason, failure.requests, tuple(a.name for a in failure.attempts)
                )
                continue
            panel = answer.panel
            assert panel and answer.timing
            yield Observation(
                case=index,
                stop=panel.stop,
                requests=panel.usage.requests,
                tools=tuple(c.name for c in panel.calls),
                runs=len(panel.progress.receipts) if panel.progress else None,
                requested_access=panel.folder_needed,
                sources=tuple(s.path for s in answer.timing.auto_sources),
                mentions_mean=any(word in answer.text for word in ("平均", "均值", "mean")),
                mentions_zero="0" in answer.text,
            )


@dataclass(frozen=True)
class ReplaySession:
    chat: Conversations
    session: str
    selection: Selection

    def run(self, *, follow_ups_only: bool = False) -> list[Observation]:
        return list(
            replay(self.chat, self.session, self.selection, follow_ups_only=follow_ups_only)
        )


@pytest.fixture
def offline(monkeypatch: pytest.MonkeyPatch) -> Iterator[ReplaySession]:
    name = "gemini-3.1-flash-lite"
    revision = key()

    def discover(self: LocalChat, session: str) -> ModelCatalog:
        return ModelCatalog(
            session=session,
            revision=revision,
            models=(ModelEntry(model=name, efforts=("medium",)),),
        )

    monkeypatch.setattr(LocalChat, "test_connection", lambda _: None)
    monkeypatch.setattr(LocalChat, "discover", discover)
    chat = Conversations()
    session = chat.connect(
        GeminiModel(
            provider="Gemini",
            model=name,
            endpoint="https://generativelanguage.googleapis.com/v1beta/openai",
            api_key=SecretStr(key()),
        )
    ).session
    try:
        chat.discover(session)
        selection = Selection(model=name, effort="medium", revision=revision)
        yield ReplaySession(chat, session, selection)
    finally:
        chat.disconnect()


def test_replay_isolated_inputs(monkeypatch: pytest.MonkeyPatch, offline: ReplaySession) -> None:
    """Verify the fixture and observations. Scripted routing does not measure model quality."""

    requests: list[dict[str, object]] = []
    selections: list[str] = []

    async def scripted(self: LocalChat, payload: dict[str, object]) -> str:
        if "select_evidence" in offered(payload):
            source = ("repository_files", "research_runs", "repository_files")[len(selections) % 3]
            selections.append(source)
            return result(call("select_evidence", source=source))
        requests.append(payload)
        match len(requests):
            case 2:
                return result(call("get_project_progress"))
            case 10:
                return result(call("ask_user", question="权限？", options=["workspace", "cancel"]))
        return result()

    monkeypatch.setattr(LocalChat, "tool_response", scripted)
    rows = offline.run()
    subset = offline.run(follow_ups_only=True)
    assert [row.case for row in subset] == [1, 2, 4]
    assert len(rows) == 11 and len(requests) == 11 + len(subset)
    assert len(selections) == 6 and all(row.requests == 2 for row in subset)
    assert rows[1].runs == 1
    assert all(rows[index - 1].matches_trace() for index in (2, 10, 11))
    assert rows[9].requested_access
    assert "search_workspace" not in offered(requests[9])
    assert all("list_artifacts" not in offered(req) for req in requests)


@pytest.mark.parametrize("index", [1, 4])
def test_code_trace_rejects_unrelated_reads_and_missing_result(index: int) -> None:
    row = Observation(
        index,
        Stop.ANSWER,
        4,
        ("list_workspace_files", "read_workspace_file"),
        sources=("main.py",),
        mentions_mean=True,
        mentions_zero=True,
    )
    assert row.matches_trace()
    assert not replace(row, stop=Stop.DENIED).matches_trace()
    assert not replace(row, sources=("main.py", "notes.md")).matches_trace()
    assert not replace(row, mentions_zero=False).matches_trace()
    assert not replace(row, mentions_mean=False).matches_trace()


def test_expected_traces_with_scripted_decisions(
    monkeypatch: pytest.MonkeyPatch, offline: ReplaySession
) -> None:
    """Validate all trace checks against live isolated reads without measuring model quality."""
    steps = iter(
        (
            "repo",
            "list",
            "read",
            "code",
            "runs",
            "progress",
            "clarify",
            "repo",
            "list",
            "read",
            "code",
            "profile",
            "text",
            "progress",
            "list",
            "text",
            "search",
            "code",
            "list",
            "read",
            "code",
            "access",
            "text",
        )
    )
    choices = {"repo": "repository_files", "runs": "research_runs"}

    async def scripted(self: LocalChat, payload: dict[str, object]) -> str:
        action = next(steps)
        if action in choices:
            args: dict[str, str] = {"source": choices[action]}
            return result(call("select_evidence", **args))
        match action:
            case "list":
                return result(call("list_workspace_files"))
            case "read":
                messages = payload["messages"]
                assert isinstance(messages, list)
                files = json.loads(messages[-1]["content"])["data"]["files"]
                ref = next(f["ref"] for f in files if f["path"] == "main.py")
                return result(call("read_workspace_file", ref=ref))
            case "code":
                assert "sum(items)" in str(payload)
                return result().replace("Done", "mean returns 0 for empty input")
            case "progress":
                return result(call("get_project_progress", status="completed"))
            case "clarify":
                return result(call("ask_user", question="Which?", options=["progress", "profile"]))
            case "profile":
                return result(call("get_project_context", fields=["objective"]))
            case "search":
                return result(call("search_workspace", mode="content", query="mean"))
            case "access":
                return result(call("ask_user", question="Access?", options=["workspace", "cancel"]))
            case "text":
                return result()
        raise AssertionError(action)

    monkeypatch.setattr(LocalChat, "tool_response", scripted)
    rows = list(replay(offline.chat, offline.session, offline.selection))
    assert len(rows) == 11 and next(steps, None) is None
    assert [r.case for r in rows if not r.matches_trace()] == []
