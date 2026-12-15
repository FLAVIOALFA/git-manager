pub mod client;
pub mod config;
pub mod diff;

pub use client::{generate_commit_message, test_ai_connection};
pub use config::{AiConfig, AiConfigManager, AiConfigUpdate, AiConfigView};
pub use diff::collect_commit_diff_context;
