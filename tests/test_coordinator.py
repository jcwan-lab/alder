"""No provider traffic. Exercise the real chat payload builder, tool loop and SQLite ledger."""

import json
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from uuid import uuid4

import pytest
from pydantic import SecretStr, ValidationError
from test_project_tools import call, result

from alder.contracts.coordinator import (
    Budget,
    Classify,
    ConfigureBackground,
    ConfigureChat,
    Confirm,
    Defaults,
    Disable,
    Inspect,
    State,
    TaskIntent,
)
from alder.contracts.desk import Review
from alder.contracts.memory import MemoryBinding
from alder.contracts.model_options import OutputLimit, Selection
from alder.contracts.projects import ProjectProfile, ProjectRef, ProjectSave
from alder.contracts.settings import (
    GeminiModel,
    LocalModel,
    ModelProfile,
    OpenAIModel,
    ProfileState,
)
from alder.contracts.work import Item, Phase, Plan, Submit, Target
from alder.models.local_chat import LocalChat, ModelUnavailable
from alder.storage.history import PlanConflict
from apps.sidecar.protocol import Request
from apps.sidecar.schemas.conversations import SendMessage
from apps.sidecar.services.coordinator import SelectionInvalid
from apps.sidecar.services.model_sessions import ModelSessions
from apps.sidecar.services.tasks import TaskService


def key() -> str:
    return uuid4().hex


def event() -> Classify:
    return Classify(
        op="classify", revision=1, source="synthetic", event_id=key(), text="Demo Friday"
    )


class Harness:
    def __init__(self, tasks: TaskService, patch: pytest.MonkeyPatch) -> None:
        self.tasks = tasks
        self.pool = ModelSessions()
        project = tasks.save_project(
            ProjectSave(
                request_id=key(), profile=ProjectProfile(name="Demo", background="not-shared")
            )
        )
        self.ref = ProjectRef(
            project_id=project.project_id, station_id=project.station_id, revision=1
        )
        self.chat = project.main_conversation_id
        self.payloads: list[dict[str, object]] = []
        self.reply = '{"kind":"work","project":1}'
        self.reported: str | None = None
        self.entered = Event()
        self.resume = Event()
        self.resume.set()

        def response(
            client: LocalChat,
            method: str,
            path: str,
            *,
            payload: dict[str, object] | None = None,
            params: dict[str, str] | None = None,
        ) -> bytes:
            if method == "GET" and isinstance(client.server, OpenAIModel):
                return b'{"data":[{"id":"gpt-5.4-mini"},{"id":"gpt-5.4-nano"}]}'
            if method == "GET":
                return b'{"data":[{"id":"alpha"},{"id":"beta"},{"id":"gamma"}]}'
            assert payload
            self.payloads.append(payload)
            content = "Done"
            if "synthetic" in str(payload):
                self.entered.set()
                assert self.resume.wait(4)
                if not self.reply:
                    raise ModelUnavailable
                content = self.reply
            return json.dumps(
                {
                    "model": self.reported or payload["model"],
                    "choices": [
                        {
                            "message": {"role": "assistant", "content": content},
                            "finish_reason": "stop",
                        }
                    ],
                }
            ).encode()

        patch.setattr(LocalChat, "test_connection", lambda _: None)
        patch.setattr(LocalChat, "_request", response)
        self.server = LocalModel(
            provider="Ollama", endpoint="http://localhost:11434", model="alpha"
        )
        self.session = self.pool.connect(self.server).session
        self.client = self.pool.get(self.session)
        self.catalog = self.client.discover(self.session).revision
        self.front = ConfigureChat(
            op="conversation",
            revision=0,
            session=self.session,
            catalog=self.catalog,
            model="alpha",
            max_tokens=4096,
        )
        self.bg = ConfigureBackground(
            op="background",
            revision=0,
            session=self.session,
            catalog=self.catalog,
            model="beta",
            max_tokens=512,
            budget=Budget(),
            projects=(self.ref,),
        )

    def send(self, text: str = "Hi", turn: int = 1, model: str = "alpha") -> SendMessage:
        return SendMessage(
            session=self.session,
            conversation_id=self.chat,
            text=text,
            turn=turn,
            max_tokens=4096,
            chat_revision=1 if model == "alpha" else None,
            selection=Selection(model=model, revision=self.catalog),
            memory=MemoryBinding(**self.ref.model_dump(), mode="rules"),
            review=Review(
                model=model,
                endpoint=self.server.endpoint,
                project=self.ref,
                epoch=self.tasks.desk.epoch(),
                project_tools="en",
                task_conversation=self.chat,
            ),
        )

    def read(self) -> State:
        return self.tasks.coordinator.handle(self.pool, Inspect(op="read"))

    def classify(self, q: Classify) -> State:
        return self.tasks.coordinator.handle(self.pool, q)


