"""Durable dispatch, dependency and late-result tests using isolated projects and model clients."""

import json
from collections.abc import Callable, Iterator
from pathlib import Path
from threading import Event
from time import monotonic, sleep

import pytest
from langchain_core.messages import BaseMessage
from pydantic import SecretStr, ValidationError
from test_coordinator import Harness, event, key
from test_project_tools import call, result

from alder.contracts.coordinator import Confirm, Disable, TaskIntent
from alder.contracts.model_options import (
    ModelCatalog,
    ModelEntry,
    ModelReceipt,
    OutputLimit,
    Selection,
)
from alder.contracts.projects import ProjectProfile, ProjectSave
from alder.contracts.settings import GeminiModel
from alder.contracts.work import (
    Cancel,
    Continue,
    Inspect,
    Item,
    ListWork,
    Page,
    Phase,
    Plan,
    Record,
    Submit,
    Summary,
    Target,
)
from alder.models.local_chat import LocalChat
from alder.storage.history import PlanConflict
from apps.sidecar.services.tasks import TaskService


class Simulation(Harness):
    def __init__(self, tasks: TaskService, patch: pytest.MonkeyPatch) -> None:
        super().__init__(tasks, patch)
        self.work = tasks.work
        tasks.coordinator.handle(self.pool, self.front)
        self.target = Target(
            session=self.session,
            selection=Selection(model="alpha", revision=self.catalog),
            chat_revision=1,
            max_tokens=4096,
        )
        self.output_limits: list[OutputLimit] = []
        self.calls: list[str] = []
        self.prompts: list[str] = []
        self.hold: dict[str, Event] = {}
        self.flags: dict[str, Event] = {}
        self.replies: dict[str, str] = {}
        self.wrong_receipt = False

        def stream(
            client: LocalChat,
            messages: list[BaseMessage],
            choice: Selection,
            *,
            output_limit: OutputLimit,
            on_delta: Callable[[str], None],
            stop: Event,
            allow_thought_retry: bool,
        ) -> tuple[str, ModelReceipt]:
            assert not allow_thought_retry
            assert len(messages) == 2
            prompt = messages[-1].text
            data = json.loads(prompt)
            goal = data["goal"]
            self.prompts.append(prompt)
            gate = self.hold.get(goal)
            self.output_limits.append(output_limit)
            self.calls.append(goal)
            self.flags[goal] = stop
            if gate:
                assert gate.wait(5)
            cites = [
                {"source": "dependency", "index": i, "quote": text}
                for i, text in enumerate(data["dependencies"], 1)
            ]
            text = self.replies.get(
                goal,
                json.dumps(
                    {
                        "draft": "Draft " + goal,
                        "evidence": cites
                        or [{"source": "instruction", "quote": data["instruction"][:4]}],
                    }
                ),
            )
            return text, ModelReceipt(
                model="wrong" if self.wrong_receipt else choice.model,
                effort=choice.effort,
                fast=False,
                history_turns=0,
            )

        patch.setattr(LocalChat, "stream_complete", stream)

    def batch(self, *items: Item) -> Submit:
        return Submit(
            op="submit",
            project=self.ref,
            target=self.target,
            request_id=key(),
            instruction="Demo private instruction",
            confirmed=True,
            plan=Plan(items=items),
        )

    def page(self) -> Page:
        return self.work.handle(self.pool, ListWork(op="list", project=self.ref))

    def detail(self, item: Summary) -> Record:
        record = self.work.handle(
            self.pool,
            Inspect(
                op="inspect",
                project=self.ref,
                work_session_id=item.work_session_id,
                run_id=item.run_id,
            ),
        ).detail
        assert record
        return record

    def wait(self, goal: str, phase: Phase) -> Summary:
        limit = monotonic() + 3
        while monotonic() < limit:
            for item in self.page().sessions:
                if item.goal == goal and item.phase == phase:
                    return item
            sleep(0.01)
        raise AssertionError(self.page())

    def cancel(self, item: Summary) -> Cancel:
        return Cancel(
            op="cancel",
            project=self.ref,
            work_session_id=item.work_session_id,
            run_id=item.run_id,
            version=item.version,
        )

    def follow(self, item: Summary) -> Continue:
        return Continue(
            op="continue",
            project=self.ref,
            work_session_id=item.work_session_id,
            run_id=item.run_id,
            version=item.version,
            decision="Use approved facts",
            request_id=key(),
            target=self.target,
        )


