//! Folder selection is host-only. The web layer gets excerpts and an opaque selection ID.
use super::{tasks::key, CommandKind, Response};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceRef {
    workspace_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceQuery {
    after: u64,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Profile {
    name: String,
    template: String,
    objective: Option<String>,
    background: Option<String>,
    guide: Option<String>,
    stage: Option<String>,
    opener: Option<String>,
    #[serde(default)]
    interests: Vec<u8>,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceSave {
    workspace_id: String,
    profile: Profile,
    editing: bool,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Redaction {
    entity_type: String,
    count: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Source {
    document: String,
    state: String,
    excerpt: String,
    truncated: bool,
    redactions: Vec<Redaction>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FolderPreview {
    workspace_id: String,
    label: String,
    sources: Vec<Source>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspaceRecord {
    workspace_id: String,
    label: String,
    profile: Profile,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WorkspacePage {
    workspaces: Vec<WorkspaceRecord>,
    next_after: Option<u64>,
}

pub(super) fn validate(response: &Response, cmd: CommandKind<'_>) -> bool {
    match (response, cmd) {
        (Response::FolderPreview(p), CommandKind::InspectWorkspace(_)) => {
            key(&p.workspace_id)
                && !p.label.is_empty()
                && p.sources.len() == 3
                && p.sources
                    .iter()
                    .zip(["README.md", "AGENTS.md", "BACKGROUND.md"])
                    .all(|(item, path)| {
                        item.document == path
                            && matches!(item.state.as_str(), "read" | "missing" | "skipped")
                            && item.excerpt.chars().count() <= 400
                            && (item.state == "read" || item.excerpt.is_empty())
                    })
        }
        (Response::WorkspaceRef(r), CommandKind::DiscardWorkspace(q)) => {
            key(&r.workspace_id) && r.workspace_id == q.workspace_id
        }
        (Response::WorkspaceRecord(r), CommandKind::SaveWorkspace(q)) => {
            key(&r.workspace_id)
                && r.workspace_id == q.workspace_id
                && r.profile == q.profile
                && !r.label.is_empty()
        }
        (Response::WorkspacePage(p), CommandKind::ListWorkspaces(q)) => {
            p.workspaces.len() <= 2
                && p.workspaces
                    .iter()
                    .all(|r| key(&r.workspace_id) && !r.label.is_empty())
                && p.next_after
                    .is_none_or(|n| n > q.after && p.workspaces.len() == 2)
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::{filing::HostSelection, Worker};
    use std::{
        fs,
        path::Path,
        time::{SystemTime, UNIX_EPOCH},
    };

    #[tokio::test]
    async fn packaged_folder_registration() {
        let dir = std::env::temp_dir().join(format!(
            "alder-folder-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let folder = dir.join("studio");
        fs::create_dir_all(&folder).unwrap();
        fs::write(folder.join("README.md"), "Synthetic study").unwrap();
        fs::write(folder.join("BACKGROUND.md"), "Student audience").unwrap();
        let exe = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(concat!("alder-sidecar-", env!("ALDER_TARGET")));
        let mut worker = Worker::start(&exe, Some(&dir)).unwrap();
        let pick = HostSelection {
            path: folder.to_string_lossy().into_owned(),
        };
        let Response::FolderPreview(preview) = worker
            .request(CommandKind::InspectWorkspace(&pick))
            .await
            .unwrap()
        else {
            panic!()
        };
        assert_eq!(preview.sources[0].excerpt, "Synthetic study");
        assert_eq!(preview.sources[2].excerpt, "Student audience");
        let change = WorkspaceSave {
            workspace_id: preview.workspace_id,
            editing: false,
            profile: serde_json::from_str(r#"{"name":"Test","template":"academic"}"#).unwrap(),
        };
        worker
            .request(CommandKind::SaveWorkspace(&change))
            .await
            .unwrap();
        let query = WorkspaceQuery { after: 0 };
        let Response::WorkspacePage(page) = worker
            .request(CommandKind::ListWorkspaces(&query))
            .await
            .unwrap()
        else {
            panic!()
        };
        assert_eq!(page.workspaces[0].workspace_id, change.workspace_id);
        assert_eq!(page.workspaces[0].label, "studio");
        worker.close().await;
        assert_eq!(fs::read_dir(folder).unwrap().count(), 2);
        fs::remove_dir_all(dir).unwrap();
    }
}
