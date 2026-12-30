"""One isolated live run. Only the verifier supplies the key via private stdin."""

import json
import sys
from dataclasses import asdict
from pathlib import Path
from unittest.mock import patch

from pydantic import SecretStr, ValidationError

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT), str(ROOT / "tests")]


def run(suite: str, secret: SecretStr) -> int:
    from test_project_replay import replay

    from alder.agent_loop.evidence import EvidenceChoice
    from alder.contracts.model_options import Selection
    from alder.contracts.settings import GeminiModel
    from alder.contracts.tool_calling import Object
    from alder.models.local_chat import LocalChat
    from alder.tools.workspace.list_workspace_files import Query
    from apps.sidecar.schemas.conversations import Answer, SendMessage
    from apps.sidecar.services.conversations import Conversations
    from apps.sidecar.services.tasks import TaskService
    from dev.gemini_budget import LEDGER, Budget, BudgetStop
    from dev.verify_gemini import DESTINATION

    model = GeminiModel.model_validate({**DESTINATION, "api_key": secret})
    chat = Conversations()
    usage: list[tuple[int, int]] = []
    source_filters: list[bool] = []
    choices: list[str] = []
    replies: list[str] = []
    budget = Budget(LEDGER, suite)
    sync_request = LocalChat._request
    request = LocalChat.tool_response
    issues: list[str] = []
    validate = EvidenceChoice.model_validate
    send = chat.send

    validate_listing = Query.model_validate

    def listing(arguments: Object, *, strict: bool) -> Query:
        query = validate_listing(arguments, strict=strict)
        source_filters.append(bool(query.source_only))
        return query

    def selected(arguments: Object, *, strict: bool) -> EvidenceChoice:
        try:
            choice = validate(arguments, strict=strict)
        except ValidationError as exc:
            for error in exc.errors(include_input=False, include_context=False):
                field = next(
                    (part for part in error["loc"] if part in {"source", "also"}),
                    "selection",
                )
                issues.append(f"{field}:{error['type']}")
            raise
        choices.append("+".join((choice.source, *choice.also)))
        return choice

    async def measured(client: LocalChat, payload: dict[str, object]) -> str:
        if client.server != model:
            raise BudgetStop
        ticket = budget.reserve("chat", payload)
        raw = await request(client, payload)
        if receipt := budget.settle(ticket, raw):
            usage.append(receipt)
        return raw

    def probe(
        client: LocalChat,
        method: str,
        path: str,
        *,
        payload: dict[str, object] | None = None,
        params: dict[str, str] | None = None,
    ) -> bytes:
        if client.server != model:
            raise BudgetStop
        if (method, path) == ("GET", "/models") and payload is None:
            return sync_request(client, method, path, params=params)
        if (method, path) != ("POST", "/chat/completions") or not payload:
            raise BudgetStop
        ticket = budget.reserve("probe", payload)
        raw = sync_request(client, method, path, payload=payload)
        budget.settle(ticket, raw)
        return raw

    def observe(message: SendMessage, tasks: TaskService) -> Answer:
        answer = send(message, tasks)
        replies.append(answer.text[:900])
        return answer

    try:
        with patch.object(LocalChat, "_request", probe):
            session = chat.connect(model).session
            catalog = chat.discover(session)
        selection = Selection(revision=catalog.revision, model=model.model, effort="medium")
        print("CONNECTED")
        success = True
        with (
            patch.object(LocalChat, "_request", probe),
            patch.object(LocalChat, "tool_response", measured),
            patch.object(LocalChat, "stream_complete", side_effect=BudgetStop),
            patch.object(EvidenceChoice, "model_validate", staticmethod(selected)),
            patch.object(chat, "send", observe),
            patch.object(Query, "model_validate", staticmethod(listing)),
        ):
            for i in range(1, 4 if suite == "check" else 2):
                for row in replay(
                    chat,
                    session,
                    selection,
                    follow_ups_only=suite == "follow" or i > 1,
                ):
                    success &= row.matches_trace()
                    report = dict(
                        round=i,
                        **asdict(row),
                        usage=usage,
                        reply=replies,
                        selection=choices,
                        passed=row.matches_trace(),
                        source_filters=source_filters,
                        issues=issues,
                    )
                    line = json.dumps(report, ensure_ascii=False)
                    if secret.get_secret_value() in line:
                        raise ValueError("Unexpected sensitive response")
                    print(line)
                    choices.clear()
                    source_filters.clear()
                    issues.clear()
                    usage.clear()
                    replies.clear()
        return 0 if success else 1
    except BudgetStop:
        print("BUDGET_STOP")
        return 3
    finally:
        chat.disconnect()
        print("BUDGET", budget.balance())
        budget.db.close()


if __name__ == "__main__":
    if sys.argv[1:] not in (["check"], ["follow"]) or sys.stdin.isatty():
        sys.exit(2)
    try:
        sys.exit(run(sys.argv[1], SecretStr(sys.stdin.buffer.read(2049).decode("ascii"))))
    except (ValueError, TypeError, RuntimeError, OSError, ImportError, AssertionError) as exc:
        print("STOPPED", type(exc).__name__)
        sys.exit(2)
