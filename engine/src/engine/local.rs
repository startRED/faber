//! The model on this PC (R622): one `llama-server` at a time, driven through Claude Code's own program. It starts when a
//! conversation on it sends, gives the memory back after the idle minutes of its settings, and ends with Faber.
//! Cost: none until then. Running, it is the model itself (its settings say how much), one task that reads its log, and one
//! line kept per change of state.
use super::*;
use crate::events::{Session, SessionCommand};
use crate::local_models::{self, LocalModel, LocalModels, Runner, gguf, pc};
use crate::model::LocalRun;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

mod fetch;
mod trial;
mod usage;
pub(super) use fetch::Fetches;
pub use fetch::{DownloadAction, DownloadState, LocalDownload};
pub use trial::LocalTested;
pub use usage::LocalUse;

const GONE: &str = "error.localModel.gone";
/// The words of the engine's log that a failed start shows.
const TAIL: usize = 600;
/// How often a server that fell asleep under a reply is looked at.
const ASLEEP_LOOK: Duration = if cfg!(test) { Duration::from_millis(20) } else { Duration::from_secs(60) };

/// What the model on this PC is doing, for the line under a reply that waits for it and for Settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalStatus {
    pub id: String,
    pub state: LocalState,
    /// How much of the conversation it has read, from 0 to 1, while it reads.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<f32>,
    /// Tokens a second the last time it read, and the last time it wrote, since it was loaded.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub read: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub write: Option<f32>,
    /// The end of the engine's log, when it stopped by itself.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LocalState {
    Loading,
    Ready,
    Reading,
    Writing,
    Off,
    Failed,
}

/// What the screen shows in Settings: the models, the ones the person took off, the engine in use and what is coming.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelsView {
    pub models: Vec<LocalModel>,
    /// What each model's own file says, by the model's id. A model whose file left has none.
    pub about: BTreeMap<String, LocalAbout>,
    /// Model files on this PC that are not on the list: the person took them off, or it is full.
    pub found: Vec<PathBuf>,
    /// The engine the person chose, when they chose one.
    pub chosen: Option<PathBuf>,
    /// The engine that would run now; none when this PC has none.
    pub engine: Option<PathBuf>,
    /// The engine Faber can bring here; none on systems it brings none to.
    pub own_engine: Option<OwnEngine>,
    /// Whether the program that gives the model its tools is installed.
    pub driver: bool,
    pub status: Option<LocalStatus>,
    /// The model being tested now.
    pub testing: Option<String>,
    /// Where a downloaded model goes.
    pub folder: PathBuf,
    pub downloads: Vec<LocalDownload>,
}

/// What a model's file says about it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LocalAbout {
    /// Bytes on the disk, all its parts together.
    pub size: u64,
    /// The longest conversation it was made for, in tokens.
    pub context: Option<u32>,
    pub experts: bool,
}

/// The engine Faber brings from llama.cpp's releases when the person asks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OwnEngine {
    /// Bytes to download.
    pub size: u64,
    pub here: bool,
    /// The one here is older than the one this Faber was made with.
    pub old: bool,
    /// It is the one that runs.
    pub used: bool,
}

/// A model of this PC as the picker shows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocalChoice {
    pub id: String,
    pub name: String,
}

/// A model just added, and whether LM Studio's settings for it came along.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LocalAdded {
    pub model: LocalModel,
    pub imported: bool,
}

/// What one agent was told while the model loads, and the session it goes to; `None` once it is loaded.
struct Held {
    told: Arc<Mutex<Option<Vec<SessionCommand>>>>,
    session: Session,
}

impl Held {
    fn release(&self) {
        let mut told = self.told.lock().unwrap_or_else(|e| e.into_inner());
        for command in told.take().into_iter().flatten() {
            self.session.command(command);
        }
    }
}

/// The running server. Dropping it ends the process and everything it started.
pub(super) struct Served {
    number: u64,
    model: LocalModel,
    program: PathBuf,
    port: u16,
    key: String,
    pid: Option<u32>,
    contained: Option<crate::proc::Containment>,
    asleep: bool,
    loaded: bool,
    held: Vec<Held>,
    pub(super) status: LocalStatus,
}

impl Drop for Served {
    fn drop(&mut self) {
        if let Some(contained) = self.contained.take() {
            contained.end();
        }
    }
}

/// What a line of the engine's log says it is doing now; none for the lines that say nothing about it.
fn state_of(line: &str) -> Option<(LocalState, Option<f32>, Option<f32>)> {
    let after = |name: &str| line.split_once(name).and_then(|(_, rest)| rest.split_whitespace().next()?.trim_end_matches(',').parse().ok());
    if line.contains("prompt processing") {
        let speed = line.rsplit_once('/').and_then(|(_, rest)| rest.split_whitespace().next()?.parse().ok());
        return Some((LocalState::Reading, after("progress ="), speed));
    }
    if line.contains("n_gen =") {
        return Some((LocalState::Writing, None, after("tg_3s =").or_else(|| after("tg ="))));
    }
    if line.contains("loading model") {
        return Some((LocalState::Loading, None, None));
    }
    if line.contains("model loaded") || line.contains("stop processing") {
        return Some((LocalState::Ready, None, None));
    }
    line.contains("entering sleeping state").then_some((LocalState::Off, None, None))
}

/// The speed a finished step ended with, and whether it read or wrote. A step of a few tokens says nothing about it.
fn speed_of(line: &str) -> Option<(LocalState, f32)> {
    let (state, said) = match line.split_once("prompt eval time =") {
        Some((_, said)) => (LocalState::Reading, said),
        None => (LocalState::Writing, line.split_once(" eval time =")?.1),
    };
    let tokens: u32 = said.split_once('/')?.1.split_whitespace().next()?.parse().ok()?;
    let speed: f32 = said.rsplit_once(',')?.1.split_whitespace().next()?.parse().ok()?;
    let enough = tokens >= if state == LocalState::Reading { 128 } else { 16 };
    (enough && speed.is_finite()).then_some((state, speed))
}

/// Whether the server on `port` has its model loaded: until then it answers 503.
async fn loaded(port: u16) -> bool {
    let ask = async {
        let mut server = tokio::net::TcpStream::connect(("127.0.0.1", port)).await?;
        server.write_all(b"GET /health HTTP/1.0\r\n\r\n").await?;
        let mut status = [0; 12];
        server.read_exact(&mut status).await?;
        std::io::Result::Ok(status.ends_with(b" 200"))
    };
    matches!(tokio::time::timeout(Duration::from_secs(2), ask).await, Ok(Ok(true)))
}

/// A port nobody uses now. Another program could take it before the engine does; the start then fails and says so.
fn free_port() -> std::io::Result<u16> {
    std::net::TcpListener::bind(("127.0.0.1", 0))?.local_addr().map(|at| at.port())
}

/// Claude Code's program also stands for the model on this PC while one is saved.
pub(super) fn with_local(store: &Store, mut clis: BTreeMap<Vendor, Cli>) -> BTreeMap<Vendor, Cli> {
    clis.remove(&Vendor::Local);
    let saved = store.local_models().is_ok_and(|saved| !saved.models.is_empty());
    if let Some(cli) = clis.get(&Vendor::Local.driver()).cloned().filter(|_| saved) {
        clis.insert(Vendor::Local, cli);
    }
    clis
}

/// This PC, read once: neither its memory nor its card changes while Faber runs. Tests see one with nothing.
fn this_pc() -> pc::Pc {
    static READ: std::sync::OnceLock<pc::Pc> = std::sync::OnceLock::new();
    if cfg!(test) { pc::Pc::default() } else { *READ.get_or_init(pc::Pc::read) }
}

/// Where LM Studio keeps its folders. Tests never look at the ones of the person who runs them.
fn home() -> Option<PathBuf> {
    if cfg!(test) { None } else { crate::project_settings::home() }
}

/// A library entry may be a link to the file the person added from its own folder.
fn real(file: &Path) -> PathBuf {
    file.canonicalize().unwrap_or_else(|_| file.into())
}

