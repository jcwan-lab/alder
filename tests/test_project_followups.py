"""Evidence selection and scoped synthesis through the project send path."""

import json
from typing import Literal

import pytest
import test_project_tools as scenarios
from pydantic import SecretStr
from test_project_tools import Scenario, call, key, offered, result

from alder.contracts.settings import ClaudeModel
from alder.contracts.tool_calling import Object, Stop
from apps.sidecar.services.project_chat import (
    ProjectTurnConflict,
    ProjectTurnUnavailable,
    ToolAttempt,
    TurnFailure,
)

model_name = scenarios.model_name
sim = scenarios.sim


@pytest.mark.parametrize(
    "invalid",
    [
        (call("get_project_progress"),),
        (call("select_evidence"),),
        (call("select_evidence", source="unknown_source"),),
        (call("select_evidence", source="research_runs", also=["research_runs"]),),
        (
            call(
                "select_evidence", source="project_profile", also=["research_runs", "research_runs"]
            ),
        ),
        (call("select_evidence", source="project_profile", also="research_runs"),),
        (call("select_evidence", source="research_runs", path="secret"),),
        (call("select_evidence", source="research_runs"), call("get_project_progress")),
    ],
)
def test_invalid_selection_never_starts_lookup(
    sim: Scenario, monkeypatch: pytest.MonkeyPatch, invalid: tuple[Object, ...]
) -> None:
    def forbidden(*args: object) -> None:
        pytest.fail("lookup before evidence selection")

    monkeypatch.setattr(sim.tasks, "project_activity", forbidden)
    sim.respond = lambda _: result(*invalid)
    with pytest.raises(ProjectTurnUnavailable) as error:
        sim.send("盘点已保存内容")
    assert error.value.failure == TurnFailure(Stop.INVALID, 1, ())


@pytest.mark.parametrize("secondary", [False, True])
def test_selection_does_not_grant_folder_access(sim: Scenario, secondary: bool) -> None:
    sim.respond = lambda _: result(
        call("select_evidence", source="research_runs", also=["repository_files"])
        if secondary
        else call("select_evidence", source="repository_files")
    )
    with pytest.raises(ProjectTurnConflict) as error:
        sim.send("查代码", allow=False)
    assert error.value.failure == TurnFailure(Stop.DENIED, 1, ())
    schema = offered(sim.requests[0])["select_evidence"]
    assert "repository_files" not in str(schema)


@pytest.mark.parametrize(
    "next_call",
    [
        call("select_evidence", source="research_runs"),
        call("get_project_context", fields=["objective"]),
        call("get_project_progress"),
    ],
)
def test_followup_cannot_switch_after_directory(
    sim: Scenario, monkeypatch: pytest.MonkeyPatch, next_call: Object
) -> None:
    def forbidden(*args: object) -> None:
        pytest.fail("unselected local data was read")

    monkeypatch.setattr(sim.tasks, "project_activity", forbidden)
    replies = iter(
        (
            result(call("select_evidence", source="repository_files")),
            result(call("list_workspace_files")),
            result(next_call),
        )
    )
    sim.respond = lambda _: next(replies)
    with pytest.raises(ProjectTurnConflict) as error:
        sim.send("核对实现")
    assert set(offered(sim.requests[2])) == {"read_workspace_file", "search_workspace", "ask_user"}
    assert error.value.failure == TurnFailure(
        Stop.DENIED, 3, (ToolAttempt(2, "list_workspace_files"), ToolAttempt(3, "unavailable_tool"))
    )


def test_topic_change_can_select_two_local_sources(sim: Scenario) -> None:
    choose = call("select_evidence", source="project_profile", also=["research_runs"])
    choose["extra_content"] = {"google": {"thought_signature": "scope-signature"}}
    replies = iter(
        (
            result(choose),
            result(call("get_project_context", fields=["objective"]), call("get_project_progress")),
        )
    )
    sim.respond = lambda _: next(replies)
    answer = sim.send("刚才在看源码", question="改为看项目目标和任务记录", allow=False)
    assert answer.panel and answer.panel.profile and answer.panel.progress
    assert answer.panel.usage.requests == 2 and answer.panel.usage.calls == 2
    assert not any(action.shared for action in answer.panel.calls)
    assert set(offered(sim.requests[1])) == {
        "get_project_context",
        "get_project_progress",
        "ask_user",
    }
    messages = sim.requests[1]["messages"]
    assert isinstance(messages, list)
    assert "scope-signature" in str(messages[-2])
    assert messages[-1]["tool_call_id"] == choose["id"]
    assert json.loads(messages[-1]["content"])["data"] == {"selected": True}


