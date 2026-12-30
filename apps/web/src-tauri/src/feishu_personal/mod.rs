//! Personal OAuth, a manual DM probe and separately authorized background sources.
mod cli;
pub mod polling;
pub mod sources;
#[cfg(test)]
mod tests;
mod wire;

use cli::Cli;
use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::Manager;
use tokio::sync::{watch, Mutex};
use wire::{Contact, Receipt, User};

#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Error {
    Missing,
    Setup,
    Login,
    Browser,
    Timeout,
    Busy,
    Cancelled,
    Permission,
    Invalid,
    Format,
    Search,
    SelfChat,
    Read,
    Expired,
    Logout,
    Model,
    Storage,
    Interrupted,
}
type Result<T> = std::result::Result<T, Error>;

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Status {},
    Setup {},
    Login {},
    Groups {},
    Cancel {},
    Logout {},
    Search { name: String },
    Start { generation: u64, index: usize },
    Check { generation: u64 },
}

#[derive(Serialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum View {
    Unavailable,
    Setup,
    Login,
    Cancelled,
    Account {
        name: String,
        permitted: bool,
    },
    Choices {
        generation: u64,
        people: Vec<Contact>,
    },
    Testing {
        generation: u64,
        start: u64,
        receipt: Option<Receipt>,
    },
}

// Only an index into the current search can arm a probe. No caller-supplied chat IDs or times.
#[derive(Default)]
struct Session {
    generation: u64,
    owner: String,
    people: Vec<Contact>,
    test: Option<(usize, u64)>,
}

impl Session {
    fn clear(&mut self) {
        self.generation += 1;
        self.owner.clear();
        self.people.clear();
        self.test = None;
    }

    fn bind(&mut self, me: &str, people: Vec<Contact>) -> View {
        self.clear();
        self.owner = me.to_owned();
        self.people = people;
        View::Choices {
            generation: self.generation,
            people: self.people.clone(),
        }
    }

    fn start(&mut self, me: &str, generation: u64, index: usize, now: u64) -> Result<View> {
        if self.owner != me || generation != self.generation || index >= self.people.len() {
            return Err(Error::Expired);
        }
        self.generation += 1;
        self.test = Some((index, now));
        Ok(View::Testing {
            generation: self.generation,
            start: now,
            receipt: None,
        })
    }

    fn target(&self, me: &str, generation: u64, now: u64) -> Result<(&Contact, u64)> {
        let (index, start) = self.test.ok_or(Error::Expired)?;
        if me != self.owner
            || generation != self.generation
            || !(start..=start + 600_000).contains(&now)
        {
            return Err(Error::Expired);
        }
        Ok((self.people.get(index).ok_or(Error::Expired)?, start))
    }
}

fn now() -> Result<u64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| Error::Expired)?
        .as_millis() as u64)
}

pub struct Personal {
    cli: Cli,
    session: Mutex<Session>,
    cancel: watch::Sender<()>,
    monitor: Mutex<sources::Monitor>,
}

impl Personal {
    pub fn new(app: &tauri::AppHandle) -> tauri::Result<Self> {
        #[cfg(debug_assertions)]
        let binary =
            std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("feishu-cli/lark-cli");
        #[cfg(not(debug_assertions))]
        let binary = app.path().resource_dir()?.join("feishu-cli/lark-cli");
        Ok(Self {
            cli: Cli {
                binary,
                home: app.path().app_data_dir()?.join("feishu-personal"),
            },
            session: Mutex::default(),
            cancel: watch::channel(()).0,
            monitor: Mutex::default(),
        })
    }

    async fn user(&self) -> Result<Option<User>> {
        let data = self
            .cli
            .run(&["auth", "status", "--json"], Error::Login)
            .await?;
        wire::account(&data)
    }

    async fn status(&self) -> Result<View> {
        if !self.cli.binary.is_file() {
            return Ok(View::Unavailable);
        }
        if !self.cli.configured() {
            return Ok(View::Setup);
        }
        match self.user().await? {
            Some(user) => Ok(View::Account {
                permitted: user.permitted(),
                name: user.user_name,
            }),
            None => Ok(View::Login),
        }
    }

