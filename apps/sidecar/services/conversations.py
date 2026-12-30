"""In-memory chat connection with opt-in, bounded workspace reads."""

from collections.abc import Callable
from dataclasses import dataclass, replace
from threading import Event, Lock
from time import monotonic, time_ns
from uuid import uuid4

from langchain_core.messages import BaseMessage

from alder.agent_loop.lookup import plan_lookup
from alder.agent_loop.workspace import Evidence, investigate
from alder.context.conversation import (
    MAX_HISTORY,
    Exchange,
    chat_context,
    one_shot_context,
    workspace_review_context,
)
from alder.context.window import WorkspaceContext, assemble, cost
from alder.contracts.coordinator import Mode
from alder.contracts.desk import DeskRequest, DeskResult, Review
from alder.contracts.memory import MemoryBinding, MemoryQuery, MemorySuggestions
from alder.contracts.model_options import (
    FileReference,
    ModelCatalog,
    ModelReceipt,
    ReplyTiming,
    Selection,
    output_reserve,
)
from alder.contracts.settings import ChatModelConfig, GeminiModel, LocalModel
from alder.models.local_chat import (
    CatalogDenied,
    CatalogLimited,
    LocalChat,
    ModelUnavailable,
    PartialAnswer,
    StreamCancelled,
)
from alder.storage.history import PlanConflict
from apps.sidecar.schemas.conversations import (
    Answer,
    Connected,
    Disconnected,
    ProjectPanel,
    SendMessage,
)

from .coordinator import SelectionInvalid, SessionExpired, check_receipt
from .desk import AutoAccess
from .project_chat import run_project_chat, supports_tools
from .tasks import Conflict, TaskService

__all__ = ["CatalogDenied", "CatalogLimited", "Conversations", "ModelUnavailable", "SessionExpired"]

MAX_CONVERSATIONS = 64
_GEMINI_WORKSPACE_OUTPUT = 8192


def _investigate(
    access: AutoAccess,
    question: str,
    model: LocalChat,
    review: Review,
    selection: Selection | None,
) -> Evidence:
    # Keep the selected destination without inheriting priority billing.
    choice = Selection(revision=selection.revision, model=review.model) if selection else None
    planner = LocalChat(server=model.server, timeout_seconds=7)

    def decide(messages: list[BaseMessage]) -> str:
        access.check()
        try:
            return planner.complete(messages, choice)[0]
        except ModelUnavailable:
            # Incomplete or invalid tool decisions never become the final answer.
            return ""

    try:
        return investigate(
            question,
            [e.relpath for e in access.lease.entries],
            access.lookup,
            decide,
            budget=min(18000, 48500 - cost(question)),
        )
    finally:
        planner.close()


@dataclass(frozen=True)
class Conversation:
    turn: int
    history: tuple[Exchange, ...]
    binding: MemoryBinding | None = None
    epoch: int | None = None
    expires: float = 0
    work_turn: bool = False
    managed: bool = False
    claimed: bool = False
    selection: Selection | None = None
    timing: ReplyTiming | None = None
    receipt: ModelReceipt | None = None


