"""Only the explicitly reviewed field can change. Pending suggestions never reach disk."""

from collections.abc import Callable
from dataclasses import dataclass
from time import monotonic
from uuid import uuid4

from alder.contracts.projects import (
    MemoryDecision,
    MemoryDraft,
    MemoryPreview,
    MemoryReceipt,
    ProjectRecord,
    ProjectRef,
)
from alder.contracts.workspaces import WorkspaceRecord
from alder.storage.history import PlanConflict
from alder.storage.projects import ProjectStore
from alder.storage.workspaces import WorkspaceStore

from .workspaces import _SECRET


@dataclass(frozen=True)
class Pending:
    preview: MemoryPreview
    expires: float
    station: WorkspaceRecord | None
    epoch: int


class ProjectMemories:
    def __init__(self, projects: ProjectStore, stations: WorkspaceStore) -> None:
        self.projects = projects
        self.stations = stations
        self.revision: Callable[[], int] = lambda: 0
        self.pending: dict[str, Pending] = {}

    def clear(self) -> None:
        self.pending.clear()

    def project(self, draft: ProjectRef) -> ProjectRecord:
        project = self.projects.find(draft.project_id)
        if (
            project is None
            or project.station_id != draft.station_id
            or project.revision != draft.revision
        ):
            raise PlanConflict
        return project

    def preview(self, draft: MemoryDraft) -> MemoryPreview:
        project = self.project(draft)
        station = (
            self.stations.find(draft.station_id) if draft.station_id != draft.project_id else None
        )
        if (draft.field == "station_guide" and station is None) or _SECRET.search(draft.value):
            raise PlanConflict
        previous = {
            "objective": project.profile.objective,
            "background": project.profile.background,
            "guide": project.profile.guide,
            "station_guide": station.profile.guide if station else None,
        }[draft.field]
        preview = MemoryPreview(**draft.model_dump(), previous=previous, candidate_id=uuid4().hex)
        now = monotonic()
        self.pending = {k: v for k, v in self.pending.items() if v.expires > now}
        if len(self.pending) >= 16:
            self.pending.pop(next(iter(self.pending)))
        self.pending[preview.candidate_id] = Pending(preview, now + 300, station, self.revision())
        return preview

    def decide(self, decision: MemoryDecision) -> MemoryReceipt:
        key = decision.candidate_id
        if not decision.confirm:
            self.pending.pop(key, None)
            return MemoryReceipt(candidate_id=key)
        receipt = self.projects.receipt(key, self.stations)
        if receipt is not None:
            return receipt
        item = self.pending.pop(key, None)
        if item is None or item.expires <= monotonic() or item.epoch != self.revision():
            raise PlanConflict
        if (
            item.preview.field == "station_guide"
            and self.stations.find(item.preview.station_id) != item.station
        ):
            raise PlanConflict
        return self.projects.confirm(item.preview, self.stations)
