"""Versioned, closed protocol. No arbitrary tool, path or program arguments."""

from typing import Annotated, Literal

from pydantic import BaseModel, Field, TypeAdapter

from alder.contracts.base import Contract
from alder.contracts.coordinator import Request as CoordinatorQuery
from alder.contracts.coordinator import State as CoordinatorState
from alder.contracts.desk import DeskRequest, DeskResult
from alder.contracts.feishu import Request as FeishuQuery
from alder.contracts.feishu import State as FeishuState
from alder.contracts.filing import (
    Approval,
    ConversationRef,
    ConversationsPage,
    ConversationTitle,
    FileSnapshot,
    FileStart,
    Grant,
    HistoryPage,
    HistoryQuery,
    HostSelection,
    Resolve,
    Revision,
)
from alder.contracts.memory import MemoryQuery, MemorySuggestions
from alder.contracts.model_options import CatalogQuery, ModelCatalog
from alder.contracts.preferences import (
    MemorySettings,
    Preference,
    PreferenceCreate,
    PreferencePage,
    PreferenceQuery,
    PreferenceRef,
    PreferenceUpdate,
)
from alder.contracts.projects import (
    MemoryDecision,
    MemoryDraft,
    MemoryPreview,
    MemoryReceipt,
    ProjectPage,
    ProjectRecord,
    ProjectRef,
    ProjectSave,
)
from alder.contracts.settings import ChatModelConfig, ProfileState
from alder.contracts.tasks import (
    ArtifactPage,
    Control,
    PageRequest,
    Replay,
    RunPage,
    RunQuery,
    RunRef,
    SampleReport,
    Snapshot,
    StartRun,
    Subscription,
)
from alder.contracts.work import Page as WorkPage
from alder.contracts.work import ReferenceErrorCode
from alder.contracts.work import Request as WorkQuery
from alder.contracts.workspaces import (
    FolderPreview,
    WorkspacePage,
    WorkspaceQuery,
    WorkspaceRecord,
    WorkspaceRef,
    WorkspaceSave,
)
from apps.sidecar.schemas.conversations import (
    Answer,
    ChatError,
    Connected,
    Disconnected,
    SendMessage,
)

MAX_FRAME = 256 * 1024
RequestId = Annotated[int, Field(strict=True, ge=1, le=9007199254740991)]


class RoutingHeader(BaseModel):
    """Only to correlate rejected frames. Never passed to a service."""

    id: RequestId
    command: Literal[
        "health",
        "inspect_sample",
        "disconnect_model",
        "disconnect_provider",
        "test_connection",
        "restore_connection",
        "read_profile",
        "write_profile",
        "list_models",
        "send_message",
        "coordinate",
        "feishu",
        "work_sessions",
        "start_run",
        "get_run",
        "list_runs",
        "subscribe_run",
        "get_artifact_page",
        "pause_run",
        "resume_run",
        "cancel_run",
        "desk_action",
        "inspect_workspace",
        "discard_workspace",
        "delete_workspace",
        "save_workspace",
        "list_workspaces",
        "authorize_root",
        "start_file_run",
        "get_file_run",
        "subscribe_file_run",
        "resolve_decision",
        "revise_plan",
        "approve_plan",
        "rollback_run",
        "revoke_root",
        "list_conversations",
        "get_conversation",
        "rename_conversation",
        "delete_conversation",
        "save_project",
        "delete_project",
        "list_projects",
        "suggest_memory",
        "preview_memory",
        "resolve_memory",
        "list_preferences",
        "save_preference",
        "update_preference",
        "forget_preference",
        "set_memory_enabled",
    ]


class Envelope(Contract):
    protocol: Annotated[int, Field(strict=True, ge=1, le=1)]
    id: RequestId


class SimpleRequest(Envelope):
    command: Literal["health", "inspect_sample", "disconnect_model"]


class ConnectRequest(Envelope):
    command: Literal["test_connection", "restore_connection"]
    payload: ChatModelConfig


class CatalogRequest(Envelope):
    command: Literal["list_models", "disconnect_provider"]
    payload: CatalogQuery


class MessageRequest(Envelope):
    command: Literal["send_message"]
    payload: SendMessage