def test_followup_clarification_skips_selection(sim: Scenario) -> None:
    sim.respond = lambda _: result(
        call("ask_user", question="Which results?", options=["progress", "saved", "both"])
    )
    answer = sim.send("继续", question="有哪些？")
    assert answer.panel and answer.panel.stop == Stop.ASK and not answer.panel.calls
    assert answer.panel.usage.requests == 1


@pytest.mark.parametrize(
    "extra",
    [
        call("search_workspace", mode="content", query="line"),
        call("ask_user", question="More?", options=["continue", "cancel"]),
        call("get_project_progress"),
    ],
)
def test_synthesis_rejects_every_tool_before_dispatch(sim: Scenario, extra: Object) -> None:
    def respond(_: str) -> str:
        match len(sim.requests):
            case 1:
                return result(call("select_evidence", source="repository_files"))
            case 2:
                return result(call("list_workspace_files"))
            case 3:
                return result(call("search_workspace", mode="content", query="feature"))
            case _:
                assert "tools" not in sim.requests[-1]
                return result(extra)

    sim.respond = respond
    with pytest.raises(ProjectTurnConflict) as error:
        sim.send("检查仓库源码")
    assert error.value.failure.reason == Stop.DENIED
    assert [a.request for a in error.value.failure.attempts] == [2, 3]
    assert len(sim.requests) == 4


def test_last_request_keeps_explicitly_selected_local_cards(sim: Scenario) -> None:
    replies = iter(
        (
            result(call("select_evidence", source="repository_files", also=["research_runs"])),
            result(call("list_workspace_files")),
            result(call("search_workspace", mode="content", query="feature")),
            result(call("get_project_progress")),
        )
    )
    sim.respond = lambda _: next(replies)
    answer = sim.send("项目研究", question="请对照源码和任务记录")
    assert set(offered(sim.requests[-1])) == {"ask_user", "get_project_progress"}
    assert "tool_choice" not in sim.requests[-1]
    assert answer.panel and answer.panel.progress and answer.panel.usage.requests == 4
    assert [c.shared for c in answer.panel.calls] == [True, True, False]


def test_followup_messages_protocol_pairs_selection(sim: Scenario) -> None:
    sim.model = ClaudeModel(
        provider="Claude",
        model="claude-sonnet-4-6",
        endpoint="https://api.anthropic.com/v1",
        api_key=SecretStr(key()),
    )
    sim.session = sim.chat.connect(sim.model).session

    def respond(_: str) -> str:
        select = len(sim.requests) == 1
        return json.dumps(
            {
                "role": "assistant",
                "stop_reason": "tool_use",
                "content": [
                    {
                        "type": "tool_use",
                        "name": "select_evidence" if select else "get_project_progress",
                        "id": "choose" if select else "list",
                        "input": {"source": "research_runs"} if select else {},
                    }
                ],
            }
        )

    sim.respond = respond
    answer = sim.send("Task history", allow=False, lang="en")
    assert answer.panel and answer.panel.progress and answer.panel.usage.calls == 1
    second = sim.requests[1]
    tools = second["tools"]
    assert isinstance(tools, list) and {tool["name"] for tool in tools} == {
        "ask_user",
        "get_project_progress",
    }
    messages = second["messages"]
    assert isinstance(messages, list)
    ack = messages[-1]["content"][0]
    assert ack["type"] == "tool_result" and ack["tool_use_id"] == "choose"
    assert json.loads(ack["content"])["data"] == {"selected": True}