    async fn handle(&self, request: Request) -> Result<View> {
        if matches!(request, Request::Cancel {}) {
            self.cancel.send_replace(());
            return Ok(View::Cancelled);
        }
        let mut cancelled = self.cancel.subscribe();
        let mut state = self.session.try_lock().map_err(|_| Error::Busy)?;
        match request {
            Request::Status {} => {
                // Revisiting settings or switching colleagues ends the previous test.
                state.clear();
                return self.status().await;
            }
            Request::Login {} | Request::Setup {} | Request::Groups {} => {
                state.clear();
                let setup = matches!(request, Request::Setup {});
                if setup == self.cli.configured() {
                    return self.status().await;
                }
                tokio::select! {
                    _ = cancelled.changed() => return Err(Error::Cancelled),
                    result = tokio::time::timeout(Duration::from_secs(600), self.cli.authorize(setup, matches!(request, Request::Groups {}))) => {
                        result.map_err(|_| Error::Timeout)??;
                    }
                }
                return self.status().await;
            }
            Request::Logout {} => {
                state.clear();
                self.cli
                    .run(&["auth", "logout", "--json"], Error::Logout)
                    .await?;
                return self.status().await;
            }
            _ => {}
        }
        let user = self.user().await?.ok_or(Error::Login)?;
        if !user.permitted() {
            return Err(Error::Permission);
        }
        let me = &user.open_id;
        match request {
            Request::Search { name } => {
                state.clear();
                let name = name.trim();
                if name.is_empty()
                    || name.chars().count() > 50
                    || name.chars().any(char::is_control)
                {
                    return Err(Error::Invalid);
                }
                let data = self
                    .cli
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
                            &format!("--query={name}"),
                        ],
                        Error::Search,
                    )
                    .await?;
                Ok(state.bind(me, wire::contacts(&data, me)?))
            }
            Request::Start { generation, index } => state.start(me, generation, index, now()?),
            Request::Check { generation } => {
                let end = now()?;
                let (peer, start) = state.target(me, generation, end)?;
                // Feishu accepts whole seconds. Do not include the partial second
                // before approval, or issue an empty range that might be ignored.
                if start.div_ceil(1000) > end / 1000 {
                    return Ok(View::Testing {
                        generation,
                        start,
                        receipt: Some(Receipt {
                            received_at: None,
                            truncated: false,
                        }),
                    });
                }
                let params = serde_json::json!({
                    "container_id_type":"chat","container_id":peer.p2p_chat_id,
                    "start_time":start.div_ceil(1000).to_string(),"end_time":(end/1000+1).to_string(),
                    "sort_type":"ByCreateTimeDesc","page_size":20
                })
                .to_string();
                let data = self
                    .cli
                    .run(
                        &[
                            "api",
                            "GET",
                            "/open-apis/im/v1/messages",
                            "--as",
                            "user",
                            "--params",
                            &params,
                            "--format",
                            "json",
                        ],
                        Error::Read,
                    )
                    .await?;
                let receipt = wire::receipt(&data, peer, start, end)?;
                if receipt.received_at.is_some() {
                    state.clear();
                }
                Ok(View::Testing {
                    generation,
                    start,
                    receipt: Some(receipt),
                })
            }
            _ => Err(Error::Invalid),
        }
    }
}

#[tauri::command]
pub async fn personal_feishu(
    state: tauri::State<'_, Personal>,
    bridge: tauri::State<'_, crate::Sidecar>,
    payload: Request,
) -> Result<View> {
    if matches!(
        payload,
        Request::Login {} | Request::Groups {} | Request::Setup {} | Request::Logout {}
    ) {
        let mut monitor = state.monitor.lock().await;
        sources::forget_resume(&state.cli.home)?;
        monitor.stop(&bridge).await?;
        monitor.reset();
        return state.handle(payload).await;
    }
    state.handle(payload).await
}
