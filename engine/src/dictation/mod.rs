//! Voice input in the message field (docs/design/voice.md): the screen captures speech, cuts it at pauses and sends each closed
//! piece here; a local recogniser (the catalog's speech kit, `faster-whisper`) turns it into text that goes back to the draft.
//!
//! Nothing here is resident: the worker starts at the first piece of a session, serves the sessions that follow, and is ended
//! after [`IDLE`] without one (or at once on release, or when Faber ends). Audio reaches it as a short-lived WAV in a folder only
//! this user can read, deleted as soon as the answer is back; the worker is given the file's name, never a path, and it never
//! leaves the computer. No transcript, clip name or path is ever logged.

pub mod hints;
pub mod models;
pub mod wav;

use crate::proc::{Child, Containment, Proc};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::Mutex;

const WORKER: &str = include_str!("../../../src/engine/dictation/worker.py");
/// How long a worker that has served nobody stays loaded.
pub const IDLE: Duration = Duration::from_secs(4 * 60);
/// The most audio one session may hold: five minutes, with a few seconds of grace for the last piece.
pub const MAX_SECONDS: f64 = 305.0;
/// The most one piece may hold. The screen cuts earlier, at a pause.
pub const MAX_PIECE_SECONDS: f64 = 35.0;

/// Decodes one phrase's base64 samples, refusing before any allocation what is longer than the longest phrase can be.
pub fn decode_piece(text: &str) -> Result<Vec<u8>, String> {
    use base64::Engine as _;
    let most = (MAX_PIECE_SECONDS * wav::BYTES_PER_SECOND as f64) as usize;
    if text.len() > most.div_ceil(3) * 4 {
        return Err("error.dictation.tooLong".into());
    }
    base64::engine::general_purpose::STANDARD.decode(text.as_bytes()).map_err(|_| "error.dictation.failed".into())
}
/// The kit's folder name in the catalog.
pub const KIT: &str = "faster-whisper";
const READY: Duration = Duration::from_secs(120);
/// A line from the worker is a few hundred bytes of JSON; more than this is not the worker speaking.
const LINE: u64 = 64 * 1024;

/// How the worker is started: the checked interpreter of the speech kit, a model folder and the clips folder.
#[derive(Clone)]
pub struct Launch {
    pub python: PathBuf,
    pub script: PathBuf,
    pub clips: PathBuf,
    pub model: PathBuf,
    pub threads: usize,
}

/// Where the speech kit is: its folder (the pinned `weights` of `tiny` are in it) and its interpreter. None while it is not
/// installed or not intact.
pub type Kit = Arc<dyn Fn() -> Option<(PathBuf, PathBuf)> + Send + Sync>;
/// Starts the worker. The real one is [`start_process`]; tests give the engine a recogniser of their own.
pub type Spawn = Arc<dyn Fn(&Launch) -> std::io::Result<Proc> + Send + Sync>;

/// What a dictation needs from the person's settings, already resolved by the screen.
pub struct Wish {
    /// `auto` or a language code.
    pub language: String,
    pub model: Option<String>,
    pub hints: Vec<String>,
}

#[derive(Debug)]
pub struct Started {
    pub session: String,
    pub model: String,
    pub language: String,
    /// The model is below what this language needs and a bigger one is not installed: the screen offers it once.
    pub better: bool,
}

#[derive(Debug)]
pub struct Piece {
    pub seq: u64,
    pub text: String,
    pub heard: bool,
    pub language: Option<String>,
}

struct Session {
    id: String,
    seconds: f64,
    language: Option<String>,
    hotwords: String,
}

struct Live {
    stdin: Box<dyn tokio::io::AsyncWrite + Send + Unpin>,
    stdout: BufReader<Box<dyn tokio::io::AsyncRead + Send + Unpin>>,
    child: Option<Child>,
    contained: Option<Containment>,
    model: &'static str,
    used: tokio::time::Instant,
    turn: u64,
    asked: u64,
}

