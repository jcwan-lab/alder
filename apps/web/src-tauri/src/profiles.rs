//! Only explicit credential actions access Keychain. Browsing settings reads SQLite.
use crate::sidecar::{ChatModelConfig, Connected, Sidecar};
use crate::sidecar::{CommandKind, Response};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex;

const STORAGE_ERROR: &str = "credential_unavailable";
const INVALID: &str = "invalid_request";

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Default)]
pub enum Provider {
    Ollama,
    Gemini,
    OpenAI,
    DeepSeek,
    Claude,
    #[default]
    #[serde(rename = "OpenAI compatible")]
    Compatible,
    #[serde(rename = "vLLM")]
    Vllm,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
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
    cloud_consent: bool,
    #[serde(default)]
    remember: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    destination: Destination,
    api_key: Option<String>,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
pub struct ProfileView {
    #[serde(flatten)]
    destination: Destination,
    has_key: bool,
    #[serde(default)]
    scoped: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    effort: Option<String>,
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct ProfileState {
    profile: Option<ProfileView>,
    #[serde(default)]
    others: Vec<ProfileView>,
}

impl ProfileState {
    fn entries(&self) -> impl Iterator<Item = &ProfileView> {
        self.profile.iter().chain(self.others.iter())
    }

    fn find(&self, provider: Provider) -> Option<ProfileView> {
        self.entries()
            .find(|item| item.destination.provider == provider)
            .cloned()
    }

    fn update(&self, provider: Provider, replacement: Option<ProfileView>) -> Self {
        let mut remaining = replacement.into_iter().chain(
            self.entries()
                .filter(|p| p.destination.provider != provider)
                .cloned(),
        );
        Self {
            profile: remaining.next(),
            others: remaining.collect(),
        }
    }
}

// Single-profile installations retain their original Keychain item until removed.
// Newly registered providers have independent items under the same app identifier.
fn service_name(service: &str, profile: &ProfileView) -> Result<String, &'static str> {
    if !profile.scoped {
        return Ok(service.to_owned());
    }
    let provider = serde_json::to_value(profile.destination.provider).map_err(|_| INVALID)?;
    Ok(format!("{}.{}", service, provider.as_str().ok_or(INVALID)?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EffortUpdate {
    destination: Destination,
    effort: Option<String>,
}

// A changed database must never redirect an existing key. Only the public
// destination is hashed. No key or key-derived value is sent to storage.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Credential {
    binding: [u8; 32],
    api_key: String,
}

fn binding(destination: &Destination) -> Result<[u8; 32], &'static str> {
    let data = serde_json::to_vec(destination).map_err(|_| INVALID)?;
    Ok(Sha256::digest(data).into())
}

fn valid_key(key: &str) -> bool {
    (1..=2048).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_graphic())
}

impl Credential {
    fn bind(self, destination: Destination) -> Result<Record, &'static str> {
        if self.binding != binding(&destination)? || !valid_key(&self.api_key) {
            return Err("profile_changed");
        }
        Ok(Record {
            destination,
            api_key: Some(self.api_key),
        })
    }
}

impl Record {
    fn view(&self) -> ProfileView {
        ProfileView {
            destination: self.destination.clone(),
            effort: None,
            has_key: self.api_key.is_some(),
            scoped: true,
        }
    }
}

impl Provider {
    fn cloud_endpoint(self) -> Option<&'static str> {
        match self {
            Self::Gemini => Some("https://generativelanguage.googleapis.com/v1beta/openai"),
            Self::OpenAI => Some("https://api.openai.com/v1"),
            Self::DeepSeek => Some("https://api.deepseek.com"),
            Self::Claude => Some("https://api.anthropic.com/v1"),
            Self::Ollama | Self::Compatible | Self::Vllm => None,
        }
    }
}