@pytest.fixture
def sim(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Simulation]:
    with TaskService(tmp_path / "store.sqlite") as tasks:
        run = Simulation(tasks, monkeypatch)
        try:
            yield run
        finally:
            for gate in run.hold.values():
                gate.set()
            run.pool.disconnect()


def item(name: str, *parents: int, wait: bool = False) -> Item:
    return Item(
        goal=name,
        acceptance="Make a draft",
        depends_on=parents,
        question="Check first?" if wait else None,
    )


def until(check: Callable[[], bool]) -> None:
    end = monotonic() + 3
    while not check():
        assert monotonic() < end
        sleep(0.01)


def test_two_slots_waiting_releases_capacity_and_chat_stays_free(sim: Simulation) -> None:
    sim.hold = {"check": Event(), "report": Event()}
    q = sim.batch(item("code", wait=True), item("check"), item("report"), item("next"))
    sim.work.handle(sim.pool, q)
    until(lambda: len(sim.calls) == 2)
    assert set(sim.calls) == {"check", "report"}
    waiting = sim.wait("code", Phase.WAITING)
    sim.wait("next", Phase.QUEUED)
    answer = sim.client.send(sim.send(), sim.tasks)
    assert answer.text == "Done"
    sim.hold["check"].set()
    sim.wait("check", Phase.COMPLETED)
    sim.wait("next", Phase.COMPLETED)
    sim.hold["report"].set()
    sim.wait("report", Phase.COMPLETED)
    assert sim.page().waiting == 1 and sim.page().active == 0
    retry = sim.follow(waiting)
    sim.work.handle(sim.pool, retry)
    sim.work.handle(sim.pool, retry)
    latest = sim.wait("code", Phase.COMPLETED)
    assert waiting.created_at_ms and waiting.created_at_ms == latest.created_at_ms
    assert sim.detail(latest).created_at_ms == latest.created_at_ms
    assert latest.work_session_id == waiting.work_session_id and latest.run_id != waiting.run_id
    assert latest.revision == 2 and sim.detail(latest).previous_run_id == waiting.run_id
    assert sim.detail(waiting).phase == Phase.WAITING and sim.calls.count("code") == 1
    assert len({s.work_session_id for s in sim.page().sessions}) == 4
    assert all(s.run_id != s.work_session_id != sim.chat for s in sim.page().sessions)


def test_work_created_at_accepts_legacy_records_only_without_invalid_dates(sim: Simulation) -> None:
    sim.work.handle(sim.pool, sim.batch(item("code", wait=True)))
    record = sim.detail(sim.wait("code", Phase.WAITING))
    legacy = record.model_dump(exclude={"created_at_ms"})
    assert Record.model_validate(legacy).created_at_ms is None
    for invalid in (0, -1, True, "1234", 8_640_000_000_000_001):
        with pytest.raises(ValidationError):
            Record.model_validate({**legacy, "created_at_ms": invalid})


def test_dependencies_pass_verified_results_only(sim: Simulation) -> None:
    sim.hold["check"] = Event()
    q = sim.batch(item("check"), item("weekly", 1), item("private"))
    sim.work.handle(sim.pool, q)
    sim.work.handle(sim.pool, q)
    sim.wait("private", Phase.COMPLETED)
    sim.wait("weekly", Phase.BLOCKED)
    assert "weekly" not in sim.calls
    sim.hold["check"].set()
    weekly = sim.detail(sim.wait("weekly", Phase.COMPLETED))
    assert weekly.inputs[0].run_id == sim.wait("check", Phase.COMPLETED).run_id
    assert json.loads(sim.prompts[-1])["dependencies"] == ["Draft check"]
    assert len(sim.calls) == 3
    with pytest.raises(PlanConflict):
        sim.work.handle(sim.pool, q.model_copy(update={"instruction": "altered"}))


