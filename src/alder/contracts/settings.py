"""Connection settings for loopback chat and explicitly authorized cloud APIs."""

import re
from typing import Literal, Self

from pydantic import Field, SecretStr, StrictBool, TypeAdapter, field_validator, model_validator

from .base import Contract
from .model_options import Effort


class _Credentials(Contract):
    api_key: SecretStr | None = Field(default=None, exclude=True, repr=False)

    @field_validator("api_key")
    @classmethod
    def header_value(cls, key: SecretStr | None) -> SecretStr | None:
        if key is not None and not re.fullmatch(r"[!-~]{1,2048}", key.get_secret_value()):
            raise ValueError("Invalid model credential")
        return key


class LocalModel(_Credentials):
    provider: Literal["Ollama", "OpenAI compatible", "vLLM"] = "OpenAI compatible"
    endpoint: str = Field(max_length=48)
    model: str = Field(max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/-]*$")

    @field_validator("endpoint")
    @classmethod
    def loopback(cls, value: str) -> str:
        match = re.fullmatch(
            r"http://(?:127\.0\.0\.1|localhost):([1-9][0-9]{0,4})(?:/v1)?/?", value
        )
        if not match or not 1024 <= int(match[1]) <= 65535:
            raise ValueError("Expected a local model port")
        return f"http://127.0.0.1:{match[1]}/v1"

    @field_validator("model")
    @classmethod
    def local_name(cls, name: str) -> str:
        if name.lower().endswith((":cloud", "-cloud")):
            raise ValueError("Choose a local model")
        return name


class _GeminiTarget(Contract):
    provider: Literal["Gemini"]
    endpoint: Literal["https://generativelanguage.googleapis.com/v1beta/openai"]
    model: str = Field(max_length=128, pattern=r"^gemini-[a-zA-Z0-9][a-zA-Z0-9._-]*$")


class GeminiModel(_GeminiTarget, _Credentials):
    api_key: SecretStr = Field(exclude=True, repr=False)


class _OpenAITarget(Contract):
    provider: Literal["OpenAI"]
    endpoint: Literal["https://api.openai.com/v1"]
    model: str = Field(max_length=128, pattern=r"^(?:gpt-[a-zA-Z0-9]|o[134])[a-zA-Z0-9._-]*$")


class OpenAIModel(_OpenAITarget, _Credentials):
    api_key: SecretStr = Field(exclude=True, repr=False)


class _DeepSeekTarget(Contract):
    provider: Literal["DeepSeek"]
    endpoint: Literal["https://api.deepseek.com"]
    model: str = Field(max_length=128, pattern=r"^deepseek-[a-zA-Z0-9][a-zA-Z0-9._-]*$")


class DeepSeekModel(_DeepSeekTarget, _Credentials):
    api_key: SecretStr = Field(exclude=True, repr=False)


class _ClaudeTarget(Contract):
    provider: Literal["Claude"]
    endpoint: Literal["https://api.anthropic.com/v1"]
    model: str = Field(max_length=128, pattern=r"^claude-[a-zA-Z0-9][a-zA-Z0-9._-]*$")


class ClaudeModel(_ClaudeTarget, _Credentials):
    api_key: SecretStr = Field(exclude=True, repr=False)


type ChatModelConfig = LocalModel | GeminiModel | OpenAIModel | DeepSeekModel | ClaudeModel


_cloud_target = TypeAdapter(_GeminiTarget | _OpenAITarget | _DeepSeekTarget | _ClaudeTarget)


class ModelProfile(Contract):
    """Public metadata only. Never derive a stored profile from a credential dump."""

    provider: Literal[
        "Ollama", "OpenAI compatible", "vLLM", "Gemini", "OpenAI", "DeepSeek", "Claude"
    ]
    endpoint: str
    model: str
    has_key: StrictBool
    scoped: StrictBool = False
    effort: Effort | None = None

    @model_validator(mode="after")
    def validate_target(self) -> Self:
        if self.provider in ("Ollama", "OpenAI compatible", "vLLM"):
            # Check with the same rules but preserve the original endpoint for exact key binding.
            LocalModel(endpoint=self.endpoint, model=self.model)
            if self.effort is not None:
                raise ValueError("Unexpected local effort")
        else:
            if not self.has_key:
                raise ValueError("Missing saved cloud credential")
            _cloud_target.validate_python(
                self.model_dump(include={"provider", "endpoint", "model"})
            )
        return self


class ProfileState(Contract):
    profile: ModelProfile | None
    others: tuple[ModelProfile, ...] = Field(default=(), max_length=6)

    @model_validator(mode="after")
    def unique_providers(self) -> Self:
        if not self.others:
            return self
        if not self.profile:
            raise ValueError("Missing primary profile")
        profiles = (self.profile, *self.others)
        if len({p.provider for p in profiles}) != len(profiles):
            raise ValueError("Duplicate provider")
        if sum(p.has_key and not p.scoped for p in profiles) > 1:
            raise ValueError("Duplicate legacy credential")
        return self
