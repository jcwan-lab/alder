"""Text-only LangChain adapter for local and authorized cloud chat."""

from typing import Any, Literal
from uuid import uuid4

import httpx
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langsmith import tracing_context
from pydantic import BaseModel, Field, PrivateAttr, ValidationError

from alder.contracts.model_options import ModelCatalog, ModelEntry, ModelReceipt, Selection, Tier
from alder.contracts.settings import ChatModelConfig, ClaudeModel, LocalModel, OpenAIModel

from .catalog import RemoteList, capability, request_options

_MAX_RESPONSE_BYTES = 128 * 1024
_ROLES = {"system": "system", "human": "user", "ai": "assistant"}


class ModelUnavailable(Exception):
    """Safe boundary for transport failures and incompatible responses."""


class PartialAnswer(ModelUnavailable):
    """Only an interactive chat may display a partial generation."""

    def __init__(self, text: str, receipt: ModelReceipt | None) -> None:
        super().__init__()
        self.text = text
        self.receipt = receipt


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


class LocalChat(BaseChatModel):
    server: ChatModelConfig
    timeout_seconds: int = Field(default=40, ge=1, le=40)
    cache: bool = False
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

    def _request(
        self,
        method: str,
        path: str,
        *,
        payload: dict[str, object] | None = None,
        params: dict[str, str] | None = None,
    ) -> bytes:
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
                    if len(entries) > 100:
                        raise ModelUnavailable
                cursor = page.last_id if claude and page.has_more else page.next_page_token
                if not cursor and not page.has_more:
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

    def answer(self, messages: list[BaseMessage]) -> str:
        return self.complete(messages)[0]

    def complete(
        self,
        messages: list[BaseMessage],
        choice: Selection | None = None,
        *,
        output_limit: int | None = None,
    ) -> tuple[str, ModelReceipt | None]:
        with tracing_context(enabled=False):
            reply = self.invoke(messages, choice=choice, output_limit=output_limit)
        if not isinstance(reply.content, str) or not reply.content.strip():
            raise ModelUnavailable
        if any(ord(c) < 32 and c not in "\r\n\t" for c in reply.content):
            raise ModelUnavailable
        receipt = None
        if choice:
            actual = reply.response_metadata.get("tier")
            tier: Tier | None = (
                actual if actual in ("standard", "default", "fast", "priority", "flex") else None
            )
            try:
                receipt = ModelReceipt(
                    model=choice.model,
                    reported_model=reply.response_metadata.get("reported"),
                    effort=choice.effort,
                    fast=choice.fast,
                    actual=tier,
                    history_turns=(len(messages) - 2) // 2,
                )
            except ValidationError:
                raise ModelUnavailable from None
        content = reply.content.strip()
        if reply.response_metadata.get("partial") or len(content) > 24576:
            raise PartialAnswer(content[:24576], receipt)
        return content, receipt

    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> ChatResult:
        turns: list[dict[str, str]] = []
        for message in messages:
            if message.type not in _ROLES or not isinstance(message.content, str):
                raise ModelUnavailable
            turns.append({"role": _ROLES[message.type], "content": message.content})
        payload: dict[str, object] = {
            "model": self.server.model,
            "messages": turns,
            "stream": False,
            "max_tokens": 1024,
        }
        choice: Selection | None = kwargs.get("choice")
        if choice:
            payload.update(request_options(self.server, choice))
        if choice and choice.effort not in (None, "off"):
            payload["max_tokens"] = 4096
        if (limit := kwargs.get("output_limit")) is not None:
            if type(limit) is not int or not 1 <= limit <= 8192:
                raise ModelUnavailable
            payload["max_tokens"] = limit
        if isinstance(self.server, OpenAIModel):
            payload["max_completion_tokens"] = payload.pop("max_tokens")
            payload.setdefault("service_tier", "default")
            payload["store"] = False
        key = self.server.api_key
        try:
            if isinstance(self.server, ClaudeModel):
                if turns and turns[0]["role"] == "system":
                    payload["system"] = turns.pop(0)["content"]
                if not turns or any(turn["role"] == "system" for turn in turns):
                    raise ModelUnavailable
                result = _ClaudeMessage.model_validate_json(
                    self._request("POST", "/messages", payload=payload)
                ).completion()
            else:
                result = _Completion.model_validate_json(
                    self._request("POST", "/chat/completions", payload=payload)
                )
        except ValidationError:
            raise ModelUnavailable from None
        content = result.choices[0].message.content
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
