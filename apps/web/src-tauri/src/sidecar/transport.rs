//! One writer, one bounded reader. Dropping a caller never reassigns its reply.
use super::{decode, CommandKind, Response, INVALID, MAX_FRAME, UNAVAILABLE};
use std::{
    collections::HashMap,
    path::Path,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{mpsc, oneshot},
    time::timeout,
};

type Pending = Arc<Mutex<HashMap<u32, oneshot::Sender<Vec<u8>>>>>;
const CAPACITY: usize = 32;

pub(super) struct Ticket {
    id: u32,
    pending: Pending,
    receiver: oneshot::Receiver<Vec<u8>>,
}
impl Ticket {
    pub(super) async fn reply(&mut self, kind: CommandKind<'_>) -> Result<Response, &'static str> {
        let bytes = timeout(Duration::from_secs(60), &mut self.receiver)
            .await
            .map_err(|_| "sidecar_timeout")?
            .map_err(|_| INVALID)?;
        decode(&bytes, self.id, kind)
    }
}

pub(super) struct Worker {
    pub(super) child: Child,
    pub(super) input: mpsc::Sender<String>,
    pending: Pending,
    next_id: u32,
    reader: tokio::task::JoinHandle<()>,
}

impl Worker {
    pub(super) fn start(path: &Path, data: Option<&Path>) -> Result<Self, &'static str> {
        let mut command = Command::new(path);
        command.env_remove("ALDER_APP_DATA");
        if let Some(dir) = data {
            command.env("ALDER_APP_DATA", dir);
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| UNAVAILABLE)?;
        let mut stdin = child.stdin.take().ok_or(UNAVAILABLE)?;
        let mut stdout = BufReader::new(child.stdout.take().ok_or(UNAVAILABLE)?);
        let (input, mut requests) = mpsc::channel::<String>(CAPACITY);
        let pending: Pending = Arc::default();
        let awaiting = pending.clone();
        tokio::spawn(async move {
            while let Some(line) = requests.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });
        let reader = tokio::spawn(async move {
            #[derive(serde::Deserialize)]
            struct Header {
                id: u32,
            }
            loop {
                let mut frame = Vec::new();
                let Ok(n) = (&mut stdout)
                    .take(MAX_FRAME + 1)
                    .read_until(b'\n', &mut frame)
                    .await
                else {
                    break;
                };
                if n == 0 || n > MAX_FRAME as usize || frame.last() != Some(&b'\n') {
                    break;
                }
                let Ok(header) = serde_json::from_slice::<Header>(&frame) else {
                    break;
                };
                let Some(sender) = awaiting.lock().unwrap().remove(&header.id) else {
                    break;
                };
                // An abandoned request may still finish. Its ID is never reused.
                let _ = sender.send(frame);
            }
            awaiting.lock().unwrap().clear();
        });
        Ok(Self {
            child,
            input,
            pending,
            next_id: 1,
            reader,
        })
    }

    pub(super) fn owns(&self, ticket: &Ticket) -> bool {
        Arc::ptr_eq(&self.pending, &ticket.pending)
    }

    pub(super) fn queue(&mut self, kind: CommandKind<'_>) -> Result<Ticket, &'static str> {
        let id = self.next_id;
        self.next_id = id.checked_add(1).ok_or(INVALID)?;
        let mut request = serde_json::to_value(kind).map_err(|_| INVALID)?;
        request["protocol"] = 1.into();
        request["id"] = id.into();
        let line = format!("{request}\n");
        if line.len() > MAX_FRAME as usize {
            return Err("frame_too_large");
        }
        let mut waiting = self.pending.lock().unwrap();
        if self.reader.is_finished() {
            return Err(UNAVAILABLE);
        }
        if waiting.len() >= CAPACITY {
            return Err("busy");
        }
        let (sender, receiver) = oneshot::channel();
        self.input.try_send(line).map_err(|_| UNAVAILABLE)?;
        waiting.insert(id, sender);
        Ok(Ticket {
            id,
            pending: self.pending.clone(),
            receiver,
        })
    }

    #[cfg(test)]
    pub(super) async fn request(
        &mut self,
        kind: CommandKind<'_>,
    ) -> Result<Response, &'static str> {
        self.queue(kind)?.reply(kind).await
    }

    pub(super) async fn close(mut self) {
        drop(self.input);
        if !matches!(
            timeout(Duration::from_secs(2), self.child.wait()).await,
            Ok(Ok(_))
        ) {
            let _ = self.child.kill().await;
        }
        self.reader.abort();
        self.pending.lock().unwrap().clear();
    }
}
