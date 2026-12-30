pub mod coordinator;
pub mod desk;
// Private native-to-sidecar channel. Never register a raw event command in the WebView.
pub mod feishu;
pub mod filing;
pub mod preferences;
pub mod projects;
pub mod tasks;
pub mod work;
pub mod workspaces;
use serde::{Deserialize, Serialize};
mod transport;
use tokio::sync::Mutex;
use transport::Worker;
#[cfg(test)]
use {
    std::{path::Path, time::Duration},
    tokio::time::timeout,
};

const MAX_FRAME: u64 = 256 * 1024;
const UNAVAILABLE: &str = "sidecar_unavailable";
const INVALID: &str = "invalid_reply";
const REFERENCE_ERRORS: &[&str] = &[
    "work_project_changed",
    "work_access_revoked",
    "work_missing",
    "work_changed",
    "work_cancelled",
    "work_incomplete",
    "work_material_missing",
    "work_reference_expired",
    "work_target_changed",
];
const CHAT_ERRORS: &[&str] = &[
    "model_auth",
    "model_rate_limited",
    "model_rejected",
    "model_network",
    "model_timeout",
    "model_service",
];
const PROJECT_ERRORS: &[&str] = &[
    "project_decision",
    "project_tool",
    "project_access",
    "project_lookup",
    "project_summary",
    "project_limit",
];

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Health {
    status: String,
    version: String,
    database_backend: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct SampleFile {
    name: String,
    evidence: String,
    duplicate: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SampleReport {
    files: [SampleFile; 4],
    steps: u8,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ChatModelConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<crate::profiles::Provider>,
    pub endpoint: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CatalogQuery {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) renew: Option<String>,
    pub(crate) session: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ModelEntry {
    model: String,
    efforts: Vec<String>,
    fast: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ModelCatalog {
    models: Vec<ModelEntry>,
    revision: String,
    session: String,
    ttl: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Selection {
    revision: String,
    model: String,
    effort: Option<String>,
    fast: bool,
    confirmed_model: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ModelReceipt {
    model: String,
    reported_model: Option<String>,
    effort: Option<String>,
    fast: bool,
    actual: Option<String>,
    history_turns: u8,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Message {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    chat_revision: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    review: Option<desk::Review>,
    #[serde(skip_serializing_if = "Option::is_none")]
    selection: Option<Selection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    memory: Option<projects::MemoryBinding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    max_tokens: Option<coordinator::Limit>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    one_shot: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    workspace_review: bool,
    request_id: Option<String>,
    session: String,
    conversation_id: String,
    turn: u32,
    text: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Connected {
    pub(crate) session: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Disconnected {
    disconnected: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct FileReference {
    path: String,
    first: u32,
    last: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ReplyTiming {
    #[serde(default)]
    auto_sources: Vec<FileReference>,
    auto_partial: Option<bool>,
    epoch: Option<u64>,
    input_estimate: Option<u64>,
    output_estimate: Option<u64>,
    #[serde(default)]
    max_tokens: Option<coordinator::Limit>,
    endpoint: Option<String>,
    model: Option<String>,
    #[serde(default)]
    reusable: bool,
    #[serde(default)]
    truncated: bool,
    #[serde(default)]
    truncated_in_thought: bool,
    #[serde(default)]
    omitted: u32,
    completed_at_ms: u64,
    elapsed_ms: u64,
}

#[derive(Clone, Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum StreamEvent {
    Chunk { delta: String },
    Thinking { delta: String },
    Step { step: String },
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ToolUsage {
    requests: u32,
    calls: u32,
    result_bytes: u64,
    reserved_tokens: u64,
    elapsed_ms: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ToolInvocation {
    name: String,
    status: String,
    shared: bool,
    partial: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ProjectProfileNotes {
    revision: u64,
    values: std::collections::BTreeMap<String, String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct TaskReceipt {
    run: String,
    status: String,
    version: u64,
    started: Option<u64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ToolProgress {
    #[serde(default)]
    archived: Vec<String>,
    receipts: Vec<TaskReceipt>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ProjectPanel {
    task: Option<coordinator::Proposal>,
    usage: ToolUsage,
    stop: String,
    calls: Vec<ToolInvocation>,
    profile: Option<ProjectProfileNotes>,
    progress: Option<ToolProgress>,
    folder_needed: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    panel: Option<ProjectPanel>,
    timing: Option<ReplyTiming>,
    receipt: Option<ModelReceipt>,
    conversation_id: String,
    turn: u32,
    text: String,
}

#[derive(Clone, Copy, Serialize)]
#[serde(tag = "command", content = "payload", rename_all = "snake_case")]
pub(crate) enum CommandKind<'a> {
    Health,
    ReadProfile,
    WriteProfile(&'a crate::profiles::ProfileState),
    DeskAction(&'a desk::DeskRequest),
    InspectWorkspace(&'a filing::HostSelection),
    DiscardWorkspace(&'a workspaces::WorkspaceRef),
    DeleteWorkspace(&'a workspaces::WorkspaceRef),
    SaveWorkspace(&'a workspaces::WorkspaceSave),
    ListWorkspaces(&'a workspaces::WorkspaceQuery),
    WorkSessions(&'a work::Request),
    Coordinate(&'a coordinator::Request),
    Feishu(&'a feishu::Request),
    SaveProject(&'a projects::ProjectSave),
    DeleteProject(&'a projects::ProjectRef),
    ListProjects(&'a workspaces::WorkspaceQuery),
    SuggestMemory(&'a projects::MemoryQuery),
    PreviewMemory(&'a projects::MemoryDraft),
    ResolveMemory(&'a projects::MemoryDecision),
    ListPreferences(&'a preferences::PreferenceQuery),
    SavePreference(&'a preferences::PreferenceCreate),
    UpdatePreference(&'a preferences::PreferenceUpdate),
    ForgetPreference(&'a preferences::PreferenceRef),
    SetMemoryEnabled(&'a preferences::MemorySettings),
    AuthorizeRoot(&'a filing::HostSelection),
    StartFileRun(&'a filing::FileStart),
    GetFileRun(&'a tasks::RunRef),
    SubscribeFileRun(&'a tasks::Subscription),
    ResolveDecision(&'a filing::Resolve),
    RevisePlan(&'a filing::Revision),
    ApprovePlan(&'a filing::Approval),
    RollbackRun(&'a tasks::Control),
    RevokeRoot(&'a tasks::Control),
    ListConversations(&'a tasks::RunQuery),
    GetConversation(&'a filing::HistoryQuery),
    RenameConversation(&'a filing::ConversationTitle),
    DeleteConversation(&'a filing::ConversationRef),
    InspectSample,
    TestConnection(&'a ChatModelConfig),
    RestoreConnection(&'a ChatModelConfig),
    ListModels(&'a CatalogQuery),
    SendMessage(&'a Message),
    DisconnectModel,
    DisconnectProvider(&'a CatalogQuery),
    StartRun(&'a tasks::StartRun),
    GetRun(&'a tasks::RunRef),
    ListRuns(&'a tasks::RunQuery),
    SubscribeRun(&'a tasks::Subscription),
    GetArtifactPage(&'a tasks::PageRequest),
    PauseRun(&'a tasks::Control),
    ResumeRun(&'a tasks::Control),
    CancelRun(&'a tasks::Control),
}

#[derive(Deserialize)]
#[serde(untagged)]
pub(crate) enum Response {
    DeskResult(desk::DeskResult),
    FolderPreview(workspaces::FolderPreview),
    WorkspaceRef(workspaces::WorkspaceRef),
    WorkspaceRecord(workspaces::WorkspaceRecord),
    WorkspacePage(workspaces::WorkspacePage),
    WorkSessions(work::Page),
    Coordinate(coordinator::State),
    Feishu(feishu::State),
    ProjectRecord(projects::ProjectRecord),
    ProjectRef(projects::ProjectRef),
    ProjectPage(projects::ProjectPage),
    MemorySuggestions(projects::MemorySuggestions),
    MemoryPreview(projects::MemoryPreview),
    MemoryReceipt(projects::MemoryReceipt),
    Preference(preferences::Preference),
    PreferenceRef(preferences::PreferenceRef),
    PreferencePage(preferences::PreferencePage),
    MemorySettings(preferences::MemorySettings),
    Grant(filing::Grant),
    FileSnapshot(filing::FileSnapshot),
    HistoryPage(filing::HistoryPage),
    ConversationTitle(filing::ConversationTitle),
    ConversationRef(filing::ConversationRef),
    ConversationsPage(filing::ConversationsPage),
    Snapshot(tasks::Snapshot),
    RunPage(tasks::RunPage),
    Replay(tasks::Replay),
    ArtifactPage(tasks::ArtifactPage),
    Health(Health),
    Profile(crate::profiles::ProfileState),
    Sample(SampleReport),
    Connected(Connected),
    ModelCatalog(ModelCatalog),
    Answer(Answer),
    Disconnected(Disconnected),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    protocol: u8,
    id: u32,
    result: Response,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Failure {
    protocol: u8,
    id: u32,
    error: String,
}

fn valid_sample(s: &SampleReport) -> bool {
    s.steps == 6
        && s.files
            .iter()
            .zip([
                "scan_01.pdf",
                "scan_02.pdf",
                "scan_02_copy.pdf",
                "scan_03.pdf",
            ])
            .all(|(file, name)| file.name == name && (1..=160).contains(&file.evidence.len()))
}

fn decode(frame: &[u8], expected: u32, kind: CommandKind<'_>) -> Result<Response, &'static str> {
    if frame.len() > MAX_FRAME as usize || frame.last() != Some(&b'\n') {
        return Err(INVALID);
    }
    let reply: Reply = match serde_json::from_slice(frame) {
        Ok(reply) => reply,
        Err(_) => {
            let failure: Failure = serde_json::from_slice(frame).map_err(|_| INVALID)?;
            if failure.protocol != 1 || failure.id != expected {
                return Err(INVALID);
            }
            return Err(match (kind, failure.error.as_str()) {
                (CommandKind::WorkSessions(_), "selection_invalid") => "selection_invalid",
                (CommandKind::WorkSessions(_), "session_expired") => "session_expired",
                (CommandKind::WorkSessions(_), "model_unavailable") => "model_unavailable",
                (
                    CommandKind::TestConnection(_)
                    | CommandKind::RestoreConnection(_)
                    | CommandKind::ListModels(_)
                    | CommandKind::SendMessage(_),
                    "model_unavailable",
                ) => "model_unavailable",
                (CommandKind::ListModels(_), "catalog_denied") => "catalog_denied",
                (CommandKind::ListModels(_), "catalog_limited") => "catalog_limited",
                (CommandKind::SendMessage(_) | CommandKind::Coordinate(_), "selection_invalid") => {
                    "selection_invalid"
                }
                (
                    CommandKind::ListModels(_)
                    | CommandKind::SendMessage(_)
                    | CommandKind::Coordinate(_),
                    "session_expired",
                ) => "session_expired",
                (_, "frame_too_large") => "frame_too_large",
                (_, "invalid_request") => "invalid_request",
                (_, "busy") => "busy",
                (_, "plan_conflict") => "plan_conflict",
                (_, "run_conflict") => "run_conflict",
                (_, "unavailable") => UNAVAILABLE,
                (
                    CommandKind::WorkSessions(
                        work::Request::Prepare { .. } | work::Request::CopyContext { .. },
                    ),
                    code,
                ) => REFERENCE_ERRORS
                    .iter()
                    .copied()
                    .find(|&allowed| allowed == code)
                    .unwrap_or(INVALID),
                (CommandKind::SendMessage(message), code) => CHAT_ERRORS
                    .iter()
                    .chain(
                        REFERENCE_ERRORS
                            .iter()
                            .filter(|_| message.review.as_ref().is_some_and(|r| r.work.is_some())),
                    )
                    .chain(PROJECT_ERRORS.iter().filter(|_| {
                        message
                            .review
                            .as_ref()
                            .is_some_and(|r| r.project_tools.is_some())
                    }))
                    .copied()
                    .find(|&allowed| allowed == code)
                    .unwrap_or(INVALID),
                _ => INVALID,
            });
        }
    };
    let valid = match (&reply.result, kind) {
        (Response::WorkSessions(page), CommandKind::WorkSessions(q)) => page.matches(q),
        (Response::Coordinate(state), CommandKind::Coordinate(q)) => state.matches(q),
        (Response::Feishu(state), CommandKind::Feishu(q)) => state.matches(q),
        (Response::Profile(_), CommandKind::ReadProfile) => true,
        (Response::Profile(p), CommandKind::WriteProfile(expected)) => p == expected,
        (
            Response::Connected(c),
            CommandKind::TestConnection(_) | CommandKind::RestoreConnection(_),
        ) => {
            c.session.len() == 32
                && c.session
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        }
        (
            Response::Disconnected(c),
            CommandKind::DisconnectModel | CommandKind::DisconnectProvider(_),
        ) => c.disconnected,
        (Response::ModelCatalog(c), CommandKind::ListModels(q)) => {
            c.session == q.session
                && c.revision.len() == 32
                && c.revision.bytes().all(|b| b.is_ascii_hexdigit())
                && c.models.len() <= 100
                && (1..=900).contains(&c.ttl)
                && c.models
                    .iter()
                    .all(|e| (1..=128).contains(&e.model.len()) && e.efforts.len() <= 8)
        }
        (Response::Answer(a), CommandKind::SendMessage(m)) => {
            a.panel.as_ref().map_or(true, |panel| {
                m.review
                    .as_ref()
                    .and_then(|r| r.project_tools.as_ref())
                    .is_some()
                    && (1..=4).contains(&panel.usage.requests)
                    && panel.calls.len() <= 6
                    && panel.usage.calls as usize == panel.calls.len()
                    && matches!(panel.stop.as_str(), "local" | "answer" | "ask_user")
                    && panel.task.as_ref().map_or(true, |t| {
                        t.valid()
                            && panel.stop == "local"
                            && m.review.as_ref().and_then(|r| r.task_conversation.as_ref())
                                == Some(&m.conversation_id)
                            && panel.calls.last().is_some_and(|c| {
                                c.name == "propose_task" && !c.shared && c.status == "ok"
                            })
                            && m.review
                                .as_ref()
                                .and_then(|r| r.project.as_ref())
                                .is_some_and(|p| {
                                    p.project_id == t.project.project_id
                                        && p.revision == t.project.revision
                                })
                    })
                    && panel.progress.as_ref().map_or(true, |p| {
                        p.receipts.len() <= 10
                            && p.archived.len() <= 10
                            && p.receipts.iter().all(|r| tasks::key(&r.run))
                            && p.archived.iter().all(|id| tasks::key(id))
                    })
            }) && a.conversation_id == m.conversation_id
                && a.turn == m.turn
                && match (&a.receipt, &m.selection) {
                    (None, None) => true,
                    (Some(r), Some(s)) => {
                        r.model == s.model
                            && r.effort == s.effort
                            && r.fast == s.fast
                            && r.history_turns <= 6
                    }
                    _ => false,
                }
                && !a.text.trim().is_empty()
                && a.text.chars().count() <= 24576
        }
        (Response::Health(h), CommandKind::Health) => {
            h.status == "ok"
                && h.version == env!("CARGO_PKG_VERSION")
                && h.database_backend == "sqlite"
        }
        (Response::DeskResult(r), CommandKind::DeskAction(q)) => r.matches(q),
        (Response::Sample(s), CommandKind::InspectSample) => valid_sample(s),
        _ => {
            tasks::validate(&reply.result, kind)
                || filing::validate(&reply.result, kind)
                || workspaces::validate(&reply.result, kind)
                || projects::validate(&reply.result, kind)
                || preferences::validate(&reply.result, kind)
        }
    };
    if reply.protocol != 1 || reply.id != expected || !valid {
        return Err(INVALID);
    }
    Ok(reply.result)
}

#[derive(Default)]
pub struct Sidecar(Mutex<Option<Worker>>, Option<std::path::PathBuf>);

impl Sidecar {
    pub fn new(data: std::path::PathBuf) -> Self {
        Self(Mutex::new(None), Some(data))
    }
    pub async fn health(&self) -> Result<Health, &'static str> {
        match self.request(CommandKind::Health).await? {
            Response::Health(health) => Ok(health),
            _ => Err(INVALID),
        }
    }

    pub async fn inspect_sample(&self) -> Result<SampleReport, &'static str> {
        match self.request(CommandKind::InspectSample).await? {
            Response::Sample(report) => Ok(report),
            _ => Err(INVALID),
        }
    }

    pub async fn connect(&self, model: &ChatModelConfig) -> Result<Connected, &'static str> {
        match self.request(CommandKind::TestConnection(model)).await? {
            Response::Connected(result) => Ok(result),
            _ => Err(INVALID),
        }
    }

    pub async fn disconnect_provider(
        &self,
        query: &CatalogQuery,
    ) -> Result<Disconnected, &'static str> {
        match self.request(CommandKind::DisconnectProvider(query)).await? {
            Response::Disconnected(result) => Ok(result),
            _ => Err(INVALID),
        }
    }
    pub async fn disconnect(&self) -> Result<Disconnected, &'static str> {
        match self.request(CommandKind::DisconnectModel).await? {
            Response::Disconnected(result) => Ok(result),
            _ => Err(INVALID),
        }
    }

    pub async fn list_models(&self, query: &CatalogQuery) -> Result<ModelCatalog, &'static str> {
        match self.request(CommandKind::ListModels(query)).await? {
            Response::ModelCatalog(result) => Ok(result),
            _ => Err(INVALID),
        }
    }

    pub async fn send_stream(
        &self,
        message: &Message,
        on_event: impl FnMut(StreamEvent),
    ) -> Result<Answer, &'static str> {
        match self
            .request_stream(CommandKind::SendMessage(message), on_event)
            .await?
        {
            Response::Answer(result) => Ok(result),
            _ => Err(INVALID),
        }
    }

    async fn request_stream(
        &self,
        kind: CommandKind<'_>,
        on_event: impl FnMut(StreamEvent),
    ) -> Result<Response, &'static str> {
        let mut ticket = {
            let mut slot = self.0.lock().await;
            if slot.is_none() {
                let exe = std::env::current_exe().map_err(|_| UNAVAILABLE)?;
                *slot = Some(Worker::start(
                    &exe.with_file_name("alder-sidecar"),
                    self.1.as_deref(),
                )?);
            }
            match slot.as_mut().unwrap().queue_stream(kind) {
                Ok(ticket) => ticket,
                Err(error) => {
                    if error == INVALID || error == UNAVAILABLE {
                        slot.take().unwrap().close().await;
                    }
                    return Err(error);
                }
            }
        };
        let result = ticket.reply_stream(kind, on_event).await;
        if matches!(result, Err(INVALID | "sidecar_timeout")) {
            let mut slot = self.0.lock().await;
            if slot.as_ref().is_some_and(|worker| worker.owns(&ticket)) {
                slot.take().unwrap().close().await;
            }
        }
        result
    }

    pub(crate) async fn request(&self, kind: CommandKind<'_>) -> Result<Response, &'static str> {
        let mut ticket = {
            let mut slot = self.0.lock().await;
            if slot.is_none() {
                let exe = std::env::current_exe().map_err(|_| UNAVAILABLE)?;
                *slot = Some(Worker::start(
                    &exe.with_file_name("alder-sidecar"),
                    self.1.as_deref(),
                )?);
            }
            match slot.as_mut().unwrap().queue(kind) {
                Ok(ticket) => ticket,
                Err(error) => {
                    if error == INVALID || error == UNAVAILABLE {
                        slot.take().unwrap().close().await;
                    }
                    return Err(error);
                }
            }
        };
        let result = ticket.reply(kind).await;
        if matches!(result, Err(INVALID | "sidecar_timeout")) {
            let mut slot = self.0.lock().await;
            if slot.as_ref().is_some_and(|worker| worker.owns(&ticket)) {
                slot.take().unwrap().close().await;
            }
        }
        result
    }

    pub async fn shutdown(&self) {
        if let Some(worker) = self.0.lock().await.take() {
            worker.close().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reference_errors_are_scoped_to_work() {
        let request = serde_json::from_value(serde_json::json!({
            "op":"copy_context","version":1,"language":"en",
            "project":{"project_id":"a".repeat(32),"station_id":"b".repeat(32),"revision":1},
            "pin":{"work_session_id":"c".repeat(32),"run_id":"d".repeat(32),"revision":1}
        }))
        .unwrap();
        for &code in REFERENCE_ERRORS {
            let frame = serde_json::json!({"protocol":1,"id":1,"error":code}).to_string() + "\n";
            assert_eq!(
                decode(frame.as_bytes(), 1, CommandKind::WorkSessions(&request)).err(),
                Some(code)
            );
            assert_eq!(
                decode(frame.as_bytes(), 1, CommandKind::Health).err(),
                Some(INVALID)
            );
        }
    }

    #[test]
    fn only_accept_matching_bounded_responses() {
        let decode = |frame: &[u8], id| super::decode(frame, id, CommandKind::Health);
        let response = b"{\"protocol\":1,\"id\":2,\"result\":{\"status\":\"ok\",\"version\":\"1.0.1\",\"database_backend\":\"sqlite\"}}\n";
        assert!(decode(response, 2).is_ok());
        assert!(super::decode(response, 2, CommandKind::InspectSample).is_err());
        assert!(decode(response, 3).is_err());
        assert!(decode(&response[..response.len() - 1], 2).is_err());
        assert!(decode(b"{}\n", 1).is_err());
        assert!(decode(&[b'\n'; MAX_FRAME as usize + 1], 1).is_err());
    }

    #[test]
    fn chat_errors_are_scoped_and_never_forward_raw_provider_text() {
        let mut message: Message = serde_json::from_value(serde_json::json!({
            "session":"a".repeat(32),"conversation_id":"b".repeat(32),"text":"Check","turn":1,
            "review":{"project_tools":"zh","model":"test","endpoint":"http://localhost:8080","epoch":1,
                "project":{"station_id":"c".repeat(32),"project_id":"d".repeat(32),"revision":1}}
        })).unwrap();
        let frame =
            |code: &str| serde_json::json!({"protocol":1, "id":1, "error":code}).to_string() + "\n";
        for code in CHAT_ERRORS.iter().chain(PROJECT_ERRORS) {
            let bytes = frame(code);
            assert_eq!(
                decode(bytes.as_bytes(), 1, CommandKind::SendMessage(&message)).err(),
                Some(*code)
            );
            assert_eq!(
                decode(bytes.as_bytes(), 1, CommandKind::Health).err(),
                Some(INVALID)
            );
        }
        message.review = None;
        for code in ["project_lookup", "model_auth private details"] {
            assert_eq!(
                decode(
                    frame(code).as_bytes(),
                    1,
                    CommandKind::SendMessage(&message)
                )
                .err(),
                Some(INVALID)
            );
        }
    }

    #[test]
    fn editor_flag_is_opt_in_and_round_trips_to_the_sidecar() {
        let mut payload = serde_json::json!({
            "session": "a".repeat(32), "conversation_id": "b".repeat(32),
            "turn": 1, "text": "Example"
        });
        let ordinary: Message = serde_json::from_value(payload.clone()).unwrap();
        assert!(!ordinary.one_shot);
        assert!(serde_json::to_value(ordinary)
            .unwrap()
            .get("one_shot")
            .is_none());
        payload["one_shot"] = true.into();
        let editor: Message = serde_json::from_value(payload).unwrap();
        assert_eq!(serde_json::to_value(editor).unwrap()["one_shot"], true);
    }

    #[test]
    fn catalog_and_receipt_must_match_the_pending_request() {
        let query = CatalogQuery {
            renew: None,
            session: "a".repeat(32),
        };
        let catalog = serde_json::json!({"protocol":1,"id":1,"result":{
            "session":query.session,"revision":"1".repeat(32),"ttl":900,
            "models":[{"model":"gemini-3.1-flash-lite","efforts":["medium"],"fast":true}]
        }})
        .to_string()
            + "\n";
        let list = CommandKind::ListModels(&query);
        assert!(decode(catalog.as_bytes(), 1, list).is_ok());
        assert!(decode(catalog.replace(&query.session, "other").as_bytes(), 1, list).is_err());
        let msg: Message = serde_json::from_value(serde_json::json!({
           "session":query.session,"conversation_id":"b".repeat(32),"turn":1,"text":"test",
           "selection":{"model":"gemini-3.1-flash-lite","revision":"1".repeat(32),
            "effort":"medium","fast":true,"confirmed_model":"gemini-3.1-flash-lite"}
        }))
        .unwrap();
        let answer=serde_json::json!({"protocol":1,"id":1,"result":{
           "conversation_id":msg.conversation_id,"turn":1,"text":"ok","receipt":{
            "model":"gemini-3.1-flash-lite","effort":"medium","fast":true,"actual":"standard","history_turns":0}
        }}).to_string()+"\n";
        let kind = CommandKind::SendMessage(&msg);
        assert!(decode(answer.as_bytes(), 1, kind).is_ok());
        assert!(decode(answer.replace("medium", "high").as_bytes(), 1, kind).is_err());
    }

    #[test]
    fn project_panel_requires_a_scoped_tool_turn() {
        let mut message:Message=serde_json::from_value(serde_json::json!({
            "session":"a".repeat(32),"conversation_id":"b".repeat(32),"text":"Check","turn":1,
            "review":{"project_tools":"en","model":"test","endpoint":"http://localhost:8080","epoch":1,
                "project":{"station_id":"c".repeat(32),"project_id":"d".repeat(32),"revision":1}}
        })).unwrap();
        let frame=serde_json::json!({"protocol":1,"id":9,"result":{
            "conversation_id":message.conversation_id,"turn":1,"text":"Checked","panel":{
              "stop":"local","folder_needed":false,
              "usage":{"requests":1,"calls":1,"reserved_tokens":2000,"elapsed_ms":50,"result_bytes":100},
              "calls":[{"name":"get_project_progress","status":"empty","shared":false,"partial":false}],
              "progress":{"receipts":[]}
            }}}).to_string()+"\n";
        assert!(decode(frame.as_bytes(), 9, CommandKind::SendMessage(&message)).is_ok());
        message.review = None;
        assert!(decode(frame.as_bytes(), 9, CommandKind::SendMessage(&message)).is_err());
    }

    #[test]
    fn chat_replies_must_match_connection_command_and_turn() {
        let msg = Message {
            chat_revision: None,
            selection: None,
            memory: None,
            review: None,
            max_tokens: None,
            workspace_review: false,
            one_shot: false,
            request_id: None,
            session: "a".repeat(32),
            conversation_id: "b".repeat(32),
            turn: 2,
            text: "Next".into(),
        };
        let kind = CommandKind::SendMessage(&msg);
        let answer = format!(
            "{{\"protocol\":1,\"id\":9,\"result\":{{\"conversation_id\":\"{}\",\"turn\":2,\"text\":\"Hi\"}}}}\n",
            msg.conversation_id
        );
        assert!(decode(answer.as_bytes(), 9, kind).is_ok());
        assert!(decode(answer.as_bytes(), 9, CommandKind::Health).is_err());
        assert!(decode(
            answer.replace(&msg.conversation_id, "other").as_bytes(),
            9,
            kind
        )
        .is_err());
        assert!(decode(
            answer.replace("\"turn\":2", "\"turn\":1").as_bytes(),
            9,
            kind
        )
        .is_err());
        let failure = b"{\"protocol\":1,\"id\":9,\"error\":\"session_expired\"}\n";
        assert!(matches!(decode(failure, 9, kind), Err("session_expired")));
        assert!(matches!(decode(failure, 8, kind), Err(INVALID)));
    }

    #[test]
    fn delete_workspace_and_conversation_replies_must_match_ids() {
        let ws: workspaces::WorkspaceRef =
            serde_json::from_value(serde_json::json!({ "workspace_id": "a".repeat(32) })).unwrap();
        let ws_reply = format!(
            "{{\"protocol\":1,\"id\":4,\"result\":{{\"workspace_id\":\"{}\"}}}}\n",
            "a".repeat(32)
        );
        assert!(decode(ws_reply.as_bytes(), 4, CommandKind::DeleteWorkspace(&ws)).is_ok());
        assert!(decode(
            ws_reply
                .replace(&"a".repeat(32), &"c".repeat(32))
                .as_bytes(),
            4,
            CommandKind::DeleteWorkspace(&ws)
        )
        .is_err());

        let conv: filing::ConversationRef =
            serde_json::from_value(serde_json::json!({ "conversation_id": "b".repeat(32) }))
                .unwrap();
        let conv_reply = format!(
            "{{\"protocol\":1,\"id\":5,\"result\":{{\"conversation_id\":\"{}\"}}}}\n",
            "b".repeat(32)
        );
        assert!(decode(
            conv_reply.as_bytes(),
            5,
            CommandKind::DeleteConversation(&conv)
        )
        .is_ok());
        assert!(decode(
            conv_reply
                .replace(&"b".repeat(32), &"d".repeat(32))
                .as_bytes(),
            5,
            CommandKind::DeleteConversation(&conv)
        )
        .is_err());

        let chunk = serde_json::to_value(StreamEvent::Chunk { delta: "hi".into() }).unwrap();
        assert_eq!(
            chunk,
            serde_json::json!({ "event": "chunk", "delta": "hi" })
        );
        let thinking = serde_json::to_value(StreamEvent::Thinking {
            delta: "plan".into(),
        })
        .unwrap();
        assert_eq!(
            thinking,
            serde_json::json!({ "event": "thinking", "delta": "plan" })
        );
        let step = serde_json::to_value(StreamEvent::Step {
            step: "thinking".into(),
        })
        .unwrap();
        assert_eq!(
            step,
            serde_json::json!({ "event": "step", "step": "thinking" })
        );
    }

    #[tokio::test]
    async fn bundled_worker_handles_chat_reset_inspection_and_eof() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(concat!("alder-sidecar-", env!("ALDER_TARGET")));
        let mut worker = Worker::start(&path, None).unwrap();
        timeout(Duration::from_secs(90), async {
            assert!(matches!(
                worker.request(CommandKind::Health).await,
                Ok(Response::Health(_))
            ));
            assert!(matches!(
                worker
                    .request(CommandKind::Coordinate(&coordinator::Request::Read))
                    .await,
                Ok(Response::Coordinate(_))
            ));
            assert!(matches!(
                worker
                    .request(CommandKind::Feishu(&feishu::Request::Read {}))
                    .await,
                Ok(Response::Feishu(_))
            ));
            let Ok(Response::Sample(report)) = worker.request(CommandKind::InspectSample).await
            else {
                panic!("Expected a sample report");
            };
            assert!(report.files[2].duplicate);
            let message = Message {
                chat_revision: None,
                selection: None,
                memory: None,
                review: None,
                max_tokens: None,
                workspace_review: false,
                one_shot: false,
                request_id: None,
                session: "a".repeat(32),
                conversation_id: "b".repeat(32),
                turn: 1,
                text: "Hello".into(),
            };
            assert!(matches!(
                worker.request(CommandKind::SendMessage(&message)).await,
                Err("session_expired")
            ));
            assert!(matches!(
                worker.request(CommandKind::DisconnectModel).await,
                Ok(Response::Disconnected(_))
            ));
            assert!(matches!(
                worker.request(CommandKind::Health).await,
                Ok(Response::Health(_))
            ));
            drop(worker.input);
            assert!(worker.child.wait().await.unwrap().success());
        })
        .await
        .unwrap();
    }
}

#[cfg(test)]
#[tokio::test]
async fn public_profile_roundtrip_uses_only_packaged_database() {
    let dir = std::env::temp_dir().join(format!(
        "alder-profile-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(concat!("alder-sidecar-", env!("ALDER_TARGET")));
    let mut worker = Worker::start(&path, Some(&dir)).unwrap();
    let query = CommandKind::ReadProfile;
    let empty =
        serde_json::from_str::<crate::profiles::ProfileState>(r#"{"profile":null}"#).unwrap();
    assert!(matches!(worker.request(query).await.unwrap(),Response::Profile(p) if p==empty));
    let profile=serde_json::from_value::<crate::profiles::ProfileState>(serde_json::json!({
        "profile":{"provider":"Gemini","endpoint": "https://generativelanguage.googleapis.com/v1beta/openai",
                   "model":"gemini-test","has_key":true,"effort":"low"}
    })).unwrap();
    worker
        .request(CommandKind::WriteProfile(&profile))
        .await
        .unwrap();
    for _ in 0..3 {
        assert!(matches!(worker.request(query).await.unwrap(),Response::Profile(p) if p==profile));
    }
    worker
        .request(CommandKind::WriteProfile(&empty))
        .await
        .unwrap();
    assert!(matches!(worker.request(query).await.unwrap(),Response::Profile(p) if p==empty));
    worker.close().await;
    std::fs::remove_dir_all(dir).unwrap();
}