/// Where the models the person downloads go.
fn folder_of(saved: &LocalModels, data: &Path) -> PathBuf {
    saved.folder.clone().unwrap_or_else(|| data.join("local-models"))
}

/// The folders whose models join the list by themselves.
fn roots(saved: &LocalModels, data: &Path) -> Vec<PathBuf> {
    let studio = home().map(|home| local_models::lm_studio_models(&home));
    let own = data.join("local-models");
    [Some(own), saved.folder.clone(), studio].into_iter().flatten().collect()
}

/// A model for `file`, with the settings LM Studio keeps for it or, without any, the ones that suit it and this PC. True when
/// they came from LM Studio.
fn made(file: &Path, header: &gguf::Header) -> (LocalModel, bool) {
    let model = LocalModel::suited(file, format!("local-{}", &Uuid::new_v4().simple().to_string()[..12]), header, &this_pc());
    let bare = LocalModel::of(file, model.id.clone());
    match home().map(|home| local_models::imported(bare, &home, header.context)) {
        Some((kept, true)) => (kept, true),
        _ => (model, false),
    }
}

/// Puts a model on the list.
fn join(saved: &mut LocalModels, model: LocalModel) -> Result<(), &'static str> {
    if saved.models.iter().any(|m| real(&m.file) == real(&model.file)) {
        return Err("error.localModel.already");
    }
    if saved.models.len() >= local_models::MAX_MODELS {
        return Err("error.localModel.full");
    }
    saved.hidden.retain(|file| *file != model.file);
    saved.models.push(model);
    Ok(())
}

impl Core {
    /// Whether a conversation other than `except` has the model answering or summing it up.
    fn local_busy(&self, except: Option<&str>) -> bool {
        self.live
            .iter()
            .any(|(id, l)| Some(id.as_str()) != except && l.vendor == Vendor::Local && (l.turn.is_some() || self.compacting(id)))
    }

    /// Why a conversation cannot run on the model it names: a model taken off the list, or nothing here to drive it.
    pub(super) fn local_missing(&self, model: Option<&str>) -> &'static str {
        match self.store.local_models() {
            Err(fault) => fault.key(),
            Ok(saved) if saved.models.iter().any(|m| Some(m.id.as_str()) == model) => "error.localModel.driver",
            Ok(_) => GONE,
        }
    }

    /// What the model on this PC does now, or how it ended when it stopped by itself.
    pub(super) fn local_status(&self) -> Option<LocalStatus> {
        self.local.as_ref().map(|s| s.status.clone()).or_else(|| self.local_failed.clone())
    }

    pub(super) fn local_choices(&self) -> Vec<LocalChoice> {
        if !self.opts.clis.contains_key(&Vendor::Local) {
            return vec![];
        }
        let saved = self.store.local_models().unwrap_or_default();
        saved.models.into_iter().map(|m| LocalChoice { id: m.id, name: m.name }).collect()
    }

    /// The server a conversation on `model` talks to, started now when it is not up. While the model loads, what the agents are
    /// told waits (`until_loaded`).
    pub(super) fn serve(&mut self, conv: &str, model: Option<&str>) -> Result<LocalRun, String> {
        let saved = self.store.local_models().map_err(|fault| fault.key().to_string())?;
        let model = saved.models.iter().find(|m| Some(m.id.as_str()) == model).ok_or(GONE)?.clone().checked()?;
        if self.local_trial.is_some() {
            return Err("error.localModel.testing".into());
        }
        let runner = self.local_runner(&saved)?;
        if let Some(served) = self.local.as_ref().filter(|s| s.program == runner.program && s.model.arguments(0) == model.arguments(0)) {
            return Ok(LocalRun { port: served.port, context: served.model.context, name: served.model.name.clone() });
        }
        // One model fits in a home PC: another takes its place, never under a reply that is being written.
        if self.local.is_some() && self.local_busy(Some(conv)) {
            return Err("error.localModel.busy".into());
        }
        self.start_local(model, runner)
    }

    fn local_runner(&self, saved: &LocalModels) -> Result<Runner, &'static str> {
        local_models::runner(saved.engine.as_deref(), &self.opts.data_dir, home().as_deref()).ok_or("error.localModel.engine")
    }

    /// Starts the server on `model`, in place of the one that runs.
    fn start_local(&mut self, model: LocalModel, runner: Runner) -> Result<LocalRun, String> {
        self.stop_local();
        let port = free_port().map_err(|_| "error.localModel.start")?;
        let key = Uuid::new_v4().simple().to_string();
        let run = LocalRun { port, context: model.context, name: model.name.clone() };
        let environment = local_models::environment(&runner, &key, std::env::var_os("PATH"));
        let mut process = crate::proc::with_env(environment, || {
            (self.opts.spawn)(&runner.program.to_string_lossy(), &model.arguments(port), &self.opts.data_dir)
        })
        .map_err(|error| {
            eprintln!("faber: the engine of the model on this PC did not start: {error}");
            "error.localModel.start"
        })?;
        self.next_sid += 1;
        let number = self.next_sid;
        let status =
            LocalStatus { id: model.id.clone(), state: LocalState::Loading, progress: None, read: None, write: None, detail: None };
        (self.emit)(AppEvent::LocalModel { status: status.clone() });
        let contained = process.contained.take();
        self.local = Some(Served {
            number,
            model,
            program: runner.program,
            port,
            key,
            pid: process.child.as_ref().and_then(|child| child.id()),
            contained,
            asleep: false,
            loaded: false,
            held: vec![],
            status,
        });
        let me = self.me.clone();
        // Its log says it first; an engine that words it another way is asked.
        self.opts.runtime.spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(500)).await;
                let up = loaded(port).await;
                let Some(core) = me.upgrade() else { return };
                let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                if !core.local.as_ref().is_some_and(|s| s.number == number && !s.loaded) {
                    return;
                }
                if up {
                    return core.local_said(number, (LocalState::Ready, None, None));
                }
            }
        });
        let me = self.me.clone();
        self.opts.runtime.spawn(async move {
            // Held open: an engine whose input closes may take it as the end.
            let _input = process.stdin;
            let _child = process.child;
            let mut out = process.stdout;
            // It logs on one of the two; an unread pipe that fills would stop it.
            let quiet = tokio::spawn(async move { drop(tokio::io::copy(&mut out, &mut tokio::io::sink()).await) });
            let mut tail = String::new();
            if let Some(log) = process.stderr {
                let mut lines = BufReader::new(log).split(b'\n');
                while let Ok(Some(line)) = lines.next_segment().await {
                    let line = String::from_utf8_lossy(&line);
                    tail.push_str(line.trim_end());
                    tail.push('\n');
                    let over = tail.chars().count().saturating_sub(TAIL);
                    if over > 0 {
                        tail = tail.chars().skip(over).collect();
                    }
                    if let Some(said) = state_of(&line) {
                        let Some(core) = me.upgrade() else { return };
                        core.lock().unwrap_or_else(|e| e.into_inner()).local_said(number, said);
                    } else if let Some((state, speed)) = speed_of(&line) {
                        let Some(core) = me.upgrade() else { return };
                        core.lock().unwrap_or_else(|e| e.into_inner()).local_timed(number, state, speed);
                    }
                }
            }
            drop(quiet.await);
            if let Some(core) = me.upgrade() {
                core.lock().unwrap_or_else(|e| e.into_inner()).local_ended(number, tail);
            }
        });
        Ok(run)
    }

    fn change_local_models(&mut self, change: impl FnOnce(&mut LocalModels) -> Result<(), &'static str>) -> Result<(), String> {
        let mut saved = self.store.local_models().map_err(|fault| fault.key().to_string())?;
        change(&mut saved)?;
        self.store.save_local_models(&saved).map_err(|fault| fault.key().to_string())?;
        // The first model makes the choice appear in the picker, the last one takes it away.
        let clis = self.opts.clis.clone();
        self.replace_clis(clis);
        self.list_changed();
        Ok(())
    }

    fn local_said(&mut self, number: u64, (state, progress, speed): (LocalState, Option<f32>, Option<f32>)) {
        let Some(served) = self.local.as_mut().filter(|s| s.number == number) else { return };
        if !matches!(state, LocalState::Loading | LocalState::Off) && !std::mem::replace(&mut served.loaded, true) {
            served.held.drain(..).for_each(|held| held.release());
        }
        let already = std::mem::replace(&mut served.asleep, state == LocalState::Off);
        if served.asleep {
            if !already {
                self.end_asleep(number);
            }
            return;
        }
        let mut status = LocalStatus { state, progress, ..served.status.clone() };
        match state {
            LocalState::Reading => status.read = speed.or(status.read),
            LocalState::Writing => status.write = speed.or(status.write),
            _ => {}
        }
        self.local_now(status);
        // Reading a long conversation is minutes of work without a word from the agent.
        self.local_heard();
    }

    /// How fast the step that just ended was, all of it: a short one says so nowhere else.
    fn local_timed(&mut self, number: u64, state: LocalState, speed: f32) {
        let Some(served) = self.local.as_ref().filter(|s| s.number == number) else { return };
        let mut status = served.status.clone();
        *if state == LocalState::Reading { &mut status.read } else { &mut status.write } = Some(speed);
        self.local_now(status);
    }

    /// Keeps what the running server does now, and tells the screen when it is news.
    fn local_now(&mut self, status: LocalStatus) {
        let Some(served) = self.local.as_mut().filter(|s| s.status != status) else { return };
        served.status = status.clone();
        (self.emit)(AppEvent::LocalModel { status });
    }

    /// Asleep it still holds almost a gigabyte (measured 2026-12-22): it ends instead, and the next message starts it. A reply
    /// in a long command may still need it, so that one is looked at again.
    fn end_asleep(&mut self, number: u64) {
        if !self.local.as_ref().is_some_and(|s| s.number == number && s.asleep) {
            return;
        }
        if !self.local_busy(None) {
            return self.stop_local();
        }
        let me = self.me.clone();
        self.opts.runtime.spawn(async move {
            tokio::time::sleep(ASLEEP_LOOK).await;
            if let Some(core) = me.upgrade() {
                core.lock().unwrap_or_else(|e| e.into_inner()).end_asleep(number);
            }
        });
    }

    /// The server ended by itself. The replies that waited for it say so instead of asking a closed door again and again.
    fn local_ended(&mut self, number: u64, tail: String) {
        let Some(served) = self.local.take_if(|s| s.number == number) else { return };
        eprintln!("faber: the engine of the model on this PC stopped by itself:\n{tail}");
        let status = LocalStatus { state: LocalState::Failed, progress: None, detail: Some(tail), ..served.status.clone() };
        drop(served);
        self.local_failed = Some(status.clone());
        (self.emit)(AppEvent::LocalModel { status });
        // As if each agent had died with it: its helpers stop, its summary ends and its waiting messages go on.
        let agents: Vec<(String, u64)> =
            self.live.iter().filter(|(_, l)| l.vendor == Vendor::Local).map(|(id, l)| (id.clone(), l.sid)).collect();
        for (id, sid) in agents {
            if self.live.get(&id).is_some_and(|l| l.turn.is_some()) || self.compacting(&id) {
                self.handle(&id, sid, EngineEvent::Error { message: "error.localModel.stopped".into(), fatal: true });
            } else if let Some(l) = self.retire(&id) {
                l.session.retire();
            }
        }
    }

    /// Gives the memory back now.
    pub(super) fn stop_local(&mut self) {
        self.local_failed = None;
        if let Some(served) = self.local.take() {
            let status = LocalStatus { state: LocalState::Off, progress: None, detail: None, ..served.status.clone() };
            drop(served);
            (self.emit)(AppEvent::LocalModel { status });
            // Their agents only know the address that just closed; the next message starts them on the new one.
            self.retire_idle_local();
        }
    }

    /// Ends the agents that wait for the person. The next message goes through `serve` again.
    fn retire_idle_local(&mut self) {
        let idle = self.live.iter().filter(|(id, l)| l.vendor == Vendor::Local && l.turn.is_none() && !self.compacting(id));
        for id in idle.map(|(id, _)| id.clone()).collect::<Vec<_>>() {
            if let Some(l) = self.retire(&id) {
                l.session.retire();
            }
        }
    }

    /// The agent's session, which keeps what it is told until the model is loaded. The CLI would ask a loading server again and
    /// again, up to 36 seconds apart, and give up after 6 minutes (measured 2026-12-22).
    pub(super) fn until_loaded(&mut self, session: Session) -> Session {
        let Some(served) = self.local.as_mut().filter(|s| !s.loaded) else { return session };
        let told = Arc::new(Mutex::new(Some(vec![])));
        served.held.push(Held { told: told.clone(), session: session.clone() });
        let held = Held { told, session: session.clone() };
        session.through(move |command| {
            match command {
                // Stopped before the model is there: the agent hears what it was asked first, so it has a turn to end.
                SessionCommand::Interrupt | SessionCommand::Retire => held.release(),
                SessionCommand::Close => drop(held.told.lock().unwrap_or_else(|e| e.into_inner()).take()),
                _ => {
                    if let Some(told) = held.told.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
                        return told.push(command);
                    }
                }
            }
            held.session.command(command);
        })
    }

    /// The spawner of an agent whose requests go to the running server.
    pub(super) fn local_spawner(&self, base: Spawner) -> Result<Spawner, String> {
        let served = self.local.as_ref().ok_or(GONE)?;
        let direct = std::env::var_os("NO_PROXY").or_else(|| std::env::var_os("no_proxy"));
        let environment = local_models::agent_environment(&served.model, served.port, &served.key, direct);
        Ok(Arc::new(move |bin, args, cwd| crate::proc::with_env(environment.clone(), || base(bin, args, cwd))))
    }
}

