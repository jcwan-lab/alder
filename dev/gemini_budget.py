"""Durable, fail-closed reservations for the synthetic Gemini 3.1 Flash-Lite replay."""

import json
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

from dev.verify_gemini import DESTINATION, ROOT

# Separate authorization for the follow-up regression. Never reset on worker restart.
LEDGER = ROOT / ".build" / "gemini-m12-followups.sqlite3"
# One unit = $0.00000025. Standard text input costs one unit, output including
# thinking costs six. No cache discount. Stop at $0.40, leaving $0.10 untouched.
UNITS_PER_DOLLAR = 4_000_000
STOP = 1_600_000
# Reserve the full input envelope even for small prompts, plus twice the
# verifier's largest max_tokens. Keep it if the worker dies or usage is unknown.
INPUT_LIMIT = 65_536
OUTPUT_LIMIT = 8_192
HOLD = INPUT_LIMIT + 6 * 2 * OUTPUT_LIMIT


class BudgetStop(Exception):
    """Never translate a budget rejection into a retryable provider error."""


class Meter(BaseModel):
    prompt_tokens: int = Field(strict=True, gt=0)
    completion_tokens: int = Field(strict=True, ge=0)
    total_tokens: int = Field(strict=True, gt=0)


class Receipt(BaseModel):
    usage: Meter


@dataclass(frozen=True)
class Balance:
    requests: int
    missing: int
    inputs: int
    outputs: int
    units: int

    def __str__(self) -> str:
        return (
            f"requests={self.requests} unknown={self.missing} input={self.inputs} "
            f"output={self.outputs} including_holds_usd={self.units / UNITS_PER_DOLLAR:.8f}"
        )


class Budget:
    def __init__(self, path: Path, suite: str) -> None:
        if suite not in {"check", "follow"}:
            raise BudgetStop
        self.suite = suite
        path.parent.mkdir(exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.execute("""CREATE TABLE IF NOT EXISTS charges (
            id INTEGER PRIMARY KEY, suite TEXT NOT NULL, kind TEXT NOT NULL,
            inputs INTEGER, outputs INTEGER, units INTEGER NOT NULL CHECK (units >= 0)
        )""")

    def balance(self) -> Balance:
        row = self.db.execute("""SELECT count(*), count(*)-count(inputs),
            coalesce(sum(inputs),0), coalesce(sum(outputs),0), coalesce(sum(units),0)
            FROM charges""").fetchone()
        return Balance(*row)

    def reserve(self, kind: Literal["probe", "chat"], payload: dict[str, object]) -> int:
        limit = payload.get("max_tokens")
        if (
            payload.get("model") != DESTINATION["model"]
            or type(limit) is not int
            or not 1 <= limit <= OUTPUT_LIMIT
            or payload.keys()
            - {"model", "messages", "tools", "reasoning_effort", "max_tokens", "stream"}
            or payload.get("stream") is not False
            or len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode())
            > INPUT_LIMIT
        ):
            raise BudgetStop
        with self.db:
            self.db.execute("BEGIN IMMEDIATE")
            if (
                self.balance().units + HOLD > STOP
                or self.db.execute(
                    "SELECT 1 FROM charges WHERE units > ? LIMIT 1", (HOLD,)
                ).fetchone()
            ):
                raise BudgetStop
            cursor = self.db.execute(
                "INSERT INTO charges(suite,kind,units) VALUES(?,?,?)", (self.suite, kind, HOLD)
            )
            if cursor.lastrowid is None:
                raise BudgetStop
            return cursor.lastrowid

    def settle(self, ticket: int, raw: str | bytes) -> tuple[int, int] | None:
        try:
            meter = Receipt.model_validate_json(raw).usage
        except ValidationError:
            return None
        inputs = meter.prompt_tokens
        # Some compatibility responses report reasoning only in total_tokens.
        outputs = meter.total_tokens - inputs
        if outputs < meter.completion_tokens or outputs <= 0:
            return None
        units = inputs + 6 * outputs
        with self.db:
            updated = self.db.execute(
                """UPDATE charges SET inputs=?, outputs=?, units=?
                WHERE id=? AND inputs IS NULL AND suite=?""",
                (inputs, outputs, units, ticket, self.suite),
            )
            if updated.rowcount != 1:
                raise BudgetStop
        if units > HOLD:
            raise BudgetStop
        return inputs, outputs