impl ConnectRequest {
    fn validate(&self) -> Result<(), &'static str> {
        if self.use_saved && (self.api_key.is_some() || self.remember) {
            return Err(INVALID);
        }
        let cloud = self.provider.cloud_endpoint();
        if cloud.is_some() != self.cloud_consent
            || cloud.is_some_and(|endpoint| {
                self.endpoint != endpoint || (!self.use_saved && self.api_key.is_none())
            })
        {
            return Err(INVALID);
        }
        Ok(())
    }

    fn resolve(self, saved: Option<Record>) -> Result<Record, &'static str> {
        self.validate()?;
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
            if !valid_key(key) {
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

    async fn credential(&self, profile: ProfileView) -> Result<Record, &'static str> {
        self.access(move |service| {
            let bytes = vault::read(&service_name(service, &profile)?)?.ok_or("profile_changed")?;
            let key: Credential = serde_json::from_slice(&bytes).map_err(|_| STORAGE_ERROR)?;
            key.bind(profile.destination)
        })
        .await
    }

    async fn replace(
        &self,
        state: &Sidecar,
        profiles: ProfileState,
        provider: Provider,
        record: Option<Record>,
        migrating: bool,
    ) -> Result<(), &'static str> {
        let before = profiles.find(provider);
        let mut next = record.as_ref().map(Record::view);
        if let Some(view) = &mut next {
            view.scoped = !migrating && before.as_ref().is_none_or(|p| p.scoped);
        }
        let slot = service_name(
            &self.service,
            next.as_ref().or(before.as_ref()).ok_or(INVALID)?,
        )?;
        let credential = match record {
            Some(Record {
                destination,
                api_key: Some(api_key),
            }) => {
                if !valid_key(&api_key) {
                    return Err(INVALID);
                }
                Some(Credential {
                    binding: binding(&destination)?,
                    api_key,
                })
            }
            _ => None,
        };
        // Validate and persist public fields first. Revert them on a denied prompt.
        write_profiles(state, &profiles.update(provider, next)).await?;
        let result = if let Some(key) = credential {
            self.access(move |_| {
                let bytes = serde_json::to_vec(&key).map_err(|_| STORAGE_ERROR)?;
                vault::save(&slot, &bytes)
            })
            .await
        } else if migrating || before.as_ref().is_some_and(|p| p.has_key) {
            self.access(move |_| vault::delete(&slot)).await
        } else {
            Ok(())
        };
        if let Err(error) = result {
            write_profiles(state, &profiles).await?;
            return Err(error);
        }
        Ok(())
    }
}

async fn read_profiles(state: &Sidecar) -> Result<ProfileState, &'static str> {
    match state.request(CommandKind::ReadProfile).await? {
        Response::Profile(p) => Ok(p),
        _ => Err(INVALID),
    }
}
async fn write_profiles(state: &Sidecar, payload: &ProfileState) -> Result<(), &'static str> {
    match state.request(CommandKind::WriteProfile(payload)).await? {
        Response::Profile(_) => Ok(()),
        _ => Err(INVALID),
    }
}

#[tauri::command]
pub async fn get_model_profile(
    state: tauri::State<'_, Sidecar>,
    store: tauri::State<'_, ProfileStore>,
) -> Result<Option<ProfileView>, &'static str> {
    let _guard = store.gate.lock().await;
    Ok(read_profiles(&state).await?.profile)
}

#[tauri::command]
pub async fn list_model_profiles(
    state: tauri::State<'_, Sidecar>,
    store: tauri::State<'_, ProfileStore>,
) -> Result<Vec<ProfileView>, &'static str> {
    let _guard = store.gate.lock().await;
    let profiles = read_profiles(&state).await?;
    Ok(profiles.entries().cloned().collect())
}

#[tauri::command]
pub async fn import_model_profile(
    state: tauri::State<'_, Sidecar>,
    store: tauri::State<'_, ProfileStore>,
) -> Result<Option<ProfileView>, &'static str> {
    let _guard = store.gate.lock().await;
    let profiles = read_profiles(&state).await?;
    if let Some(existing) = profiles.profile {
        return Ok(Some(existing));
    }
    let legacy: Option<Record> = store
        .access(|service| {
            vault::read(service)?
                .map(|data| serde_json::from_slice(&data).map_err(|_| STORAGE_ERROR))
                .transpose()
        })
        .await?;
    let Some(record) = legacy else {
        return Ok(None);
    };
    let public = record.view();
    store
        .replace(
            &state,
            profiles,
            record.destination.provider,
            Some(record),
            true,
        )
        .await?;
    Ok(Some(public))
}

