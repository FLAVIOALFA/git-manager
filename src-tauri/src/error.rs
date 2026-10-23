use serde::Serialize;

#[derive(Debug, Serialize, thiserror::Error)]
#[serde(tag = "code", content = "detail")]
pub enum AppError {
    #[error("not a git repository")]
    NotARepo,
    #[error("git executable not found")]
    GitNotFound,
    #[error("git failed: {stderr}")]
    GitFailed { stderr: String },
}
