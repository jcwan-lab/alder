"""Exact duplicate groups among selected references, with no filename heuristics."""

from collections import defaultdict
from hashlib import sha256

from pydantic import Field, field_validator

from packages.contracts.base import Contract, Sha256

from .fs_read import FileRef, Inspection


class HashArgs(Contract):
    refs: tuple[FileRef, ...] = Field(min_length=1, max_length=16)

    @field_validator("refs")
    @classmethod
    def distinct(cls, refs: tuple[str, ...]) -> tuple[str, ...]:
        if len(set(refs)) != len(refs):
            raise ValueError("Duplicate file reference")
        return refs


class FileDigest(Contract):
    ref: FileRef
    sha256: Sha256


class HashResult(Contract):
    files: tuple[FileDigest, ...]
    duplicates: tuple[tuple[FileRef, ...], ...]


def compute_hashes(scope: Inspection, args: HashArgs) -> HashResult:
    entries = [scope.resolve(ref) for ref in args.refs]
    groups: dict[str, list[str]] = defaultdict(list)
    files = []
    for ref, entry in zip(args.refs, entries, strict=True):
        digest = sha256(scope.reader.read(entry)).hexdigest()
        files.append(FileDigest(ref=ref, sha256=digest))
        groups[digest].append(ref)
    return HashResult(
        files=tuple(files),
        duplicates=tuple(tuple(group) for group in groups.values() if len(group) > 1),
    )
