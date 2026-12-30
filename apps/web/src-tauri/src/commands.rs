//! No command can supply a database path or a tool name.
use crate::sidecar::{coordinator, work};
use crate::sidecar::{tasks::*, CommandKind, Response, Sidecar};

#[tauri::command]
pub async fn work_sessions(
    desktop: tauri::State<'_, crate::desktop_store::Store>,
    state: tauri::State<'_, Sidecar>,
    payload: work::Request,
) -> Result<work::Page, &'static str> {
    if let work::Request::Prepare {
        project,
        conversation_id,
        ..
    } = &payload
    {
        if !desktop.has_project_chat(&project.project_id, conversation_id) {
            return Err("work_chat_unsaved");
        }
    }
    match state.request(CommandKind::WorkSessions(&payload)).await? {
        Response::WorkSessions(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn coordinate(
    state: tauri::State<'_, Sidecar>,
    payload: coordinator::Request,
) -> Result<coordinator::State, &'static str> {
    match state.request(CommandKind::Coordinate(&payload)).await? {
        Response::Coordinate(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn start_run(
    state: tauri::State<'_, Sidecar>,
    payload: StartRun,
) -> Result<Snapshot, &'static str> {
    match state.request(CommandKind::StartRun(&payload)).await? {
        Response::Snapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn get_run(
    state: tauri::State<'_, Sidecar>,
    payload: RunRef,
) -> Result<Snapshot, &'static str> {
    match state.request(CommandKind::GetRun(&payload)).await? {
        Response::Snapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn list_runs(
    state: tauri::State<'_, Sidecar>,
    payload: RunQuery,
) -> Result<RunPage, &'static str> {
    match state.request(CommandKind::ListRuns(&payload)).await? {
        Response::RunPage(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn subscribe_run(
    state: tauri::State<'_, Sidecar>,
    payload: Subscription,
) -> Result<Replay, &'static str> {
    match state.request(CommandKind::SubscribeRun(&payload)).await? {
        Response::Replay(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn get_artifact_page(
    state: tauri::State<'_, Sidecar>,
    payload: PageRequest,
) -> Result<ArtifactPage, &'static str> {
    match state
        .request(CommandKind::GetArtifactPage(&payload))
        .await?
    {
        Response::ArtifactPage(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn pause_run(
    state: tauri::State<'_, Sidecar>,
    payload: Control,
) -> Result<Snapshot, &'static str> {
    match state.request(CommandKind::PauseRun(&payload)).await? {
        Response::Snapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn resume_run(
    state: tauri::State<'_, Sidecar>,
    payload: Control,
) -> Result<Snapshot, &'static str> {
    match state.request(CommandKind::ResumeRun(&payload)).await? {
        Response::Snapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn cancel_run(
    state: tauri::State<'_, Sidecar>,
    payload: Control,
) -> Result<Snapshot, &'static str> {
    match state.request(CommandKind::CancelRun(&payload)).await? {
        Response::Snapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

use crate::sidecar::filing::*;
#[tauri::command]
pub async fn start_file_run(
    state: tauri::State<'_, Sidecar>,
    payload: FileStart,
) -> Result<FileSnapshot, &'static str> {
    match state.request(CommandKind::StartFileRun(&payload)).await? {
        Response::FileSnapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn get_file_run(
    state: tauri::State<'_, Sidecar>,
    payload: RunRef,
) -> Result<FileSnapshot, &'static str> {
    match state.request(CommandKind::GetFileRun(&payload)).await? {
        Response::FileSnapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn subscribe_file_run(
    state: tauri::State<'_, Sidecar>,
    payload: Subscription,
) -> Result<FileSnapshot, &'static str> {
    match state
        .request(CommandKind::SubscribeFileRun(&payload))
        .await?
    {
        Response::FileSnapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn resolve_decision(
    state: tauri::State<'_, Sidecar>,
    payload: Resolve,
) -> Result<FileSnapshot, &'static str> {
    match state
        .request(CommandKind::ResolveDecision(&payload))
        .await?
    {
        Response::FileSnapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn revise_plan(
    state: tauri::State<'_, Sidecar>,
    payload: Revision,
) -> Result<FileSnapshot, &'static str> {
    match state.request(CommandKind::RevisePlan(&payload)).await? {
        Response::FileSnapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn approve_plan(
    state: tauri::State<'_, Sidecar>,
    payload: Approval,
) -> Result<FileSnapshot, &'static str> {
    match state.request(CommandKind::ApprovePlan(&payload)).await? {
        Response::FileSnapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn rollback_run(
    state: tauri::State<'_, Sidecar>,
    payload: Control,
) -> Result<FileSnapshot, &'static str> {
    match state.request(CommandKind::RollbackRun(&payload)).await? {
        Response::FileSnapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn revoke_root(
    state: tauri::State<'_, Sidecar>,
    payload: Control,
) -> Result<FileSnapshot, &'static str> {
    match state.request(CommandKind::RevokeRoot(&payload)).await? {
        Response::FileSnapshot(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn list_conversations(
    state: tauri::State<'_, Sidecar>,
    payload: RunQuery,
) -> Result<ConversationsPage, &'static str> {
    match state
        .request(CommandKind::ListConversations(&payload))
        .await?
    {
        Response::ConversationsPage(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn rename_conversation(
    state: tauri::State<'_, Sidecar>,
    payload: ConversationTitle,
) -> Result<ConversationTitle, &'static str> {
    match state
        .request(CommandKind::RenameConversation(&payload))
        .await?
    {
        Response::ConversationTitle(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn delete_conversation(
    state: tauri::State<'_, Sidecar>,
    payload: ConversationRef,
) -> Result<ConversationRef, &'static str> {
    match state
        .request(CommandKind::DeleteConversation(&payload))
        .await?
    {
        Response::ConversationRef(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn get_conversation(
    state: tauri::State<'_, Sidecar>,
    payload: HistoryQuery,
) -> Result<HistoryPage, &'static str> {
    match state
        .request(CommandKind::GetConversation(&payload))
        .await?
    {
        Response::HistoryPage(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

use crate::sidecar::workspaces::*;

#[tauri::command]
pub async fn discard_workspace(
    state: tauri::State<'_, Sidecar>,
    payload: WorkspaceRef,
) -> Result<WorkspaceRef, &'static str> {
    match state
        .request(CommandKind::DiscardWorkspace(&payload))
        .await?
    {
        Response::WorkspaceRef(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn delete_workspace(
    state: tauri::State<'_, Sidecar>,
    payload: WorkspaceRef,
) -> Result<WorkspaceRef, &'static str> {
    match state
        .request(CommandKind::DeleteWorkspace(&payload))
        .await?
    {
        Response::WorkspaceRef(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn save_workspace(
    state: tauri::State<'_, Sidecar>,
    payload: WorkspaceSave,
) -> Result<WorkspaceRecord, &'static str> {
    match state.request(CommandKind::SaveWorkspace(&payload)).await? {
        Response::WorkspaceRecord(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
#[tauri::command]
pub async fn list_workspaces(
    state: tauri::State<'_, Sidecar>,
    payload: WorkspaceQuery,
) -> Result<WorkspacePage, &'static str> {
    match state.request(CommandKind::ListWorkspaces(&payload)).await? {
        Response::WorkspacePage(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

use crate::sidecar::preferences::*;
use crate::sidecar::projects::*;
#[tauri::command]
pub async fn list_preferences(
    state: tauri::State<'_, Sidecar>,
    payload: PreferenceQuery,
) -> Result<PreferencePage, &'static str> {
    match state
        .request(CommandKind::ListPreferences(&payload))
        .await?
    {
        Response::PreferencePage(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn save_preference(
    state: tauri::State<'_, Sidecar>,
    payload: PreferenceCreate,
) -> Result<Preference, &'static str> {
    match state.request(CommandKind::SavePreference(&payload)).await? {
        Response::Preference(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn update_preference(
    state: tauri::State<'_, Sidecar>,
    payload: PreferenceUpdate,
) -> Result<Preference, &'static str> {
    match state
        .request(CommandKind::UpdatePreference(&payload))
        .await?
    {
        Response::Preference(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn forget_preference(
    state: tauri::State<'_, Sidecar>,
    payload: PreferenceRef,
) -> Result<PreferenceRef, &'static str> {
    match state
        .request(CommandKind::ForgetPreference(&payload))
        .await?
    {
        Response::PreferenceRef(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn set_memory_enabled(
    state: tauri::State<'_, Sidecar>,
    payload: MemorySettings,
) -> Result<MemorySettings, &'static str> {
    match state
        .request(CommandKind::SetMemoryEnabled(&payload))
        .await?
    {
        Response::MemorySettings(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn save_project(
    state: tauri::State<'_, Sidecar>,
    payload: ProjectSave,
) -> Result<ProjectRecord, &'static str> {
    match state.request(CommandKind::SaveProject(&payload)).await? {
        Response::ProjectRecord(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn delete_project(
    state: tauri::State<'_, Sidecar>,
    payload: ProjectRef,
) -> Result<ProjectRef, &'static str> {
    match state.request(CommandKind::DeleteProject(&payload)).await? {
        Response::ProjectRef(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn list_projects(
    state: tauri::State<'_, Sidecar>,
    payload: WorkspaceQuery,
) -> Result<ProjectPage, &'static str> {
    match state.request(CommandKind::ListProjects(&payload)).await? {
        Response::ProjectPage(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn suggest_memory(
    state: tauri::State<'_, Sidecar>,
    payload: MemoryQuery,
) -> Result<MemorySuggestions, &'static str> {
    match state.request(CommandKind::SuggestMemory(&payload)).await? {
        Response::MemorySuggestions(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn preview_memory(
    state: tauri::State<'_, Sidecar>,
    payload: MemoryDraft,
) -> Result<MemoryPreview, &'static str> {
    match state.request(CommandKind::PreviewMemory(&payload)).await? {
        Response::MemoryPreview(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}

#[tauri::command]
pub async fn resolve_memory(
    state: tauri::State<'_, Sidecar>,
    payload: MemoryDecision,
) -> Result<MemoryReceipt, &'static str> {
    match state.request(CommandKind::ResolveMemory(&payload)).await? {
        Response::MemoryReceipt(result) => Ok(result),
        _ => Err("invalid_reply"),
    }
}
