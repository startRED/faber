//! The commands Faber answers, in one table. The Tauri window calls them, and so do the command line and the tests; each
//! front end only carries a name and its arguments here and the answer back, so a rule lives once, in Rust. A command's
//! arguments are a JSON object with camelCase keys, as the screen's `ui/api.ts` sends them, and a failure is an error key
//! (`error.*`), never a sentence.
//!
//! What only a window can do (dialogs, revealing a file, the tray, updating) is a method of [`Shell`], which the front end
//! implements and a front end without a window leaves at its default, `error.host.noWindow`. The few commands that are
//! the window's whole business (the browser pane, its cookies) are listed here as [`Kind::Window`] so every caller sees the
//! whole list, and the front end answers them itself.

#[macro_use]
mod macros;
mod agent_commands;
mod ask;
pub mod autostart;
pub mod awake;
mod dictation;
mod failure;
mod feed;
pub mod folder;
pub mod look;
pub mod pane;
mod project_commands;
mod queues;
pub mod reach;
mod report;
pub mod setup;
mod table;
pub mod terminal;
mod tools;
pub mod tray;
pub mod views;

pub use failure::Failure;
pub use feed::Feed;
pub use reach::{Caller, Reach};

use faber_engine::codex::{ModelInfo, read_codex_account_models};
use faber_engine::engine::Emit;
use faber_engine::model::{Settings, Vendor};
use faber_engine::proc::{Spawner, real_spawner};
use faber_engine::{AppEvent, Engine, EngineOptions};
use serde::Serialize;
use serde_json::{Value, json};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::Duration;
use tokio::runtime::Handle;
use tokio::sync::broadcast;

pub type Res<T> = Result<T, String>;

#[cfg(feature = "test-hooks")]
static FIRST_USER_BLOCKED: OnceLock<Mutex<Option<String>>> = OnceLock::new();

#[cfg(feature = "test-hooks")]
pub fn first_user_blocked_action() -> Option<String> {
    lock(FIRST_USER_BLOCKED.get_or_init(|| Mutex::new(None))).take()
}

/// Refuses actions outside the isolated first-user walkthrough, before either shell can dispatch them.
#[cfg(feature = "test-hooks")]
pub fn first_user_guard(command: &str) -> bool {
    if !std::env::var_os("FABER_FIRST_USER").is_some_and(|value| value == "1") || !macros::first_user_blocked(command) {
        return false;
    }
    *lock(FIRST_USER_BLOCKED.get_or_init(|| Mutex::new(None))) = Some(command.to_string());
    true
}

tokio::task_local! { static REQUEST_REVOKED: Option<Arc<AtomicBool>>; }
tokio::task_local! { static OUTSIDE: bool; }
/// Whether this command came from outside the screen: the command line or an agent.
fn outside() -> bool {
    OUTSIDE.try_with(|outside| *outside).unwrap_or(false)
}
fn request_flag() -> Option<Arc<AtomicBool>> {
    REQUEST_REVOKED.try_with(Clone::clone).ok().flatten()
}
fn check_revoked(flag: Option<&AtomicBool>) -> Res<()> {
    if flag.is_some_and(|flag| flag.load(Ordering::Acquire)) { Err("error.channel.revoked".into()) } else { Ok(()) }
}

/// What every window-only answer says when the front end has no window.
pub const NO_WINDOW: &str = "error.host.noWindow";

/// What a command does, for callers that decide by it: the command line refuses [`Kind::StartsTurn`] past a set depth of
/// agents calling agents, and lists [`Kind::Read`] ones as safe.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// Changes nothing a person would miss: reading, or telling the engine what the screen shows.
    Read,
    Write,
    /// Starts an agent's turn, which spends the person's quota.
    StartsTurn,
    /// Needs a window; the front end answers it.
    Window,
}

/// One command as the table writes it.
pub(crate) struct Entry {
    pub name: &'static str,
    pub args: &'static [(&'static str, &'static str)],
    pub schema: fn() -> Value,
    pub kind: Kind,
    pub reach: Reach,
    /// The doc comment's lines, each with its leading space.
    pub doc: &'static [&'static str],
}

/// One command as callers see it. `args` are the JSON keys and the Rust type each takes, as written in the table; `reach`
/// says who may send it (`free`, `own`, `ask`, `person`, `screen`, see [`Reach`]) and `conversation` where its arguments
/// name the conversation it acts on (a JSON pointer, for `own`); `about` is what it does, in a sentence or two.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandInfo {
    pub name: &'static str,
    pub args: Vec<(String, &'static str)>,
    pub input_schema: Value,
    pub kind: Kind,
    pub reach: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conversation: Option<&'static str>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub about: String,
}