class Conversations:
    def __init__(self) -> None:
        self._session: str | None = None
        self._model: LocalChat | None = None
        self._chats: dict[str, Conversation] = {}
        self._lock = Lock()
        self._catalog: ModelCatalog | None = None
        self._running: dict[str, Event] = {}
        self._expires = 0.0

    def destination(self, session: str | None) -> ChatModelConfig:
        model = self._model
        if not model or session != self._session:
            raise SessionExpired
        return model.server

    def resolve(self, session: str, choice: Selection) -> LocalChat:
        with self._lock:
            if session != self._session or not self._model:
                raise SessionExpired
            self._validate_selection(choice)
            return self._model

    def catalog_choice(self, session: str, mode: Mode) -> Selection:
        with self._lock:
            server = self.destination(session)
            if (mode.provider, mode.endpoint) != (server.provider, server.endpoint):
                raise SessionExpired
            if not self._catalog:
                raise SelectionInvalid
            return Selection(revision=self._catalog.revision, model=mode.model, effort=mode.effort)

    def discover(self, session: str, *, renew: str | None = None) -> ModelCatalog:
        model = self._model
        if not model or session != self._session:
            raise SessionExpired
        try:
            catalog = model.discover(session)
        except CatalogDenied:
            if session == self._session:
                self._catalog = None
            raise
        with self._lock:
            if session != self._session:
                raise SessionExpired
            # Only the same session and a freshly revalidated, identical catalog
            # may keep the revision pinned by a running background workflow.
            if (
                renew
                and self._catalog
                and self._catalog.revision == renew
                and catalog.models == self._catalog.models
            ):
                catalog = catalog.model_copy(update={"revision": renew})
            self._catalog = catalog
            self._expires = monotonic() + catalog.ttl
        return catalog

    def _validate_selection(self, choice: Selection) -> None:
        catalog = self._catalog
        if not catalog or choice.revision != catalog.revision or monotonic() >= self._expires:
            raise SelectionInvalid
        entry = next((item for item in catalog.models if item.model == choice.model), None)
        if (
            entry is None
            or (choice.fast and not entry.fast)
            or (choice.effort and choice.effort not in entry.efforts)
        ):
            raise SelectionInvalid

    def suggest(self, query: MemoryQuery, tasks: TaskService) -> MemorySuggestions:
        memory = tasks.memory
        if query.demo_text is not None:
            scope = MemoryBinding(
                project_id=query.project_id,
                station_id=query.station_id,
                revision=query.revision,
                mode="rules",
            )
            return memory.suggest(
                query, query.demo_text, scope, memory.authorize(scope), lambda: True
            )
        key = query.conversation_id
        with self._lock:
            chat = self._chats.get(key)
            model = self._model
            if (
                not model
                or not chat
                or not chat.binding
                or self._session != query.session
                or chat.turn != query.turn
                or chat.claimed
                or chat.binding.project_id != query.project_id
                or chat.binding.station_id != query.station_id
                or chat.binding.revision != query.revision
            ):
                raise PlanConflict
            binding = chat.binding
            chat = replace(chat, claimed=True)
            self._chats[key] = chat

        def valid() -> bool:
            return (
                self._session == query.session
                and self._chats.get(key) is chat
                and monotonic() < chat.expires
            )

        return memory.suggest(
            query,
            chat.history[-1].question,
            binding,
            chat.epoch,
            valid,
            model.server.model_copy(update={"model": chat.selection.model})
            if chat.selection
            else model.server,
        )

    def disconnect(self) -> Disconnected:
        with self._lock:
            for flag in self._running.values():
                flag.set()
            self._chats.clear()
            self._catalog = None
            self._session = None
        if self._model is not None:
            self._model.close()
            self._model = None
        return Disconnected()

    def connect(self, config: ChatModelConfig, *, restore: bool = False) -> Connected:
        self.disconnect()
        model = LocalChat(server=config)
        try:
            if not restore:
                model.test_connection()
        except Exception:
            model.close()
            raise
        self._model = model
        self._session = uuid4().hex
        return Connected(session=self._session)

    def send(
        self,
        message: SendMessage,
        tasks: TaskService | None = None,
        on_delta: Callable[[str], None] | None = None,
        on_thinking: Callable[[str], None] | None = None,
        on_step: Callable[[str], None] | None = None,
    ) -> Answer:
        with self._lock:
            if message.session != self._session or not self._model:
                raise SessionExpired
            key = message.conversation_id
            if key in self._running:
                raise Conflict
            stop = Event()
            self._running[key] = stop
        try:
            return self._send(
                message,
                tasks,
                stop,
                on_delta=on_delta,
                on_thinking=on_thinking,
                on_step=on_step,
            )
        finally:
            with self._lock:
                self._running.pop(key, None)

    def lookup(self, q: DeskRequest, tasks: TaskService) -> DeskResult:
        model = self._model
        if not model or self._session != q.session or q.model != model.server.model or not q.prompt:
            raise Conflict
        tasks.desk.check_grant(q)
        planner = LocalChat(server=model.server, timeout_seconds=8)
        try:
            plan = plan_lookup(q.prompt, planner.answer)
        except (ModelUnavailable, ValueError) as exc:
            raise Conflict from exc
        finally:
            planner.close()
        if self._session != q.session:
            raise Conflict
        return tasks.desk.action(
            DeskRequest(op="lookup", request=q.request, project=q.project, grant=q.grant, plan=plan)
        )

    def forget(self, key: str) -> None:
        with self._lock:
            if flag := self._running.get(key):
                flag.set()
            self._chats.pop(key, None)

    def cancel(self, session: str, key: str) -> None:
        with self._lock:
            if session != self._session:
                raise Conflict
            if flag := self._running.get(key):
                flag.set()
            self._chats.pop(key, None)

    def _send(
        self,
        message: SendMessage,
        tasks: TaskService | None,
        stop: Event,
        *,
        on_delta: Callable[[str], None] | None = None,
        on_thinking: Callable[[str], None] | None = None,
        on_step: Callable[[str], None] | None = None,
    ) -> Answer:
        model = self._model
        if model is None or self._session != message.session:
            raise SessionExpired
        key = message.conversation_id
        review = message.review
        if review:
            destination = review.endpoint
            if isinstance(model.server, LocalModel):
                destination = LocalModel(endpoint=review.endpoint, model=review.model).endpoint
            if (
                review.model
                != (message.selection.model if message.selection else model.server.model)
                or destination != model.server.endpoint
            ):
                raise SelectionInvalid
        if review and review.project and not tasks:
            raise Conflict
        if tasks:
            tasks.coordinator.conversation(self, message)
        elif message.chat_revision is not None:
            raise SelectionInvalid
        if message.one_shot:
            # Editorial suggestions never read or advance a conversation, even on ID reuse.
            context = (
                workspace_review_context(message.text)
                if message.workspace_review
                else one_shot_context(message.text)
            )
            if review and tasks:
                context = assemble(message.text, review, tasks.desk.verify(review)).messages
            text = model.answer(context)
            if stop.is_set() or self._session != message.session:
                raise Conflict
            if review and tasks:
                tasks.desk.verify(review)
            return Answer(conversation_id=key, turn=1, text=text)
        with self._lock:
            # A managed client can rebuild its own bounded context after LRU eviction.
            chat = self._chats.get(key, Conversation(message.turn - 1 if message.review else 0, ()))
        if chat.history and chat.managed != bool(review):
            raise Conflict
        if chat.history and (message.memory is None) != (chat.binding is None):
            raise SessionExpired
        if (
            chat.binding
            and message.memory
            and (
                chat.binding.project_id != message.memory.project_id
                or chat.binding.station_id != message.memory.station_id
            )
        ):
            raise SessionExpired
        timing = chat.timing
        receipt = chat.receipt
        panel: ProjectPanel | None = None
        approval = None
        if review and review.work:
            if not tasks or message.turn != chat.turn + 1:
                raise Conflict
            approval = tasks.work.context.take(message)
        if message.turn == chat.turn and chat.work_turn:
            raise Conflict
        if message.turn == chat.turn and review and review.project_tools:
            raise Conflict
        if message.selection:
            self._validate_selection(message.selection)
        if message.turn == chat.turn and chat.selection != message.selection:
            raise SelectionInvalid
        if message.request_id:
            if not tasks:
                raise Conflict
            prior = tasks.reserve(
                key,
                message.request_id,
                message.text,
                message.turn,
                allow_new=message.turn == chat.turn + 1,
            )
            if prior and prior.answer:
                if (prior.receipt is not None) != (message.selection is not None) or (
                    message.selection
                    and (message.turn != chat.turn or chat.selection != message.selection)
                ):
                    raise SelectionInvalid
                return Answer(
                    conversation_id=key,
                    turn=message.turn,
                    text=prior.answer,
                    receipt=prior.receipt,
                    timing=prior.timing,
                )
        if message.turn == chat.turn and chat.history and chat.history[-1].question == message.text:
            text = chat.history[-1].answer
        elif message.turn == chat.turn + 1:
            epoch = tasks.memory.authorize(message.memory) if message.memory and tasks else None
            # Invalidate a pending suggestion as soon as the next turn starts.
            with self._lock:
                if stop.is_set():
                    raise Conflict
                if key not in self._chats and len(self._chats) >= MAX_CONVERSATIONS:
                    victim = next((k for k in self._chats if k not in self._running), None)
                    if victim is None:
                        raise Conflict
                    del self._chats[victim]
                self._chats.pop(key, None)
                self._chats[key] = replace(chat, claimed=True)
            started = monotonic()
            try:
                tool_input = None
                use_tools = bool(
                    review
                    and review.project_tools
                    and supports_tools(model, review.model, message.selection)
                )
                truncated = False
                truncated_in_thought = False
                omitted = 0
                access: AutoAccess | None = None
                auto_partial: bool | None = None
                auto_sources: tuple[FileReference, ...] = ()
                # Preserve an explicit provider default separately from the legacy fallback.
                workspace_limit = (
                    _GEMINI_WORKSPACE_OUTPUT
                    if review and review.auto_grant and isinstance(model.server, GeminiModel)
                    else None
                )
                effective_limit = (
                    message.max_tokens if message.max_tokens is not None else workspace_limit
                )
                if review:
                    workspace: WorkspaceContext | None = None
                    quotes = tasks.desk.verify(review) if tasks else ()
                    if review.auto_grant and tasks and not review.project_tools:
                        if on_step is not None:
                            on_step("workspace_search")
                        access = tasks.desk.automatic(
                            review,
                            message.session,
                            lambda: stop.is_set() or self._session != message.session,
                        )
                        evidence = _investigate(
                            access, message.text, model, review, message.selection
                        )
                        quotes = evidence.files
                        auto_partial = (
                            evidence.partial or access.lease.partial or bool(access.lease.skipped)
                        )
                        workspace = {
                            "notes": access.notes,
                            "paths": evidence.paths,
                            "partial": auto_partial,
                        }
                        auto_sources = tuple(
                            FileReference(path=s.path, first=s.first, last=s.last) for s in quotes
                        )
                    window = assemble(
                        message.text,
                        review,
                        quotes,
                        workspace=workspace,
                        work=tasks.work.context.verify(approval) if tasks and approval else None,
                        output=output_reserve(effective_limit or 4096),
                        tools=8192 if use_tools else 0,
                    )
                    context = window.messages
                    omitted = window.omitted
                else:
                    context = chat_context(chat.history, message.text)
                if stop.is_set():
                    raise Conflict
                if access:
                    access.check()
                if use_tools and tasks and review:
                    effective_limit = effective_limit or 4096
                    result = run_project_chat(
                        tasks,
                        model,
                        message,
                        review,
                        context,
                        effective_limit,
                        stop,
                        lambda: self._session != message.session,
                        on_step,
                        on_delta,
                        on_thinking,
                    )
                    text, receipt, panel = result.text, result.receipt, result.panel
                    tool_input = result.input_bytes
                    access = result.reads.access
                    if access:
                        auto_sources = tuple(result.reads.sources)
                        auto_partial = result.reads.partial
                elif approval and tasks:
                    # Only a validated live frame may leave this private, one-use turn.
                    source = tasks.work.context
                    approved = approval
                    verified = False

                    def validate_frame(partial: ModelReceipt | None) -> None:
                        nonlocal verified
                        check_receipt(partial, approved.request.target.selection)
                        verified = True

                    def deliver(callback: Callable[[str], None] | None, delta: str) -> None:
                        if not verified or callback is None:
                            return
                        if stop.is_set() or self._session != message.session:
                            raise StreamCancelled
                        source.check_live(approved)
                        callback(delta)

                    text, receipt = model.stream_complete(
                        context,
                        message.selection,
                        output_limit=effective_limit,
                        stop=stop,
                        on_delta=lambda delta: deliver(on_delta, delta),
                        on_thinking=lambda delta: deliver(on_thinking, delta),
                        on_step=lambda kind: deliver(on_step, kind),
                        validate_frame=validate_frame,
                        allow_thought_retry=False,
                    )
                elif on_delta is not None:
                    text, receipt = model.stream_complete(
                        context,
                        message.selection,
                        output_limit=effective_limit,
                        on_delta=on_delta,
                        on_thinking=on_thinking,
                        on_step=on_step,
                        stop=stop,
                    )
                elif effective_limit:
                    text, receipt = model.complete(
                        context, message.selection, output_limit=effective_limit
                    )
                elif message.selection:
                    text, receipt = model.complete(context, message.selection)
                else:
                    text, receipt = model.answer(context), None
            except StreamCancelled:
                if not chat.turn:
                    with self._lock:
                        self._chats.pop(key, None)
                raise Conflict from None
            except PartialAnswer as partial:
                if approval:
                    raise Conflict from None
                text, receipt, truncated, truncated_in_thought = (
                    partial.text,
                    partial.receipt,
                    True,
                    partial.in_thought,
                )
            except Exception:
                if not chat.turn:
                    with self._lock:
                        self._chats.pop(key, None)
                raise
            if review and tasks:
                if access:
                    access.check()
                if approval and message.selection:
                    check_receipt(receipt, message.selection)
                    tasks.work.context.verify(approval)
                tasks.desk.verify(review, consume=True)
                if receipt:
                    receipt = receipt.model_copy(
                        update={"history_turns": len(review.recent) - omitted}
                    )
            timing = ReplyTiming(
                auto_sources=auto_sources,
                auto_partial=auto_partial,
                epoch=review.epoch if review else None,
                input_estimate=tool_input or sum(cost(m.text) for m in context),
                output_estimate=cost(text),
                max_tokens=effective_limit
                or (
                    4096
                    if message.selection and message.selection.effort not in (None, "off")
                    else 1024
                ),
                truncated=truncated,
                truncated_in_thought=truncated_in_thought,
                omitted=omitted,
                endpoint=review.endpoint if review else None,
                model=review.model if review else None,
                reusable=bool(
                    review
                    and not (
                        (review.auto_grant and not panel)
                        or review.private_turn
                        or review.notes
                        or review.sources
                        or (panel and (panel.calls or panel.stop != "answer"))
                    )
                ),
                completed_at_ms=time_ns() // 1_000_000,
                elapsed_ms=round((monotonic() - started) * 1000),
            )
            # Managed history is reconstructed from the reviewed window. Keep only the
            # current question for a single-use memory suggestion, never the source excerpts.
            history = (
                (Exchange(message.text, text),)
                if review
                else (*chat.history, Exchange(message.text, text))[-MAX_HISTORY:]
            )
            with self._lock:
                if stop.is_set() or self._session != message.session:
                    raise Conflict
                self._chats[key] = Conversation(
                    message.turn,
                    history,
                    message.memory,
                    epoch,
                    monotonic() + 60,
                    managed=bool(review),
                    claimed=approval is not None,
                    work_turn=approval is not None,
                    selection=message.selection,
                    timing=timing,
                    receipt=receipt,
                )
        else:
            raise SessionExpired
        if message.request_id and tasks:
            tasks.finish(key, message.request_id, text, receipt, timing)
        return Answer(
            conversation_id=key,
            turn=message.turn,
            text=text,
            receipt=receipt,
            timing=timing,
            panel=panel,
        )
