"""Versioned, closed protocol. No arbitrary tool, path or program arguments."""

from typing import Annotated, Literal

from pydantic import Field

from packages.contracts.base import Contract

MAX_FRAME = 4096
RequestId = Annotated[int, Field(strict=True, ge=1, le=9007199254740991)]


class Request(Contract):
    protocol: Annotated[int, Field(strict=True, ge=1, le=1)]
    id: RequestId
    command: Literal["health"]


class Health(Contract):
    status: Literal["ok"] = "ok"
    version: str = "1.0.0"
    database_backend: Literal["sqlite"] = "sqlite"


class Reply(Contract):
    protocol: Literal[1] = 1
    id: RequestId
    result: Health


class Failure(Contract):
    protocol: Literal[1] = 1
    id: RequestId | None = None
    error: Literal["invalid_request", "unavailable", "frame_too_large"]
