"""Text-only LangChain adapter for local and authorized cloud chat."""

import json
import re
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass
from threading import Event
from typing import Any, Literal
from uuid import uuid4

import httpx
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langsmith import tracing_context
from pydantic import BaseModel, Field, PrivateAttr, ValidationError

from alder.contracts.model_options import (
    ModelCatalog,
    ModelEntry,
    ModelReceipt,
    OutputLimit,
    Selection,
    Tier,
)
from alder.contracts.settings import (
    ChatModelConfig,
    ClaudeModel,
    GeminiModel,
    LocalModel,
    OpenAIModel,
)

from .catalog import GEMINI_4_EFFORTS, RemoteList, RemoteModel, capability, request_options

_MAX_RESPONSE_BYTES = 128 * 1024
_MAX_ANSWER_CHARS = 24576
_MIN_OUTPUT_TOKENS = 256
_MAX_OUTPUT_TOKENS = 16384
_ROLES = {"system": "system", "human": "user", "ai": "assistant"}
_THOUGHT_BLOCK_RE = re.compile(r"<(thought|think)>.*?</\1>\s*", re.DOTALL | re.IGNORECASE)
_OPEN_THOUGHT_TAGS = ("<thought>", "<think>")
_CLOSE_THOUGHT_TAGS = ("</thought>", "</think>")


def _strip_thoughts(text: str) -> str:
    cleaned = _THOUGHT_BLOCK_RE.sub("", text)
    lower = cleaned.lower()
    for tag in _OPEN_THOUGHT_TAGS:
        idx = lower.find(tag)
        if idx != -1:
            cleaned = cleaned[:idx]
            lower = cleaned.lower()
    return cleaned


def safe_prefix(chunk: str, secret: str | None) -> int:
    """Return the length safe to emit, retaining a possible split credential."""
    if not secret:
        return len(chunk)
    if secret in chunk:
        raise ModelUnavailable
    for n in range(min(len(chunk), len(secret) - 1), 0, -1):
        if chunk.endswith(secret[:n]):
            return len(chunk) - n
    return len(chunk)


class _ThoughtFilter:
    """Streaming filter that separates <thought>...</thought> and <think>...</think> blocks."""

    def __init__(self) -> None:
        self._buf = ""
        self._closing: str | None = None
        self.saw_thought = False

    def feed(self, text: str) -> tuple[str, str]:
        if not text:
            return "", ""
        self._buf += text
        visible: list[str] = []
        thoughts: list[str] = []
        while self._buf:
            lower = self._buf.lower()
            if self._closing is not None:
                end = lower.find(self._closing)
                if end != -1:
                    if end > 0:
                        thoughts.append(self._buf[:end])
                    self._buf = self._buf[end + len(self._closing) :].lstrip("\r\n")
                    self._closing = None
                    continue
                keep = len(self._closing) - 1
                if len(self._buf) > keep:
                    thoughts.append(self._buf[:-keep])
                    self._buf = self._buf[-keep:]
                break
            found_idx = -1
            found_tag = ""
            for tag in _OPEN_THOUGHT_TAGS:
                idx = lower.find(tag)
                if idx != -1 and (found_idx == -1 or idx < found_idx):
                    found_idx = idx
                    found_tag = tag
            if found_idx != -1:
                if found_idx > 0:
                    visible.append(self._buf[:found_idx])
                self._buf = self._buf[found_idx + len(found_tag) :]
                self._closing = "</thought>" if found_tag == "<thought>" else "</think>"
                self.saw_thought = True
                continue
            hold = 0
            for tag in _OPEN_THOUGHT_TAGS:
                max_prefix = min(len(self._buf), len(tag) - 1)
                for n in range(max_prefix, 0, -1):
                    if lower.endswith(tag[:n]):
                        hold = max(hold, n)
                        break
            if hold:
                if len(self._buf) > hold:
                    visible.append(self._buf[:-hold])
                    self._buf = self._buf[-hold:]
                break
            visible.append(self._buf)
            self._buf = ""
        return "".join(visible), "".join(thoughts)

    def flush(self) -> tuple[str, str]:
        rest = self._buf
        self._buf = ""
        if self._closing is not None:
            return "", rest
        return rest, ""


