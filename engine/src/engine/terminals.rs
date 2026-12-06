//! The person's own interactive terminal: one pseudo-terminal per project conversation, owned here so it dies with its
//! conversation and with Faber. Only the window's screen sends the commands that reach it (`Screen` reach, R499): the AI
//! cannot start one, type into one or read one, and what a terminal prints is shown to the person and never enters a
//! model's context.
//!
//! The pseudo-terminal sits behind two small traits (`Backend`, `Pty`) so the engine's tests drive a fake one and no unit
//! test starts a process; `real.rs`'s `PortablePty` is the one the app uses. The shell is started directly, never through a
//! command line built from input.

use std::collections::{HashMap, VecDeque};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

mod real;
pub use real::PortablePty;

/// What a terminal keeps to repaint itself when the person comes back to the tab.
pub const REPLAY_BYTES: usize = 256 * 1024;
/// The most one write may carry (a paste is cut here; the screen sends longer ones in pieces).
pub const WRITE_MAX: usize = 64 * 1024;
/// The most one event carries; a burst larger than this goes out in several.
pub const EVENT_MAX: usize = 256 * 1024;
/// Output reaches the screen at most once per frame.
const FRAME: Duration = Duration::from_millis(16);
/// How long closing waits for the whole tree to be gone.
const CLOSE_WAIT: Duration = Duration::from_millis(2000);
/// How many reads of the shell's output wait for the screen's pump before the shell itself is made to wait.
const CHANNEL_CHUNKS: usize = 64;
pub const COLS: std::ops::RangeInclusive<u16> = 2..=500;
pub const ROWS: std::ops::RangeInclusive<u16> = 1..=200;

/// What starts the shell: the executable itself, its arguments and its folder.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Spawn {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub cols: u16,
    pub rows: u16,
}

/// What a pseudo-terminal tells the registry: bytes the shell printed, and that it ended.
pub struct Sink {
    pub data: DataFn,
    pub exit: Box<dyn Fn(Option<i32>) + Send + Sync>,
}

type DataFn = Box<dyn Fn(&[u8]) + Send + Sync>;

/// A terminal's input, shared so the registry can write without holding its map.
pub type Writer = Arc<Mutex<Box<dyn io::Write + Send>>>;

/// One open pseudo-terminal.
pub trait Pty: Send {
    /// Where what the person types goes. It is its own handle, so a write that waits for a shell that is not reading blocks
    /// only other writes: closing and ending never wait for it.
    fn writer(&mut self) -> Writer;
    fn resize(&mut self, cols: u16, rows: u16) -> io::Result<()>;
    /// Asks for the whole process tree to end.
    fn end(&mut self);
    /// Whether the whole tree is gone.
    fn ended(&mut self) -> bool;
}

/// Opens pseudo-terminals. The app's is `PortablePty`; the tests' is a fake.
pub trait Backend: Send + Sync {
    fn open(&self, spec: &Spawn, sink: Sink) -> io::Result<Box<dyn Pty>>;
}

/// What the screen hears, for the conversation named.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    Data { conversation: String, text: String },
    Exit { conversation: String, code: Option<i32> },
}

pub type Events = Arc<dyn Fn(Event) + Send + Sync>;

/// What opening answers: where, with what, and what the terminal printed before (for a repaint).
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    pub shell: String,
    pub cwd: String,
    pub replay: String,
    /// False when the terminal was already open and the screen attached to it again.
    pub fresh: bool,
}

enum Msg {
    Bytes(Vec<u8>),
    Exit(Option<i32>),
}

struct Session {
    pty: Box<dyn Pty>,
    writer: Writer,
    ring: Arc<Mutex<Ring>>,
    attached: Arc<std::sync::atomic::AtomicBool>,
    shell: String,
    cwd: String,
    /// Tells a late exit of an older terminal of the same conversation apart from this one.
    generation: u64,
}

struct Inner {
    backend: Mutex<Arc<dyn Backend>>,
    events: Events,
    sessions: Mutex<HashMap<String, Session>>,
    generation: std::sync::atomic::AtomicU64,
}

