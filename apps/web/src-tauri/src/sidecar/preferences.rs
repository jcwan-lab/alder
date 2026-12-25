//! Confirmed personal preferences IPC. Never carries tool permissions, credentials or raw files.
use super::{
    filing::Choice,
    tasks::{key, Goal},
    CommandKind, Response,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ScopeType {
    Workspace,
    Project,
    Directory,
}

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PreferenceKind {
    FilingLayout,
    ResearchDefault,
}

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PreferenceStatus {
    Active,
    Paused,
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ResearchRule {
    goal: Goal,
    #[serde(default)]
    exclude_outlier: bool,
    default_view: String,
    #[serde(default)]
    note: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Preference {
    preference_id: String,
    scope_type: ScopeType,
    scope_id: String,
    scope_label: String,
    kind: PreferenceKind,
    status: PreferenceStatus,
    version: u64,
    source_run_id: Option<String>,
    confirmed_at: String,
    filing: Option<Choice>,
    research: Option<ResearchRule>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PreferenceCreate {
    station_id: Option<String>,
    scope_type: ScopeType,
    scope_id: String,
    scope_label: String,
    kind: PreferenceKind,
    #[serde(default)]
    source_run_id: Option<String>,
    #[serde(default)]
    filing: Option<Choice>,
    #[serde(default)]
    research: Option<ResearchRule>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PreferenceUpdate {
    preference_id: String,
    version: u64,
    #[serde(default)]
    status: Option<PreferenceStatus>,
    #[serde(default)]
    filing: Option<Choice>,
    #[serde(default)]
    research: Option<ResearchRule>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PreferenceRef {
    preference_id: String,
    version: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PreferenceQuery {
    #[serde(default)]
    after: u64,
    #[serde(default)]
    scope_type: Option<ScopeType>,
    #[serde(default)]
    scope_id: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MemorySettings {
    enabled: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PreferencePage {
    enabled: bool,
    preferences: Vec<Preference>,
    next_after: Option<u64>,
}

impl Preference {
    fn valid(&self) -> bool {
        key(&self.preference_id)
            && !self.scope_id.is_empty()
            && self.scope_id.len() <= 128
            && !self.scope_label.trim().is_empty()
            && self.version > 0
            && self.source_run_id.as_deref().is_none_or(key)
            && match self.kind {
                PreferenceKind::FilingLayout => self.filing.is_some() && self.research.is_none(),
                PreferenceKind::ResearchDefault => {
                    self.filing.is_none()
                        && self.research.as_ref().is_some_and(|r| {
                            matches!(r.default_view.as_str(), "report" | "data" | "sources")
                        })
                }
            }
    }
}

pub(super) fn validate(response: &Response, cmd: CommandKind<'_>) -> bool {
    use CommandKind::*;
    match (response, cmd) {
        (Response::Preference(p), SavePreference(req)) => {
            p.valid()
                && p.scope_type == req.scope_type
                && p.scope_id == req.scope_id
                && p.kind == req.kind
        }
        (Response::Preference(p), UpdatePreference(req)) => {
            p.valid()
                && p.preference_id == req.preference_id
                && req.version.checked_add(1) == Some(p.version)
        }
        (Response::PreferenceRef(r), ForgetPreference(req)) => {
            key(&r.preference_id)
                && r.preference_id == req.preference_id
                && r.version == req.version
        }
        (Response::PreferencePage(page), ListPreferences(q)) => {
            page.preferences.len() <= 16
                && page.preferences.iter().all(Preference::valid)
                && page
                    .next_after
                    .is_none_or(|n| n > q.after && !page.preferences.is_empty())
        }
        (Response::MemorySettings(s), SetMemoryEnabled(req)) => s.enabled == req.enabled,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::Worker;
    use std::{
        fs,
        path::Path,
        time::{SystemTime, UNIX_EPOCH},
    };

    #[tokio::test]
    async fn packaged_preferences_roundtrip_and_restart() {
        let dir = std::env::temp_dir().join(format!(
            "alder-pref-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let exe = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(concat!("alder-sidecar-", env!("ALDER_TARGET")));

        let mut worker = Worker::start(&exe, Some(&dir)).unwrap();
        let folder = dir.join("studio");
        fs::create_dir_all(&folder).unwrap();
        let pick = super::super::filing::HostSelection {
            path: folder.to_string_lossy().into_owned(),
        };
        let Response::FolderPreview(preview) = worker
            .request(CommandKind::InspectWorkspace(&pick))
            .await
            .unwrap()
        else {
            panic!()
        };
        let id = serde_json::to_value(preview).unwrap()["workspace_id"]
            .as_str()
            .unwrap()
            .to_owned();
        let save = serde_json::from_value(serde_json::json!({
            "workspace_id": id, "editing": false, "profile": {"template":"creator", "name":"Studio Lab"}
        })).unwrap();
        worker
            .request(CommandKind::SaveWorkspace(&save))
            .await
            .unwrap();
        let create = PreferenceCreate {
            station_id: None,
            scope_type: ScopeType::Workspace,
            scope_id: id,
            scope_label: "Studio Lab".into(),
            kind: PreferenceKind::ResearchDefault,
            source_run_id: None,
            filing: None,
            research: Some(ResearchRule {
                goal: Goal::Peers,
                exclude_outlier: true,
                default_view: "data".into(),
                note: Some("Compare 7-day likes".into()),
            }),
        };
        let Response::Preference(saved) = worker
            .request(CommandKind::SavePreference(&create))
            .await
            .unwrap()
        else {
            panic!("Expected saved preference");
        };
        assert_eq!(saved.version, 1);
        assert_eq!(saved.status, PreferenceStatus::Active);

        let update = PreferenceUpdate {
            preference_id: saved.preference_id.clone(),
            version: 1,
            status: Some(PreferenceStatus::Paused),
            filing: None,
            research: Some(ResearchRule {
                goal: Goal::Peers,
                exclude_outlier: false,
                default_view: "report".into(),
                note: Some("Updated note".into()),
            }),
        };
        let Response::Preference(updated) = worker
            .request(CommandKind::UpdatePreference(&update))
            .await
            .unwrap()
        else {
            panic!("Expected updated preference");
        };
        assert_eq!(updated.version, 2);
        assert_eq!(updated.status, PreferenceStatus::Paused);
        assert!(matches!(
            worker.request(CommandKind::UpdatePreference(&update)).await,
            Err("plan_conflict")
        ));
        worker.close().await;

        // Restart the sidecar process and verify durability, toggle, and forget.
        let mut worker = Worker::start(&exe, Some(&dir)).unwrap();
        let query = PreferenceQuery {
            after: 0,
            scope_type: None,
            scope_id: None,
        };
        let Response::PreferencePage(page) = worker
            .request(CommandKind::ListPreferences(&query))
            .await
            .unwrap()
        else {
            panic!("Expected preference page");
        };
        assert!(page.enabled);
        assert_eq!(page.preferences.len(), 1);
        assert_eq!(page.preferences[0].preference_id, saved.preference_id);
        assert_eq!(page.preferences[0].version, 2);

        let toggle = MemorySettings { enabled: false };
        let Response::MemorySettings(settings) = worker
            .request(CommandKind::SetMemoryEnabled(&toggle))
            .await
            .unwrap()
        else {
            panic!("Expected memory settings");
        };
        assert!(!settings.enabled);

        let forget = PreferenceRef {
            preference_id: saved.preference_id.clone(),
            version: 2,
        };
        let Response::PreferenceRef(removed) = worker
            .request(CommandKind::ForgetPreference(&forget))
            .await
            .unwrap()
        else {
            panic!("Expected preference ref");
        };
        assert_eq!(removed.preference_id, saved.preference_id);

        let Response::PreferencePage(empty) = worker
            .request(CommandKind::ListPreferences(&query))
            .await
            .unwrap()
        else {
            panic!("Expected empty preference page");
        };
        assert!(!empty.enabled);
        assert!(empty.preferences.is_empty());
        worker.close().await;
        fs::remove_dir_all(dir).unwrap();
    }
}
