//! Resume only a previously started receiver, after checking the exact account and scope.
use super::{now, wire, Error, Personal, Result};
use crate::sidecar::{
    coordinator::Scope as Project,
    feishu::{
        Analysis, GroupTrigger, MessageView, Request as Control, Route, Scope, State, Windows,
    },
    CommandKind, Response, Sidecar,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::Manager;

const MAX: usize = 12;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Saved {
    #[serde(default)]
    drive: bool,
    label: String,
    #[serde(deserialize_with = "saved_route")]
    route: Route,
}

// Legacy selections are accepted only on disk. IPC always requires an explicit array.
fn saved_route<'de, D: serde::Deserializer<'de>>(
    reader: D,
) -> std::result::Result<Route, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged, deny_unknown_fields)]
    enum Stored {
        Current(Route),
        Legacy {
            chat_id: String,
            peer: Option<String>,
            #[serde(deserialize_with = "Option::deserialize")]
            project: Option<String>,
        },
    }
    Ok(match Stored::deserialize(reader)? {
        Stored::Current(route) => route,
        Stored::Legacy {
            chat_id,
            peer,
            project,
        } => Route {
            chat_id,
            peer,
            project_ids: project.into_iter().collect(),
            trigger: GroupTrigger::default(),
            follow_thread: false,
        },
    })
}

