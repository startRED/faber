//! Processes held in a tree: the engine's `Containment` (`engine-core/src/proc.rs`) for JavaScript.

use crate::pipe::RawEnd;
use crate::{Later, Notify, closed, fail, later, lock};
use faber_winproc::process_tree::{self, ProcessIdentity};
use napi::bindgen_prelude::*;
use napi::threadsafe_function::ThreadsafeFunctionCallMode::NonBlocking;
use napi_derive::napi;
use std::io;
use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};

/// Our end of a pipe, before Node takes it.
#[cfg(windows)]
pub type Stream = std::os::windows::io::OwnedHandle;
#[cfg(unix)]
pub type Stream = std::os::fd::OwnedFd;

#[napi(object)]
pub struct Identity {
    pub pid: u32,
    pub created: BigInt,
}

impl From<ProcessIdentity> for Identity {
    fn from(identity: ProcessIdentity) -> Self {
        Self { pid: identity.pid, created: identity.created.into() }
    }
}

#[cfg(windows)]
#[napi(object)]
pub struct RawProgram {
    pub parent: u32,
    pub path: String,
    pub search_server: bool,
    pub matches: bool,
}

#[cfg(windows)]
#[napi]
pub fn process_program(env: &Env, identity: Identity, answer: Function<Option<RawProgram>, ()>, compare: Option<String>, script: Option<String>) -> Result<()> {
    // A late query must neither occupy a libuv worker nor keep the engine alive at exit.
    let mut tell: Notify<Option<RawProgram>> = answer.build_threadsafe_function::<Option<RawProgram>>().build()?;
    // `clone`, which its notice names, would keep the engine alive.
    #[allow(deprecated)]
    tell.unref(env)?;
    std::thread::Builder::new().name("faber-program".into()).spawn(move || {
        static SLOT: Mutex<()> = Mutex::new(());
        let read = || {
            let _slot = SLOT.try_lock().ok()?;
            let (false, created, true) = identity.created.get_u64() else { return None };
            let expected = ProcessIdentity { pid: identity.pid, created };
            process_tree::process_program(expected, compare.as_deref(), script.as_deref())
                .map(|(parent, path, search_server, matches)| RawProgram { parent, path, search_server, matches })
        };
        tell.call(read(), NonBlocking);
    }).map_err(fail)?;
    Ok(())
}

/// A job object (Windows) or a process group of its own (elsewhere), with everything a process started.
pub struct TreeState {
    #[cfg(windows)]
    job: Mutex<Option<win32job::Job>>,
    #[cfg(unix)]
    pgid: u32,
    /// Known before the process may run; the default only between the job's creation and the process's.
    root: Mutex<Option<ProcessIdentity>>,
    /// Seen empty once: its pids may already belong to others, so nothing is asked or signaled again.
    retired: AtomicBool,
}

/// The trees this process started, so the channel can tell a program one of them started, however it was launched.
static KNOWN: Mutex<Vec<Weak<TreeState>>> = Mutex::new(Vec::new());

fn known(tree: &Arc<TreeState>) {
    let mut trees = lock(&KNOWN);
    trees.retain(|tree| tree.strong_count() > 0);
    trees.push(Arc::downgrade(tree));
}

/// Whether `client` runs in one of the trees we started. A job that cannot be asked counts as a yes: in doubt, the client is
/// held to an AI's limits.
#[cfg(windows)]
pub fn in_own_tree(client: &faber_winproc::PipeClient) -> bool {
    let trees: Vec<_> = lock(&KNOWN).iter().filter_map(Weak::upgrade).collect();
    trees.iter().any(|tree| lock(&tree.job).as_ref().is_some_and(|job| client.in_job(job.handle()).unwrap_or(true)))
}

#[cfg(windows)]
impl TreeState {
    fn new() -> io::Result<Self> {
        let mut limits = win32job::ExtendedLimitInfo::new();
        limits.limit_kill_on_job_close();
        let job = win32job::Job::create_with_limit_info(&limits).map_err(io::Error::other)?;
        Ok(Self { job: Mutex::new(Some(job)), root: Mutex::new(None), retired: AtomicBool::new(false) })
    }