def test_cancel_single_run_and_reject_late_completion(sim: Simulation) -> None:
    sim.hold["report"] = Event()
    sim.work.handle(sim.pool, sim.batch(item("report"), item("other"), item("child", 1)))
    sim.wait("other", Phase.COMPLETED)
    until(lambda: "report" in sim.flags)
    old = sim.wait("report", Phase.RUNNING)
    sim.work.handle(sim.pool, sim.cancel(old))
    assert sim.flags["report"].is_set() and not sim.flags["other"].is_set()
    assert sim.wait("child", Phase.PAUSED)
    with pytest.raises(PlanConflict):
        sim.work.handle(sim.pool, sim.cancel(old))
    gate = sim.hold.pop("report")
    try:
        sim.work.handle(sim.pool, sim.follow(sim.wait("report", Phase.CANCELLED)))
        latest = sim.wait("report", Phase.COMPLETED)
    finally:
        gate.set()
    until(lambda: not sim.work.running)
    assert sim.detail(old).phase == Phase.CANCELLED and sim.detail(old).delivery is None
    assert sim.detail(latest).revision == 2 and sim.wait("other", Phase.COMPLETED)


def test_recover_interrupted_database_without_replaying_calls(
    sim: Simulation, tmp_path: Path
) -> None:
    sim.hold["check"] = Event()
    q = sim.batch(item("check"), item("summary", 1), item("waiting", wait=True), item("done"))
    sim.work.handle(sim.pool, q)
    sim.wait("done", Phase.COMPLETED)
    until(lambda: "check" in sim.flags)
    path = tmp_path / "snapshot.sqlite"
    with sim.tasks._lock:
        sim.tasks._store.backup(path)
    before = len(sim.calls)
    with TaskService(path) as restored:
        page = restored.work.handle(sim.pool, q)
        assert {r.goal: r.phase for r in page.sessions} == {
            "check": "paused",
            "summary": "paused",
            "waiting": "waiting",
            "done": "completed",
        }
        assert len(sim.calls) == before
        old = next(r for r in page.sessions if r.goal == "summary")
        new = restored.work.handle(sim.pool, sim.follow(old))
        assert next(r for r in new.sessions if r.goal == "summary").phase == Phase.BLOCKED
        assert len(sim.calls) == before
        parent = next(r for r in page.sessions if r.goal == "check")
        # Keep the pre-crash worker isolated from the restored process.
        sim.hold["pre-crash"] = sim.hold.pop("check")
        resume = sim.follow(parent)
        restored.work.handle(sim.pool, resume)
        restored.work.handle(sim.pool, resume)
        until(
            lambda: restored.work.handle(sim.pool, ListWork(op="list", project=sim.ref)).active == 0
        )
        recovered = restored.work.handle(sim.pool, ListWork(op="list", project=sim.ref))
        completed = {r.goal: r for r in recovered.sessions if r.phase == Phase.COMPLETED}
        assert set(completed) == {"check", "summary", "done"}
        assert completed["summary"].revision == completed["check"].revision == 2
        assert completed["done"].revision == 1
        assert sim.calls[before:] == ["check", "summary"]
    assert (
        sim.session.encode() not in path.read_bytes()
        and sim.catalog.encode() not in path.read_bytes()
    )


@pytest.mark.parametrize(
    "response",
    [
        '{"draft":"finished"}',
        '{"question":"ok","draft":"done"}',
        '{"draft":"finished","evidence":[{"source":"instruction","quote":"made up"}]}',
        '{"action":"plan","items":[]}',
        "not json",
    ],
)
def test_unverified_drafts_never_unblock_children(sim: Simulation, response: str) -> None:
    sim.replies["check"] = response
    sim.work.handle(sim.pool, sim.batch(item("check"), item("weekly", 1)))
    assert sim.detail(sim.wait("check", Phase.FAILED)).delivery is None
    sim.wait("weekly", Phase.PAUSED)
    assert sim.calls == ["check"]


