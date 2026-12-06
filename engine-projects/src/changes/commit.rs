//! Saving chosen files as one local commit on the copy's own branch, for the person on the screen. Nothing the screen sends is
//! trusted: every path must be in the list of changed files computed here, and the message is only text for git.
use super::{LIST_BYTES, MAX_FILES, PATH_ARGS, REQUEST_TIME, Request, plain_file, safe};
use crate::project::copy::WorkCopy;
use crate::project::git::{Executor, GitError, Invocation};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::time::{Duration, Instant};

const MESSAGE_BYTES: usize = 8 * 1024;
/// A hook may run the project's tests; this is the longest a save waits for git.
const SAVE_TIME: Duration = Duration::from_secs(180);
const DIFF_BYTES: usize = 6 * 1024;
/// Putting the staging back after a failed save gets a limit of its own: the save's may be spent (a timeout) and git would be
/// killed before it started.
const UNSTAGE_TIME: Duration = Duration::from_secs(20);

/// Why a save did not happen: an `error.commit.*` key and, when git said something useful, its own last words.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused {
    pub key: &'static str,
    pub detail: String,
}
impl From<&'static str> for Refused {
    fn from(key: &'static str) -> Self {
        Self { key, detail: String::new() }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub commit: String,
    pub files: usize,
}

/// What the one cheap-model call that drafts a message may read: names and counts, a bounded piece of the diff and the
/// repository's last subjects. Only files that passed [`safe`] get here, so nothing the project keeps out of reach does.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DraftInput {
    pub stat: String,
    pub diff: String,
    pub recent: String,
}

/// The paths whose working copy differs from `HEAD`, as `git status` says it now, each with whether it is staged in part (staged
/// changes and others not staged). None when git could not say within its budget or the list does not fit, which refuses a
/// save rather than guessing.
fn changed(request: &mut Request<'_>, root: &Path) -> Option<BTreeMap<String, bool>> {
    let out = request.git(root, &["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"], 0, LIST_BYTES)?;
    if out.len() > LIST_BYTES {
        return None;
    }
    let mut found = BTreeMap::new();
    for record in out.split(|b| *b == 0).filter(|r| r.len() > 3) {
        let (code, path) = record.split_at(3);
        // Unmerged entries (a conflict in progress) are never offered: they are not a choice of files.
        if code.iter().take(2).any(|b| *b == b'U') || matches!(&code[..2], b"AA" | b"DD") {
            continue;
        }
        let Ok(path) = std::str::from_utf8(path) else { continue };
        if plain_file(root, path) {
            found.insert(path.to_string(), !matches!(code[0], b' ' | b'?' | b'!') && code[1] != b' ');
        }
    }
    Some(found)
}

/// The changed files the person may choose from, sorted. Fails with `error.commit.read` when git could not say within its budget
/// or the list does not fit: that is not an empty list, and the screen must not say "nothing to commit".
pub fn pending(exec: &mut dyn Executor, copy: &WorkCopy) -> Result<Vec<String>, &'static str> {
    let mut request = Request { exec, deadline: Instant::now() + REQUEST_TIME };
    changed(&mut request, Path::new(&copy.path)).map(|set| set.into_keys().collect()).ok_or("error.commit.read")
}

/// `paths` once each, every one in the changed list, and which of them are staged in part. A path the engine did not list is
/// refused whole: the list moved.
fn chosen(request: &mut Request<'_>, root: &Path, paths: &[String]) -> Result<(Vec<String>, Vec<String>), &'static str> {
    let wanted: BTreeSet<&String> = paths.iter().collect();
    if wanted.is_empty() || wanted.len() > MAX_FILES {
        return Err("error.commit.pick");
    }
    if wanted.iter().map(|p| p.len() + 1).sum::<usize>() > PATH_ARGS || wanted.iter().any(|p| !safe(p)) {
        return Err("error.commit.changed");
    }
    let now = changed(request, root).ok_or("error.commit.read")?;
    if wanted.iter().any(|p| !now.contains_key(p.as_str())) {
        return Err("error.commit.changed");
    }
    let partial = wanted.iter().filter(|p| now[p.as_str()]).map(|p| (*p).clone()).collect();
    Ok((wanted.into_iter().cloned().collect(), partial))
}

fn with_paths<'a>(head: &[&'a str], paths: &'a [String]) -> Vec<&'a str> {
    head.iter().copied().chain(["--"]).chain(paths.iter().map(String::as_str)).collect()
}