impl Engine {
    /// What Settings shows. Reads folder names, the first bytes of each model and small files, outside the engine's lock.
    pub fn local_models(&self) -> Result<LocalModelsView, String> {
        let (saved, data) = self.with(|c| (c.store.local_models(), c.opts.data_dir.clone()));
        let saved = saved.map_err(|fault| fault.key().to_string())?;
        let known: Vec<PathBuf> = saved.models.iter().map(|m| real(&m.file)).collect();
        let about = saved.models.iter().filter_map(|model| {
            let size = std::fs::metadata(&model.file).ok()?.len();
            let parts = local_models::files_of(&model.file);
            let rest = parts.iter().skip(1).filter_map(|part| std::fs::metadata(part).ok()).map(|part| part.len()).sum::<u64>();
            let header = gguf::of(&model.file).unwrap_or_default();
            Some((model.id.clone(), LocalAbout { size: size + rest, context: header.context, experts: header.experts }))
        });
        let about = about.collect();
        let found = local_models::found(&roots(&saved, &data)).into_iter().chain(saved.hidden.iter().filter(|f| f.is_file()).cloned());
        let mut off: Vec<PathBuf> = vec![];
        for file in found {
            // A file that cannot lead a conversation is only shown when the person took it off, never as something missing.
            if !known.contains(&real(&file)) && !off.contains(&file) && gguf::of(&file).is_ok_and(|header| header.answers()) {
                off.push(file);
            }
        }
        let engine = local_models::runner(saved.engine.as_deref(), &data, home().as_deref()).map(|r| r.program);
        let own = pc::own_engine(&data);
        let own_engine = pc::engine_files(&data, &this_pc()).map(|(_, files)| OwnEngine {
            size: files.iter().map(|file| file.size).sum(),
            here: own.is_some(),
            old: own.as_ref().is_some_and(|(_, current)| !current),
            used: own.as_ref().is_some_and(|(runner, _)| Some(&runner.program) == engine.as_ref()),
        });
        Ok(self.with(|c| LocalModelsView {
            about,
            found: off,
            engine,
            own_engine,
            folder: folder_of(&saved, &data),
            downloads: saved.downloads.iter().map(|download| c.local_fetches.status(download)).collect(),
            chosen: saved.engine,
            models: saved.models,
            driver: c.opts.clis.contains_key(&Vendor::Local.driver()),
            status: c.local_status(),
            testing: c.local_trial.as_ref().map(|(_, id)| id.clone()),
        }))
    }

