mod common;

use std::fs;

use common::TempRepo;
use kraken_lib::git::conflicts::{
    abort_active_merge, complete_active_merge, current_conflict_state, get_conflict_file_detail,
    resolve_conflict_file,
};
use kraken_lib::git::merge::{MergeOutcome, merge_branches};
use kraken_lib::git::pr::discover_pr_templates;
use kraken_lib::git::refs::head_state;
use kraken_lib::git::run_git;
use kraken_lib::git::stage::{
    commit_changes, stage_file, unstage_file, working_file_diff, working_tree_detail,
};

fn commit_files(repo: &TempRepo, msg: &str, files: &[(&str, &str)]) {
    for (name, content) in files {
        let p = repo.path().join(name);
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(&p, content).unwrap();
        repo.git(&["add", name]);
    }
    repo.git(&["-c", "commit.gpgsign=false", "commit", "-q", "-m", msg]);
}

#[test]
fn staging_diff_and_commit_flow() {
    let repo = TempRepo::new();
    commit_files(&repo, "init", &[("a.txt", "hello\n")]);

    // Modify tracked + add untracked
    fs::write(repo.path().join("a.txt"), "hello\nworld\n").unwrap();
    fs::write(repo.path().join("new.txt"), "brand new\n").unwrap();

    let detail = working_tree_detail(repo.path()).unwrap();
    assert_eq!(detail.unstaged.len(), 2);
    assert_eq!(detail.staged.len(), 0);

    // Untracked diff produces synthetic + lines
    let diff = working_file_diff(repo.path(), "new.txt", false, true).unwrap();
    assert!(!diff.binary);
    assert!(diff.text.contains("+brand new"));

    // Stage one file
    stage_file(repo.path(), "a.txt").unwrap();
    let detail2 = working_tree_detail(repo.path()).unwrap();
    assert_eq!(detail2.staged.len(), 1);
    assert_eq!(detail2.staged[0].path, "a.txt");
    assert_eq!(detail2.unstaged.len(), 1);

    // Unstage it
    unstage_file(repo.path(), "a.txt").unwrap();
    let detail3 = working_tree_detail(repo.path()).unwrap();
    assert_eq!(detail3.staged.len(), 0);

    // Stage and commit
    stage_file(repo.path(), "a.txt").unwrap();
    let sha = commit_changes(repo.path(), "update a", "more details", false).unwrap();
    assert_eq!(sha.len(), 40);
}

#[test]
fn non_head_merge_succeeds_without_touching_current_branch_or_wip() {
    let repo = TempRepo::new();
    commit_files(&repo, "base", &[("base.txt", "base\n")]);
    let default_branch = head_state(repo.path()).unwrap().branch.unwrap();

    // Create feature branch with a non-conflicting file
    repo.git(&["checkout", "-b", "feature/a"]);
    commit_files(&repo, "feat a", &[("feat_a.txt", "from feature a\n")]);

    // Create third branch `work/wip` and leave uncommitted WIP files on it!
    repo.git(&["checkout", "-b", "work/wip", &default_branch]);
    fs::write(repo.path().join("wip.txt"), "do not touch me\n").unwrap();

    // Drag & drop merge `feature/a` into `main`/`master` while sitting on `work/wip`!
    let (outcome, session) = merge_branches(repo.path(), "feature/a", &default_branch).unwrap();
    assert!(session.is_none());
    match outcome {
        MergeOutcome::Merged { target_branch, used_worktree, .. } => {
            assert_eq!(target_branch, default_branch);
            assert!(used_worktree);
        }
        other => panic!("expected Merged, got {other:?}"),
    }

    // Current branch is still `work/wip` and wip.txt is untouched!
    assert_eq!(head_state(repo.path()).unwrap().branch.as_deref(), Some("work/wip"));
    assert_eq!(fs::read_to_string(repo.path().join("wip.txt")).unwrap(), "do not touch me\n");

    // Target branch now contains feat_a.txt!
    let content = run_git(repo.path(), &["show", &format!("{default_branch}:feat_a.txt")]).unwrap();
    assert_eq!(content, "from feature a\n");
}

