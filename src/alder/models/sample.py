"""A reproducible model-free policy for the four synthetic receipt PDFs."""

from alder.agent_loop.guards import LoopStopped
from alder.agent_loop.state import Decision, Finish, Step
from alder.tools.doc_inspect import SnippetArgs
from alder.tools.fs_read import DirectoryPage, ListArgs
from alder.tools.hash_tools import HashArgs


class SamplePlanner:
    def decide(self, goal: str, steps: tuple[Step, ...]) -> Decision:
        if not steps:
            return ListArgs(depth=1)
        page = steps[0].observation
        if not isinstance(page, DirectoryPage) or page.truncated:
            raise LoopStopped("Incomplete sample")
        refs = tuple(entry.ref for entry in page.entries if entry.ref)
        if len(refs) != 4:
            raise LoopStopped("Unexpected sample size")
        if len(steps) == 1:
            return HashArgs(refs=refs)
        index = len(steps) - 2
        if index < len(refs):
            return SnippetArgs(ref=refs[index])
        return Finish(answer="Sample inspection complete")
