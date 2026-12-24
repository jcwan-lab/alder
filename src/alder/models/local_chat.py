"""Text-only LangChain adapter for a local /v1/chat/completions endpoint."""

from typing import Any, Literal

import httpx
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langsmith import tracing_context
from pydantic import BaseModel, Field, PrivateAttr, ValidationError

from alder.contracts.settings import LocalModel

_MAX_RESPONSE_BYTES = 128 * 1024
_ROLES = {"system": "system", "human": "user", "ai": "assistant"}


class ModelUnavailable(Exception):
    """Safe boundary for transport failures and incompatible responses."""


class _Message(BaseModel):
    role: Literal["assistant"]
    content: str = Field(min_length=1, max_length=4096, pattern=r"\S")
    tool_calls: list[object] | None = Field(default=None, max_length=0)
    function_call: None = None


class _Choice(BaseModel):
    message: _Message
    finish_reason: Literal["stop"]


class _Completion(BaseModel):
    choices: list[_Choice] = Field(min_length=1, max_length=1)


class LocalChat(BaseChatModel):
    server: LocalModel
    cache: bool = False
    _client: httpx.Client | None = PrivateAttr(default=None)

    def _http_client(self) -> httpx.Client:
        if self._client is None or self._client.is_closed:
            self._client = httpx.Client(
                trust_env=False,
                follow_redirects=False,
                timeout=httpx.Timeout(40, connect=3),
            )
        return self._client

    def close(self) -> None:
        if self._client is not None and not self._client.is_closed:
            self._client.close()
        self._client = None

    @property
    def _llm_type(self) -> str:
        return "alder-local-chat"

    def test_connection(self) -> None:
        self.answer([HumanMessage(content="Reply OK.")])

    def answer(self, messages: list[BaseMessage]) -> str:
        with tracing_context(enabled=False):
            reply = self.invoke(messages)
        if not isinstance(reply.content, str) or not reply.content.strip():
            raise ModelUnavailable
        if any(ord(c) < 32 and c not in "\r\n\t" for c in reply.content):
            raise ModelUnavailable
        return reply.content.strip()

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
        payload = {
            "model": self.server.model,
            "messages": turns,
            "stream": False,
            "max_tokens": 1024,
        }
        headers = {"Accept-Encoding": "identity"}
        key = self.server.api_key
        if key is not None:
            headers["Authorization"] = f"Bearer {key.get_secret_value()}"
        try:
            with self._http_client().stream(
                "POST",
                self.server.endpoint + "/chat/completions",
                json=payload,
                headers=headers,
            ) as response:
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
            result = _Completion.model_validate_json(body)
        except (httpx.HTTPError, ValidationError, OSError, ValueError):
            raise ModelUnavailable from None
        content = result.choices[0].message.content
        if key is not None and key.get_secret_value() in content:
            raise ModelUnavailable
        answer = AIMessage(content=content)
        return ChatResult(generations=[ChatGeneration(message=answer)])
