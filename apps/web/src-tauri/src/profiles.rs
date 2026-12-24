//! One versioned Keychain item per app. Store the destination with its credential.
use crate::sidecar::{Connected, LocalModel, Sidecar};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

const STORAGE_ERROR: &str = "credential_unavailable";
const INVALID: &str = "invalid_request";

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Default)]
pub enum Provider {
    Ollama,
    #[default]
    #[serde(rename = "OpenAI compatible")]
    Compatible,
    #[serde(rename = "vLLM")]
    Vllm,
}

#[derive(Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Destination {
    #[serde(default)]
    provider: Provider,
    endpoint: String,
    model: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConnectRequest {
    #[serde(default)]
    provider: Provider,
    endpoint: String,
    model: String,
    api_key: Option<String>,
    #[serde(default)]
    use_saved: bool,
    #[serde(default)]
    remember: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    destination: Destination,
    api_key: Option<String>,
}

#[derive(Serialize)]
pub struct ProfileView {
    #[serde(flatten)]
    destination: Destination,
    has_key: bool,
}

impl Record {
    fn view(self) -> ProfileView {
        ProfileView {
            destination: self.destination,
            has_key: self.api_key.is_some(),
        }
    }
}

impl ConnectRequest {
    fn resolve(self, saved: Option<Record>) -> Result<Record, &'static str> {
        let destination = Destination {
            provider: self.provider,
            endpoint: self.endpoint,
            model: self.model,
        };
        if self.use_saved {
            if self.api_key.is_some() {
                return Err(INVALID);
            }
            return saved
                .filter(|r| r.destination == destination && r.api_key.is_some())
                .ok_or("profile_changed");
        }
        if let Some(key) = &self.api_key {
            if key.is_empty() || key.len() > 2048 || !key.bytes().all(|b| b.is_ascii_graphic()) {
                return Err(INVALID);
            }
        }
        Ok(Record {
            destination,
            api_key: self.api_key,
        })
    }
}

#[cfg(target_os = "macos")]
mod vault {
    use super::STORAGE_ERROR;
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    const ACCOUNT: &str = "local-model-v1";
    const NOT_FOUND: i32 = -25300; // errSecItemNotFound

    pub fn read(service: &str) -> Result<Option<Vec<u8>>, &'static str> {
        match get_generic_password(service, ACCOUNT) {
            Ok(data) => Ok(Some(data)),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(_) => Err(STORAGE_ERROR),
        }
    }
    pub fn save(service: &str, bytes: &[u8]) -> Result<(), &'static str> {
        set_generic_password(service, ACCOUNT, bytes).map_err(|_| STORAGE_ERROR)
    }
    pub fn delete(service: &str) -> Result<(), &'static str> {
        match delete_generic_password(service, ACCOUNT) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(_) => Err(STORAGE_ERROR),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod vault {
    use super::STORAGE_ERROR;
    pub fn read(_: &str) -> Result<Option<Vec<u8>>, &'static str> {
        Ok(None)
    }
    pub fn save(_: &str, _: &[u8]) -> Result<(), &'static str> {
        Err(STORAGE_ERROR)
    }
    pub fn delete(_: &str) -> Result<(), &'static str> {
        Err(STORAGE_ERROR)
    }
}

pub struct ProfileStore {
    service: String,
    gate: Mutex<()>,
}

impl ProfileStore {
    pub fn new(identifier: &str) -> Self {
        Self {
            service: format!("{identifier}.model"),
            gate: Mutex::new(()),
        }
    }

    async fn access<T: Send + 'static>(
        &self,
        operation: impl FnOnce(&str) -> Result<T, &'static str> + Send + 'static,
    ) -> Result<T, &'static str> {
        let service = self.service.clone();
        tauri::async_runtime::spawn_blocking(move || operation(&service))
            .await
            .map_err(|_| STORAGE_ERROR)?
    }

    async fn read(&self) -> Result<Option<Record>, &'static str> {
        self.access(|service| {
            vault::read(service)?
                .map(|bytes| serde_json::from_slice(&bytes).map_err(|_| STORAGE_ERROR))
                .transpose()
        })
        .await
    }

    async fn save(&self, record: Record) -> Result<(), &'static str> {
        self.access(move |service| {
            let data = serde_json::to_vec(&record).map_err(|_| STORAGE_ERROR)?;
            vault::save(service, &data)
        })
        .await
    }
}

