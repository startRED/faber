//! What a project conversation stands on: its separate copy (`copy`), the checks it runs (`checks`, `proof`), the git it
//! reads (`git`), the pull requests it follows (`remote`) and the budget of its unbounded turns (`budget`). The contracts
//! are in `docs/design/projects.md`.
//!
//! The records keep the fields a newer Faber wrote in `extra`, so an older build can read and rewrite them without dropping
//! anything.

pub use faber_engine_store::project_budget as budget;
pub mod checks;
pub mod copy;
pub mod git;
pub mod goals;
pub mod lease;
pub mod maintenance;
pub mod schedules;
pub mod workflows;
pub use faber_engine_store::project_memory as memory;
pub mod proof;
pub mod remote;
pub use faber_engine_store::project_rules as rules;
pub mod run_app;
pub mod seed;

use crate::model::Project;
pub use crate::model::{Extra, FolderNow, FolderState, ProcessId, valid_id};
use std::path::{Component, Path, PathBuf};

/// Checks a project folder with one metadata call, plus one for the volume root only when missing on a mounted-volume path.
/// Reads no directory contents or files.
pub fn folder_state(path: &Path) -> FolderState {
    folder_state_with(path, &mut |p| std::fs::metadata(p).map(|m| m.is_dir()))
}

fn folder_state_with(path: &Path, metadata: &mut impl FnMut(&Path) -> std::io::Result<bool>) -> FolderState {
    match metadata(path) {
        Ok(true) => FolderState::Present,
        Ok(false) => FolderState::Missing,
        Err(err) => classify_missing(path, &err, metadata),
    }
}

/// Whether `path` is in a git repository with a commit, told by names on the disk and without starting git. It answers what
/// `copy::make` will do for the project's home: elsewhere a conversation works in the folder itself.
/// shortcut: a folder its repository does not track also gets no copy, and only git knows that; ask it here if it matters.
pub fn in_repository(path: &Path) -> bool {
    let Some(git) = path.ancestors().map(|dir| dir.join(".git")).find(|git| git.exists()) else { return false };
    // A file leads to a repository kept elsewhere (a worktree, a submodule). A folder names a branch once it has a commit.
    git.is_file()
        || ["packed-refs", "reftable"].iter().any(|name| git.join(name).exists())
        || std::fs::read_dir(git.join("refs/heads")).is_ok_and(|mut heads| heads.next().is_some())
}

/// A project's folder as it is now, for the screen.
pub fn folder_now(path: &Path) -> FolderNow {
    let state = folder_state(path);
    (state, state.is_present() && in_repository(path))
}

/// Fills what the screen says about each project's folder from the folder itself and, when needed, its volume root.
pub fn with_folder_states(projects: Vec<Project>) -> Vec<Project> {
    let mut projects = with_folder_states_using(projects, &mut |p| std::fs::metadata(p).map(|m| m.is_dir()));
    for project in &mut projects {
        let state = project.state();
        project.set_folder_now((state, state.is_present() && in_repository(Path::new(&project.path))));
    }
    projects
}

fn with_folder_states_using(mut projects: Vec<Project>, metadata: &mut impl FnMut(&Path) -> std::io::Result<bool>) -> Vec<Project> {
    for project in &mut projects {
        let state = folder_state_with(Path::new(&project.path), metadata);
        project.set_state(state);
    }
    projects
}

fn classify_missing(path: &Path, err: &std::io::Error, metadata: &mut impl FnMut(&Path) -> std::io::Result<bool>) -> FolderState {
    if is_disconnected_os_error(err.raw_os_error()) {
        return FolderState::Disconnected;
    }
    if let Some(root) = volume_root(path) {
        if cfg!(windows) && err.raw_os_error() == Some(2) && path != root {
            return FolderState::Missing;
        }

        if !metadata(&root).unwrap_or(false) {
            return FolderState::Disconnected;
        }
    }
    FolderState::Missing
}