#[test]
fn non_head_merge_with_conflicts_resolves_and_completes_in_worktree() {
    let repo = TempRepo::new();
    commit_files(&repo, "base", &[("shared.txt", "line1\noriginal\nline3\n")]);
    let default_branch = head_state(repo.path()).unwrap().branch.unwrap();

    // Branch A edits shared.txt
    repo.git(&["checkout", "-b", "branch-a"]);
    commit_files(&repo, "edit a", &[("shared.txt", "line1\nfrom A\nline3\n")]);

    // Default branch also edits shared.txt differently
    repo.git(&["checkout", &default_branch]);
    commit_files(&repo, "edit main", &[("shared.txt", "line1\nfrom MAIN\nline3\n")]);

    // Switch to a third branch with dirty WIP
    repo.git(&["checkout", "-b", "other-wip"]);
    fs::write(repo.path().join("dirty.txt"), "my wip\n").unwrap();

    // Merge branch-a into default_branch without checking out default_branch
    let (outcome, session) = merge_branches(repo.path(), "branch-a", &default_branch).unwrap();
    let session = session.expect("expected isolated worktree session");
    match outcome {
        MergeOutcome::Conflicts { files, used_worktree, .. } => {
            assert!(used_worktree);
            assert_eq!(files, vec!["shared.txt".to_string()]);
        }
        other => panic!("expected Conflicts, got {other:?}"),
    }

    // Inspect conflict state & 3-way detail
    let state = current_conflict_state(repo.path(), Some(&session), &["shared.txt".into()]).unwrap();
    assert!(state.active);
    assert!(state.used_worktree);
    assert_eq!(state.files.len(), 1);
    assert!(!state.files[0].resolved);

    let detail = get_conflict_file_detail(&session.worktree_path, "shared.txt").unwrap();
    assert_eq!(detail.conflict_count, 1);
    assert!(detail.ours_text.contains("from MAIN"));
    assert!(detail.theirs_text.contains("from A"));

    // Resolve and complete
    resolve_conflict_file(&session.worktree_path, "shared.txt", "line1\nfrom MAIN + A\nline3\n").unwrap();
    let state_after = current_conflict_state(repo.path(), Some(&session), &["shared.txt".into()]).unwrap();
    assert!(state_after.files[0].resolved);

    let merged_sha = complete_active_merge(repo.path(), Some(session), None).unwrap();
    assert_eq!(merged_sha.len(), 40);

    // Current branch & WIP are STILL untouched!
    assert_eq!(head_state(repo.path()).unwrap().branch.as_deref(), Some("other-wip"));
    assert_eq!(fs::read_to_string(repo.path().join("dirty.txt")).unwrap(), "my wip\n");

    // Target branch has the resolved file!
    let resolved = run_git(repo.path(), &["show", &format!("{default_branch}:shared.txt")]).unwrap();
    assert_eq!(resolved, "line1\nfrom MAIN + A\nline3\n");
}

#[test]
fn non_head_merge_abort_cleans_up_worktree() {
    let repo = TempRepo::new();
    commit_files(&repo, "base", &[("x.txt", "1\n")]);
    let default_branch = head_state(repo.path()).unwrap().branch.unwrap();
    repo.git(&["checkout", "-b", "b1"]);
    commit_files(&repo, "b1", &[("x.txt", "from b1\n")]);
    repo.git(&["checkout", &default_branch]);
    commit_files(&repo, "m", &[("x.txt", "from main\n")]);
    repo.git(&["checkout", "-b", "stay"]);

    let (_outcome, session) = merge_branches(repo.path(), "b1", &default_branch).unwrap();
    let session = session.expect("worktree session");
    let wt_path = session.worktree_path.clone();
    assert!(wt_path.exists());

    abort_active_merge(repo.path(), Some(session)).unwrap();
    assert!(!wt_path.exists());
}

#[test]
fn discovers_github_pr_template() {
    let repo = TempRepo::new();
    let gh_dir = repo.path().join(".github");
    fs::create_dir_all(&gh_dir).unwrap();
    fs::write(gh_dir.join("pull_request_template.md"), "## Describe your changes\n").unwrap();

    let templates = discover_pr_templates(repo.path());
    assert_eq!(templates.len(), 1);
    assert_eq!(templates[0].name, "pull_request_template.md");
    assert!(templates[0].content.contains("Describe your changes"));
}
