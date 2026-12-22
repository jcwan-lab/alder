"""OpenAI-compatible async LLM client protocol and implementation (M3 target)."""

from typing import Any, Protocol


class LLMClient(Protocol):
    """Transport boundary supporting cloud OpenAI-compatible APIs and local Ollama/vLLM."""

    async def chat_with_tools(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> dict[str, Any]: ...

    async def test_connection(self) -> dict[str, Any]: ...
