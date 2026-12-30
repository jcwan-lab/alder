"""One short-lived, read-only selection per desktop pipe. No model owns a reader."""

import re
from dataclasses import dataclass
from pathlib import Path
from time import monotonic
from uuid import uuid4

from alder.contracts.sandbox import Root
from alder.contracts.workspaces import (
    Document,
    FolderPreview,
    Source,
    SourceState,
    WorkspaceRecord,
    WorkspaceRef,
    WorkspaceSave,
)
from alder.sandbox.filesystem import WorkspaceReader
from alder.sandbox.policy import PathPolicy, SandboxError
from alder.storage.history import Conflict
from alder.storage.workspaces import WorkspaceStore
from alder.tools.redactor import LocalRedactor

_SECRET = re.compile(
    r"(?i)(?:-----BEGIN [^\n]*PRIVATE KEY|\bBearer\s+|\bsk-[a-z0-9_-]{12,}|(?:api[_-]?key|password|secret|token|密钥|密码)[\"']?\s*[:=])"
)
Version = tuple[int, int, int, int] | SourceState


@dataclass(frozen=True)
class Selection:
    key: str
    root: Root
    versions: tuple[Version, ...]
    expires: float


def _source(
    reader: WorkspaceReader, document: Document, redactor: LocalRedactor | None
) -> tuple[Source, Version]:
    skipped = Source(document=document, state=SourceState.SKIPPED)
    try:
        entry = reader.workspace_entry(document)
        if not entry:
            return Source(document=document, state=SourceState.MISSING), SourceState.MISSING
        version = (entry.inode, entry.size, entry.modified_ns, entry.changed_ns)
        if redactor is None:
            return skipped, version
        raw = reader.read(entry)
    except (SandboxError, OSError):
        return skipped, SourceState.SKIPPED
    try:
        text = raw.decode("utf-8-sig").strip()
    except UnicodeError:
        return skipped, version
    if not text or _SECRET.search(text) or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", text):
        return skipped, version
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    clean = redactor.redact(text, limit=400)
    return Source(
        document=document,
        state=SourceState.READ,
        excerpt=clean.text,
        truncated=len(text) > 400,
        redactions=clean.records,
    ), version


class Workspaces:
    def __init__(self, store: WorkspaceStore) -> None:
        self.store = store
        self._selection: Selection | None = None

    def inspect(self, path: Path) -> FolderPreview:
        self._selection = None
        if path.is_symlink() or not path.is_absolute():
            raise Conflict
        try:
            root = PathPolicy(path).identity
            label = Path(root.path).name
            if not label.strip() or any(ord(c) < 32 for c in label):
                raise Conflict
            self.store.check_project_root(root)
            reader = WorkspaceReader(root, lambda: False)
            redactor = LocalRedactor()
            pairs = [_source(reader, doc, redactor) for doc in Document]
            reader.check_access()
        except SandboxError as exc:
            raise Conflict from exc
        key = uuid4().hex
        self._selection = Selection(key, root, tuple(v for _, v in pairs), monotonic() + 900)
        return FolderPreview(workspace_id=key, label=label, sources=tuple(s for s, _ in pairs))

    def discard(self, ref: WorkspaceRef) -> WorkspaceRef:
        if self._selection and self._selection.key == ref.workspace_id:
            self._selection = None
        return ref

    def save(self, request: WorkspaceSave) -> WorkspaceRecord:
        if request.blank and not request.editing:
            return self.store.blank(request)
        if request.editing:
            return self.store.edit(request)
        pick = self._selection
        if not pick or request.workspace_id != pick.key:
            prior = self.store.find(request.workspace_id)
            if prior and prior.profile == request.profile:
                return prior
            raise Conflict
        self._validate(pick)
        result = WorkspaceRecord(
            workspace_id=pick.key, label=Path(pick.root.path).name, profile=request.profile
        )
        self.store.create(pick.root, result, allow_search=request.allow_search)
        self._selection = None
        return result

    def project_root(self, key: str) -> Root:
        pick = self._selection
        if pick is None or pick.key != key:
            raise Conflict
        self._validate(pick)
        self.store.check_project_root(pick.root)
        return pick.root

    def _validate(self, pick: Selection) -> None:
        if monotonic() >= pick.expires:
            self._selection = None
            raise Conflict
        try:
            reader = WorkspaceReader(pick.root, lambda: False)
            versions = tuple(_source(reader, doc, None)[1] for doc in Document)
            reader.check_access()
            if versions != pick.versions:
                raise Conflict
        except (SandboxError, OSError) as exc:
            raise Conflict from exc
