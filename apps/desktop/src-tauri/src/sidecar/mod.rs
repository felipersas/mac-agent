//! Lifecycle of the agent sidecar process: spawn, handshake, health, restart.
//!
//! The supervisor is independent of Tauri and of the real process so it can be
//! tested with a fake [`Spawner`] and paused time.

mod process;
mod supervisor;

pub use process::{CommandSpec, Greeting, ProcessSpawner, SidecarInput};
pub use supervisor::{Supervisor, SupervisorHandle, Timings};

use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

use crate::error::AppResult;

/// What the UI needs to reach the sidecar. Never persisted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint {
    pub base_url: String,
    pub token: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SidecarState {
    Starting,
    Ready,
    Restarting,
    Unavailable,
}

/// Messages a running sidecar reports to the supervisor.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SidecarEvent {
    Ready { port: u16 },
    Heartbeat,
    Exited,
}

/// A spawned sidecar. Dropping the handle must terminate the process.
pub struct SidecarHandle {
    pub events: mpsc::Receiver<SidecarEvent>,
    /// Kept alive for as long as the process should live.
    pub guard: Box<dyn Send>,
}

pub trait Spawner: Send + Sync + 'static {
    /// Starts a sidecar and hands it `token` and `allowed_origins` over stdin.
    fn spawn(&self, token: &str, allowed_origins: &[String]) -> AppResult<SidecarHandle>;
}

/// Receives state transitions; the real implementation emits a Tauri event.
pub trait StateSink: Send + Sync + 'static {
    fn state_changed(&self, state: SidecarState);
}

/// 32 random bytes, hex encoded.
pub fn generate_token() -> AppResult<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)
        .map_err(|e| crate::error::AppError::Internal(format!("random source failed: {e}")))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_are_64_hex_chars_and_unique() {
        let a = generate_token().unwrap_or_default();
        let b = generate_token().unwrap_or_default();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }
}
