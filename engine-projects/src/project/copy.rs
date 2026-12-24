//! A project conversation's own copy (R201): a git worktree of the project's repository on a branch of its own,
//! `faber/<slug>`, made from the head the person has checked out when the conversation sends its first message. The
//! agent works there, so two conversations and the person's own checkout never touch the same files. Faber only makes
//! and removes copies; bringing the work back (a commit, a push, a pull request) is the agent's, and nothing merges by
//! itself.
//!
//! Every git call goes through the mission broker's runner ([`Invocation`], [`Executor`]): a fixed argv, no shell, no
//! hooks, no filters. A copy lives in Faber's data folder, `copies/<conversation id>`, so the project's own tools never
//! find a second checkout inside it, and the name says which conversation it belongs to without reading any record.
//!
//! A copy goes when its conversation is deleted, or when an idle sweep confirms its work is in the person's branch (or
//! that branch's upstream) and nothing is left that only the copy has. Uncommitted changes, files git ignores that nothing
//! rebuilds, or commits no other branch holds, are never deleted without the person saying so ([`unsaved`]).

use super::git::{Executor, Invocation, native_path, same_path, valid_oid};
use super::lease::real_path;
pub use crate::model::WorkCopy;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};

// A turn remaking a copy waits off the engine lock until its old branch has been retired.
static RETIRING: (Mutex<Vec<PathBuf>>, Condvar) = (Mutex::new(Vec::new()), Condvar::new());

/// The folder that holds every conversation's copy.
pub fn home(data: &Path) -> PathBuf {
    // Git does not take a verbatim path (the extended-length form), so the copy is always named in its ordinary form.
    PathBuf::from(native_path(data)).join("copies")
}

/// A conversation id that can name a folder: a UUID's letters, digits and dashes.
fn valid_conversation(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// The branch name for a conversation: `faber/` and up to four words of its first message, folded to plain ASCII, then
/// four characters of its id, so two conversations about the same thing never share a branch.
pub fn branch_for(text: &str, id: &str) -> String {
    let fold = |c: char| match c {
        'á' | 'à' | 'â' | 'ã' | 'ä' | 'Á' | 'À' | 'Â' | 'Ã' | 'Ä' => 'a',
        'é' | 'è' | 'ê' | 'ë' | 'É' | 'È' | 'Ê' | 'Ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' | 'Í' | 'Ì' | 'Î' | 'Ï' => 'i',
        'ó' | 'ò' | 'ô' | 'õ' | 'ö' | 'Ó' | 'Ò' | 'Ô' | 'Õ' | 'Ö' => 'o',
        'ú' | 'ù' | 'û' | 'ü' | 'Ú' | 'Ù' | 'Û' | 'Ü' => 'u',
        'ç' | 'Ç' => 'c',
        'ñ' | 'Ñ' => 'n',
        'ß' => 's',
        c if c.is_ascii_alphanumeric() => c.to_ascii_lowercase(),
        _ => ' ',
    };
    let folded: String = text.chars().map(fold).collect();
    let mut words = String::new();
    for word in folded.split_whitespace().take(4) {
        // A long first word is cut; a later one that does not fit ends the name.
        if words.is_empty() {
            words.push_str(&word[..word.len().min(28)]);
        } else if words.len() + 1 + word.len() <= 28 {
            words.push('-');
            words.push_str(word);
        } else {
            break;
        }
    }
    let tag: String = id.chars().filter(char::is_ascii_alphanumeric).take(4).collect::<String>().to_ascii_lowercase();
    if words.is_empty() { format!("faber/work-{tag}") } else { format!("faber/{words}-{tag}") }
}

/// A branch Faber made for a conversation: `faber/` and lowercase letters, digits and dashes.
fn own_branch(branch: &str) -> bool {
    branch.strip_prefix("faber/").is_some_and(|rest| {
        !rest.is_empty() && rest.len() <= 64 && rest.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    })
}

/// Confirm the launch folder belongs to the attached worktree before considering a scoped sandbox grant.
pub fn sandbox_folder(data: &Path, id: &str, copy: &WorkCopy, cwd: &Path) -> Option<PathBuf> {
    let expected = home(data).join(id);
    if !valid_conversation(id) || !own_branch(&copy.branch) || copy.root.is_empty() || Path::new(&copy.path) != expected {
        return None;
    }
    let root = real_path(&expected).ok()?.canonicalize().ok()?;
    let folder = real_path(&copy.folder()).ok()?.canonicalize().ok()?;
    (folder.is_dir() && folder.starts_with(&root) && cwd.canonicalize().ok()? == folder).then_some(folder)
}

fn git(exec: &mut dyn Executor, cwd: &Path, args: &[&str]) -> Option<String> {
    let out = exec.execute(&Invocation::new(cwd, args)).ok()?;
    out.success.then(|| String::from_utf8_lossy(&out.stdout).trim_end_matches(['\r', '\n']).to_string())
}

/// The full id of the commit a build names (a crash line's `commit`: 7 to 40 hexadecimal digits) in the repository of `folder`,
/// or `None` when the text is not such a name or the repository has no such commit. The text is checked before git sees it.
pub fn resolve(exec: &mut dyn Executor, folder: &Path, name: &str) -> Option<String> {
    let hex = (7..=40).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_hexdigit());
    if !hex {
        return None;
    }
    // Hex text can also be a branch or tag name, which git prefers to an abbreviated id: only an id that begins with it counts.
    let name = name.to_ascii_lowercase();
    git(exec, folder, &["rev-parse", "--verify", "--quiet", &format!("{name}^{{commit}}")])
        .filter(|oid| valid_oid(oid) && oid.starts_with(&name))
}

