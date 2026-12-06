//! Real Git in a temporary repository: the commit from the Changes tab takes only the chosen files, runs the repository's own
//! hook, and leaves what else the person had staged alone. No shell, no network, no live conversations.
use faber_engine_projects::changes::{pending, save};
use faber_engine_projects::project::copy::WorkCopy;
use faber_engine_projects::project::git::{Executor, Invocation, Process, native_path};
use std::path::Path;
use std::time::{Duration, Instant};

fn git(exec: &mut Process, folder: &Path, args: &[&str]) -> String {
    let call = Invocation::new(folder, args).before(Instant::now() + Duration::from_secs(10));
    let out = exec.execute_bounded(&call, 64 * 1024).unwrap();
    assert!(out.success, "Git {args:?}: {}", String::from_utf8_lossy(&out.stdout));
    String::from_utf8_lossy(&out.stdout).trim().replace("\r\n", "\n")
}

/// The real runner waits for git on the engine's runtime, from a blocking thread, as the engine does.
#[test]
fn saves_only_the_chosen_files_after_the_repository_s_own_hook_and_never_the_other_staged_ones() {
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
    runtime.block_on(async { tokio::task::spawn_blocking(real_git_commit).await.unwrap() });
}

fn real_git_commit() {
    let temp = tempfile::tempdir().unwrap();
    let repo = temp.path().join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    let mut exec = Process::find().expect("Git must be installed to check the real commit");
    git(&mut exec, &repo, &["init", "--initial-branch=main"]);
    git(&mut exec, &repo, &["config", "user.name", "Faber test"]);
    git(&mut exec, &repo, &["config", "user.email", "test@example.invalid"]);
    std::fs::write(repo.join("base.txt"), "base\n").unwrap();
    git(&mut exec, &repo, &["add", "--", "base.txt"]);
    git(&mut exec, &repo, &["commit", "-m", "base"]);
    let copy = WorkCopy { path: native_path(&repo), branch: "main".into(), root: native_path(&repo), sub: String::new(), base: None };

    for name in ["a.txt", "b.txt", "c.txt", ".env"] {
        std::fs::write(repo.join(name), "new\n").unwrap();
    }
    // The person had already staged c.txt: a commit of a and b must leave it staged and out of the commit.
    git(&mut exec, &repo, &["add", "--", "c.txt"]);
    assert_eq!(pending(&mut exec, &copy).unwrap(), ["a.txt", "b.txt", "c.txt"], ".env is never offered");
    let choice = |names: &[&str]| names.iter().map(|n| (*n).to_string()).collect::<Vec<_>>();

    let hook = repo.join(".git/hooks/pre-commit");
    std::fs::write(&hook, "#!/bin/sh\necho 'lint says no' >&2\nexit 1\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let refused = save(&mut exec, &copy, &choice(&["a.txt", "b.txt"]), "feat: a and b").unwrap_err();
    assert!(refused.detail.contains("lint says no"), "the hook's own words come back: {refused:?}");
    assert_eq!(git(&mut exec, &repo, &["log", "-1", "--format=%s"]), "base", "a refused hook makes no commit");
    let after_refusal = git(&mut exec, &repo, &["status", "--porcelain=v1", "--untracked-files=all"]);
    assert!(
        after_refusal.contains("?? a.txt") && after_refusal.contains("?? b.txt") && after_refusal.contains("A  c.txt"),
        "{after_refusal}"
    );

    std::fs::remove_file(&hook).unwrap();
    let outside = save(&mut exec, &copy, &choice(&["base.txt"]), "feat: nothing").unwrap_err();
    assert_eq!(outside.key, "error.commit.changed", "a file the engine did not list is refused");
    let saved = save(&mut exec, &copy, &choice(&["b.txt", "a.txt"]), "feat: a and b\n\nBecause.").unwrap();
    assert_eq!(saved.files, 2);
    assert_eq!(git(&mut exec, &repo, &["log", "-1", "--format=%B"]), "feat: a and b\n\nBecause.");
    assert_eq!(git(&mut exec, &repo, &["show", "--name-only", "--format=", "HEAD"]), "a.txt\nb.txt");
    let status = git(&mut exec, &repo, &["status", "--porcelain=v1", "--untracked-files=all"]);
    assert!(status.contains("A  c.txt") && status.contains("?? .env") && !status.contains("a.txt"), "{status}");
    assert_eq!(pending(&mut exec, &copy).unwrap(), ["c.txt"], "committed files leave the list");
}