#[derive(Serialize)]
struct Item {
    key: Option<String>,
    drive: bool,
    label: String,
    group: bool,
    project_ids: Vec<String>,
    trigger: GroupTrigger,
    follow_thread: bool,
}
impl From<&Saved> for Item {
    fn from(row: &Saved) -> Self {
        Self {
            key: None,
            label: row.label.clone(),
            drive: row.drive,
            group: row.route.peer.is_none(),
            project_ids: row.route.project_ids.clone(),
            trigger: row.route.trigger,
            follow_thread: row.route.follow_thread,
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Query {
    List {},
    Windows {
        version: String,
        windows: Windows,
    },
    Restore {
        projects: Vec<Project>,
        revision: u64,
        model: String,
        endpoint: String,
    },
    Original {
        chat: String,
        event: String,
        created: u64,
    },
    FollowSelf {
        version: String,
    },
    Progress {},
    Messages {},
    Drive {
        version: String,
        index: usize,
        enabled: bool,
    },
    CreateWorkflow {
        version: String,
        index: usize,
        event: String,
        project_id: String,
    },
    Search {
        name: String,
        group: bool,
    },
    Add {
        version: String,
        index: usize,
        project_ids: Vec<String>,
        #[serde(default)]
        trigger: GroupTrigger,
    },
    FollowThread {
        version: String,
        index: usize,
        enabled: bool,
    },
    Trigger {
        version: String,
        index: usize,
        trigger: GroupTrigger,
    },
    Bind {
        version: String,
        index: usize,
        project_ids: Vec<String>,
    },
    Remove {
        version: String,
        index: usize,
    },
    Start {
        version: String,
        projects: Vec<Project>,
        revision: u64,
        model: String,
        endpoint: String,
        me: String,
        timezone: String,
        #[serde(default)]
        include_self: bool,
    },
    Stop {},
}

#[derive(Serialize)]
pub struct Summary {
    windows: Windows,
    #[serde(skip_serializing_if = "Option::is_none")]
    original: Option<Original>,
    version: String,
    groups: bool,
    sources: Vec<Item>,
    self_index: Option<usize>,
    found: Vec<Item>,
    running: bool,
    include_self: bool,
    interrupted: bool,
    accepted: u64,
    gaps: u64,
    checked: Option<u64>,
    analysis: Option<Analysis>,
    #[serde(skip_serializing_if = "Option::is_none")]
    messages: Option<Vec<MessageView>>,
    projects: Vec<String>,
}

#[derive(Default)]
pub(super) struct Monitor {
    owner: String,
    windows: Windows,
    groups: bool,
    saved: Vec<Saved>,
    found: Vec<Saved>,
    connection: Option<String>,
    worker: Option<tauri::async_runtime::JoinHandle<()>>,
    interrupted: bool,
    checked: Option<u64>,
}

fn fingerprint(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn path(dir: &Path, owner: &str) -> PathBuf {
    dir.join(format!("sources-{}.json", fingerprint(owner.as_bytes())))
}

fn windows_path(dir: &Path, owner: &str) -> PathBuf {
    dir.join(format!("windows-{}.json", fingerprint(owner.as_bytes())))
}

fn load_windows(dir: &Path, owner: &str) -> Result<Windows> {
    let file = windows_path(dir, owner);
    if !file.try_exists().map_err(|_| Error::Storage)? {
        return Ok(Windows::default());
    }
    let meta = fs::symlink_metadata(&file).map_err(|_| Error::Storage)?;
    if !meta.is_file() || meta.len() > 1024 {
        return Err(Error::Storage);
    }
    let windows: Windows = serde_json::from_slice(&fs::read(file).map_err(|_| Error::Storage)?)
        .map_err(|_| Error::Storage)?;
    windows.valid().then_some(windows).ok_or(Error::Storage)
}

fn valid_selection(rows: &[Saved]) -> bool {
    !(rows.len() > MAX
        || rows.iter().enumerate().any(|(i, row)| {
            !row.route.valid_projects()
                || row.label.trim().is_empty()
                || !row.route.chat_id.starts_with("oc_")
                || rows[..i]
                    .iter()
                    .any(|r| r.route.chat_id == row.route.chat_id)
        }))
}

fn save(file: &Path, rows: &[Saved]) -> Result<()> {
    if !valid_selection(rows) {
        return Err(Error::Invalid);
    }
    write_atomic(file, &serde_json::to_vec(rows).map_err(|_| Error::Storage)?)
}

pub(super) fn write_atomic(file: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = file.with_extension(format!("{}.{}.tmp", std::process::id(), now()?));
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options.open(&tmp).map_err(|_| Error::Storage)?;
    let result = output
        .write_all(bytes)
        .and_then(|_| output.sync_all())
        .and_then(|_| fs::rename(&tmp, file));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result.map_err(|_| Error::Storage)
}

fn load(file: &Path) -> Result<Vec<Saved>> {
    if !file.try_exists().map_err(|_| Error::Storage)? {
        return Ok(Vec::new());
    }
    if file.is_symlink() || fs::metadata(file).map_err(|_| Error::Storage)?.len() > 65536 {
        return Err(Error::Storage);
    }
    let rows: Vec<Saved> = serde_json::from_slice(&fs::read(file).map_err(|_| Error::Storage)?)
        .map_err(|_| Error::Storage)?;
    if !valid_selection(&rows) {
        return Err(Error::Storage);
    }
    Ok(rows)
}

async fn control(bridge: &Sidecar, q: Control) -> Result<State> {
    match bridge.request(CommandKind::Feishu(&q)).await {
        Ok(Response::Feishu(state)) => Ok(state),
        _ => Err(Error::Model),
    }
}

impl Monitor {
    fn self_index(&self) -> Option<usize> {
        self.saved
            .iter()
            .position(|s| s.route.peer.as_deref() == Some(&self.owner))
    }

    fn active_routes(&self, include_self: bool) -> Vec<Route> {
        self.saved
            .iter()
            .filter(|s| include_self || s.route.peer.as_deref() != Some(&self.owner))
            .map(|s| s.route.clone())
            .collect()
    }

    pub(super) fn reset(&mut self) {
        *self = Self::default();
    }
    fn version(&self) -> Result<String> {
        let bytes = serde_json::to_vec(&(
            &self.owner,
            &self.saved,
            &self.found,
            &self.connection,
            self.windows,
        ))
        .map_err(|_| Error::Format)?;
        Ok(fingerprint(&bytes))
    }
    fn check(&self, version: &str) -> Result<()> {
        if self.connection.is_some() {
            return Err(Error::Busy);
        }
        if self.version()? != version {
            return Err(Error::Expired);
        }
        Ok(())
    }

    pub(super) async fn stop(&mut self, bridge: &Sidecar) -> Result<()> {
        if let Some(worker) = self.worker.take() {
            worker.abort();
        }
        if let Some(connection) = self.connection.clone() {
            if control(
                bridge,
                Control::Disconnect {
                    connection: connection.clone(),
                },
            )
            .await
            .is_err()
                && control(bridge, Control::Read {}).await?.connection == Some(connection)
            {
                return Err(Error::Model);
            }
        }
        self.connection = None;
        self.interrupted = false;
        self.checked = None;
        Ok(())
    }

    async fn view(&mut self, bridge: &Sidecar) -> Result<Summary> {
        let mut result = Summary {
            windows: self.windows,
            original: None,
            version: self.version()?,
            groups: self.groups,
            sources: self
                .saved
                .iter()
                .map(|row| {
                    let mut item = Item::from(row);
                    item.key = Some(chat_key(&self.owner, &row.route.chat_id));
                    item
                })
                .collect(),
            self_index: self.self_index(),
            found: self.found.iter().map(Item::from).collect(),
            running: false,
            include_self: false,
            interrupted: self.interrupted,
            accepted: 0,
            gaps: 0,
            checked: self.checked,
            analysis: None,
            messages: None,
            projects: Vec::new(),
        };
        if self.connection.is_some() {
            let state = control(bridge, Control::Read {}).await?;
            if state.connection == self.connection
                && state.analysis.is_some()
                && self.worker.is_some()
            {
                result.running = true;
                result.include_self = state.scope.as_ref().is_some_and(|s| s.include_self);
                if let Some(scope) = &state.scope {
                    result.projects = scope
                        .projects
                        .iter()
                        .map(|p| p.project_id.clone())
                        .collect();
                }
                result.accepted = state.accepted;
                result.gaps = state.gaps;
                result.analysis = state.analysis;
            } else {
                self.stop(bridge).await?;
                self.interrupted = true;
                result.interrupted = true;
            }
        }
        Ok(result)
    }

    async fn messages(&mut self, bridge: &Sidecar) -> Result<Summary> {
        let mut view = self.view(bridge).await?;
        let (Some(connection), Some(analysis)) = (&self.connection, &view.analysis) else {
            return Ok(view);
        };
        // A single frame is capped at 256 KiB. Fetch at most six full texts at a time.
        let routes = self.active_routes(view.include_self);
        let mut before = 0;
        let mut messages = Vec::new();
        loop {
            let state = control(
                bridge,
                Control::Inbox {
                    connection: connection.clone(),
                    policy: analysis.policy.clone(),
                    before,
                },
            )
            .await?;
            let page = state.messages.ok_or(Error::Expired)?;
            for mut message in page.rows {
                let route = routes.get(message.route).ok_or(Error::Expired)?;
                message.route = self
                    .saved
                    .iter()
                    .position(|row| row.route.chat_id == route.chat_id)
                    .ok_or(Error::Expired)?;
                messages.push(message);
            }
            if messages.len() > 100 {
                return Err(Error::Format);
            }
            let Some(cursor) = page.before else { break };
            before = cursor;
        }
        view.messages = Some(messages);
        Ok(view)
    }

    async fn live(&self, bridge: &Sidecar) -> Result<(String, String)> {
        let connection = self.connection.clone().ok_or(Error::Expired)?;
        let state = control(bridge, Control::Read {}).await?;
        if state.connection.as_ref() != Some(&connection) {
            return Err(Error::Expired);
        }
        Ok((connection, state.analysis.ok_or(Error::Expired)?.policy))
    }

    async fn drive(
        &mut self,
        dir: &Path,
        bridge: &Sidecar,
        version: &str,
        index: usize,
        enabled: bool,
    ) -> Result<()> {
        if self.version()? != version {
            return Err(Error::Expired);
        }
        let mut next = self.saved.clone();
        let row = next.get_mut(index).ok_or(Error::Expired)?;
        if row.drive == enabled {
            return Ok(());
        }
        row.drive = enabled;
        if self.connection.is_some() {
            let (connection, policy) = self.live(bridge).await?;
            control(
                bridge,
                Control::Drive {
                    connection,
                    policy,
                    chat_id: row.route.chat_id.clone(),
                    enabled,
                },
            )
            .await?;
        }
        if let Err(error) = self.commit_selection(dir, next) {
            // Never continue under a different policy than the one visible on disk.
            self.stop(bridge).await?;
            return Err(error);
        }
        Ok(())
    }

    fn update(&mut self, dir: &Path, query: Query) -> Result<()> {
        let mut next = self.saved.clone();
        match query {
            Query::Windows { version, windows } => {
                self.check(&version)?;
                if !windows.valid() {
                    return Err(Error::Invalid);
                }
                write_atomic(
                    &windows_path(dir, &self.owner),
                    &serde_json::to_vec(&windows).map_err(|_| Error::Storage)?,
                )?;
                self.windows = windows;
                return Ok(());
            }
            Query::Add {
                version,
                index,
                project_ids,
                trigger,
            } => {
                self.check(&version)?;
                let mut row = self.found.get(index).ok_or(Error::Expired)?.clone();
                row.route.project_ids = project_ids;
                row.route.trigger = trigger;
                next.push(row);
            }
            Query::FollowThread {
                version,
                index,
                enabled,
            } => {
                self.check(&version)?;
                let route = &mut next.get_mut(index).ok_or(Error::Expired)?.route;
                if route.peer.is_some() {
                    return Err(Error::Invalid);
                }
                route.follow_thread = enabled;
            }
            Query::Trigger {
                version,
                index,
                trigger,
            } => {
                self.check(&version)?;
                let route = &mut next.get_mut(index).ok_or(Error::Expired)?.route;
                if route.peer.is_some() {
                    return Err(Error::Invalid);
                }
                route.trigger = trigger;
            }
            Query::Bind {
                version,
                index,
                project_ids,
            } => {
                self.check(&version)?;
                next.get_mut(index).ok_or(Error::Expired)?.route.project_ids = project_ids;
            }
            Query::Remove { version, index } => {
                self.check(&version)?;
                if index >= next.len() {
                    return Err(Error::Expired);
                }
                next.remove(index);
            }
            _ => return Err(Error::Invalid),
        }
        self.commit_selection(dir, next)
    }

    fn commit_selection(&mut self, dir: &Path, next: Vec<Saved>) -> Result<()> {
        save(&path(dir, &self.owner), &next)?;
        self.saved = next;
        self.found.clear();
        Ok(())
    }
}

impl Personal {
    async fn resolve_self_chat(&self, owner: &str, name: &str) -> Result<String> {
        let body = serde_json::json!({"chatter_ids":[owner]}).to_string();
        let data = self
            .cli
            .run(
                &[
                    "api",
                    "POST",
                    "/open-apis/im/v1/chat_p2p/batch_query",
                    "--as",
                    "user",
                    "--params",
                    r#"{"chatter_id_type":"open_id"}"#,
                    "--data",
                    &body,
                    "--format",
                    "json",
                ],
                Error::SelfChat,
            )
            .await;
        if let Ok(bytes) = data {
            match wire::self_chat(&bytes, owner) {
                Ok(chat_id) => return Ok(chat_id),
                Err(Error::SelfChat) => (),
                Err(_) => return Err(Error::SelfChat),
            }
        }
        // Some accounts expose a previously opened personal chat only in contact search.
        if name.trim().is_empty() || name.chars().any(char::is_control) || name == owner {
            return Err(Error::SelfChat);
        }
        let data = self
            .contact_results(&format!("--query={name}"))
            .await
            .map_err(|_| Error::SelfChat)?;
        wire::self_contact(&data, owner).map_err(|_| Error::SelfChat)
    }

    async fn contact_results(&self, query: &str) -> Result<Vec<u8>> {
        self.cli
            .run(
                &[
                    "contact",
                    "+search-user",
                    "--as",
                    "user",
                    "--has-chatted",
                    "--exclude-external-users",
                    "--page-size",
                    "10",
                    "--format",
                    "json",
                    query,
                ],
                Error::Search,
            )
            .await
    }

    async fn find(&self, name: &str, group: bool, me: &str) -> Result<Vec<Saved>> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 50 || name.chars().any(char::is_control) {
            return Err(Error::Invalid);
        }
        let query = format!("--query={name}");
        let hits = if group {
            let data = self
                .cli
                .run(
                    &[
                        "im",
                        "+chat-search",
                        "--as",
                        "user",
                        "--search-types",
                        "private,public_joined",
                        "--chat-modes",
                        "group",
                        "--disable-search-by-user",
                        "--page-size",
                        "10",
                        "--format",
                        "json",
                        &query,
                    ],
                    Error::Search,
                )
                .await?;
            wire::groups(&data)?
                .into_iter()
                .map(|(label, chat_id)| Saved {
                    drive: false,
                    label,
                    route: Route {
                        chat_id,
                        peer: None,
                        project_ids: vec![],
                        trigger: GroupTrigger::default(),
                        follow_thread: false,
                    },
                })
                .collect()
        } else {
            let data = self.contact_results(&query).await?;
            wire::contacts(&data, me)?
                .into_iter()
                .map(|c| Saved {
                    drive: false,
                    label: if c.department.is_empty() {
                        c.localized_name
                    } else {
                        format!("{} · {}", c.localized_name, c.department)
                    },
                    route: Route {
                        chat_id: c.p2p_chat_id,
                        peer: Some(c.open_id),
                        project_ids: vec![],
                        trigger: GroupTrigger::default(),
                        follow_thread: false,
                    },
                })
                .collect()
        };
        Ok(hits)
    }
}

#[tauri::command]
pub async fn personal_sources(
    app: tauri::AppHandle,
    state: tauri::State<'_, Personal>,
    bridge: tauri::State<'_, Sidecar>,
    payload: Query,
) -> Result<Summary> {
    let mut monitor = state.monitor.lock().await;
    if matches!(payload, Query::Stop {}) {
        forget_resume(&state.cli.home)?;
        monitor.stop(&bridge).await?;
        return monitor.view(&bridge).await;
    }
    if matches!(payload, Query::Progress {}) {
        return monitor.view(&bridge).await;
    }
    if matches!(payload, Query::Messages {}) && monitor.connection.is_some() {
        return monitor.messages(&bridge).await;
    }
    let resume = if let Query::Restore { revision, .. } = &payload {
        if monitor.connection.is_some() {
            return monitor.view(&bridge).await;
        }
        match Resume::load(&state.cli.home)? {
            Some(saved) if saved.revision == *revision => Some(saved),
            _ => return monitor.view(&bridge).await,
        }
    } else {
        None
    };
    let user = state
        .user()
        .await?
        .filter(|u| u.permitted())
        .ok_or(Error::Login)?;
    if monitor.owner != user.open_id {
        monitor.stop(&bridge).await?;
        monitor.reset();
        monitor.saved = load(&path(&state.cli.home, &user.open_id))?;
        monitor.windows = load_windows(&state.cli.home, &user.open_id)?;
        monitor.owner = user.open_id.clone();
    }
    monitor.groups = user.groups();
    let payload = match payload {
        Query::Original {
            chat,
            event,
            created,
        } => {
            let mut view = monitor.view(&bridge).await?;
            let row = monitor
                .saved
                .iter()
                .find(|s| chat_key(&user.open_id, &s.route.chat_id) == chat)
                .ok_or(Error::Expired)?;
            if !view.running || (!monitor.groups && row.route.peer.is_none()) {
                return Err(Error::Permission);
            }
            view.original = Some(
                original(
                    &state,
                    &user.open_id,
                    &row.route,
                    view.include_self,
                    &event,
                    created,
                )
                .await?,
            );
            return Ok(view);
        }
        Query::Restore {
            projects,
            revision,
            model,
            endpoint,
        } => {
            let saved = resume.as_ref().ok_or(Error::Expired)?;
            Query::Start {
                version: monitor.version()?,
                projects,
                revision,
                model,
                endpoint,
                me: saved.me.clone(),
                timezone: saved.timezone.clone(),
                include_self: saved.include_self,
            }
        }
        other => other,
    };
    match payload {
        Query::List {} => monitor.found.clear(),
        Query::Messages {} => return monitor.messages(&bridge).await,
        Query::Drive {
            version,
            index,
            enabled,
        } => {
            monitor
                .drive(&state.cli.home, &bridge, &version, index, enabled)
                .await?;
        }
        Query::CreateWorkflow {
            version,
            index,
            event,
            project_id,
        } => {
            if monitor.version()? != version {
                return Err(Error::Expired);
            }
            let chat_id = monitor
                .saved
                .get(index)
                .ok_or(Error::Expired)?
                .route
                .chat_id
                .clone();
            let (connection, policy) = monitor.live(&bridge).await?;
            control(
                &bridge,
                Control::CreateWorkflow {
                    connection,
                    policy,
                    chat_id,
                    event,
                    project_id,
                },
            )
            .await?;
        }
        Query::FollowSelf { version } => {
            monitor.check(&version)?;
            if monitor.self_index().is_some() || monitor.saved.len() >= MAX {
                return Err(Error::Invalid);
            }
            let chat_id = state
                .resolve_self_chat(&user.open_id, &user.user_name)
                .await?;
            let mut next = monitor.saved.clone();
            next.push(Saved {
                drive: false,
                label: if user.user_name.trim().is_empty() || user.user_name == user.open_id {
                    "Feishu".into()
                } else {
                    user.user_name
                },
                route: Route {
                    chat_id,
                    peer: Some(user.open_id),
                    project_ids: Vec::new(),
                    trigger: GroupTrigger::default(),
                    follow_thread: false,
                },
            });
            monitor.commit_selection(&state.cli.home, next)?;
        }
        Query::Search { name, group } => {
            if monitor.connection.is_some() {
                return Err(Error::Busy);
            }
            if group && !monitor.groups {
                return Err(Error::Permission);
            }
            let found = state.find(&name, group, &user.open_id).await?;
            monitor.found = found
                .into_iter()
                .filter(|row| {
                    !monitor
                        .saved
                        .iter()
                        .any(|s| s.route.chat_id == row.route.chat_id)
                })
                .collect();
        }
        Query::Start {
            version,
            projects,
            revision,
            model,
            endpoint,
            me,
            timezone,
            include_self,
        } => {
            monitor.check(&version)?;
            let routes = monitor.active_routes(include_self);
            if routes.is_empty()
                || projects.is_empty()
                || projects.len() > MAX
                || routes.iter().any(|route| {
                    route
                        .project_ids
                        .iter()
                        .any(|id| !projects.iter().any(|p| &p.project_id == id))
                })
                || me.trim().is_empty()
            {
                return Err(Error::Invalid);
            }
            if !monitor.groups && monitor.saved.iter().any(|r| r.route.peer.is_none()) {
                return Err(Error::Permission);
            }
            let scope = Scope {
                owner: user.open_id,
                windows: monitor.windows,
                include_self,
                routes,
                projects,
            };
            let checkpoint = Resume::prepare(resume, &scope, revision, &me, &timezone, now()?)?;
            let since = checkpoint
                .checked
                .saturating_sub(2000)
                .max(checkpoint.started);
            let connection = control(
                &bridge,
                Control::Follow {
                    since: Some(since),
                    scope: scope.clone(),
                },
            )
            .await?
            .connection
            .ok_or(Error::Model)?;
            monitor.connection = Some(connection.clone());
            let aliases = vec![None; scope.projects.len()];
            let request = Control::Analyze {
                connection: connection.clone(),
                scope: scope.clone(),
                revision,
                model,
                endpoint,
                me,
                timezone,
                aliases,
                driven: monitor
                    .saved
                    .iter()
                    .filter(|s| {
                        s.drive && (include_self || s.route.peer.as_deref() != Some(&monitor.owner))
                    })
                    .map(|s| s.route.chat_id.clone())
                    .collect(),
            };
            if let Err(e) = control(&bridge, request).await {
                monitor.stop(&bridge).await?;
                return Err(e);
            }
            monitor.found.clear();
            monitor.interrupted = false;
            if let Err(error) = checkpoint.save(&state.cli.home) {
                monitor.stop(&bridge).await?;
                return Err(error);
            }
            monitor.checked = Some(checkpoint.checked);
            monitor.worker = Some(tauri::async_runtime::spawn(poll(
                app, connection, scope, checkpoint,
            )));
        }
        edit => monitor.update(&state.cli.home, edit)?,
    }
    monitor.view(&bridge).await
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Resume {
    binding: String,
    revision: u64,
    started: u64,
    checked: u64,
    me: String,
    timezone: String,
    include_self: bool,
}

fn resume_path(dir: &Path) -> PathBuf {
    dir.join("receiver.json")
}

pub(super) fn forget_resume(dir: &Path) -> Result<()> {
    match fs::remove_file(resume_path(dir)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(Error::Storage),
    }
}

impl Resume {
    fn prepare(
        saved: Option<Self>,
        scope: &Scope,
        revision: u64,
        me: &str,
        timezone: &str,
        now: u64,
    ) -> Result<Self> {
        let binding = fingerprint(&serde_json::to_vec(scope).map_err(|_| Error::Format)?);
        if let Some(previous) = saved {
            if previous.revision != revision
                || previous.binding != binding
                || previous.started == 0
                || previous.started > previous.checked
                || previous.checked > now
            {
                return Err(Error::Expired);
            }
            return Ok(previous);
        }
        Ok(Self {
            binding,
            revision,
            started: now,
            checked: now,
            me: me.into(),
            timezone: timezone.into(),
            include_self: scope.include_self,
        })
    }
    fn load(dir: &Path) -> Result<Option<Self>> {
        let file = resume_path(dir);
        if !file.try_exists().map_err(|_| Error::Storage)? {
            return Ok(None);
        }
        let meta = fs::symlink_metadata(&file).map_err(|_| Error::Storage)?;
        if !meta.is_file() || meta.len() > 4096 {
            return Err(Error::Storage);
        }
        serde_json::from_slice(&fs::read(file).map_err(|_| Error::Storage)?)
            .map(Some)
            .map_err(|_| Error::Storage)
    }
    fn save(&self, dir: &Path) -> Result<()> {
        write_atomic(
            &resume_path(dir),
            &serde_json::to_vec(self).map_err(|_| Error::Storage)?,
        )
    }
}

fn chat_key(owner: &str, chat: &str) -> String {
    fingerprint(format!("{owner}:{chat}").as_bytes())[..32].to_owned()
}

#[derive(Serialize)]
struct Original {
    text: String,
    from_self: bool,
    sender_name: Option<String>,
    created: u64,
}

// Fetch only on a user click. Neither raw platform IDs nor other messages leave Rust.
async fn original(
    personal: &Personal,
    owner: &str,
    route: &Route,
    include_self: bool,
    event: &str,
    created: u64,
) -> Result<Original> {
    if created == 0 || created > now()? || event.len() != 32 {
        return Err(Error::Invalid);
    }
    let mut token = None;
    for _ in 0..10 {
        let batch = fetch_page(
            personal,
            owner,
            include_self,
            route,
            created,
            created + 1,
            token,
        )
        .await?;
        for m in batch.records {
            let key =
                fingerprint(format!("{}:{}:{}", owner, route.chat_id, m.message_id).as_bytes());
            if &key[..32] == event {
                return Ok(Original {
                    text: m.text,
                    from_self: m.sender == owner,
                    sender_name: m.sender_name,
                    created,
                });
            }
        }
        token = batch.next;
        if token.is_none() {
            break;
        }
    }
    Err(Error::Expired)
}

async fn fetch_page(
    personal: &Personal,
    owner: &str,
    include_self: bool,
    route: &Route,
    start: u64,
    end: u64,
    token: Option<String>,
) -> Result<wire::Page> {
    let mut params = serde_json::json!({"container_id_type":"chat","container_id":route.chat_id,
                "start_time":(start/1000).to_string(),"end_time":end.div_ceil(1000).to_string(),
                "sort_type":"ByCreateTimeAsc","page_size":10});
    if let Some(t) = token {
        params["page_token"] = serde_json::Value::String(t);
    }
    let data = personal
        .cli
        .run(
            &[
                "api",
                "GET",
                "/open-apis/im/v1/messages",
                "--as",
                "user",
                "--params",
                &params.to_string(),
                "--format",
                "json",
            ],
            Error::Read,
        )
        .await?;

    wire::page(&data, owner, include_self, route, start, end)
}

async fn poll(app: tauri::AppHandle, connection: String, scope: Scope, mut checkpoint: Resume) {
    let personal = app.state::<Personal>();
    let bridge = app.state::<Sidecar>();
    let mut interval = app.state::<super::polling::Polling>().subscribe();
    let mut immediate = checkpoint.checked < now().unwrap_or_default().saturating_sub(1000);
    loop {
        if !immediate {
            super::polling::wait(&mut interval, tokio::time::Instant::now()).await;
        }
        immediate = false;
        let end = now().unwrap_or_default() / 1000 * 1000;
        let start = checkpoint
            .checked
            .saturating_sub(2000)
            .max(checkpoint.started);
        let result = if end > checkpoint.checked {
            cycle(&personal, &bridge, &connection, &scope, start, end).await
        } else {
            Err(Error::Interrupted)
        };
        let mut monitor = personal.monitor.lock().await;
        if monitor.connection.as_ref() != Some(&connection) {
            return;
        }
        checkpoint.checked = end;
        if result.is_err() || checkpoint.save(&personal.cli.home).is_err() {
            monitor.worker.take();
            let _ = monitor.stop(&bridge).await;
            monitor.interrupted = true;
            return;
        }
        monitor.checked = Some(end);
    }
}

async fn cycle(
    personal: &Personal,
    bridge: &Sidecar,
    connection: &str,
    scope: &Scope,
    start: u64,
    end: u64,
) -> Result<()> {
    let user = personal.user().await?.ok_or(Error::Login)?;
    if !user.permitted()
        || user.open_id != scope.owner
        || (!user.groups() && scope.routes.iter().any(|row| row.peer.is_none()))
    {
        return Err(Error::Permission);
    }
    for route in &scope.routes {
        let mut token = None;
        let mut pages = std::collections::HashSet::new();
        loop {
            let status = control(bridge, Control::Read {}).await?;
            if status.connection.as_deref() != Some(connection)
                || status.scope.as_ref() != Some(scope)
                || status.analysis.is_none()
            {
                return Err(Error::Expired);
            }
            let batch = fetch_page(
                personal,
                &scope.owner,
                scope.include_self,
                route,
                start,
                end,
                token,
            )
            .await?;
            if !batch.records.is_empty() {
                let mut state = control(
                    bridge,
                    Control::Deliver {
                        connection: connection.to_owned(),
                        messages: batch.records,
                    },
                )
                .await?;
                // Never move the durable cursor across an unprocessed page.
                loop {
                    if state.connection.as_deref() != Some(connection) || state.gaps != 0 {
                        return Err(Error::Interrupted);
                    }
                    let analysis = state.analysis.ok_or(Error::Expired)?;
                    if analysis.processed == state.accepted {
                        break;
                    }
                    if state.pending == 0 {
                        return Err(Error::Interrupted);
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    state = control(bridge, Control::Read {}).await?;
                }
            }
            let Some(next) = batch.next else {
                break;
            };
            if !pages.insert(next.clone()) {
                return Err(Error::Interrupted);
            }
            token = Some(next);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checkpoint_binds_account_scope_and_grant_and_explicit_stop_clears_it() {
        let home = std::env::temp_dir().join(format!(
            "alder-receiver-{}-{}",
            std::process::id(),
            now().unwrap()
        ));
        fs::create_dir(&home).unwrap();
        assert!(Resume::load(&home).unwrap().is_none());
        let scope = Scope {
            owner: "ou_user".into(),
            windows: Windows::default(),
            include_self: true,
            projects: vec![],
            routes: vec![Route {
                chat_id: "oc_dm".into(),
                peer: Some("ou_peer".into()),
                trigger: GroupTrigger::default(),
                follow_thread: false,
                project_ids: vec![],
            }],
        };
        let mut checkpoint = Resume::prepare(None, &scope, 3, "Lee", "UTC", 1000).unwrap();
        checkpoint.checked = 20000;
        checkpoint.save(&home).unwrap();
        let resume = |s: &Scope, revision| {
            Resume::prepare(
                Resume::load(&home).unwrap(),
                s,
                revision,
                "Lee",
                "UTC",
                3600000,
            )
        };
        let restored = resume(&scope, 3).unwrap();
        assert!(restored.include_self);
        assert_eq!(restored.checked, 20000);
        assert_eq!(restored.me, "Lee");
        assert!(resume(&scope, 4).is_err());
        let mut different = scope.clone();
        different.owner = "ou_other".into();
        assert!(resume(&different, 3).is_err());
        different = scope.clone();
        different.routes[0].chat_id = "oc_other".into();
        assert!(resume(&different, 3).is_err());
        assert_ne!(chat_key("ou_user", "oc_dm"), chat_key("ou_other", "oc_dm"));
        forget_resume(&home).unwrap();
        assert!(Resume::load(&home).unwrap().is_none());
        fs::remove_dir(home).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn original_matches_exact_event_even_with_identical_timestamps() {
        use super::super::cli::Cli;
        use std::os::unix::fs::PermissionsExt;
        let home = std::env::temp_dir().join(format!(
            "alder-lookup-{}-{}",
            std::process::id(),
            now().unwrap()
        ));
        fs::create_dir(&home).unwrap();
        let binary = home.join("fake-cli");
        fs::write(
            &binary,
            r#"#!/bin/sh
set -eu
test "$1 $2 $3" = "api GET /open-apis/im/v1/messages"
printf '%s' "$7" > params.json
cat sample.json
"#,
        )
        .unwrap();
        fs::set_permissions(&binary, fs::Permissions::from_mode(0o700)).unwrap();
        let sample = |id: &str| serde_json::json!({"chat_id":"oc_chat","message_id":id,"msg_type":"text","sender":{"id":"ou_peer","sender_type":"user"},"create_time":"1123","body":{"content":serde_json::json!({"text":id}).to_string()}});
        let data = serde_json::json!({"ok":true,"identity":"user","data":{"items":[sample("om_first"),sample("om_second")],"has_more":false}});
        fs::write(home.join("sample.json"), data.to_string()).unwrap();
        let personal = Personal {
            cli: Cli {
                binary,
                home: home.clone(),
            },
            session: Default::default(),
            monitor: Default::default(),
            cancel: tokio::sync::watch::channel(()).0,
        };
        let route = Route {
            chat_id: "oc_chat".into(),
            peer: Some("ou_peer".into()),
            trigger: Default::default(),
            follow_thread: false,
            project_ids: vec![],
        };
        let event = &fingerprint(b"ou_me:oc_chat:om_second")[..32];
        let value = original(&personal, "ou_me", &route, false, event, 1123)
            .await
            .unwrap();
        assert_eq!(value.text, "om_second");
        assert!(
            original(&personal, "ou_another", &route, false, event, 1123)
                .await
                .is_err()
        );
        let params: serde_json::Value =
            serde_json::from_slice(&fs::read(home.join("params.json")).unwrap()).unwrap();
        assert_eq!(params["start_time"], "1");
        assert_eq!(params["end_time"], "2");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn self_chat_is_only_polled_when_enabled_and_cannot_take_ids_from_ui() {
        let m = Monitor {
            owner: "ou_owner".into(),
            saved: serde_json::from_value(serde_json::json!([
                {"label":"Me","route":{"chat_id":"oc_self","peer":"ou_owner","project_ids":[]}},
                {"label":"Other","route":{"chat_id":"oc_peer","peer":"ou_peer","project_ids":[]}}
            ]))
            .unwrap(),
            ..Default::default()
        };
        assert_eq!(m.self_index(), Some(0));
        assert_eq!(m.active_routes(false).len(), 1);
        assert_eq!(m.active_routes(false)[0].chat_id, "oc_peer");
        assert_eq!(m.active_routes(true).len(), 2);
        assert!(serde_json::from_str::<Query>(
            r#"{"op":"follow_self","version":"x","chat_id":"oc_wrong"}"#
        )
        .is_err());
    }
    #[test]
    fn self_messages_need_a_boolean_on_start() {
        let mut start = serde_json::json!({
            "op":"start", "version":"test", "projects":[], "revision":1, "model":"test",
            "endpoint":"local", "me":"Lin", "timezone":"UTC"
        });
        assert!(matches!(
            serde_json::from_value::<Query>(start.clone()).unwrap(),
            Query::Start {
                include_self: false,
                ..
            }
        ));
        start["include_self"] = true.into();
        assert!(matches!(
            serde_json::from_value::<Query>(start.clone()).unwrap(),
            Query::Start {
                include_self: true,
                ..
            }
        ));
        start["include_self"] = "true".into();
        assert!(serde_json::from_value::<Query>(start).is_err());
        assert!(serde_json::from_value::<Query>(
            serde_json::json!({"op":"progress","include_self":true})
        )
        .is_err());
    }

    #[test]
    fn timing_is_validated_versioned_and_restored_per_account() {
        let home = std::env::temp_dir().join(format!(
            "alder-timing-{}-{}",
            std::process::id(),
            now().unwrap()
        ));
        fs::create_dir(&home).unwrap();
        let mut m = Monitor {
            owner: "ou_one".into(),
            ..Default::default()
        };
        let windows = Windows {
            context_minutes: 5,
            follow_minutes: 15,
            max_minutes: 60,
        };
        let version = m.version().unwrap();
        let set = |windows| Query::Windows {
            version: version.clone(),
            windows,
        };
        for bad in [
            Windows {
                context_minutes: 0,
                ..windows
            },
            Windows {
                follow_minutes: 120,
                ..windows
            },
            Windows {
                max_minutes: 90,
                ..windows
            },
        ] {
            assert_eq!(m.update(&home, set(bad)), Err(Error::Invalid));
        }
        m.update(&home, set(windows)).unwrap();
        assert_eq!(m.check(&version), Err(Error::Expired));
        assert_eq!(load_windows(&home, &m.owner).unwrap(), windows);
        assert_eq!(load_windows(&home, "ou_two").unwrap(), Windows::default());
        m.connection = Some("live".into());
        assert_eq!(m.update(&home, set(windows)), Err(Error::Busy));
        fs::write(windows_path(&home, &m.owner), b"{}").unwrap();
        assert_eq!(load_windows(&home, &m.owner), Err(Error::Storage));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn selection_is_account_local_versioned_and_locked_while_running() {
        let dir = std::env::temp_dir().join(format!(
            "alder-feishu-routes-{}-{}",
            std::process::id(),
            now().unwrap()
        ));
        fs::create_dir(&dir).unwrap();
        let row = Saved {
            drive: false,
            label: "Alice".into(),
            route: Route {
                chat_id: "oc_chat".into(),
                peer: Some("ou_peer".into()),
                project_ids: vec![],
                trigger: GroupTrigger::default(),
                follow_thread: false,
            },
        };
        let mut m = Monitor {
            owner: "ou_owner".into(),
            found: vec![row.clone()],
            ..Default::default()
        };
        let version = m.version().unwrap();
        let file = path(&dir, &m.owner);
        m.update(
            &dir,
            Query::Add {
                version: version.clone(),
                index: 0,
                project_ids: vec!["a".repeat(32)],
                trigger: GroupTrigger::default(),
            },
        )
        .unwrap();
        assert_eq!(m.check(&version), Err(Error::Expired));
        assert!(load(&path(&dir, "ou_other")).unwrap().is_empty());
        let saved = load(&file).unwrap();
        assert_eq!(saved[0].route.project_ids, vec!["a".repeat(32)]);
        assert_eq!(save(&file, &[row.clone(), row]), Err(Error::Invalid));
        let ui = serde_json::to_string(&Item::from(&saved[0])).unwrap();
        assert!(!ui.contains("oc_chat") && !ui.contains("ou_peer"));
        let version = m.version().unwrap();
        m.connection = Some("active".into());
        assert_eq!(m.check(&version), Err(Error::Busy));
        m.connection = None;
        let selected = vec!["b".repeat(32), "a".repeat(32)];
        m.update(
            &dir,
            Query::Bind {
                version,
                index: 0,
                project_ids: selected.clone(),
            },
        )
        .unwrap();
        assert_eq!(load(&file).unwrap()[0].route.project_ids, selected);
        let version = m.version().unwrap();
        m.update(
            &dir,
            Query::Bind {
                version,
                index: 0,
                project_ids: vec![],
            },
        )
        .unwrap();
        assert!(load(&file).unwrap()[0].route.project_ids.is_empty());
        m.update(
            &dir,
            Query::Remove {
                version: m.version().unwrap(),
                index: 0,
            },
        )
        .unwrap();
        assert!(load(&file).unwrap().is_empty());
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }
    #[test]
    fn per_group_triggers_are_saved_and_bound_to_the_selection_version() {
        let dir = std::env::temp_dir().join(format!(
            "alder-group-{}-{}",
            std::process::id(),
            now().unwrap()
        ));
        fs::create_dir(&dir).unwrap();
        let mut m = Monitor {
            owner: "ou_owner".into(),
            saved: serde_json::from_value(serde_json::json!([
                {"label":"A","route":{"chat_id":"oc_a","peer":null,"project_ids":[]}},
                {"label":"B","route":{"chat_id":"oc_b","peer":null,"project_ids":[],"trigger":"mention"}},
                {"label":"DM","route":{"chat_id":"oc_dm","peer":"ou_alice","project_ids":[]}}
            ])).unwrap(),
            ..Default::default()
        };
        assert_eq!(Item::from(&m.saved[0]).trigger, GroupTrigger::MentionOrName);
        assert!(m.saved.iter().all(|s| !s.drive));
        let initial = m.version().unwrap();
        let mut next = m.saved.clone();
        next[1].drive = true;
        m.commit_selection(&dir, next).unwrap();
        assert_ne!(m.version().unwrap(), initial);
        let version = m.version().unwrap();
        let change = |index| Query::Trigger {
            version: version.clone(),
            index,
            trigger: GroupTrigger::Smart,
        };
        assert_eq!(m.update(&dir, change(2)), Err(Error::Invalid));
        m.connection = Some("active".into());
        assert_eq!(m.update(&dir, change(0)), Err(Error::Busy));
        m.connection = None;
        m.update(&dir, change(0)).unwrap();
        assert_eq!(m.update(&dir, change(1)), Err(Error::Expired));
        let file = path(&dir, &m.owner);
        let rows = load(&file).unwrap();
        assert_eq!(rows[0].route.trigger, GroupTrigger::Smart);
        assert_eq!(rows[1].route.trigger, GroupTrigger::Mention);
        assert!(!rows[0].drive && rows[1].drive && !rows[2].drive);
        assert!(rows.iter().all(|row| !row.route.follow_thread));
        let version = m.version().unwrap();
        let follow = |index| Query::FollowThread {
            version: version.clone(),
            index,
            enabled: true,
        };
        assert_eq!(m.update(&dir, follow(2)), Err(Error::Invalid));
        m.update(&dir, follow(1)).unwrap();
        assert_eq!(m.update(&dir, follow(0)), Err(Error::Expired));
        let rows = load(&file).unwrap();
        assert!(Item::from(&rows[1]).follow_thread);
        assert!(!rows[0].route.follow_thread && !rows[2].route.follow_thread);
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn read_legacy_bindings_without_widening_invalid_selections() {
        let id = "a".repeat(32);
        let mut data = serde_json::json!({"label":"Team","route":{"chat_id":"oc_team","peer":null,"project":id}});
        let single: Saved = serde_json::from_value(data.clone()).unwrap();
        assert_eq!(single.route.trigger, GroupTrigger::MentionOrName);
        assert_eq!(single.route.project_ids, vec![id.clone()]);
        data["route"]["project"] = serde_json::Value::Null;
        let unbound: Saved = serde_json::from_value(data.clone()).unwrap();
        assert!(unbound.route.project_ids.is_empty());
        data["route"]["project_ids"] = serde_json::json!([id]);
        assert!(serde_json::from_value::<Saved>(data.clone()).is_err());
        data["route"].as_object_mut().unwrap().remove("project");
        for invalid in [serde_json::json!([id, id]), serde_json::json!(["bad"])] {
            data["route"]["project_ids"] = invalid;
            let saved: Saved = serde_json::from_value(data.clone()).unwrap();
            assert!(!valid_selection(&[saved]));
        }
        data["route"].as_object_mut().unwrap().remove("project_ids");
        assert!(serde_json::from_value::<Saved>(data).is_err());
    }

    #[test]
    fn webview_cannot_deliver_messages_or_select_arbitrary_chat_ids() {
        for input in [
            r#"{"op":"drive","version":"x","index":0,"enabled":1}"#,
            r#"{"op":"follow_thread","version":"x","index":0}"#,
            r#"{"op":"follow_thread","version":"x","index":0,"enabled":"true"}"#,
            r#"{"op":"messages","chat_id":"oc_injected"}"#,
            r#"{"op":"create_workflow","version":"v","index":0,"project_id":"id","event":"e","text":"untrusted"}"#,
            r#"{"op":"trigger","version":"x","index":0}"#,
            r#"{"op":"trigger","version":"x","index":0,"trigger":"any"}"#,
            r#"{"op":"trigger","version":"x","index":0,"trigger":null}"#,
            r#"{"op":"deliver","messages":[]}"#,
            r#"{"op":"bind","version":"x","index":0,"project":null}"#,
            r#"{"op":"bind","version":"x","index":0}"#,
            r#"{"op":"add","version":"x","index":0,"chat_id":"oc_chat"}"#,
        ] {
            assert!(serde_json::from_str::<Query>(input).is_err());
        }
    }
}