#[tauri::command]
pub async fn set_model_effort(
    state: tauri::State<'_, Sidecar>,
    store: tauri::State<'_, ProfileStore>,
    payload: EffortUpdate,
) -> Result<(), &'static str> {
    let _guard = store.gate.lock().await;
    let profiles = read_profiles(&state).await?;
    let mut public = profiles
        .find(payload.destination.provider)
        .filter(|p| p.destination == payload.destination)
        .ok_or("profile_changed")?;
    public.effort = payload.effort;
    write_profiles(
        &state,
        &profiles.update(payload.destination.provider, Some(public)),
    )
    .await
}

#[tauri::command]
pub async fn forget_model_profile(
    provider: Provider,
    state: tauri::State<'_, Sidecar>,
    store: tauri::State<'_, ProfileStore>,
) -> Result<(), &'static str> {
    let _guard = store.gate.lock().await;
    let profiles = read_profiles(&state).await?;
    if profiles.find(provider).is_none() {
        return Err("profile_changed");
    }
    store.replace(&state, profiles, provider, None, false).await
}

// Reopen only the exact saved profile. The sidecar checks the saved background
// selection before creating a client. Catalog discovery replaces the paid test.
#[tauri::command]
pub async fn restore_connection(
    state: tauri::State<'_, Sidecar>,
    store: tauri::State<'_, ProfileStore>,
    payload: ConnectRequest,
) -> Result<Connected, &'static str> {
    use crate::sidecar::{CommandKind, Response};
    let _guard = store.gate.lock().await;
    payload.validate()?;
    if !payload.use_saved {
        return Err(INVALID);
    }
    let public = read_profiles(&state)
        .await?
        .find(payload.provider)
        .filter(|p| {
            p.destination.model == payload.model && p.destination.endpoint == payload.endpoint
        })
        .ok_or("profile_changed")?;
    let api_key = if public.has_key {
        store.credential(public).await?.api_key
    } else if payload.provider.cloud_endpoint().is_some() {
        return Err("profile_changed");
    } else {
        None
    };
    let config = ChatModelConfig {
        provider: Some(payload.provider),
        model: payload.model,
        endpoint: payload.endpoint,
        api_key,
    };
    match state
        .request(CommandKind::RestoreConnection(&config))
        .await?
    {
        Response::Connected(result) => Ok(result),
        _ => Err(INVALID),
    }
}

#[tauri::command]
pub async fn test_connection(
    state: tauri::State<'_, Sidecar>,
    store: tauri::State<'_, ProfileStore>,
    payload: ConnectRequest,
) -> Result<Connected, &'static str> {
    let _guard = store.gate.lock().await;
    payload.validate()?;
    let saved = if payload.use_saved {
        let public = read_profiles(&state)
            .await?
            .find(payload.provider)
            .filter(|p| {
                p.has_key
                    && p.destination.provider == payload.provider
                    && p.destination.model == payload.model
                    && p.destination.endpoint == payload.endpoint
            })
            .ok_or("profile_changed")?;
        Some(store.credential(public).await?)
    } else {
        None
    };
    let persist = payload.remember && !payload.use_saved;
    let record = payload.resolve(saved)?;
    let before = if persist {
        Some(read_profiles(&state).await?)
    } else {
        None
    };
    // Only a consented connection can carry a cloud provider to the sidecar.
    let connection = state
        .connect(&ChatModelConfig {
            provider: Some(record.destination.provider),
            endpoint: record.destination.endpoint.clone(),
            model: record.destination.model.clone(),
            api_key: record.api_key.clone(),
        })
        .await?;
    if let Some(before) = before {
        if let Err(error) = store
            .replace(
                &state,
                before,
                record.destination.provider,
                Some(record),
                false,
            )
            .await
        {
            let _ = state
                .disconnect_provider(&crate::sidecar::CatalogQuery {
                    renew: None,
                    session: connection.session.clone(),
                })
                .await;
            return Err(error);
        }
    }
    Ok(connection)
}

#[cfg(test)]
mod tests;
