//! Only launch the packaged CLI. No shell, user-provided endpoints or shared CLI profile.
use super::{Error, Result};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    process::Command,
    time::timeout,
};

pub(super) const SCOPES: &str =
    "contact:user:search im:message:readonly im:message.p2p_msg:get_as_user";
pub(super) const GROUP_SCOPES: &str = "im:chat:read im:message.group_msg:get_as_user";

pub(super) struct Cli {
    pub binary: PathBuf,
    pub home: PathBuf,
}

fn authorization_link(line: &str) -> Option<&str> {
    let s = line.trim();
    if s.len() > 4096
        || s.chars()
            .any(|c| c.is_control() || c.is_whitespace() || c == '\\')
    {
        return None;
    }
    let url = tauri::Url::parse(s).ok()?;
    (url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(
            url.host_str(),
            Some("accounts.feishu.cn" | "open.feishu.cn" | "passport.feishu.cn")
        )
        && url.query().is_some())
    .then_some(s)
}

impl Cli {
    pub fn configured(&self) -> bool {
        self.home.join("config.json").is_file()
    }

    fn command(&self, args: &[&str]) -> Result<Command> {
        if !self.binary.is_file() {
            return Err(Error::Missing);
        }
        let mut command = Command::new(&self.binary);
        command.env_clear();
        for key in ["HOME", "TMPDIR", "LANG", "USER", "LOGNAME"] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        command
            .env("PATH", "/usr/bin:/bin")
            .env("LARKSUITE_CLI_CONFIG_DIR", &self.home)
            .env("LARKSUITE_CLI_DATA_DIR", self.home.join("data"))
            .env("LARKSUITE_CLI_LOG_DIR", self.home.join("logs"))
            .env("LARKSUITE_CLI_NO_UPDATE_NOTIFIER", "1")
            .env("LARKSUITE_CLI_NO_SKILLS_NOTIFIER", "1")
            .current_dir(&self.home)
            .args(args)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .stdout(Stdio::piped())
            .kill_on_drop(true);
        Ok(command)
    }

    // Both flows emit the Feishu verification URL to stderr, then poll internally.
    // Never return it or the device code over IPC, or log the process output.
    pub async fn authorize(&self, setup: bool, groups: bool) -> Result<()> {
        if setup {
            let mut dir = std::fs::DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                dir.mode(0o700);
            }
            dir.recursive(true)
                .create(&self.home)
                .map_err(|_| Error::Setup)?;
        }
        let extended = format!("{SCOPES} {GROUP_SCOPES}");
        let args: &[&str] = if setup {
            &[
                "config",
                "init",
                "--new",
                "--brand",
                "feishu",
                "--private-key-jwt",
            ]
        } else {
            &[
                "auth",
                "login",
                "--scope",
                if groups { &extended } else { SCOPES },
            ]
        };
        let mut child = self
            .command(args)?
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| Error::Missing)?;
        let stderr = child.stderr.take().ok_or(Error::Login)?;
        let mut lines = BufReader::new(stderr.take(256 * 1024)).lines();
        let mut opened = false;
        while let Some(line) = lines.next_line().await.map_err(|_| Error::Login)? {
            if !opened {
                if let Some(url) = authorization_link(&line) {
                    let status = Command::new("/usr/bin/open")
                        .arg(url)
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .kill_on_drop(true)
                        .status()
                        .await
                        .map_err(|_| Error::Browser)?;
                    if !status.success() {
                        return Err(Error::Browser);
                    }
                    opened = true;
                }
            }
        }
        if opened && child.wait().await.is_ok_and(|s| s.success()) {
            Ok(())
        } else if setup {
            Err(Error::Setup)
        } else {
            Err(Error::Login)
        }
    }

    pub async fn run(&self, args: &[&str], failure: Error) -> Result<Vec<u8>> {
        timeout(Duration::from_secs(25), async {
            let mut child = self.command(args)?.spawn().map_err(|_| Error::Missing)?;
            let mut out = Vec::new();
            const LIMIT: usize = 2 * 1024 * 1024;
            child
                .stdout
                .take()
                .ok_or(failure)?
                .take((LIMIT + 1) as u64)
                .read_to_end(&mut out)
                .await
                .map_err(|_| failure)?;
            if out.len() > LIMIT {
                return Err(Error::Format);
            }
            if !child.wait().await.is_ok_and(|s| s.success()) {
                return Err(failure);
            }
            Ok(out)
        })
        .await
        .map_err(|_| Error::Timeout)?
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_only_open_on_feishu() {
        assert!(
            authorization_link("  https://open.feishu.cn/page/launcher?user_code=TEST ").is_some()
        );
        assert!(authorization_link("https://accounts.feishu.cn/oauth?code=test").is_some());
        for line in [
            "https://accounts.feishu.cn.evil.example/?code=test",
            "https://evil@open.feishu.cn/?x",
            "https://open.feishu.cn@evil.example/?x",
            "http://open.feishu.cn/?x",
            "file:///tmp/test",
            "open https://open.feishu.cn/?x",
        ] {
            assert!(authorization_link(line).is_none());
        }
    }
}