def test_wrong_receipt_and_user_wait(sim: Simulation) -> None:
    sim.replies["check"] = '{"question":"Which data?"}'
    sim.work.handle(sim.pool, sim.batch(item("check"), item("weekly", 1)))
    waiting = sim.wait("check", Phase.WAITING)
    assert waiting.question == "Which data?"
    sim.wrong_receipt = True
    sim.work.handle(sim.pool, sim.follow(waiting))
    sim.wait("check", Phase.FAILED)
    assert sim.calls == ["check", "check"]


def test_no_cross_project_access_or_resurrection(sim: Simulation) -> None:
    sim.hold["check"] = Event()
    sim.work.handle(sim.pool, sim.batch(item("check")))
    until(lambda: "check" in sim.flags)
    other = sim.tasks.save_project(
        ProjectSave(request_id=key(), profile=ProjectProfile(name="Demo"))
    )
    otherref = sim.ref.model_copy(
        update={"project_id": other.project_id, "station_id": other.station_id}
    )
    cancel = sim.cancel(sim.wait("check", Phase.RUNNING))
    with pytest.raises(PlanConflict):
        sim.work.handle(sim.pool, cancel.model_copy(update={"project": otherref}))
    sim.tasks.delete_project(sim.ref)
    sim.hold["check"].set()
    until(lambda: not sim.work.running)
    for table in ("work_sessions", "work_runs", "work_requests"):
        assert not sim.tasks._store.db.execute(f"SELECT 1 FROM {table}").fetchone()


def test_synthetic_opt_in_deduplication_and_revocation(sim: Simulation) -> None:
    sim.tasks.coordinator.handle(sim.pool, sim.bg)
    q = event().model_copy(update={"preview": True})
    goal = "消息预演 / Event preview"
    sim.hold[goal] = Event()
    sim.classify(q)
    until(lambda: goal in sim.flags)
    assert sim.read().used_calls == 2
    sim.tasks.coordinator.handle(sim.pool, Disable(op="disable", revision=1))
    sim.hold[goal].set()
    record = sim.detail(sim.wait(goal, Phase.PAUSED))
    assert record.source_event == q.event_id and not record.instruction and not record.delivery
    sim.tasks.coordinator.handle(sim.pool, sim.bg.model_copy(update={"revision": 2}))
    retry = sim.classify(q.model_copy(update={"revision": 3}))
    assert retry.outcome and retry.outcome.kind == "duplicate"
    assert len(sim.calls) == 1 and len(sim.page().sessions) == 1


def test_confirm_cancel_by_unambiguous_goal(sim: Simulation) -> None:
    sim.work.handle(sim.pool, sim.batch(item("周报", wait=True), item("月报", wait=True)))
    assert not sim.tasks.coordinator.propose(
        sim.send("报先停"), TaskIntent(action="cancel", target="报")
    )
    proposal = sim.tasks.coordinator.propose(
        sim.send("周报先停"), TaskIntent(action="cancel", target="周报")
    )
    assert proposal and proposal.intent.run_id
    sim.tasks.coordinator.handle(sim.pool, Confirm(op="confirm", proposal=proposal))
    sim.wait("周报", Phase.CANCELLED)
    sim.wait("月报", Phase.WAITING)
    assert not sim.calls


