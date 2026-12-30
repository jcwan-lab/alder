//! A native picker supplies the only filesystem path. Reads use indices from that inventory.
use super::tasks::key;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Binding {
    station_id: String,
    pub(super) project_id: String,
    pub(super) revision: u64,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Quote {
    question: String,
    answer: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Review {
    pub(super) work: Option<super::work::Reference>,
    pub(super) task_conversation: Option<String>,
    pub(super) project_tools: Option<String>,
    auto_grant: Option<String>,
    #[serde(default)]
    private_turn: bool,
    endpoint: String,
    model: String,
    pub(super) project: Option<Binding>,
    epoch: Option<u64>,
    #[serde(default)]
    recent: Vec<Quote>,
    #[serde(default)]
    notes: BTreeMap<String, String>,
    #[serde(default)]
    sources: Vec<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ReadPlan {
    tool: String,
    #[serde(default)]
    query: String,
    #[serde(default)]
    index: u32,
    #[serde(default = "first_line")]
    line: u32,
}
fn first_line() -> u32 {
    1
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeskRequest {
    pub op: String,
    station_id: Option<String>,
    request: String,
    project: Option<Binding>,
    grant: Option<String>,
    plan: Option<ReadPlan>,
    session: Option<String>,
    conversation: Option<String>,
    field: Option<String>,
    model: Option<String>,
    prompt: Option<String>,
    target: Option<String>,
    value: Option<String>,
    epoch: Option<u64>,
    sources: Option<Vec<String>>,
    #[serde(skip_deserializing)]
    pub path: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Citation {
    index: u32,
    path: String,
    version: String,
    first: u32,
    last: u32,
    excerpt: String,
    token: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeskResult {
    request: String,
    epoch: u64,
    enabled: bool,
    #[serde(default)]
    readable: bool,
    grant: Option<String>,
    items: Vec<Citation>,
    partial: bool,
    skipped: u32,
}
impl DeskResult {
    pub(super) fn matches(&self, q: &DeskRequest) -> bool {
        self.request == q.request
            && key(&self.request)
            && self.items.len() <= 30
            && (match q.op.as_str() {
                "restore_search" => {
                    self.items.is_empty()
                        && self
                            .grant
                            .as_deref()
                            .is_none_or(|g| self.readable && key(g))
                }
                "allow_search" => {
                    self.readable && self.items.is_empty() && self.grant.as_deref().is_some_and(key)
                }
                "open" | "browse" | "enable_auto" => self.grant.as_deref().is_some_and(key),
                "agent" | "lookup" => self.grant.is_some() && self.grant == q.grant,
                _ => self.grant.is_none() && self.items.is_empty(),
            })
            && self.items.iter().all(|c| {
                key(&c.version)
                    && !c.path.starts_with('/')
                    && !c.path.split('/').any(|p| p == ".." || p.is_empty())
                    && c.excerpt.chars().count() <= 1600
                    && match &c.token {
                        Some(t) => key(t) && c.first > 0 && c.last >= c.first,
                        None => c.excerpt.is_empty(),
                    }
            })
    }
}
