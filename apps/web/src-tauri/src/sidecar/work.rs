//! Only a reviewed project batch or a versioned control crosses this boundary.
use super::{coordinator::Scope, tasks::key, ModelReceipt, Selection};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Item {
    goal: String,
    constraints: Option<String>,
    acceptance: String,
    #[serde(default)]
    depends_on: Vec<u32>,
    question: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    items: Vec<Item>,
}
impl Plan {
    pub(super) fn valid(&self) -> bool {
        (1..=6).contains(&self.items.len())
            && self.items.iter().enumerate().all(|(i, item)| {
                !item.goal.trim().is_empty()
                    && item.goal.chars().count() <= 180
                    && !item.acceptance.trim().is_empty()
                    && item.acceptance.chars().count() <= 500
                    && item.depends_on.iter().enumerate().all(|(j, k)| {
                        *k > 0 && *k as usize <= i && !item.depends_on[..j].contains(k)
                    })
            })
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    session: String,
    selection: Selection,
    chat_revision: Option<u64>,
    max_tokens: super::coordinator::Limit,
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Pin {
    work_session_id: String,
    run_id: String,
    revision: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Reference {
    pin: Pin,
    token: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Material {
    discussion: Option<String>,
    revision: u64,
    origin: String,
    goal: String,
    constraints: Option<String>,
    decision: Option<String>,
    draft: String,
    citations: Vec<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Preview {
    reference: Reference,
    material: Material,
    endpoint: String,
    model: String,
    max_tokens: super::coordinator::Limit,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    CopyContext {
        project: Scope,
        pin: Pin,
        version: u64,
        language: String,
    },
    Prepare {
        project: Scope,
        pin: Pin,
        epoch: u64,
        conversation_id: String,
        target: Target,
    },
    List {
        project: Scope,
        #[serde(default)]
        before: u64,
        #[serde(default)]
        exclude_synthetic: bool,
    },
    Inspect {
        project: Scope,
        work_session_id: String,
        run_id: String,
    },
    Submit {
        project: Scope,
        request_id: String,
        instruction: String,
        plan: Plan,
        target: Target,
        #[serde(default)]
        from_proposal: bool,
        confirmed: bool,
    },
    Cancel {
        project: Scope,
        work_session_id: String,
        run_id: String,
        version: u64,
    },
    Continue {
        project: Scope,
        work_session_id: String,
        run_id: String,
        version: u64,
        request_id: String,
        decision: String,
        target: Target,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    work_session_id: String,
    run_id: String,
    revision: u64,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Evidence {
    source: String,
    index: Option<u32>,
    quote: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Delivery {
    draft: Option<String>,
    evidence: Vec<Evidence>,
    question: Option<String>,
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Queued,
    Blocked,
    Running,
    Waiting,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SourceLocator {
    chat: String,
    event: String,
    created: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum PointKind {
    Goal,
    Fact,
    Constraint,
    Option,
    Hypothesis,
    Decision,
    Question,
    Conflict,
    Withdrawn,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct DiscussionPoint {
    kind: PointKind,
    text: String,
    source: SourceLocator,
    from_self: bool,
    available: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Summary {
    created_at_ms: Option<u64>,
    source: Option<SourceLocator>,
    brief: Option<String>,
    work_session_id: String,
    run_id: String,
    revision: u64,
    version: u64,
    phase: Phase,
    origin: String,
    goal: String,
    question: Option<String>,
    dependencies: Vec<String>,
    model: String,
    endpoint: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    created_at_ms: Option<u64>,
    source: Option<SourceLocator>,
    work_session_id: String,
    run_id: String,
    revision: u64,
    version: u64,
    phase: Phase,
    origin: String,
    goal: String,
    question: Option<String>,
    dependencies: Vec<String>,
    model: String,
    endpoint: String,
    project: Scope,
    epoch: u64,
    provider: String,
    max_tokens: super::coordinator::Limit,
    config_revision: Option<u64>,
    instruction: Option<String>,
    constraints: Option<String>,
    acceptance: String,
    decision: Option<String>,
    previous_run_id: Option<String>,
    inputs: Vec<Input>,
    source_event: Option<String>,
    delivery: Option<Delivery>,
    receipt: Option<ModelReceipt>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Handoff {
    pin: Pin,
    version: u64,
    text: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct DraftUpdate {
    state: String,
    events: Vec<String>,
    updated_at_ms: Option<u64>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Page {
    draft_update: Option<DraftUpdate>,
    #[serde(default)]
    discussion: Vec<DiscussionPoint>,
    handoff: Option<Handoff>,
    head: Option<Pin>,
    preview: Option<Preview>,
    project: Scope,
    sessions: Vec<Summary>,
    detail: Option<Record>,
    next_before: Option<u64>,
    active: u64,
    waiting: u64,
}

impl Page {
    pub(super) fn matches(&self, q: &Request) -> bool {
        if self.draft_update.as_ref().is_some_and(|update| {
            self.discussion.is_empty()
                || !(1..=16).contains(&update.events.len())
                || update.events.iter().enumerate().any(|(index, event)| {
                    update.events[..index].contains(event)
                        || !self
                            .discussion
                            .iter()
                            .any(|point| &point.source.event == event)
                })
                || !matches!(
                    update.state.as_str(),
                    "queued" | "updating" | "stale" | "synced"
                )
                || update
                    .updated_at_ms
                    .is_some_and(|ms| !(1..=8_640_000_000_000_000).contains(&ms))
        }) {
            return false;
        }
        if !self.discussion.is_empty() {
            let Some(row) = &self.detail else {
                return false;
            };
            let Some(origin) = &row.source else {
                return false;
            };
            if !matches!(q, Request::Inspect { .. })
                || row.origin != "feishu"
                || row.phase == Phase::Cancelled
                || self
                    .head
                    .as_ref()
                    .is_none_or(|head| head.run_id != row.run_id)
                || self.discussion.len() > 16
                || self
                    .discussion
                    .iter()
                    .filter(|p| matches!(p.kind, PointKind::Goal))
                    .count()
                    != 1
                || self.discussion.iter().any(|p| {
                    p.source.chat != origin.chat
                        || !key(&p.source.chat)
                        || !key(&p.source.event)
                        || !(1..=8_640_000_000_000_000).contains(&p.source.created)
                        || p.text.trim().is_empty()
                        || p.text.chars().count() > 72
                        || p.text.contains(['\r', '\n'])
                })
            {
                return false;
            }
        }
        if self.preview.is_some() != matches!(q, Request::Prepare { .. })
            || self.handoff.is_some() != matches!(q, Request::CopyContext { .. })
        {
            return false;
        }
        let (project, detail) = match q {
            Request::CopyContext {
                project,
                pin,
                version,
                language,
            } => {
                return &self.project == project
                    && self.sessions.is_empty()
                    && self.detail.is_none()
                    && self.head.is_none()
                    && matches!(language.as_str(), "en" | "zh-CN")
                    && key(&pin.work_session_id)
                    && key(&pin.run_id)
                    && pin.revision > 0
                    && *version > 0
                    && self.handoff.as_ref().is_some_and(|h| {
                        &h.pin == pin
                            && h.version == *version
                            && !h.text.trim().is_empty()
                            && h.text.chars().count() <= 2400
                    });
            }
            Request::Prepare {
                project,
                pin,
                target,
                ..
            } => {
                if !self.preview.as_ref().is_some_and(|p| {
                    &p.reference.pin == pin
                        && key(&p.reference.token)
                        && p.material.revision == pin.revision
                        && p.max_tokens == target.max_tokens
                        && p.model == target.selection.model
                        && !p.material.draft.is_empty()
                        && p.material.discussion.as_ref().is_none_or(|text| {
                            p.material.origin == "feishu"
                                && !text.trim().is_empty()
                                && text.chars().count() <= 1800
                        })
                        && (1..=8).contains(&p.material.citations.len())
                }) {
                    return false;
                }
                (project, Some((&pin.work_session_id, &pin.run_id)))
            }
            Request::List { project, .. }
            | Request::Cancel { project, .. }
            | Request::Continue { project, .. } => (project, None),
            Request::Submit {
                project,
                plan,
                confirmed,
                ..
            } => {
                if !confirmed || !plan.valid() {
                    return false;
                }
                (project, None)
            }
            Request::Inspect {
                project,
                work_session_id,
                run_id,
            } => (project, Some((work_session_id, run_id))),
        };
        &self.project == project
            && self.sessions.len() <= 12
            && self.sessions.iter().all(|r| {
                if r.source.as_ref().is_some_and(|s| {
                    r.origin != "feishu" || !key(&s.chat) || !key(&s.event) || s.created == 0
                }) {
                    return false;
                }
                key(&r.work_session_id)
                    && r.created_at_ms
                        .is_none_or(|ms| (1..=8_640_000_000_000_000).contains(&ms))
                    && key(&r.run_id)
                    && r.revision > 0
                    && r.version > 0
                    && r.dependencies.len() <= 5
                    && r.dependencies.iter().all(|d| key(d))
                    && r.brief.as_ref().map_or(true, |text| {
                        !text.trim().is_empty()
                            && text.chars().count() <= 96
                            && !text.contains(['\n', '\r'])
                    })
                    && matches!(r.origin.as_str(), "human" | "synthetic" | "feishu")
            })
            && match (detail, &self.detail) {
                (None, None) => true,
                (Some((session, run)), Some(r)) => {
                    self.head.as_ref().is_some_and(|h| {
                        &h.work_session_id == session && h.revision >= r.revision && key(&h.run_id)
                    }) && &r.run_id == run
                        && &r.work_session_id == session
                        && r.created_at_ms
                            .is_none_or(|ms| (1..=8_640_000_000_000_000).contains(&ms))
                        && r.project.project_id == project.project_id
                        && r.version > 0
                        && r.revision > 0
                        && (r.phase != Phase::Completed
                            || (r
                                .receipt
                                .as_ref()
                                .is_some_and(|v| v.model == r.model && !v.fast)
                                && r.delivery
                                    .as_ref()
                                    .is_some_and(|d| d.draft.is_some() && !d.evidence.is_empty())))
                }
                _ => false,
            }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn discussion_is_scoped_to_the_current_feishu_detail() {
        let project = json!({"project_id":"a".repeat(32),"station_id":"b".repeat(32),"revision":2});
        let pin = json!({"work_session_id":"c".repeat(32),"run_id":"d".repeat(32),"revision":1});
        let source = json!({"chat":"e".repeat(32),"event":"f".repeat(32),"created":1});
        let inspect = serde_json::from_value(json!({
            "op":"inspect","project":project,"work_session_id":pin["work_session_id"],"run_id":pin["run_id"]
        })).unwrap();
        let mut page: Page = serde_json::from_value(json!({
            "project":project,"head":pin,"sessions":[],"active":1,"waiting":0,
            "discussion":[{"kind":"goal","text":"check","source":source,"from_self":false,"available":true}],
            "detail":{"source":source,"work_session_id":pin["work_session_id"],"run_id":pin["run_id"],
            "revision":1,"version":1,"phase":"running","origin":"feishu","goal":"review","dependencies":[],
            "model":"beta","endpoint":"local","project":project,"epoch":0,"provider":"test","max_tokens":512,
            "acceptance":"draft","inputs":[]}
        })).unwrap();
        assert!(page.matches(&inspect));
        page.draft_update = Some(DraftUpdate {
            state: "queued".into(),
            events: vec!["f".repeat(32)],
            updated_at_ms: None,
        });
        assert!(page.matches(&inspect));
        page.draft_update
            .as_mut()
            .unwrap()
            .events
            .push("e".repeat(32));
        assert!(!page.matches(&inspect));
        page.draft_update = None;
        page.discussion[0].source.chat = "1".repeat(32);
        assert!(!page.matches(&inspect));
        page.detail = None;
        page.head = None;
        let list = serde_json::from_value(json!({"op":"list","project":project})).unwrap();
        assert!(!page.matches(&list));
    }

    #[test]
    fn clipboard_requires_matching_version_and_an_isolated_response() {
        let project = json!({"project_id":"a".repeat(32),"station_id":"b".repeat(32),"revision":2});
        let pin = json!({"work_session_id":"c".repeat(32),"run_id":"d".repeat(32),"revision":1});
        let request: Request = serde_json::from_value(json!({
            "op":"copy_context","project":project,"pin":pin,"version":4,"language":"zh-CN"
        }))
        .unwrap();
        let mut page: Page = serde_json::from_value(json!({
            "project":project,"sessions":[],"active":0,"waiting":0,
            "handoff":{"pin":pin,"version":4,"text":"Review V1"}
        }))
        .unwrap();
        assert!(page.matches(&request));
        let list = serde_json::from_value(json!({"op":"list","project":project})).unwrap();
        assert!(!page.matches(&list));
        page.handoff.as_mut().unwrap().version += 1;
        assert!(!page.matches(&request));
        page.handoff.as_mut().unwrap().version = 4;
        page.handoff.as_mut().unwrap().pin.run_id = "e".repeat(32);
        assert!(!page.matches(&request));
    }
    #[test]
    fn workflow_actions_do_not_include_delete_or_adopt() {
        for op in ["delete", "adopt"] {
            let request = json!({"op":op,"project":{"project_id":"a".repeat(32),"station_id":"b".repeat(32),"revision":2},
                "work_session_id":"c".repeat(32),"run_id":"d".repeat(32),"version":4,"confirmed":true});
            assert!(serde_json::from_value::<Request>(request).is_err());
        }
    }

    #[test]
    fn rejects_other_projects_and_unordered_dependencies() {
        let p = json!({"project_id":"a".repeat(32),"station_id":"a".repeat(32),"revision":1});
        let q: Request = serde_json::from_value(json!({"op":"list","project":p})).unwrap();
        let mut page: Page =
            serde_json::from_value(json!({"project":p,"sessions":[],"active":0,"waiting":0}))
                .unwrap();
        assert!(page.matches(&q));
        page.project.project_id = "b".repeat(32);
        assert!(!page.matches(&q));
        let bad: Plan = serde_json::from_value(
            json!({"items":[{"goal":"x","acceptance":"check","depends_on":[1]}]}),
        )
        .unwrap();
        assert!(!bad.valid());
    }
}