/// The commit a copy is at now.
pub fn head(exec: &mut dyn Executor, copy: &Path) -> Option<String> {
    git(exec, copy, &["rev-parse", "--verify", "--quiet", "HEAD"]).filter(|oid| valid_oid(oid))
}

/// Makes the copy of conversation `id` for the project in `folder`, on `branch`, starting from `from` (another copy's
/// branch, for a conversation branched from it), else from `at` (a commit's full id, such as the build that crashed; one the
/// repository does not have is left out) or the head the person has checked out. A copy already in place for this
/// conversation is used as it is, and one removed earlier comes back at the same folder, so the CLI resumes its session.
/// `Ok(None)`: the folder is not in a git repository with a commit, and the conversation works in the folder itself.
pub fn make(
    exec: &mut dyn Executor,
    folder: &Path,
    data: &Path,
    id: &str,
    branch: &str,
    from: Option<&str>,
    at: Option<&str>,
) -> Result<Option<WorkCopy>, &'static str> {
    if !valid_conversation(id) || !own_branch(branch) || from.is_some_and(|b| !own_branch(b)) || at.is_some_and(|c| !valid_oid(c)) {
        return Err("error.copy.failed");
    }
    // Git for Windows cannot start in a long cwd, even with core.longpaths enabled.
    #[cfg(windows)]
    let cwd = {
        let mut cwd = folder;
        while native_path(cwd).encode_utf16().count() >= 260 {
            // Never cross into an outer repository when the repository itself has a long root.
            if cwd.join(".git").exists() {
                return Err("error.copy.failed");
            }
            cwd = cwd.parent().ok_or("error.copy.failed")?;
        }
        cwd
    };
    #[cfg(not(windows))]
    let cwd = folder;
    let Some(top) = git(exec, cwd, &["rev-parse", "--show-toplevel", "--show-prefix"]) else { return Ok(None) };
    let mut lines = top.lines();
    let root = lines.next().unwrap_or_default().trim().to_string();
    let prefix = lines.next().unwrap_or_default().trim();
    let suffix = folder.strip_prefix(cwd).map_err(|_| "error.copy.failed")?;
    let sub = format!("{prefix}{}", suffix.to_string_lossy().replace('\\', "/")).trim_end_matches('/').to_string();
    let Some(head) = git(exec, cwd, &["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]).filter(|h| valid_oid(h)) else {
        return Ok(None);
    };
    if root.is_empty() || sub.split('/').any(|part| part == ".." || part == ".git") {
        return Err("error.copy.failed");
    }
    // A folder the repository does not hold (an untracked folder inside a home folder kept in git) would be missing from
    // the copy: it works in the folder itself.
    if !sub.is_empty() && git(exec, cwd, &["rev-parse", "--verify", "--quiet", &format!("HEAD:{sub}")]).is_none() {
        return Ok(None);
    }
    let base = git(exec, cwd, &["symbolic-ref", "--quiet", "HEAD"]).filter(|r| r.starts_with("refs/heads/"));
    let path = home(data).join(id);
    {
        let (paths, changed) = &RETIRING;
        drop(changed.wait_while(paths.lock().unwrap(), |paths| paths.contains(&path)).unwrap());
    }
    let copy = WorkCopy { path: path.to_string_lossy().into_owned(), branch: branch.to_string(), root: root.clone(), sub, base };
    // No folder on the way may be a link: the copy is made, and later deleted, only inside Faber's own folder.
    real_path(&path).map_err(|_| "error.copy.failed")?;
    if path.exists() {
        // The same conversation's copy, already made: git must see it as a work tree of its own on this branch.
        let on = git(exec, &path, &["symbolic-ref", "--quiet", "HEAD"]);
        return if on.as_deref() == Some(&format!("refs/heads/{branch}")) { Ok(Some(copy)) } else { Err("error.copy.failed") };
    }
    std::fs::create_dir_all(home(data)).map_err(|_| "error.copy.failed")?;
    let target = copy.path.clone();
    let root = Path::new(&root);
    // A copy interrupted during retirement stays registered here until git forgets it; on a chosen drive it is still
    // locked under this same path, so it is let go first.
    if crate::storage::external_root_name(data) {
        let _ = git(exec, root, &["worktree", "unlock", "--", &target]);
    }
    let _ = git(exec, root, &["worktree", "prune"]);
    let exists = |exec: &mut dyn Executor, branch: &str| {
        git(exec, root, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{branch}")]).is_some()
    };
    // A copy on a chosen drive is locked: while that drive is away, making or removing another copy of the project must
    // not make git forget it (`git worktree prune` passes over locked copies).
    let add: &[&str] = if crate::storage::external_root_name(data) { &["worktree", "add", "--lock"] } else { &["worktree", "add"] };
    let made = if exists(exec, branch) {
        git(exec, root, &[add, &["--", target.as_str(), branch]].concat())
    } else {
        // A source branch removed since (its work merged) leaves the head the person has.
        let held =
            at.filter(|oid| git(exec, root, &["rev-parse", "--verify", "--quiet", &format!("{oid}^{{commit}}")]).as_deref() == Some(*oid));
        let start = from.filter(|from| exists(exec, from)).or(held).unwrap_or(&head);
        git(exec, root, &[add, &["-b", branch, "--", target.as_str(), start]].concat())
    };
    made.map(|_| Some(copy)).ok_or("error.copy.failed")
}

/// Whether everything `tip` holds is also on a ref other than `own`: another local branch or a remote one.
fn held(exec: &mut dyn Executor, root: &Path, tip: &str, own: &str) -> bool {
    git(exec, root, &["for-each-ref", "--contains", tip, "--format=%(refname)", "refs/heads/", "refs/remotes/"])
        .is_some_and(|holders| holders.lines().any(|r| !r.is_empty() && r != own))
}

/// What deleting a copy would lose, because it exists nowhere else.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Unsaved {
    /// Files changed or added and not committed.
    pub changed: Vec<String>,
    /// Files and folders git ignores (a folder ends in `/`) that nothing rebuilds and the project does not have.
    pub ignored: Vec<String>,
    /// Commits no other branch holds, or a question git could not answer.
    pub other: bool,
}

