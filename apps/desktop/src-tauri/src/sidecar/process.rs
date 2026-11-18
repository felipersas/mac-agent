//! Real sidecar process: stdin/stdout JSON-lines control channel.

use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;

use serde::Deserialize;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::{Mutex, mpsc};

use super::{SidecarEvent, SidecarHandle, Spawner};
use crate::error::{AppError, AppResult};

/// How to launch the sidecar executable.
#[derive(Debug, Clone)]
pub struct CommandSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
}

pub struct ProcessSpawner {
    spec: CommandSpec,
}

impl ProcessSpawner {
    pub fn new(spec: CommandSpec) -> Self {
        Self { spec }
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum SidecarLine {
    Ready { port: u16 },
    Heartbeat,
}

/// Holds the child and its stdin. Dropping it kills the process (kill_on_drop)
/// and closes stdin, on which the sidecar exits by itself.
struct ProcessGuard {
    _child: Child,
    _stdin: Arc<Mutex<ChildStdin>>,
}

fn init_line(token: &str, allowed_origins: &[String]) -> String {
    let message = serde_json::json!({
        "type": "init",
        "token": token,
        "allowedOrigins": allowed_origins,
    });
    format!("{message}\n")
}

impl Spawner for ProcessSpawner {
    fn spawn(&self, token: &str, allowed_origins: &[String]) -> AppResult<SidecarHandle> {
        let mut command = Command::new(&self.spec.program);
        command
            .args(&self.spec.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .kill_on_drop(true);
        if let Some(cwd) = &self.spec.cwd {
            command.current_dir(cwd);
        }
        let mut child = command
            .spawn()
            .map_err(|e| AppError::SidecarSpawn(format!("{}: {e}", self.spec.program.display())))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| AppError::SidecarSpawn("stdin unavailable".into()))?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| AppError::SidecarSpawn("stdout unavailable".into()))?;

        let (tx, rx) = mpsc::channel(16);
        let init = init_line(token, allowed_origins);

        // The token travels over stdin only: never argv, never the environment.
        let stdin = Arc::new(Mutex::new(stdin));
        let writer = Arc::clone(&stdin);
        tokio::spawn(async move {
            let mut stdin = writer.lock().await;
            if stdin.write_all(init.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                tracing::warn!("failed to send init to sidecar");
            }
        });

        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let event = match serde_json::from_str::<SidecarLine>(&line) {
                    Ok(SidecarLine::Ready { port }) => SidecarEvent::Ready { port },
                    Ok(SidecarLine::Heartbeat) => SidecarEvent::Heartbeat,
                    Err(_) => {
                        tracing::warn!(%line, "ignoring unexpected sidecar stdout line");
                        continue;
                    }
                };
                if tx.send(event).await.is_err() {
                    return;
                }
            }
            // stdout closed: the process is gone or going.
            let _ = tx.send(SidecarEvent::Exited).await;
        });

        Ok(SidecarHandle {
            events: rx,
            guard: Box::new(ProcessGuard {
                _child: child,
                _stdin: stdin,
            }),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn stub(script: &str) -> ProcessSpawner {
        ProcessSpawner::new(CommandSpec {
            program: PathBuf::from("/bin/sh"),
            args: vec!["-c".into(), script.into()],
            cwd: None,
        })
    }

    async fn next(handle: &mut SidecarHandle) -> Option<SidecarEvent> {
        tokio::time::timeout(Duration::from_secs(5), handle.events.recv())
            .await
            .ok()
            .flatten()
    }

    #[tokio::test]
    async fn sends_init_over_stdin_and_parses_ready() {
        // The stub only answers ready if the init line carries the token.
        let script = r#"read line; case "$line" in *'"token":"tok-123"'*) echo '{"type":"ready","port":4242}';; esac; cat >/dev/null"#;
        let mut handle = stub(script)
            .spawn("tok-123", &["tauri://localhost".to_string()])
            .unwrap_or_else(|e| panic!("spawn failed: {e}"));
        assert_eq!(
            next(&mut handle).await,
            Some(SidecarEvent::Ready { port: 4242 })
        );
    }

    #[tokio::test]
    async fn reports_exit_when_the_process_ends() {
        let mut handle = stub("read line; exit 3")
            .spawn("tok", &[])
            .unwrap_or_else(|e| panic!("spawn failed: {e}"));
        assert_eq!(next(&mut handle).await, Some(SidecarEvent::Exited));
    }

    #[tokio::test]
    async fn ignores_unexpected_stdout_lines() {
        let script = r#"read line; echo 'not json'; echo '{"type":"heartbeat"}'; cat >/dev/null"#;
        let mut handle = stub(script)
            .spawn("tok", &[])
            .unwrap_or_else(|e| panic!("spawn failed: {e}"));
        assert_eq!(next(&mut handle).await, Some(SidecarEvent::Heartbeat));
    }

    #[tokio::test]
    async fn dropping_the_handle_terminates_the_process() {
        // The stub exits only when stdin closes, then reports via a marker file.
        let marker = std::env::temp_dir().join(format!("mac-agent-stub-{}", std::process::id()));
        let _ = std::fs::remove_file(&marker);
        let script = format!(
            r#"read line; echo '{{"type":"ready","port":1}}'; cat >/dev/null; touch '{}'"#,
            marker.display()
        );
        let mut handle = stub(&script)
            .spawn("tok", &[])
            .unwrap_or_else(|e| panic!("spawn failed: {e}"));
        assert_eq!(
            next(&mut handle).await,
            Some(SidecarEvent::Ready { port: 1 })
        );
        let mut events = handle.events;
        drop(handle.guard);
        // Either stdin EOF or the kill ends the process; stdout then closes.
        let ended = tokio::time::timeout(Duration::from_secs(5), async {
            while let Some(event) = events.recv().await {
                if event == SidecarEvent::Exited {
                    return true;
                }
            }
            true
        })
        .await;
        assert_eq!(ended, Ok(true));
        let _ = std::fs::remove_file(&marker);
    }

    #[tokio::test]
    async fn missing_program_is_a_spawn_error() {
        let spawner = ProcessSpawner::new(CommandSpec {
            program: PathBuf::from("/nonexistent/mac-agent-sidecar"),
            args: vec![],
            cwd: None,
        });
        assert!(matches!(
            spawner.spawn("tok", &[]),
            Err(AppError::SidecarSpawn(_))
        ));
    }
}