@pytest.fixture
def h(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Harness]:
    with TaskService(tmp_path / "tasks.sqlite") as tasks:
        harness = Harness(tasks, monkeypatch)
        try:
            yield harness
        finally:
            harness.resume.set()
            harness.pool.disconnect()


def test_provider_output_limit_is_independent_from_daily_budget(h: Harness) -> None:
    handle = h.tasks.coordinator.handle
    chat = ConfigureChat.model_validate({**h.front.model_dump(), "max_tokens": "unlimited"})
    bg = ConfigureBackground.model_validate({**h.bg.model_dump(), "max_tokens": "unlimited"})
    handle(h.pool, chat)
    handle(h.pool, bg)
    message = SendMessage.model_validate({**h.send().model_dump(), "max_tokens": "unlimited"})
    reply = h.client.send(message, h.tasks)
    assert reply.timing and reply.timing.max_tokens == "unlimited"
    state = h.classify(event())
    assert state.conversation and state.conversation.max_tokens == "unlimited"
    assert state.background and state.background.max_tokens == "unlimited"
    assert state.used_calls == 1 and state.used_tokens > 4096 and state.budget == Budget()
    assert len(h.payloads) == 2
    assert all("max_tokens" not in p and "max_completion_tokens" not in p for p in h.payloads)
    handle(h.pool, bg.model_copy(update={"revision": 1, "budget": Budget(tokens=512)}))
    assert h.classify(event().model_copy(update={"revision": 2})).status == "exhausted"
    assert len(h.payloads) == 2


@pytest.mark.parametrize("bad", [None, True, 0, -1, "auto", "512", 16385, 1.5])
def test_both_modes_reject_invalid_output_limits(h: Harness, bad: object) -> None:
    for config in (h.front, h.bg):
        with pytest.raises(ValidationError):
            type(config).model_validate({**config.model_dump(), "max_tokens": bad})


def test_foreground_runs_while_background_busy_and_override_is_isolated(h: Harness) -> None:
    handle = h.tasks.coordinator.handle
    assert h.read().status == "off"
    handle(h.pool, h.front)
    handle(h.pool, h.bg)
    assert h.read().status == "ready" and not h.payloads
    h.resume.clear()
    with ThreadPoolExecutor(1) as workers:
        future = workers.submit(h.classify, event())
        try:
            assert h.entered.wait(2)
            with pytest.raises(PlanConflict):
                h.classify(event())
            answer = h.client.send(h.send(), h.tasks)
            assert answer.receipt and answer.receipt.model == "alpha"
            assert len(h.payloads) == 2
            h.client.send(h.send("Changed", 2, "gamma"), h.tasks)
        finally:
            h.resume.set()
        state = future.result()
    assert state.outcome and state.outcome.project_id == h.ref.project_id
    assert state.outcome.receipt and state.outcome.receipt.model == "beta"
    h.classify(event())
    assert [(p["model"], p["max_tokens"]) for p in h.payloads] == [
        ("beta", 512),
        ("alpha", 4096),
        ("gamma", 4096),
        ("beta", 512),
    ]
    assert "tools" not in h.payloads[0] and "not-shared" not in str(h.payloads)
    assert h.chat not in str(h.payloads[0]) and h.ref.project_id not in str(h.payloads[0])
    assert h.read().used_calls == 2


@pytest.mark.parametrize("cross_provider", [False, True])
def test_same_model_and_separate_providers(h: Harness, cross_provider: bool) -> None:
    handle = h.tasks.coordinator.handle
    handle(h.pool, h.front)
    session = h.session
    if cross_provider:
        session = h.pool.connect(
            LocalModel(provider="vLLM", endpoint="http://localhost:8000", model="alpha")
        ).session
    catalog = h.pool.get(session).discover(session)
    state = handle(
        h.pool,
        h.bg.model_copy(update={"model": "alpha", "catalog": catalog.revision, "session": session}),
    )
    assert state.background and state.background.provider == (
        "vLLM" if cross_provider else "Ollama"
    )
    if cross_provider:
        h.pool.disconnect(h.session)
    assert h.classify(event()).outcome
    h.pool.disconnect(session)
    assert h.classify(event()).status == "reconnect"
    assert len(h.payloads) == 1


