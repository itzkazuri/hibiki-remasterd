use serde::{Serialize, Serializer};

/// Error type shared by the Tauri commands. Serialized as a plain message so
/// the frontend can show it directly in an inline error banner.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("Failed to access user data: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("Failed to access file: {0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    InvalidInput(String),
    #[error("{0}")]
    NotFound(String),
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        crate::logging::warn("backend", format!("Request failed: {self}"));
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