impl Live {
    fn end(mut self) {
        if let Some(contained) = &self.contained {
            contained.end();
        }
        if let Some(child) = &mut self.child {
            let _ = child.start_kill();
        }
    }
}

#[derive(Default)]
struct State {
    live: Option<Live>,
    session: Option<Session>,
    turns: u64,
}

pub struct Dictation {
    data: PathBuf,
    kit: Kit,
    spawn: Spawn,
    idle: Duration,
    state: Mutex<State>,
}

/// Starts the real worker: no shell, no window, inside a job that ends with Faber.
pub fn start_process(launch: &Launch) -> std::io::Result<Proc> {
    let mut command = tokio::process::Command::new(&launch.python);
    command
        .args(["-I", "-B", "-X", "utf8"])
        .arg(&launch.script)
        .arg("--clips")
        .arg(&launch.clips)
        .arg("--model")
        .arg(&launch.model)
        .arg("--threads")
        .arg(launch.threads.to_string())
        .current_dir(&launch.clips);
    worker_env(&mut command, &launch.clips);
    crate::proc::spawn_command(command)
}

/// What the worker sees of Faber's environment: nothing but the system's own variables that Python needs to start and the
/// folder it may call home. The worker never gets Faber's tokens, proxies, library paths or any variable a parent session set;
/// the offline variables are set in `worker.py` itself.
fn worker_env(command: &mut tokio::process::Command, clips: &Path) {
    command.env_clear();
    for name in ["SystemRoot", "PATH"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    let home = clips.parent().unwrap_or(clips);
    command.env("HOME", home).env("USERPROFILE", home).env("TEMP", home).env("TMP", home).env("TMPDIR", home);
}

/// Threads for the model: half the cores, between two and eight. A recogniser that takes every core makes the PC stutter.
pub fn threads(cores: usize) -> usize {
    (cores / 2).clamp(2, 8)
}

/// The PC as dictation sees it: logical cores and the megabytes of memory free now.
pub fn machine() -> (usize, u64) {
    let cores = std::thread::available_parallelism().map_or(2, |n| n.get());
    let mut system = sysinfo::System::new();
    system.refresh_memory();
    (cores, system.available_memory() / (1024 * 1024))
}

impl Dictation {
    pub fn new(data: &Path, kit: Kit) -> Arc<Self> {
        Self::with(data, kit, Arc::new(start_process), IDLE)
    }

    pub fn with(data: &Path, kit: Kit, spawn: Spawn, idle: Duration) -> Arc<Self> {
        wav::sweep(&data.join("dictation").join("clips"));
        Arc::new(Dictation { data: data.to_owned(), kit, spawn, idle, state: Mutex::new(State::default()) })
    }

    pub fn data(&self) -> &Path {
        &self.data
    }

    fn clips(&self) -> PathBuf {
        self.data.join("dictation").join("clips")
    }

    /// The models on this PC: the kit's own `tiny` when the kit is here, and every downloaded model whose files are intact.
    /// Reads files (a model is hashed once, then stamped): call it off the async threads.
    pub fn installed(&self) -> Vec<&'static str> {
        self.installed_with((self.kit)().is_some())
    }

    fn installed_with(&self, kit: bool) -> Vec<&'static str> {
        models::MODELS.iter().filter(|m| if m.files.is_empty() { kit } else { models::installed(&self.data, m) }).map(|m| m.id).collect()
    }

    /// The model loaded right now, if a worker is alive.
    pub async fn loaded(&self) -> Option<&'static str> {
        self.state.lock().await.live.as_ref().map(|l| l.model)
    }

    /// Opens a session: picks the model, makes sure a worker holding it is up (starting one takes a second or two) and says
    /// what the session will use. Fails with an error key the screen shows.
    pub async fn start(self: &Arc<Self>, wish: Wish) -> Result<Started, String> {
        let this = self.clone();
        let (found, installed) = tokio::task::spawn_blocking(move || {
            let found = (this.kit)();
            let installed = this.installed_with(found.is_some());
            (found, installed)
        })
        .await
        .map_err(|_| "error.dictation.start")?;
        let (root, python) = found.ok_or("error.dictation.notInstalled")?;
        let (cores, free) = machine();
        let language = wish.language;
        if !crate::model::DICTATION_LANGUAGES.contains(&language.as_str()) {
            return Err("error.dictation.language".into());
        }
        let model = models::choose(wish.model.as_deref(), &installed, cores, free, &language).ok_or("error.dictation.noModel")?;
        // A bigger model helps only when the person did not fix this one and a bigger one could be downloaded.
        let better = wish.model.as_deref() != Some(model.id) && models::below_floor(model, &language);
        let mut state = self.state.lock().await;
        if state.live.as_ref().is_some_and(|l| l.model != model.id)
            && let Some(live) = state.live.take()
        {
            live.end();
        }
        if state.live.is_none() {
            let folder = self.data.join("dictation");
            std::fs::create_dir_all(self.clips()).map_err(|_| "error.dictation.start")?;
            let script = folder.join("worker.py");
            if std::fs::read_to_string(&script).ok().as_deref() != Some(WORKER) {
                let part = folder.join(format!(".worker-{}.py", uuid::Uuid::new_v4().simple()));
                std::fs::write(&part, WORKER).and_then(|()| std::fs::rename(&part, &script)).map_err(|_| "error.dictation.start")?;
            }
            let launch = Launch {
                python,
                script,
                clips: self.clips(),
                model: if model.files.is_empty() { root.join("weights") } else { model.dir(&self.data) },
                threads: threads(cores),
            };
            state.turns += 1;
            let turn = state.turns;
            let mut live = self.boot(&launch, model.id, turn).await?;
            live.used = tokio::time::Instant::now();
            state.live = Some(live);
            self.watch(turn);
        }
        let id = uuid::Uuid::new_v4().simple().to_string();
        state.session = Some(Session {
            id: id.clone(),
            seconds: 0.0,
            language: (language != "auto").then(|| language.clone()),
            hotwords: hints::hotwords(&wish.hints),
        });
        if let Some(live) = &mut state.live {
            live.used = tokio::time::Instant::now();
        }
        Ok(Started { session: id, model: model.id.to_string(), language, better })
    }

    async fn boot(&self, launch: &Launch, model: &'static str, turn: u64) -> Result<Live, String> {
        let mut proc = (self.spawn)(launch).map_err(|_| "error.dictation.start".to_string())?;
        if let Some(mut stderr) = proc.stderr.take() {
            // The worker's error stream is never kept: drained so it cannot fill and block the process.
            tokio::spawn(async move {
                let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await;
            });
        }
        let mut live = Live {
            stdin: proc.stdin,
            stdout: BufReader::new(proc.stdout),
            child: proc.child,
            contained: proc.contained,
            model,
            used: tokio::time::Instant::now(),
            turn,
            asked: 0,
        };
        match tokio::time::timeout(READY, read_line(&mut live.stdout)).await {
            Ok(Some(line)) if serde_json::from_str::<serde_json::Value>(&line).is_ok_and(|v| v["event"] == "ready") => Ok(live),
            _ => {
                live.end();
                Err("error.dictation.start".into())
            }
        }
    }

    /// One closed piece of speech: little-endian 16-bit samples at 16 kHz, mono. Pieces may be sent without waiting for the
    /// earlier answer; they are transcribed one at a time, in the order they arrive here.
    pub async fn piece(&self, session: &str, seq: u64, pcm: &[u8]) -> Result<Piece, String> {
        let seconds = pcm.len() as f64 / wav::BYTES_PER_SECOND as f64;
        if pcm.is_empty() || !pcm.len().is_multiple_of(2) {
            return Err("error.dictation.failed".into());
        }
        if seconds > MAX_PIECE_SECONDS {
            return Err("error.dictation.tooLong".into());
        }
        let mut state = self.state.lock().await;
        let State { live, session: current, .. } = &mut *state;
        let (Some(live), Some(current)) = (live.as_mut(), current.as_mut().filter(|s| s.id == session)) else {
            return Err("error.dictation.session".into());
        };
        if current.seconds + seconds > MAX_SECONDS {
            return Err("error.dictation.tooLong".into());
        }
        current.seconds += seconds;
        let clip = wav::Clip::write(&self.clips(), pcm).map_err(|_| "error.dictation.failed")?;
        live.asked += 1;
        let id = live.asked;
        let request = serde_json::json!({
            "id": id, "op": "transcribe", "clip": clip.name(),
            "language": current.language, "hotwords": current.hotwords,
        });
        let wait = Duration::from_secs_f64((20.0 + seconds * 4.0).min(150.0));
        let answer = tokio::time::timeout(wait, async {
            let mut line = serde_json::to_vec(&request).ok()?;
            line.push(b'\n');
            live.stdin.write_all(&line).await.ok()?;
            live.stdin.flush().await.ok()?;
            loop {
                let reply: serde_json::Value = serde_json::from_str(&read_line(&mut live.stdout).await?).ok()?;
                if reply["id"] == id {
                    return Some(reply);
                }
            }
        })
        .await;
        drop(clip);
        live.used = tokio::time::Instant::now();
        match answer {
            Ok(Some(reply)) if reply["ok"] == true => {
                let text = reply["text"].as_str().unwrap_or_default().trim().to_string();
                Ok(Piece { seq, heard: !text.is_empty(), text, language: reply["language"].as_str().map(str::to_string) })
            }
            Ok(Some(_)) => Err("error.dictation.failed".into()),
            // A worker that stopped answering, or died, is ended; the next session starts a fresh one.
            _ => {
                if let Some(live) = state.live.take() {
                    live.end();
                }
                Err("error.dictation.failed".into())
            }
        }
    }

    /// The person is done (or cancelled). The worker stays loaded for [`IDLE`] unless `release`, which ends it now.
    pub async fn end(&self, session: &str, release: bool) {
        let mut state = self.state.lock().await;
        if state.session.as_ref().is_some_and(|s| s.id == session) {
            state.session = None;
        }
        if let Some(live) = &mut state.live {
            live.used = tokio::time::Instant::now();
        }
        if release
            && state.session.is_none()
            && let Some(live) = state.live.take()
        {
            live.end();
        }
    }

    /// Ends the worker whatever it is doing (Faber is closing).
    pub async fn shutdown(&self) {
        let mut state = self.state.lock().await;
        state.session = None;
        if let Some(live) = state.live.take() {
            live.end();
        }
        wav::sweep(&self.clips());
    }

    /// One sleeping task per live worker: when the worker has served nobody for the idle time, it is ended. With no worker there
    /// is no task, so an idle Faber holds neither.
    fn watch(self: &Arc<Self>, turn: u64) {
        let me = Arc::downgrade(self);
        let idle = self.idle;
        tokio::spawn(async move {
            let mut wait = idle;
            loop {
                tokio::time::sleep(wait).await;
                let Some(me) = me.upgrade() else { return };
                let mut state = me.state.lock().await;
                let Some(live) = state.live.as_ref().filter(|l| l.turn == turn) else { return };
                let quiet = live.used.elapsed();
                if quiet >= idle && state.session.is_none() {
                    if let Some(live) = state.live.take() {
                        live.end();
                    }
                    return;
                }
                wait = idle.saturating_sub(quiet).max(Duration::from_secs(1));
            }
        });
    }
}

/// One line of the worker's output, or None at its end or when a line is not a line.
async fn read_line(reader: &mut BufReader<Box<dyn tokio::io::AsyncRead + Send + Unpin>>) -> Option<String> {
    let mut bytes = Vec::new();
    let n = (&mut *reader).take(LINE).read_until(b'\n', &mut bytes).await.ok()?;
    if n == 0 || bytes.last() != Some(&b'\n') {
        return None;
    }
    String::from_utf8(bytes).ok()
}

#[cfg(test)]
mod tests;
