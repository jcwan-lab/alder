"""Bounded, local filing strategy. This graph ends before the review checkpoint."""

from datetime import UTC, datetime
from pathlib import PurePosixPath
from typing import TypedDict
from uuid import uuid4

from langgraph.graph import END, START, StateGraph

from alder.contracts.enums import ChangeOpType
from alder.contracts.filing import Choice, Layout
from alder.contracts.plan import ChangeOp, ChangePlan
from alder.contracts.sandbox import Reader
from alder.runtime.runner import GraphRun
from alder.tools.fs_read import Inspection, ListArgs
from alder.tools.hash_tools import HashArgs, compute_hashes


class Progress(TypedDict):
    refs: tuple[str, ...]
    proposal: ChangePlan | None


def propose(reader: Reader, run_id: str, version: int, choice: Choice) -> ChangePlan | None:
    scope = Inspection(reader)

    def collect(state: Progress) -> Progress:
        refs: list[str] = []
        offset = 0
        while True:
            page = scope.page(ListArgs(depth=1, offset=offset, limit=50))
            for entry in page.entries:
                if entry.ref and entry.suffix.lower() in (".pdf", ".txt", ".md"):
                    refs.append(entry.ref)
            if len(refs) > 12:
                raise ValueError("Narrow the root before proceeding")
            if page.next_offset is None:
                return Progress(refs=tuple(refs), proposal=None)
            offset = page.next_offset

    def compare(state: Progress) -> Progress:
        if not state["refs"]:
            return state
        hashes = compute_hashes(scope, HashArgs(refs=state["refs"]))
        duplicates = {ref for group in hashes.duplicates for ref in group[1:]}
        ops: list[ChangeOp] = []
        for item in hashes.files:
            name = scope.resolve(item.ref).relpath
            if len(name.encode()) > 180 or not name.isprintable():
                raise ValueError("Unsafe display name")
            suffix = PurePosixPath(name).suffix[1:].upper()
            folder = choice.folder or ("Archive" if choice.option == Layout.ARCHIVE else suffix)
            duplicate = item.ref in duplicates
            ops.append(
                ChangeOp(
                    op_id=uuid4().hex,
                    source_relpath=name,
                    source_sha256=item.sha256,
                    op_type=ChangeOpType.FLAG_DUPLICATE if duplicate else ChangeOpType.MOVE,
                    target_relpath=None if duplicate else f"{folder}/{name}",
                    reason="duplicate" if duplicate else "layout",
                    confidence=1.0,
                )
            )
        plan = ChangePlan(
            run_id=run_id,
            plan_id=uuid4().hex,
            plan_version=version,
            summary="Local documents",
            created_at=datetime.now(UTC),
            ops=tuple(ops),
        )
        return Progress(refs=state["refs"], proposal=plan)

    graph = StateGraph(Progress)
    graph.add_node("collect", collect)
    graph.add_node("compare", compare)
    graph.add_edge(START, "collect")
    graph.add_edge("collect", "compare")
    graph.add_edge("compare", END)
    output = GraphRun(graph, recursion_limit=4).start(Progress(refs=(), proposal=None))
    return output.value["proposal"]