impl Unsaved {
    pub fn any(&self) -> bool {
        self.work() || !self.ignored.is_empty()
    }

    /// Work on the project itself, leaving out the files git ignores.
    pub fn work(&self) -> bool {
        self.other || !self.changed.is_empty()
    }

    /// Up to `limit` names for the question to the person: a changed file, then the ones git ignores (no other place ever
    /// listed them), then the other changed ones.
    pub fn names(mut self, limit: usize) -> Vec<String> {
        let rest = self.changed.split_off(self.changed.len().min(1));
        self.changed.into_iter().chain(self.ignored).chain(rest).take(limit).collect()
    }
}

/// What only the copy holds: its files ([`only_here`]), and commits that no other branch, local or remote, holds, on its
/// branch or wherever its HEAD is now (the agent may have detached it or moved to a branch of its own). A question git
/// cannot answer counts as unsaved.
pub fn unsaved(exec: &mut dyn Executor, copy: &WorkCopy) -> Unsaved {
    let (path, root) = (Path::new(&copy.path), Path::new(&copy.root));
    let mut found = Unsaved::default();
    let mut head = None;
    if path.is_dir() {
        let files = only_here(exec, copy);
        head = git(exec, path, &["rev-parse", "--verify", "--quiet", "HEAD"]);
        found.other = files.is_none() || head.is_none();
        (found.changed, found.ignored) = files.unwrap_or_default();
    }
    let own = format!("refs/heads/{}", copy.branch);
    let tip = git(exec, root, &["rev-parse", "--verify", "--quiet", &own]);
    // No branch and no copy: nothing was committed that could be lost, unless the repository itself cannot be read.
    found.other |= tip.is_none() && !root.is_dir();
    let mut tips: Vec<String> = head.into_iter().chain(tip).collect();
    tips.dedup();
    found.other = found.other || !tips.iter().all(|tip| held(exec, root, tip, &own));
    found
}

/// The copy's files that exist nowhere else: the ones changed or added, then the ones git ignores, without what a build
/// makes again and without a file the project has byte for byte. `None` when git does not answer. The switches are said in
/// full because the repository's own settings can hide new files and submodule changes.
fn only_here(exec: &mut dyn Executor, copy: &WorkCopy) -> Option<(Vec<String>, Vec<String>)> {
    let path = Path::new(&copy.path);
    let status = ["status", "--porcelain", "-z", "--untracked-files=all", "--ignored=matching", "--ignore-submodules=none"];
    let list = git(exec, path, &status)?;
    let (mut changed, mut ignored) = (vec![], vec![]);
    let mut entries = list.split('\0').filter(|entry| !entry.is_empty());
    while let Some(entry) = entries.next() {
        let (Some(state), Some(name)) = (entry.get(..2), entry.get(3..)) else { return None };
        if state != "!!" {
            changed.push(name.to_string());
            // A rename's old name follows as an entry of its own.
            if state.contains(['R', 'C']) {
                entries.next();
            }
        } else if !rebuilt(name) && !same_file(&path.join(name), &Path::new(&copy.root).join(name)) {
            ignored.push(name.to_string());
        }
    }
    Some((changed, ignored))
}

/// Whether an ignored entry is a folder a build makes again, one a cleanup set aside, or Faber's own logs and scratch.
fn rebuilt(entry: &str) -> bool {
    let mut parts: Vec<&str> = entry.split('/').collect();
    // What follows the last slash: a file's own name, or nothing for a folder.
    let folder = parts.pop() == Some("");
    // Faber's own sit in the project's folder, which may be inside the repository.
    let whole = format!("/{entry}");
    ["/.faber/verify/", "/.faber/tmp/"].iter().any(|own| whole.contains(own))
        || folder && parts.last().is_some_and(|name| BUILD_FOLDERS.contains(name))
        // Python's cache is often ignored file by file (`*.pyc`).
        || parts.iter().any(|name| *name == "__pycache__" || name.strip_prefix(CLEANED).is_some_and(|name| BUILD_FOLDERS.contains(&name)))
}

/// Whether both are plain files with the same bytes. One that cannot be read is not the same.
pub fn same_file(a: &Path, b: &Path) -> bool {
    use std::io::Read;
    let size = |path: &Path| std::fs::symlink_metadata(path).ok().filter(|meta| meta.is_file()).map(|meta| meta.len());
    if size(a).is_none() || size(a) != size(b) {
        return false;
    }
    let same = || -> std::io::Result<bool> {
        let (mut a, mut b) = (std::fs::File::open(a)?, std::fs::File::open(b)?);
        let (mut left, mut right) = (vec![0; 64 * 1024], vec![0; 64 * 1024]);
        loop {
            let read = a.read(&mut left)?;
            b.read_exact(&mut right[..read])?;
            if read == 0 || left[..read] != right[..read] {
                return Ok(read == 0);
            }
        }
    };
    same().unwrap_or(false)
}

