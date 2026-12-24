pub mod filing;
pub mod preferences;
pub mod tasks;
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

const MAX_FRAME: u64 = 32 * 1024;
const UNAVAILABLE: &str = "sidecar_unavailable";
const INVALID: &str = "invalid_reply";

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
pub struct LocalModel {
    pub endpoint: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_key: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Message {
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
    session: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Disconnected {
    disconnected: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    conversation_id: String,
    turn: u32,
    text: String,
}

#[derive(Clone, Copy, Serialize)]
#[serde(tag = "command", content = "payload", rename_all = "snake_case")]
pub(crate) enum CommandKind<'a> {
    Health,
    InspectWorkspace(&'a filing::HostSelection),
    DiscardWorkspace(&'a workspaces::WorkspaceRef),
    SaveWorkspace(&'a workspaces::WorkspaceSave),
    ListWorkspaces(&'a workspaces::WorkspaceQuery),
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
    InspectSample,
    TestConnection(&'a LocalModel),
    SendMessage(&'a Message),
    DisconnectModel,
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
    FolderPreview(workspaces::FolderPreview),
    WorkspaceRef(workspaces::WorkspaceRef),
    WorkspaceRecord(workspaces::WorkspaceRecord),
    WorkspacePage(workspaces::WorkspacePage),
    Preference(preferences::Preference),
    PreferenceRef(preferences::PreferenceRef),
    PreferencePage(preferences::PreferencePage),
    MemorySettings(preferences::MemorySettings),
    Grant(filing::Grant),
    FileSnapshot(filing::FileSnapshot),
    HistoryPage(filing::HistoryPage),
    ConversationTitle(filing::ConversationTitle),
    ConversationsPage(filing::ConversationsPage),
    Snapshot(tasks::Snapshot),
    RunPage(tasks::RunPage),
    Replay(tasks::Replay),
    ArtifactPage(tasks::ArtifactPage),
    Health(Health),
    Sample(SampleReport),
    Connected(Connected),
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
                (
                    CommandKind::TestConnection(_) | CommandKind::SendMessage(_),
                    "model_unavailable",
                ) => "model_unavailable",
                (CommandKind::SendMessage(_), "session_expired") => "session_expired",
                (_, "invalid_request") => "invalid_request",
                (_, "busy") => "busy",
                (_, "plan_conflict") => "plan_conflict",
                (_, "run_conflict") => "run_conflict",
                (_, "unavailable") => UNAVAILABLE,
                _ => INVALID,
            });
        }
    };
    let valid = match (&reply.result, kind) {
        (Response::Connected(c), CommandKind::TestConnection(_)) => {
            c.session.len() == 32
                && c.session
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        }
        (Response::Disconnected(c), CommandKind::DisconnectModel) => c.disconnected,
        (Response::Answer(a), CommandKind::SendMessage(m)) => {
            a.conversation_id == m.conversation_id
                && a.turn == m.turn
                && !a.text.trim().is_empty()
                && a.text.chars().count() <= 4096
        }
        (Response::Health(h), CommandKind::Health) => {
            h.status == "ok"
                && h.version == env!("CARGO_PKG_VERSION")
                && h.database_backend == "sqlite"
        }
        (Response::Sample(s), CommandKind::InspectSample) => valid_sample(s),
        _ => {
            tasks::validate(&reply.result, kind)
                || filing::validate(&reply.result, kind)
                || workspaces::validate(&reply.result, kind)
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

    pub async fn connect(&self, model: &LocalModel) -> Result<Connected, &'static str> {
        match self.request(CommandKind::TestConnection(model)).await? {
            Response::Connected(result) => Ok(result),
            _ => Err(INVALID),
        }
    }

    pub async fn disconnect(&self) -> Result<Disconnected, &'static str> {
        match self.request(CommandKind::DisconnectModel).await? {
            Response::Disconnected(result) => Ok(result),
            _ => Err(INVALID),
        }
    }

    pub async fn send(&self, message: &Message) -> Result<Answer, &'static str> {
        match self.request(CommandKind::SendMessage(message)).await? {
            Response::Answer(result) => Ok(result),
            _ => Err(INVALID),
        }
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
    fn only_accept_matching_bounded_responses() {
        let decode = |frame: &[u8], id| super::decode(frame, id, CommandKind::Health);
        let response = b"{\"protocol\":1,\"id\":2,\"result\":{\"status\":\"ok\",\"version\":\"1.1.0\",\"database_backend\":\"sqlite\"}}\n";
        assert!(decode(response, 2).is_ok());
        assert!(super::decode(response, 2, CommandKind::InspectSample).is_err());
        assert!(decode(response, 3).is_err());
        assert!(decode(&response[..response.len() - 1], 2).is_err());
        assert!(decode(b"{}\n", 1).is_err());
        assert!(decode(&[b'\n'; MAX_FRAME as usize + 1], 1).is_err());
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
    fn chat_replies_must_match_connection_command_and_turn() {
        let msg = Message {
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
            let Ok(Response::Sample(report)) = worker.request(CommandKind::InspectSample).await
            else {
                panic!("Expected a sample report");
            };
            assert!(report.files[2].duplicate);
            let message = Message {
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
