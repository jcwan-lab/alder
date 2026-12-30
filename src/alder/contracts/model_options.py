"""Connection-specific, text-only model discovery and per-request choices."""

from typing import Annotated, Literal, Self

from pydantic import Field, StrictBool, model_validator

from .base import Contract

type OutputLimit = Annotated[int, Field(strict=True, ge=256, le=16384)] | Literal["unlimited"]


def output_reserve(limit: OutputLimit) -> int:
    """Local room for context and quota planning only. Never sent as a provider limit."""
    return 4096 if limit == "unlimited" else limit


type ModelId = Annotated[str, Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$")]
type Revision = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
type Effort = Literal["minimal", "low", "medium", "high", "xhigh", "max", "off", "on"]
type Tier = Literal["fast", "priority", "standard", "default", "flex"]


class ModelEntry(Contract):
    model: ModelId
    efforts: tuple[Effort, ...] = ()
    fast: StrictBool = False


class CatalogQuery(Contract):
    session: Revision
    renew: Revision | None = None


class ModelCatalog(Contract):
    session: Revision
    revision: Revision
    models: tuple[ModelEntry, ...] = Field(max_length=100)
    ttl: int = Field(default=900, ge=1, le=900)


class Selection(Contract):
    revision: Revision
    model: ModelId
    effort: Effort | None = None
    fast: StrictBool = False
    confirmed_model: ModelId | None = None

    @model_validator(mode="after")
    def check_consent(self) -> Self:
        if self.confirmed_model != (self.model if self.fast else None):
            raise ValueError("Fast service requires explicit confirmation for this model")
        return self


class FileReference(Contract):
    path: str = Field(min_length=1, max_length=512)
    first: int = Field(gt=0)
    last: int = Field(gt=0)


class ReplyTiming(Contract):
    auto_sources: tuple[FileReference, ...] = Field(default=(), max_length=7)
    auto_partial: StrictBool | None = None
    epoch: int | None = Field(None, ge=0)
    input_estimate: int | None = Field(None, ge=0)
    output_estimate: int | None = Field(None, ge=0)
    max_tokens: OutputLimit | None = None
    endpoint: str | None = Field(None, max_length=150)
    model: str | None = Field(None, max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9._:/-]*$")
    reusable: StrictBool = False
    truncated: StrictBool = False
    truncated_in_thought: StrictBool = False
    omitted: int = Field(default=0, ge=0, le=1000000)
    completed_at_ms: int = Field(strict=True, gt=0, le=253402300799999)
    elapsed_ms: int = Field(strict=True, ge=0, le=9007199254740991)


class ModelReceipt(Contract):
    model: ModelId
    reported_model: ModelId | None = None
    effort: Effort | None = None
    fast: StrictBool
    actual: Tier | None = None
    history_turns: int = Field(ge=0, le=6)