    fn with<T>(&self, ask: impl FnOnce(isize) -> io::Result<T>) -> Result<T> {
        ask(lock(&self.job).as_ref().ok_or_else(closed)?.handle()).map_err(fail)
    }

    fn members(&self) -> Result<Vec<ProcessIdentity>> {
        if self.retired.load(Ordering::Acquire) { Ok(vec![]) } else { self.with(process_tree::job_members) }
    }

    fn active(&self) -> Result<u32> {
        if self.retired.load(Ordering::Acquire) {
            return Ok(0);
        }
        let active = self.with(faber_winproc::job_active_processes)?;
        if active == 0 {
            self.retired.store(true, Ordering::Release);
        }
        Ok(active)
    }

    pub fn terminate(&self) {
        if !self.retired.load(Ordering::Acquire)
            && let Some(job) = lock(&self.job).as_ref()
        {
            let _ = faber_winproc::job_terminate(job.handle());
        }
    }

    pub fn close(&self) {
        // Closing the last handle ends everything in the job (kill on close).
        let job = lock(&self.job).take();
        drop(job);
    }
}

#[cfg(unix)]
impl TreeState {
    fn members(&self) -> Result<Vec<ProcessIdentity>> {
        if self.retired.load(Ordering::Acquire) {
            return Ok(vec![]);
        }
        Ok(process_tree::group_members(self.pgid).map_err(fail)?.into_iter().map(|member| member.identity).collect())
    }

    fn active(&self) -> Result<u32> {
        if !self.retired.load(Ordering::Acquire) && faber_winproc::process_group_empty(self.pgid).map_err(fail)? {
            self.retired.store(true, Ordering::Release);
        }
        if self.retired.load(Ordering::Acquire) { Ok(0) } else { Ok((self.members()?.len() as u32).max(1)) }
    }

    pub fn terminate(&self) {
        if !self.retired.load(Ordering::Acquire) {
            let _ = faber_winproc::process_group_terminate(self.pgid);
        }
    }

    pub fn close(&self) {
        self.terminate();
    }
}

impl Drop for TreeState {
    fn drop(&mut self) {
        self.close();
    }
}

/// Holds a process a pseudo-terminal already started.
pub fn hold(pid: u32, #[cfg(windows)] handle: isize) -> io::Result<Arc<TreeState>> {
    #[cfg(windows)]
    let tree = {
        let tree = TreeState::new()?;
        let root = {
            let job = lock(&tree.job);
            let job = job.as_ref().ok_or(io::ErrorKind::Other)?;
            job.assign_process(handle).map_err(io::Error::other)?;
            process_tree::job_process_identity(job.handle(), pid)?
        };
        *lock(&tree.root) = Some(root);
        tree
    };
    #[cfg(unix)]
    let tree =
        TreeState { pgid: pid, root: Mutex::new(process_tree::group_process_identity(pid, pid).ok()), retired: AtomicBool::new(false) };
    let tree = Arc::new(tree);
    known(&tree);
    Ok(tree)
}

#[cfg(windows)]
#[napi(object)]
pub struct Accounting {
    pub processes: u32,
    pub cpu_seconds: f64,
    pub written_bytes: f64,
}

#[napi]
pub struct RawTree {
    tree: Arc<TreeState>,
}

impl From<Arc<TreeState>> for RawTree {
    fn from(tree: Arc<TreeState>) -> Self {
        Self { tree }
    }
}

#[napi]
impl RawTree {
    #[napi]
    pub fn root(&self) -> Option<Identity> {
        lock(&self.tree.root).map(Identity::from)
    }
    #[napi]
    pub fn retired(&self) -> bool {
        self.tree.retired.load(Ordering::Acquire)
    }
    #[napi]
    pub fn members(&self) -> Result<Vec<Identity>> {
        Ok(self.tree.members()?.into_iter().map(Identity::from).collect())
    }
    #[napi]
    pub fn active_count(&self) -> Result<u32> {
        self.tree.active()
    }
    #[napi]
    pub fn terminate(&self) {
        self.tree.terminate();
    }
    #[napi]
    pub fn close(&self) {
        self.tree.close();
    }
}

