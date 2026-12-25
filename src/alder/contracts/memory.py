"""A model labels source text. Only the separate preview/decision protocol can write."""

from typing import Literal, Self

from pydantic import Field, model_validator

from .base import Contract, Positive
from .projects import MemoryText, ProjectRef
from .tasks import Key

type Topic = Literal["objective", "background", "guide"]
type Change = Literal["new", "supplement", "conflict", "unknown"]
type Engine = Literal["rules", "model", "fallback"]


class MemoryBinding(ProjectRef):
    mode: Literal["rules", "model", "compare"]


class MemoryQuery(ProjectRef):
    request_id: Key
    conversation_id: Key
    session: Key | None = None
    turn: Positive | None = Field(None, le=1_000_000)
    demo_text: str | None = Field(None, min_length=1, max_length=500)

    @model_validator(mode="after")
    def source(self) -> Self:
        if (self.session is None) != (self.turn is None) or (self.session is None) != (
            self.demo_text is not None
        ):
            raise ValueError("Expected one live turn or a rules-only demo")
        return self


class Annotation(Contract):
    field: Topic
    quote: MemoryText
    intent: Literal["lasting", "once", "unsure"]
    relation: Change | Literal["duplicate"]
    prior_ref: Literal["p1", "p2", "p3"] | None


class Extraction(Contract):
    items: tuple[Annotation, ...] = Field(max_length=3)


class Proposal(Contract):
    field: Topic
    quote: MemoryText
    previous: str | None = Field(max_length=500)
    value: str = Field(min_length=1, max_length=1002)
    relation: Change


class MemorySuggestions(ProjectRef):
    request_id: Key
    engine: Engine
    items: tuple[Proposal, ...] = Field(max_length=3)