/// The build folder names a cleanup reclaims, at a copy's top or beside a manifest one or two folders down.
const BUILD_FOLDERS: [&str; 5] = ["target", "node_modules", ".next", "dist", "__pycache__"];
/// What a cleanup puts before a build folder's name while it deletes it.
const CLEANED: &str = ".faber-clean-";

/// How long a stopped copy keeps its build folders while nothing presses for room.
pub const BUILD_KEEP: std::time::Duration = std::time::Duration::from_secs(7 * 24 * 60 * 60);

/// Reclaims only ignored, untracked build folders in a copy stopped for [`BUILD_KEEP`]. Returns freed bytes and entries
/// inspected.
pub fn cleanup(
    exec: &mut dyn Executor,
    data: &Path,
    id: &str,
    copy: &WorkCopy,
    idle: std::time::Duration,
    running: bool,
    while_idle: impl FnMut(&mut dyn FnMut()),
) -> (u64, u64) {
    cleanup_after(exec, data, id, copy, idle, BUILD_KEEP, running, while_idle)
}

/// Whether a build folder cleanup could find anything in the copy at `path`: one of [`BUILD_FOLDERS`] at its top or one
/// or two folders down. A few folder reads and no git, so a copy already cleaned costs a sweep nothing more.
fn has_build_folder(path: &Path) -> bool {
    let mut level = vec![path.to_path_buf()];
    for _ in 0..3 {
        let mut next = vec![];
        for dir in level {
            let Ok(entries) = std::fs::read_dir(&dir) else { continue };
            for entry in entries.flatten() {
                let name = entry.file_name();
                // Windows and macOS find `Target` as `target`, and so does the cleanup: a name in any case counts.
                if BUILD_FOLDERS.iter().any(|b| name.to_str().is_some_and(|n| n.eq_ignore_ascii_case(b))) {
                    return true;
                }
                if name != ".git" && entry.file_type().is_ok_and(|t| t.is_dir()) {
                    next.push(entry.path());
                }
            }
        }
        level = next;
    }
    false
}

/// [`cleanup`] once the copy has been stopped for `wait`: shorter when the project's other copies, or the drive, need
/// the room (`crate::project::seed` makes a copy's first build cheap again).
#[allow(clippy::too_many_arguments)]
pub fn cleanup_after(
    exec: &mut dyn Executor,
    data: &Path,
    id: &str,
    copy: &WorkCopy,
    idle: std::time::Duration,
    wait: std::time::Duration,
    running: bool,
    mut while_idle: impl FnMut(&mut dyn FnMut()),
) -> (u64, u64) {
    if running || idle < wait {
        return (0, 0);
    }
    let path = home(data).join(id);
    if !valid_conversation(id) || !same_path(Path::new(&copy.path), &path) || !own_branch(&copy.branch) || !plain_path(&path) {
        return (0, 0);
    }
    if !has_build_folder(&path) {
        return (0, 0);
    }
    let Ok(root) = path.canonicalize() else { return (0, 0) };
    let Ok(source) = Path::new(&copy.root).canonicalize() else { return (0, 0) };
    if root == source || source.starts_with(&root) {
        return (0, 0);
    }
    let Some(tracked) = git(exec, &path, &["ls-files", "--cached", "-z"]) else { return (0, 0) };
    let files: Vec<_> = tracked.split('\0').filter(|p| !p.is_empty()).collect();
    let mut projects = vec![PathBuf::new()];
    for file in &files {
        let file = Path::new(file);
        if matches!(
            file.file_name().and_then(|n| n.to_str()),
            Some("Cargo.toml" | "package.json" | "pyproject.toml" | "setup.py" | "requirements.txt")
        ) && let Some(parent) = file.parent()
            && (1..=2).contains(&parent.components().count())
            && parent.components().all(|c| matches!(c, std::path::Component::Normal(_)))
            && !projects.iter().any(|p| p == parent)
        {
            projects.push(parent.to_path_buf());
        }
    }
    let (mut freed, mut inspected) = (0, 0);
    for project in projects {
        for name in BUILD_FOLDERS {
            let relative = project.join(name);
            let candidate = path.join(&relative);
            let relative = relative.to_string_lossy().replace('\\', "/");
            let prefix = format!("{relative}/");
            if files
                .iter()
                .any(|f| f.eq_ignore_ascii_case(&relative) || f.get(..prefix.len()).is_some_and(|p| p.eq_ignore_ascii_case(&prefix)))
                || safe_metadata(&candidate, &root).is_none_or(|m| !m.is_dir())
                || git(exec, &path, &["check-ignore", "--quiet", "--", &prefix]).is_none()
            {
                continue;
            }
            let trash = candidate.with_file_name(format!("{CLEANED}{name}"));
            let aside = trash.join(name);
            let mut moved = false;
            // The private scratch folder ignores itself, so a new reply cannot commit build output during deletion.
            while_idle(&mut || {
                if safe_metadata(&candidate, &root).is_some_and(|m| m.is_dir()) && std::fs::create_dir(&trash).is_ok() {
                    use std::io::Write;
                    if safe_metadata(&trash, &root).is_some()
                        && std::fs::OpenOptions::new()
                            .write(true)
                            .create_new(true)
                            .open(trash.join(".gitignore"))
                            .and_then(|mut file| file.write_all(b"*\n"))
                            .is_ok()
                    {
                        moved = std::fs::rename(&candidate, &aside).is_ok();
                    }
                    if !moved {
                        if safe_metadata(&trash.join(".gitignore"), &root).is_some_and(|m| m.is_file()) {
                            let _ = std::fs::remove_file(trash.join(".gitignore"));
                        }
                        if safe_metadata(&trash, &root).is_some_and(|m| m.is_dir()) {
                            let _ = std::fs::remove_dir(&trash);
                        }
                    }
                }
            });
            if moved {
                freed += cleanup_entries(&aside, &root, &mut inspected);
                if std::fs::symlink_metadata(&aside).is_ok() {
                    // Skipped links and unreadable files stay ignored; never restore a partially cleaned build folder.
                    eprintln!("faber: copy {id} cleanup retained {}", aside.display());
                } else {
                    if safe_metadata(&trash.join(".gitignore"), &root).is_some_and(|m| m.is_file()) {
                        let _ = std::fs::remove_file(trash.join(".gitignore"));
                    }
                    if safe_metadata(&trash, &root).is_some_and(|m| m.is_dir()) {
                        let _ = std::fs::remove_dir(&trash);
                    }
                }
            }
        }
    }
    eprintln!("faber: copy {id} cleanup freed {freed} logical bytes, inspected {inspected} entries");
    (freed, inspected)
}

