"""Read-only suggestions for a single live user turn or a rules-only demo."""

from collections.abc import Callable
from threading import RLock
from time import monotonic

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import ValidationError

from alder.contracts.memory import Engine, MemoryBinding, MemoryQuery, MemorySuggestions, Topic
from alder.contracts.projects import ProjectRecord, ProjectRef
from alder.contracts.settings import ChatModelConfig
from alder.memory import extractor
from alder.memory.policy import TOPICS, eligible, rules
from alder.memory.resolver import resolve
from alder.models.local_chat import LocalChat, ModelUnavailable
from alder.storage.history import PlanConflict


class MemoryService:
    def __init__(
        self,
        lock: RLock,
        lookup: Callable[[ProjectRef], ProjectRecord],
        enabled: Callable[[], bool],
        revision: Callable[[], int] = lambda: 0,
    ) -> None:
        self.lock = lock
        self.lookup = lookup
        self.enabled = enabled
        self.revision = revision
        self.generation = 0

    @property
    def epoch(self) -> int:
        return self.revision() + self.generation

    def revoke(self) -> None:
        with self.lock:
            self.generation += 1

    def authorize(self, binding: MemoryBinding) -> int | None:
        with self.lock:
            if not self.enabled():
                return None
            try:
                self.lookup(binding)
            except PlanConflict:
                return None
            return self.epoch

    def suggest(
        self,
        query: MemoryQuery,
        text: str,
        binding: MemoryBinding,
        epoch: int | None,
        valid: Callable[[], bool],
        server: ChatModelConfig | None = None,
    ) -> MemorySuggestions:
        def snapshot() -> ProjectRecord:
            with self.lock:
                if (
                    epoch != self.epoch
                    or not self.enabled()
                    or not valid()
                    or binding.project_id != query.project_id
                    or binding.station_id != query.station_id
                    or binding.revision != query.revision
                ):
                    raise PlanConflict
                return self.lookup(query)

        project = snapshot()
        current: dict[Topic, str | None] = {
            "objective": project.profile.objective,
            "background": project.profile.background,
            "guide": project.profile.guide,
        }
        engine: Engine = "rules"
        annotations = ()

        def permitted(value: str) -> bool:
            key = server.api_key if server else None
            return eligible(value) and not (key and key.get_secret_value() in value)

        if permitted(text):
            if binding.mode == "rules":
                annotations = rules(text)
            else:
                if not server or not query.session or query.demo_text is not None:
                    raise PlanConflict
                priors: dict[str, tuple[Topic, str]] = {}
                if binding.mode == "compare":
                    for index, field in enumerate(TOPICS, 1):
                        value = current[field]
                        if value and permitted(value):
                            priors[f"p{index}"] = (field, value)
                model = LocalChat(server=server, timeout_seconds=8)
                start = monotonic()
                try:
                    reply = model.answer(
                        [
                            SystemMessage(content=extractor.PROMPT),
                            HumanMessage(content=extractor.payload(text, priors)),
                        ]
                    )
                    annotations = extractor.verified(reply, text, priors)
                    engine = "model"
                except (ModelUnavailable, ValidationError):
                    engine = "fallback"
                    annotations = rules(text)
                finally:
                    model.close()
                if monotonic() - start > 10:
                    raise PlanConflict
        if snapshot() != project:
            raise PlanConflict
        return MemorySuggestions(
            project_id=query.project_id,
            station_id=query.station_id,
            revision=query.revision,
            request_id=query.request_id,
            engine=engine,
            items=resolve(annotations, current),
        )
