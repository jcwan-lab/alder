"""Business checkpoint and sanitized trace payloads."""

from pydantic import Field, JsonValue

from .base import Contract, Count, Positive, Text
from .enums import RunStatus, TracePhase


class ContextStats(Contract):
    raw_tokens_est: Count
    pruned_tokens_est: Count


class CheckpointState(ContextStats):
    run_id: Text
    status: RunStatus
    plan_version: Positive
    sandbox_root: str = Field(pattern="^/")
    step_count: Count


class RunTraceStep(Contract):
    step_index: Count
    phase: TracePhase
    tool_name: Text | None = None
    tool_args_json: dict[str, JsonValue] = Field(default_factory=dict)
    tool_result_summary: str = Field(default="", max_length=300)
    redaction_count: Count = 0
    prompt_tokens: Count = 0
    completion_tokens: Count = 0
    latency_ms: Count
    error_code: Text | None = None