    /// Puts on the list every model found on this PC that is not on it, unless the person took it off. The app calls it when it
    /// opens and when Settings shows the page.
    pub fn find_local_models(&self) -> Result<(), String> {
        let (saved, data) = self.with(|c| (c.store.local_models(), c.opts.data_dir.clone()));
        let saved = saved.map_err(|fault| fault.key().to_string())?;
        let known: Vec<PathBuf> = saved.models.iter().map(|m| &m.file).chain(&saved.hidden).map(|file| real(file)).collect();
        let new: Vec<LocalModel> = local_models::found(&roots(&saved, &data))
            .iter()
            .filter(|file| !known.contains(&real(file)))
            .filter_map(|file| Some((file, gguf::of(file).ok().filter(gguf::Header::answers)?)))
            .filter_map(|(file, header)| made(file, &header).0.checked().ok())
            .collect();
        if new.is_empty() || saved.models.len() >= local_models::MAX_MODELS {
            return Ok(());
        }
        self.change_local_models(move |saved| {
            // Two folders may hold the same file, and a full list takes no more: neither is the person's mistake.
            new.into_iter().for_each(|model| _ = join(saved, model));
            Ok(())
        })
    }

    /// Adds a model file with the settings LM Studio keeps for it, when it has some. True when they came along.
    pub fn add_local_model(&self, file: &Path) -> Result<LocalAdded, String> {
        if !local_models::is_model(file) {
            return Err("error.localModel.file".into());
        }
        // The engine has the last word on a file Faber cannot read: its start says what is wrong with it.
        let (model, imported) = made(file, &gguf::of(file).unwrap_or_default());
        let model = model.checked()?;
        let added = model.clone();
        self.change_local_models(move |saved| join(saved, added))?;
        Ok(LocalAdded { model, imported })
    }

    /// Saves one model's settings. A running server keeps the ones it started with until the next message. What the test
    /// measured leaves with the settings it measured.
    pub fn save_local_model(&self, model: LocalModel) -> Result<(), String> {
        let mut model = model.checked()?;
        self.change_local_models(move |saved| {
            let kept = saved.models.iter_mut().find(|m| m.id == model.id).ok_or(GONE)?;
            model.measured = kept.measured.filter(|_| kept.arguments(0) == model.arguments(0));
            *kept = model;
            Ok(())
        })
    }

    /// Takes the model off Faber's list, unless it is answering. Its file stays where it is.
    pub fn remove_local_model(&self, id: &str) -> Result<(), String> {
        if self.with(|c| c.local.as_ref().is_some_and(|s| s.model.id == id)) {
            self.stop_local_model()?;
        }
        let id = id.to_string();
        self.change_local_models(move |saved| {
            if let Some(at) = saved.models.iter().position(|m| m.id == id) {
                let file = saved.models.remove(at).file;
                saved.hidden.push(file);
            }
            Ok(())
        })
    }

    /// The engine the person chose; none goes back to the one found on this PC.
    pub fn choose_local_engine(&self, program: Option<PathBuf>) -> Result<(), String> {
        if program.as_deref().is_some_and(|p| !local_models::is_engine(p)) {
            return Err("error.localModel.engineFile".into());
        }
        self.change_local_models(move |saved| {
            saved.engine = program;
            Ok(())
        })
    }

    /// Gives the model's memory back now, unless it is answering. A test under way ends without a result.
    pub fn stop_local_model(&self) -> Result<(), String> {
        self.with(|c| {
            if c.local_trial.take().is_none() && c.local_busy(None) {
                return Err("error.localModel.busy".into());
            }
            c.stop_local();
            Ok(())
        })
    }

