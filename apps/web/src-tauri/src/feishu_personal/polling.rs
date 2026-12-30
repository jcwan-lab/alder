//! One local preference for all followed chats. Changing it never starts reception.
use super::{sources::write_atomic, Error, Result};
use serde::Deserialize;
use std::{fs, path::PathBuf, sync::Mutex, time::Duration};
use tokio::{
    sync::watch,
    time::{timeout_at, Instant},
};

#[derive(Clone, Copy, Deserialize, Debug, PartialEq)]
#[serde(try_from = "u8")]
pub struct Interval(u8);

impl TryFrom<u8> for Interval {
    type Error = &'static str;
    fn try_from(seconds: u8) -> std::result::Result<Self, Self::Error> {
        match seconds {
            5 | 10 | 20 | 30 | 60 => Ok(Self(seconds)),
            _ => Err("Unsupported polling interval"),
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Query {
    Read {},
    Set { seconds: Interval },
}

pub struct Polling {
    file: PathBuf,
    interval: watch::Sender<Interval>,
    writer: Mutex<()>,
}

impl Polling {
    pub fn new(dir: PathBuf) -> Self {
        let file = dir.join("feishu-poll-seconds.json");
        let value = fs::symlink_metadata(&file)
            .ok()
            .filter(|m| m.is_file() && m.len() <= 16)
            .and_then(|_| fs::read(&file).ok())
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or(Interval(20));
        Self {
            file,
            interval: watch::channel(value).0,
            writer: Mutex::new(()),
        }
    }

    pub(super) fn subscribe(&self) -> watch::Receiver<Interval> {
        self.interval.subscribe()
    }

    fn request(&self, query: Query) -> Result<u8> {
        match query {
            Query::Read {} => Ok(self.interval.borrow().0),
            Query::Set { seconds } => {
                let _guard = self.writer.lock().map_err(|_| Error::Storage)?;
                fs::create_dir_all(self.file.parent().ok_or(Error::Storage)?)
                    .map_err(|_| Error::Storage)?;
                write_atomic(&self.file, seconds.0.to_string().as_bytes())?;
                self.interval.send_replace(seconds);
                Ok(seconds.0)
            }
        }
    }
}

#[tauri::command]
pub async fn feishu_polling(state: tauri::State<'_, Polling>, payload: Query) -> Result<u8> {
    state.request(payload)
}

// Keep elapsed time when the preference changes, and never overlap two cycles.
pub(super) async fn wait(interval: &mut watch::Receiver<Interval>, since: Instant) {
    loop {
        let seconds = interval.borrow_and_update().0;
        let deadline = since + Duration::from_secs(seconds.into());
        match timeout_at(deadline, interval.changed()).await {
            Ok(Ok(())) => continue,
            Ok(Err(_)) => tokio::time::sleep_until(deadline).await,
            Err(_) => (),
        }
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_supported_seconds_are_accepted() {
        for seconds in [5, 10, 20, 30, 60] {
            assert!(serde_json::from_value::<Query>(json!({"op":"set","seconds":seconds})).is_ok());
        }
        for bad in [
            json!(null),
            json!(0),
            json!(21),
            json!("5"),
            json!(false),
            json!(5.5),
        ] {
            assert!(serde_json::from_value::<Query>(json!({"op":"set","seconds":bad})).is_err());
        }
        assert!(serde_json::from_value::<Query>(json!({"op":"set"})).is_err());
        assert!(serde_json::from_value::<Query>(json!({"op":"read","seconds":5})).is_err());
    }

    #[test]
    fn saved_before_notification_and_restored_without_a_worker() {
        let dir = std::env::temp_dir().join(format!(
            "alder-poll-{}-{}",
            std::process::id(),
            super::super::now().unwrap()
        ));
        let settings = Polling::new(dir.clone());
        assert_eq!(settings.request(Query::Read {}), Ok(20));
        assert_eq!(
            settings.request(Query::Set {
                seconds: Interval(10)
            }),
            Ok(10)
        );
        assert_eq!(Polling::new(dir.clone()).request(Query::Read {}), Ok(10));
        fs::write(&settings.file, b"0").unwrap();
        assert_eq!(Polling::new(dir.clone()).request(Query::Read {}), Ok(20));
        fs::remove_file(&settings.file).unwrap();
        fs::create_dir(&settings.file).unwrap();
        assert_eq!(
            settings.request(Query::Set {
                seconds: Interval(5)
            }),
            Err(Error::Storage)
        );
        assert_eq!(settings.request(Query::Read {}), Ok(10));
        fs::remove_dir(&settings.file).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[tokio::test]
    async fn change_during_wait_reuses_elapsed_time() {
        let (tx, mut rx) = watch::channel(Interval(20));
        let pending = wait(&mut rx, Instant::now() - Duration::from_secs(8));
        tokio::pin!(pending);
        assert!(
            tokio::time::timeout(Duration::from_millis(10), &mut pending)
                .await
                .is_err()
        );
        tx.send_replace(Interval(5));
        tokio::time::timeout(Duration::from_secs(1), pending)
            .await
            .unwrap();
    }
}
