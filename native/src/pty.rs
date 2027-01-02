//! The project terminals: a pseudo-terminal through `portable-pty`, as `engine/src/engine/terminals/real.rs` opens it. Its
//! output and input cross to Node over private pipes, so a terminal nobody reads slows its own program and nothing else.

use crate::pipe::RawEnd;
use crate::process::{RawChange, RawTree, Stream, TreeState, executable, hold, plain};
use crate::{Later, Notify, closed, fail, later, lock};
use napi::bindgen_prelude::*;
use napi::threadsafe_function::ThreadsafeFunctionCallMode::NonBlocking;
use napi_derive::napi;
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::fs::File;
use std::io::{self, Read, Write};
use std::sync::{Arc, Mutex};
use std::thread;

/// The pseudo-terminal, gone when the shell ended, and its input while no thread uses it.
type Master = Arc<Mutex<Option<(Box<dyn MasterPty + Send>, Option<Box<dyn Write + Send>>)>>>;

#[napi(object)]
pub struct RawPtyOptions {
    pub file: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: Vec<RawChange>,
    pub cols: u16,
    pub rows: u16,
}

/// How the shell ended, and who wants to know.
#[derive(Default)]
struct Exit {
    code: Option<i32>,
    done: bool,
    tell: Option<Notify<Option<i32>>>,
}

#[napi]
pub struct RawPty {
    pid: u32,
    tree: Arc<TreeState>,
    master: Master,
    exit: Arc<Mutex<Exit>>,
    output: Mutex<Option<Stream>>,
    input: Mutex<Option<Stream>>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }
}

/// Node's end and ours. `input` says Node writes.
#[cfg(windows)]
fn pair(input: bool) -> io::Result<(Stream, File)> {
    faber_winproc::private_pair(input)
}
#[cfg(unix)]
fn pair(input: bool) -> io::Result<(Stream, File)> {
    let (reader, writer) = io::pipe()?;
    let (reader, writer) = (Stream::from(reader), Stream::from(writer));
    Ok(if input { (writer, reader.into()) } else { (reader, writer.into()) })
}

fn worker(name: &str, work: impl FnOnce() + Send + 'static) -> io::Result<()> {
    thread::Builder::new().name(name.into()).stack_size(256 * 1024).spawn(work).map(drop)
}

/// Keeps the program's name on it while this is open. One that cannot be read (an app alias) is launched all the same.
fn hold_name(file: &std::path::Path) -> Option<File> {
    let mut open = File::options();
    #[cfg(windows)]
    std::os::windows::fs::OpenOptionsExt::share_mode(&mut open, 1); // FILE_SHARE_READ
    open.read(true).open(file).ok()
}

