//! Running git without a shell: a fixed argv, a cleaned environment, and every configured filter and hook switched off.
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GitError {
    Command,
    Process,
    /// Git was stopped because its deadline passed (only a person's call waits that long: a save and its hooks).
    Timeout,
}
impl GitError {
    pub fn key(self) -> &'static str {
        match self {
            Self::Command | Self::Timeout => "reason.git.command",
            Self::Process => "reason.git.unknown",
        }
    }
}

pub fn valid_oid(oid: &str) -> bool {
    [40, 64].contains(&oid.len()) && oid.bytes().all(|b| b.is_ascii_hexdigit()) && oid.bytes().any(|b| b != b'0')
}
pub fn native_path(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if let Some(unc) = raw.strip_prefix("\\\\?\\UNC\\") { format!("\\\\{unc}") } else { raw.strip_prefix("\\\\?\\").unwrap_or(&raw).into() }
}

/// Whether two spellings name one folder. Windows ignores a verbatim prefix, case and which slash separates the parts;
/// elsewhere paths compare as they are.
pub fn same_path(a: &Path, b: &Path) -> bool {
    if cfg!(windows) { windows_key(a) == windows_key(b) } else { a == b }
}

/// Whether `path` is `folder` or inside it, by the same identity as [`same_path`].
pub fn path_within(path: &Path, folder: &Path) -> bool {
    if !cfg!(windows) {
        return path.starts_with(folder);
    }
    let (path, folder) = (windows_key(path), windows_key(folder));
    path == folder || path.strip_prefix(&folder).is_some_and(|rest| rest.starts_with('\\'))
}

