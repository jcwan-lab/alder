//! Only profile metadata crosses this boundary. No paths or file grants.
use super::{tasks::key, workspaces::WorkspaceRecord, CommandKind, Response};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct ProjectProfile {
    name: String,
    template: String,
    objective: Option<String>,
    background: Option<String>,
    guide: Option<String>,
    stage: Option<String>,
    opener: Option<String>,
    summary: Option<String>,
    #[serde(default)]
    interests: Vec<u8>,
    #[serde(default)]
    excluded: Vec<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectSave {
    folder_selection: Option<String>,
    request_id: String,
    station_id: Option<String>,
    project_id: Option<String>,
    revision: Option<u64>,
    profile: ProjectProfile,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectRef {
    station_id: String,
    project_id: String,
    revision: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectRecord {
    folder_label: Option<String>,
    main_conversation_id: String,
    station_id: String,
    project_id: String,
    revision: u64,
    profile: ProjectProfile,
}

impl ProjectRecord {
    fn valid(&self) -> bool {
        self.folder_label
            .as_ref()
            .is_none_or(|label| !label.trim().is_empty() && label.chars().count() <= 255)
            && key(&self.main_conversation_id)
            && key(&self.station_id)
            && key(&self.project_id)
            && self.revision > 0
            && !self.profile.name.trim().is_empty()
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ProjectPage {
    projects: Vec<ProjectRecord>,
    next_after: Option<u64>,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum MemoryField {
    Objective,
    Background,
    Guide,
    StationGuide,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum MemorySource {
    UserMessage,
    Manual,
    ReportReview,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemoryDraft {
    station_id: String,
    project_id: String,
    revision: u64,
    field: MemoryField,
    source: MemorySource,
    value: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemoryPreview {
    candidate_id: String,
    station_id: String,
    project_id: String,
    revision: u64,
    field: MemoryField,
    source: MemorySource,
    value: String,
    previous: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemoryDecision {
    candidate_id: String,
    confirm: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemoryReceipt {
    candidate_id: String,
    project: Option<ProjectRecord>,
    station: Option<WorkspaceRecord>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Mode {
    Rules,
    Model,
    Compare,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemoryBinding {
    station_id: String,
    project_id: String,
    revision: u64,
    mode: Mode,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemoryQuery {
    station_id: String,
    project_id: String,
    revision: u64,
    request_id: String,
    conversation_id: String,
    session: Option<String>,
    turn: Option<u32>,
    demo_text: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Engine {
    Rules,
    Model,
    Fallback,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Relation {
    New,
    Supplement,
    Conflict,
    Unknown,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Proposal {
    field: MemoryField,
    previous: Option<String>,
    quote: String,
    value: String,
    relation: Relation,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemorySuggestions {
    station_id: String,
    project_id: String,
    revision: u64,
    request_id: String,
    engine: Engine,
    items: Vec<Proposal>,
}

pub(super) fn validate(response: &Response, cmd: CommandKind<'_>) -> bool {
    match (response, cmd) {
        (Response::ProjectRef(p), CommandKind::DeleteProject(q)) => {
            key(&p.station_id)
                && key(&p.project_id)
                && p.revision > 0
                && p.station_id == q.station_id
                && p.project_id == q.project_id
                && p.revision == q.revision
        }
        (Response::ProjectRecord(p), CommandKind::SaveProject(q)) => {
            p.valid()
                && &p.station_id == q.station_id.as_ref().unwrap_or(&p.project_id)
                && (q.project_id.is_some()
                    || p.folder_label.is_some() == q.folder_selection.is_some())
                && p.profile == q.profile
                && q.project_id.as_ref().is_none_or(|id| id == &p.project_id)
                && q.revision.unwrap_or(0).checked_add(1) == Some(p.revision)
        }
        (Response::ProjectPage(p), CommandKind::ListProjects(q)) => {
            p.projects.len() <= 1
                && p.projects.iter().all(ProjectRecord::valid)
                && p.next_after
                    .is_none_or(|n| n > q.after && !p.projects.is_empty())
        }
        (Response::MemorySuggestions(p), CommandKind::SuggestMemory(q)) => {
            key(&p.request_id)
                && p.request_id == q.request_id
                && key(&p.project_id)
                && p.project_id == q.project_id
                && key(&p.station_id)
                && p.station_id == q.station_id
                && p.revision > 0
                && p.revision == q.revision
                && p.items.len() <= 3
                && (q.demo_text.is_none() || matches!(p.engine, Engine::Rules))
                && p.items.iter().enumerate().all(|(i, item)| {
                    item.field != MemoryField::StationGuide
                        && !p.items[..i].iter().any(|other| other.field == item.field)
                        && !item.quote.trim().is_empty()
                        && item.quote.chars().count() <= 500
                        && item.value.chars().count() <= 1002
                        && item.value.contains(&item.quote)
                        && item
                            .previous
                            .as_ref()
                            .is_none_or(|old| old.chars().count() <= 500)
                        && match item.relation {
                            Relation::Supplement => item
                                .previous
                                .as_ref()
                                .is_some_and(|old| item.value.starts_with(old)),
                            _ => item.value == item.quote,
                        }
                })
        }
        (Response::MemoryPreview(p), CommandKind::PreviewMemory(q)) => {
            key(&p.candidate_id)
                && p.project_id == q.project_id
                && p.station_id == q.station_id
                && p.revision == q.revision
                && p.field == q.field
                && p.source == q.source
                && p.value == q.value
        }
        (Response::MemoryReceipt(p), CommandKind::ResolveMemory(q)) => {
            key(&p.candidate_id)
                && p.candidate_id == q.candidate_id
                && usize::from(p.project.is_some()) + usize::from(p.station.is_some())
                    == usize::from(q.confirm)
                && p.project.as_ref().is_none_or(ProjectRecord::valid)
                && p.station.as_ref().is_none_or(|s| key(&s.workspace_id))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn standalone_project_requires_an_authoritative_main_conversation() {
        let create: ProjectSave = serde_json::from_value(json!({
            "request_id": "1".repeat(32), "profile": {"name": "A", "template": "custom"}
        }))
        .unwrap();
        let mut record = json!({
            "project_id": "a".repeat(32), "station_id": "a".repeat(32),
            "main_conversation_id": "b".repeat(32), "revision": 1,
            "profile": {"name": "A", "template": "custom"}
        });
        let accepts = |value| {
            let response: Response = serde_json::from_value(value).unwrap();
            validate(&response, CommandKind::SaveProject(&create))
        };
        assert!(accepts(record.clone()));
        record["station_id"] = json!("c".repeat(32));
        assert!(!accepts(record.clone()));
        record["station_id"] = json!("a".repeat(32));
        record["main_conversation_id"] = json!("invalid");
        assert!(!accepts(record));
    }

    #[test]
    fn suggestions_match_request_and_cannot_grant_station_edits() {
        let scope = json!({
            "project_id": "a".repeat(32), "station_id": "b".repeat(32),
            "revision": 7, "request_id": "c".repeat(32)
        });
        let mut input = scope.clone();
        input["session"] = json!("d".repeat(32));
        input["conversation_id"] = json!("e".repeat(32));
        input["turn"] = json!(2);
        let query: MemoryQuery = serde_json::from_value(input).unwrap();
        let mut output = scope;
        output["engine"] = json!("model");
        output["items"] = json!([{
            "field":"guide", "quote":"Keep it short", "previous":null,
            "value":"Keep it short","relation":"new"
        }]);
        let accepted = |value| {
            let result: Response = serde_json::from_value(value).unwrap();
            validate(&result, CommandKind::SuggestMemory(&query))
        };
        assert!(accepted(output.clone()));
        output["revision"] = json!(8);
        assert!(!accepted(output.clone()));
        output["revision"] = json!(7);
        output["items"][0]["field"] = json!("station_guide");
        assert!(!accepted(output.clone()));
        output["items"][0]["confirm"] = json!(true);
        assert!(serde_json::from_value::<MemorySuggestions>(output).is_err());
    }
}
