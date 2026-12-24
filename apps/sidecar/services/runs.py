"""The only desktop inspection currently available uses private synthetic fixtures."""

from pathlib import Path
from tempfile import TemporaryDirectory

from pydantic import ValidationError

from alder.agent_loop.engine import run_loop
from alder.agent_loop.guards import LoopStopped
from alder.agent_loop.state import LoopResult
from alder.contracts.tasks import SampleFile, SampleReport
from alder.models.sample import SamplePlanner
from alder.tools.doc_inspect import Snippet
from alder.tools.fs_read import DirectoryPage
from alder.tools.hash_tools import HashResult
from apps.sidecar.services.sandboxes import InspectionGrant
from evals.demo_seed import receipt_samples


class SampleUnavailable(RuntimeError):
    """The fixed sample could not be verified."""


def _report(result: LoopResult) -> SampleReport:
    page, hashes, *snippets = (step.observation for step in result.steps)
    if not isinstance(page, DirectoryPage) or not isinstance(hashes, HashResult):
        raise SampleUnavailable
    duplicates = {ref for group in hashes.duplicates for ref in group[1:]}
    files: list[SampleFile] = []
    for entry, digest, sample in zip(page.entries, hashes.files, snippets, strict=True):
        if (
            not isinstance(sample, Snippet)
            or sample.ref != entry.ref
            or sample.ref != digest.ref
            or sample.sha256 != digest.sha256
        ):
            raise SampleUnavailable
        files.append(
            SampleFile.model_validate(
                {
                    "name": entry.untrusted_path,
                    "evidence": sample.untrusted_file_content.strip(),
                    "duplicate": sample.ref in duplicates,
                }
            )
        )
    return SampleReport(files=tuple(files), steps=len(result.steps))


def inspect_sample() -> SampleReport:
    try:
        with TemporaryDirectory(prefix="alder-receipts-") as folder:
            root = Path(folder)
            for name, data in receipt_samples().items():
                with (root / name).open("xb") as stream:
                    stream.write(data)
            grant = InspectionGrant(root)
            try:
                return _report(
                    run_loop("Inspect sample receipts", SamplePlanner(), reader=grant.reader)
                )
            finally:
                grant.revoke()
    except (OSError, ValueError, ValidationError, LoopStopped) as exc:
        raise SampleUnavailable from exc
