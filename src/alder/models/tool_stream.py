"""Decode bounded provider events. No invocation is possible before stream completion."""

import json
from dataclasses import dataclass

from pydantic import JsonValue

from alder.contracts.tool_calling import Decision, Object, ProtocolKind, ToolCall

from .local_chat import _is_thought_delta, _strip_thoughts


def _unique(pairs: list[tuple[str, JsonValue]]) -> Object:
    value = dict(pairs)
    if len(value) != len(pairs):
        raise ValueError("Duplicate key")
    return value


def obj(value: object) -> Object:
    if not isinstance(value, dict):
        raise TypeError("Expected object")
    return value


def parse_object(raw: str) -> Object:
    return obj(json.loads(raw, object_pairs_hook=_unique))


def _text(value: object) -> str:
    if not isinstance(value, str):
        raise TypeError("Expected string")
    return value


def _array(value: object) -> list[JsonValue]:
    if not isinstance(value, list):
        raise TypeError("Expected array")
    return value


def _chat_calls(message: Object) -> list[JsonValue]:
    calls = message.get("tool_calls")
    return [] if calls is None else _array(calls)


def _choice(frame: Object) -> Object:
    (choice,) = _array(frame["choices"])
    entry = obj(choice)
    if _index(entry.get("index", 0)) != 0:
        raise ValueError("Unexpected choice")
    return entry


class GeminiToolSignatures:
    """Opaque provider metadata for one turn, never part of tool arguments."""

    def __init__(self) -> None:
        self._by_id: dict[str, str] = {}

    def capture(self, frame: Object) -> None:
        message = obj(_choice(frame)["message"])
        for item in _chat_calls(message):
            call = obj(item)
            self.capture_call(_text(call["id"]), call)

    def capture_call(self, call_id: str, call: Object) -> None:
        extra = call.get("extra_content")
        if not isinstance(extra, dict) or not isinstance(extra.get("google"), dict):
            return
        signature = extra["google"].get("thought_signature")
        if signature is not None:
            token = _text(signature)
            if not token or not token.isascii() or not token.isprintable():
                raise ValueError("Invalid tool signature")
            if self._by_id.setdefault(call_id, token) != token:
                raise ValueError("Conflicting tool signature")

    def restore(self, messages: list[JsonValue]) -> None:
        # Only the specific signed calls get their signatures, including in parallel groups.
        for item in messages:
            message = obj(item)
            if message.get("role") != "assistant":
                continue
            for entry in _chat_calls(message):
                call = obj(entry)
                token = self._by_id.get(_text(call["id"]))
                if token is not None:
                    call["extra_content"] = {"google": {"thought_signature": token}}


def _decision(text: str, calls: list[ToolCall], reason: object, protocol: ProtocolKind) -> Decision:
    chat = protocol == ProtocolKind.CHAT
    if calls and reason == ("tool_calls" if chat else "tool_use"):
        return Decision(calls=tuple(calls))
    if not calls and reason in (("stop",) if chat else ("end_turn", "stop_sequence")):
        return Decision(text=_strip_thoughts(text))
    raise ValueError("Incomplete or conflicting finish reason")


def complete(frame: Object, protocol: ProtocolKind) -> Decision:
    calls: list[ToolCall] = []
    if protocol == ProtocolKind.CHAT:
        choice = _choice(frame)
        message = obj(choice["message"])
        if message.get("role") != "assistant" or message.get("function_call") is not None:
            raise ValueError("Unexpected message")
        content = message.get("content")
        for item in _chat_calls(message):
            call = obj(item)
            if call.get("type") != "function":
                raise ValueError("Unexpected tool type")
            function = obj(call["function"])
            calls.append(
                ToolCall(
                    call_id=_text(call["id"]),
                    name=_text(function["name"]),
                    arguments=parse_object(_text(function["arguments"])),
                )
            )
        return _decision(
            "" if content is None else _text(content), calls, choice["finish_reason"], protocol
        )
    if frame.get("role") != "assistant":
        raise ValueError("Unexpected role")
    texts: list[str] = []
    for item in _array(frame["content"]):
        block = obj(item)
        match block["type"]:
            case "tool_use":
                calls.append(
                    ToolCall(
                        call_id=_text(block["id"]),
                        name=_text(block["name"]),
                        arguments=obj(block["input"]),
                    )
                )
            case "text":
                texts.append(_text(block["text"]))
            case "thinking" | "redacted_thinking":
                continue
            case _:
                raise ValueError("Unknown content block")
    return _decision("".join(texts), calls, frame["stop_reason"], protocol)


@dataclass
class _Fragment:
    call_id: str
    name: str
    arguments: str = ""

    def call(self) -> ToolCall:
        return ToolCall(
            call_id=self.call_id, name=self.name, arguments=parse_object(self.arguments)
        )


def _index(value: object) -> int:
    if type(value) is not int or not 0 <= value < 128:
        raise ValueError("Invalid fragment index")
    return value


