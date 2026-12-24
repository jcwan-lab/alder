"""Connection settings for a user-selected loopback chat server."""

import re

from pydantic import Field, SecretStr, field_validator

from .base import Contract


class LocalModel(Contract):
    endpoint: str = Field(max_length=48)
    model: str = Field(max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/-]*$")

    api_key: SecretStr | None = Field(default=None, exclude=True, repr=False)

    @field_validator("api_key")
    @classmethod
    def header_value(cls, key: SecretStr | None) -> SecretStr | None:
        if key is not None and not re.fullmatch(r"[!-~]{1,2048}", key.get_secret_value()):
            raise ValueError("Invalid model credential")
        return key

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
