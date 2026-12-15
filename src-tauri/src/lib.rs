pub mod ai;
pub mod commands;
pub mod error;
pub mod git;
pub mod graph;
pub mod providers;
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
            commands::get_diff,
            commands::get_working_detail,
            commands::get_working_diff,
            commands::stage_file,
            commands::stage_all,
            commands::unstage_file,
            commands::unstage_all,
            commands::discard_file,
            commands::apply_hunk,
            commands::discard_hunk,
            commands::commit_changes,
            commands::get_last_commit_message,
            commands::checkout_branch,
            commands::create_branch,
            commands::delete_branch,
            commands::rename_branch,
            commands::fetch_all,
            commands::pull_current,
            commands::pull_branch,
            commands::push_current,
            commands::list_stashes,
            commands::stash_save,
            commands::stash_pop,
            commands::stash_apply,
            commands::stash_drop,
            commands::reset_branch,
            commands::cherry_pick,
            commands::revert_commit,
            commands::create_tag,
            commands::delete_tag,
            commands::merge_branches,
            commands::rebase_branches,
            commands::get_conflict_state,
            commands::get_conflict_file,
            commands::resolve_conflict_file,
            commands::resolve_conflict_binary,
            commands::complete_merge,
            commands::abort_merge,
            commands::get_pr_context,
            commands::list_pull_requests,
            commands::create_pull_request,
            commands::save_provider_token,
            commands::list_providers,
            commands::list_accounts,
            commands::create_generic_account,
            commands::update_account_profile,
            commands::set_default_account,
            commands::remove_account,
            commands::list_ssh_keys,
            commands::get_repo_account,
            commands::set_repo_account,
            commands::sync_repo_account_to_git_config,
            commands::get_provider_preferences,
            commands::set_github_client_id,
            commands::set_clone_preferences,
            commands::connect_provider_pat,
            commands::connect_github_gh_cli,
            commands::start_github_device_flow,
            commands::poll_github_device_flow,
            commands::disconnect_provider,
            commands::list_provider_repos,
            commands::clone_repository,
            commands::open_external_url,
            commands::get_undo_state,
            commands::undo_action,
            commands::redo_action,
            commands::get_ai_config,
            commands::save_ai_config,
            commands::clear_ai_api_key,
            commands::test_ai_config,
            commands::generate_ai_commit_message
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