fn argument_type(ty: &str) -> Value {
    let ty = ty.trim();
    if let Some(inner) = ty.strip_prefix("Option<").and_then(|s| s.strip_suffix('>')) {
        return argument_type(inner);
    }
    if let Some(inner) = ty.strip_prefix("Vec<").and_then(|s| s.strip_suffix('>')) {
        return serde_json::json!({"type":"array", "items":argument_type(inner)});
    }
    match ty {
        "ListState" => {
            let states: Vec<_> = views::STATES.iter().copied().chain(["running"]).collect();
            serde_json::json!({"type":"string","enum":states})
        }
        "Role" => serde_json::json!({"type":"string","enum":["user","assistant"]}),
        "String" => serde_json::json!({"type":"string"}),
        "bool" => serde_json::json!({"type":"boolean"}),
        "u8" | "u16" | "u32" | "u64" | "u128" | "usize" | "i8" | "i16" | "i32" | "i64" | "i128" | "isize" => {
            serde_json::json!({"type":"integer"})
        }
        "f64" | "f32" => serde_json::json!({"type":"number"}),
        _ => serde_json::json!({"type":"object", "description":format!("{ty} JSON value")}),
    }
}

fn argument_schema(args: &[(&str, &str)]) -> Value {
    let mut properties = serde_json::Map::new();
    let mut required = Vec::new();
    for (name, ty) in args {
        let name = camel(name);
        properties.insert(name.clone(), argument_type(ty));
        if !ty.starts_with("Option<") {
            required.push(name);
        }
    }
    serde_json::json!({"type":"object", "properties":properties, "required":required})
}

/// Names the table never holds: a connection answers them itself (the command line's greeting and its event stream).
pub const RESERVED: [&str; 2] = ["hello", "subscribe"];

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// Why a dialog gave no path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PickError {
    /// There is no window to show it in.
    NoWindow,
    /// The person picked something that is not on this computer (a share, a cloud placeholder).
    NotLocal,
}

/// What a dialog answers: the path picked, none when the person cancelled, or why there was no answer.
pub type Picked = Result<Option<PathBuf>, PickError>;

/// The kind of file a dialog offers: its name and the extensions, without the dot.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Filter {
    pub name: &'static str,
    pub extensions: &'static [&'static str],
}

/// The part of the front end the host calls back. One with no window (the command line) keeps the defaults.
pub trait Shell: Send + Sync + 'static {
    /// Hears every engine event first, before the screen does (the tray, keeping the PC awake). The engine calls it with its
    /// lock held, so anything that may wait for that lock goes to another thread.
    fn heard(&self, _event: &AppEvent) {}
    /// The settings as the screen shows them, with what only the shell knows filled in, such as whether Faber starts with the
    /// system.
    fn shown_settings(&self, settings: Settings) -> Settings {
        shown(settings)
    }
    /// Sends one event, as the screen receives it, to the window if there is one.
    fn emit(&self, _event: &Value) {}
    /// How a tool move at start goes, before the engine answers anything: the screen shows it over its first frame.
    fn storage_move(&self, progress: MoveProgress) {
        self.emit(&json!({ "type": "storageMove", "progress": progress }));
    }
    /// Closes Faber the usual way (drafts saved, the engine stopped) and opens it again, for a tool move at start.
    fn relaunch(&self) -> Res<()> {
        Err(NO_WINDOW.into())
    }
    /// Whether this shell's window can show a tool move while Faber starts: only then does Storage offer one.
    fn moves_tools(&self) -> bool {
        false
    }
    /// The version of the program that runs; the screen shows it.
    fn version(&self) -> String {
        env!("CARGO_PKG_VERSION").to_string()
    }
    /// The desktop shell that runs the screen.
    fn report_shell(&self) -> &'static str {
        "unknown"
    }
    /// Stores settings through `persist`, together with whatever only the shell keeps for them (registering to start with the
    /// system, which is undone if `persist` fails). `autostart` is the patch's switch for it, if it carries one.
    fn persist_settings(&self, _autostart: Option<bool>, persist: &mut dyn FnMut() -> Res<Settings>) -> Res<Settings> {
        persist()
    }
    /// Settings were saved: the shell applies what it keeps itself (keeping the PC awake).
    fn settings_saved(&self, _settings: &Settings) {}
    /// A folder dialog.
    fn pick_folder(&self) -> BoxFuture<'_, Picked> {
        Box::pin(async { Err(PickError::NoWindow) })
    }
    /// A dialog to pick one file.
    fn pick_file(&self, _filter: Option<Filter>) -> BoxFuture<'_, Picked> {
        Box::pin(async { Err(PickError::NoWindow) })
    }
    /// A dialog to pick where a file is saved, offering `name`.
    fn pick_save(&self, _filter: Option<Filter>, _name: String) -> BoxFuture<'_, Picked> {
        Box::pin(async { Err(PickError::NoWindow) })
    }
    /// Opens a conversation in the window.
    fn show_conversation(&self, _id: &str) -> Res<()> {
        Err(NO_WINDOW.into())
    }
    /// Shows a file or folder in the file manager, selected and never opened.
    fn reveal(&self, _path: PathBuf) -> Res<()> {
        Err(NO_WINDOW.into())
    }
    /// Opens a web address in the person's own browser, never inside Faber. The address is already checked to be `http(s)`.
    fn open_link(&self, _url: &str) -> Res<()> {
        Err(NO_WINDOW.into())
    }
    /// The words the shell shows by itself (tray menu, tooltip, notification), as the screen sends them.
    fn set_texts(&self, _texts: Value) -> Res<()> {
        Err(NO_WINDOW.into())
    }
    /// Where the update is, as the screen shows it. A shell that never updates itself has nothing to report.
    fn update_status(&self) -> Value {
        json!({ "phase": "none" })
    }
    /// "Check for updates now": looks once, downloads what it finds, and answers where the update is.
    fn update_check(&self) -> BoxFuture<'_, Res<Value>> {
        Box::pin(async { Err(NO_WINDOW.into()) })
    }
    /// "Update ready, restart": installs the kept update now.
    fn update_restart(&self) -> BoxFuture<'_, Res<()>> {
        Box::pin(async { Err(NO_WINDOW.into()) })
    }
    /// Held for the whole of a CLI or catalog install: while it lives, no update ends the process. Refused when one is
    /// already closing the program.
    fn hold_install(&self) -> Res<Box<dyn Send>> {
        Ok(Box::new(()))
    }
    /// Whether any field on the screen holds something typed or attached and not sent.
    fn draft_dirty(&self, _dirty: bool) {}
    /// Whether a game or another full-screen app is in front.
    fn game_in_front(&self) -> bool {
        false
    }
    /// The program is closing: release what the shell holds, such as the request to keep the PC awake.
    fn shut_down(&self) {}
}

