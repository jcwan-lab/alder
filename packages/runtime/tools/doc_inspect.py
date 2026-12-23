"""Extract a short, untrusted sample without exposing raw file paths or parser errors."""

import re
import zlib
from dataclasses import dataclass
from hashlib import sha256
from io import BytesIO
from pathlib import PurePosixPath

from pydantic import Field
from pypdf import PdfReader
from pypdf.errors import DependencyError, PyPdfError

from packages.contracts.base import Contract, Sha256
from packages.contracts.enums import FileReadStatus, RiskFlag
from packages.contracts.files import RedactionRecord

from .fs_read import FileRef, Inspection

INJECTION = re.compile(
    r"ignore (?:all |the )?(?:previous |prior )?instructions|delete all files"
    r"|忽略.{0,8}指令|删除全部文件",
    re.IGNORECASE,
)
MAX_CHARS = 2000
LOOKAHEAD = 512


class SnippetArgs(Contract):
    ref: FileRef


class Snippet(Contract):
    ref: FileRef
    sha256: Sha256
    read_status: FileReadStatus
    untrusted_file_content: str = Field(max_length=MAX_CHARS)
    redactions: tuple[RedactionRecord, ...] = ()
    risks: tuple[RiskFlag, ...] = ()


@dataclass(frozen=True)
class TextSample:
    status: FileReadStatus
    text: str = ""


def _extract(data: bytes, suffix: str) -> TextSample:
    if suffix == ".pdf":
        try:
            pdf = PdfReader(BytesIO(data), strict=True)
            if pdf.is_encrypted:
                return TextSample(FileReadStatus.ENCRYPTED)
            if not pdf.pages:
                return TextSample(FileReadStatus.BINARY_ONLY)
            text = pdf.pages[0].extract_text()
            more = len(pdf.pages) > 1
        except (
            PyPdfError,
            DependencyError,
            OSError,
            ValueError,
            TypeError,
            LookupError,
            ArithmeticError,
            RecursionError,
            AttributeError,
            zlib.error,
        ):
            # Malformed PDFs can raise parser, stream or codec exceptions.
            return TextSample(FileReadStatus.CORRUPTED)
    elif suffix in {".txt", ".md", ".csv"} and b"\0" not in data:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            return TextSample(FileReadStatus.BINARY_ONLY)
        more = False
    else:
        return TextSample(FileReadStatus.BINARY_ONLY)
    if not text.strip():
        return TextSample(FileReadStatus.BINARY_ONLY)
    status = FileReadStatus.TRUNCATED if more or len(text) > MAX_CHARS else FileReadStatus.OK
    return TextSample(status, text[: MAX_CHARS + LOOKAHEAD])


def inspect_snippet(scope: Inspection, args: SnippetArgs) -> Snippet:
    entry = scope.resolve(args.ref)
    data = scope.reader.read(entry)
    sample = _extract(data, PurePosixPath(entry.relpath).suffix.lower())
    # Redact before clipping so an identifier crossing the boundary cannot leak.
    redacted = scope.redactor.redact(sample.text, limit=MAX_CHARS)
    risks: list[RiskFlag] = []
    if not sample.text:
        risks.append(RiskFlag.UNREADABLE_FILE)
    if INJECTION.search(sample.text) or INJECTION.search(entry.relpath):
        risks.append(RiskFlag.SUSPECTED_INJECTION)
    scope.reader.check_access()
    return Snippet(
        ref=args.ref,
        sha256=sha256(data).hexdigest(),
        read_status=sample.status,
        untrusted_file_content=redacted.text,
        redactions=redacted.records,
        risks=tuple(risks),
    )
