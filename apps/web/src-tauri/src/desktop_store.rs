//! UI records only. The WebView cannot supply a filename, an authorization or a task.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::PathBuf;

const LIMIT: u64 = 64 * 1024 * 1024;
const INVALID: &str = "desktop_invalid";
const IO: &str = "desktop_unavailable";
pub struct Store(pub PathBuf);

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Record {
    version: u32,
    revision: u64,
    data: Data,
}
#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Data {
    stations: Vec<Value>,
    projects: Vec<Value>,
    chats: Vec<Value>,
    reports: Vec<Value>,
    drafts: Vec<(String, String)>,
    choices: Vec<Value>,
    route: String,
    save: bool,
}
fn allowed(value: &Value) -> bool {
    match value {
        Value::Object(map) => map.iter().all(|(k, v)| {
            !matches!(
                k.as_str(),
                "api_key"
                    | "session"
                    | "cloud_consent"
                    | "confirmed_model"
                    | "authorization"
                    | "password"
                    | "access_token"
                    | "credential"
                    | "backend"
                    | "folder"
                    | "revision"
                    | "runtime"
                    | "__proto__"
            ) && allowed(v)
        }),
        Value::Array(items) => items.iter().all(allowed),
        _ => true,
    }
}
impl Record {
    fn validate(&self) -> Result<(), &'static str> {
        let d = &self.data;
        if self.version != 1
            || self.revision >= (1u64 << 53)
            || d.route.len() > 256
            || !d
                .stations
                .iter()
                .chain(&d.projects)
                .chain(&d.chats)
                .chain(&d.reports)
                .chain(&d.choices)
                .all(|v| v.is_object() && allowed(v))
        {
            return Err(INVALID);
        }
        Ok(())
    }
}
impl Store {
    pub(crate) fn has_project_chat(&self, project: &str, id: &str) -> bool {
        self.read().ok().flatten().is_some_and(|r| {
            r.data.save
                && r.data
                    .chats
                    .iter()
                    .any(|c| c["id"] == id && c["projectId"] == project)
        })
    }

    fn read(&self) -> Result<Option<Record>, &'static str> {
        let path = self.0.join("desktop.json");
        if self.0.is_symlink() || path.is_symlink() {
            return Err(IO);
        }
        let file = match File::open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(IO),
        };
        let meta = file.metadata().map_err(|_| IO)?;
        if !meta.is_file() || meta.len() > LIMIT {
            return Err(INVALID);
        }
        let mut bytes = Vec::new();
        file.take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| IO)?;
        let record: Record = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
        record.validate()?;
        Ok(Some(record))
    }

    fn save(&self, mut record: Record) -> Result<u64, &'static str> {
        record.validate()?;
        if self.0.is_symlink() {
            return Err(IO);
        }
        let mut dir = fs::DirBuilder::new();
        #[cfg(unix)]
        dir.mode(0o700);
        dir.recursive(true).create(&self.0).map_err(|_| IO)?;
        let lock_path = self.0.join("desktop.lock");
        if lock_path.is_symlink() {
            return Err(IO);
        }
        let lock = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(lock_path)
            .map_err(|_| IO)?;
        lock.try_lock().map_err(|_| "desktop_conflict")?;
        let revision = self.read()?.map_or(0, |r| r.revision);
        if record.revision != revision {
            return Err("desktop_conflict");
        }
        record.revision += 1;
        record.validate()?;
        let bytes = serde_json::to_vec(&record).map_err(|_| INVALID)?;
        if bytes.len() as u64 > LIMIT {
            return Err("desktop_full");
        }
        let tmp = self.0.join("desktop.json.tmp");
        if tmp.try_exists().map_err(|_| IO)? {
            fs::remove_file(&tmp).map_err(|_| IO)?
        }
        let mut options = OpenOptions::new();
        #[cfg(unix)]
        options.mode(0o600);
        let mut file = options
            .create_new(true)
            .write(true)
            .open(&tmp)
            .map_err(|_| IO)?;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| IO)?;
        drop(file);
        fs::rename(&tmp, self.0.join("desktop.json")).map_err(|_| IO)?;
        #[cfg(unix)]
        File::open(&self.0)
            .and_then(|f| f.sync_all())
            .map_err(|_| IO)?;
        Ok(record.revision)
    }
}
#[tauri::command]
pub async fn load_desktop(state: tauri::State<'_, Store>) -> Result<Option<Record>, &'static str> {
    state.read()
}
#[tauri::command]
pub async fn save_desktop(
    state: tauri::State<'_, Store>,
    payload: Record,
) -> Result<u64, &'static str> {
    state.save(payload)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn example(revision: u64) -> Record {
        Record {
            version: 1,
            revision,
            data: Data {
                save: true,
                drafts: vec![("draft:".into(), "中文".into())],
                ..Default::default()
            },
        }
    }
    #[test]
    fn work_context_needs_a_saved_chat_in_the_same_project() {
        let dir = std::env::temp_dir().join(format!(
            "alder-chat-scope-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = Store(dir.clone());
        let mut data = example(0);
        data.data
            .chats
            .push(serde_json::json!({"id":"other","projectId":"red"}));
        let linked = serde_json::json!({
            "id": "discussion", "projectId": "red", "turns": [],
            "title": ["Review", "评审"], "renamed": true,
            "workflow": {"item": "a".repeat(32), "run": "b".repeat(32), "number": 1}
        });
        data.data.chats.push(linked.clone());
        assert_eq!(store.save(data), Ok(1));
        assert!(store.has_project_chat("red", "discussion"));
        assert!(!store.has_project_chat("blue", "discussion"));
        let mut loaded = store.read().unwrap().unwrap();
        assert_eq!(loaded.data.chats[1], linked);
        loaded.data.chats[1]["workflow"]["revision"] = serde_json::json!(1);
        assert_eq!(store.save(loaded), Err(INVALID));
        assert!(store.has_project_chat("red", "other"));
        assert!(!store.has_project_chat("blue", "other"));
        assert!(!store.has_project_chat("red", "missing"));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn restart_conflicts_and_bad_files() {
        let dir = std::env::temp_dir().join(format!(
            "alder-store-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = Store(dir.clone());
        assert!(store.read().unwrap().is_none());
        assert_eq!(store.save(example(0)), Ok(1));
        let next = Store(dir.clone());
        assert_eq!(next.read().unwrap().unwrap().data.drafts[0].1, "中文");
        assert_eq!(next.save(example(0)), Err("desktop_conflict"));
        assert_eq!(next.save(example(1)), Ok(2));
        let mut bad = example(2);
        bad.data
            .chats
            .push(serde_json::json!({"nested":{"api_key":"invalid"}}));
        assert_eq!(store.save(bad), Err(INVALID));
        let path = dir.join("desktop.json");
        let mut future = example(2);
        future.version = 2;
        for data in [serde_json::to_vec(&future).unwrap(), b"{".to_vec()] {
            fs::write(&path, &data).unwrap();
            assert_eq!(store.save(example(2)), Err(INVALID));
            assert_eq!(fs::read(&path).unwrap(), data);
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