#[cfg(windows)]
#[napi]
impl RawTree {
    #[napi]
    pub fn accounting(&self) -> Result<Accounting> {
        let used = self.tree.with(faber_winproc::job_accounting)?;
        Ok(Accounting { processes: used.processes, cpu_seconds: used.cpu_seconds, written_bytes: used.written_bytes as f64 })
    }
    #[napi]
    pub fn peak_memory(&self) -> Result<f64> {
        Ok(self.tree.with(faber_winproc::job_peak_memory)? as f64)
    }
    #[napi]
    pub fn set_memory_cap(&self, bytes: f64) -> Result<()> {
        self.tree.with(|job| faber_winproc::job_memory_cap(job, bytes.max(0.0) as u64))
    }
    #[napi]
    pub fn set_cpu_cap(&self, percent: Option<u32>) -> Result<()> {
        self.tree.with(|job| faber_winproc::job_cpu_cap(job, percent))
    }
}

/// The program itself, never something the system would run through a shell: the path to launch, with nothing left in it for
/// Windows to resolve into another name.
pub fn executable(file: &str) -> io::Result<PathBuf> {
    let refuse = |why| Err(io::Error::new(io::ErrorKind::InvalidInput, why));
    if file.contains('\0') {
        return refuse("a zero byte in process input");
    }
    if !std::path::Path::new(file).is_absolute() {
        return refuse("the executable path must be resolved before launch");
    }
    let path = std::path::absolute(file)?;
    if cfg!(windows) {
        // CreateProcess drops trailing dots and spaces, and runs what is left through cmd.exe when it is a batch file. A colon
        // names a stream of a file, which hides the ending.
        let name = path.file_name().unwrap_or_default().to_string_lossy().to_ascii_lowercase();
        let name = name.trim_end_matches(['.', ' ']);
        if name.contains(':') || name.ends_with(".cmd") || name.ends_with(".bat") {
            return refuse("a batch file runs through a shell");
        }
    }
    // A launcher that does not find the file may look for another one with its name.
    if std::fs::metadata(&path)?.is_file() { Ok(path) } else { Err(io::ErrorKind::NotFound.into()) }
}

/// A change to the inherited environment; None removes the variable. They keep their order: Windows ignores the case of names,
/// and of two spellings of one name the last counts.
#[napi(object)]
pub struct RawChange {
    pub name: String,
    pub value: Option<String>,
}

/// Refuses what would change meaning on the way to the system: a zero byte ends an argument, and starts another variable.
pub fn plain(args: &[String], env: &[RawChange]) -> io::Result<()> {
    if args.iter().chain(env.iter().filter_map(|change| change.value.as_ref())).any(|text| text.contains('\0')) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "a zero byte in process input"));
    }
    if env.iter().any(|change| change.name.is_empty() || change.name.contains(['=', '\0'])) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "not the name of an environment variable"));
    }
    Ok(())
}

fn command(file: &str, args: &[String], cwd: Option<&str>, env: &[RawChange]) -> io::Result<Command> {
    plain(args, env)?;
    let mut command = Command::new(executable(file)?);
    command.args(args);
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }
    for RawChange { name, value } in env {
        match value {
            Some(value) => command.env(name, value),
            None => command.env_remove(name),
        };
    }
    Ok(command)
}

#[napi(object)]
pub struct RawSpawn {
    pub file: String,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    pub env: Vec<RawChange>,
    pub below_normal: bool,
    pub memory_cap: Option<f64>,
    pub desktop: Option<String>,
}

#[napi]
pub struct RawChild {
    pid: u32,
    tree: Arc<TreeState>,
    #[cfg(windows)]
    child: Mutex<Option<faber_winproc::Child>>,
    #[cfg(unix)]
    child: Arc<Mutex<Option<std::process::Child>>>,
    stdio: Mutex<[Option<Stream>; 3]>,
}

