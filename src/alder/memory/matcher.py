"""Pure preference resolution: authorization first, explicit override second, memory third."""

from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum

from alder.contracts.preferences import (
    Preference,
    PreferenceKind,
    PreferenceStatus,
    ScopeType,
)


class MatchOutcome(StrEnum):
    DISABLED = "disabled"
    OVERRIDDEN = "overridden"
    NONE = "none"
    MATCHED = "matched"
    CONFLICT = "conflict"


@dataclass(frozen=True)
class MatchResult:
    outcome: MatchOutcome
    applied: Preference | None = None
    candidates: tuple[Preference, ...] = ()
    reason: str = ""


def _rule_signature(pref: Preference) -> str:
    if pref.filing is not None:
        return pref.filing.model_dump_json()
    if pref.research is not None:
        return pref.research.model_dump_json()
    return ""


def resolve_preference(
    *,
    scope_type: ScopeType,
    scope_id: str,
    kind: PreferenceKind,
    preferences: Sequence[Preference],
    memory_enabled: bool = True,
    explicit_override: bool = False,
) -> MatchResult:
    """Match active preferences strictly by scope identity (never by display label)."""
    if not memory_enabled:
        return MatchResult(MatchOutcome.DISABLED, reason="memory_paused")

    eligible = tuple(
        pref
        for pref in preferences
        if pref.status == PreferenceStatus.ACTIVE
        and pref.scope_type == scope_type
        and pref.scope_id == scope_id
        and pref.kind == kind
    )
    if not eligible:
        return MatchResult(MatchOutcome.NONE, reason="no_matching_preference")

    if explicit_override:
        return MatchResult(
            MatchOutcome.OVERRIDDEN,
            candidates=eligible,
            reason="explicit_instruction_takes_precedence",
        )

    signatures = {_rule_signature(pref) for pref in eligible}
    if len(signatures) > 1:
        return MatchResult(
            MatchOutcome.CONFLICT,
            candidates=eligible,
            reason="conflicting_active_preferences",
        )

    chosen = max(eligible, key=lambda pref: (pref.confirmed_at, pref.version, pref.preference_id))
    return MatchResult(
        MatchOutcome.MATCHED,
        applied=chosen,
        candidates=eligible,
        reason=f"preference:{chosen.preference_id}@v{chosen.version}",
    )


def summarize_preference(pref: Preference) -> str:
    """Minimal, non-sensitive summary safe to surface in UI or bounded context."""
    if pref.filing is not None:
        detail = (
            f"folder={pref.filing.folder}"
            if pref.filing.folder
            else f"layout={pref.filing.option}"
        )
        return f"Confirmed filing default (v{pref.version}): {detail}"
    if pref.research is not None:
        parts = [
            f"goal={pref.research.goal}",
            f"view={pref.research.default_view}",
        ]
        if pref.research.exclude_outlier:
            parts.append("exclude_outlier=true")
        if pref.research.note:
            parts.append(f"note={pref.research.note}")
        return f"Confirmed research default (v{pref.version}): {', '.join(parts)}"
    return f"Confirmed preference (v{pref.version})"
