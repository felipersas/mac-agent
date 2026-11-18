use serde::Serialize;

/// Errors returned to the UI. Serialized as `{ kind, message }`.
#[derive(Debug, thiserror::Error, Serialize, specta::Type)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum AppError {
    #[error("the agent is not ready: {0}")]
    SidecarNotReady(String),
    #[error("failed to start the agent: {0}")]
    SidecarSpawn(String),
    #[error("metrics store error: {0}")]
    Store(String),
    #[error("credential store error: {0}")]
    Credentials(String),
    #[error("invalid request: {0}")]
    Invalid(String),
    #[error("internal error: {0}")]
    Internal(String),
}

pub type AppResult<T> = Result<T, AppError>;

impl From<crate::store::StoreError> for AppError {
    fn from(error: crate::store::StoreError) -> Self {
        Self::Store(error.to_string())
    }
}