/// At most `limit` bytes of `bytes` as text (a cut character becomes a replacement mark), trimmed.
fn text_of(bytes: &[u8], limit: usize) -> String {
    String::from_utf8_lossy(&bytes[..bytes.len().min(limit)]).trim().to_string()
}

pub fn draft_input(exec: &mut dyn Executor, copy: &WorkCopy, paths: &[String]) -> Result<DraftInput, &'static str> {
    let mut request = Request { exec, deadline: Instant::now() + REQUEST_TIME };
    let root = Path::new(&copy.path);
    let (paths, _) = chosen(&mut request, root, paths)?;
    let stat = request
        .git(root, &with_paths(&["diff", "--numstat", "--no-renames", "--no-textconv", "--no-ext-diff", "HEAD"], &paths), 0, 16 * 1024)
        .map(|b| text_of(&b, 16 * 1024))
        .unwrap_or_default();
    // A new file is not in the diff of HEAD: its name still tells the drafter what is added.
    let known: BTreeSet<&str> = stat.lines().filter_map(|l| l.splitn(3, '\t').nth(2)).collect();
    let added: Vec<_> = paths.iter().filter(|p| !known.contains(p.as_str())).map(|p| format!("(new or untracked)\t{p}")).collect();
    let stat = [stat, added.join("\n")].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
    let diff = request
        .git(root, &with_paths(&["diff", "-U1", "--no-renames", "--no-textconv", "--no-ext-diff", "HEAD"], &paths), 0, DIFF_BYTES)
        .map(|b| text_of(&b, DIFF_BYTES))
        .unwrap_or_default();
    let recent = request.git(root, &["log", "-n", "8", "--format=%s"], 0, 2048).map(|b| text_of(&b, 2048)).unwrap_or_default();
    Ok(DraftInput { stat, diff, recent })
}

/// How git's own words say why a commit stopped: a key the screen explains, with the last of what git or a hook printed.
fn why_it_stopped(output: &[u8]) -> Refused {
    let text = String::from_utf8_lossy(output);
    let lower = text.to_lowercase();
    let key = if lower.contains("nothing to commit") || lower.contains("no changes added") {
        "error.commit.nothing"
    } else if lower.contains("tell me who you are") || lower.contains("unable to auto-detect") || lower.contains("identity unknown") {
        "error.commit.identity"
    } else if lower.contains("hook") {
        "error.commit.hook"
    } else {
        "error.commit.failed"
    };
    let words: Vec<&str> = text.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    let tail = words.iter().rev().take(4).rev().copied().collect::<Vec<_>>().join(" ");
    let detail: String = tail.chars().filter(|c| !c.is_control()).collect();
    let skip = detail.chars().count().saturating_sub(400);
    Refused { key, detail: detail.chars().skip(skip).collect() }
}

/// The index lock of the copy's repository when one is there: another git holds it, or a hook a killed git started left it.
/// Faber never removes it (it may be live, the person's own git); its path comes back to be named to the person.
fn lock_in_the_way(exec: &mut dyn Executor, root: &Path) -> Option<String> {
    let mut look = Request { exec, deadline: Instant::now() + REQUEST_TIME };
    let said = text_of(&look.git(root, &["rev-parse", "--git-path", "index.lock"], 0, 1024)?, 1024);
    if said.is_empty() {
        return None;
    }
    let lock = Path::new(&said);
    let lock = if lock.is_absolute() { lock.to_path_buf() } else { root.join(lock) };
    lock.exists().then(|| lock.display().to_string().chars().filter(|c| !c.is_control()).collect())
}

/// What `HEAD` is now: the full id, or the short one. None in a repository with no commit yet.
fn head(exec: &mut dyn Executor, root: &Path, short: bool) -> Option<String> {
    let mut look = Request { exec, deadline: Instant::now() + REQUEST_TIME };
    let args: &[&str] = if short { &["rev-parse", "--short", "HEAD"] } else { &["rev-parse", "--verify", "-q", "HEAD"] };
    look.git(root, args, 0, 128).map(|b| text_of(&b, 128)).filter(|id| !id.is_empty())
}

