//! The pseudo-terminal the app uses: ConPTY on Windows and a Unix pty elsewhere, through the `portable-pty` crate. The shell
//! is started directly (no command line built from input) and held the way a CLI is: in a job that kills everything in it
//! when closed on Windows, in its own process group elsewhere.

use super::{Backend, Pty, Sink, Spawn, Writer};
use crate::proc::{Containment, contain_pty};
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::io::{self, Read};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub struct PortablePty;

type Master = Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>;

struct Live {
    writer: Writer,
    master: Master,
    tree: Containment,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// What the shell must not inherit: a Claude Code session's marks (it is the person's own shell, not a session of one) and
/// Faber's own switches.
fn inherited_but_not_passed(name: &str) -> bool {
    name.starts_with("FABER_") || crate::signals::CLAUDE_SESSION_VARS.iter().any(|var| var.eq_ignore_ascii_case(name))
}

impl Backend for PortablePty {
    fn open(&self, spec: &Spawn, sink: Sink) -> io::Result<Box<dyn Pty>> {
        let pair = native_pty_system().openpty(size(spec.cols, spec.rows)).map_err(io::Error::other)?;
        let mut command = CommandBuilder::new(&spec.program);
        command.args(&spec.args);
        command.cwd(&spec.cwd);
        for (name, _) in std::env::vars_os() {
            if name.to_str().is_some_and(inherited_but_not_passed) {
                command.env_remove(&name);
            }
        }
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        let mut child = pair.slave.spawn_command(command).map_err(io::Error::other)?;
        // The slave end belongs to the child now; keeping it here would keep the pseudo-terminal open after the shell ends.
        drop(pair.slave);
        let pid = child.process_id().ok_or_else(|| io::Error::other("the shell has no process id"))?;
        #[cfg(windows)]
        let handle = child.as_raw_handle().map(|raw| raw as isize);
        #[cfg(not(windows))]
        let handle = None;
        // A shell that cannot be held would outlive its conversation: it does not run.
        let tree = match contain_pty(pid, handle) {
            Ok(tree) => tree,
            Err(err) => {
                let _ = child.kill();
                return Err(err);
            }
        };
        let mut reader = pair.master.try_clone_reader().map_err(io::Error::other)?;
        let writer = pair.master.take_writer().map_err(io::Error::other)?;
        let master: Master = Arc::new(Mutex::new(Some(pair.master)));
        let code = Arc::new(Mutex::new(None));
        // The waiter notes how the shell ended, then lets the pseudo-terminal go. Windows reports no end of output until
        // then, and the reader keeps draining meanwhile so closing it cannot block on unread output.
        let (waiting_master, waiting_code) = (master.clone(), code.clone());
        thread::Builder::new().name("faber-terminal-wait".into()).spawn(move || {
            let status = child.wait();
            *lock(&waiting_code) = status.ok().map(|s| s.exit_code() as i32);
            drop(lock(&waiting_master).take());
        })?;
        thread::Builder::new().name("faber-terminal-read".into()).spawn(move || {
            let mut buffer = [0u8; 8192];
            while let Ok(n) = reader.read(&mut buffer) {
                if n == 0 {
                    break;
                }
                (sink.data)(&buffer[..n]);
            }
            // Where the end of output comes before the waiter has noted the exit, give it a moment.
            for _ in 0..20 {
                if lock(&code).is_some() {
                    break;
                }
                thread::sleep(Duration::from_millis(10));
            }
            (sink.exit)(*lock(&code));
        })?;
        Ok(Box::new(Live { writer: Arc::new(Mutex::new(writer)), master, tree }))
    }
}

impl Pty for Live {
    fn writer(&mut self) -> Writer {
        self.writer.clone()
    }

    fn resize(&mut self, cols: u16, rows: u16) -> io::Result<()> {
        match lock(&self.master).as_ref() {
            Some(master) => master.resize(size(cols, rows)).map_err(io::Error::other),
            None => Err(io::Error::other("the shell ended")),
        }
    }

    fn end(&mut self) {
        self.tree.end();
    }

    fn ended(&mut self) -> bool {
        self.tree.confirm_stopped().unwrap_or(false)
    }
}