fn safe_metadata(path: &Path, root: &Path) -> Option<std::fs::Metadata> {
    if !plain_path(path) {
        return None;
    }
    let meta = std::fs::symlink_metadata(path).ok()?;
    let canonical = path.canonicalize().ok()?;
    (canonical != root && canonical.starts_with(root)).then_some(meta)
}

fn plain_path(path: &Path) -> bool {
    path.ancestors().all(|ancestor| {
        let Ok(meta) = std::fs::symlink_metadata(ancestor) else { return false };
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return false;
            }
        }
        !meta.file_type().is_symlink()
    })
}

fn cleanup_entries(path: &Path, root: &Path, inspected: &mut u64) -> u64 {
    *inspected += 1;
    let Some(meta) = safe_metadata(path, root) else { return 0 };
    let mut freed = 0;
    if meta.is_dir() {
        let Ok(children) = std::fs::read_dir(path) else { return 0 };
        for child in children {
            let Ok(child) = child else { return freed };
            freed += cleanup_entries(&child.path(), root, inspected);
        }
    } else if !meta.is_file() {
        return 0;
    }
    let Some(current) = safe_metadata(path, root) else { return freed };
    if current.is_dir() != meta.is_dir() {
        return freed;
    }
    if current.is_dir() {
        let _ = std::fs::remove_dir(path);
    } else if std::fs::remove_file(path).is_ok() {
        freed += current.len();
    }
    freed
}

/// The copy can go by itself: its HEAD is still on its own branch, every file that branch changed is the same in the person's
/// branch (or its upstream) as on the branch, and no file exists only here ([`only_here`]). That holds after a merge, a
/// fast-forward and a squash alike; a branch the person's side changed further since is not merged by this measure, and
/// stays.
pub fn merged(exec: &mut dyn Executor, copy: &WorkCopy) -> bool {
    let path = Path::new(&copy.path);
    if !path.is_dir() {
        return false;
    }
    let own = format!("refs/heads/{}", copy.branch);
    if git(exec, path, &["symbolic-ref", "--quiet", "HEAD"]).as_deref() != Some(own.as_str()) {
        return false;
    }
    let (root, Some(base)) = (Path::new(&copy.root), copy.base.as_deref()) else { return false };
    let Some(tip) = git(exec, root, &["rev-parse", "--verify", "--quiet", &format!("refs/heads/{}", copy.branch)]) else { return false };
    let upstream = git(exec, root, &["for-each-ref", "--format=%(upstream)", base]).filter(|u| !u.is_empty());
    let landed = [Some(base.to_string()), upstream].into_iter().flatten().any(|target| {
        if git(exec, root, &["merge-base", "--is-ancestor", &tip, &target]).is_some() {
            return true;
        }
        let Some(fork) = git(exec, root, &["merge-base", &tip, &target]) else { return false };
        let Some(names) = git(exec, root, &["diff", "--name-only", "-z", "--no-renames", &fork, &tip]) else { return false };
        let files: Vec<&str> = names.split('\0').filter(|n| !n.is_empty()).collect();
        if files.len() > 200 {
            return false;
        }
        let mut args = vec!["diff", "--quiet", "--no-renames", &target, &tip, "--"];
        args.extend(files);
        git(exec, root, &args).is_some()
    });
    // Last, since it walks the whole copy: a sweep asks this of every idle copy, and most have not landed.
    landed && only_here(exec, copy).is_some_and(|(changed, ignored)| changed.is_empty() && ignored.is_empty())
}