/// The terminals of every conversation, by conversation id.
pub struct Terminals {
    inner: Arc<Inner>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Terminals {
    pub fn new(events: Events) -> Self {
        Self::with_backend(events, Arc::new(PortablePty))
    }

    pub fn with_backend(events: Events, backend: Arc<dyn Backend>) -> Self {
        Self { inner: Arc::new(Inner { backend: Mutex::new(backend), events, sessions: Mutex::default(), generation: Default::default() }) }
    }

    /// Tests: every terminal opened afterwards is a fake.
    #[doc(hidden)]
    pub fn set_backend(&self, backend: Arc<dyn Backend>) {
        *lock(&self.inner.backend) = backend;
    }

    /// Opens the conversation's terminal, or attaches to the one it has: it is resized to the screen's size and answers what
    /// it printed before.
    pub fn open(&self, conversation: &str, spec: Spawn, shell: &str) -> Result<Opened, &'static str> {
        let (cols, rows) = (spec.cols.clamp(*COLS.start(), *COLS.end()), spec.rows.clamp(*ROWS.start(), *ROWS.end()));
        let mut sessions = lock(&self.inner.sessions);
        if let Some(session) = sessions.get_mut(conversation) {
            let _ = session.pty.resize(cols, rows);
            session.attached.store(true, std::sync::atomic::Ordering::Release);
            let replay = lock(&session.ring).replay();
            return Ok(Opened { shell: session.shell.clone(), cwd: session.cwd.clone(), replay, fresh: false });
        }
        let ring = Arc::new(Mutex::new(Ring::default()));
        let attached = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let generation = self.inner.generation.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        // Bounded: a shell that prints faster than the screen takes it waits, as it would on a real terminal.
        let (tx, rx) = mpsc::sync_channel::<Msg>(CHANNEL_CHUNKS);
        let (data_tx, exit_tx) = (Mutex::new(tx.clone()), Mutex::new(tx));
        let sink = Sink {
            data: {
                let ring = ring.clone();
                Box::new(move |bytes| {
                    lock(&ring).push(bytes);
                    let _ = lock(&data_tx).send(Msg::Bytes(bytes.to_vec()));
                })
            },
            exit: Box::new(move |code| {
                let _ = lock(&exit_tx).send(Msg::Exit(code));
            }),
        };
        let spec = Spawn { cols, rows, ..spec };
        let backend = lock(&self.inner.backend).clone();
        let mut pty = backend.open(&spec, sink).map_err(|_| "error.terminal.open")?;
        let writer = pty.writer();
        let cwd = spec.cwd.to_string_lossy().into_owned();
        sessions.insert(
            conversation.to_string(),
            Session { pty, writer, ring: ring.clone(), attached: attached.clone(), shell: shell.to_string(), cwd: cwd.clone(), generation },
        );
        let (inner, id) = (self.inner.clone(), conversation.to_string());
        thread::Builder::new()
            .name("faber-terminal-output".into())
            .spawn(move || pump(rx, &id, generation, &inner, &attached))
            .map_err(|_| "error.terminal.open")?;
        Ok(Opened { shell: shell.to_string(), cwd, replay: String::new(), fresh: true })
    }

    pub fn write(&self, conversation: &str, data: &str) -> Result<(), &'static str> {
        if data.len() > WRITE_MAX {
            return Err("error.host.badArgs");
        }
        // The map is released before the write: a shell that is not reading would otherwise hold every other command.
        let writer = lock(&self.inner.sessions).get(conversation).ok_or("error.terminal.none")?.writer.clone();
        let mut writer = lock(&writer);
        writer.write_all(data.as_bytes()).and_then(|()| writer.flush()).map_err(|_| "error.terminal.none")
    }

    pub fn resize(&self, conversation: &str, cols: u16, rows: u16) -> Result<(), &'static str> {
        let mut sessions = lock(&self.inner.sessions);
        let session = sessions.get_mut(conversation).ok_or("error.terminal.none")?;
        session
            .pty
            .resize(cols.clamp(*COLS.start(), *COLS.end()), rows.clamp(*ROWS.start(), *ROWS.end()))
            .map_err(|_| "error.terminal.none")
    }

    /// The screen stopped listening: the shell goes on and its output only goes to the replay.
    pub fn detach(&self, conversation: &str) {
        if let Some(session) = lock(&self.inner.sessions).get(conversation) {
            session.attached.store(false, std::sync::atomic::Ordering::Release);
        }
    }

    pub fn is_open(&self, conversation: &str) -> bool {
        lock(&self.inner.sessions).contains_key(conversation)
    }

    pub fn count(&self) -> usize {
        lock(&self.inner.sessions).len()
    }

    /// Ends the conversation's terminal and waits until its whole tree is gone. A tree that is not confirmed gone stays
    /// recorded, so the person can try again.
    pub fn close(&self, conversation: &str) -> Result<(), &'static str> {
        let Some(mut session) = lock(&self.inner.sessions).remove(conversation) else { return Ok(()) };
        if end_and_wait(&mut *session.pty, CLOSE_WAIT) {
            return Ok(());
        }
        lock(&self.inner.sessions).insert(conversation.to_string(), session);
        Err("error.terminal.close")
    }

    /// Asks the terminals of the conversations `gone` names to end, without waiting: a deleted conversation or project. What
    /// is left of the tree is confirmed by the job object at the latest when Faber ends.
    pub fn end_where(&self, gone: impl Fn(&str) -> bool) {
        let mut sessions = lock(&self.inner.sessions);
        let ids: Vec<String> = sessions.keys().filter(|id| gone(id)).cloned().collect();
        for id in ids {
            if let Some(mut session) = sessions.remove(&id) {
                session.pty.end();
            }
        }
    }

    /// Ends every terminal (Quit), waiting at most `wait` for all of them together. True when every tree is confirmed gone.
    pub fn close_all(&self, wait: Duration) -> bool {
        let mut sessions: Vec<Session> = lock(&self.inner.sessions).drain().map(|(_, s)| s).collect();
        for session in &mut sessions {
            session.pty.end();
        }
        let deadline = Instant::now() + wait;
        sessions.iter_mut().all(|s| {
            loop {
                if s.pty.ended() {
                    break true;
                }
                if Instant::now() >= deadline {
                    break false;
                }
                thread::sleep(Duration::from_millis(10));
            }
        })
    }
}