fn windows_key(path: &Path) -> String {
    native_path(path).replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invocation {
    pub cwd: PathBuf,
    pub args: Vec<String>,
    pub deadline: Option<Instant>,
}
impl Invocation {
    pub fn new(cwd: &Path, args: &[&str]) -> Self {
        Self::build(cwd, args, false)
    }
    /// A command the person asked for on the screen (saving a commit): the repository's own hooks and the person's own git
    /// settings stay on, as they do when the person runs git; everything else of [`Invocation::new`] stays fixed.
    pub fn person(cwd: &Path, args: &[&str]) -> Self {
        Self::build(cwd, args, true)
    }
    fn build(cwd: &Path, args: &[&str], person: bool) -> Self {
        let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
        let mut fixed = vec![];
        for config in [
            format!("core.hooksPath={null}"),
            "core.fsmonitor=false".into(),
            "core.longpaths=true".into(),
            "credential.helper=".into(),
            "protocol.allow=never".into(),
            "protocol.file.allow=never".into(),
            "core.pager=".into(),
            "gc.auto=0".into(),
            "maintenance.auto=false".into(),
            "commit.gpgSign=false".into(),
            "tag.gpgSign=false".into(),
            "submodule.recurse=false".into(),
            "core.sparseCheckout=false".into(),
            format!("core.attributesFile={null}"),
            "diff.external=".into(),
        ] {
            // The person's commit keeps the repository's hooks and the person's signing choice.
            if person && (config.starts_with("core.hooksPath=") || config.starts_with("commit.gpgSign=")) {
                continue;
            }
            fixed.extend(["-c".into(), config]);
        }
        fixed.extend(args.iter().map(|s| (*s).into()));
        Self { cwd: cwd.into(), args: fixed, deadline: None }
    }
    pub fn before(mut self, deadline: Instant) -> Self {
        self.deadline = Some(deadline);
        self
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Output {
    pub success: bool,
    pub stdout: Vec<u8>,
}
pub trait Executor {
    fn execute(&mut self, call: &Invocation) -> Result<Output, GitError>;
    /// Runs a command built with [`Invocation::person`]: its stdout and stderr come back together (git says why a hook or an
    /// identity refused there), under the call's deadline. The default is `execute`, which fake runners answer.
    fn execute_person(&mut self, call: &Invocation) -> Result<Output, GitError> {
        self.execute(call)
    }
    /// The real runner contains Git's housekeeping children and limits their memory and lifetime.
    fn maintain(&mut self, root: &Path) -> Result<(), GitError> {
        self.execute(&super::maintenance::invocation(root)).and_then(|out| if out.success { Ok(()) } else { Err(GitError::Command) })
    }
    /// At most `limit + 1` bytes; the extra byte tells a reader the output did not fit.
    fn execute_bounded(&mut self, call: &Invocation, limit: usize) -> Result<Output, GitError> {
        self.execute_window(call, 0, limit)
    }
    /// Discards a prefix while keeping at most `limit + 1` bytes of a paginated name listing.
    fn execute_window(&mut self, call: &Invocation, skip: usize, limit: usize) -> Result<Output, GitError> {
        if call.deadline.is_some_and(|deadline| Instant::now() >= deadline) {
            return Err(GitError::Command);
        }
        let mut out = self.execute(call)?;
        out.stdout.drain(..skip.min(out.stdout.len()));
        out.stdout.truncate(limit.saturating_add(1));
        Ok(out)
    }
}

/// Resolves only a native git executable. It never launches a shim, shell, pager, hook or credential helper.
pub struct Process {
    executable: PathBuf,
}
// Both a found path and a missing executable stay cached until the window regains focus.
static EXECUTABLE: Mutex<Option<Result<PathBuf, GitError>>> = Mutex::new(None);

impl Process {
    pub fn find() -> Result<Self, GitError> {
        let mut cached = EXECUTABLE.lock().unwrap_or_else(|e| e.into_inner());
        cached.get_or_insert_with(Self::locate).clone().map(|executable| Self { executable })
    }

    pub fn refresh() {
        *EXECUTABLE.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn locate() -> Result<PathBuf, GitError> {
        let cli = crate::cli::find_cli("git")
            .or_else(|| {
                // An installer changes future processes' PATH, so also check its standard folders on focus.
                let dirs = install_dirs(cfg!(windows), &|key| std::env::var(key).ok());
                crate::cli::resolve_cli("git", &dirs, cfg!(windows), &|p| Path::new(p).is_file(), &|_| String::new())
            })
            .ok_or(GitError::Process)?;
        let path = PathBuf::from(cli.command);
        if !cli.prefix.is_empty()
            || !path.is_absolute()
            || (cfg!(windows) && !path.extension().is_some_and(|e| e.eq_ignore_ascii_case("exe")))
        {
            return Err(GitError::Process);
        }
        Ok(path)
    }
    fn command(&self, call: &Invocation) -> Command {
        let mut command = Command::new(&self.executable);
        command.env_clear().current_dir(&call.cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null());
        for name in ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG"] {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        command
            .env("GIT_CONFIG_GLOBAL", if cfg!(windows) { "NUL" } else { "/dev/null" })
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_NO_LAZY_FETCH", "1")
            .env("GIT_LITERAL_PATHSPECS", "1");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        command
    }

    fn overrides(&self, call: &Invocation, deadline: Instant) -> Result<Vec<String>, GitError> {
        let query = Invocation::new(
            &call.cwd,
            &["config", "--includes", "--name-only", "--get-regexp", "^(filter\\..*\\.(clean|smudge|process|required)|hook\\..*)$"],
        );
        let scope = repository_options(&call.args);
        let found = capped(self.command(&query).args(&scope).args(&query.args), 0, 64 * 1024, deadline)?;
        if (found.0 != Some(0) && found.0 != Some(1)) || found.1.len() > 64 * 1024 {
            return Err(GitError::Command);
        }
        config_overrides(&found.1)
    }
}

fn install_dirs(windows: bool, env: &dyn Fn(&str) -> Option<String>) -> String {
    if !windows {
        return String::new();
    }
    [("ProgramFiles", "Git\\cmd"), ("LOCALAPPDATA", "Programs\\Git\\cmd")]
        .into_iter()
        .filter_map(|(key, sub)| env(key).map(|root| format!("{root}\\{sub}")))
        .collect::<Vec<_>>()
        .join(";")
}
const COMMAND_TIME: Duration = Duration::from_secs(10);

fn successful(call: &Invocation, code: Option<i32>) -> bool {
    // diff --no-index uses exit 1 for a successful comparison that found differences.
    code == Some(0) || (code == Some(1) && call.args.iter().any(|arg| arg == "--no-index"))
}

impl Executor for Process {
    fn maintain(&mut self, root: &Path) -> Result<(), GitError> {
        let call = super::maintenance::invocation(root);
        let mut command = tokio::process::Command::from(self.command(&call));
        command.args(self.overrides(&call, Instant::now() + COMMAND_TIME)?).args(&call.args);
        let runtime = tokio::runtime::Handle::try_current().map_err(|_| GitError::Process)?;
        runtime.block_on(async move {
            let process = crate::proc::spawn_check(command, Some(256 * 1024 * 1024)).map_err(|_| GitError::Process)?;
            let (cancel, cancelled) = tokio::sync::oneshot::channel();
            let result = crate::proc::command_output(process, cancelled);
            tokio::pin!(result);
            let output = tokio::select! {
                output = &mut result => output,
                _ = tokio::time::sleep(Duration::from_secs(60)) => {
                    let _ = cancel.send(());
                    result.await
                }
            };
            finish_maintenance(output).await
        })
    }

    fn execute(&mut self, call: &Invocation) -> Result<Output, GitError> {
        // Existing copy operations can take longer than a read-only changes request.
        if call.deadline.is_some() {
            return self.execute_bounded(call, usize::MAX);
        }
        let mut command = self.command(call);
        command.args(self.overrides(call, Instant::now() + COMMAND_TIME)?);
        let out = command.args(&call.args).output().map_err(|_| GitError::Process)?;
        Ok(Output { success: successful(call, out.status.code()), stdout: out.stdout })
    }

    /// The person's own environment (home folder, user name) so git finds their identity and settings; hooks run as git runs
    /// them. A call with no deadline gets none to wait on and is refused.
    fn execute_person(&mut self, call: &Invocation) -> Result<Output, GitError> {
        let deadline = call.deadline.ok_or(GitError::Command)?;
        let mut command = Command::new(&self.executable);
        command.env_clear().current_dir(&call.cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
        for name in [
            "PATH",
            "SystemRoot",
            "WINDIR",
            "ComSpec",
            "TEMP",
            "TMP",
            "TMPDIR",
            "LANG",
            "HOME",
            "USERPROFILE",
            "HOMEDRIVE",
            "HOMEPATH",
            "APPDATA",
            "LOCALAPPDATA",
            "ProgramData",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "XDG_CONFIG_HOME",
            "USERNAME",
            "USER",
            "COMPUTERNAME",
        ] {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        // The repository's own `filter.*` drivers and config-declared hooks never run on a click (hooks in the hooks folder do).
        let overrides = self.overrides(call, Instant::now() + COMMAND_TIME)?;
        command.env("GIT_TERMINAL_PROMPT", "0").env("GIT_LITERAL_PATHSPECS", "1").args(overrides).args(&call.args);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        // The whole process tree (git, its hooks and what they start) lives in one job object: on the deadline all of it ends.
        let runtime = tokio::runtime::Handle::try_current().map_err(|_| GitError::Process)?;
        let command = tokio::process::Command::from(command);
        runtime.block_on(async move {
            let process = crate::proc::spawn_check(command, None).map_err(|_| GitError::Process)?;
            let (cancel, cancelled) = tokio::sync::oneshot::channel();
            let result = crate::proc::command_output(process, cancelled);
            tokio::pin!(result);
            let wait = deadline.saturating_duration_since(Instant::now());
            let mut timed_out = false;
            let output = tokio::select! {
                output = &mut result => output,
                _ = tokio::time::sleep(wait) => {
                    timed_out = true;
                    let _ = cancel.send(());
                    result.await
                }
            };
            if let Some(tree) = output.unresolved {
                // A failed OS query must not release the last identity of a possibly live child: retry, as maintenance does.
                while tree.retire().await.is_err() {
                    tokio::time::sleep(Duration::from_secs(1)).await;
                }
            }
            if timed_out {
                return Err(GitError::Timeout);
            }
            Ok(Output { success: output.success, stdout: output.text.into_bytes() })
        })
    }

    fn execute_window(&mut self, call: &Invocation, skip: usize, limit: usize) -> Result<Output, GitError> {
        let now = Instant::now();
        let deadline = call.deadline.unwrap_or(now + COMMAND_TIME).min(now + COMMAND_TIME);
        if deadline <= now {
            return Err(GitError::Command);
        }
        let mut command = self.command(call);
        command.args(self.overrides(call, deadline)?).args(&call.args);
        let (code, stdout) = capped(&mut command, skip, limit, deadline)?;
        Ok(Output { success: successful(call, code) || stdout.len() > limit, stdout })
    }
}

async fn finish_maintenance(output: crate::proc::CommandOutput) -> Result<(), GitError> {
    if let Some(tree) = output.unresolved {
        while tree.retire().await.is_err() {
            // A failed OS query must not release the last identity of a possibly live maintenance child.
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }
    if output.success { Ok(()) } else { Err(GitError::Command) }
}

trait RunningChild {
    fn try_wait(&mut self) -> std::io::Result<Option<ExitStatus>>;
    fn kill(&mut self) -> std::io::Result<()>;
    fn wait(&mut self) -> std::io::Result<ExitStatus>;
}
impl RunningChild for Child {
    fn try_wait(&mut self) -> std::io::Result<Option<ExitStatus>> {
        Child::try_wait(self)
    }
    fn kill(&mut self) -> std::io::Result<()> {
        Child::kill(self)
    }
    fn wait(&mut self) -> std::io::Result<ExitStatus> {
        Child::wait(self)
    }
}

fn stop(child: &mut impl RunningChild) {
    let _ = child.kill();
    let _ = child.wait();
}

fn supervise(
    child: &mut impl RunningChild,
    read: std::sync::mpsc::Receiver<std::io::Result<Vec<u8>>>,
    limit: usize,
    deadline: Instant,
) -> Result<(Option<i32>, Vec<u8>), GitError> {
    let mut bytes = None;
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            stop(child);
            return Err(GitError::Command);
        }
        let status = match child.try_wait() {
            Ok(status) => status,
            Err(_) => {
                stop(child);
                return Err(GitError::Process);
            }
        };
        if let Some(data) = bytes.take() {
            if let Some(status) = status {
                return Ok((status.code(), data));
            }
            bytes = Some(data);
            std::thread::sleep(remaining.min(Duration::from_millis(1)));
            continue;
        }
        match read.recv_timeout(remaining.min(Duration::from_millis(5))) {
            Ok(Ok(data)) if data.len() > limit => {
                stop(child);
                return Ok((None, data));
            }
            Ok(Ok(data)) => bytes = Some(data),
            Ok(Err(_)) | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                stop(child);
                return Err(GitError::Process);
            }
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
}

fn capped(command: &mut Command, skip: usize, limit: usize, deadline: Instant) -> Result<(Option<i32>, Vec<u8>), GitError> {
    if Instant::now() >= deadline {
        return Err(GitError::Command);
    }
    let mut child = command.spawn().map_err(|_| GitError::Process)?;
    let Some(stdout) = child.stdout.take() else {
        stop(&mut child);
        return Err(GitError::Process);
    };
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    let reader = std::thread::spawn(move || {
        let _ = send.send(read_window(stdout, skip, limit));
    });
    let result = supervise(&mut child, receive, limit, deadline);
    let _ = reader.join();
    result
}

fn read_window(mut stdout: impl std::io::Read, skip: usize, limit: usize) -> std::io::Result<Vec<u8>> {
    use std::io::Read;
    std::io::copy(&mut stdout.by_ref().take(skip as u64), &mut std::io::sink())?;
    let mut bytes = Vec::new();
    stdout.take(limit.saturating_add(1) as u64).read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The `--git-dir=` and `--work-tree=` options a call gives before its subcommand (after the fixed `-c` pairs).
fn repository_options(args: &[String]) -> Vec<&String> {
    let mut it = args.iter().peekable();
    while it.next_if(|a| a.as_str() == "-c").is_some() {
        it.next();
    }
    let mut found = vec![];
    while let Some(option) = it.next_if(|a| a.starts_with("--git-dir=") || a.starts_with("--work-tree=")) {
        found.push(option);
    }
    found
}

/// Pure argv construction for command-bearing config found through local, included and worktree config.
pub fn config_overrides(keys: &[u8]) -> Result<Vec<String>, GitError> {
    let keys = std::str::from_utf8(keys).map_err(|_| GitError::Command)?;
    let mut overrides = std::collections::BTreeSet::new();
    for key in keys.lines() {
        if !key.bytes().all(|b| b.is_ascii_alphanumeric() || b".-_/".contains(&b)) {
            return Err(GitError::Command);
        }
        if key.starts_with("filter.") {
            overrides.insert(format!("{key}={}", if key.ends_with(".required") { "false" } else { "" }));
        } else if let Some(name) = key.strip_prefix("hook.").and_then(|s| s.rsplit_once('.').map(|(name, _)| name)) {
            if name.is_empty() {
                return Err(GitError::Command);
            }
            overrides.insert(format!("hook.{name}.enabled=false"));
        } else {
            return Err(GitError::Command);
        }
    }
    Ok(overrides.into_iter().flat_map(|value| ["-c".into(), value]).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_identity_follows_the_platform() {
        assert!(same_path(Path::new("/data/copies/a"), Path::new("/data/copies/a")));
        assert!(path_within(Path::new("/data/copies/a/nested"), Path::new("/data/copies/a")));
        assert!(!path_within(Path::new("/data/copies/another"), Path::new("/data/copies/a")));
        #[cfg(windows)]
        {
            assert!(same_path(Path::new(r"\\?\C:\Data\Copies\A"), Path::new(r"c:\data\copies\a\")));
            assert!(same_path(Path::new("C:/Data/Copies/A"), Path::new(r"C:\DATA\COPIES\A")));
            assert!(path_within(Path::new(r"\\?\C:\DATA\copies\a\nested"), Path::new(r"c:\data\Copies\A")));
            assert!(path_within(Path::new(r"C:\x"), Path::new(r"C:\")));
            assert!(!path_within(Path::new(r"C:\data\copies\another"), Path::new(r"C:\DATA\copies\a")));
        }
        #[cfg(not(windows))]
        assert!(!same_path(Path::new("/data/Copies/a"), Path::new("/data/copies/a")));
    }

    #[tokio::test(start_paused = true)]
    async fn maintenance_retains_unconfirmed_children_until_the_owned_tree_is_gone() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let queries = std::sync::Arc::new(AtomicUsize::new(0));
        let seen = queries.clone();
        let job = crate::proc::Containment::scripted(
            move || if seen.fetch_add(1, Ordering::Relaxed) == 0 { Err(std::io::Error::other("query unavailable")) } else { Ok(true) },
            || {},
        );
        let tree = job.owned_tree();
        drop(job);
        let worker = tokio::spawn(finish_maintenance(crate::proc::CommandOutput {
            success: false,
            exit_code: None,
            text: String::new(),
            confirmed: false,
            unresolved: tree,
        }));
        tokio::task::yield_now().await;
        assert!(!worker.is_finished());
        assert_eq!(queries.load(Ordering::Relaxed), 1);
        tokio::time::advance(Duration::from_millis(900)).await;
        assert_eq!(queries.load(Ordering::Relaxed), 1, "an unavailable OS query must not spin");
        tokio::time::advance(Duration::from_millis(100)).await;
        assert_eq!(worker.await.unwrap(), Err(GitError::Command));
        assert_eq!(queries.load(Ordering::Relaxed), 2);
    }

    #[test]
    fn git_installed_while_faber_is_open_is_found_without_a_new_path() {
        let env = |key: &str| match key {
            "ProgramFiles" => Some("C:\\Program Files".into()),
            "LOCALAPPDATA" => Some("C:\\Users\\Newcomer\\AppData\\Local".into()),
            _ => None,
        };
        for installed in ["C:\\Program Files\\Git\\cmd\\git.exe", "C:\\Users\\Newcomer\\AppData\\Local\\Programs\\Git\\cmd\\git.exe"] {
            let cli = crate::cli::resolve_cli("git", &install_dirs(true, &env), true, &|p| p == installed, &|_| String::new()).unwrap();
            assert_eq!(cli.command, installed);
            assert!(cli.prefix.is_empty());
        }
        assert!(install_dirs(false, &env).is_empty());
        assert!(install_dirs(true, &|_| None).is_empty());
    }

    #[test]
    fn changes_no_index_difference_is_success_but_a_command_error_is_not() {
        let diff = Invocation::new(Path::new("private"), &["diff", "--no-index", "before", "after"]);
        let other = Invocation::new(Path::new("copy"), &["diff", "HEAD"]);
        assert!(successful(&diff, Some(0)));
        assert!(successful(&diff, Some(1)));
        assert!(!successful(&diff, Some(2)));
        assert!(!successful(&diff, None));
        assert!(!successful(&other, Some(1)));
    }

    #[derive(Default)]
    struct HungChild {
        events: Vec<&'static str>,
    }
    impl RunningChild for HungChild {
        fn try_wait(&mut self) -> std::io::Result<Option<ExitStatus>> {
            Ok(None)
        }
        fn kill(&mut self) -> std::io::Result<()> {
            self.events.push("kill");
            Ok(())
        }
        fn wait(&mut self) -> std::io::Result<ExitStatus> {
            self.events.push("reap");
            Err(std::io::Error::other("fake child has no operating-system exit status"))
        }
    }

    #[test]
    fn changes_command_deadline_kills_and_reaps_a_child_with_no_output() {
        let mut child = HungChild::default();
        let (_send, read) = std::sync::mpsc::channel();
        let result = supervise(&mut child, read, 100, Instant::now() + Duration::from_millis(2));
        assert_eq!(result, Err(GitError::Command));
        assert_eq!(child.events, ["kill", "reap"]);
    }

    #[test]
    fn changes_command_deadline_also_kills_a_child_after_stdout_closes() {
        let mut child = HungChild::default();
        let (send, read) = std::sync::mpsc::channel();
        send.send(Ok(vec![])).unwrap();
        drop(send);
        let result = supervise(&mut child, read, 100, Instant::now() + Duration::from_millis(2));
        assert_eq!(result, Err(GitError::Command));
        assert_eq!(child.events, ["kill", "reap"]);
    }

    #[test]
    fn changes_output_cap_stops_and_reaps_the_child() {
        let mut child = HungChild::default();
        let (send, read) = std::sync::mpsc::channel();
        send.send(Ok(vec![1, 2, 3])).unwrap();
        let result = supervise(&mut child, read, 2, Instant::now() + COMMAND_TIME).unwrap();
        assert_eq!(result, (None, vec![1, 2, 3]));
        assert_eq!(child.events, ["kill", "reap"]);
    }

    #[test]
    fn changes_name_windows_discard_prefix_and_read_only_one_extra_byte() {
        let mut input = std::io::Cursor::new(b"discard\0first\0second\0third\0");
        assert_eq!(read_window(&mut input, 8, 6).unwrap(), b"first\0s");
        assert_eq!(input.position(), 15);
    }

    #[test]
    fn changes_expired_request_never_calls_an_executor() {
        struct Never;
        impl Executor for Never {
            fn execute(&mut self, _: &Invocation) -> Result<Output, GitError> {
                panic!("an expired request must not run another command");
            }
        }
        let call = Invocation::new(Path::new("w"), &["status"]).before(Instant::now());
        assert_eq!(Never.execute_bounded(&call, 10), Err(GitError::Command));
    }

    #[test]
    fn the_config_query_follows_a_call_that_names_its_repository() {
        let named = Invocation::new(Path::new("w"), &["--git-dir=g", "--work-tree=w", "status", "--git-dir=late"]);
        assert_eq!(repository_options(&named.args), ["--git-dir=g", "--work-tree=w"]);
        assert!(repository_options(&Invocation::new(Path::new("w"), &["status"]).args).is_empty());
    }
}