/// Removes conversation `id`'s copy and its branch. Only the folder `copies/<id>` of Faber's own data folder is ever
/// deleted, whatever the record says; links on the way stop it. Callers decide first that nothing unsaved is lost. That
/// decision is written beside the copy until the removal ends: git lets go of a folder before deleting it, so one a program
/// still uses would be left with nothing that says whose it was ([`accepted`]).
pub fn remove(exec: &mut dyn Executor, data: &Path, id: &str, copy: &WorkCopy) -> Result<(), &'static str> {
    let path = home(data).join(id);
    if !valid_conversation(id) || !same_path(Path::new(&copy.path), &path) || !own_branch(&copy.branch) {
        return Err("error.copy.failed");
    }
    real_path(&path).map_err(|_| "error.copy.failed")?;
    let note = removing(data, id);
    if let Ok(record) = serde_json::to_vec(copy) {
        let _ = std::fs::write(&note, record);
    }
    let root = Path::new(&copy.root);
    let target = copy.path.clone();
    if crate::storage::external_root_name(data) && root.is_dir() {
        let _ = git(exec, root, &["worktree", "unlock", "--", &target]);
    }
    if path.exists() && root.is_dir() {
        let _ = git(exec, root, &["worktree", "remove", "--force", "--", &target]);
    }
    if path.exists() {
        // The repository is gone or git refused: the folder is Faber's own, and goes as files.
        std::fs::remove_dir_all(&path).map_err(|_| "error.copy.busy")?;
    }
    if root.is_dir() {
        let _ = git(exec, root, &["worktree", "prune"]);
        let _ = git(exec, root, &["branch", "-D", &copy.branch]);
    }
    let _ = std::fs::remove_file(note);
    Ok(())
}

/// Where a removal under way is written down: a name no conversation has.
fn removing(data: &Path, id: &str) -> PathBuf {
    home(data).join(format!("{REMOVING}{id}"))
}

const REMOVING: &str = ".removing-";

/// The copy of a removal that was accepted and did not end ([`remove`]), for the next sweep to finish.
pub fn accepted(data: &Path, id: &str) -> Option<WorkCopy> {
    let note = real_path(&removing(data, id)).ok()?;
    let copy: WorkCopy = serde_json::from_slice(&std::fs::read(note).ok()?).ok()?;
    // The data folder may have moved since.
    Some(WorkCopy { path: home(data).join(id).to_string_lossy().into_owned(), ..copy })
}

/// Where a copy goes while it is retired: a name no conversation has.
fn aside(data: &Path, id: &str) -> PathBuf {
    home(data).join(format!(".gone-{id}"))
}

/// Moves an idle copy away while the engine holds its lock. A new turn waits for the returned retirement to finish
/// before making the copy again. A folder a process still holds open cannot be renamed on Windows, and stays.
pub fn set_aside(data: &Path, id: &str, copy: &WorkCopy) -> Option<Retirement> {
    let (from, to) = (home(data).join(id), aside(data, id));
    if !valid_conversation(id) || !own_branch(&copy.branch) || to.exists() {
        return None;
    }
    real_path(&from).ok()?;
    real_path(&to).ok()?;
    // A record saved with other Windows casing still names this folder.
    if !same_path(Path::new(&copy.path), &from) {
        return None;
    }
    let mut paths = RETIRING.0.lock().unwrap();
    std::fs::rename(&from, &to).ok()?;
    paths.push(from.clone());
    Some(Retirement { from, gone: to, locked: crate::storage::external_root_name(data) })
}

pub struct Retirement {
    from: PathBuf,
    gone: PathBuf,
    /// Made on a chosen drive, so git holds it locked until it is let go here.
    locked: bool,
}

impl Retirement {
    /// Deletes the detached folder and its Git registration before a turn can recreate the copy.
    pub fn finish(self, exec: &mut dyn Executor, copy: &WorkCopy) -> Result<(), &'static str> {
        if !own_branch(&copy.branch) {
            return Err("error.copy.failed");
        }
        real_path(&self.gone).map_err(|_| "error.copy.failed")?;
        if self.gone.exists() {
            std::fs::remove_dir_all(&self.gone).map_err(|_| "error.copy.busy")?;
        }
        let root = Path::new(&copy.root);
        if root.is_dir() {
            if self.locked {
                let _ = git(exec, root, &["worktree", "unlock", "--", self.from.to_string_lossy().as_ref()]);
            }
            let _ = git(exec, root, &["worktree", "prune"]);
            let _ = git(exec, root, &["branch", "-D", &copy.branch]);
        }
        Ok(())
    }
}

impl Drop for Retirement {
    fn drop(&mut self) {
        RETIRING.0.lock().unwrap().retain(|path| *path != self.from);
        RETIRING.1.notify_all();
    }
}

/// The conversations that have a folder under `copies/`, or a removal to finish there, by id. A copy set aside by an
/// earlier sweep and never finished goes now: it was clean and merged then, and git forgets it at its repository's next
/// prune.
pub fn found(data: &Path, mut allowed: impl FnMut() -> bool) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(home(data)) else { return vec![] };
    let mut names = std::collections::BTreeSet::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            names.insert(name);
        } else if let Some(id) = name.strip_prefix(REMOVING) {
            names.insert(id.to_string());
        }
    }
    for id in names.iter().filter_map(|name| name.strip_prefix(".gone-")).filter(|id| valid_conversation(id)) {
        let gone = aside(data, id);
        if real_path(&gone).is_err() {
            continue;
        }
        if !allowed() {
            break;
        }
        let _ = std::fs::remove_dir_all(gone);
    }
    names.into_iter().filter(|id| valid_conversation(id)).collect()
}