fn end_and_wait(pty: &mut dyn Pty, wait: Duration) -> bool {
    pty.end();
    let deadline = Instant::now() + wait;
    loop {
        if pty.ended() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        thread::sleep(Duration::from_millis(10));
    }
}

/// One thread per terminal: gathers what the shell printed for one frame, then tells the screen once. It ends with the shell.
fn pump(rx: mpsc::Receiver<Msg>, conversation: &str, generation: u64, inner: &Inner, attached: &std::sync::atomic::AtomicBool) {
    let mut carry = Utf8Carry::default();
    let mut exit = None;
    'run: loop {
        let mut batch = match rx.recv() {
            Ok(Msg::Bytes(bytes)) => bytes,
            Ok(Msg::Exit(code)) => {
                exit = Some(code);
                break;
            }
            Err(_) => break,
        };
        let deadline = Instant::now() + FRAME;
        loop {
            match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(Msg::Bytes(bytes)) => batch.extend_from_slice(&bytes),
                Ok(Msg::Exit(code)) => {
                    exit = Some(code);
                    send(inner, conversation, attached, carry.push(&batch));
                    break 'run;
                }
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    send(inner, conversation, attached, carry.push(&batch));
                    break 'run;
                }
            }
        }
        send(inner, conversation, attached, carry.push(&batch));
    }
    let mut sessions = lock(&inner.sessions);
    if sessions.get(conversation).is_some_and(|s| s.generation == generation) {
        sessions.remove(conversation);
    }
    drop(sessions);
    if let Some(code) = exit {
        (inner.events)(Event::Exit { conversation: conversation.to_string(), code });
    }
}

fn send(inner: &Inner, conversation: &str, attached: &std::sync::atomic::AtomicBool, text: String) {
    if text.is_empty() || !attached.load(std::sync::atomic::Ordering::Acquire) {
        return;
    }
    let mut rest = text.as_str();
    while !rest.is_empty() {
        let mut end = rest.len().min(EVENT_MAX);
        while !rest.is_char_boundary(end) {
            end -= 1;
        }
        (inner.events)(Event::Data { conversation: conversation.to_string(), text: rest[..end].to_string() });
        rest = &rest[end..];
    }
}

/// Text from bytes that may end inside a character: the incomplete end waits for the next bytes.
#[derive(Default)]
struct Utf8Carry(Vec<u8>);

impl Utf8Carry {
    fn push(&mut self, bytes: &[u8]) -> String {
        self.0.extend_from_slice(bytes);
        let keep = match std::str::from_utf8(&self.0) {
            Ok(_) => 0,
            Err(e) if e.error_len().is_none() => self.0.len() - e.valid_up_to(),
            Err(_) => 0,
        };
        let ready: Vec<u8> = self.0.drain(..self.0.len() - keep).collect();
        String::from_utf8_lossy(&ready).into_owned()
    }
}

/// The last `REPLAY_BYTES` of what a terminal printed.
#[derive(Default)]
pub struct Ring {
    bytes: VecDeque<u8>,
    cut: bool,
}

impl Ring {
    pub fn push(&mut self, bytes: &[u8]) {
        self.bytes.extend(bytes);
        let over = self.bytes.len().saturating_sub(REPLAY_BYTES);
        if over > 0 {
            self.bytes.drain(..over);
            self.cut = true;
        }
    }