@pytest.mark.parametrize(
    ("reply", "kind"),
    [
        ('{"kind":"chatter"}', "chatter"),
        ('{"kind":"unclear"}', "unclear"),
        ('{"kind":"work","project":2}', "unclear"),
        ('{"kind":"work","project":true}', "invalid"),
        ('{"kind":"work","project":1,"op":"confirm"}', "invalid"),
        ("", "failed"),
    ],
)
def test_bounded_classification_and_no_retry(h: Harness, reply: str, kind: str) -> None:
    h.reply = reply
    h.tasks.coordinator.handle(h.pool, h.bg.model_copy(update={"budget": Budget(calls=1)}))
    q = event()
    state = h.classify(q)
    assert state.outcome and state.outcome.kind == kind and not state.outcome.project_id
    assert state.used_tokens > 512 and state.used_calls == 1
    duplicate = h.classify(q)
    assert duplicate.outcome and duplicate.outcome.kind == "duplicate"
    assert h.classify(event()).status == ("failed" if kind == "failed" else "exhausted")
    assert len(h.payloads) == 1 and not h.tasks.project_activity(h.ref)


def test_stale_binding_budget_unsupported_effort_and_authorization(h: Harness) -> None:
    handle = h.tasks.coordinator.handle
    with pytest.raises(SelectionInvalid):
        handle(h.pool, h.bg.model_copy(update={"effort": "high"}))
    handle(h.pool, h.front)
    handle(h.pool, h.bg.model_copy(update={"budget": Budget(tokens=512)}))
    assert h.classify(event()).status == "exhausted"
    with pytest.raises(PlanConflict):
        handle(h.pool, h.bg)
    with pytest.raises(SelectionInvalid):
        h.client.send(h.send().model_copy(update={"chat_revision": 2}), h.tasks)
    h.client._expires = 0
    assert h.classify(event()).status == "refresh"
    h.client.discover(h.session)
    h.tasks.delete_project(h.ref)
    assert h.classify(event()).status == "unauthorized"
    assert not h.payloads


def test_independent_daily_limits_and_persistence(h: Harness, tmp_path: Path) -> None:
    assert Budget() == Budget(calls=20, tokens=50000)
    assert Budget(calls="unlimited", tokens=512).allows(1001, 510, 2)
    assert not Budget(calls="unlimited", tokens=512).allows(1001, 510, 3)
    assert not Budget(calls=1, tokens="unlimited").allows(1, 0)
    unlimited = Budget(calls="unlimited", tokens="unlimited")
    coord = h.tasks.coordinator
    coord.handle(h.pool, h.bg.model_copy(update={"budget": unlimited}))
    for _ in range(21):
        coord.reserve_event(h.pool, key(), 250000)
    assert h.classify(event()).outcome
    state = h.read()
    assert state.status == "ready" and state.used_calls == 22 and state.used_tokens > 5000000
    path = tmp_path / "unlimited.sqlite"
    h.tasks._store.backup(path)
    with TaskService(path) as restored:
        saved = restored.coordinator.handle(h.pool, Inspect(op="read"))
        assert saved.budget == unlimited and saved.status == "off"
        limited = restored.coordinator.handle(h.pool, h.bg.model_copy(update={"revision": 1}))
        assert limited.status == "exhausted" and limited.used_calls == 22