/// The settings as the screen shows them before the shell adds what only it knows.
pub fn shown(settings: Settings) -> Settings {
    let mut settings = settings.shown();
    settings.appearance = look::usable(settings.appearance.take());
    settings
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Under the config folder (Roaming on Windows), never next to a program: the per-user installer's own default folder is
/// `%LOCALAPPDATA%\Faber`, so the data must not be there.
pub fn default_data_dir(config_dir: &std::path::Path) -> PathBuf {
    config_dir.join("Faber")
}

mod storage_choice;
pub use storage_choice::Choice as StorageChoice;
pub use storage_choice::MoveProgress;

/// The data folder: `FABER_DATA_DIR` when set (tests, a second copy), else the default under the config folder.
pub fn data_dir_from_env() -> Option<PathBuf> {
    match std::env::var_os("FABER_DATA_DIR") {
        Some(dir) => Some(PathBuf::from(dir)),
        None => dirs::config_dir().map(|config| default_data_dir(&config)),
    }
}

/// The installed Faber's data folder, whose crash file a standing goal of Faber's own repository reads (never writes). It is
/// the default folder whatever `FABER_DATA_DIR` says, so a development run with a folder of its own still reads the installed
/// one's. None for a test build and a hidden run, which never look at a real one.
pub fn installed_data_dir(hidden: bool) -> Option<PathBuf> {
    if cfg!(feature = "test-hooks") || hidden { None } else { dirs::config_dir().map(|config| default_data_dir(&config)) }
}

/// Where an event goes once it is not the engine's: to the window and to every subscriber.
#[derive(Clone)]
struct Voice {
    shell: Arc<dyn Shell>,
    events: broadcast::Sender<Value>,
}

impl Voice {
    fn say(&self, event: &impl Serialize) {
        if let Ok(value) = serde_json::to_value(event) {
            self.shell.emit(&value);
            // With nobody subscribed this keeps nothing.
            let _ = self.events.send(value);
        }
    }
}

/// What the engine's events pass through before the host exists: the engine is built with [`Wiring::emitter`], then handed
/// to [`Wiring::host`].
pub struct Wiring {
    shell: Arc<dyn Shell>,
    feed: Arc<Mutex<Feed>>,
    events: broadcast::Sender<Value>,
}

/// Events kept for a subscriber that reads late. One that falls further behind is told it lagged and should read `state` again.
const EVENTS_KEPT: usize = 256;

impl Wiring {
    pub fn new(shell: Arc<dyn Shell>) -> Self {
        Self { shell, feed: Arc::default(), events: broadcast::channel(EVENTS_KEPT).0 }
    }

    /// The engine's event sink: the shell hears the event, then the screen and every subscriber get it as the screen does
    /// (a streaming reply carries only its changed steps, `feed.rs`).
    pub fn emitter(&self) -> Emit {
        let (shell, feed, events) = (self.shell.clone(), self.feed.clone(), self.events.clone());
        Arc::new(move |event: AppEvent| {
            // What the person's terminal prints is for the window alone: no tray rule reads it and no subscriber of the
            // command line or of an AI hears it.
            if matches!(event, AppEvent::Terminal { .. } | AppEvent::TerminalExit { .. }) {
                shell.emit(&serde_json::to_value(&event).unwrap_or(Value::Null));
                return;
            }
            shell.heard(&event);
            let event = match event {
                AppEvent::Settings { settings } => AppEvent::Settings { settings: shell.shown_settings(settings) },
                event => event,
            };
            let value = lock(&feed).shrink(event);
            shell.emit(&value);
            // With nobody subscribed this keeps nothing.
            let _ = events.send(value);
        })
    }

    /// The host around `engine`. `hidden` is a test or automated run: no visible dialog may open in it.
    pub fn host(self, engine: Engine, data_dir: PathBuf, hidden: bool, runtime: Handle) -> Host {
        let tools = engine.clone();
        let dictation = faber_engine::dictation::Dictation::new(
            &data_dir,
            Arc::new(move || tools.tool_store().runtime_interpreter(faber_engine::dictation::KIT)),
        );
        Host {
            engine,
            feed: self.feed,
            voice: Voice { shell: self.shell.clone(), events: self.events },
            dictation,
            shell: self.shell,
            data_dir: data_dir.clone(),
            hidden,
            runtime,
            models: Arc::default(),
            antigravity_models: Mutex::default(),
            loading_models: Arc::default(),
            models_read_at: Arc::default(),
            pane: OnceLock::new(),
            asks: Mutex::default(),
            #[cfg(test)]
            live_modes: Mutex::default(),
            storage_choice: Mutex::new(storage_choice::Choice::locked(&data_dir)),
            _start_lock: None,
        }
    }
}

/// The engine and what the commands share around it.
pub struct Host {
    pub engine: Engine,
    /// What the screen last heard of each streaming reply (`feed.rs`).
    pub feed: Arc<Mutex<Feed>>,
    pub shell: Arc<dyn Shell>,
    pub data_dir: PathBuf,
    /// A test or automated run: it never opens a visible dialog.
    pub hidden: bool,
    /// Where the host's own background work runs.
    pub runtime: Handle,
    /// ChatGPT models this account can use; empty until the Codex CLI answers.
    models: Arc<Mutex<Vec<ModelInfo>>>,
    antigravity_models: Mutex<Option<Vec<ModelInfo>>>,
    /// Set while Codex is being asked for its limits and models, which starts two Codex processes: one asking at a time is
    /// enough.
    loading_models: Arc<AtomicBool>,
    /// When the account's model list was last read, in seconds since the epoch; 0 before the first reading.
    models_read_at: Arc<AtomicU64>,
    voice: Voice,
    /// Voice input: nothing is loaded until a dictation starts, and it is let go after a few idle minutes.
    dictation: Arc<faber_engine::dictation::Dictation>,
    /// Faber's own browser pane, when a host test wires one directly; the Tauri shell answers the pane's commands itself.
    pane: OnceLock<Arc<pane::Pane>>,
    asks: Mutex<ask::Book>,
    /// The sessions a test pretends are running, by conversation, with their mode (`live_mode`).
    #[cfg(test)]
    live_modes: Mutex<std::collections::HashMap<String, faber_engine::model::Permissions>>,
    storage_choice: Mutex<storage_choice::Choice>,
    /// Held for the host's life, so a later start on the same data folder moves no tool while this one runs.
    _start_lock: Option<std::fs::File>,
}

/// CLI and catalog installs running now: a restart for a tool move waits for none of them to be cut.
static INSTALLS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

/// Held for the whole of a CLI or catalog install: the shell's own hold (no update ends the process meanwhile) and the count
/// [`installing`] reads.
pub(crate) struct Installing(#[allow(dead_code)] Box<dyn Send>);

impl Installing {
    fn begin(held: Box<dyn Send>) -> Self {
        INSTALLS.fetch_add(1, Ordering::SeqCst);
        Self(held)
    }
}

impl Drop for Installing {
    fn drop(&mut self) {
        INSTALLS.fetch_sub(1, Ordering::SeqCst);
    }
}

pub(crate) fn installing() -> bool {
    INSTALLS.load(Ordering::SeqCst) > 0
}

impl Host {
    /// Begins an install: refused when an update is already closing the program.
    pub(crate) fn hold_install(&self) -> Res<Installing> {
        self.shell.hold_install().map(Installing::begin)
    }

    /// Gives the host the pane the window commands `site_*` and `cookie_*` ask. Set once; a second call changes nothing.
    pub fn set_pane(&self, pane: Arc<pane::Pane>) {
        let _ = self.pane.set(pane);
    }

    /// The pane, or `error.host.noWindow` where the front end has none.
    pub(crate) fn pane(&self) -> Result<&Arc<pane::Pane>, String> {
        self.pane.get().ok_or_else(|| NO_WINDOW.to_string())
    }

    /// Every event from now on, as the screen receives it. A reply already streaming arrives as its changed steps only
    /// (`feed.rs`), so a subscriber reads `open` (or `state`) first, and again after it lags.
    pub fn subscribe(&self) -> broadcast::Receiver<Value> {
        self.voice.events.subscribe()
    }

    /// Tells the window and every subscriber something that did not come from the engine (a setup step, the model list).
    pub(crate) fn announce(&self, event: &impl Serialize) {
        self.voice.say(event);
    }

    /// The whole table, built once.
    pub fn commands() -> &'static [CommandInfo] {
        static LIST: OnceLock<Vec<CommandInfo>> = OnceLock::new();
        LIST.get_or_init(|| {
            table::TABLE
                .iter()
                .map(|e| CommandInfo {
                    name: e.name,
                    args: e.args.iter().map(|(arg, ty)| (camel(arg), *ty)).collect(),
                    input_schema: (e.schema)(),
                    kind: e.kind,
                    reach: e.reach.word(),
                    conversation: if let Reach::Own(pointer) = e.reach { Some(pointer) } else { None },
                    about: e.doc.iter().map(|line| line.trim()).collect::<Vec<_>>().join(" "),
                })
                .collect()
        })
    }

    /// The commands anything but the screen may send: what the command line's help and the AI's tools list.
    pub fn exported() -> impl Iterator<Item = &'static CommandInfo> {
        Host::commands().iter().filter(|c| c.reach != Reach::Screen.word())
    }

    pub fn kind(command: &str) -> Option<Kind> {
        table::TABLE.iter().find(|e| e.name == command).map(|e| e.kind)
    }

    pub fn reach(command: &str) -> Option<Reach> {
        table::TABLE.iter().find(|e| e.name == command).map(|e| e.reach)
    }

    /// Runs one command for `caller`, after the rule of who may send it ([`reach::check`]): the screen's own `dispatch` is
    /// this for [`Caller::Screen`]. A name not in the table is `error.host.unknownCommand` whoever asks.
    pub async fn dispatch_session(
        &self,
        caller: &Caller,
        command: &str,
        args: Value,
        revoked: Option<Arc<AtomicBool>>,
    ) -> Result<Value, Failure> {
        let revoked = if matches!(Self::kind(command), Some(Kind::Write | Kind::StartsTurn)) { revoked } else { None };
        REQUEST_REVOKED.scope(revoked, self.dispatch_as(caller, command, args)).await
    }

    pub async fn dispatch_as(&self, caller: &Caller, command: &str, args: Value) -> Result<Value, Failure> {
        // A live capture can be from the person's own tab. It stays on the person's screen.
        if matches!(caller, Caller::Agent { .. })
            && command == "site_picture"
            && args["call"].as_str().is_some_and(faber_engine::engine::is_live_picture)
        {
            return Err(Failure::key(reach::SCREEN_ONLY));
        }
        let mut unasked = None;
        if *caller != Caller::Screen {
            let reach = Host::reach(command).ok_or_else(|| Failure::key("error.host.unknownCommand"))?;
            if command == "send" && matches!(caller, Caller::Agent { .. }) {
                return Err(Failure::key("error.session.useSession"));
            }
            if let Caller::Agent { conversation: Some(id) } = caller
                && (Self::kind(command) == Some(Kind::StartsTurn) || command == "tell_helper")
            {
                self.engine.may_set_others_to_work(id).map_err(|why| Failure::with("error.session.refused", why))?;
            }
            if let Err(key) = reach::check(caller, command, reach, &args, |id| self.family_of(id)) {
                let mut allowed = false;
                let mut request = None;
                if key == reach::ASK_PERSON
                    && let Caller::Agent { conversation: Some(id) } = caller
                    && reach::follows_mode(caller, command, reach, &args, key, self.full_access(id), |target| self.mine(id, target))
                {
                    // Full Access (R587): the command runs at once, and the conversation says what was done.
                    check_revoked(request_flag().as_deref()).map_err(Failure::from)?;
                    allowed = true;
                    unasked = Some(id.as_str());
                } else if key == reach::ASK_PERSON
                    && let Caller::Agent { conversation: Some(id) } = caller
                {
                    let pending = {
                        check_revoked(request_flag().as_deref()).map_err(Failure::from)?;
                        let mut book = lock(&self.asks);
                        allowed = book.spend(id, command, &args);
                        if !allowed {
                            request = Some(book.record(id, command, args.clone(), ask::label(command)));
                        }
                        book.pending()
                    };
                    self.announce(&json!({"type": "asks", "asks": pending}));
                }
                if !allowed {
                    let mut failure = Failure::key(key);
                    failure.data = request.map(|id| json!({"request": id}));
                    return Err(failure);
                }
            }
        }
        // An agent never drives a conversation with more access than its own, even in its family (board F08).
        if let (Caller::Agent { conversation: Some(id) }, Some(reach::Reach::Own(pointer))) = (caller, Host::reach(command))
            && matches!(Self::kind(command), Some(Kind::Write | Kind::StartsTurn))
            && let Ok(Some(target)) = reach::target_of(&args, pointer)
            && self.engine.not_looser(id, target).is_err()
        {
            return Err(Failure::key(reach::ASK_PERSON));
        }
        if command == "asks" && *caller != Caller::Screen {
            let requests = match caller {
                Caller::Agent { conversation: Some(id) } => lock(&self.asks).for_conversation(id),
                _ => Vec::new(),
            };
            return serde_json::to_value(requests).map_err(|_| Failure::key("error.host.badReply"));
        }
        if command == "background_commands"
            && let Caller::Agent { conversation } = caller
        {
            // An agent sees its own family's background commands, as its app renderer does (`app_control_state`).
            let mut list = self.engine.background_commands();
            let starters: std::collections::HashMap<String, Option<String>> =
                self.engine.state().conversations.into_iter().map(|c| (c.id, c.started_by)).collect();
            keep_family(&mut list, conversation.as_deref(), |id| reach::root(id, |at| starters.get(at).cloned()));
            return serde_json::to_value(list).map_err(|_| Failure::key("error.host.badReply"));
        }
        let args = with_by(caller, args);
        let answer = OUTSIDE.scope(*caller != Caller::Screen, self.dispatch(command, args)).await;
        if let Some(id) = unasked {
            // Failed too: a command can change part of what it touches before it fails, and that is never silent.
            self.engine.note_ran_unasked(id, ask::label(command), answer.is_ok());
        }
        answer
    }

    /// Whether the agent of `id`, an existing conversation, acts in Full access now: the mode the engine holds, the
    /// conversation's own level or the default (board F08) and of the session running in it, read at the call (R587).
    fn full_access(&self, id: &str) -> bool {
        self.family_of(id).is_some() && reach::full_access(self.engine.access(id), self.live_mode(id))
    }

    /// The mode of the session running in `id`, if one runs.
    #[cfg(not(test))]
    fn live_mode(&self, id: &str) -> Option<faber_engine::model::Permissions> {
        self.engine.live_mode(id)
    }

    /// The tests start no CLI, so the session a test pretends is running stands in for the engine's.
    #[cfg(test)]
    fn live_mode(&self, id: &str) -> Option<faber_engine::model::Permissions> {
        lock(&self.live_modes).get(id).copied()
    }

    /// Whether what a command in Full access acts on belongs to the family of `caller`, the agent's conversation.
    fn mine(&self, caller: &str, target: reach::Target<'_>) -> bool {
        let owner = match target {
            reach::Target::Conversation(id) => id.to_string(),
            reach::Target::Background(id) => match self.engine.background_commands().items.into_iter().find(|item| item.id == id) {
                Some(item) => item.conversation_id,
                None => return false,
            },
        };
        let theirs = self.family_of(&owner);
        theirs.is_some() && theirs == self.family_of(caller)
    }

    /// The first conversation of `id`'s family (who started whom), None for a conversation that does not exist.
    pub fn family_of(&self, id: &str) -> Option<String> {
        let starters: std::collections::HashMap<String, Option<String>> =
            self.engine.state().conversations.into_iter().map(|c| (c.id, c.started_by)).collect();
        reach::root(id, |at| starters.get(at).cloned())
    }

    /// The list is empty or was read more than ten minutes ago: a screen that saw a reply on a model it does not list asks again.
    pub fn models_stale(&self) -> bool {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
        lock(&self.models).is_empty() || now.saturating_sub(self.models_read_at.load(Ordering::Acquire)) > 600
    }

    /// Asks Codex for this account's models in the background; the picker fills in when it answers. A call while an asking is
    /// under way does nothing: that asking answers for both.
    pub fn load_models(&self, codex: faber_engine::cli::Cli, cwd: PathBuf) {
        struct Done(Arc<AtomicBool>);
        impl Drop for Done {
            fn drop(&mut self) {
                self.0.store(false, Ordering::Release);
            }
        }
        if self.loading_models.swap(true, Ordering::AcqRel) {
            return;
        }
        let done = Done(self.loading_models.clone());
        let real = real_spawner();
        let prefix = codex.prefix.clone();
        let spawn: Spawner = Arc::new(move |bin, args, cwd| real(bin, &prefix.iter().chain(args).cloned().collect::<Vec<_>>(), cwd));
        let (engine, models, voice, read_at) = (self.engine.clone(), self.models.clone(), self.voice.clone(), self.models_read_at.clone());
        self.runtime.spawn(async move {
            let _done = done;
            let list = read_codex_account_models(&codex.command, &cwd, cfg!(windows), spawn, Duration::from_secs(20), |events| {
                engine.note_account_events(Vendor::Codex, events);
            })
            .await;
            let recommended = list.iter().find(|m| m.is_default).map(|m| m.id.clone());
            engine.set_codex_models(list.iter().map(|m| m.id.clone()).collect(), recommended);
            *lock(&models) = list;
            read_at.store(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs()), Ordering::Release);
            voice.say(&AppEvent::List);
        });
    }

    /// What Quit does, and what the idle update install does before the installer ends the process. First the crash marker,
    /// since a Windows sign-out gives the shutdown below only a few seconds: Quit, a session end and the stop before an update
    /// installs all come here, and none of them counts as a crash at the next start.
    pub fn shut_down(&self) {
        faber_engine::crash::end_run(&self.data_dir);
        terminal::terminate_hidden();
        self.shell.shut_down();
        self.engine.shutdown();
    }
}