class ReadProfileRequest(Envelope):
    command: Literal["read_profile"]


class WriteProfileRequest(Envelope):
    command: Literal["write_profile"]
    payload: ProfileState


class StartRunRequest(Envelope):
    command: Literal["start_run"]
    payload: StartRun


class GetRunRequest(Envelope):
    command: Literal["get_run"]
    payload: RunRef


class ListRunsRequest(Envelope):
    command: Literal["list_runs"]
    payload: RunQuery


class SubscribeRunRequest(Envelope):
    command: Literal["subscribe_run"]
    payload: Subscription


class GetArtifactPageRequest(Envelope):
    command: Literal["get_artifact_page"]
    payload: PageRequest


class PauseRunRequest(Envelope):
    command: Literal["pause_run"]
    payload: Control


class ResumeRunRequest(Envelope):
    command: Literal["resume_run"]
    payload: Control


class CancelRunRequest(Envelope):
    command: Literal["cancel_run"]
    payload: Control


class AuthorizeRootRequest(Envelope):
    command: Literal["authorize_root"]
    payload: HostSelection


class StartFileRunRequest(Envelope):
    command: Literal["start_file_run"]
    payload: FileStart


class GetFileRunRequest(Envelope):
    command: Literal["get_file_run"]
    payload: RunRef


class SubscribeFileRunRequest(Envelope):
    command: Literal["subscribe_file_run"]
    payload: Subscription


class ResolveDecisionRequest(Envelope):
    command: Literal["resolve_decision"]
    payload: Resolve


class RevisePlanRequest(Envelope):
    command: Literal["revise_plan"]
    payload: Revision


class ApprovePlanRequest(Envelope):
    command: Literal["approve_plan"]
    payload: Approval


class RollbackRunRequest(Envelope):
    command: Literal["rollback_run"]
    payload: Control


class RevokeRootRequest(Envelope):
    command: Literal["revoke_root"]
    payload: Control


class DeskAction(Envelope):
    command: Literal["desk_action"]
    payload: DeskRequest


class InspectWorkspaceRequest(Envelope):
    command: Literal["inspect_workspace"]
    payload: HostSelection


class DiscardWorkspaceRequest(Envelope):
    command: Literal["discard_workspace"]
    payload: WorkspaceRef


class DeleteWorkspaceRequest(Envelope):
    command: Literal["delete_workspace"]
    payload: WorkspaceRef


class SaveWorkspaceRequest(Envelope):
    command: Literal["save_workspace"]
    payload: WorkspaceSave


class ListWorkspacesRequest(Envelope):
    command: Literal["list_workspaces"]
    payload: WorkspaceQuery


class ListConversationsRequest(Envelope):
    command: Literal["list_conversations"]
    payload: RunQuery


class RenameConversationRequest(Envelope):
    command: Literal["rename_conversation"]
    payload: ConversationTitle


class DeleteConversationRequest(Envelope):
    command: Literal["delete_conversation"]
    payload: ConversationRef


class GetConversationRequest(Envelope):
    command: Literal["get_conversation"]
    payload: HistoryQuery


class ListPreferencesRequest(Envelope):
    command: Literal["list_preferences"]
    payload: PreferenceQuery


class SavePreferenceRequest(Envelope):
    command: Literal["save_preference"]
    payload: PreferenceCreate


class UpdatePreferenceRequest(Envelope):
    command: Literal["update_preference"]
    payload: PreferenceUpdate


class ForgetPreferenceRequest(Envelope):
    command: Literal["forget_preference"]
    payload: PreferenceRef


class SetMemoryEnabledRequest(Envelope):
    command: Literal["set_memory_enabled"]
    payload: MemorySettings


class SaveProjectRequest(Envelope):
    command: Literal["save_project"]
    payload: ProjectSave


class DeleteProjectRequest(Envelope):
    command: Literal["delete_project"]
    payload: ProjectRef


class ListProjectsRequest(Envelope):
    command: Literal["list_projects"]
    payload: WorkspaceQuery


class SuggestMemoryRequest(Envelope):
    command: Literal["suggest_memory"]
    payload: MemoryQuery