@pytest.mark.parametrize("lang", ["zh", "en"])
def test_gemini_synthesis_uses_only_reviewed_text_and_projected_results(
    sim: Scenario, lang: Literal["zh", "en"]
) -> None:
    selection = call("select_evidence", source="repository_files")
    selection["extra_content"] = {"google": {"thought_signature": "opaque-signature"}}
    listing = call("list_workspace_files")
    search = call("search_workspace", mode="content", query="feature")
    replies = iter((result(selection), result(listing), result(search), result()))
    sim.respond = lambda _: next(replies)
    answer = sim.send("Review the refactor", lang=lang, question="What changed?")
    route, lookup, read, synth = sim.requests
    assert "get_project_progress" not in str(route) and "get_project_context" not in str(route)
    assert "opaque-signature" in str(lookup) and "opaque-signature" in str(read)
    assert "tools" not in synth and "tool_choice" not in synth
    messages = synth["messages"]
    assert isinstance(messages, list)
    assert [m["role"] for m in messages] == ["system", "user"]
    assert "feature visible" not in messages[0]["content"]
    data = json.loads(messages[1]["content"])
    assert [e["source"] for e in data["evidence"]] == ["list_workspace_files", "search_workspace"]
    assert "feature visible" in str(data["evidence"])
    assert "Review the refactor" in str(data["conversation"])
    assert "What changed?" in str(data["conversation"])
    for hidden in (
        "opaque-signature",
        "select_evidence",
        "private secret",
        sim.grant,
        selection["id"],
        listing["id"],
        search["id"],
    ):
        assert str(hidden) not in str(synth)
    assert answer.panel and answer.panel.usage.requests == 4
    assert answer.panel.usage.calls == 2 and all(c.shared for c in answer.panel.calls)
    assert answer.panel.usage.reserved_tokens >= sum(
        len(json.dumps(req, ensure_ascii=False, separators=(",", ":")).encode())
        for req in sim.requests
    )


@pytest.mark.parametrize("widen", [True, False])
def test_source_inventory_filter_survives_paging(sim: Scenario, widen: bool) -> None:
    for i in range(12):
        (sim.folder / f"unit-{i:02}.TS").write_text("unread implementation")
        (sim.folder / f"unit-{i:02}.md").write_text("unread documentation")
    (sim.folder / "settings.json").write_text("{}")
    paths: list[str] = []

    def respond(wire: str) -> str:
        assert "unread" not in wire
        if len(sim.requests) == 1:
            return result(call("list_workspace_files", source_only=True))
        messages = sim.requests[-1]["messages"]
        assert isinstance(messages, list)
        page = json.loads(messages[-1]["content"])["data"]
        assert all(f["kind"] == "source" and not f["excerpt"] for f in page["files"])
        paths.extend(f["path"] for f in page["files"])
        if page["next_page"]:
            extra = {"source_only": False} if widen else {}
            return result(call("list_workspace_files", page=page["next_page"], **extra))
        return result()

    sim.respond = respond
    if widen:
        with pytest.raises(ProjectTurnUnavailable) as error:
            sim.send()
        assert error.value.failure.reason == Stop.INVALID
        assert len(paths) == 10
    else:
        sim.send()
        assert sorted(paths) == ["main.py", *(f"unit-{i:02}.TS" for i in range(12))]


@pytest.mark.parametrize("invalid", ["true", 1, [], {"mode": "source"}])
def test_source_inventory_rejects_non_boolean(sim: Scenario, invalid: object) -> None:
    sim.respond = lambda _: result(call("list_workspace_files", source_only=invalid))
    with pytest.raises(ProjectTurnUnavailable) as error:
        sim.send()
    assert error.value.failure.reason == Stop.INVALID
    assert len(sim.requests) == 1


def test_source_inventory_does_not_substitute_docs(sim: Scenario) -> None:
    (sim.folder / "main.py").rename(sim.folder / "notes.md")
    replies = iter((result(call("list_workspace_files", source_only=True)), result()))
    sim.respond = lambda _: next(replies)
    sim.send()
    assert "notes.md" not in str(sim.requests[-1])
    assert "read_workspace_file" not in offered(sim.requests[-1])


@pytest.mark.parametrize("filtered", [True, False])
def test_only_single_source_inventory_requires_read_before_wider_search(
    sim: Scenario, filtered: bool
) -> None:
    replies = iter(
        (
            result(call("select_evidence", source="repository_files")),
            result(call("list_workspace_files", source_only=filtered)),
            result(call("search_workspace", mode="content", query="feature")),
            result(),
        )
    )
    sim.respond = lambda _: next(replies)
    if filtered:
        with pytest.raises(ProjectTurnConflict) as error:
            sim.send("Inspect source")
        assert error.value.failure.reason == Stop.DENIED
        assert len(sim.requests) == 3
        assert set(offered(sim.requests[-1])) == {"read_workspace_file", "ask_user"}
    else:
        answer = sim.send("Inspect source")
        assert "search_workspace" in offered(sim.requests[2])
        assert answer.timing and answer.timing.auto_sources[0].path == "main.py"
