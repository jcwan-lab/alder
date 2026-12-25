//! Typed review and history exchange. The picker alone constructs HostSelection.
use super::{tasks::key, CommandKind, Response};
use serde::{Deserialize, Serialize};
#[derive(Serialize)]
#[serde(deny_unknown_fields)]
pub struct HostSelection {
    pub path: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Grant {
    root_id: String,
    label: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FileStart {
    request_id: String,
    conversation_id: String,
    message_id: String,
    root_id: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    option: Option<Layout>,
    folder: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Resolve {
    run_id: String,
    conversation_id: String,
    version: u64,
    decision_id: String,
    decision_version: u64,
    choice: Choice,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    preference_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    preference_version: Option<u64>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Revision {
    run_id: String,
    conversation_id: String,
    version: u64,
    plan_id: String,
    plan_version: u64,
    choice: Choice,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Approval {
    run_id: String,
    conversation_id: String,
    version: u64,
    approval: Batch,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    run_id: String,
    plan_id: String,
    plan_version: u64,
    decisions: Vec<Decision>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Decision {
    op_id: String,
    approval_status: DecisionStatus,
    edited_target_relpath: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FileEvent {
    seq: u64,
    stage: Stage,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FileSnapshot {
    run_id: String,
    conversation_id: String,
    message_id: String,
    version: u64,
    stage: Stage,
    label: Option<String>,
    demo: bool,
    decision_id: Option<String>,
    decision_version: u64,
    plan: Option<Plan>,
    changed: u32,
    events: Vec<FileEvent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    preference_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    preference_version: Option<u64>,
    #[serde(default)]
    preference_stale: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    directory_scope_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    applied_choice: Option<Choice>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    plan_id: String,
    run_id: String,
    plan_version: u64,
    summary: String,
    created_at: String,
    ops: Vec<Op>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Op {
    op_id: String,
    op_type: String,
    source_relpath: String,
    source_sha256: String,
    target_relpath: Option<String>,
    reason: String,
    confidence: f64,
    risk_flags: Vec<String>,
    approval_status: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ConversationTitle {
    #[serde(default)]
    only_if_untitled: bool,
    conversation_id: String,
    title: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ConversationRef {
    conversation_id: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct HistoryQuery {
    conversation_id: String,
    after: u64,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct HistoryPage {
    messages: Vec<Entry>,
    next_after: Option<u64>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    timing: Option<super::ReplyTiming>,
    receipt: Option<super::ModelReceipt>,
    conversation_id: String,
    message_id: String,
    seq: u64,
    run_id: Option<String>,
    file_task: bool,
    text: Option<String>,
    answer: Option<String>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ConversationsPage {
    older_pending: u64,
    conversations: Vec<Summary>,
    next_before: Option<u64>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Summary {
    conversation_id: String,
    last_seq: u64,
    title: Option<String>,
    pending: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Layout {
    Type,
    Archive,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum DecisionStatus {
    Approved,
    EditedAndApproved,
    Rejected,
}
#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Stage {
    Question,
    Planning,
    Review,
    Applying,
    Applied,
    Undoing,
    Undone,
    Rejected,
    Empty,
    Failed,
    Uncertain,
    Revoked,
}

impl FileSnapshot {
    fn matches(&self, id: &str, owner: &str) -> bool {
        key(id)
            && key(owner)
            && self.run_id == id
            && self.conversation_id == owner
            && key(&self.message_id)
            && self.version > 0
            && self.decision_version > 0
            && self.changed <= 12
            && (self.stage == Stage::Question) == self.decision_id.is_some()
            && self.decision_id.as_deref().is_none_or(key)
            && (self.stage != Stage::Review || self.plan.is_some())
            && (!matches!(
                self.stage,
                Stage::Revoked | Stage::Uncertain | Stage::Failed
            ) || (self.plan.is_none()
                && self.label.is_none()
                && self.preference_id.is_none()
                && self.directory_scope_id.is_none()
                && self.applied_choice.is_none()
                && !self.preference_stale))
            && self.preference_id.as_deref().is_none_or(key)
            && self.preference_id.is_some() == self.preference_version.is_some()
            && self.preference_version.is_none_or(|v| v > 0)
            && self.plan.as_ref().is_none_or(|p| {
                p.run_id == id
                    && key(&p.plan_id)
                    && p.plan_version > 0
                    && (1..=12).contains(&p.ops.len())
                    && p.ops.iter().all(|op| {
                        key(&op.op_id)
                            && op.approval_status == "pending"
                            && !op.source_relpath.is_empty()
                            && op.source_sha256.len() == 64
                    })
            })
    }
}

pub(super) fn validate(response: &Response, cmd: CommandKind<'_>) -> bool {
    use CommandKind::*;
    match (response, cmd) {
        (Response::Grant(g), AuthorizeRoot(_)) => key(&g.root_id) && !g.label.is_empty(),
        (Response::ConversationTitle(t), RenameConversation(q)) => {
            key(&t.conversation_id)
                && t.conversation_id == q.conversation_id
                && t.title == q.title
                && t.only_if_untitled == q.only_if_untitled
        }
        (Response::ConversationRef(r), DeleteConversation(q)) => {
            key(&r.conversation_id) && r.conversation_id == q.conversation_id
        }
        (Response::HistoryPage(p), GetConversation(q)) => {
            (1..=32).contains(&p.messages.len())
                && p.messages.iter().enumerate().all(|(i, m)| {
                    m.conversation_id == q.conversation_id
                        && key(&m.message_id)
                        && q.after.checked_add(i as u64 + 1) == Some(m.seq)
                        && m.run_id.is_some() != m.text.is_some()
                        && m.run_id.as_deref().is_none_or(key)
                })
                && p.next_after
                    .is_none_or(|n| p.messages.last().is_some_and(|m| m.seq == n))
        }
        (Response::ConversationsPage(p), ListConversations(q)) => {
            p.conversations.len() <= q.limit as usize
                && p.conversations
                    .iter()
                    .all(|s| key(&s.conversation_id) && s.last_seq > 0 && s.pending <= s.last_seq)
                && p.next_before
                    .is_none_or(|n| n > 0 && (q.before == 0 || n < q.before))
        }
        (Response::FileSnapshot(s), StartFileRun(r)) => {
            s.matches(&r.request_id, &r.conversation_id)
                && s.message_id == r.message_id
                && s.demo == r.root_id.is_none()
        }
        (Response::FileSnapshot(s), GetFileRun(r)) => s.matches(&r.run_id, &r.conversation_id),
        (Response::FileSnapshot(s), SubscribeFileRun(r)) => {
            s.matches(&r.run_id, &r.conversation_id)
                && s.version.checked_sub(r.after_seq).map(|d| d.min(32))
                    == Some(s.events.len() as u64)
                && s.events
                    .iter()
                    .enumerate()
                    .all(|(i, e)| e.seq == r.after_seq + i as u64 + 1)
        }
        (Response::FileSnapshot(s), ResolveDecision(r)) => {
            s.matches(&r.run_id, &r.conversation_id)
                && r.version.checked_add(1) == Some(s.version)
                && s.stage == Stage::Planning
        }
        (Response::FileSnapshot(s), RevisePlan(r)) => {
            s.matches(&r.run_id, &r.conversation_id)
                && r.version.checked_add(1) == Some(s.version)
                && s.stage == Stage::Planning
        }
        (Response::FileSnapshot(s), ApprovePlan(r)) => {
            s.matches(&r.run_id, &r.conversation_id)
                && s.version > r.version
                && matches!(s.stage, Stage::Applied | Stage::Rejected | Stage::Uncertain)
                && s.plan.as_ref().is_none_or(|p| {
                    p.plan_id == r.approval.plan_id && p.plan_version == r.approval.plan_version
                })
        }
        (Response::FileSnapshot(s), RollbackRun(r)) => {
            s.matches(&r.run_id, &r.conversation_id)
                && s.version > r.version
                && matches!(s.stage, Stage::Undone | Stage::Uncertain)
        }
        (Response::FileSnapshot(s), RevokeRoot(r)) => {
            s.matches(&r.run_id, &r.conversation_id)
                && s.version > r.version
                && s.stage == Stage::Revoked
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::{
        tasks::{Control, RunRef},
        Worker,
    };
    use std::{
        path::Path,
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    #[tokio::test]
    async fn packaged_file_task_restart_approval_and_undo() {
        let dir = std::env::temp_dir().join(format!(
            "alder-review-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&dir).unwrap();
        let exe = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(concat!("alder-sidecar-", env!("ALDER_TARGET")));
        let mut worker = Worker::start(&exe, Some(&dir)).unwrap();
        let request = FileStart {
            request_id: "a".repeat(32),
            message_id: "b".repeat(32),
            conversation_id: "c".repeat(32),
            root_id: None,
        };
        let Response::FileSnapshot(q) = worker
            .request(CommandKind::StartFileRun(&request))
            .await
            .unwrap()
        else {
            panic!()
        };
        let change = ConversationTitle {
            only_if_untitled: false,
            conversation_id: q.conversation_id.clone(),
            title: "复盘 · Review".into(),
        };
        worker
            .request(CommandKind::RenameConversation(&change))
            .await
            .unwrap();
        worker.close().await;
        let mut worker = Worker::start(&exe, Some(&dir)).unwrap();
        let query = HistoryQuery {
            conversation_id: q.conversation_id.clone(),
            after: 0,
        };
        let Response::HistoryPage(history) = worker
            .request(CommandKind::GetConversation(&query))
            .await
            .unwrap()
        else {
            panic!()
        };
        assert!(history.messages[0].file_task);
        let query = super::super::tasks::RunQuery {
            limit: 20,
            before: 0,
        };
        let Response::ConversationsPage(index) = worker
            .request(CommandKind::ListConversations(&query))
            .await
            .unwrap()
        else {
            panic!()
        };
        assert_eq!(index.conversations.len(), 1);
        assert_eq!(
            index.conversations[0].title.as_deref(),
            Some("复盘 · Review")
        );
        assert_eq!(index.older_pending, 0);
        let r = RunRef {
            run_id: q.run_id.clone(),
            conversation_id: q.conversation_id.clone(),
        };
        let resolve = Resolve {
            run_id: q.run_id,
            conversation_id: q.conversation_id,
            version: q.version,
            decision_id: q.decision_id.unwrap(),
            decision_version: q.decision_version,
            choice: Choice {
                option: Some(Layout::Type),
                folder: None,
            },
            preference_id: None,
            preference_version: None,
        };
        worker
            .request(CommandKind::ResolveDecision(&resolve))
            .await
            .unwrap();
        let s = tokio::time::timeout(Duration::from_secs(20), async {
            loop {
                let Response::FileSnapshot(state) =
                    worker.request(CommandKind::GetFileRun(&r)).await.unwrap()
                else {
                    panic!()
                };
                if state.stage != Stage::Planning {
                    break state;
                }
                tokio::time::sleep(Duration::from_millis(35)).await;
            }
        })
        .await
        .unwrap();
        let plan = s.plan.unwrap();
        let decisions = plan
            .ops
            .iter()
            .filter(|op| op.target_relpath.is_some())
            .map(|op| Decision {
                op_id: op.op_id.clone(),
                approval_status: DecisionStatus::Approved,
                edited_target_relpath: None,
            })
            .collect();
        let approve = Approval {
            run_id: s.run_id.clone(),
            conversation_id: s.conversation_id.clone(),
            version: s.version,
            approval: Batch {
                run_id: s.run_id.clone(),
                plan_id: plan.plan_id,
                plan_version: plan.plan_version,
                decisions,
            },
        };
        let Response::FileSnapshot(applied) = worker
            .request(CommandKind::ApprovePlan(&approve))
            .await
            .unwrap()
        else {
            panic!()
        };
        assert_eq!(applied.changed, 3);
        assert!(matches!(
            worker.request(CommandKind::ApprovePlan(&approve)).await,
            Err("plan_conflict")
        ));
        worker.close().await;
        let mut worker = Worker::start(&exe, Some(&dir)).unwrap();
        let rollback = Control {
            run_id: s.run_id,
            conversation_id: s.conversation_id,
            version: applied.version,
        };
        let Response::FileSnapshot(done) = worker
            .request(CommandKind::RollbackRun(&rollback))
            .await
            .unwrap()
        else {
            panic!()
        };
        assert!(done.stage == Stage::Undone);
        assert!(dir.join(done.label.unwrap()).join("scan_01.pdf").is_file());
        worker.close().await;
        std::fs::remove_dir_all(dir).unwrap();
    }
}