def test_native_compound_plan_only_dispatches_after_confirmation(
    sim: Simulation, monkeypatch: pytest.MonkeyPatch
) -> None:
    plan = Plan(items=(item("check"), item("weekly", 1)))

    async def reply(client: LocalChat, payload: dict[str, object]) -> str:
        return result(call("propose_task", action="plan", plan=plan.model_dump(mode="json")))

    monkeypatch.setattr(LocalChat, "tool_response", reply)
    server = GeminiModel(
        provider="Gemini",
        model="gemini-3.1-flash-lite",
        endpoint="https://generativelanguage.googleapis.com/v1beta/openai",
        api_key=SecretStr(key()),
    )
    session = sim.pool.connect(server).session
    msg = sim.send("Check and prepare a weekly summary")
    assert msg.review
    msg = msg.model_copy(
        update={
            "session": session,
            "selection": None,
            "chat_revision": None,
            "review": msg.review.model_copy(
                update={"endpoint": server.endpoint, "model": server.model}
            ),
        }
    )
    answer = sim.pool.get(session).send(msg, sim.tasks)
    assert answer.panel and answer.panel.task and answer.panel.task.intent.plan == plan
    assert not sim.page().sessions
    forged = sim.batch(*plan.items).model_copy(
        update={"from_proposal": True, "request_id": answer.panel.task.proposal_id}
    )
    with pytest.raises(PlanConflict):
        sim.work.handle(sim.pool, forged)

    catalog = ModelCatalog(
        session=session, revision=key(), models=(ModelEntry(model=server.model),)
    )
    monkeypatch.setattr(LocalChat, "discover", lambda *_: catalog)
    sim.pool.get(session).discover(session)
    approved = forged.model_copy(
        update={
            "instruction": msg.text,
            "target": Target(
                session=session,
                selection=Selection(revision=catalog.revision, model=server.model),
                max_tokens=1024,
            ),
        }
    )
    sim.work.handle(sim.pool, approved)
    sim.work.handle(sim.pool, approved)
    sim.wait("weekly", Phase.COMPLETED)
    assert sim.calls == ["check", "weekly"]


def test_renew_by_goal_keeps_the_previous_version(sim: Simulation) -> None:
    sim.work.handle(sim.pool, sim.batch(item("周报")))
    first = sim.wait("周报", Phase.COMPLETED)
    proposal = sim.tasks.coordinator.propose(
        sim.send("续办周报，加入进展"), TaskIntent(action="continue", target="周报")
    )
    assert proposal and proposal.intent.run_id == first.run_id
    confirm = Confirm(op="confirm", proposal=proposal)
    result = sim.tasks.coordinator.handle(sim.pool, confirm)
    second = sim.wait("周报", Phase.COMPLETED)
    assert result.task and result.task.run_id == second.run_id != first.run_id
    assert second.work_session_id == first.work_session_id
    assert sim.detail(second).decision == "续办周报，加入进展" and sim.detail(first).revision == 1
    with pytest.raises(PlanConflict):
        sim.tasks.coordinator.handle(sim.pool, confirm)


def test_new_dependency_revision_invalidates_inflight_draft(sim: Simulation) -> None:
    sim.hold["weekly"] = Event()
    sim.work.handle(sim.pool, sim.batch(item("data"), item("weekly", 1)))
    until(lambda: "weekly" in sim.calls)
    original = sim.wait("data", Phase.COMPLETED)
    sim.work.handle(sim.pool, sim.follow(original))
    assert sim.wait("data", Phase.COMPLETED).revision == 2
    sim.hold["weekly"].set()
    assert not sim.detail(sim.wait("weekly", Phase.PAUSED)).delivery


def test_preview_requires_separate_budget_and_skips_chatter(sim: Simulation) -> None:
    from alder.contracts.coordinator import Budget

    sim.tasks.coordinator.handle(sim.pool, sim.bg.model_copy(update={"budget": Budget(calls=2)}))
    sim.reply = '{"kind":"chatter"}'
    sim.classify(event().model_copy(update={"preview": True}))
    assert not sim.page().sessions
    sim.reply = '{"kind":"work","project":1}'
    sim.classify(event().model_copy(update={"preview": True}))
    sim.wait("消息预演 / Event preview", Phase.PAUSED)
    assert not sim.calls and sim.read().used_calls == 2


@pytest.mark.parametrize("deps", [(1,), (-1,), (True,), (0,), (2,), (1, 1)])
def test_cyclic_or_invalid_dependencies(deps: tuple[int, ...]) -> None:
    with pytest.raises(ValidationError):
        Plan(items=(item("first", *deps),))