def test_revoke_in_flight_and_restart_ledger(h: Harness, tmp_path: Path) -> None:
    h.tasks.coordinator.handle(h.pool, h.bg)
    h.resume.clear()
    q = event()
    with ThreadPoolExecutor(1) as workers:
        future = workers.submit(h.classify, q)
        assert h.entered.wait(2)
        h.tasks.coordinator.handle(h.pool, Disable(op="disable", revision=1))
        h.resume.set()
        with pytest.raises(PlanConflict):
            future.result()
    path = tmp_path / "backup.sqlite"
    h.tasks._store.backup(path)
    with TaskService(path) as restored:
        state = restored.coordinator.handle(h.pool, Inspect(op="read"))
        assert state.status == "off" and state.background and state.used_calls == 1
        with pytest.raises(PlanConflict):
            restored.coordinator.handle(h.pool, q)
        restored.coordinator.handle(h.pool, h.bg.model_copy(update={"revision": 2}))
        duplicate = restored.coordinator.handle(h.pool, q.model_copy(update={"revision": 3}))
        assert duplicate.outcome and duplicate.outcome.kind == "duplicate"
    raw = path.read_bytes()
    assert all(v.encode() not in raw for v in [q.text, h.session, h.catalog])


def test_project_selection_survives_restart_without_a_live_grant(
    h: Harness, tmp_path: Path
) -> None:
    assert Defaults.model_validate({}).selected_project_ids is None
    another = h.tasks.save_project(
        ProjectSave(request_id=key(), profile=ProjectProfile(name="Pine"))
    )
    ref = ProjectRef(project_id=another.project_id, station_id=another.station_id, revision=1)
    selected = h.tasks.coordinator.handle(h.pool, h.bg)
    assert selected.selected_project_ids == (h.ref.project_id,)
    path = tmp_path / "preferences.sqlite"
    h.tasks._store.backup(path)
    with TaskService(path) as restored:
        state = restored.coordinator.handle(h.pool, Inspect(op="read"))
        assert state.selected_project_ids == selected.selected_project_ids
        assert state.status == "off" and state.projects == ()
        with pytest.raises(PlanConflict):
            restored.coordinator.handle(h.pool, event())
        enabled = restored.coordinator.handle(
            h.pool, h.bg.model_copy(update={"revision": 1, "projects": (h.ref, ref)})
        )
        assert enabled.selected_project_ids is None
        assert enabled.projects == (h.ref, ref)


@pytest.mark.parametrize("ids", [[], ["bad"], ["a" * 32] * 2, [f"{i:032x}" for i in range(13)]])
def test_invalid_saved_project_selection(ids: list[str]) -> None:
    with pytest.raises(ValidationError):
        Defaults.model_validate({"selected_project_ids": ids})


def test_legacy_profile_migrates_to_chat_only(tmp_path: Path) -> None:
    from alder.storage.task_store import TaskStore

    path = tmp_path / "old.sqlite"
    store = TaskStore(path)
    store.write_profile(
        ProfileState(
            profile=ModelProfile(
                provider="Ollama", endpoint="http://localhost:11434", model="alpha", has_key=False
            )
        )
    )
    store.close()
    with TaskService(path) as tasks:
        state = tasks.coordinator.handle(ModelSessions(), Inspect(op="read"))
        assert state.conversation and state.conversation.endpoint == "http://127.0.0.1:11434/v1"
        assert not state.background and state.status == "off"


def test_only_synthetic_input_and_approved_bindings(h: Harness) -> None:
    for extra in [
        {"source": "feishu"},
        {"session": h.session},
        {"text": " "},
        {"project_id": key()},
    ]:
        with pytest.raises(ValidationError):
            Request.validate_python(
                {
                    "protocol": 1,
                    "id": 1,
                    "command": "coordinate",
                    "payload": {**event().model_dump(), **extra},
                }
            )
    with pytest.raises(ValidationError):
        ConfigureBackground.model_validate({**h.bg.model_dump(), "projects": [h.ref, h.ref]})
    with pytest.raises(PlanConflict):
        h.classify(event())


