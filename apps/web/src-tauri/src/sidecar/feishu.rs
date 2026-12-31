//! Desktop controls the receiver. Only live Inbox requests can return local message text.
use super::{coordinator::Scope as Project, tasks::key};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum GroupTrigger {
    Mention,
    #[default]
    MentionOrName,
    Smart,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Route {
    pub chat_id: String,
    pub peer: Option<String>,
    pub project_ids: Vec<String>,
    #[serde(default)]
    pub trigger: GroupTrigger,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub follow_thread: bool,
}

impl Route {
    pub(crate) fn valid_projects(&self) -> bool {
        (self.peer.is_none() || (!self.follow_thread && self.trigger == GroupTrigger::default()))
            && self.project_ids.len() <= 12
            && self
                .project_ids
                .iter()
                .enumerate()
                .all(|(index, id)| key(id) && !self.project_ids[..index].contains(id))
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Windows {
    pub context_minutes: u16,
    pub follow_minutes: u16,
    pub max_minutes: u16,
}

impl Default for Windows {
    fn default() -> Self {
        Self {
            context_minutes: 30,
            follow_minutes: 30,
            max_minutes: 120,
        }
    }
}

impl Windows {
    pub fn valid(&self) -> bool {
        matches!(self.context_minutes, 5 | 10 | 15 | 30 | 60 | 120)
            && matches!(self.follow_minutes, 5 | 10 | 15 | 30 | 60 | 120)
            && matches!(self.max_minutes, 30 | 60 | 120 | 240 | 480)
            && self.follow_minutes <= self.max_minutes
    }

    fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Scope {
    pub owner: String,
    #[serde(default)]
    pub include_self: bool,
    pub routes: Vec<Route>,
    pub projects: Vec<Project>,
    // Keep the previous checkpoint fingerprint for accounts without custom windows.
    #[serde(default, skip_serializing_if = "Windows::is_default")]
    pub windows: Windows,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Incoming {
    pub chat_id: String,
    pub message_id: String,
    pub sender: String,
    pub sender_name: Option<String>,
    pub mention: Option<String>,
    pub created: u64,
    pub root: Option<String>,
    pub parent: Option<String>,
    pub text: String,
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Read {},
    Analyze {
        connection: String,
        scope: Scope,
        revision: u64,
        model: String,
        endpoint: String,
        me: String,
        timezone: String,
        aliases: Vec<Option<String>>,
        driven: Vec<String>,
    },
    Drive {
        connection: String,
        policy: String,
        chat_id: String,
        enabled: bool,
    },
    Inbox {
        connection: String,
        policy: String,
        before: u64,
    },
    CreateWorkflow {
        connection: String,
        policy: String,
        chat_id: String,
        event: String,
        project_id: String,
    },
    Follow {
        scope: Scope,
        since: Option<u64>,
    },
    Deliver {
        connection: String,
        messages: Vec<Incoming>,
    },
    Disconnect {
        connection: String,
    },
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Offline,
    Receiving,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Finding {
    event: String,
    created: u64,
    category: String,
    result: String,
    project: Option<String>,
    session: Option<String>,
    deadline: Option<String>,
    owner: String,
    offset: Option<u64>,
    length: Option<u64>,
    assignable: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Analysis {
    #[serde(default)]
    pub(crate) processed: u64,
    #[serde(skip_serializing)]
    pub(crate) policy: String,
    revision: u64,
    quiet: u64,
    busy: bool,
    findings: Vec<Finding>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum ValidationIssue {
    Json,
    Duplicate,
    Object,
    KindMissing,
    Kind,
    OwnerMissing,
    Owner,
    EvidenceMissing,
    Evidence,
    Quote,
    Time,
    TimeQuote,
    Task,
    Topic,
    Background,
    Notes,
    Project,
    Explanation,
    Extra,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MessageView {
    seq: u64,
    pub(crate) route: usize,
    event: String,
    created: u64,
    from_self: bool,
    sender_name: Option<String>,
    text: String,
    mention: Option<String>,
    evidence: Option<String>,
    explanation: Option<String>,
    category: Option<String>,
    owner: String,
    task: String,
    project: Option<String>,
    session: Option<String>,
    reason: String,
    validation: Option<ValidationIssue>,
    manual: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MessagePage {
    pub(crate) rows: Vec<MessageView>,
    pub(crate) before: Option<u64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct State {
    phase: Phase,
    pub connection: Option<String>,
    pub scope: Option<Scope>,
    pub accepted: u64,
    ignored: u64,
    duplicates: u64,
    pub(crate) pending: u64,
    pub gaps: u64,
    revoked: bool,
    pub analysis: Option<Analysis>,
    pub(crate) messages: Option<MessagePage>,
}

impl State {
    pub(super) fn matches(&self, request: &Request) -> bool {
        let offline = self.phase == Phase::Offline;
        if self.messages.is_some() != matches!(request, Request::Inbox { .. })
            || offline != self.connection.is_none()
            || self.connection.as_ref().is_some_and(|id| !key(id))
            || (self.phase == Phase::Receiving) != self.scope.is_some()
            || (self.pending > 0 && self.scope.is_none())
            || self.pending > self.accepted
            || self.pending > 100
        {
            return false;
        }
        if let Some(data) = &self.analysis {
            let Some(scope) = &self.scope else {
                return false;
            };
            if data.processed > self.accepted
                || !key(&data.policy)
                || data.findings.len() > 100
                || data.findings.iter().any(|r| {
                    !key(&r.event)
                        || r.session.as_ref().is_some_and(|s| !key(s))
                        || r.project
                            .as_ref()
                            .is_some_and(|id| !scope.projects.iter().any(|p| &p.project_id == id))
                        || !matches!(r.owner.as_str(), "me" | "other" | "unknown")
                        || !matches!(
                            r.category.as_str(),
                            "chatter"
                                | "notice"
                                | "work"
                                | "supplement"
                                | "change"
                                | "cancel"
                                | "other"
                                | "schedule"
                                | "unclear"
                                | "blocked"
                        )
                        || !matches!(
                            r.result.as_str(),
                            "review"
                                | "noted"
                                | "stale"
                                | "failed"
                                | "exhausted"
                                | "preview"
                                | "invalid"
                                | "unchanged"
                                | "cancelled"
                                | "blocked"
                        )
                })
            {
                return false;
            }
        }
        match request {
            Request::Analyze {
                connection,
                scope,
                revision,
                ..
            } => {
                self.connection.as_ref() == Some(connection)
                    && self.scope.as_ref() == Some(scope)
                    && self
                        .analysis
                        .as_ref()
                        .is_some_and(|a| a.revision == *revision)
            }
            Request::Drive {
                connection, policy, ..
            }
            | Request::CreateWorkflow {
                connection, policy, ..
            } => {
                self.connection.as_ref() == Some(connection)
                    && self.analysis.as_ref().is_some_and(|a| &a.policy == policy)
            }
            Request::Inbox {
                connection,
                policy,
                before,
            } => {
                let (Some(page), Some(scope)) = (&self.messages, &self.scope) else {
                    return false;
                };
                self.connection.as_ref() == Some(connection)
                    && self.analysis.as_ref().is_some_and(|a| &a.policy == policy)
                    && page.rows.len() <= 6
                    && page.rows.windows(2).all(|pair| pair[0].seq > pair[1].seq)
                    && page.before.map_or(true, |next| {
                        next > 0 && page.rows.last().is_some_and(|m| m.seq == next)
                    })
                    && page.rows.iter().all(|m| {
                        m.seq > 0
                            && (*before == 0 || m.seq < *before)
                            && m.route < scope.routes.len()
                            && key(&m.event)
                            && m.text.chars().count() <= 4000
                            && (m.validation.is_none() || m.reason == "invalid")
                            && m.evidence
                                .as_ref()
                                .map_or(true, |v| v.chars().count() <= 180)
                            && m.explanation.as_ref().is_none_or(|v| {
                                m.evidence.is_some() && !v.is_empty() && v.chars().count() <= 120
                            })
                            && (m.session.is_none() || (!m.manual && m.project.is_some()))
                            && m.session.as_ref().map_or(true, |v| key(v))
                            && m.project.as_ref().map_or(true, |id| {
                                let allowed = &scope.routes[m.route].project_ids;
                                (allowed.is_empty() || allowed.contains(id))
                                    && scope.projects.iter().any(|p| &p.project_id == id)
                            })
                    })
            }
            Request::Read {} => true,
            Request::Follow { scope, .. } => {
                self.scope.as_ref() == Some(scope) && self.connection.is_some()
            }
            Request::Deliver { connection, .. } => {
                self.connection.as_ref() == Some(connection) && self.analysis.is_some()
            }
            Request::Disconnect { .. } => offline,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_live_inbox_can_return_text_within_the_chat_scope() {
        let id = "a".repeat(32);
        let second = "b".repeat(32);
        let request = Request::Inbox {
            connection: id.clone(),
            policy: second.clone(),
            before: 0,
        };
        let mut response = serde_json::json!({
            "phase":"receiving", "connection":id, "accepted":1, "pending":1,
            "ignored":0, "duplicates":0, "gaps":0, "revoked":false,
            "scope":{"owner":"ou_me", "routes":[{"chat_id":"oc_team","project_ids":[id]}],
                "projects":[{"station_id":id,"project_id":id,"revision":1},
                            {"station_id":id,"project_id":second,"revision":1}]},
            "analysis":{"policy":second,"revision":1,"quiet":0,"busy":false,"findings":[]},
            "messages":{"rows":[{"seq":1,"route":0,"event":id,"created":1000,"from_self":false,
                 "text":"sample", "category":"work", "evidence":"sample", "explanation":"A request.",
                 "task":"general","owner":"me","reason":"disabled","manual":true,"project":id}]}
        });
        let parse = |v: &serde_json::Value| serde_json::from_value::<State>(v.clone()).unwrap();
        assert!(parse(&response).matches(&request));
        assert!(!parse(&response).matches(&Request::Read {}));
        let mut linked = response.clone();
        linked["scope"]["routes"][0]["peer"] = "ou_peer".into();
        linked["analysis"]["findings"] = serde_json::json!([{
            "event":id, "created":1000, "category":"supplement", "owner":"unknown",
            "result":"noted", "project":id, "session":second, "assignable":false
        }]);
        linked["messages"]["rows"][0]["category"] = "supplement".into();
        linked["messages"]["rows"][0]["reason"] = "linked".into();
        linked["messages"]["rows"][0]["session"] = second.clone().into();
        linked["messages"]["rows"][0]["manual"] = false.into();
        assert!(parse(&linked).matches(&request));
        let mut invalid = response.clone();
        invalid["messages"]["rows"][0]["validation"] = "quote".into();
        assert!(!parse(&invalid).matches(&request));
        invalid["messages"]["rows"][0]["reason"] = "invalid".into();
        assert!(parse(&invalid).matches(&request));
        invalid["messages"]["rows"][0]["validation"] = "background".into();
        assert!(parse(&invalid).matches(&request));
        invalid["messages"]["rows"][0]["validation"] = "untrusted raw output".into();
        assert!(serde_json::from_value::<State>(invalid).is_err());
        response["messages"]["rows"][0]["project"] = second.into();
        assert!(!parse(&response).matches(&request));
        response["messages"]["rows"][0]["project"] = id.clone().into();
        response["analysis"]["policy"] = id.into();
        assert!(!parse(&response).matches(&request));
    }

    #[test]
    fn no_injection_or_plaintext_reply() {
        for json in [
            r#"{"op":"read","text":"test"}"#,
            r#"{"op":"event"}"#,
            r#"{"op":"connect","app_id":"test","app_secret":"sample","url":"http://localhost"}"#,
        ] {
            assert!(serde_json::from_str::<Request>(json).is_err());
        }
        let mut reply = serde_json::json!({"phase":"offline","accepted":0,"ignored":0,
            "duplicates":0,"pending":0,"gaps":0,"revoked":false});
        assert!(serde_json::from_value::<State>(reply.clone())
            .unwrap()
            .matches(&Request::Read {}));
        reply["pending"] = 1.into();
        assert!(!serde_json::from_value::<State>(reply.clone())
            .unwrap()
            .matches(&Request::Read {}));
        reply["text"] = "sample".into();
        assert!(serde_json::from_value::<State>(reply).is_err());
    }
}
#[cfg(test)]
#[tokio::test]
async fn packaged_sidecar_roundtrips_personal_scope_without_model_access() {
    use crate::sidecar::{CommandKind, Response, Worker};
    use serde_json::json;
    let dir = std::env::temp_dir().join(format!(
        "alder-feishu-worker-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(concat!("alder-sidecar-", env!("ALDER_TARGET")));
    let mut worker = Worker::start(&path, Some(&dir)).unwrap();
    let mut projects = Vec::new();
    for name in ["a", "b"] {
        let save = serde_json::from_value(json!({
            "request_id": name.repeat(32), "profile":{"name":name,"template":"custom"}
        }))
        .unwrap();
        let Response::ProjectRecord(project) = worker
            .request(CommandKind::SaveProject(&save))
            .await
            .unwrap()
        else {
            panic!("project creation failed")
        };
        let p = serde_json::to_value(project).unwrap();
        projects.push(json!({
            "project_id":p["project_id"], "station_id":p["station_id"], "revision":p["revision"]
        }));
    }
    let first = &projects[0]["project_id"];
    let second = &projects[1]["project_id"];
    let scope: Scope = serde_json::from_value(json!({
        "owner":"ou_self",
        "include_self":true,
        "windows":{"context_minutes":5,"follow_minutes":60,"max_minutes":240},
        "routes":[
            {"chat_id":"oc_dm","peer":"ou_peer","project_ids":[second,first]},
            {"chat_id":"oc_team","peer":null,"project_ids":[first],"trigger":"mention","follow_thread":true},
            {"chat_id":"oc_smart","peer":null,"project_ids":[],"trigger":"smart"},
            {"chat_id":"oc_all","peer":null,"project_ids":[]}
        ],
        "projects":projects
    }))
    .unwrap();
    let Response::Feishu(state) = worker
        .request(CommandKind::Feishu(&Request::Follow {
            scope: scope.clone(),
            since: None,
        }))
        .await
        .unwrap()
    else {
        panic!("scope mismatch")
    };
    assert!(state.scope == Some(scope) && state.analysis.is_none());
    worker
        .request(CommandKind::Feishu(&Request::Disconnect {
            connection: state.connection.unwrap(),
        }))
        .await
        .unwrap();
    worker.close().await;
    std::fs::remove_dir_all(dir).unwrap();
}