fn is_disconnected_os_error(code: Option<i32>) -> bool {
    let Some(code) = code else { return false };
    if cfg!(windows) {
        // ERROR_INVALID_DRIVE (15), ERROR_NOT_READY (21), ERROR_BAD_NETPATH (53), ERROR_DEV_NOT_EXIST (55),
        // ERROR_NETNAME_DELETED (64), ERROR_BAD_NET_NAME (67), ERROR_DEVICE_NOT_CONNECTED (1167),
        // ERROR_NO_NETWORK (1222), ERROR_NETWORK_UNREACHABLE (1231), ERROR_HOST_UNREACHABLE (1232).
        matches!(code, 15 | 21 | 53 | 55 | 64 | 67 | 1167 | 1222 | 1231 | 1232)
    } else {
        // EIO (5), ENXIO (6), ENODEV (19), ENOTCONN (107), EHOSTDOWN (112), EHOSTUNREACH (113).
        matches!(code, 5 | 6 | 19 | 107 | 112 | 113)
    }
}

fn volume_root(path: &Path) -> Option<PathBuf> {
    if let Some(Component::Prefix(prefix)) = path.components().next() {
        let mut root = PathBuf::from(prefix.as_os_str());
        root.push(std::path::MAIN_SEPARATOR_STR);
        return Some(root);
    }
    let raw = path.to_string_lossy();
    let bytes = raw.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && matches!(bytes[2], b'/' | b'\\') {
        return Some(PathBuf::from(&raw[..3]));
    }
    let mut parts = path.components();
    if matches!(parts.next(), Some(Component::RootDir))
        && let Some(Component::Normal(mount)) = parts.next()
        && matches!(mount.to_str(), Some("Volumes" | "mnt" | "media"))
        && let Some(Component::Normal(volume)) = parts.next()
        && parts.next().is_some()
    {
        return Some(Path::new("/").join(mount).join(volume));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The project's home promises a separate copy only where `copy::make` gives one: in a repository with a commit.
    #[test]
    fn a_folder_has_a_repository_once_git_there_or_above_has_a_commit() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("site");
        let sub = root.join("app/web");
        std::fs::create_dir_all(&sub).unwrap();
        assert!(!in_repository(&sub), "no git anywhere");
        // As `git init` leaves it: every folder, no branch yet.
        std::fs::create_dir_all(root.join(".git/refs/heads")).unwrap();
        std::fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        assert_eq!(folder_now(&root), (FolderState::Present, false), "nothing saved yet, so nothing to copy");
        std::fs::write(root.join(".git/refs/heads/main"), "0123").unwrap();
        assert!(in_repository(&root) && in_repository(&sub), "the first commit names the branch, for every folder inside");
        // A clone keeps its branches in one file, and a worktree's `.git` is a file that leads to the repository.
        std::fs::remove_file(root.join(".git/refs/heads/main")).unwrap();
        std::fs::write(root.join(".git/packed-refs"), "").unwrap();
        assert!(in_repository(&root));
        let worktree = dir.path().join("worktree");
        std::fs::create_dir(&worktree).unwrap();
        std::fs::write(worktree.join(".git"), "gitdir: elsewhere").unwrap();
        assert!(in_repository(&worktree));
        assert_eq!(folder_now(&dir.path().join("gone")), (FolderState::Missing, false));
    }

    #[test]
    fn recovery_320_twenty_project_refresh_uses_twenty_metadata_calls_and_zero_content_reads() {
        let dir = tempfile::tempdir().unwrap();
        let mut projects = Vec::new();
        for i in 0..20 {
            let folder = dir.path().join(format!("p-{i}"));
            if i % 2 == 0 {
                std::fs::create_dir(&folder).unwrap();
            }
            projects.push(Project::new(format!("id-{i}"), format!("p-{i}"), folder.to_string_lossy().into_owned()));
        }
        let mut calls = 0;
        let checked = with_folder_states_using(projects, &mut |p| {
            calls += 1;
            std::fs::metadata(p).map(|m| m.is_dir())
        });

        assert_eq!(calls, 20, "one metadata check per project and zero content reads");
        for (i, p) in checked.iter().enumerate() {
            assert_eq!(p.state(), if i % 2 == 0 { FolderState::Present } else { FolderState::Missing });
        }
        if cfg!(windows) && !Path::new("Q:/").exists() {
            assert_eq!(folder_state(Path::new("Q:/missing-drive/project")), FolderState::Disconnected);
        }
        assert_eq!(
            classify_missing(Path::new("/Volumes/Unmounted/project"), &std::io::Error::from_raw_os_error(6), &mut |_| Ok(false)),
            FolderState::Disconnected
        );
    }
}
