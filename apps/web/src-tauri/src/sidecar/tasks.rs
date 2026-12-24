//! Typed read-only task frames. Bind each result to its request and conversation.
use super::{CommandKind, Response, SampleReport};
use serde::{Deserialize, Serialize};
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Research,
    SampleInspection,
}
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Goal {
    Ideas,
    Peers,
    Models,
    Products,
    Industry,
    Technology,
}
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Sample,
    Paste,
}
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Pending,
    Running,
    Paused,
    Completed,
    Cancelled,
    Failed,
}
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Checking,
    Accounts,
    Topics,
    Comparing,
    Verifying,
    Inspection,
    Done,
}
#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Dimension {
    Account,
    Topic,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct StartRun {
    pub request_id: String,
    pub conversation_id: String,
    pub message_id: String,
    pub kind: Kind,
    pub goal: Option<Goal>,
    pub source: Source,
    #[serde(default)]
    pub rows: Vec<(u16, u16, u64)>,
    #[serde(default)]
    pub measurements: Vec<(u16, u16, u16, u16, i64)>,
    #[serde(default)]
    pub confirmed: bool,
    #[serde(default)]
    pub keep: bool,
    #[serde(default)]
    pub pause_before_analysis: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RunRef {
    pub(super) run_id: String,
    pub(super) conversation_id: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Control {
    pub(super) run_id: String,
    pub(super) conversation_id: String,
    pub(super) version: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RunQuery {
    pub(super) before: u64,
    pub(super) limit: u8,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Subscription {
    pub(super) run_id: String,
    pub(super) conversation_id: String,
    pub(super) after_seq: u64,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PageRequest {
    run_id: String,
    conversation_id: String,
    version: u64,
    offset: u32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    run_id: String,
    conversation_id: String,
    version: u64,
    message_id: String,
    kind: Kind,
    goal: Option<Goal>,
    source: Source,
    keep: bool,
    status: Status,
    phase: Phase,
    last_seq: u64,
    size: u32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Event {
    run_id: String,
    conversation_id: String,
    seq: u64,
    status: Status,
    phase: Phase,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Replay {
    pub snapshot: Snapshot,
    pub events: Vec<Event>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RunPage {
    pub runs: Vec<Snapshot>,
    next_before: Option<u64>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Metric {
    dimension: Dimension,
    excluded: bool,
    group: u16,
    count: u16,
    median: f64,
    left: u16,
    right: u16,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Difference {
    index: u16,
    baseline: Option<u16>,
    delta: Option<i64>,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ArtifactPage {
    run_id: String,
    conversation_id: String,
    version: u64,
    offset: u32,
    pub metrics: Vec<Metric>,
    pub differences: Vec<Difference>,
    next_offset: Option<u32>,
    pub inspection: Option<SampleReport>,
}

pub(super) fn key(s: &str) -> bool {
    s.len() == 32
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

impl Snapshot {
    fn matches(&self, id: &str, owner: &str) -> bool {
        key(&self.run_id)
            && key(&self.conversation_id)
            && key(&self.message_id)
            && self.run_id == id
            && self.conversation_id == owner
            && self.last_seq == self.version
            && self.version > 0
            && self.size <= 2000
            && (self.status == Status::Completed) == (self.phase == Phase::Done)
            && (self.kind == Kind::Research) == self.goal.is_some()
            && (!self.keep || (self.source == Source::Sample && self.kind == Kind::Research))
            && (self.size > 0) == (self.status == Status::Completed && self.kind == Kind::Research)
    }
}

pub(super) fn validate(response: &Response, cmd: CommandKind<'_>) -> bool {
    use CommandKind::*;
    match (response, cmd) {
        (Response::Snapshot(s), StartRun(r)) => {
            s.matches(&r.request_id, &r.conversation_id)
                && s.kind == r.kind
                && s.message_id == r.message_id
                && s.goal == r.goal
                && s.source == r.source
                && s.keep == r.keep
        }
        (Response::Snapshot(s), GetRun(r)) => s.matches(&r.run_id, &r.conversation_id),
        (Response::Snapshot(s), PauseRun(r) | ResumeRun(r) | CancelRun(r)) => {
            s.matches(&r.run_id, &r.conversation_id)
                && r.version.checked_add(1) == Some(s.version)
                && matches!(
                    (cmd, &s.status),
                    (PauseRun(_), Status::Paused)
                        | (ResumeRun(_), Status::Pending)
                        | (CancelRun(_), Status::Cancelled)
                )
        }
        (Response::RunPage(page), ListRuns(q)) => {
            page.runs.len() <= q.limit as usize
                && q.limit <= 40
                && page
                    .runs
                    .iter()
                    .all(|s| s.keep && s.matches(&s.run_id, &s.conversation_id))
                && page
                    .next_before
                    .is_none_or(|n| n > 0 && (q.before == 0 || n < q.before))
        }
        (Response::Replay(p), SubscribeRun(r)) => {
            p.snapshot.matches(&r.run_id, &r.conversation_id)
                && p.snapshot
                    .last_seq
                    .checked_sub(r.after_seq)
                    .map(|d| d.min(32))
                    == Some(p.events.len() as u64)
                && p.events.iter().enumerate().all(|(i, e)| {
                    e.run_id == r.run_id
                        && e.conversation_id == r.conversation_id
                        && e.seq == r.after_seq + i as u64 + 1
                })
        }
        (Response::ArtifactPage(p), GetArtifactPage(r)) => {
            p.run_id == r.run_id
                && p.conversation_id == r.conversation_id
                && p.version == r.version
                && p.offset == r.offset
                && p.metrics.len() + p.differences.len() <= 96
                && (p.metrics.is_empty() || p.differences.is_empty())
                && p.differences.iter().all(|d| {
                    d.index < 500
                        && d.baseline.is_some() == d.delta.is_some()
                        && d.baseline.is_none_or(|b| b <= d.index)
                        && d.delta.is_none_or(|n| n.unsigned_abs() <= 200000000000000)
                })
                && p.next_offset.is_none_or(|n| {
                    n > r.offset
                        && n <= 2000
                        && n - r.offset == (p.metrics.len() + p.differences.len()) as u32
                })
                && p.inspection.is_some() == (p.metrics.is_empty() && p.differences.is_empty())
                && p.inspection.as_ref().is_none_or(super::valid_sample)
                && p.metrics.iter().all(|m| {
                    m.group < 500
                        && m.left < 500
                        && m.right < 500
                        && (1..=500).contains(&m.count)
                        && (0.0..1e12).contains(&m.median)
                })
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::Worker;
    use std::{path::Path, time::Duration};
    use tokio::time::{sleep, timeout};

    #[tokio::test]
    async fn packaged_research_roundtrip_and_restart() {
        timeout(Duration::from_secs(150), async {
            let exe = Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("binaries")
                .join(concat!("alder-sidecar-", env!("ALDER_TARGET")));
            let dir = std::env::temp_dir().join(format!(
                "alder-task-test-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            std::fs::create_dir(&dir).unwrap();
            let mut worker = Worker::start(&exe, Some(&dir)).unwrap();
            let mut legacy = worker.queue(CommandKind::InspectSample).unwrap();
            let mut probe = worker.queue(CommandKind::Health).unwrap();
            assert!(matches!(
                probe.reply(CommandKind::Health).await,
                Ok(Response::Health(_))
            ));
            assert!(matches!(
                legacy.reply(CommandKind::InspectSample).await,
                Ok(Response::Sample(_))
            ));
            let input = StartRun {
                request_id: "a".repeat(32),
                message_id: "b".repeat(32),
                conversation_id: "c".repeat(32),
                kind: Kind::Research,
                goal: Some(Goal::Models),
                source: Source::Sample,
                keep: true,
                pause_before_analysis: true,
                rows: vec![],
                measurements: vec![],
                confirmed: false,
            };
            let reference = RunRef {
                run_id: input.request_id.clone(),
                conversation_id: input.conversation_id.clone(),
            };
            let Response::Snapshot(first) =
                worker.request(CommandKind::StartRun(&input)).await.unwrap()
            else {
                panic!()
            };
            assert_eq!(first.status, Status::Pending);
            worker.request(CommandKind::Health).await.unwrap();
            let version = loop {
                let Response::Snapshot(s) = worker
                    .request(CommandKind::GetRun(&reference))
                    .await
                    .unwrap()
                else {
                    panic!()
                };
                if s.status == Status::Paused {
                    break s.version;
                }
                assert_ne!(s.status, Status::Failed);
                sleep(Duration::from_millis(30)).await;
            };
            worker.close().await;
            let mut worker = Worker::start(&exe, Some(&dir)).unwrap();
            let Response::RunPage(list) = worker
                .request(CommandKind::ListRuns(&RunQuery {
                    before: 0,
                    limit: 10,
                }))
                .await
                .unwrap()
            else {
                panic!()
            };
            assert_eq!(list.runs[0].status, Status::Paused);
            let control = Control {
                run_id: reference.run_id.clone(),
                conversation_id: reference.conversation_id.clone(),
                version,
            };
            worker
                .request(CommandKind::ResumeRun(&control))
                .await
                .unwrap();
            assert!(matches!(
                worker.request(CommandKind::CancelRun(&control)).await,
                Err("run_conflict")
            ));
            let sub = Subscription {
                run_id: reference.run_id.clone(),
                conversation_id: reference.conversation_id.clone(),
                after_seq: version,
            };
            let completed = loop {
                let Response::Replay(replay) = worker
                    .request(CommandKind::SubscribeRun(&sub))
                    .await
                    .unwrap()
                else {
                    panic!()
                };
                if replay.snapshot.status == Status::Completed {
                    break replay.snapshot;
                }
                assert_ne!(replay.snapshot.status, Status::Failed);
                sleep(Duration::from_millis(30)).await;
            };
            let page = PageRequest {
                run_id: reference.run_id,
                conversation_id: reference.conversation_id,
                version: completed.version,
                offset: 0,
            };
            let Response::ArtifactPage(output) = worker
                .request(CommandKind::GetArtifactPage(&page))
                .await
                .unwrap()
            else {
                panic!()
            };
            assert_eq!(output.differences[1].delta, Some(30000));
            assert_eq!(output.differences[2].baseline, None);
            let other = PageRequest {
                run_id: "0".repeat(32),
                ..page
            };
            let mut bytes =
                serde_json::to_vec(&serde_json::json!({"protocol":1,"id":1,"result":output}))
                    .unwrap();
            bytes.push(b'\n');
            assert!(super::super::decode(&bytes, 1, CommandKind::GetArtifactPage(&other)).is_err());
            worker.close().await;
            std::fs::remove_dir_all(dir).unwrap();
        })
        .await
        .unwrap();
    }
}