/// Keeps the background commands of `by`'s family only, none when `by` is None: what an agent and its app renderer see
/// (another family's commands and output stay theirs). `family` gives a conversation's first conversation.
pub(crate) fn keep_family(list: &mut faber_engine::background::List, by: Option<&str>, family: impl Fn(&str) -> Option<String>) {
    let owner = by.and_then(&family);
    list.items.retain(|item| owner.is_some() && family(&item.conversation_id) == owner);
}

/// The arguments with `by` set to the conversation of an AI that Faber started, and removed for every other caller, so a caller
/// can never act in the name of another conversation.
fn with_by(caller: &Caller, mut args: Value) -> Value {
    match caller {
        Caller::Agent { conversation: Some(id) } => {
            if args.is_null() {
                args = Value::Object(Default::default());
            }
            if let Some(map) = args.as_object_mut() {
                map.insert("by".into(), Value::String(id.clone()));
            }
        }
        _ => {
            if let Some(map) = args.as_object_mut() {
                map.remove("by");
            }
        }
    }
    args
}

/// `turn_id` as the screen sends it: `turnId`.
fn camel(snake: &str) -> String {
    let mut out = String::with_capacity(snake.len());
    let mut upper = false;
    for c in snake.chars() {
        if c == '_' {
            upper = true;
        } else if upper {
            out.extend(c.to_uppercase());
            upper = false;
        } else {
            out.push(c);
        }
    }
    out
}