    pub fn len(&self) -> usize {
        self.bytes.len()
    }

    pub fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }

    /// What to paint again: from the first whole line when the start was cut, and without the sequences that make an
    /// emulator answer into the shell or touch the clipboard.
    pub fn replay(&self) -> String {
        let all: Vec<u8> = self.bytes.iter().copied().collect();
        let start = if self.cut { all.iter().position(|b| *b == b'\n').map_or(0, |p| p + 1) } else { 0 };
        String::from_utf8_lossy(&strip_queries(&all[start..])).into_owned()
    }
}

/// Removes from stored output what would make an emulator reply into the shell or write to the clipboard when painted again:
/// status, attribute and mode reports, the version and the title queries, colour queries, clipboard sequences and device
/// control strings. Colours, cursor moves, titles that are set and links stay.
pub fn strip_queries(input: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    let mut i = 0;
    while i < input.len() {
        // U+0080 to U+009F are the one-character forms of ESC [, ESC ] and ESC P that the emulator also reads: none is stored.
        if input[i] == 0xc2 && input.get(i + 1).is_some_and(|b| (0x80..=0x9f).contains(b)) {
            i += 2;
            continue;
        }
        if input[i] != 0x1b {
            out.push(input[i]);
            i += 1;
            continue;
        }
        let Some(&kind) = input.get(i + 1) else { break };
        match kind {
            b'[' => {
                let mut j = i + 2;
                while j < input.len() && (0x30..=0x3f).contains(&input[j]) {
                    j += 1;
                }
                let params_end = j;
                while j < input.len() && (0x20..=0x2f).contains(&input[j]) {
                    j += 1;
                }
                let Some(&fin) = input.get(j) else { break };
                if !(0x40..=0x7e).contains(&fin) {
                    // Not a sequence: keep the bytes as they came.
                    out.extend_from_slice(&input[i..j]);
                    i = j;
                    continue;
                }
                if !csi_is_query(&input[i + 2..params_end], &input[params_end..j], fin) {
                    out.extend_from_slice(&input[i..=j]);
                }
                i = j + 1;
            }
            b']' | b'P' | b'X' | b'^' | b'_' => {
                // A string ends at BEL or ESC \; one never closed ends the stored text.
                let mut j = i + 2;
                let end = loop {
                    match input.get(j) {
                        None => break None,
                        Some(0x07) => break Some((j, j + 1)),
                        Some(0x1b) if input.get(j + 1) == Some(&b'\\') => break Some((j, j + 2)),
                        _ => j += 1,
                    }
                };
                let Some((body_end, next)) = end else { break };
                if kind == b']' && !osc_is_dropped(&input[i + 2..body_end]) {
                    out.extend_from_slice(&input[i..next]);
                }
                i = next;
            }
            b'Z' => i += 2,
            _ => {
                out.extend_from_slice(&input[i..i + 2]);
                i += 2;
            }
        }
    }
    out
}

fn csi_is_query(params: &[u8], inter: &[u8], fin: u8) -> bool {
    let first = params.first().copied();
    match fin {
        b'n' | b'c' => true,
        b't' => params.split(|b| *b == b';').next().is_some_and(|p| matches!(p, b"18" | b"19" | b"20" | b"21" | b"22" | b"23")),
        b'q' => first == Some(b'>'),
        b'p' => inter.contains(&b'$'),
        b'u' => first == Some(b'?'),
        _ => false,
    }
}

fn osc_is_dropped(body: &[u8]) -> bool {
    let number: Vec<u8> = body.iter().copied().take_while(u8::is_ascii_digit).collect();
    number == b"52" || body.windows(2).any(|w| w == b";?")
}