@pytest.mark.parametrize(
    "payload",
    [
        {"action": "start_sample", "goal": "models"},
        {"action": "start_sample"},
        {"action": "cancel", "goal": "models", "run_id": "a" * 32},
        {"action": "plan", "goal": "models", "plan": {"items": [{"goal": "A", "acceptance": "B"}]}},
    ],
)
def test_reject_retired_research_intents(payload: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        TaskIntent.model_validate(payload)


@pytest.mark.parametrize("ordinary", [True, False])
@pytest.mark.parametrize("limit", [4096, "unlimited"])
def test_native_proposal_requires_review_and_is_single_use(
    h: Harness, monkeypatch: pytest.MonkeyPatch, ordinary: bool, limit: OutputLimit
) -> None:
    if ordinary:
        h.chat = key()
    assert not h.tasks.coordinator.can_propose(
        h.send().model_copy(update={"conversation_id": key()})
    )
    requests: list[dict[str, object]] = []
    handle = h.tasks.coordinator.handle
    handle(h.pool, h.front)
    work = h.tasks.work
    page = work.handle(
        h.pool,
        Submit(
            op="submit",
            project=h.ref,
            target=Target(
                session=h.session,
                selection=Selection(model="alpha", revision=h.catalog),
                chat_revision=1,
                max_tokens=4096,
            ),
            request_id=key(),
            instruction="Draft a notice",
            confirmed=True,
            plan=Plan(items=(Item(goal="notice", acceptance="draft", question="When?"),)),
        ),
    )
    started = page.sessions[0]
    assert started.phase == Phase.WAITING

    async def respond(client: LocalChat, payload: dict[str, object]) -> str:
        requests.append(payload)
        return result(call("propose_task", action="cancel", run_id=started.run_id))

    monkeypatch.setattr(LocalChat, "tool_response", respond)
    server = GeminiModel(
        provider="Gemini",
        model="gemini-3.1-flash-lite",
        endpoint="https://generativelanguage.googleapis.com/v1beta/openai",
        api_key=SecretStr(key()),
    )
    session = h.pool.connect(server).session
    msg = h.send("Cancel " + started.run_id).model_copy(update={"max_tokens": limit})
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
    answer = h.pool.get(session).send(msg, h.tasks)
    assert answer.panel and answer.panel.task and len(requests) == 1
    if limit == "unlimited":
        assert "max_tokens" not in requests[0] and "max_completion_tokens" not in requests[0]
    else:
        assert requests[0]["max_tokens"] == limit
    assert "propose_task" in str(requests[0]) and "start_sample" not in str(requests[0])
    assert work.store.get(h.ref.project_id, started.work_session_id).phase == Phase.WAITING
    proposal = answer.panel.task
    confirm = Confirm(op="confirm", proposal=proposal)
    fake = proposal.model_copy(update={"project": h.ref.model_copy(update={"project_id": key()})})
    with pytest.raises(PlanConflict):
        handle(h.pool, Confirm(op="confirm", proposal=fake))
    target = TaskIntent(action="cancel", run_id=started.run_id)
    assert h.tasks.coordinator.propose(msg.model_copy(update={"text": "Cancel"}), target) is None
    ambiguous = msg.model_copy(update={"text": started.run_id + " or " + key()})
    assert h.tasks.coordinator.propose(ambiguous, target) is None
    wrong = key()
    with pytest.raises(PlanConflict):
        h.tasks.coordinator.propose(
            msg.model_copy(update={"text": wrong}), TaskIntent(action="cancel", run_id=wrong)
        )
    stale = proposal.model_copy(update={"version": started.version + 1})
    with pytest.raises(PlanConflict):
        handle(h.pool, Confirm(op="confirm", proposal=stale))
    cancelled = handle(h.pool, confirm).task
    assert cancelled and cancelled.status == "cancelled" and cancelled.run_id == started.run_id
    with pytest.raises(PlanConflict):
        handle(h.pool, confirm)


def test_two_efforts_share_a_connection_and_reject_changed_recipient(h: Harness) -> None:
    server = OpenAIModel(
        provider="OpenAI",
        endpoint="https://api.openai.com/v1",
        model="gpt-5.4-mini",
        api_key=SecretStr(key()),
    )
    session = h.pool.connect(server).session
    client = h.pool.get(session)
    catalog = client.discover(session)
    handle = h.tasks.coordinator.handle
    handle(
        h.pool,
        ConfigureChat(
            op="conversation",
            revision=0,
            session=session,
            model=server.model,
            catalog=catalog.revision,
            effort="high",
            max_tokens=2048,
        ),
    )
    handle(
        h.pool,
        ConfigureBackground(
            op="background",
            revision=0,
            session=session,
            model="gpt-5.4-nano",
            catalog=catalog.revision,
            effort="low",
            max_tokens=384,
            projects=(h.ref,),
            budget=Budget(),
        ),
    )
    answer = client.send(
        SendMessage(
            session=session,
            conversation_id=h.chat,
            turn=1,
            text="Hello",
            selection=Selection(model=server.model, revision=catalog.revision, effort="high"),
            max_tokens=2048,
            chat_revision=1,
            review=Review(project=h.ref, model=server.model, endpoint=server.endpoint),
            memory=MemoryBinding(**h.ref.model_dump(), mode="rules"),
        ),
        h.tasks,
    )
    assert answer.receipt and answer.receipt.effort == "high"
    state = h.classify(event())
    assert state.outcome and state.outcome.receipt and state.outcome.receipt.effort == "low"
    assert [
        (p["model"], p["max_completion_tokens"], p["reasoning_effort"], p["service_tier"])
        for p in h.payloads
    ] == [("gpt-5.4-mini", 2048, "high", "default"), ("gpt-5.4-nano", 384, "low", "default")]
    h.reported = server.model
    rejected = h.classify(event())
    assert rejected.status == "failed" and rejected.outcome and not rejected.outcome.project_id
    assert h.classify(event()).status == "failed" and len(h.payloads) == 3
    h.pool.connect(server)
    assert h.classify(event()).status == "reconnect"


def test_same_name_is_not_an_assignment(h: Harness) -> None:
    another = h.tasks.save_project(
        ProjectSave(request_id=key(), profile=ProjectProfile(name="Demo"))
    )
    ref = ProjectRef(project_id=another.project_id, station_id=another.station_id, revision=1)
    h.tasks.coordinator.handle(h.pool, h.bg.model_copy(update={"projects": (h.ref, ref)}))
    outcome = h.classify(event()).outcome
    assert outcome and outcome.kind == "unclear" and outcome.project_id is None


@pytest.mark.parametrize(
    "invalid",
    [
        {"projects": []},
        {"budget": {"calls": 0}},
        {"budget": {"calls": None}},
        {"budget": {"calls": True}},
        {"budget": {"calls": "20"}},
        {"budget": {"tokens": "unbounded"}},
        {"budget": {"tokens": 5000001}},
        {"max_tokens": 4097},
        {"max_tokens": "256"},
        {"catalog": None},
        {"budget": {"tokens": -1}},
        {"fast": True},
        {"endpoint": "other"},
    ],
)
def test_invalid_configuration_is_not_accepted(h: Harness, invalid: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        ConfigureBackground.model_validate({**h.bg.model_dump(), **invalid})


def test_task_proposals_require_the_same_retained_chat(h: Harness) -> None:
    message = h.send()
    assert message.review and h.tasks.coordinator.can_propose(message)
    for chat in (None, key()):
        review = message.review.model_copy(update={"task_conversation": chat})
        assert not h.tasks.coordinator.can_propose(message.model_copy(update={"review": review}))


@pytest.mark.parametrize("field", ["delivery", "visible_page"])
def test_retired_document_controls_are_rejected(h: Harness, field: str) -> None:
    review = h.send().review
    assert review
    with pytest.raises(ValidationError) as error:
        Review.model_validate({**review.model_dump(), field: None})
    assert error.value.errors()[0]["type"] == "extra_forbidden"


@pytest.mark.parametrize("limit", [512, "unlimited"])
def test_restores_only_exact_saved_scope_without_reusing_a_grant(
    h: Harness, tmp_path: Path, limit: OutputLimit
) -> None:
    saved = h.bg.model_copy(
        update={"profile": "alpha", "budget": Budget(calls="unlimited"), "max_tokens": limit}
    )
    state = h.tasks.coordinator.handle(h.pool, saved)
    assert state.resume and state.resume.projects == saved.projects
    db = tmp_path / "restore.db"
    h.tasks._store.backup(db)
    with TaskService(db) as service:
        handle = service.coordinator.handle
        assert handle(h.pool, Inspect(op="read")).status == "off"
        request = saved.model_copy(update={"revision": 1, "restore": True})
        for change in [{"budget": Budget()}, {"profile": "other"}, {"max_tokens": 4096}]:
            with pytest.raises(PlanConflict):
                handle(h.pool, request.model_copy(update=change))
        active = handle(h.pool, request)
        assert active.status == "ready" and active.background_revision == 1
        assert active.budget.calls == "unlimited" and not h.payloads
        with pytest.raises(PlanConflict):
            handle(h.pool, request)
        disabled = handle(h.pool, Disable(op="disable", revision=1))
        assert disabled.resume is None
        with pytest.raises(PlanConflict):
            handle(h.pool, request.model_copy(update={"revision": 2}))