class PreviewMemoryRequest(Envelope):
    command: Literal["preview_memory"]
    payload: MemoryDraft


class ResolveMemoryRequest(Envelope):
    command: Literal["resolve_memory"]
    payload: MemoryDecision


class WorkRequest(Envelope):
    command: Literal["work_sessions"]
    payload: WorkQuery


class FeishuRequest(Envelope):
    command: Literal["feishu"]
    payload: FeishuQuery


class CoordinatorRequest(Envelope):
    command: Literal["coordinate"]
    payload: CoordinatorQuery


TaskRequest = (
    WorkRequest
    | FeishuRequest
    | CoordinatorRequest
    | ReadProfileRequest
    | WriteProfileRequest
    | StartRunRequest
    | GetRunRequest
    | ListRunsRequest
    | SubscribeRunRequest
    | GetArtifactPageRequest
    | PauseRunRequest
    | ResumeRunRequest
    | CancelRunRequest
    | AuthorizeRootRequest
    | StartFileRunRequest
    | GetFileRunRequest
    | SubscribeFileRunRequest
    | ResolveDecisionRequest
    | RevisePlanRequest
    | ApprovePlanRequest
    | RollbackRunRequest
    | RevokeRootRequest
    | DeskAction
    | InspectWorkspaceRequest
    | DiscardWorkspaceRequest
    | DeleteWorkspaceRequest
    | SaveWorkspaceRequest
    | ListWorkspacesRequest
    | ListConversationsRequest
    | GetConversationRequest
    | RenameConversationRequest
    | DeleteConversationRequest
    | SaveProjectRequest
    | DeleteProjectRequest
    | ListProjectsRequest
    | SuggestMemoryRequest
    | PreviewMemoryRequest
    | ResolveMemoryRequest
    | ListPreferencesRequest
    | SavePreferenceRequest
    | UpdatePreferenceRequest
    | ForgetPreferenceRequest
    | SetMemoryEnabledRequest
)

Request = TypeAdapter(
    Annotated[
        SimpleRequest | ConnectRequest | CatalogRequest | MessageRequest | TaskRequest,
        Field(discriminator="command"),
    ]
)


class Health(Contract):
    status: Literal["ok"] = "ok"
    version: str = "1.0.1"
    database_backend: Literal["sqlite"] = "sqlite"


class Reply(Contract):
    protocol: Literal[1] = 1
    id: RequestId
    result: (
        Health
        | FeishuState
        | CoordinatorState
        | WorkPage
        | ProfileState
        | SampleReport
        | ModelCatalog
        | Connected
        | Disconnected
        | Answer
        | Snapshot
        | Replay
        | ArtifactPage
        | RunPage
        | FileSnapshot
        | Grant
        | ConversationsPage
        | HistoryPage
        | ConversationTitle
        | ConversationRef
        | DeskResult
        | FolderPreview
        | WorkspaceRef
        | WorkspaceRecord
        | WorkspacePage
        | ProjectRecord
        | ProjectRef
        | ProjectPage
        | MemorySuggestions
        | MemoryPreview
        | MemoryReceipt
        | Preference
        | PreferenceRef
        | PreferencePage
        | MemorySettings
    )


class StreamChunk(Contract):
    protocol: Literal[1] = 1
    id: RequestId
    event: Literal["chunk"] = "chunk"
    delta: str = Field(min_length=1, max_length=16384)


class StreamThinking(Contract):
    protocol: Literal[1] = 1
    id: RequestId
    event: Literal["thinking"] = "thinking"
    delta: str = Field(min_length=1, max_length=16384)


class StreamStep(Contract):
    protocol: Literal[1] = 1
    id: RequestId
    event: Literal["step"] = "step"
    step: Literal["workspace_search", "thinking", "answering", "reset"]


class Failure(Contract):
    protocol: Literal[1] = 1
    id: RequestId | None = None
    error: (
        ChatError
        | ReferenceErrorCode
        | Literal[
            "invalid_request",
            "unavailable",
            "frame_too_large",
            "selection_invalid",
            "catalog_denied",
            "catalog_limited",
            "session_expired",
            "run_conflict",
            "plan_conflict",
            "busy",
        ]
    )