class ToolStream:
    def __init__(
        self, protocol: ProtocolKind, signatures: GeminiToolSignatures | None = None
    ) -> None:
        self.signatures = signatures
        self.thinking = ""
        self.protocol = protocol
        self.parts: dict[int, _Fragment] = {}
        self.unindexed = False
        self.text: list[str] = []
        self.reason: JsonValue = None
        self.finished = False
        self.started = False
        self.block: str | None = None
        self.index = 0
        self.stream_id: str | None = None

    def content_bytes(self, frame: Object) -> int:
        content: JsonValue
        if self.protocol == ProtocolKind.CHAT and frame.get("choices"):
            content = _choice(frame)["delta"]
        else:
            content = frame.get("delta", frame)
        return len(json.dumps(content, ensure_ascii=False, separators=(",", ":")).encode())

    def feed(self, frame: Object) -> None:
        self.thinking = ""
        if self.finished:
            if (
                self.protocol == ProtocolKind.CHAT
                and frame.get("choices") == []
                and "usage" in frame
            ):
                return
            raise ValueError("Data after end")
        if self.protocol == ProtocolKind.CHAT:
            self._chat(frame)
        else:
            self._messages(frame)

    def _chat(self, frame: Object) -> None:
        if "id" in frame:
            stream_id = _text(frame["id"])
            if self.stream_id is not None and self.stream_id != stream_id:
                raise ValueError("Mixed streams")
            self.stream_id = stream_id
        choice = _choice(frame)
        delta = obj(choice["delta"])
        if delta.get("role", "assistant") != "assistant" or delta.get("function_call") is not None:
            raise ValueError("Unexpected delta")
        reasoning = delta.get("reasoning_content") or delta.get("reasoning")
        if isinstance(reasoning, str):
            self.thinking = reasoning
        if delta.get("content") is not None:
            content = _text(delta["content"])
            if _is_thought_delta(delta):
                self.thinking += content
            else:
                self.text.append(content)
        for item in _chat_calls(delta):
            part = obj(item)
            fn = obj(part["function"])
            # Gemini's OpenAI bridge also emits whole, signed calls without an
            # index. Never guess which earlier fragment a partial call belongs to.
            if self.signatures is not None and "index" not in part:
                if (self.parts and not self.unindexed) or part.get("type") != "function":
                    raise ValueError("Ambiguous unindexed tool call")
                self.unindexed = True
                index = len(self.parts)
            else:
                if self.unindexed:
                    raise ValueError("Mixed indexed and unindexed calls")
                index = _index(part["index"])
            if index >= 8 or part.get("type") not in (None, "function"):
                raise ValueError("Invalid tool")
            if index not in self.parts:
                if index != len(self.parts):
                    raise ValueError("Missing call")
                self.parts[index] = _Fragment(_text(part["id"]), _text(fn["name"]))
            fragment = self.parts[index]
            if part.get("id") not in (None, fragment.call_id) or fn.get("name") not in (
                None,
                fragment.name,
            ):
                raise ValueError("Conflicting call")
            fragment.arguments += _text(fn.get("arguments", ""))
            if self.signatures is not None:
                self.signatures.capture_call(fragment.call_id, part)
        self.reason = choice.get("finish_reason")
        self.finished = self.reason is not None

    def _messages(self, event: Object) -> None:
        kind = event["type"]
        if kind == "ping":
            return
        if not self.started:
            if kind != "message_start" or obj(event["message"]).get("role") != "assistant":
                raise ValueError("Expected assistant message")
            self.started = True
            return
        if kind == "message_stop" and self.reason is not None:
            self.finished = True
            return
        if self.reason is not None:
            raise ValueError("Conflicting finish")
        if kind == "message_delta" and self.block is None:
            self.reason = _text(obj(event["delta"])["stop_reason"])
            return
        if _index(event["index"]) != self.index:
            raise ValueError("Invalid block order")
        if kind == "content_block_start" and self.block is None:
            block = obj(event["content_block"])
            self.block = _text(block["type"])
            if self.block == "tool_use" and block["input"] == {}:
                self.parts[self.index] = _Fragment(_text(block["id"]), _text(block["name"]))
            elif self.block == "text":
                self.text.append(_text(block["text"]))
            elif self.block not in ("thinking", "redacted_thinking"):
                raise ValueError("Unexpected block")
        elif kind == "content_block_delta" and self.block:
            delta = obj(event["delta"])
            if self.block == "tool_use" and delta["type"] == "input_json_delta":
                self.parts[self.index].arguments += _text(delta["partial_json"])
            elif self.block == "text" and delta["type"] == "text_delta":
                self.text.append(_text(delta["text"]))
            elif self.block == "thinking" and delta["type"] == "thinking_delta":
                self.thinking = _text(delta["thinking"])
            elif self.block != "thinking" or delta["type"] != "signature_delta":
                raise ValueError("Unexpected block delta")
        elif kind == "content_block_stop" and self.block:
            if self.block == "tool_use" and not self.parts[self.index].arguments:
                self.parts[self.index].arguments = "{}"
            self.block = None
            self.index += 1
        else:
            raise ValueError("Invalid stream order")

    def finish(self) -> Decision:
        if not self.finished:
            raise ValueError("Missing stream end")
        calls = [part.call() for part in self.parts.values()]
        reason = self.reason
        # Gemini can end a tool stream with a separate 'stop' delta. Only
        # normalize after the complete argument objects have been validated.
        if (
            self.protocol == ProtocolKind.CHAT
            and self.signatures is not None
            and calls
            and reason == "stop"
        ):
            reason = "tool_calls"
        return _decision(
            "".join(self.text),
            calls,
            reason,
            self.protocol,
        )