fn open(options: RawPtyOptions) -> io::Result<RawPty> {
    plain(&options.args, &options.env)?;
    let file = executable(&options.file)?;
    // The launcher opens the home folder in place of one that is not there, and a search of PATHEXT for a program that is gone:
    // held open, this one cannot go between here and its start.
    let _program = hold_name(&file);
    if !std::path::Path::new(&options.cwd).is_dir() {
        return Err(io::ErrorKind::NotADirectory.into());
    }
    // The first terminal loads a `conpty.dll` by bare name when it finds one.
    #[cfg(windows)]
    faber_winproc::ignore_current_folder_libraries()?;
    #[cfg(windows)]
    faber_winproc::let_ctrl_c_through()?;
    let (output, mut to_node) = pair(false)?;
    let (input, mut from_node) = pair(true)?;
    let mut command = CommandBuilder::new(&file);
    command.args(&options.args);
    command.cwd(&options.cwd);
    for RawChange { name, value } in &options.env {
        match value {
            Some(value) => command.env(name, value),
            None => command.env_remove(name),
        }
    }
    let pair = native_pty_system().openpty(size(options.cols, options.rows)).map_err(io::Error::other)?;
    let mut child = pair.slave.spawn_command(command).map_err(io::Error::other)?;
    // The slave end belongs to the child now; keeping it here would keep the pseudo-terminal open after the shell ends.
    drop(pair.slave);
    let pid = child.process_id().ok_or_else(|| io::Error::other("the shell has no process id"))?;
    #[cfg(windows)]
    let held = child.as_raw_handle().ok_or_else(|| io::Error::other("the shell has no handle")).and_then(|raw| hold(pid, raw as isize));
    #[cfg(unix)]
    let held = hold(pid);
    // A shell that cannot be held would outlive its conversation: it does not run.
    let tree = match held {
        Ok(tree) => tree,
        Err(error) => {
            let _ = child.kill();
            return Err(error);
        }
    };
    let mut reader = pair.master.try_clone_reader().map_err(io::Error::other)?;
    let mut writer = pair.master.take_writer().map_err(io::Error::other)?;
    let master: Master = Arc::new(Mutex::new(Some((pair.master, None))));
    let exit = Arc::new(Mutex::new(Exit::default()));
    let (waiting_master, waiting_exit) = (master.clone(), exit.clone());
    // From here on a failure drops `tree`, which ends the shell.
    // The waiter notes how the shell ended, then lets the pseudo-terminal go. Windows reports no end of output until then,
    // and the reader keeps draining meanwhile so closing it cannot block on unread output.
    let waiter = thread::Builder::new().name("faber-terminal-wait".into()).stack_size(256 * 1024).spawn(move || {
        let status = child.wait();
        lock(&waiting_exit).code = status.ok().map(|status| status.exit_code() as i32);
        // Out of the lock first: closing waits for the reader, which waits for JavaScript, which may be asking to resize.
        let master = lock(&waiting_master).take();
        drop(master);
    })?;
    let reading_exit = exit.clone();
    worker("faber-terminal-read", move || {
        let mut buffer = [0u8; 8192];
        let mut wanted = true;
        while let Ok(n) = reader.read(&mut buffer) {
            if n == 0 {
                break;
            }
            // Nobody listens any more: keep draining all the same, or the pseudo-terminal could never close.
            wanted = wanted && to_node.write_all(&buffer[..n]).is_ok();
        }
        drop(to_node);
        let _ = waiter.join();
        let mut exit = lock(&reading_exit);
        exit.done = true;
        if let Some(tell) = exit.tell.take() {
            tell.call(exit.code, NonBlocking);
        }
    })?;
    let writing_master = master.clone();
    worker("faber-terminal-write", move || {
        let mut buffer = [0u8; 4096];
        while let Ok(n) = from_node.read(&mut buffer) {
            if n == 0 || writer.write_all(&buffer[..n]).and_then(|()| writer.flush()).is_err() {
                break;
            }
        }
        // Closing a terminal's input would end some shells, and ending `input` in JavaScript must not: it stays to the end.
        if let Some((_, input)) = lock(&writing_master).as_mut() {
            *input = Some(writer);
        }
    })?;
    Ok(RawPty { pid, tree, master, exit, output: Mutex::new(Some(output)), input: Mutex::new(Some(input)) })
}

#[napi]
pub fn open_pty(options: RawPtyOptions) -> Later<RawPty> {
    later(move || open(options))
}

#[napi]
impl RawPty {
    #[napi]
    pub fn pid(&self) -> u32 {
        self.pid
    }
    #[napi]
    pub fn tree(&self) -> RawTree {
        self.tree.clone().into()
    }
    #[napi]
    pub fn output(&self) -> Result<RawEnd> {
        Ok(lock(&self.output).take().ok_or_else(closed)?.into())
    }
    #[napi]
    pub fn input(&self) -> Result<RawEnd> {
        Ok(lock(&self.input).take().ok_or_else(closed)?.into())
    }
    #[napi]
    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        lock(&self.master).as_ref().ok_or_else(closed)?.0.resize(size(cols, rows)).map_err(|error| fail(io::Error::other(error)))
    }
    /// Calls `ended` once with the exit code, after all output was handed over.
    #[napi]
    pub fn watch(&self, ended: Function<Option<i32>, ()>) -> Result<()> {
        let tell: Notify<Option<i32>> = ended.build_threadsafe_function::<Option<i32>>().build()?;
        let mut exit = lock(&self.exit);
        if exit.done {
            tell.call(exit.code, NonBlocking);
        } else {
            exit.tell = Some(tell);
        }
        Ok(())
    }
}