def _is_thought_delta(delta: dict[str, object]) -> bool:
    if delta.get("thought") is True:
        return True
    extra = delta.get("extra_content")
    if isinstance(extra, dict):
        google = extra.get("google")
        if isinstance(google, dict) and google.get("thought") is True:
            return True
    return False


class ModelUnavailable(Exception):
    """Safe boundary for transport failures and incompatible responses."""


class ModelRequestFailed(ModelUnavailable):
    """Transport diagnostics without URLs, headers or response bodies."""

    def __init__(self, status: int | None = None, *, timed_out: bool = False) -> None:
        super().__init__()
        self.status = status
        self.timed_out = timed_out


class StreamCancelled(ModelUnavailable):
    """Caller cancelled an in-flight streaming generation."""


class PartialAnswer(ModelUnavailable):
    """Only an interactive chat may display a partial generation."""

    def __init__(
        self, text: str, receipt: ModelReceipt | None, *, in_thought: bool = False
    ) -> None:
        super().__init__()
        self.text = text
        self.receipt = receipt
        self.in_thought = in_thought


class CatalogDenied(ModelUnavailable):
    """Credentials are invalid or model listing is forbidden."""


class CatalogLimited(ModelUnavailable):
    """The provider rejected discovery due to rate limits."""


class _Message(BaseModel):
    role: Literal["assistant"]
    content: str = Field(min_length=1, max_length=131072, pattern=r"\S")
    tool_calls: list[object] | None = Field(default=None, max_length=0)
    function_call: None = None


class _Choice(BaseModel):
    message: _Message
    finish_reason: Literal["stop", "length"]


class _Completion(BaseModel):
    model: str | None = None
    service_tier: str | None = None
    choices: list[_Choice] = Field(min_length=1, max_length=1)


class _ClaudeBlock(BaseModel):
    type: Literal["text", "thinking", "redacted_thinking"]
    text: str | None = None


class _ClaudeUsage(BaseModel):
    speed: str | None = None


class _ClaudeMessage(BaseModel):
    role: Literal["assistant"]
    stop_reason: Literal["end_turn", "stop_sequence", "max_tokens"]
    content: list[_ClaudeBlock] = Field(min_length=1, max_length=128)
    usage: _ClaudeUsage | None = None
    model: str | None = None

    def completion(self) -> _Completion:
        text = "".join(block.text or "" for block in self.content if block.type == "text")
        return _Completion(
            model=self.model,
            service_tier=self.usage.speed if self.usage else None,
            choices=[
                _Choice(
                    message=_Message(role="assistant", content=text),
                    finish_reason="length" if self.stop_reason == "max_tokens" else "stop",
                )
            ],
        )


def _has_control_chars(text: str) -> bool:
    return any(ord(c) < 32 and c not in "\r\n\t" for c in text)