#[cfg(windows)]
fn start(options: RawSpawn) -> io::Result<RawChild> {
    const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x4000;
    let command = command(&options.file, &options.args, options.cwd.as_deref(), &options.env)?;
    let tree = TreeState::new()?;
    let flags = if options.below_normal { BELOW_NORMAL_PRIORITY_CLASS } else { 0 };
    let (child, stdio, root) = {
        let job = lock(&tree.job);
        let job = job.as_ref().ok_or(io::ErrorKind::Other)?.handle();
        if let Some(bytes) = options.memory_cap {
            // A cap Windows refuses leaves the process uncapped rather than not run.
            let _ = faber_winproc::job_memory_cap(job, bytes.max(0.0) as u64);
        }
        let (child, stdio) = faber_winproc::spawn_in_job_plain(&command, job, flags, options.desktop.as_deref())?;
        let pid = child.id().ok_or_else(|| io::Error::other("the process already ended"))?;
        (child, stdio, process_tree::job_process_identity(job, pid)?)
    };
    *lock(&tree.root) = Some(root);
    let tree = Arc::new(tree);
    // Before its first instruction: the channel must already know it for ours when it connects.
    known(&tree);
    child.resume()?;
    Ok(RawChild { pid: root.pid, tree, child: Mutex::new(Some(child)), stdio: Mutex::new(stdio.map(Some)) })
}

#[cfg(unix)]
fn start(options: RawSpawn) -> io::Result<RawChild> {
    use std::os::unix::process::CommandExt;
    use std::process::Stdio;
    let mut command = command(&options.file, &options.args, options.cwd.as_deref(), &options.env)?;
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0).spawn()?;
    let stdio = [child.stdin.take().map(Stream::from), child.stdout.take().map(Stream::from), child.stderr.take().map(Stream::from)];
    let pid = child.id();
    Ok(RawChild { pid, tree: hold(pid)?, child: Arc::new(Mutex::new(Some(child))), stdio: Mutex::new(stdio) })
}

#[napi]
pub fn spawn(options: RawSpawn) -> Later<RawChild> {
    later(move || start(options))
}

/// What happens when the root ends, on whatever thread Windows noticed it.
struct Ended {
    /// The tree to end with it, so programs it left behind cannot hold its output open.
    tree: Option<Arc<TreeState>>,
    tell: Notify<u32>,
}

impl Ended {
    fn tell(&self) {
        if let Some(tree) = &self.tree {
            tree.terminate();
        }
        self.tell.call(0, NonBlocking);
    }
}

#[cfg(windows)]
impl std::task::Wake for Ended {
    fn wake(self: Arc<Self>) {
        self.tell();
    }
}

#[cfg(windows)]
fn poll_exit(child: &mut faber_winproc::Child, waker: &std::task::Waker) -> std::task::Poll<io::Result<std::process::ExitStatus>> {
    use std::future::Future;
    std::pin::pin!(child.wait()).as_mut().poll(&mut std::task::Context::from_waker(waker))
}

#[napi]
impl RawChild {
    #[napi]
    pub fn pid(&self) -> u32 {
        self.pid
    }
    #[napi]
    pub fn tree(&self) -> RawTree {
        self.tree.clone().into()
    }
    /// Standard input (0), output (1) or error (2), once each.
    #[napi]
    pub fn stdio(&self, index: u32) -> Result<RawEnd> {
        Ok(lock(&self.stdio).get_mut(index as usize).and_then(Option::take).ok_or_else(closed)?.into())
    }
}