/// A shell chosen by the setting, as the program to start and its arguments.
pub fn resolve_shell(
    choice: &str,
    windows: bool,
    macos: bool,
    env: &dyn Fn(&str) -> Option<String>,
    is_file: &dyn Fn(&Path) -> bool,
    cwd: &Path,
) -> Option<(PathBuf, Vec<String>, String)> {
    let outside = |p: &Path| p.is_absolute() && !crate::project::git::path_within(p, cwd);
    let on_path = |name: &str| -> Option<PathBuf> {
        let path = env("PATH")?;
        std::env::split_paths(&path).map(|dir| dir.join(name)).find(|p| outside(p) && is_file(p))
    };
    if windows {
        let system = env("SystemRoot").or_else(|| env("windir")).unwrap_or_else(|| "C:\\Windows".into());
        let system = PathBuf::from(system).join("System32");
        let powershell = system.join("WindowsPowerShell").join("v1.0").join("powershell.exe");
        let pick = match choice {
            "cmd" => Some((system.join("cmd.exe"), Vec::new(), "cmd")),
            "powershell" => Some((powershell.clone(), vec!["-NoLogo".into()], "Windows PowerShell")),
            "pwsh" => on_path("pwsh.exe").map(|p| (p, vec!["-NoLogo".to_string()], "PowerShell 7")),
            _ => on_path("pwsh.exe").map(|p| (p, vec!["-NoLogo".to_string()], "PowerShell 7")).or(Some((
                powershell,
                vec!["-NoLogo".into()],
                "Windows PowerShell",
            ))),
        };
        return pick.filter(|(p, _, _)| is_file(p)).map(|(p, a, name)| (p, a, name.to_string()));
    }
    let named = |name: &str| -> Option<PathBuf> {
        ["/bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"].iter().map(|dir| Path::new(dir).join(name)).find(|p| is_file(p))
    };
    let program = match choice {
        "bash" | "zsh" | "fish" | "sh" => named(choice),
        _ => env("SHELL").map(PathBuf::from).filter(|p| p.is_absolute() && is_file(p)).or_else(|| named("sh")),
    }?;
    let label = program.file_name().map_or_else(|| "shell".to_string(), |n| n.to_string_lossy().into_owned());
    // macOS opens a login shell, as its own Terminal does, so the person's PATH is the one they know.
    let args = if macos { vec!["-l".to_string()] } else { Vec::new() };
    Some((program, args, label))
}

/// The fake pseudo-terminal the engine's tests share: it records what it is told, prints what a test pushes and starts no process.
#[cfg(test)]
mod wiring_tests;

#[cfg(test)]
pub(crate) mod fake {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[derive(Default)]
    pub struct Fake {
        pub written: Arc<Mutex<Vec<u8>>>,
        pub sizes: Arc<Mutex<Vec<(u16, u16)>>>,
        pub ended: Arc<AtomicBool>,
        /// While set, a write waits, as one does for a shell that is not reading its input.
        pub blocked: Arc<AtomicBool>,
        /// Every terminal's sink, kept alive: dropping one would look like its shell ending.
        pub sink: Mutex<Vec<Sink>>,
        pub opened: Mutex<Vec<Spawn>>,
    }

    struct FakePty {
        sizes: Arc<Mutex<Vec<(u16, u16)>>>,
        ended: Arc<AtomicBool>,
        stubborn: bool,
        writer: Writer,
    }

    struct FakeWriter {
        written: Arc<Mutex<Vec<u8>>>,
        blocked: Arc<AtomicBool>,
    }

    impl io::Write for FakeWriter {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            while self.blocked.load(Ordering::Acquire) {
                thread::sleep(Duration::from_millis(5));
            }
            lock(&self.written).extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl Pty for FakePty {
        fn writer(&mut self) -> Writer {
            self.writer.clone()
        }
        fn resize(&mut self, cols: u16, rows: u16) -> io::Result<()> {
            lock(&self.sizes).push((cols, rows));
            Ok(())
        }
        fn end(&mut self) {
            if !self.stubborn {
                self.ended.store(true, Ordering::Release);
            }
        }
        fn ended(&mut self) -> bool {
            self.ended.load(Ordering::Acquire)
        }
    }

    pub struct FakeBackend(pub Arc<Fake>, pub bool);