/// What git says about a copy folder whose conversation is gone: its branch and its repository, enough to remove it.
pub fn orphan(exec: &mut dyn Executor, data: &Path, id: &str) -> Option<WorkCopy> {
    let path = home(data).join(id);
    let branch = git(exec, &path, &["symbolic-ref", "--quiet", "--short", "HEAD"]).filter(|b| own_branch(b))?;
    let common = git(exec, &path, &["rev-parse", "--path-format=absolute", "--git-common-dir"])?;
    let root = Path::new(&common).parent()?.to_string_lossy().into_owned();
    Some(WorkCopy { path: path.to_string_lossy().into_owned(), branch, root, sub: String::new(), base: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_build_folder_is_found_at_the_top_or_two_folders_down_in_any_case() {
        let dir = tempfile::tempdir().unwrap();
        let copy = dir.path();
        std::fs::write(copy.join("main.rs"), "").unwrap();
        assert!(!has_build_folder(copy), "no build folder");
        std::fs::create_dir_all(copy.join("Target/debug")).unwrap();
        assert!(has_build_folder(copy), "a folder named in another case is one a Windows or macOS cleanup reaches");
        std::fs::remove_dir_all(copy.join("Target")).unwrap();
        std::fs::create_dir_all(copy.join("apps/web/node_modules")).unwrap();
        assert!(has_build_folder(copy));
        std::fs::remove_dir_all(copy.join("apps")).unwrap();
        std::fs::create_dir_all(copy.join(".git/target")).unwrap();
        assert!(!has_build_folder(copy), "git's own folder is not looked into");
    }

    #[test]
    fn only_a_build_s_own_folder_counts_as_rebuilt() {
        for entry in ["dist/", "apps/web/node_modules/", "pkg/__pycache__/a.pyc", ".faber-clean-dist/a", "app/.faber/verify/1.log"] {
            assert!(rebuilt(entry), "{entry}");
        }
        // A file ignored by its own name (`*.mp4`) can sit in a folder that is called like a build's.
        for entry in ["dist/film.mp4", "marketing/target/clients.csv", "out/", ".env", "dist", ".faber-clean-up/a"] {
            assert!(!rebuilt(entry), "{entry}");
        }
    }

    #[test]
    fn a_copy_s_own_files_are_named_once_and_an_answer_cut_short_is_no_answer() {
        struct Says(&'static str);
        impl Executor for Says {
            fn execute(&mut self, _: &Invocation) -> Result<super::super::git::Output, super::super::git::GitError> {
                Ok(super::super::git::Output { success: true, stdout: self.0.into() })
            }
        }
        let copy = WorkCopy { path: "/c".into(), branch: "faber/x".into(), root: "/r".into(), sub: String::new(), base: None };
        let look = |text| only_here(&mut Says(text), &copy);
        let named = |names: &[&str]| names.iter().map(|name| name.to_string()).collect::<Vec<_>>();
        let list = "R  new name.txt\0old name.txt\0?? a b.txt\0!! .env\0!! node_modules/\0";
        assert_eq!(look(list), Some((named(&["new name.txt", "a b.txt"]), named(&[".env"]))));
        assert_eq!(look(""), Some((vec![], vec![])));
        assert_eq!(look("!!"), None);
    }

    #[test]
    fn a_branch_is_a_few_plain_words_of_the_first_message_and_a_piece_of_the_id() {
        let id = "3F2A9c1d-0000-4000-8000-000000000000";
        assert_eq!(branch_for("Fix the login page, please", id), "faber/fix-the-login-page-3f2a");
        assert_eq!(branch_for("Corrigir a função de busca", id), "faber/corrigir-a-funcao-de-3f2a");
        assert_eq!(branch_for("  ¿?¡! ", id), "faber/work-3f2a");
        assert_eq!(branch_for("supercalifragilisticexpialidocious and more", id), "faber/supercalifragilisticexpialid-3f2a");
        for text in ["a b c", "x/../y", "--force", "refs/heads/main", "名前"] {
            assert!(own_branch(&branch_for(text, id)), "{text}");
        }
        for bad in ["main", "faber/", "faber/A", "faber/a b", "faber/../x", "faber/a/b", "-faber/x"] {
            assert!(!own_branch(bad), "{bad}");
        }
    }

    #[test]
    fn the_agent_starts_in_the_project_folder_of_its_copy() {
        let copy =
            WorkCopy { path: "C:/d/copies/c1".into(), branch: "faber/x-c1".into(), root: "C:/r".into(), sub: "app/web".into(), base: None };
        assert_eq!(copy.folder(), PathBuf::from("C:/d/copies/c1").join("app").join("web"));
        assert_eq!(WorkCopy { sub: String::new(), ..copy }.folder(), PathBuf::from("C:/d/copies/c1"));
    }

    #[test]
    fn sandbox_scope_requires_the_attached_copy_and_its_actual_project_folder() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().canonicalize().unwrap().join("data");
        let path = home(&data).join("one");
        let copy = WorkCopy {
            path: path.to_str().unwrap().into(),
            branch: "faber/example-one".into(),
            root: temp.path().join("source").to_str().unwrap().into(),
            sub: "app/web".into(),
            base: None,
        };
        let folder = copy.folder();
        std::fs::create_dir_all(&folder).unwrap();
        let peer = home(&data).join("two");
        std::fs::create_dir_all(&peer).unwrap();
        assert_eq!(sandbox_folder(&data, "one", &copy, &folder), folder.canonicalize().ok());
        assert!(sandbox_folder(&data, "two", &copy, &folder).is_none());
        assert!(sandbox_folder(&data, "one", &copy, &path).is_none());
        assert!(sandbox_folder(&data, "one", &copy, &peer).is_none());
        let rebound = WorkCopy { path: peer.to_str().unwrap().into(), sub: String::new(), ..copy.clone() };
        assert!(sandbox_folder(&data, "one", &rebound, &peer).is_none());
        let escaped = WorkCopy { sub: "../two".into(), ..copy.clone() };
        assert!(sandbox_folder(&data, "one", &escaped, &peer).is_none());
        #[cfg(unix)]
        {
            let alias = path.join("alias");
            std::os::unix::fs::symlink(path.join("app"), &alias).unwrap();
            let linked = WorkCopy { sub: "alias/web".into(), ..copy.clone() };
            assert!(sandbox_folder(&data, "one", &linked, &folder).is_none());
        }
        let released = WorkCopy { branch: "main".into(), ..copy };
        assert!(sandbox_folder(&data, "one", &released, &folder).is_none());
    }

    /// Answers git by what it was asked, and keeps every call.
    #[derive(Default)]
    struct Scripted {
        has: Vec<String>,
        /// Names git resolves by something other than a commit id (a branch or a tag) to the commit they point at.
        named: Vec<(String, String)>,
        calls: Vec<Vec<String>>,
    }

    impl Executor for Scripted {
        fn execute(&mut self, call: &Invocation) -> Result<super::super::git::Output, super::super::git::GitError> {
            let mut args = call.args.as_slice();
            while args.first().is_some_and(|a| a == "-c") {
                args = &args[2..];
            }
            self.calls.push(args.to_vec());
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            let say = |text: &str| Ok(super::super::git::Output { success: true, stdout: text.as_bytes().to_vec() });
            let no = || Ok(super::super::git::Output { success: false, stdout: vec![] });
            match args.as_slice() {
                ["rev-parse", "--show-toplevel", "--show-prefix"] => say("/repo\n\n"),
                ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"] => say(&format!("{HEAD}\n")),
                ["rev-parse", "--verify", "--quiet", r] if r.ends_with("^{commit}") => {
                    let name = r.trim_end_matches("^{commit}");
                    let by_name = self.named.iter().find(|(n, _)| n == name).map(|(_, oid)| oid);
                    by_name.or_else(|| self.has.iter().find(|oid| oid.starts_with(name))).map_or_else(no, |oid| say(&format!("{oid}\n")))
                }
                ["symbolic-ref", "--quiet", "HEAD"] => say("refs/heads/main\n"),
                ["rev-parse", "--verify", "--quiet", r] if r.starts_with("refs/heads/") => no(),
                ["worktree", ..] => say(""),
                other => panic!("unexpected git command {other:?}"),
            }
        }
    }

    const HEAD: &str = "1111111111111111111111111111111111111111";
    const BUILD: &str = "abcdef0123456789abcdef0123456789abcdef01";

    #[test]
    fn a_build_commit_is_resolved_only_when_it_is_a_hash_the_repository_has() {
        let mut git = Scripted { has: vec![BUILD.into()], ..Scripted::default() };
        let repo = Path::new("/repo");
        assert_eq!(resolve(&mut git, repo, "abcdef012345").as_deref(), Some(BUILD));
        assert_eq!(resolve(&mut git, repo, BUILD).as_deref(), Some(BUILD));
        assert_eq!(resolve(&mut git, repo, "ABCDEF012345").as_deref(), Some(BUILD), "upper case is the same hash");
        assert_eq!(resolve(&mut git, repo, "0123456789ab"), None, "a hash this repository does not have");
        // A branch or tag named like a hash wins over the abbreviated id in git: what it points at is not the build.
        git.named.push(("deadbeef0123".into(), HEAD.into()));
        assert_eq!(resolve(&mut git, repo, "deadbeef0123"), None, "a name that resolves to a commit with another id");
        let asked = git.calls.len();
        for bad in ["", "unknown", "abc", "--upload-pack=x", "abcdef01234g", "abcdef012345 ", "HEAD", &"a".repeat(41), "-abcdef0123"] {
            assert_eq!(resolve(&mut git, repo, bad), None, "{bad:?}");
        }
        assert_eq!(git.calls.len(), asked, "text that is not a hash never reaches git");
    }

    #[test]
    fn a_copy_starts_at_the_commit_it_is_given_when_the_repository_has_it_and_refuses_what_is_not_a_hash() {
        let temp = tempfile::tempdir().unwrap();
        // The real path: macOS keeps temporary folders behind a link, and a copy is never made through one.
        let data = temp.path().canonicalize().unwrap();
        let id = "11111111-2222-3333-4444-555555555555";
        let start = |git: &mut Scripted, at: Option<&str>| {
            let made = make(git, Path::new("/repo"), &data, id, "faber/fix-1111", None, at);
            let add = git.calls.iter().find(|c| c.starts_with(&["worktree".to_string(), "add".to_string()])).cloned();
            (made.map(|m| m.is_some()), add.and_then(|c| c.last().cloned()))
        };
        assert_eq!(start(&mut Scripted { has: vec![BUILD.into()], ..Scripted::default() }, Some(BUILD)), (Ok(true), Some(BUILD.into())));
        let (made, added) = start(&mut Scripted::default(), Some(BUILD));
        assert_eq!((made, added), (Ok(true), Some(HEAD.into())), "a commit the repository lacks leaves the head");
        for bad in ["abcdef012345", "--detach", "HEAD", "zzzz"] {
            let mut git = Scripted::default();
            assert_eq!(make(&mut git, Path::new("/repo"), &data, id, "faber/fix-1111", None, Some(bad)), Err("error.copy.failed"));
            assert!(git.calls.is_empty(), "{bad}: nothing is asked of git");
        }
        assert_eq!(start(&mut Scripted::default(), None), (Ok(true), Some(HEAD.into())), "no commit: as before");
    }
}
