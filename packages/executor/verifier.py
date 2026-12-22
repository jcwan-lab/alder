"""Deterministic ChangePlan verifier (M1 target)."""

from packages.executor.sandbox import SandboxPolicy


class PlanVerifier:
    """Validates ChangePlan safety and conflicts without invoking any LLM."""

    def verify(self, plan: object, sandbox: SandboxPolicy) -> list[str]:
        raise NotImplementedError("PlanVerifier.verify is scheduled for M1")
