"""Only expose controls verified for the exact provider, model and protocol."""

import re

from pydantic import BaseModel, Field

from alder.contracts.model_options import Effort, ModelEntry, Selection
from alder.contracts.settings import (
    ChatModelConfig,
    ClaudeModel,
    DeepSeekModel,
    GeminiModel,
    LocalModel,
    OpenAIModel,
)

_LEVELS: tuple[Effort, ...] = ("minimal", "low", "medium", "high")

# Exact text model IDs on Google's OpenAI-compatible endpoint. Helium has no "4-" prefix.
GEMINI_4_EFFORTS: dict[str, tuple[Effort, ...]] = {
    "gemini-4-carbon": ("low", "medium", "high"),
    "gemini-4-neon": ("low", "medium", "high", "xhigh"),
    "gemini-4-hydrogen": ("low", "medium", "high", "xhigh"),
    "gemini-helium": (*_LEVELS, "xhigh"),
}


class RemoteEffort(BaseModel):
    supported_levels: list[str] = Field(max_length=32)


class RemoteModel(BaseModel):
    max_tokens: int | None = Field(None, strict=True, gt=0)
    effort: RemoteEffort | None = None
    output_modalities: list[str] | None = None
    input_modalities: list[str] | None = None
    id: str = Field(min_length=1, max_length=256)


class RemoteList(BaseModel):
    data: list[RemoteModel] = Field(max_length=2000)
    has_more: bool = False
    last_id: str | None = None
    next_page_token: str | None = Field(None, alias="nextPageToken", max_length=512)


def capability(server: ChatModelConfig, entry: RemoteModel) -> ModelEntry | None:
    model = entry.id.removeprefix("models/")
    if isinstance(server, LocalModel):
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}", model) or model.lower().endswith(
            (":cloud", "-cloud")
        ):
            return None
    elif not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}", model):
        return None
    if server.api_key and server.api_key.get_secret_value() in model:
        return None
    if any(
        values is not None and "text" not in values
        for values in (entry.input_modalities, entry.output_modalities)
    ):
        return None
    if isinstance(server, LocalModel):
        return ModelEntry(model=model)
    if isinstance(server, ClaudeModel):
        if not model.startswith("claude-"):
            return None
        levels: tuple[Effort, ...] = ()
        if model in {
            "claude-opus-4-6",
            "claude-sonnet-4-6",
            "claude-opus-4-7",
            "claude-opus-4-8",
            "claude-opus-5-5",
            "claude-opus-5-6",
        }:
            levels = ("low", "medium", "high")
        return ModelEntry(model=model, efforts=levels, fast=model == "claude-opus-5-5")
    if isinstance(server, DeepSeekModel):
        if not model.startswith("deepseek-"):
            return None
        supported: tuple[Effort, ...] = ("low", "medium", "high", "max")
        if entry.effort:
            allowed = tuple(e for e in supported if e in entry.effort.supported_levels)
            return ModelEntry(model=model, efforts=("off", *allowed) if allowed else ())
        if model in {"deepseek-flash", "deepseek-v4-flash", "deepseek-v4-pro"}:
            return ModelEntry(model=model, efforts=("off", "on"))
        return ModelEntry(model=model)
    if isinstance(server, OpenAIModel):
        if not re.fullmatch(
            r"(?:gpt-(?:[45](?:[.]\d+)?o?|oss-\d+b)|o[134])"
            r"(?:-(?:mini|nano|turbo|latest|[0-9]{2,4}))*",
            model,
        ):
            return None
        if model in {"gpt-5.4-mini", "gpt-5.4", "gpt-5.4-nano", "gpt-5.2"}:
            return ModelEntry(
                model=model,
                efforts=("off", "low", "medium", "high", "xhigh"),
                fast=model in {"gpt-5.4-mini", "gpt-5.4"},
            )
        if model in {"gpt-5", "gpt-5-mini", "gpt-5-nano"}:
            return ModelEntry(model=model, efforts=_LEVELS)
        if model in {"o3", "o3-mini", "o4-mini"}:
            return ModelEntry(model=model, efforts=("low", "medium", "high"))
        return ModelEntry(model=model)
    if isinstance(server, GeminiModel):
        if model in GEMINI_4_EFFORTS:
            return ModelEntry(model=model, efforts=GEMINI_4_EFFORTS[model])
        if not re.fullmatch(
            r"gemini-(?:[0-9]+(?:\.[0-9]+)?-)?(?:flash(?:-lite)?|pro)"
            r"(?:-(?:preview|latest|exp|[0-9]{2,4}))*",
            model,
        ):
            return None
        if model in {
            "gemini-3.1-flash-lite",
            "gemini-3-flash-preview",
            "gemini-3.1-flash-lite-preview",
        }:
            return ModelEntry(model=model, efforts=_LEVELS, fast=model == "gemini-3.1-flash-lite")
        if model.startswith("gemini-3") and "pro" in model:
            return ModelEntry(model=model, efforts=("low", "medium", "high"))
        if model in {"gemini-2.5-flash", "gemini-2.5-flash-lite"}:
            return ModelEntry(
                model=model, efforts=("off", "low", "medium", "high"), fast=model.endswith("-lite")
            )
        if model.startswith("gemini-2.5-pro"):
            return ModelEntry(model=model, efforts=("low", "medium", "high"))
        return ModelEntry(model=model)
    return None


def request_options(server: ChatModelConfig, choice: Selection) -> dict[str, object]:
    options: dict[str, object] = {"model": choice.model}
    if isinstance(server, ClaudeModel):
        if choice.effort:
            options.update(thinking={"type": "adaptive"}, output_config={"effort": choice.effort})
        if choice.fast:
            options["speed"] = "fast"
        return options
    if isinstance(server, DeepSeekModel):
        if choice.effort:
            options["thinking"] = {"type": "disabled" if choice.effort == "off" else "enabled"}
            if choice.effort not in ("off", "on"):
                options["reasoning_effort"] = choice.effort
        return options
    if choice.effort:
        options["reasoning_effort"] = "none" if choice.effort == "off" else choice.effort
    if choice.fast:
        options["service_tier"] = "priority"
    return options