#[cfg(windows)]
#[napi]
impl RawChild {
    /// Calls `ended` once, when the root has ended.
    #[napi]
    pub fn watch(&self, end_tree: bool, ended: Function<u32, ()>) -> Result<()> {
        let tell: Notify<u32> = ended.build_threadsafe_function::<u32>().build()?;
        let ended = Arc::new(Ended { tree: end_tree.then(|| self.tree.clone()), tell });
        let mut child = lock(&self.child);
        let child = child.as_mut().ok_or_else(closed)?;
        // Ready means it ended before anyone listened, and nothing will wake us.
        if poll_exit(child, &ended.clone().into()).is_ready() {
            ended.tell();
        }
        Ok(())
    }
    /// The root's exit code, or null while it runs.
    #[napi]
    pub fn exit_code(&self) -> Result<Option<i32>> {
        match poll_exit(lock(&self.child).as_mut().ok_or_else(closed)?, std::task::Waker::noop()) {
            std::task::Poll::Ready(status) => Ok(status.map_err(fail)?.code()),
            std::task::Poll::Pending => Ok(None),
        }
    }
    #[napi]
    pub fn kill(&self) -> Result<()> {
        lock(&self.child).as_mut().map_or(Ok(()), |child| child.start_kill().map_err(fail))
    }
    #[napi]
    pub fn close(&self) {
        let child = lock(&self.child).take();
        drop(child);
        *lock(&self.stdio) = [None, None, None];
    }
}

#[cfg(unix)]
#[napi]
impl RawChild {
    #[napi]
    pub fn watch(&self, end_tree: bool, ended: Function<u32, ()>) -> Result<()> {
        let tell: Notify<u32> = ended.build_threadsafe_function::<u32>().build()?;
        let ended = Ended { tree: end_tree.then(|| self.tree.clone()), tell };
        let child = self.child.clone();
        std::thread::Builder::new()
            .name("faber-child-wait".into())
            .spawn(move || {
                while lock(&child).as_mut().is_some_and(|child| matches!(child.try_wait(), Ok(None))) {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                ended.tell();
            })
            .map_err(fail)?;
        Ok(())
    }
    #[napi]
    pub fn exit_code(&self) -> Result<Option<i32>> {
        let status = lock(&self.child).as_mut().ok_or_else(closed)?.try_wait().map_err(fail)?;
        Ok(status.map(|status| status.code().unwrap_or(-1)))
    }
    #[napi]
    pub fn kill(&self) -> Result<()> {
        lock(&self.child).as_mut().map_or(Ok(()), |child| child.kill().map_err(fail))
    }
    #[napi]
    pub fn close(&self) {
        if let Some(mut child) = lock(&self.child).take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *lock(&self.stdio) = [None, None, None];
    }
}

#[napi]
pub fn spawn_detached(file: String, args: Vec<String>, cwd: Option<String>, env: Vec<RawChange>, verbatim: Option<String>) -> Later<()> {
    later(move || {
        if verbatim.as_ref().is_some_and(|line| line.contains(['\0', '\r', '\n'])) {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "a command line is one line"));
        }
        let command = command(&file, &args, cwd.as_deref(), &env)?;
        #[cfg(windows)]
        return match verbatim {
            Some(line) => faber_winproc::spawn_detached_verbatim(&command, line.as_ref()),
            None => faber_winproc::spawn_detached(&command),
        };
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            use std::process::Stdio;
            if verbatim.is_some() {
                return Err(io::ErrorKind::Unsupported.into());
            }
            let mut command = command;
            command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).process_group(0).spawn().map(drop)
        }
    })
}

#[napi]
pub fn resident_bytes(identities: Vec<Identity>) -> Later<Vec<f64>> {
    let identities: Vec<_> = identities.into_iter().map(|i| ProcessIdentity { pid: i.pid, created: i.created.get_u64().1 }).collect();
    later(move || identities.into_iter().map(|identity| process_tree::resident_bytes(identity).map(|bytes| bytes as f64)).collect())
}

#[napi]
pub fn held_bytes(identities: Vec<Identity>) -> Later<Vec<f64>> {
    let identities: Vec<_> = identities.into_iter().map(|i| ProcessIdentity { pid: i.pid, created: i.created.get_u64().1 }).collect();
    later(move || identities.into_iter().map(|identity| process_tree::held_bytes(identity).map(|bytes| bytes as f64)).collect())
}