    impl Backend for FakeBackend {
        fn open(&self, spec: &Spawn, sink: Sink) -> io::Result<Box<dyn Pty>> {
            lock(&self.0.opened).push(spec.clone());
            lock(&self.0.sink).push(sink);
            let writer: Box<dyn io::Write + Send> =
                Box::new(FakeWriter { written: self.0.written.clone(), blocked: self.0.blocked.clone() });
            Ok(Box::new(FakePty {
                sizes: self.0.sizes.clone(),
                ended: self.0.ended.clone(),
                stubborn: self.1,
                writer: Arc::new(Mutex::new(writer)),
            }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fake::{Fake, FakeBackend};
    use super::*;
    use std::sync::atomic::Ordering;
    use std::sync::mpsc::{Receiver, Sender, channel};

    fn rig(stubborn: bool) -> (Terminals, Arc<Fake>, Receiver<Event>) {
        let fake = Arc::new(Fake::default());
        let (tx, rx): (Sender<Event>, _) = channel();
        let tx = Mutex::new(tx);
        let terminals = Terminals::with_backend(Arc::new(move |e| drop(lock(&tx).send(e))), Arc::new(FakeBackend(fake.clone(), stubborn)));
        (terminals, fake, rx)
    }

    fn spec() -> Spawn {
        Spawn { program: "shell".into(), args: vec![], cwd: "work".into(), cols: 80, rows: 24 }
    }

    fn print(fake: &Fake, bytes: &[u8]) {
        (lock(&fake.sink).last().unwrap().data)(bytes);
    }

    fn next(rx: &Receiver<Event>) -> Event {
        rx.recv_timeout(Duration::from_secs(5)).expect("the screen hears the terminal")
    }

    #[test]
    fn a_conversation_opens_writes_resizes_and_closes_its_terminal() {
        let (terminals, fake, _rx) = rig(false);
        let opened = terminals.open("c1", spec(), "PowerShell 7").unwrap();
        assert!(opened.fresh && opened.replay.is_empty() && opened.shell == "PowerShell 7");
        assert!(terminals.is_open("c1") && !terminals.is_open("c2"));
        terminals.write("c1", "echo hi\r").unwrap();
        assert_eq!(lock(&fake.written).as_slice(), b"echo hi\r");
        terminals.resize("c1", 1000, 0).unwrap();
        assert_eq!(lock(&fake.sizes).last(), Some(&(500, 1)), "a size is clamped, never refused or trusted");
        assert_eq!(terminals.write("c2", "x"), Err("error.terminal.none"));
        assert_eq!(terminals.write("c1", &"x".repeat(WRITE_MAX + 1)), Err("error.host.badArgs"));
        assert_eq!(terminals.close("c1"), Ok(()));
        assert!(fake.ended.load(Ordering::Acquire) && !terminals.is_open("c1"));
        assert_eq!(terminals.close("c1"), Ok(()), "closing what is not open is nothing");
    }

    #[test]
    fn opening_again_attaches_and_repaints_without_the_queries() {
        let (terminals, fake, rx) = rig(false);
        terminals.open("c1", spec(), "sh").unwrap();
        print(&fake, b"\x1b[6nready\r\n\x1b]11;?\x07\x1b]52;c;aGk=\x07\x1b[31mred\x1b[0m\r\n");
        assert!(
            matches!(next(&rx), Event::Data { text, .. } if text.contains("\x1b[6n")),
            "live output is untouched: a pseudo-console needs its answers"
        );
        terminals.detach("c1");
        print(&fake, b"later\r\n");
        let again = terminals.open("c1", Spawn { cols: 100, rows: 30, ..spec() }, "sh").unwrap();
        assert!(!again.fresh);
        assert_eq!(again.replay, "ready\r\n\x1b[31mred\x1b[0m\r\nlater\r\n");
        assert_eq!(lock(&fake.sizes).last(), Some(&(100, 30)));
        assert_eq!(lock(&fake.opened).len(), 1, "attaching starts no second shell");
    }

    #[test]
    fn output_reaches_the_screen_once_per_frame_whole_and_capped() {
        let (terminals, fake, rx) = rig(false);
        terminals.open("c1", spec(), "sh").unwrap();
        for _ in 0..200 {
            print(&fake, b"x");
        }
        let (mut text, mut events) = (String::new(), 0);
        while text.len() < 200 {
            let Event::Data { text: part, .. } = next(&rx) else { panic!("data") };
            text += &part;
            events += 1;
        }
        assert!(events < 20, "{events} events for 200 writes: a burst is gathered into frames");
        // A character cut between two reads is held until it is whole.
        let euro = "€".as_bytes();
        print(&fake, &euro[..2]);
        print(&fake, &euro[2..]);
        assert_eq!(next(&rx), Event::Data { conversation: "c1".into(), text: "€".into() });
        // A flood goes out in events no larger than the cap, and the replay keeps only its tail.
        let flood = vec![b'x'; EVENT_MAX * 2 + 10];
        print(&fake, &flood);
        let mut heard = 0;
        while heard < flood.len() {
            let Event::Data { text, .. } = next(&rx) else { panic!("data") };
            assert!(text.len() <= EVENT_MAX);
            heard += text.len();
        }
        print(&fake, &vec![b'y'; REPLAY_BYTES]);
        let ring = lock(&terminals.inner.sessions).get("c1").unwrap().ring.clone();
        assert_eq!(lock(&ring).len(), REPLAY_BYTES, "the replay never holds more than its cap");
        assert!(lock(&ring).replay().ends_with('y'));
    }

    #[test]
    fn a_detached_terminal_keeps_running_and_tells_the_screen_nothing() {
        let (terminals, fake, rx) = rig(false);
        terminals.open("c1", spec(), "sh").unwrap();
        terminals.detach("c1");
        print(&fake, b"quiet");
        (lock(&fake.sink).last().unwrap().exit)(Some(0));
        assert_eq!(next(&rx), Event::Exit { conversation: "c1".into(), code: Some(0) }, "only the end is heard");
        assert!(!terminals.is_open("c1"), "a shell that ended is no longer open");
    }

    #[test]
    fn a_terminal_dies_with_its_conversation_the_project_and_faber() {
        let (terminals, fake, _rx) = rig(false);
        for id in ["keep", "gone", "project"] {
            terminals.open(id, spec(), "sh").unwrap();
        }
        terminals.end_where(|id| id == "gone" || id == "project");
        assert!(terminals.is_open("keep"), "another conversation's terminal stays");
        assert!(!terminals.is_open("gone"), "a deleted conversation's terminal ends");
        assert!(!terminals.is_open("project"), "a removed project's terminal ends");
        assert!(fake.ended.load(Ordering::Acquire), "the whole tree was asked to end");
        assert!(terminals.close_all(Duration::from_millis(200)) && terminals.count() == 0);
    }

    #[test]
    fn a_tree_that_will_not_end_stays_listed_for_another_try() {
        let (terminals, _fake, _rx) = rig(true);
        terminals.open("c1", spec(), "sh").unwrap();
        assert_eq!(terminals.close("c1"), Err("error.terminal.close"));
        assert!(terminals.is_open("c1"));
        assert!(!terminals.close_all(Duration::from_millis(30)), "Quit says when a tree could not be confirmed");
    }

    #[test]
    fn stored_output_loses_what_makes_an_emulator_answer_or_write_the_clipboard() {
        let strip = |s: &str| String::from_utf8(strip_queries(s.as_bytes())).unwrap();
        for query in [
            "\x1b[6n",
            "\x1b[?6n",
            "\x1b[c",
            "\x1b[>0c",
            "\x1b[=c",
            "\x1b[>q",
            "\x1b[21t",
            "\x1b[18t",
            "\x1b[?25$p",
            "\x1b[?u",
            "\x1bZ",
            "\x1b]10;?\x07",
            "\x1b]11;?\x1b\\",
            "\x1b]4;1;?\x07",
            "\x1b]52;c;SGVsbG8=\x07",
            "\x1b]52;c;?\x07",
            "\x1bP$qm\x1b\\",
        ] {
            assert_eq!(strip(&format!("a{query}b")), "ab", "{query:?}");
        }
        for keep in [
            "\x1b[31mred\x1b[0m",
            "\x1b[2J\x1b[H",
            "\x1b[?25l",
            "\x1b]0;a title\x07",
            "\x1b]8;;https://example.org\x07link\x1b]8;;\x07",
            "\x1b[1;5H",
            "\x1b7\x1b8",
            "plain ä text",
        ] {
            assert_eq!(strip(keep), keep, "{keep:?}");
        }
        assert_eq!(strip("ok\x1b]52;c;never closed"), "ok", "a sequence cut off at the end is dropped, not stored half");
        assert_eq!(strip("ok\x1b"), "ok");
    }

    #[test]
    fn the_shell_is_a_fixed_choice_found_outside_the_project_folder() {
        let root = if cfg!(windows) { PathBuf::from("C:\\") } else { PathBuf::from("/") };
        let at = |parts: &[&str]| parts.iter().fold(root.clone(), |p, part| p.join(part));
        let files = |list: Vec<PathBuf>| move |p: &Path| list.iter().any(|f| f == p);
        let path = std::env::join_paths([at(&["work", "bin"]), at(&["tools"])]).unwrap().to_string_lossy().into_owned();
        let (system, shell) = (at(&["Windows"]).to_string_lossy().into_owned(), at(&["bin", "zsh"]).to_string_lossy().into_owned());
        let env = |name: &str| match name {
            "PATH" => Some(path.clone()),
            "SystemRoot" => Some(system.clone()),
            "SHELL" => Some(shell.clone()),
            _ => None,
        };
        let cwd = at(&["work"]);
        let windows_ps = at(&["Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"]);
        // Windows: PowerShell 7 when it is installed outside the project, else Windows PowerShell.
        let planted = files(vec![at(&["work", "bin", "pwsh.exe"]), windows_ps.clone()]);
        let (program, args, name) = resolve_shell("", true, false, &env, &planted, &cwd).unwrap();
        assert!(name == "Windows PowerShell" && program == windows_ps && args == ["-NoLogo"], "a pwsh.exe inside the folder is never run");
        let installed = files(vec![at(&["tools", "pwsh.exe"]), windows_ps, at(&["Windows", "System32", "cmd.exe"])]);
        assert_eq!(resolve_shell("", true, false, &env, &installed, &cwd).unwrap().2, "PowerShell 7");
        assert_eq!(resolve_shell("cmd", true, false, &env, &installed, &cwd).unwrap().2, "cmd");
        assert_eq!(
            resolve_shell("../evil.exe", true, false, &env, &installed, &cwd).unwrap().2,
            "PowerShell 7",
            "a free path is not a choice: it is the default"
        );
        // Elsewhere: the person's own shell, with a login shell on macOS.
        // The search directories are Unix paths, so the named shells are checked with Unix paths on every host; the one the
        // environment names must be absolute, which a Unix path is only on Unix.
        let at_unix = |name: &str| Path::new(name).to_path_buf();
        let unix = files(vec![at_unix("/bin/zsh"), at_unix("/bin/sh"), at_unix("/usr/bin/bash")]);
        assert_eq!(resolve_shell("bash", false, false, &env, &unix, &cwd).unwrap().0, at_unix("/usr/bin").join("bash"));
        assert_eq!(resolve_shell("fish", false, false, &env, &unix, &cwd), None);
        assert_eq!(resolve_shell("", false, false, &|_| None, &unix, &cwd).unwrap().0, at_unix("/bin").join("sh"), "no SHELL: sh");
        #[cfg(unix)]
        assert_eq!(
            resolve_shell("", false, true, &|n| (n == "SHELL").then(|| "/bin/zsh".to_string()), &unix, &cwd).unwrap(),
            (at_unix("/bin/zsh"), vec!["-l".to_string()], "zsh".to_string())
        );
    }

    #[test]
    fn a_write_that_waits_for_the_shell_holds_no_other_command() {
        let (terminals, fake, _rx) = rig(false);
        let terminals = Arc::new(terminals);
        terminals.open("stuck", spec(), "sh").unwrap();
        terminals.open("other", spec(), "sh").unwrap();
        fake.blocked.store(true, Ordering::Release);
        let writing = {
            let terminals = terminals.clone();
            thread::spawn(move || terminals.write("stuck", "a paste"))
        };
        // Give the write time to be inside the shell's input; every other command must still answer at once.
        thread::sleep(Duration::from_millis(100));
        let started = Instant::now();
        assert!(terminals.is_open("other") && terminals.resize("other", 90, 20).is_ok());
        terminals.end_where(|id| id == "other");
        assert!(!terminals.is_open("other"));
        assert_eq!(terminals.close("stuck"), Ok(()), "closing never waits for the input");
        assert!(started.elapsed() < Duration::from_secs(1), "the commands waited for a blocked write");
        fake.blocked.store(false, Ordering::Release);
        assert!(writing.join().unwrap().is_ok());
    }

    #[test]
    fn the_one_character_forms_of_the_controls_are_not_replayed() {
        let strip = |s: &str| String::from_utf8(strip_queries(s.as_bytes())).unwrap();
        for c1 in ['\u{9b}', '\u{9d}', '\u{90}', '\u{85}', '\u{9f}'] {
            assert_eq!(strip(&format!("a{c1}6nb{c1}c")), "a6nbc", "{c1:?}");
        }
        assert_eq!(strip("ä Ā \u{a0}"), "ä Ā \u{a0}", "text next to the range stays");
    }

    #[test]
    fn a_flood_waits_for_the_pump_and_every_byte_arrives_in_order() {
        let (terminals, fake, rx) = rig(false);
        terminals.open("c1", spec(), "sh").unwrap();
        let chunks = CHANNEL_CHUNKS * 5;
        let printing = {
            let fake = fake.clone();
            thread::spawn(move || {
                for n in 0..chunks {
                    print(&fake, &[b'a' + (n % 26) as u8; 1024]);
                }
            })
        };
        let mut heard = String::new();
        while heard.len() < chunks * 1024 {
            match next(&rx) {
                Event::Data { text, .. } => heard.push_str(&text),
                Event::Exit { .. } => break,
            }
        }
        printing.join().unwrap();
        let expected: String = (0..chunks).map(|n| char::from(b'a' + (n % 26) as u8).to_string().repeat(1024)).collect();
        assert!(heard == expected, "the shell only waited: nothing was lost or reordered");
    }
}