/// The files the commit at `HEAD` holds. None when git could not say.
fn files_of_head(exec: &mut dyn Executor, root: &Path) -> Option<BTreeSet<String>> {
    let mut look = Request { exec, deadline: Instant::now() + REQUEST_TIME };
    let out = look.git(root, &["show", "--name-only", "--format=", "-z", "--no-renames", "HEAD"], 0, LIST_BYTES)?;
    Some(String::from_utf8_lossy(&out).split('\0').filter(|p| !p.is_empty()).map(str::to_string).collect())
}

/// Stages exactly `paths` and commits them on the copy's branch with the person's own git identity. The repository's hooks run
/// as they do for the person; `--no-verify`, `--amend` and any push are never used. The person's other staged files stay
/// out (`--only`), and a file staged in part is refused rather than overwritten. A lock file in the way is named, never removed.
/// When the save fails, what it staged is put back (with a time limit of its own). A commit that ran out of time but did move
/// `HEAD` with exactly the chosen files (a slow post-commit hook) is a saved commit; when that cannot be read it says it may have
/// been saved and puts nothing back. Fails with an `error.commit.*` key.
pub fn save(exec: &mut dyn Executor, copy: &WorkCopy, paths: &[String], message: &str) -> Result<Saved, Refused> {
    let message = message.trim();
    if message.is_empty() || message.len() > MESSAGE_BYTES || message.contains('\0') {
        return Err("error.commit.message".into());
    }
    let started = Instant::now();
    let mut request = Request { exec, deadline: started + REQUEST_TIME };
    let root = Path::new(&copy.path);
    let (paths, partial) = chosen(&mut request, root, paths)?;
    if !partial.is_empty() {
        let names = partial.iter().take(5).cloned().collect::<Vec<_>>().join(", ");
        return Err(Refused { key: "error.commit.partial", detail: names.chars().filter(|c| !c.is_control()).take(300).collect() });
    }
    if let Some(lock) = lock_in_the_way(&mut *request.exec, root) {
        return Err(Refused { key: "error.commit.lock", detail: lock });
    }
    let head_before = head(&mut *request.exec, root, false);
    let deadline = started + SAVE_TIME;
    let run = |exec: &mut dyn Executor, args: &[&str], deadline: Instant| {
        let mut call = Invocation::person(root, args).before(deadline);
        call.args.splice(0..0, ["-c".to_string(), format!("core.worktree={}", crate::project::git::native_path(root))]);
        exec.execute_person(&call)
    };
    let request_exec = &mut *request.exec;
    for key in ["user.name", "user.email"] {
        let out = run(request_exec, &["config", "--get", key], deadline).map_err(|_| Refused::from("error.commit.failed"))?;
        if !out.success || out.stdout.iter().all(u8::is_ascii_whitespace) {
            return Err("error.commit.identity".into());
        }
    }
    // What the person had staged already stays staged if this save fails; everything this save staged goes back.
    let staged_before: BTreeSet<String> = {
        let mut look = Request { exec: &mut *request_exec, deadline: Instant::now() + REQUEST_TIME };
        let read = look.git(root, &with_paths(&["diff", "--cached", "--name-only", "-z", "--no-renames"], &paths), 0, LIST_BYTES);
        String::from_utf8_lossy(&read.unwrap_or_default()).split('\0').filter(|p| !p.is_empty()).map(str::to_string).collect()
    };
    // `killed` says git was stopped at its limit. Whatever the reason, the answer is the one the person reads: when the staging
    // could not be put back, or a lock is in the way (git could not reset under it), it says so instead.
    let put_back = |exec: &mut dyn Executor, refused: Refused, killed: bool| -> Refused {
        if killed && let Some(lock) = lock_in_the_way(exec, root) {
            return Refused { key: "error.commit.lock", detail: lock };
        }
        let fresh: Vec<String> = paths.iter().filter(|p| !staged_before.contains(*p)).cloned().collect();
        if fresh.is_empty() {
            return refused;
        }
        match run(exec, &with_paths(&["reset", "--quiet"], &fresh), Instant::now() + UNSTAGE_TIME) {
            Ok(done) if done.success => refused,
            _ => Refused { key: "error.commit.staged", detail: refused.detail },
        }
    };
    match run(request_exec, &with_paths(&["add"], &paths), deadline) {
        Ok(done) if done.success => {}
        Ok(done) => return Err(put_back(request_exec, why_it_stopped(&done.stdout), false)),
        Err(error) => return Err(put_back(request_exec, failed(error).into(), error == GitError::Timeout)),
    }
    match run(request_exec, &with_paths(&["commit", "--quiet", "--only", "-m", message], &paths), deadline) {
        Ok(done) if done.success => {}
        Ok(done) => return Err(put_back(request_exec, why_it_stopped(&done.stdout), false)),
        Err(error) => {
            let killed = error == GitError::Timeout;
            if killed {
                // Out of time: the commit may still have been made (a slow post-commit hook). It counts only when `HEAD` moved
                // and the new commit holds exactly the chosen files; when git cannot say, nothing is put back and the person is told.
                match head(request_exec, root, false) {
                    None if head_before.is_some() => return Err("error.commit.unsure".into()),
                    Some(now) if Some(&now) != head_before.as_ref() => match files_of_head(request_exec, root) {
                        None => return Err("error.commit.unsure".into()),
                        Some(files) if files == paths.iter().cloned().collect::<BTreeSet<_>>() => {
                            let commit = head(request_exec, root, true).unwrap_or_default();
                            return Ok(Saved { commit, files: paths.len() });
                        }
                        Some(_) => {}
                    },
                    _ => {}
                }
            }
            return Err(put_back(request_exec, failed(error).into(), killed));
        }
    }
    let commit = head(request_exec, root, true).unwrap_or_default();
    Ok(Saved { commit, files: paths.len() })
}

