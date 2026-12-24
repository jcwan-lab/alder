"""Each iteration produces a typed decision, followed by at most one observation."""

from typing import NotRequired, TypedDict

from alder.contracts.base import Contract, Text
from alder.tools.doc_inspect import Snippet, SnippetArgs
from alder.tools.fs_read import DirectoryPage, ListArgs
from alder.tools.hash_tools import HashArgs, HashResult

type ToolInput = ListArgs | HashArgs | SnippetArgs
type Observation = DirectoryPage | HashResult | Snippet


class Finish(Contract):
    answer: Text


type Decision = ToolInput | Finish


class Step(Contract):
    request: ToolInput
    observation: Observation


class LoopState(TypedDict):
    goal: str
    steps: tuple[Step, ...]
    decision: NotRequired[Decision]


class LoopResult(Contract):
    answer: Text
    steps: tuple[Step, ...]
