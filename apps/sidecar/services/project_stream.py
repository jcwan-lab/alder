"""Live display of a native decision, separate from authorization to execute calls."""

from collections.abc import Callable
from typing import Literal

from alder.contracts.tool_calling import Binding, Decision, Object, ProtocolKind
from alder.models.local_chat import (
    ModelUnavailable,
    _has_control_chars,
    _ThoughtFilter,
    safe_prefix,
)
from alder.models.tool_stream import GeminiToolSignatures, ToolStream


class ProjectStream(ToolStream):
    def __init__(
        self,
        protocol: ProtocolKind,
        signatures: GeminiToolSignatures | None,
        secret: str | None,
        check: Callable[[], Binding | None],
        answer: Callable[[str], None] | None,
        thinking: Callable[[str], None] | None,
        step: Callable[[str], None] | None,
    ) -> None:
        super().__init__(protocol, signatures)
        self.secret = secret
        self.check = check
        self.answer = answer
        self.thought = thinking
        self.step = step
        self.filter = _ThoughtFilter()
        self.pending = {"thinking": "", "answering": ""}
        self.stage = ""
        self.shown = False
        self.length = 0
        self.thinking_length = 0

    def _emit(
        self, stage: Literal["thinking", "answering"], text: str, *, final: bool = False
    ) -> None:
        # Hold a possible credential prefix across arbitrary chunk boundaries.
        chunk = self.pending[stage] + text
        if not chunk:
            return
        if stage == "thinking":
            self.thinking_length += len(text)
            if self.thinking_length > 24576:
                return
        if _has_control_chars(chunk):
            raise ModelUnavailable
        safe = safe_prefix(chunk, self.secret)
        end = len(chunk) if final else safe
        self.pending[stage] = chunk[end:]
        visible = chunk[:end]
        if visible:
            self.check()
            if self.step and self.stage != stage:
                self.step(stage)
            self.stage = stage
            callback = self.answer if stage == "answering" else self.thought
            if callback:
                callback(visible)
                self.shown = True

    def feed(self, frame: Object) -> None:
        before = len(self.text)
        super().feed(frame)
        if self.parts:
            # A tool-use preamble is provisional. Never concatenate it with a later answer.
            if self.shown and self.step:
                self.step("reset")
                self.shown = False
            return
        if self.thinking:
            self._emit("thinking", self.thinking)
        if len(self.text) > before:
            visible, thinking = self.filter.feed(self.text[-1])
            self.length += len(visible)
            if self.length > 24576:
                raise ModelUnavailable
            self._emit("thinking", thinking)
            self._emit("answering", visible)

    def finish(self) -> Decision:
        reply = super().finish()
        if self.secret and self.secret in reply.model_dump_json():
            raise ModelUnavailable
        if reply.text is not None:
            visible, thinking = self.filter.flush()
            self._emit("thinking", thinking, final=True)
            self._emit("answering", visible, final=True)
        return reply
