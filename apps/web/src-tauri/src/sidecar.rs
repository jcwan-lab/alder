use serde::{Deserialize, Serialize};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
    time::timeout,
};

const MAX_FRAME: u64 = 4096;
const UNAVAILABLE: &str = "sidecar_unavailable";
const INVALID: &str = "invalid_reply";

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Health {
    status: String,
    version: String,
    database_backend: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    protocol: u8,
    id: u32,
    result: Health,
}

fn decode(frame: &[u8], expected: u32) -> Result<Health, &'static str> {
    if frame.len() > MAX_FRAME as usize || frame.last() != Some(&b'\n') {
        return Err(INVALID);
    }
    let reply: Reply = serde_json::from_slice(frame).map_err(|_| INVALID)?;
    if reply.protocol != 1
        || reply.id != expected
        || reply.result.status != "ok"
        || reply.result.version != env!("CARGO_PKG_VERSION")
        || reply.result.database_backend != "sqlite"
    {
        return Err(INVALID);
    }
    Ok(reply.result)
}

struct Worker {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    next_id: u32,
}

impl Worker {
    // Only the bundled sibling is permitted. No user-controlled executable, shell or args.
    fn start(path: &Path) -> Result<Self, &'static str> {
        let mut child = Command::new(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| UNAVAILABLE)?;
        let input = child.stdin.take().ok_or(UNAVAILABLE)?;
        let output = BufReader::new(child.stdout.take().ok_or(UNAVAILABLE)?);
        Ok(Self {
            child,
            input,
            output,
            next_id: 1,
        })
    }

    async fn health(&mut self) -> Result<Health, &'static str> {
        let id = self.next_id;
        self.next_id = id.checked_add(1).ok_or(INVALID)?;
        let request = serde_json::json!({"protocol":1, "id":id, "command":"health"});
        let line = format!("{request}\n");
        self.input
            .write_all(line.as_bytes())
            .await
            .map_err(|_| UNAVAILABLE)?;
        self.input.flush().await.map_err(|_| UNAVAILABLE)?;
        let mut frame = Vec::new();
        (&mut self.output)
            .take(MAX_FRAME + 1)
            .read_until(b'\n', &mut frame)
            .await
            .map_err(|_| UNAVAILABLE)?;
        decode(&frame, id)
    }

    async fn close(mut self) {
        drop(self.input);
        if !matches!(
            timeout(Duration::from_secs(2), self.child.wait()).await,
            Ok(Ok(_))
        ) {
            let _ = self.child.kill().await;
        }
    }
}

#[derive(Default)]
pub struct Sidecar(Mutex<Option<Worker>>);

impl Sidecar {
    pub async fn health(&self) -> Result<Health, &'static str> {
        // Taking ownership means cancellation cannot leave an unread response for the next caller.
        let mut slot = self.0.lock().await;
        let mut worker = match slot.take() {
            Some(worker) => worker,
            None => {
                let exe = std::env::current_exe().map_err(|_| UNAVAILABLE)?;
                Worker::start(&exe.with_file_name("alder-sidecar"))?
            }
        };
        let result = timeout(Duration::from_secs(30), worker.health())
            .await
            .unwrap_or(Err("sidecar_timeout"));
        if result.is_ok() {
            *slot = Some(worker);
        } else {
            worker.close().await;
        }
        result
    }

    pub async fn shutdown(&self) {
        if let Some(worker) = self.0.lock().await.take() {
            worker.close().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_accept_matching_bounded_responses() {
        let response = b"{\"protocol\":1,\"id\":2,\"result\":{\"status\":\"ok\",\"version\":\"1.0.0\",\"database_backend\":\"sqlite\"}}\n";
        assert!(decode(response, 2).is_ok());
        assert!(decode(response, 3).is_err());
        assert!(decode(&response[..response.len() - 1], 2).is_err());
        assert!(decode(b"{}\n", 1).is_err());
        assert!(decode(&[b'\n'; 4097], 1).is_err());
    }

    #[tokio::test]
    async fn bundled_worker_handles_two_requests_and_eof() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("binaries")
            .join(concat!("alder-sidecar-", env!("ALDER_TARGET")));
        let mut worker = Worker::start(&path).unwrap();
        timeout(Duration::from_secs(40), async {
            for _ in 0..2 {
                assert_eq!(worker.health().await.unwrap().database_backend, "sqlite");
            }
            drop(worker.input);
            assert!(worker.child.wait().await.unwrap().success());
        })
        .await
        .unwrap();
    }
}