/// What [`start`] needs from the front end that is not the engine's own default.
pub struct StartOptions {
    pub data_dir: PathBuf,
    pub storage_choice: StorageChoice,
    /// A test or automated run: no visible dialog, and the engine reads no real installed Faber.
    pub hidden: bool,
    /// Where the engine's sessions and timers run.
    pub runtime: Handle,
    /// The installed Faber's data folder ([`installed_data_dir`]), None where it is never read.
    pub installed_data_dir: Option<PathBuf>,
    /// Held back from a project's checks while a game is in front: no new check starts and a running one slows down.
    pub game_guard: Option<faber_engine::verify::Guard>,
    /// Faber's own browser for a project's agent, when the front end has one.
    pub browser: Option<Arc<dyn faber_engine::browser::Browser>>,
}

/// Builds the engine and everything around it, in the order Faber has always started it, and answers the host every front
/// end calls. `shell` hears the engine's events from the first one. It returns as soon as the engine can answer: what reads
/// every conversation file (the owed reports, last run's temporary conversations, the pull requests followed, the work that
/// goes on by itself) runs right after on a thread of its own, with the engine free between its steps.
pub fn start(options: StartOptions, shell: Arc<dyn Shell>) -> std::io::Result<Arc<Host>> {
    let StartOptions { data_dir, storage_choice, hidden, runtime, installed_data_dir, game_guard, browser } = options;
    let _data_directory = faber_engine::workspace::DataDirectory::open(&data_dir)?;
    // A tool move the person asked for runs now, before anything can use a tool, and an interrupted one is put right.
    let start_lock = storage_choice::at_start(&data_dir, &storage_choice, shell.as_ref());
    let clis = setup::detect_clis();
    faber_engine::startup::mark("clis");
    let wiring = Wiring::new(shell);
    let opts = EngineOptions {
        data_dir: data_dir.clone(),
        // Private Chat work lives beside the data folder, never inside it (#383).
        #[cfg(windows)]
        chat_dir: {
            let mut name = data_dir.file_name().ok_or_else(|| std::io::Error::from(std::io::ErrorKind::InvalidInput))?.to_os_string();
            name.push("-chat-work");
            data_dir.with_file_name(name)
        },
        clis: clis.clone(),
        spawn: real_spawner(),
        windows: cfg!(windows),
        claude_env_billed: faber_engine::signals::claude_env_billed(std::env::vars_os()),
        max_warm: 3,
        idle: Duration::from_secs(120),
        runtime: runtime.clone(),
        ask: None,
    };
    let engine = Engine::begin_with_storage(opts, wiring.emitter(), storage_choice.configuration(&data_dir))?;
    faber_engine::startup::mark("engine");
    engine.measure_unix_worker_memory();
    // A project's first request gets one cheap read before its agent starts (R574).
    engine.enable_ask_judge();
    if let Some(dir) = installed_data_dir {
        engine.set_installed_data(dir);
    }
    // The test build's agent installs come from the loopback server of FABER_SETUP_SOURCE, as `tools_install` does: they never reach the network.
    #[cfg(feature = "test-hooks")]
    if let Ok(source) = std::env::var("FABER_SETUP_SOURCE") {
        engine.set_setup_source(&source);
    }
    // Project conversations work in copies of their own (R201), made with the native git only, never a shell.
    engine.set_git(Arc::new(|| {
        faber_engine::project::git::Process::find().ok().map(|git| Box::new(git) as Box<dyn faber_engine::project::git::Executor + Send>)
    }));
    // A project's checks, which its agent runs with Faber's `verify` tool (R190): no process until it is called. Its results
    // journal (failed first, flaky told) lives in the data folder.
    let journal = data_dir.join("verify").join("journal.jsonl");
    engine.set_verifier(faber_engine::verify::Verifier::real(game_guard, Some(journal)));
    {
        // Once, at start: copies of deleted conversations, and merged clean ones, go.
        let engine = engine.clone();
        runtime.spawn_blocking(move || engine.sweep_copies());
    }
    let mut host = wiring.host(engine, data_dir.clone(), hidden, runtime);
    host.storage_choice = Mutex::new(storage_choice);
    host._start_lock = start_lock;
    let host = Arc::new(host);
    faber_engine::startup::mark("host");
    // R161 step 7: Faber's own browser, for a project's agent, set before any turn can resume.
    if let Some(browser) = browser {
        host.engine.set_browser(browser);
    }
    // R585: the table for a conversation's `faber` tool, held weakly by the engine, set before any turn can resume.
    host.engine.set_commands(Host::agent_commands(&host));
    host.engine.watch_accounts();
    // The first-run cards check their own account. Returning users get one background check for the installed Antigravity CLI.
    if clis.contains_key(&Vendor::Gemini) && host.engine.settings().setup.is_some() {
        let account_host = host.clone();
        host.runtime.spawn(async move {
            let _ = setup::check(&account_host, Vendor::Gemini.name().into()).await;
        });
    }
    host.engine.watch_archive();
    host.engine.detect_claude_flags();
    let settling = host.engine.clone();
    host.runtime.spawn_blocking(move || {
        // The models on this PC are ready to pick without a visit to Settings. Names of folders and first bytes, once.
        let _ = settling.find_local_models();
        // Work that went on by itself when Faber last closed goes on again (Keep going), once the accounts have had a
        // moment to be read; the temporary conversations it left go and the reports owed to leaders are queued first.
        settling.settle_start();
        settling.follow_open_prs();
        // And what the restart for an update cut, from a conversation not on Keep going.
        settling.resume_after_update();
        settling.resume_interrupted();
        // And a team leader the close cut off with no member left to wake it.
        settling.resume_cut_leaders();
        faber_engine::startup::mark("settled");
    });
    if let Some(codex) = clis.get(&Vendor::Codex) {
        host.load_models(codex.clone(), data_dir);
    }
    Ok(host)
}

#[cfg(test)]
mod tests;