fn failed(error: GitError) -> &'static str {
    if error == GitError::Timeout { "error.commit.time" } else { "error.commit.failed" }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::git::Output;

    /// Answers by git's subcommand and records every call, with the fixed `-c` pairs taken off.
    struct Fake {
        calls: Vec<(Vec<String>, bool, bool)>,
        status: &'static [u8],
        identity: bool,
        commit: Result<&'static str, GitError>,
        add: Result<(), GitError>,
        reset_works: bool,
        /// Where git says its index lock is; the commit writes it before it fails, as a killed hook run would leave it.
        lock: Option<std::path::PathBuf>,
        make_lock: bool,
        limits: Vec<(String, Option<Instant>)>,
        /// What `rev-parse HEAD` says on each read; the last one repeats.
        heads: Vec<&'static str>,
        head_reads: usize,
        /// The files `git show` says the newest commit holds.
        shown: Option<&'static [u8]>,
    }
    impl Fake {
        fn new(status: &'static [u8]) -> Self {
            Self {
                calls: vec![],
                status,
                identity: true,
                commit: Ok(""),
                add: Ok(()),
                reset_works: true,
                lock: None,
                make_lock: false,
                limits: vec![],
                heads: vec!["h0"],
                head_reads: 0,
                shown: Some(b""),
            }
        }
        fn limit_of(&self, word: &str) -> Instant {
            self.limits.iter().find(|l| l.0 == word).and_then(|l| l.1).expect("a limit")
        }
        fn ran(&self, word: &str) -> Vec<&Vec<String>> {
            self.calls.iter().map(|c| &c.0).filter(|c| c[0] == word).collect()
        }
    }
    impl Executor for Fake {
        fn execute(&mut self, call: &Invocation) -> Result<Output, GitError> {
            let mut at = 0;
            while call.args[at] == "-c" {
                at += 2;
            }
            let hooks_off = call.args.iter().any(|a| a.starts_with("core.hooksPath="));
            let rest = call.args[at..].to_vec();
            self.calls.push((rest.clone(), hooks_off, call.deadline.is_some()));
            self.limits.push((rest[0].clone(), call.deadline));
            let ok = |stdout: &[u8]| Ok(Output { success: true, stdout: stdout.to_vec() });
            match rest[0].as_str() {
                "status" => ok(self.status),
                "config" if self.identity => ok(b"someone\n"),
                "config" => Ok(Output { success: false, stdout: vec![] }),
                "add" => self.add.map(|()| Output { success: true, stdout: vec![] }),
                "reset" => Ok(Output { success: self.reset_works, stdout: vec![] }),
                "rev-parse" if rest.iter().any(|a| a == "--git-path") => {
                    ok(self.lock.as_ref().map(|p| p.display().to_string()).unwrap_or_default().as_bytes())
                }
                "commit" => {
                    if self.make_lock {
                        std::thread::sleep(Duration::from_millis(100));
                        std::fs::write(self.lock.as_ref().unwrap(), b"").unwrap();
                    }
                    self.commit_answer()
                }
                "rev-parse" if rest.iter().any(|a| a == "--short") => ok(b"abc1234\n"),
                "rev-parse" => {
                    let id = self.heads[self.head_reads.min(self.heads.len() - 1)];
                    self.head_reads += 1;
                    // An empty id stands for a read that failed.
                    if id.is_empty() { Ok(Output { success: false, stdout: vec![] }) } else { ok(id.as_bytes()) }
                }
                "show" => match self.shown {
                    Some(files) => ok(files),
                    None => Ok(Output { success: false, stdout: vec![] }),
                },
                _ => ok(b""),
            }
        }
    }
    impl Fake {
        fn commit_answer(&self) -> Result<Output, GitError> {
            match self.commit {
                Ok("") => Ok(Output { success: true, stdout: vec![] }),
                Ok(text) => Ok(Output { success: false, stdout: text.as_bytes().to_vec() }),
                Err(error) => Err(error),
            }
        }
    }
    fn copy() -> WorkCopy {
        WorkCopy {
            path: "Z:/does-not-exist/copy".into(),
            branch: "faber/x".into(),
            root: "Z:/does-not-exist".into(),
            sub: String::new(),
            base: None,
        }
    }
    const STATUS: &[u8] = b" M src/a.ts\0?? src/new.ts\0 D gone.ts\0UU conflict.ts\0?? .env\0?? -odd name.txt\0";
    /// What a refused save says, by its key.
    fn said(result: Result<Saved, Refused>) -> Result<Saved, &'static str> {
        result.map_err(|refused| refused.key)
    }
    fn paths(list: &[&str]) -> Vec<String> {
        list.iter().map(|p| (*p).to_string()).collect()
    }

    #[test]
    fn the_choice_is_only_files_the_engine_listed_never_conflicts_or_secrets() {
        let mut git = Fake::new(STATUS);
        assert_eq!(pending(&mut git, &copy()).unwrap(), ["-odd name.txt", "gone.ts", "src/a.ts", "src/new.ts"]);
    }

    #[test]
    fn a_path_the_engine_did_not_list_refuses_the_whole_save_before_git_stages_anything() {
        for bad in ["src/other.ts", ".env", "conflict.ts", "../outside", ":(glob)**", "a\\b", ".git/config", ""] {
            let mut git = Fake::new(STATUS);
            let result = said(save(&mut git, &copy(), &paths(&["src/a.ts", bad]), "feat: x"));
            assert_eq!(result, Err("error.commit.changed"), "{bad:?}");
            assert!(git.ran("add").is_empty() && git.ran("commit").is_empty(), "{bad:?} reached git");
        }
        let mut git = Fake::new(STATUS);
        assert_eq!(said(save(&mut git, &copy(), &[], "feat: x")), Err("error.commit.pick"));
        assert!(git.calls.is_empty(), "no choice means no git call at all");
    }

    #[test]
    fn a_message_that_is_empty_too_long_or_has_a_nul_never_reaches_git() {
        let long = "x".repeat(MESSAGE_BYTES + 1);
        for message in ["", "  \n ", "a\0b", long.as_str()] {
            let mut git = Fake::new(STATUS);
            assert_eq!(said(save(&mut git, &copy(), &paths(&["src/a.ts"]), message)), Err("error.commit.message"));
            assert!(git.calls.is_empty());
        }
    }

    #[test]
    fn it_stages_exactly_the_chosen_paths_and_commits_only_them_with_the_repository_hooks_on() {
        let mut git = Fake::new(STATUS);
        let chosen = paths(&["src/new.ts", "src/a.ts", "src/a.ts", "-odd name.txt"]);
        let saved = save(&mut git, &copy(), &chosen, " feat(x): do it\n\nWhy.\n").unwrap();
        assert_eq!(saved, Saved { commit: "abc1234".into(), files: 3 });
        let order = ["-odd name.txt", "src/a.ts", "src/new.ts"];
        let mut add = paths(&["add", "--"]);
        add.extend(order.map(String::from));
        assert_eq!(git.ran("add"), [&add], "once each, sorted, after `--`, one argument per path");
        let mut commit = paths(&["commit", "--quiet", "--only", "-m", "feat(x): do it\n\nWhy.", "--"]);
        commit.extend(order.map(String::from));
        assert_eq!(git.ran("commit"), [&commit]);
        for (call, hooks_off, bounded) in &git.calls {
            if matches!(call[0].as_str(), "add" | "commit" | "config") {
                assert!(!hooks_off, "{call:?}: the repository's hooks stay on");
                assert!(bounded, "{call:?}: every person call has a time limit");
            }
            let never = ["--no-verify", "-n", "--amend", "push", "--force", "-a", "--all"];
            assert!(!call.iter().any(|a| never.contains(&a.as_str())), "{call:?}");
        }
    }

    #[test]
    fn the_person_s_calls_keep_hooks_and_signing_while_every_other_call_switches_them_off() {
        let has = |call: &Invocation, key: &str| call.args.iter().any(|a| a.starts_with(key));
        let (reading, person) = (Invocation::new(Path::new("x"), &["status"]), Invocation::person(Path::new("x"), &["commit"]));
        assert!(has(&reading, "core.hooksPath=") && has(&reading, "commit.gpgSign="));
        assert!(!has(&person, "core.hooksPath=") && !has(&person, "commit.gpgSign="));
        for fixed in ["core.fsmonitor=false", "credential.helper=", "protocol.allow=never", "core.pager="] {
            assert!(person.args.iter().any(|a| a == fixed), "{fixed}");
        }
    }

    #[test]
    fn no_git_identity_stops_before_anything_is_staged() {
        let mut git = Fake::new(STATUS);
        git.identity = false;
        assert_eq!(said(save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x")), Err("error.commit.identity"));
        assert!(git.ran("add").is_empty());
    }

    #[test]
    fn a_stopped_commit_says_why_in_a_key_the_screen_can_explain() {
        for (said_by_git, key) in [
            (Ok("husky - pre-commit hook exited with code 1 (error)"), "error.commit.hook"),
            (Ok("nothing to commit, working tree clean"), "error.commit.nothing"),
            (Ok("Please tell me who you are."), "error.commit.identity"),
            (Ok("fatal: something else"), "error.commit.failed"),
            (Err(GitError::Timeout), "error.commit.time"),
            (Err(GitError::Process), "error.commit.failed"),
        ] {
            let mut git = Fake::new(STATUS);
            git.commit = said_by_git;
            let refused = save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err();
            assert_eq!(refused.key, key);
            assert_eq!(git.ran("reset"), [&paths(&["reset", "--quiet", "--", "src/a.ts"])], "a failed save puts back what it staged");
            if let Ok(text) = said_by_git {
                assert!(text.contains(refused.detail.as_str()) || refused.detail.is_empty(), "{:?}", refused.detail);
            }
        }
    }

    #[test]
    fn a_commit_that_timed_out_puts_the_staging_back_on_a_limit_of_its_own() {
        let mut git = Fake::new(STATUS);
        git.commit = Err(GitError::Timeout);
        let refused = save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err();
        assert_eq!(refused.key, "error.commit.time");
        assert_eq!(git.ran("reset").len(), 1, "the staging is put back after the kill");
        let (commit, reset) = (git.limit_of("commit"), git.limit_of("reset"));
        assert_ne!(reset, commit, "the reset does not ride on the save's own, spent limit");
        assert!(reset > Instant::now() && reset <= Instant::now() + UNSTAGE_TIME, "a fresh, short limit");
    }

    #[test]
    fn an_add_that_failed_or_timed_out_puts_back_what_it_staged() {
        for (add, key) in [(Err(GitError::Timeout), "error.commit.time"), (Err(GitError::Process), "error.commit.failed")] {
            let mut git = Fake::new(STATUS);
            git.add = add;
            let refused = save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err();
            assert_eq!(refused.key, key);
            assert_eq!(git.ran("reset"), [&paths(&["reset", "--quiet", "--", "src/a.ts"])]);
            assert!(git.ran("commit").is_empty(), "no commit after a stage that did not finish");
        }
    }

    #[test]
    fn when_the_staging_cannot_be_put_back_the_person_is_told_so() {
        let mut git = Fake::new(STATUS);
        git.commit = Ok("pre-commit hook failed");
        git.reset_works = false;
        let refused = save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err();
        assert_eq!(refused.key, "error.commit.staged");
        assert!(refused.detail.contains("hook failed"), "{:?}", refused.detail);
    }

    #[test]
    fn a_file_staged_in_part_is_refused_before_anything_is_staged() {
        let status: &[u8] = b"MM src/p.ts\0 M src/a.ts\0M  src/s.ts\0";
        let mut git = Fake::new(status);
        let refused = save(&mut git, &copy(), &paths(&["src/a.ts", "src/p.ts"]), "feat: x").unwrap_err();
        assert_eq!((refused.key, refused.detail.as_str()), ("error.commit.partial", "src/p.ts"));
        assert!(git.ran("add").is_empty() && git.ran("commit").is_empty());
        for ok in ["src/a.ts", "src/s.ts"] {
            let mut git = Fake::new(status);
            assert!(save(&mut git, &copy(), &paths(&[ok]), "feat: x").is_ok(), "{ok}");
        }
    }

    fn lock_in_temp(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("faber-commit-test-{name}-{}.lock", std::process::id()))
    }

    #[test]
    fn a_lock_file_is_named_before_anything_is_staged_and_after_a_kill_and_never_removed() {
        let first = lock_in_temp("first");
        std::fs::write(&first, b"").unwrap();
        let mut git = Fake::new(STATUS);
        git.lock = Some(first.clone());
        let refused = save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err();
        assert_eq!((refused.key, refused.detail), ("error.commit.lock", first.display().to_string()));
        assert!(git.ran("config").is_empty() && git.ran("add").is_empty(), "nothing runs under a lock");
        assert!(first.exists(), "a lock is never removed");
        std::fs::remove_file(&first).unwrap();

        let later = lock_in_temp("later");
        let _ = std::fs::remove_file(&later);
        let mut git = Fake::new(STATUS);
        (git.commit, git.lock, git.make_lock) = (Err(GitError::Timeout), Some(later.clone()), true);
        let refused = save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err();
        assert_eq!((refused.key, refused.detail), ("error.commit.lock", later.display().to_string()));
        assert!(later.exists(), "the lock a killed git left stays: the person decides");
        assert!(git.ran("reset").is_empty(), "git cannot reset under a lock; the person is told instead");
        std::fs::remove_file(&later).unwrap();
    }

    #[test]
    fn a_timed_out_commit_that_moved_head_is_a_saved_commit_and_one_that_did_not_is_not() {
        let mut git = Fake::new(STATUS);
        (git.commit, git.heads, git.shown) = (Err(GitError::Timeout), vec!["h0", "h1"], Some(&b"src/a.ts\0"[..]));
        let saved = save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap();
        assert_eq!(saved, Saved { commit: "abc1234".into(), files: 1 }, "a slow post-commit hook does not undo the commit");
        assert!(git.ran("reset").is_empty(), "and nothing is put back");

        // HEAD moved, but the commit is not this save's files: somebody else's, so this one did not happen.
        let mut git = Fake::new(STATUS);
        (git.commit, git.heads, git.shown) = (Err(GitError::Timeout), vec!["h0", "h1"], Some(&b"other.ts\0"[..]));
        assert_eq!(save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err().key, "error.commit.time");
        assert_eq!(git.ran("reset").len(), 1);

        // Git cannot say what HEAD is, or what the new commit holds: it may have been saved, and nothing is put back.
        for (heads, shown) in [(vec!["h0", ""], Some(&b""[..])), (vec!["h0", "h1"], None)] {
            let mut git = Fake::new(STATUS);
            (git.commit, git.heads, git.shown) = (Err(GitError::Timeout), heads, shown);
            let refused = save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err();
            assert_eq!(refused.key, "error.commit.unsure");
            assert!(git.ran("reset").is_empty(), "nothing is put back when the commit may exist");
        }

        let mut git = Fake::new(STATUS);
        git.commit = Err(GitError::Timeout);
        assert_eq!(save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err().key, "error.commit.time");

        let mut git = Fake::new(STATUS);
        git.commit = Err(GitError::Command);
        assert_eq!(
            save(&mut git, &copy(), &paths(&["src/a.ts"]), "feat: x").unwrap_err().key,
            "error.commit.failed",
            "only the deadline is `took too long`"
        );
    }

    #[test]
    fn the_draft_reads_only_listed_files_and_marks_new_ones() {
        let mut git = Fake::new(STATUS);
        assert_eq!(draft_input(&mut git, &copy(), &paths(&[".env"])), Err("error.commit.changed"));
        assert!(git.ran("diff").is_empty(), "a file out of reach is never diffed");
        let input = draft_input(&mut git, &copy(), &paths(&["src/new.ts"])).unwrap();
        assert!(input.stat.contains("(new or untracked)\tsrc/new.ts"));
        assert_eq!(git.ran("diff").len(), 2);
    }
}