def _history_turns(messages: list[BaseMessage]) -> int:
    non_system = [m for m in messages if m.type != "system"]
    return max(0, (len(non_system) - 1) // 2)


@dataclass(frozen=True)
class ToolFrame:
    raw: str
    streamed: bool


class LocalChat(BaseChatModel):
    server: ChatModelConfig
    timeout_seconds: int = Field(default=40, ge=1, le=40)
    cache: bool = False
    _claude_limits: dict[str, int] = PrivateAttr(default_factory=dict)
    _client: httpx.Client | None = PrivateAttr(default=None)

    def _http_client(self) -> httpx.Client:
        if self._client is None or self._client.is_closed:
            self._client = httpx.Client(
                trust_env=False,
                follow_redirects=False,
                timeout=httpx.Timeout(self.timeout_seconds, connect=3),
            )
        return self._client

    def close(self) -> None:
        if self._client is not None and not self._client.is_closed:
            self._client.close()
        self._client = None

    @property
    def _llm_type(self) -> str:
        return (
            "alder-local-chat"
            if isinstance(self.server, LocalModel)
            else f"alder-{self.server.provider.lower()}-chat"
        )

    def test_connection(self) -> None:
        self.answer([HumanMessage(content="Reply OK.")])

    def _headers(self) -> dict[str, str]:
        headers = {"Accept-Encoding": "identity"}
        key = self.server.api_key
        if isinstance(self.server, ClaudeModel):
            headers.update(
                {
                    "x-api-key": self.server.api_key.get_secret_value(),
                    "anthropic-version": "2023-06-01",
                }
            )
        elif key is not None:
            headers["Authorization"] = f"Bearer {key.get_secret_value()}"
        return headers

    def _request(
        self,
        method: str,
        path: str,
        *,
        payload: dict[str, object] | None = None,
        params: dict[str, str] | None = None,
    ) -> bytes:
        headers = self._headers()
        try:
            with self._http_client().stream(
                method,
                self.server.endpoint + path,
                params=params,
                json=payload,
                headers=headers,
                timeout=8 if method == "GET" else self.timeout_seconds,
            ) as response:
                if method == "GET":
                    if response.status_code in (401, 403):
                        raise CatalogDenied
                    if response.status_code == 429:
                        raise CatalogLimited
                if (
                    response.status_code != 200
                    or response.headers.get("content-encoding", "identity") != "identity"
                ):
                    raise ModelUnavailable
                body = bytearray()
                for chunk in response.iter_raw(chunk_size=8192):
                    if len(body) + len(chunk) > _MAX_RESPONSE_BYTES:
                        raise ModelUnavailable
                    body.extend(chunk)
                return bytes(body)
        except (httpx.HTTPError, OSError, ValueError):
            raise ModelUnavailable from None

    def discover(self, session: str) -> ModelCatalog:
        entries: dict[str, ModelEntry] = {}
        limits: dict[str, int] = {}
        claude = isinstance(self.server, ClaudeModel)
        params: dict[str, str] = {"limit": "100"} if claude else {}
        seen: set[str] = set()
        try:
            for _ in range(5):
                page = RemoteList.model_validate_json(
                    self._request("GET", "/models", params=params)
                )
                for remote in page.data:
                    entry = capability(self.server, remote)
                    if entry:
                        entries[entry.model] = entry
                        if claude and remote.max_tokens:
                            limits[entry.model] = remote.max_tokens
                    if len(entries) > 100:
                        raise ModelUnavailable
                cursor = page.last_id if claude and page.has_more else page.next_page_token
                if not cursor and not page.has_more:
                    self._claude_limits = limits
                    return ModelCatalog(
                        session=session, revision=uuid4().hex, models=tuple(entries.values())
                    )
                if (
                    not cursor
                    or cursor in seen
                    or len(cursor) > 512
                    or "://" in cursor
                    or (self.server.api_key and self.server.api_key.get_secret_value() in cursor)
                ):
                    raise ModelUnavailable
                seen.add(cursor)
                params = {"after_id": cursor, "limit": "100"} if claude else {"pageToken": cursor}
        except ValidationError:
            raise ModelUnavailable from None
        raise ModelUnavailable

    def _claude_max_tokens(self, model: str) -> int:
        # Messages requires max_tokens. Use the selected model's own advertised value.
        if model in self._claude_limits:
            return self._claude_limits[model]
        if not re.fullmatch(r"claude-[a-zA-Z0-9._-]+", model):
            raise ModelUnavailable
        try:
            remote = RemoteModel.model_validate_json(self._request("GET", f"/models/{model}"))
        except ValidationError:
            raise ModelUnavailable from None
        if remote.max_tokens is None:
            raise ModelUnavailable
        self._claude_limits[model] = remote.max_tokens
        return remote.max_tokens

    def _build_payload(
        self,
        messages: list[BaseMessage],
        *,
        choice: Selection | None = None,
        output_limit: OutputLimit | None = None,
        stream: bool = False,
    ) -> tuple[str, dict[str, object]]:
        turns: list[dict[str, str]] = []
        for message in messages:
            if message.type not in _ROLES or not isinstance(message.content, str):
                raise ModelUnavailable
            turns.append({"role": _ROLES[message.type], "content": message.content})
        payload: dict[str, object] = {
            "model": self.server.model,
            "messages": turns,
            "stream": stream,
        }
        if choice:
            payload.update(request_options(self.server, choice))
        if output_limit == "unlimited":
            if isinstance(self.server, ClaudeModel):
                payload["max_tokens"] = self._claude_max_tokens(
                    choice.model if choice else self.server.model
                )
        else:
            if output_limit is None:
                output_limit = 4096 if choice and choice.effort not in (None, "off") else 1024
            if type(output_limit) is not int or not 1 <= output_limit <= _MAX_OUTPUT_TOKENS:
                raise ModelUnavailable
            key = "max_completion_tokens" if isinstance(self.server, OpenAIModel) else "max_tokens"
            payload[key] = output_limit
        if isinstance(self.server, OpenAIModel):
            payload.setdefault("service_tier", "default")
            payload["store"] = False
        if isinstance(self.server, ClaudeModel):
            if turns and turns[0]["role"] == "system":
                payload["system"] = turns.pop(0)["content"]
            if not turns or any(turn["role"] == "system" for turn in turns):
                raise ModelUnavailable
            return "/messages", payload
        return "/chat/completions", payload

    async def tool_response(self, payload: dict[str, object]) -> str:
        async for frame in self.tool_frames(payload):
            if frame.streamed:
                raise ModelUnavailable
            return frame.raw
        raise ModelUnavailable

    async def tool_frames(self, payload: dict[str, object]) -> AsyncIterator[ToolFrame]:
        """One bounded request. A server ignoring stream can return one JSON body."""
        secret = self.server.api_key.get_secret_value() if self.server.api_key else None
        path = "/messages" if isinstance(self.server, ClaudeModel) else "/chat/completions"
        try:
            async with (
                httpx.AsyncClient(
                    trust_env=False,
                    follow_redirects=False,
                    timeout=httpx.Timeout(self.timeout_seconds, connect=3),
                ) as client,
                client.stream(
                    "POST", self.server.endpoint + path, json=payload, headers=self._headers()
                ) as response,
            ):
                if response.status_code != 200:
                    raise ModelRequestFailed(response.status_code)
                if response.headers.get("content-encoding", "identity") != "identity":
                    raise ModelUnavailable
                if payload.get("stream") and "text/event-stream" in response.headers.get(
                    "content-type", ""
                ):
                    pending = bytearray()
                    size = 0
                    async for chunk in response.aiter_raw():
                        size += len(chunk)
                        if size > _MAX_RESPONSE_BYTES * 8:
                            raise ModelUnavailable
                        pending.extend(chunk)
                        while (end := pending.find(b"\n")) >= 0:
                            line = pending[:end].strip()
                            del pending[: end + 1]
                            if not line.startswith(b"data:"):
                                continue
                            raw = line[5:].strip().decode("utf-8")
                            if raw == "[DONE]":
                                return
                            if raw:
                                if secret and secret in raw:
                                    raise ModelUnavailable
                                yield ToolFrame(raw, True)
                    if pending.strip():
                        raise ModelUnavailable
                    return
                body = bytearray()
                async for chunk in response.aiter_raw(chunk_size=8192):
                    if len(body) + len(chunk) > _MAX_RESPONSE_BYTES:
                        raise ModelUnavailable
                    body.extend(chunk)
                raw = body.decode("utf-8")
        except httpx.TimeoutException:
            raise ModelRequestFailed(timed_out=True) from None
        except (httpx.HTTPError, OSError):
            raise ModelRequestFailed() from None
        except ValueError:
            raise ModelUnavailable from None
        if secret and secret in raw:
            raise ModelUnavailable
        yield ToolFrame(raw, False)

    def _make_receipt(
        self,
        messages: list[BaseMessage],
        choice: Selection | None,
        *,
        tier: str | None,
        reported: str | None,
    ) -> ModelReceipt | None:
        if not choice:
            return None
        actual: Tier | None = (
            tier if tier in ("standard", "default", "fast", "priority", "flex") else None
        )
        try:
            return ModelReceipt(
                model=choice.model,
                reported_model=reported,
                effort=choice.effort,
                fast=choice.fast,
                actual=actual,
                history_turns=_history_turns(messages),
            )
        except ValidationError:
            raise ModelUnavailable from None

    def answer(self, messages: list[BaseMessage]) -> str:
        return self.complete(messages)[0]

    def complete(
        self,
        messages: list[BaseMessage],
        choice: Selection | None = None,
        *,
        output_limit: OutputLimit | None = None,
    ) -> tuple[str, ModelReceipt | None]:
        with tracing_context(enabled=False):
            reply = self.invoke(messages, choice=choice, output_limit=output_limit)
        if not isinstance(reply.content, str) or not reply.content.strip():
            raise ModelUnavailable
        if _has_control_chars(reply.content):
            raise ModelUnavailable
        receipt = self._make_receipt(
            messages,
            choice,
            tier=reply.response_metadata.get("tier"),
            reported=reply.response_metadata.get("reported"),
        )
        content = reply.content.strip()
        if reply.response_metadata.get("partial") or len(content) > _MAX_ANSWER_CHARS:
            raise PartialAnswer(content[:_MAX_ANSWER_CHARS], receipt)
        return content, receipt

    def stream_complete(
        self,
        messages: list[BaseMessage],
        choice: Selection | None = None,
        *,
        output_limit: OutputLimit | None = None,
        on_delta: Callable[[str], None] | None = None,
        on_thinking: Callable[[str], None] | None = None,
        on_step: Callable[[str], None] | None = None,
        stop: Event | None = None,
        allow_thought_retry: bool = True,
        validate_frame: Callable[[ModelReceipt | None], None] | None = None,
    ) -> tuple[str, ModelReceipt | None]:
        if on_delta is None:
            return self.complete(messages, choice, output_limit=output_limit)
        path, payload = self._build_payload(
            messages, choice=choice, output_limit=output_limit, stream=True
        )
        claude = isinstance(self.server, ClaudeModel)
        model_name = str(payload.get("model", ""))
        thought_field: str | None = None
        # Single-call work and reference turns cannot probe an optional thought
        # extension and retry on HTTP 400. Preserve the chosen reasoning effort.
        if (
            allow_thought_retry
            and isinstance(self.server, GeminiModel)
            and (choice is None or choice.effort != "off")
        ):
            config = {"thinking_config": {"include_thoughts": True}}
            if model_name in GEMINI_4_EFFORTS:
                thought_field = "extra_body"
                payload[thought_field] = {"google": config}
            elif re.search(r"gemini-(?:2\.5|3)", model_name, re.IGNORECASE):
                thought_field = "google"
                payload[thought_field] = config
        secret = self.server.api_key.get_secret_value() if self.server.api_key is not None else None
        collected: list[str] = []
        thought_collected: list[str] = []
        total_chars = 0
        thought_chars = 0
        pending = ""
        pending_thought = ""
        reported_raw: str | None = None
        tier: str | None = None
        finish_reason: str | None = None
        truncated = False
        seen_bytes = 0
        thought_filter = _ThoughtFilter()
        saw_reasoning = False
        emitted_thinking_step = False
        emitted_answering_step = False

        checked: tuple[str | None, str | None] | None = None

        def check_frame() -> None:
            nonlocal checked
            if validate_frame and checked != (reported_raw, tier):
                reported = (reported_raw or "").removeprefix("models/") or None
                if secret and reported and secret in reported:
                    raise ModelUnavailable
                validate_frame(self._make_receipt(messages, choice, tier=tier, reported=reported))
                checked = reported_raw, tier

        def emit_thinking(chunk_text: str) -> None:
            nonlocal pending_thought, thought_chars, saw_reasoning, emitted_thinking_step
            if not chunk_text:
                return
            saw_reasoning = True
            if _has_control_chars(chunk_text):
                return
            check_frame()
            if not emitted_thinking_step and on_step is not None:
                emitted_thinking_step = True
                on_step("thinking")
            if on_thinking is None:
                return
            remaining = _MAX_ANSWER_CHARS - thought_chars
            if remaining <= 0:
                return
            if len(chunk_text) > remaining:
                chunk_text = chunk_text[:remaining]
            thought_collected.append(chunk_text)
            thought_chars += len(chunk_text)
            pending_thought += chunk_text
            if safe_len := safe_prefix(pending_thought, secret):
                on_thinking(pending_thought[:safe_len])
                pending_thought = pending_thought[safe_len:]

        def emit_text(chunk_text: str) -> None:
            nonlocal pending, total_chars, truncated, emitted_answering_step
            if not chunk_text:
                return
            if _has_control_chars(chunk_text):
                raise ModelUnavailable
            check_frame()
            if not emitted_answering_step and on_step is not None:
                emitted_answering_step = True
                on_step("answering")
            remaining = _MAX_ANSWER_CHARS - total_chars
            if remaining <= 0:
                truncated = True
                return
            if len(chunk_text) > remaining:
                chunk_text = chunk_text[:remaining]
                truncated = True
            collected.append(chunk_text)
            total_chars += len(chunk_text)
            pending += chunk_text
            if safe_len := safe_prefix(pending, secret):
                on_delta(pending[:safe_len])
                pending = pending[safe_len:]

        def run_stream(req_payload: dict[str, object]) -> int:
            nonlocal reported_raw, tier, finish_reason, truncated, seen_bytes, saw_reasoning
            with self._http_client().stream(
                "POST",
                self.server.endpoint + path,
                json=req_payload,
                headers=self._headers(),
                timeout=httpx.Timeout(self.timeout_seconds, connect=3),
            ) as response:
                if response.status_code != 200:
                    return response.status_code
                if response.headers.get("content-encoding", "identity") != "identity":
                    raise ModelUnavailable
                content_type = response.headers.get("content-type", "").lower()
                if "text/event-stream" not in content_type:
                    body = bytearray()
                    for chunk in response.iter_raw(chunk_size=8192):
                        if stop is not None and stop.is_set():
                            raise StreamCancelled
                        if len(body) + len(chunk) > _MAX_RESPONSE_BYTES:
                            raise ModelUnavailable
                        body.extend(chunk)
                    result = (
                        _ClaudeMessage.model_validate_json(bytes(body)).completion()
                        if claude
                        else _Completion.model_validate_json(bytes(body))
                    )
                    text = result.choices[0].message.content
                    if secret and secret in text:
                        raise ModelUnavailable
                    if _has_control_chars(text):
                        raise ModelUnavailable
                    reported_raw = result.model
                    tier = result.service_tier
                    finish_reason = result.choices[0].finish_reason
                    visible, thought_part = thought_filter.feed(text)
                    end_visible, end_thought = thought_filter.flush()
                    if thought_part or end_thought:
                        emit_thinking(thought_part + end_thought)
                    emit_text(visible + end_visible)
                else:
                    for line in response.iter_lines():
                        if stop is not None and stop.is_set():
                            raise StreamCancelled
                        seen_bytes += len(line.encode("utf-8")) + 1
                        if seen_bytes > _MAX_RESPONSE_BYTES * 8:
                            truncated = True
                            break
                        if not line.startswith("data:"):
                            continue
                        raw = line[5:].strip()
                        if not raw or raw == "[DONE]":
                            if raw == "[DONE]":
                                break
                            continue
                        try:
                            event = json.loads(raw)
                        except json.JSONDecodeError:
                            raise ModelUnavailable from None
                        if not isinstance(event, dict):
                            raise ModelUnavailable
                        if claude:
                            etype = event.get("type")
                            if etype == "message_start":
                                msg = event.get("message")
                                if isinstance(msg, dict):
                                    if isinstance(msg.get("model"), str):
                                        reported_raw = msg["model"]
                                    usage = msg.get("usage")
                                    if isinstance(usage, dict) and isinstance(
                                        usage.get("speed"), str
                                    ):
                                        tier = usage["speed"]
                                check_frame()
                            elif etype == "content_block_delta":
                                delta = event.get("delta")
                                if isinstance(delta, dict):
                                    if delta.get("type") == "thinking_delta" and isinstance(
                                        delta.get("thinking"), str
                                    ):
                                        emit_thinking(delta["thinking"])
                                    elif delta.get("type") == "text_delta" and isinstance(
                                        delta.get("text"), str
                                    ):
                                        emit_text(delta["text"])
                            elif etype == "message_delta":
                                delta = event.get("delta")
                                if isinstance(delta, dict) and isinstance(
                                    delta.get("stop_reason"), str
                                ):
                                    if delta["stop_reason"] == "max_tokens":
                                        finish_reason = "length"
                                    else:
                                        finish_reason = "stop"
                                usage = event.get("usage")
                                if isinstance(usage, dict) and isinstance(usage.get("speed"), str):
                                    tier = usage["speed"]
                        else:
                            if isinstance(event.get("model"), str):
                                reported_raw = event["model"]
                            if isinstance(event.get("service_tier"), str):
                                tier = event["service_tier"]
                            if validate_frame and ("model" in event or "service_tier" in event):
                                check_frame()
                            choices = event.get("choices")
                            if isinstance(choices, list) and choices:
                                c0 = choices[0]
                                if not isinstance(c0, dict):
                                    raise ModelUnavailable
                                reason = c0.get("finish_reason")
                                if reason == "content_filter":
                                    raise ModelUnavailable
                                if reason in ("stop", "length"):
                                    finish_reason = reason
                                delta = c0.get("delta")
                                if isinstance(delta, dict):
                                    if delta.get("tool_calls") or delta.get("function_call"):
                                        raise ModelUnavailable
                                    reasoning = delta.get("reasoning_content") or delta.get(
                                        "reasoning"
                                    )
                                    if isinstance(reasoning, str) and reasoning:
                                        emit_thinking(reasoning)
                                    if _is_thought_delta(delta):
                                        chunk_text = delta.get("content")
                                        if isinstance(chunk_text, str) and chunk_text:
                                            emit_thinking(chunk_text)
                                        else:
                                            saw_reasoning = True
                                        continue
                                    chunk_text = delta.get("content")
                                    if isinstance(chunk_text, str):
                                        visible, thought_part = thought_filter.feed(chunk_text)
                                        if thought_part:
                                            emit_thinking(thought_part)
                                        if visible:
                                            emit_text(visible)
                        if truncated:
                            break
                return 200

        try:
            status = run_stream(payload)
            if status == 400 and thought_field is not None:
                fallback_payload = {k: v for k, v in payload.items() if k != thought_field}
                status = run_stream(fallback_payload)
            if status != 200:
                raise ModelRequestFailed(status)
        except StreamCancelled:
            raise
        except httpx.TimeoutException:
            raise ModelRequestFailed(timed_out=True) from None
        except (httpx.HTTPError, OSError):
            raise ModelRequestFailed() from None
        except (ValueError, ValidationError):
            raise ModelUnavailable from None

        if stop is not None and stop.is_set():
            raise StreamCancelled
        tail_visible, tail_thought = thought_filter.flush()
        if tail_thought:
            emit_thinking(tail_thought)
        if tail_visible:
            emit_text(tail_visible)
        check_frame()
        if pending_thought and on_thinking is not None:
            if secret and secret in "".join(thought_collected):
                raise ModelUnavailable
            on_thinking(pending_thought)
        full_text = "".join(collected)
        if secret and secret in full_text:
            raise ModelUnavailable
        if pending:
            on_delta(pending)
        content = full_text.strip()
        reported = (reported_raw or "").removeprefix("models/") or None
        if reported and secret and secret in reported:
            raise ModelUnavailable
        receipt = self._make_receipt(messages, choice, tier=tier, reported=reported)
        if not content:
            if finish_reason == "length":
                raise PartialAnswer(
                    "…",
                    receipt,
                    in_thought=saw_reasoning or thought_filter.saw_thought,
                )
            raise ModelUnavailable
        if finish_reason == "length" or truncated:
            raise PartialAnswer(content[:_MAX_ANSWER_CHARS], receipt)
        return content, receipt

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> ChatResult:
        choice: Selection | None = kwargs.get("choice")
        path, payload = self._build_payload(
            messages, choice=choice, output_limit=kwargs.get("output_limit"), stream=False
        )
        key = self.server.api_key
        try:
            if isinstance(self.server, ClaudeModel):
                result = _ClaudeMessage.model_validate_json(
                    self._request("POST", path, payload=payload)
                ).completion()
            else:
                result = _Completion.model_validate_json(
                    self._request("POST", path, payload=payload)
                )
        except ValidationError:
            raise ModelUnavailable from None
        content = _strip_thoughts(result.choices[0].message.content)
        if key is not None and key.get_secret_value() in content:
            raise ModelUnavailable
        reported = (result.model or "").removeprefix("models/") or None
        if reported and key and key.get_secret_value() in reported:
            raise ModelUnavailable
        answer = AIMessage(
            content=content,
            response_metadata={
                "partial": result.choices[0].finish_reason == "length",
                "tier": result.service_tier,
                "reported": reported,
            },
        )
        return ChatResult(generations=[ChatGeneration(message=answer)])
