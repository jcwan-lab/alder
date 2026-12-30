"""Synthetic replay costs only. No network, user data, or real ledger."""

import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock

import pytest
from pydantic import SecretStr

from alder.models.local_chat import LocalChat
from dev import gemini_budget, gemini_replay
from dev.gemini_budget import HOLD, STOP, Balance, Budget, BudgetStop
from dev.verify_gemini import DESTINATION

PAYLOAD: dict[str, object] = {
    "model": DESTINATION["model"],
    "messages": [{"role": "user", "content": "hello"}],
    "max_tokens": 4096,
    "stream": False,
}


def receipt(total: int = 150) -> str:
    return json.dumps(
        {"usage": {"prompt_tokens": 100, "completion_tokens": 10, "total_tokens": total}}
    )


def test_charge_includes_thinking_and_settles_only_once(tmp_path: Path) -> None:
    ledger = Budget(tmp_path / "ledger", "follow")
    ticket = ledger.reserve("probe", PAYLOAD)
    assert ledger.balance() == Balance(1, 1, 0, 0, HOLD)
    assert ledger.settle(ticket, receipt().encode()) == (100, 50)
    with pytest.raises(BudgetStop):
        ledger.settle(ticket, receipt(110))
    assert ledger.balance() == Balance(1, 0, 100, 50, 400)
    ledger.db.close()


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "{}",
        '{"usage":{}}',
        receipt(109),
        receipt(99),
        receipt().replace("100", "true"),
        receipt().replace("100", "-1"),
    ],
)
def test_no_refund_on_incomplete_usage(tmp_path: Path, raw: str) -> None:
    ledger = Budget(tmp_path / "ledger", "follow")
    assert ledger.settle(ledger.reserve("chat", PAYLOAD), raw) is None
    assert ledger.balance() == Balance(1, 1, 0, 0, HOLD)
    ledger.db.close()


@pytest.mark.parametrize(
    "change",
    [
        {"model": "other"},
        {"service_tier": "priority"},
        {"stream": True},
        {"max_tokens": True},
        {"max_tokens": 8193},
        {"max_tokens": 0},
        {"messages": ["字" * 22000]},
        {"unknown": False},
    ],
)
def test_reject_unpriced_payload(tmp_path: Path, change: dict[str, object]) -> None:
    ledger = Budget(tmp_path / "ledger", "check")
    with pytest.raises(BudgetStop):
        ledger.reserve("chat", PAYLOAD | change)
    assert ledger.balance().requests == 0
    ledger.db.close()


def test_unexpected_cost_halts_future_workers(tmp_path: Path) -> None:
    path = tmp_path / "ledger"
    ledger = Budget(path, "check")
    with pytest.raises(BudgetStop):
        ledger.settle(ledger.reserve("chat", PAYLOAD), receipt(30000))
    ledger.db.close()
    new = Budget(path, "follow")
    with pytest.raises(BudgetStop):
        new.reserve("chat", PAYLOAD)
    new.db.close()


def test_concurrent_lost_receipts_block_even_next_probe(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    path = tmp_path / "ledger"

    def attempt(suite: str) -> bool:
        ledger = Budget(path, suite)
        try:
            ledger.reserve("chat", PAYLOAD)
            return True
        except BudgetStop:
            return False
        finally:
            ledger.db.close()

    with ThreadPoolExecutor(max_workers=4) as pool:
        assert sum(pool.map(attempt, ["check", "follow"] * 8)) == STOP // HOLD
    monkeypatch.setattr(gemini_budget, "LEDGER", path)
    request = Mock(side_effect=AssertionError("billable probe"))
    monkeypatch.setattr(LocalChat, "_request", request)
    assert gemini_replay.run("follow", SecretStr("synthetic")) == 3
    request.assert_not_called()


@pytest.mark.parametrize("block_chat", [False, True])
def test_worker_charges_probe_and_every_tool_request(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    block_chat: bool,
) -> None:
    import test_project_replay as cases
    from test_project_tools import key, result

    from alder.contracts.model_options import ModelCatalog, ModelEntry

    path = tmp_path / "ledger"
    monkeypatch.setattr(gemini_budget, "LEDGER", path)
    if block_chat:
        # Enough for the probe hold, then too little to send the chat.
        monkeypatch.setattr(gemini_budget, "STOP", HOLD)
    monkeypatch.setattr(cases, "CASES", (cases.Case("Discuss only", previous="Discuss"),))
    monkeypatch.setattr(
        cases.Observation, "matches_trace", lambda row: row.stop == cases.Stop.ANSWER
    )
    model = DESTINATION["model"]

    def discover(self: LocalChat, session: str) -> ModelCatalog:
        return ModelCatalog(
            session=session,
            revision=key(),
            models=(ModelEntry(model=model, efforts=("medium",)),),
        )

    def raw(kind: str) -> str:
        ledger = Budget(path, "follow")
        assert ledger.balance().missing == 1
        assert ledger.db.execute("SELECT kind FROM charges WHERE inputs IS NULL").fetchone() == (
            kind,
        )
        ledger.db.close()
        return json.dumps({**json.loads(result()), **json.loads(receipt())})

    async def chat(self: LocalChat, payload: dict[str, object]) -> str:
        assert not block_chat
        return raw("chat")

    monkeypatch.setattr(LocalChat, "discover", discover)
    monkeypatch.setattr(LocalChat, "_request", lambda *a, **kw: raw("probe").encode())
    monkeypatch.setattr(LocalChat, "tool_response", chat)
    assert gemini_replay.run("follow", SecretStr("synthetic")) == (3 if block_chat else 0)
    ledger = Budget(path, "check")
    n = 1 if block_chat else 2
    assert ledger.balance() == Balance(n, 0, 100 * n, 50 * n, 400 * n)
    ledger.db.close()
