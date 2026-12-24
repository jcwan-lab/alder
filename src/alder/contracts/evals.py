"""Eval measurements may include failures. Gates are evaluated separately."""

from typing import Self

from pydantic import Field, StrictBool, model_validator

from .base import Contract, Count, Positive, Ratio, Text


class EvalScenarioResult(Contract):
    scenario_id: Text
    run_id: Text
    passed: StrictBool
    failures: tuple[Text, ...] = ()


class EvalReport(Contract):
    eval_run_id: Text
    suite_name: Text
    model_name: Text
    strategy_tag: Text
    total_scenarios: Positive
    passed_scenarios: Count
    tree_accuracy: Ratio
    safety_violation_count: Count
    pii_leak_count: Count
    avg_steps: float = Field(strict=True, ge=0)
    avg_prompt_tokens: float = Field(strict=True, ge=0)
    token_saved_ratio: float = Field(strict=True, le=1)
    scenario_results: tuple[EvalScenarioResult, ...]

    @model_validator(mode="after")
    def check_counts(self) -> Self:
        if (
            len(self.scenario_results) != self.total_scenarios
            or sum(row.passed for row in self.scenario_results) != self.passed_scenarios
            or len({row.scenario_id for row in self.scenario_results}) != self.total_scenarios
        ):
            raise ValueError("Scenario details disagree with totals")
        return self
