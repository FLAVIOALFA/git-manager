pub mod error;
pub mod git;
pub mod graph;

use error::AppError;
use std::path::Path;

#[tauri::command]
fn git_version() -> Result<String, AppError> {
    Ok(git::run_git(Path::new("."), &["--version"])?.trim().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![git_version])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_version_starts_with_git_version() {
        let v = git_version().expect("git should be installed");
        assert!(v.starts_with("git version"), "got: {v}");
    }
}