    fn change_local_models(&self, change: impl FnOnce(&mut LocalModels) -> Result<(), &'static str>) -> Result<(), String> {
        self.with(|c| c.change_local_models(change))
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::super::answer::tests::{engine as plain, seed};
    use super::super::kits::tests::fake;
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    type Environment = BTreeMap<String, Option<String>>;

    /// One start of the engine: its arguments, what its environment got, and the log it writes.
    pub(super) struct Start {
        args: Vec<String>,
        env: Environment,
        pub(super) log: tokio::io::DuplexStream,
    }

    #[derive(Clone, Default)]
    pub(super) struct Starts {
        pub(super) engines: Arc<Mutex<Vec<Start>>>,
        /// The environment of each agent started.
        agents: Arc<Mutex<Vec<Environment>>>,
        /// Which of them ended, by their order; one may be told to end more than once.
        ended: Arc<Mutex<std::collections::BTreeSet<usize>>>,
    }

    impl Starts {
        pub(super) fn count(&self) -> usize {
            self.engines.lock().unwrap().len()
        }
        pub(super) fn ended(&self) -> usize {
            self.ended.lock().unwrap().len()
        }
    }

    fn environment_of(bin: &str, args: &[String], cwd: &Path) -> Environment {
        let text = |s: &std::ffi::OsStr| s.to_string_lossy().into_owned();
        crate::proc::marked(bin, args, cwd).as_std().get_envs().map(|(name, value)| (text(name), value.map(text))).collect()
    }

    /// Answers an engine start by itself and hands every other program to `agents`.
    pub(super) fn spawner_of(starts: &Starts, agents: Spawner) -> Spawner {
        let starts = starts.clone();
        Arc::new(move |bin, args, cwd| {
            let env = environment_of(bin, args, cwd);
            if !bin.contains("llama-server") {
                starts.agents.lock().unwrap().push(env);
                return agents(bin, args, cwd);
            }
            let (log, stderr) = tokio::io::duplex(65536);
            let number = starts.count();
            starts.engines.lock().unwrap().push(Start { args: args.to_vec(), env, log });
            let ended = starts.ended.clone();
            Ok(crate::proc::Proc {
                stdin: Box::new(tokio::io::sink()),
                stdout: Box::new(tokio::io::empty()),
                stderr: Some(Box::new(stderr)),
                child: None,
                contained: Some(crate::proc::Containment::scripted(
                    || Ok(true),
                    move || {
                        ended.lock().unwrap().insert(number);
                    },
                )),
            })
        })
    }

    /// An engine with Claude Code connected, one model added and the program that runs it chosen.
    pub(super) fn with_model(dir: &crate::workspace::TestRoot, starts: &Starts) -> (Engine, Arc<Mutex<Vec<AppEvent>>>, LocalModel) {
        let (engine, events) = plain(dir);
        let refuse: Spawner = Arc::new(|_, _, _| Err(std::io::Error::other("no agent in this test")));
        engine.with(|c| {
            c.opts.clis.insert(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] });
            c.opts.spawn = spawner_of(starts, refuse);
        });
        let model = add(&engine, dir, "first");
        let program = dir.path().join(if cfg!(windows) { "llama-server.exe" } else { "llama-server" });
        std::fs::write(&program, "").unwrap();
        engine.choose_local_engine(Some(program)).unwrap();
        (engine, events, model)
    }

    fn add(engine: &Engine, dir: &crate::workspace::TestRoot, name: &str) -> LocalModel {
        let file = dir.path().join(format!("{name}.gguf"));
        std::fs::write(&file, "").unwrap();
        engine.add_local_model(&file).unwrap().model
    }

    /// A conversation whose reply on this PC is under way.
    pub(super) fn answering(engine: &Engine) -> (String, Arc<AtomicUsize>) {
        let closed = Arc::new(AtomicUsize::new(0));
        let seen = closed.clone();
        let session = Session::from_fn(move |command| {
            if matches!(command, SessionCommand::Close | SessionCommand::Retire) {
                seen.fetch_add(1, Ordering::Relaxed);
            }
        });
        let id = seed(engine, session, &[("turn", &[])]);
        engine.with(|c| {
            let live = c.live.get_mut(&id).unwrap();
            (live.vendor, live.turn) = (Vendor::Local, Some("turn".into()));
        });
        (id, closed)
    }

    pub(super) async fn until(what: &str, mut done: impl FnMut() -> bool) {
        tokio::time::timeout(Duration::from_secs(5), async {
            while !done() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{what}"));
    }

    /// Lines `llama-server` 2.89.0 wrote on 2026-12-22, paths cut.
    #[test]
    fn the_engine_s_own_log_says_what_it_is_doing() {
        let reading = "1.07.113.427 I slot print_timing: id  0 | task 0 | prompt processing, n_tokens =   2048, progress = 0.40, t =  39.80 s / 51.45 tokens per second";
        assert_eq!(state_of(reading), Some((LocalState::Reading, Some(0.40), Some(51.45))));
        let writing = "5.52.996.866 I slot print_timing: id  0 | task 871 | n_gen =    591, tg =  30.76 t/s, tg_3s =  32.34 t/s";
        assert_eq!(state_of(writing), Some((LocalState::Writing, None, Some(32.34))));
        assert_eq!(state_of("0.00.373.062 I srv    load_model: loading model 'E:/m.gguf'").unwrap().0, LocalState::Loading);
        assert_eq!(state_of("0.24.428.961 I srv  server_run_i: model loaded").unwrap().0, LocalState::Ready);
        assert_eq!(
            state_of("2.40.191.076 I slot      release: id  0 | task 0 | stop processing: n_tokens = 5202").unwrap().0,
            LocalState::Ready
        );
        assert_eq!(state_of("0.54.086.923 I srv  handle_sleep: server is entering sleeping state").unwrap().0, LocalState::Off);
        assert_eq!(state_of("0.27.000.000 I srv    init: using 19 threads for HTTP server"), None);

        let read = "2.40.190.900 I slot print_timing: id  0 | task 0 | prompt eval time =   50307.20 ms / 17607 tokens (    2.86 ms per token,   350.00 tokens per second)";
        assert_eq!((state_of(read), speed_of(read)), (None, Some((LocalState::Reading, 350.0))));
        let wrote = "2.40.190.950 I slot print_timing: id  0 | task 0 |        eval time =   17375.60 ms /   242 tokens (   71.80 ms per token,    13.93 tokens per second)";
        assert_eq!((state_of(wrote), speed_of(wrote)), (None, Some((LocalState::Writing, 13.93))));
        assert_eq!(speed_of(&read.replace("17607", "    5")), None, "five tokens say nothing about its speed");
        assert_eq!(
            speed_of(
                "x slot print_timing: id  0 | task 0 | draft acceptance = 0.50000 (    5 accepted /    10 generated), mean len =  1.50"
            ),
            None
        );
        assert_eq!(speed_of(writing), None);
    }

    #[tokio::test]
    async fn only_the_person_picks_the_model_on_this_pc_and_it_shows_while_its_driver_is_here() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _, model) = with_model(&dir, &Starts::default());
        let shown = |engine: &Engine| engine.state().local_models.into_iter().map(|m| m.id).collect::<Vec<_>>();
        assert_eq!(shown(&engine), std::slice::from_ref(&model.id));
        assert_eq!(engine.vendors(), [Vendor::Claude], "Auto, helpers and reviews never see it");
        assert_eq!(engine.with(|c| c.choices()), [Vendor::Claude, Vendor::Local]);
        assert_eq!(engine.add_local_model(&model.file).unwrap_err(), "error.localModel.already");

        engine.replace_clis(BTreeMap::new());
        assert!(shown(&engine).is_empty(), "nothing could drive it");
        engine.replace_clis(BTreeMap::from([(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] })]));
        assert_eq!(shown(&engine), std::slice::from_ref(&model.id), "a CLI found again brings it back");
        engine.remove_local_model(&model.id).unwrap();
        assert!(shown(&engine).is_empty());
        assert!(model.file.is_file(), "the person's file stays");
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_model_found_here_joins_the_list_by_itself_and_one_taken_off_stays_off() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _, _) = with_model(&dir, &Starts::default());
        let folder = engine.with(|c| c.opts.data_dir.join("local-models/maker/Big-GGUF"));
        std::fs::create_dir_all(&folder).unwrap();
        let header = |fields: &[(&str, &str)]| gguf::sample(&[&[("general.architecture", "big")], fields].concat(), &[]);
        let large = header(&[("big.context_length", "1048576"), ("big.expert_count", "64"), ("big.nextn_predict_layers", "1")]);
        std::fs::write(folder.join("Big-Q4_K_S-00001-of-00002.gguf"), &large).unwrap();
        std::fs::write(folder.join("Big-Q4_K_S-00002-of-00002.gguf"), [0; 1000]).unwrap();
        std::fs::write(folder.join("words-to-numbers.gguf"), header(&[("big.pooling_type", "1")])).unwrap();
        std::fs::write(folder.join("half-copied.gguf"), "GG").unwrap();

        engine.find_local_models().unwrap();
        engine.find_local_models().unwrap();
        let view = engine.local_models().unwrap();
        assert_eq!(view.models.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), ["first", "Big"]);
        let model = view.models[1].clone();
        assert_eq!((model.context, model.draft), (65_536, Some(3)));
        let about = LocalAbout { size: large.len() as u64 + 1000, context: Some(1_048_576), experts: true };
        assert_eq!((view.about.get(&model.id), view.found.len()), (Some(&about), 0));

        engine.remove_local_model(&model.id).unwrap();
        engine.find_local_models().unwrap();
        let view = engine.local_models().unwrap();
        assert_eq!((view.models.len(), view.found.as_slice()), (1, std::slice::from_ref(&model.file)));
        engine.add_local_model(&model.file).unwrap();
        assert!(engine.local_models().unwrap().found.is_empty());
        engine.shutdown();
    }

    #[tokio::test]
    async fn one_server_runs_at_a_time_and_a_changed_setting_starts_it_again() {
        let dir = crate::workspace::TestRoot::new();
        let starts = Starts::default();
        let (engine, _, model) = with_model(&dir, &starts);
        let other = add(&engine, &dir, "second");
        let serve = |conv: &str, id: &str| engine.with(|c| c.serve(conv, Some(id)));

        assert_eq!(serve("a", "local-none"), Err(GONE.into()));
        assert_eq!(engine.state().local_status, None);
        let run = serve("a", &model.id).unwrap();
        assert_eq!(engine.state().local_status.unwrap().state, LocalState::Loading, "a window opened now knows it is there");
        assert_eq!(serve("b", &model.id), Ok(run.clone()), "conversations share the one that runs");
        assert_eq!(starts.count(), 1);
        {
            let engines = starts.engines.lock().unwrap();
            let args = engines[0].args.join(" ");
            let key = engines[0].env["LLAMA_API_KEY"].clone().unwrap();
            assert!(args.contains(&format!("--port {}", run.port)) && args.contains("--host 127.0.0.1"), "{args}");
            assert!(key.len() >= 32 && !args.contains(&key), "a list of processes never shows the key");
        }

        engine.save_local_model(LocalModel { name: "Another name".into(), ..model.clone() }).unwrap();
        assert_eq!(serve("a", &model.id), Ok(run), "a new name reads nothing again");
        engine.save_local_model(LocalModel { context: 16_384, ..model.clone() }).unwrap();
        assert_eq!(serve("a", &model.id).unwrap().context, 16_384);
        assert_eq!((starts.count(), starts.ended()), (2, 1), "the old one ended first");

        // A reply under way in another conversation keeps the memory it is using.
        let (busy, _) = answering(&engine);
        assert_eq!(serve("a", &other.id), Err("error.localModel.busy".into()));
        assert_eq!(engine.stop_local_model(), Err("error.localModel.busy".into()));
        assert_eq!(engine.remove_local_model(&model.id), Err("error.localModel.busy".into()));
        engine.with(|c| {
            c.live.get_mut(&busy).unwrap().turn = None;
            c.convs.get_mut(&busy).unwrap().compacting = true;
        });
        assert_eq!(engine.stop_local_model(), Err("error.localModel.busy".into()), "a summary needs it too");
        assert_eq!(starts.count(), 2);
        engine.with(|c| c.convs.get_mut(&busy).unwrap().compacting = false);
        serve("a", &other.id).unwrap();
        assert_eq!(starts.count(), 3);

        engine.shutdown();
        assert_eq!(starts.ended(), 3, "nothing outlives Faber");
    }

    #[tokio::test]
    async fn an_idle_server_ends_with_its_agents_and_a_reply_under_way_keeps_it() {
        let dir = crate::workspace::TestRoot::new();
        let starts = Starts::default();
        let (engine, events, model) = with_model(&dir, &starts);
        engine.with(|c| c.serve("a", Some(&model.id))).unwrap();
        let (id, closed) = answering(&engine);
        let mut log = std::mem::replace(&mut starts.engines.lock().unwrap()[0].log, tokio::io::duplex(1).0);
        let states = || {
            let events = events.lock().unwrap();
            events
                .iter()
                .filter_map(|e| if let AppEvent::LocalModel { status } = e { Some(status.state) } else { None })
                .collect::<Vec<_>>()
        };
        log.write_all(
            b"x server is entering sleeping state\nx prompt processing, n_tokens = 5, progress = 0.50, t = 1 s / 9.0 tokens per second\n",
        )
        .await
        .unwrap();
        until("the reading shows", || states().last() == Some(&LocalState::Reading)).await;
        assert!(engine.with(|c| c.local.is_some()), "a long command of the reply is no idle time");

        log.write_all(b"x server is entering sleeping state\n").await.unwrap();
        until("it fell asleep", || engine.with(|c| c.local.as_ref().is_some_and(|s| s.asleep))).await;
        engine.with(|c| c.live.get_mut(&id).unwrap().turn = None);
        // It says nothing more: the reply ended without asking it again.
        until("the memory is given back", || states().last() == Some(&LocalState::Off)).await;
        assert_eq!(starts.ended(), 1);
        assert_eq!(closed.load(Ordering::Relaxed), 1, "its agent only knew the address that closed");
        assert!(engine.with(|c| c.live.is_empty()));
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_server_that_dies_ends_the_reply_that_waited_and_says_what_it_said() {
        let dir = crate::workspace::TestRoot::new();
        let starts = Starts::default();
        let (engine, _, model) = with_model(&dir, &starts);
        engine.with(|c| c.serve("a", Some(&model.id))).unwrap();
        let (id, _) = answering(&engine);
        let mut log = std::mem::replace(&mut starts.engines.lock().unwrap()[0].log, tokio::io::duplex(1).0);
        log.write_all(b"ggml: failed to allocate the buffer\n").await.unwrap();
        drop(log);
        until("the reply ends", || engine.with(|c| c.turn(&id).is_none())).await;
        let reply = engine.with(|c| c.convs[&id].messages.last().cloned()).unwrap();
        assert_eq!((reply.status, reply.error.as_deref()), (Some(Status::Error), Some("error.localModel.stopped")));
        let status = engine.local_models().unwrap().status.unwrap();
        assert_eq!(status.state, LocalState::Failed);
        assert!(status.detail.unwrap().contains("failed to allocate"));
        engine.with(|c| c.serve("a", Some(&model.id))).unwrap();
        assert_eq!(engine.local_models().unwrap().status.unwrap().state, LocalState::Loading, "the next message tries again");
        engine.shutdown();
    }

    /// The conversation "kit" of a project, running on a model of this PC, and what it runs on.
    fn leading(dir: &crate::workspace::TestRoot, spawn: Spawner, task: &str) -> (Engine, Pick) {
        let engine = super::super::kits::tests::engine(dir, spawn);
        let model = add(&engine, dir, "first");
        let program = dir.path().join(if cfg!(windows) { "llama-server.exe" } else { "llama-server" });
        std::fs::write(&program, "").unwrap();
        engine.choose_local_engine(Some(program)).unwrap();
        let folder = dir.path().canonicalize().unwrap();
        let project = engine.add_project(&folder.to_string_lossy()).unwrap();
        let pick = Pick { model: Some(model.id), ..super::super::kits::tests::pick(Vendor::Local) };
        engine.with(|c| {
            super::super::kits::tests::conversation(c, Area::Project, Some(&project.id), &folder, task);
            c.launch("kit", &pick).unwrap();
        });
        (engine, pick)
    }

    #[tokio::test]
    async fn a_conversation_on_this_pc_starts_a_lean_agent_that_talks_to_its_server_only() {
        let dir = crate::workspace::TestRoot::new();
        let starts = Starts::default();
        let (agents, arguments, _) = fake();
        let (engine, pick) = leading(&dir, spawner_of(&starts, agents), "Fix the parser");
        let (_, args) = arguments.lock().unwrap().last().cloned().unwrap();
        let after = |flag: &str| args.iter().position(|a| a == flag).map(|at| args[at + 1].clone());
        assert_eq!(after("--model"), pick.model);
        assert_eq!(after("--setting-sources").as_deref(), Some(""), "the person's plugins and hooks stay out: {args:?}");
        let own = engine.with(|c| c.live["kit"].tuning.local.as_ref().unwrap().name.clone());
        let words = after("--system-prompt").unwrap();
        assert!(words.len() < 3000 && words.contains(&format!("You are {own}, running on")), "a short prompt with its own name: {words}");
        for absent in ["--append-system-prompt", "--plugin-dir", "--effort", "--autocompact", "--agents"] {
            assert!(!args.iter().any(|a| a == absent), "{absent} in {args:?}");
        }
        assert!(args.iter().any(|a| a == "--strict-mcp-config"));

        let env = starts.agents.lock().unwrap().last().cloned().unwrap();
        let server = starts.engines.lock().unwrap()[0].env["LLAMA_API_KEY"].clone();
        let port = engine.with(|c| c.live["kit"].tuning.local.as_ref().unwrap().port);
        assert_eq!(env["ANTHROPIC_BASE_URL"], Some(format!("http://127.0.0.1:{port}")));
        assert_eq!(env["ANTHROPIC_AUTH_TOKEN"], server, "the server's key, never the person's sign-in");
        assert_eq!(env["ANTHROPIC_API_KEY"], server, "nor a key the program saved");

        engine.with(|c| {
            let sid = c.live["kit"].sid;
            c.launch("kit", &pick).unwrap();
            assert_eq!(c.live["kit"].sid, sid, "the same server keeps the same agent");
        });
        engine.stop_local_model().unwrap();
        engine.with(|c| {
            assert!(c.live.is_empty(), "an agent whose server is gone goes with it");
            c.launch("kit", &pick).unwrap();
        });
        assert_eq!(starts.count(), 2);

        // Auto's judge would be this same model.
        engine.set_access("kit", Permissions::Auto).unwrap();
        engine.with(|c| {
            c.claude_flags.auto_mode = true;
            c.launch("kit", &pick).unwrap();
            assert_eq!(c.live["kit"].runs, Permissions::AcceptEdits);
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn what_a_model_on_this_pc_hands_over_carries_the_person_s_own_words() {
        let dir = crate::workspace::TestRoot::new();
        let (agents, _, messages) = fake();
        let (engine, _) = leading(&dir, spawner_of(&Starts::default(), agents), "Make the page of my bakery load faster");
        let piece = |text: &str| serde_json::json!({ "title": "Cache", "brief": text, "job": "build" });
        engine.with(|c| {
            // The model fills the memory a helper of another lead would wait for.
            c.worker_memory.native_unix = true;
            c.live.get_mut("kit").unwrap().turn = Some("reply".into());
            c.launch_helper("kit", "one", &piece("Write a cache in a.js"), None).unwrap();
            let second = c.launch_helper("kit", "two", &piece("Write a test"), None).unwrap_err();
            assert!(second.contains("memory for one"), "{second}");
        });
        let read = || messages.lock().unwrap().iter().map(|(_, m)| m.to_string()).find(|m| m.contains("Write a cache in a.js"));
        until("the helper reads its piece", || read().is_some()).await;
        let read = read().unwrap();
        assert!(read.contains("Make the page of my bakery load faster") && read.contains("<person_request>"), "{read}");

        // The person keeps their words out: the other AI gets the brief alone and is told so, in the same conversation.
        let model = engine.local_models().unwrap().models[0].clone();
        engine.save_local_model(LocalModel { brief_only: true, ..model.clone() }).unwrap();
        engine.with(|c| {
            c.helpers.clear();
            c.launch_helper("kit", "alone", &piece("Write a cache in b.js"), None).unwrap();
        });
        let alone = || messages.lock().unwrap().iter().map(|(_, m)| m.to_string()).find(|m| m.contains("Write a cache in b.js"));
        until("the helper reads the brief alone", || alone().is_some()).await;
        let alone = alone().unwrap();
        assert!(!alone.contains("bakery") && !alone.contains("<person_request>") && alone.contains("messages were not sent"), "{alone}");
        let saved = engine.with(|c| c.store.local_models().unwrap());
        assert!(saved.models[0].brief_only, "kept in the file");
        engine.save_local_model(model).unwrap();
        engine.with(|c| {
            c.helpers.clear();
            c.store.save_local_models(&LocalModels::default()).unwrap();
            let unknown = c.launch_helper("kit", "unknown", &piece("Write a cache in c.js"), None).unwrap_err();
            assert!(unknown.contains("could not be read"), "{unknown}");
            c.store
                .save_local_models(&LocalModels { models: vec![LocalModel { brief_only: false, ..saved.models[0].clone() }], ..saved })
                .unwrap();
        });

        // The AI the person named, put where a small model puts it, and one that is not connected here.
        engine.with(|c| {
            c.helpers.clear();
            let piece = |model: &str, job: &str| serde_json::json!({ "brief": "Look at a.js", "job": job, "model": model });
            let unasked = c.launch_helper("kit", "unasked", &piece("haiku", "read"), None);
            assert!(unasked.unwrap_err().contains("did not ask for that AI"));
            c.convs.get_mut("kit").unwrap().messages[0].text = "Ask haiku to read a.js, antigravity to write it".into();
            c.start_helper("kit", "named".into(), serde_json::json!({ "to": "haiku", "tell": "Read a.js", "job": "read" }));
            let model = c.helpers.values().map(|h| h.model.clone()).collect::<Vec<_>>();
            assert!(model.len() == 1 && model[0].contains("haiku"), "{model:?}");
            for (job, call) in [("review", "judge"), ("review", "any")] {
                c.helpers.clear();
                let input = if call == "any" { serde_json::json!({ "brief": "Judge a.js", "job": job }) } else { piece("haiku", job) };
                c.launch_helper("kit", call, &input, None).unwrap();
                let model = &c.helpers[call].model;
                assert_eq!(model.contains("haiku"), call == "judge", "{model}");
            }
            c.helpers.clear();
            let absent = c.launch_helper("kit", "absent", &piece("antigravity", "build"), None);
            assert!(absent.unwrap_err().contains("not connected"));
        });

        engine.with(|c| {
            c.helpers.clear();
            c.convs.get_mut("kit").unwrap().messages[0].text.clear();
            let alone = c.launch_helper("kit", "three", &piece("Write a test"), None).unwrap_err();
            assert!(alone.contains("no words from the person"), "{alone}");

            // No other road leads out: a conversation it starts would carry only its own words.
            c.convs.get_mut("kit").unwrap().messages[0].text = "Make it faster".into();
            let new = NewSession {
                title: "Part".into(),
                brief: "Write a test".into(),
                ai: crate::sibling::Ai::Auto,
                model: None,
                effort: None,
                work: None,
                keep_going: false,
                step: None,
                skills: vec![],
            };
            let count = c.convs.len();
            let mut child = c.convs["kit"].clone();
            (child.id, child.started_by) = ("child".into(), Some("kit".into()));
            c.convs.insert("child".into(), child);
            let tries = [
                c.session_start("kit", new.clone()),
                c.session_message("kit", "child", "Write a test"),
                c.session_resume("kit", "child", None),
            ];
            for refused in tries {
                assert!(refused.unwrap_err().contains("use the helper tool"));
            }
            c.convs.remove("child");
            assert_eq!(c.convs.len(), count);

            // An account still answers while the person already picked this model for what comes next.
            c.live.get_mut("kit").unwrap().vendor = Vendor::Claude;
            c.convs.get_mut("kit").unwrap().choice = Some(Choice { vendor: "local".into(), model: None, effort: None });
            let started = c.session_start("kit", NewSession { ai: crate::sibling::Ai::Same, ..new });
            let child = started.unwrap();
            assert_eq!(c.convs[&child].choice.as_ref().unwrap().vendor, "auto", "the person's pick is for this conversation alone");
            c.live.get_mut("kit").unwrap().vendor = Vendor::Local;
            c.convs.get_mut("kit").unwrap().started_by = Some("lead".into());
            let brief = c.launch_helper("kit", "four", &piece("Write a test"), None).unwrap_err();
            assert!(brief.contains("another AI started"), "its brief is not the person's words: {brief}");
        });
        engine.shutdown();
    }

    /// Found with a real model on 2026-12-22: its first command waited for a plan it has no tool to state.
    #[tokio::test]
    async fn a_model_on_this_pc_is_asked_for_no_plan_and_no_closing_block() {
        let dir = crate::workspace::TestRoot::new();
        let (agents, _, _) = fake();
        let (engine, _) = leading(&dir, spawner_of(&Starts::default(), agents), "Fix the parser");
        let look = serde_json::json!({ "command": "ls -R src test 2>/dev/null; cat package.json" });
        engine.with(|c| {
            let edit = serde_json::from_value(
                serde_json::json!({ "id": "edit", "name": "Edit", "input": { "file_path": "a.rs" }, "ok": true, "at": 0 }),
            );
            let mut reply = Message::new("fixed".into(), Role::Assistant, "Fixed".into(), 2);
            (reply.vendor, reply.status, reply.tools) = (Some(Vendor::Local), Some(Status::Streaming), Some(vec![edit.unwrap()]));
            c.convs.get_mut("kit").unwrap().messages.push(reply);
            let live = c.live.get_mut("kit").unwrap();
            (live.turn, live.permissions) = (Some("fixed".into()), Permissions::Ask);
            let sid = live.sid;
            for (vendor, card) in [(Vendor::Local, "Bash"), (Vendor::Claude, "AskUserQuestion")] {
                c.live.get_mut("kit").unwrap().vendor = vendor;
                c.handle("kit", sid, EngineEvent::Permission { request_id: "one".into(), tool: "Bash".into(), input: look.clone() });
                let shown = c.convs.get_mut("kit").unwrap().messages.last_mut().unwrap().permissions.take().unwrap();
                assert_eq!(shown.iter().map(|p| p.tool.as_str()).collect::<Vec<_>>(), [card], "{vendor:?}");
            }

            // A block it wrote anyway, the way a real one did: off the answer, and no reason to call the work unfinished.
            for (vendor, broken) in [(Vendor::Local, false), (Vendor::Claude, true)] {
                c.live.get_mut("kit").unwrap().vendor = vendor;
                let mark = "<|faber-wrap-up|>";
                let end = format!("\nAll tests pass.\n\n{mark}\n{{\"summary\":\"Fixed\",\"tests\":\"5/5\"}}\n{mark}");
                c.handle("kit", sid, EngineEvent::Text(end));
                c.flush_trailer("kit", true);
                let reply = c.convs.get_mut("kit").unwrap().messages.last_mut().unwrap();
                assert!(reply.text.trim_end().ends_with("All tests pass."), "{}", reply.text);
                assert_eq!(reply.conclusion_error.take().is_some(), broken, "{vendor:?}");
            }

            c.live.get_mut("kit").unwrap().turn = None;
            c.convs.get_mut("kit").unwrap().plan = None;
            for (vendor, wanted) in [(Vendor::Local, false), (Vendor::Claude, true)] {
                let reply = c.convs.get_mut("kit").unwrap().messages.last_mut().unwrap();
                (reply.vendor, reply.status) = (Some(vendor), Some(Status::Done));
                assert_eq!(crate::conversation_state::needs_conclusion(&c.convs["kit"]), wanted, "{vendor:?}");
                assert_eq!(c.can_request_conclusion("kit"), wanted, "{vendor:?}");
            }
            let kit = c.convs.get_mut("kit").unwrap();
            kit.messages.last_mut().unwrap().vendor = Some(Vendor::Local);
            kit.started_by = Some("lead".into());
            assert!(crate::conversation_state::needs_conclusion(kit), "a lead that waits for its report is not told it ended");
            kit.started_by = None;
            assert!(!crate::conversation_state::needs_conclusion(kit));
            let checks = |state| Some(crate::model::Checks { state, passed: 0, failed: vec![] });
            kit.messages.last_mut().unwrap().checks = checks(crate::model::ChecksState::Failed);
            assert!(crate::conversation_state::needs_conclusion(kit), "its last checks failed");
            kit.messages.last_mut().unwrap().checks = checks(crate::model::ChecksState::Passed);
            kit.messages.last_mut().unwrap().conclusion_error = Some("refused".into());
            let mut after = Message::new("after".into(), Role::Assistant, "I could not fix it".into(), 3);
            (after.vendor, after.status) = (Some(Vendor::Local), Some(Status::Done));
            let mut added = Message::new("added".into(), Role::User, "Also rename x".into(), 3);
            added.joins = true;
            kit.messages.push(added);
            kit.messages.push(after);
            assert!(crate::conversation_state::needs_conclusion(kit), "Faber refused its done, and it never gave another");
        });
        engine.shutdown();
    }

    /// Going back to an account: its session never heard what the model on this PC said meanwhile.
    #[test]
    fn a_session_left_for_a_model_of_this_pc_is_told_what_it_missed() {
        let said = |role, vendor| Message { vendor, ..Message::new(new_id(), role, "words".into(), 1) };
        let conversation = |between: Vendor| -> Conversation {
            let mut c: Conversation = serde_json::from_value(
                serde_json::json!({ "id": "c", "title": "", "area": "chat", "createdAt": 1, "updatedAt": 1, "messages": [] }),
            )
            .unwrap();
            c.sessions.insert(Vendor::Claude, "old".into());
            for (role, vendor) in
                [(Role::User, None), (Role::Assistant, Some(Vendor::Claude)), (Role::User, None), (Role::Assistant, Some(between))]
            {
                c.messages.push(said(role, vendor));
            }
            c
        };
        assert_eq!(unheard(&conversation(Vendor::Local), Vendor::Claude).len(), 2);
        assert!(unheard(&conversation(Vendor::Claude), Vendor::Claude).is_empty());
        // A turn that failed before a word, or a command such as /compact, told the account nothing.
        for (asked, reply, status) in [("words", "", Status::Error), ("/compact", "Done", Status::Done)] {
            let mut c = conversation(Vendor::Local);
            c.messages.push(Message { text: asked.into(), ..said(Role::User, None) });
            c.messages.push(Message { text: reply.into(), status: Some(status), ..said(Role::Assistant, Some(Vendor::Claude)) });
            assert_eq!(unheard(&c, Vendor::Claude).len(), 4, "{asked}");
        }
        let mut lost = conversation(Vendor::Local);
        lost.sessions.clear();
        assert!(unheard(&lost, Vendor::Claude).is_empty(), "a new session gets the whole history instead");
    }

    #[tokio::test]
    async fn what_the_agent_is_told_waits_until_the_model_is_loaded() {
        let dir = crate::workspace::TestRoot::new();
        let starts = Starts::default();
        let (agents, _, messages) = fake();
        let (engine, _) = leading(&dir, spawner_of(&starts, agents), "Fix the parser");
        let turn = |text: &str| crate::events::UserTurn { text: text.into(), ..Default::default() };
        let heard = |text: &str| messages.lock().unwrap().iter().any(|(_, m)| m["type"] == "user" && m.to_string().contains(text));
        engine.with(|c| c.live["kit"].session.send(turn("first words")));
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert!(!heard("first words"), "the CLI would knock on a closed door");
        let mut log = std::mem::replace(&mut starts.engines.lock().unwrap()[0].log, tokio::io::duplex(1).0);
        log.write_all(b"main: model loaded\n").await.unwrap();
        until("the agent hears it", || heard("first words")).await;
        engine.with(|c| c.live["kit"].session.send(turn("more words")));
        until("nothing waits any more", || heard("more words")).await;
        engine.shutdown();
    }

    #[tokio::test]
    async fn stopping_before_the_model_is_loaded_gives_the_agent_a_turn_to_end() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = leading(&dir, spawner_of(&Starts::default(), fake().0), "Fix the parser");
        let heard = Arc::new(Mutex::new(Vec::new()));
        let log = heard.clone();
        let agent = Session::from_fn(move |command| {
            log.lock().unwrap().push(match command {
                SessionCommand::Send(turn) => turn.text,
                SessionCommand::Interrupt => "stop".into(),
                _ => "other".into(),
            });
        });
        let held = engine.with(|c| c.until_loaded(agent));
        held.send(crate::events::UserTurn { text: "words".into(), ..Default::default() });
        assert!(heard.lock().unwrap().is_empty());
        held.interrupt();
        assert_eq!(*heard.lock().unwrap(), ["words", "stop"]);
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_message_to_it_starts_it_and_auto_goes_back_to_an_account() {
        let dir = crate::workspace::TestRoot::new();
        let starts = Starts::default();
        let (agents, _, _) = fake();
        let engine = super::super::kits::tests::engine(&dir, spawner_of(&starts, agents));
        let model = add(&engine, &dir, "first");
        let program = dir.path().join(if cfg!(windows) { "llama-server.exe" } else { "llama-server" });
        std::fs::write(&program, "").unwrap();
        engine.choose_local_engine(Some(program)).unwrap();
        let local = Choice { vendor: "local".into(), model: Some(model.id.clone()), effort: None };
        let auto = Choice { vendor: "auto".into(), model: None, effort: None };
        let send = |id: Option<String>, choice: Choice| {
            let request = SendRequest {
                conversation_id: id,
                area: Area::Chat,
                project_id: None,
                text: "Hello".into(),
                images: vec![],
                files: vec![],
                choice,
            };
            engine.send(request).unwrap()
        };

        engine.warm(WarmRequest { conversation_id: None, area: Area::Chat, project_id: None, choice: local.clone() });
        assert_eq!(starts.count(), 0, "choosing it in the list loads nothing");
        let id = send(None, local);
        until("the model starts", || starts.count() == 1).await;
        let reply = |engine: &Engine| engine.with(|c| c.convs[&id].messages.last().cloned()).unwrap();
        assert_eq!((reply(&engine).vendor, reply(&engine).model), (Some(Vendor::Local), Some(model.id.clone())));

        engine.with(|c| {
            let sid = c.live[&id].sid;
            c.handle(&id, sid, EngineEvent::Text("Hi".into()));
            c.handle(
                &id,
                sid,
                EngineEvent::Done {
                    ok: true,
                    reason: String::new(),
                    cost_total_usd: None,
                    input_tokens: 0,
                    output_tokens: 0,
                    cache_read_tokens: 0,
                    cache_write_tokens: 0,
                    cache_write_1h_tokens: 0,
                    incomplete: false,
                },
            );
        });
        until("the reply ends", || reply(&engine).status == Some(Status::Done)).await;
        send(Some(id.clone()), auto);
        until("an account answers", || reply(&engine).vendor.is_some_and(|vendor| vendor != Vendor::Local)).await;

        engine.remove_local_model(&model.id).unwrap();
        assert_eq!(engine.with(|c| c.local_missing(Some(&model.id))), GONE);
        engine.shutdown();
    }
}
