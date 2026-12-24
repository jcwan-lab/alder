"""Scoped, user-confirmed preference matching. Never grants tools or reads disk."""

from .matcher import MatchOutcome, MatchResult, resolve_preference, summarize_preference

__all__ = ["MatchOutcome", "MatchResult", "resolve_preference", "summarize_preference"]
