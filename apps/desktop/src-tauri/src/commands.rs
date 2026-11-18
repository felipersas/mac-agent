//! Tauri commands and events. Types are exported to TypeScript by tauri-specta.

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::AppResult;
use crate::sidecar::{Endpoint, SidecarState, SupervisorHandle};

/// Emitted whenever the agent sidecar changes state.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type, tauri_specta::Event)]
#[serde(rename_all = "camelCase")]
pub struct SidecarStateChanged {
    pub state: SidecarState,
}

#[tauri::command]
#[specta::specta]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[tauri::command]
#[specta::specta]
pub fn get_sidecar_state(supervisor: State<'_, SupervisorHandle>) -> SidecarState {
    supervisor.state()
}

/// Address and per-launch token of the sidecar. Fails unless it is ready.
#[tauri::command]
#[specta::specta]
pub fn get_sidecar_endpoint(supervisor: State<'_, SupervisorHandle>) -> AppResult<Endpoint> {
    supervisor.endpoint()
}

/// Asks the supervisor to try again after it gave up.
#[tauri::command]
#[specta::specta]
pub fn retry_sidecar(supervisor: State<'_, SupervisorHandle>) {
    supervisor.retry();
}