#[tauri::command]
pub async fn get_model_profile(
    store: tauri::State<'_, ProfileStore>,
) -> Result<Option<ProfileView>, &'static str> {
    let _guard = store.gate.lock().await;
    Ok(store.read().await?.map(Record::view))
}

#[tauri::command]
pub async fn forget_model_profile(
    store: tauri::State<'_, ProfileStore>,
) -> Result<(), &'static str> {
    let _guard = store.gate.lock().await;
    store.access(vault::delete).await
}

#[tauri::command]
pub async fn test_connection(
    state: tauri::State<'_, Sidecar>,
    store: tauri::State<'_, ProfileStore>,
    payload: ConnectRequest,
) -> Result<Connected, &'static str> {
    let _guard = store.gate.lock().await;
    let saved = if payload.use_saved {
        store.read().await?
    } else {
        None
    };
    let persist = payload.remember && !payload.use_saved;
    let record = payload.resolve(saved)?;
    // The sidecar validates the loopback destination before making the probe.
    let connection = state
        .connect(&LocalModel {
            endpoint: record.destination.endpoint.clone(),
            model: record.destination.model.clone(),
            api_key: record.api_key.clone(),
        })
        .await?;
    if persist {
        if let Err(error) = store.save(record).await {
            let _ = state.disconnect().await;
            return Err(error);
        }
    }
    Ok(connection)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> ConnectRequest {
        ConnectRequest {
            provider: Provider::Ollama,
            endpoint: "http://localhost:11434".into(),
            model: "fixture".into(),
            api_key: None,
            use_saved: true,
            remember: false,
        }
    }
    fn fixture() -> Record {
        let mut input = request();
        input.use_saved = false;
        input.api_key = Some(format!("synthetic-{}", std::process::id()));
        input.resolve(None).unwrap()
    }

    #[test]
    fn reuse_requires_exact_destination_and_no_replacement_key() {
        assert!(request().resolve(Some(fixture())).is_ok());
        assert!(request().resolve(None).is_err());
        for input in [
            ConnectRequest {
                endpoint: "http://localhost:8000".into(),
                ..request()
            },
            ConnectRequest {
                model: "other".into(),
                ..request()
            },
            ConnectRequest {
                provider: Provider::Vllm,
                ..request()
            },
            ConnectRequest {
                api_key: Some("other".into()),
                ..request()
            },
        ] {
            assert!(input.resolve(Some(fixture())).is_err());
        }
    }

    #[test]
    fn only_public_fields_leave_the_native_host() {
        let view = serde_json::to_value(fixture().view()).unwrap();
        assert_eq!(
            view,
            serde_json::json!({
                "provider": "Ollama", "endpoint": "http://localhost:11434",
                "model": "fixture", "has_key": true
            })
        );
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    #[ignore = "requires an unlocked macOS login keychain"]
    async fn isolated_keychain_roundtrip() {
        let id = format!(
            "com.jcwanlab.alder.test.{}.{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let store = ProfileStore::new(&id);
        assert!(store.read().await.unwrap().is_none());
        store.save(fixture()).await.unwrap();
        let reopened = ProfileStore::new(&id);
        let result = reopened.read().await;
        let mut replacement = fixture();
        replacement.api_key = None;
        let changed = reopened.save(replacement).await;
        let updated = store.read().await;
        store.access(vault::delete).await.unwrap();
        assert!(result.unwrap().unwrap().api_key == fixture().api_key);
        changed.unwrap();
        assert!(!updated.unwrap().unwrap().view().has_key);
        assert!(reopened.read().await.unwrap().is_none());
    }
}
