"""Ephemeral checkpoint scope. Persistent thread ownership belongs to the M4 service."""

from dataclasses import dataclass, field
from uuid import uuid4

from langgraph.checkpoint.memory import InMemorySaver


@dataclass(frozen=True)
class MemoryCheckpoints:
    thread_id: str = field(default_factory=lambda: uuid4().hex)
    saver: InMemorySaver = field(default_factory=InMemorySaver)
