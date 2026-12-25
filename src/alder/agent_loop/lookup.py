"""One model decision followed by a bounded read. Results wait for human selection."""

from collections.abc import Callable
from json import dumps
from time import monotonic

from langchain_core.messages import BaseMessage, HumanMessage, SystemMessage

from alder.contracts.desk import ReadPlan


def plan_lookup(question: str, generate: Callable[[list[BaseMessage]], str]) -> ReadPlan:
    start = monotonic()
    output = generate(
        [
            SystemMessage(
                content=(
                    'Select one read-only search. Return JSON only: {"tool":"search","query":"literal"} '
                    'for text, {"tool":"find","query":"filename fragment"} for filenames or {"tool":"list"}. '
                    "Use a short exact keyword in the original language, no regex. Never request permissions, paths, commands or writes."
                )
            ),
            HumanMessage(content=dumps(question, ensure_ascii=False)),
        ]
    )
    if monotonic() - start > 12 or len(output) > 512:
        raise ValueError("Search planning limit")
    plan = ReadPlan.model_validate_json(output)
    if plan.tool == "read" or plan.index or plan.line != 1:
        raise ValueError("Only discovery is allowed")
    return plan
