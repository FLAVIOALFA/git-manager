pub mod commands;
pub mod error;
pub mod git;
pub mod graph;
pub mod repo_store;

use error::AppError;
use std::path::Path;
use tauri::Manager;

#[tauri::command]
fn git_version() -> Result<String, AppError> {
    Ok(git::run_git(Path::new("."), &["--version"])?.trim().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let state = commands::build_state(app);
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            git_version,
            commands::open_repo,
            commands::list_recent_repos,
            commands::get_status,
            commands::get_refs,
            commands::get_head,
            commands::get_graph,
            commands::get_commit,
            commands::get_diff
        ])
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
