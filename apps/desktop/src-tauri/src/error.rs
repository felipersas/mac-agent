use serde::Serialize;

/// Errors returned to the UI. Serialized as `{ kind, message }`.
#[derive(Debug, thiserror::Error, Serialize, specta::Type)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum AppError {
    #[error("the agent is not ready: {0}")]
    SidecarNotReady(String),
    #[error("failed to start the agent: {0}")]
    SidecarSpawn(String),
    #[error("internal error: {0}")]
    Internal(String),
}

pub type AppResult<T> = Result<T, AppError>;
