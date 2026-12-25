//! The Rust engine without a window, for `scripts/compare/`: the reference the TypeScript engine is measured against.
//! Never shipped.
//!
//! One JSON object per line. On stdin `{"id":1,"command":"state","args":{},"by":"<conversation, optional>"}`; with `by`
//! the command comes from that conversation's AI. On stdout `{"id":1,"ok":...}` or `{"id":1,"error":...}`, answered as they
//! finish; `{"event":...}` for everything the screen would hear; `{"order":{"kind":...}}` for what the shell would do
//! (a dialog is answered as cancelled). `{"ready":true}` comes first. Closing stdin shuts the engine down.
//!
//! The data folder is `FABER_DATA_DIR`, required. `FABER_HIDDEN=1` is a test run, as in the app.

use faber_engine::AppEvent;
use faber_engine::model::Settings;
use faber_host::tray::decide::{Counts, ShellTexts, Watch, spoken, stopped_text, tooltip};
use faber_host::{BoxFuture, Caller, Filter, Host, Picked, Res, Shell, tray};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};

struct State {
    texts: ShellTexts,
    watch: Watch,
    counts: Counts,
    awake: faber_host::awake::Policy,
    awake_on: bool,
    autostart: bool,
}

struct Lines {
    out: Mutex<Option<UnboundedSender<Value>>>,
    state: Mutex<State>,
    data: PathBuf,
}

fn lock<T>(held: &Mutex<T>) -> MutexGuard<'_, T> {
    held.lock().unwrap_or_else(|e| e.into_inner())
}

impl Lines {
    fn say(&self, line: Value) {
        if let Some(out) = lock(&self.out).as_ref() {
            let _ = out.send(line);
        }
    }

    fn order(&self, order: Value) {
        self.say(json!({ "order": order }));
    }

    fn sync_awake(&self, state: &mut State) {
        let wanted = state.awake.wanted();
        if std::mem::replace(&mut state.awake_on, wanted) != wanted {
            self.order(json!({ "kind": "awake", "on": wanted }));
        }
    }

    fn pick(&self, mode: &str, filter: Option<Filter>, name: Option<String>) -> BoxFuture<'_, Picked> {
        let filter = filter.map(|f| json!({ "name": f.name, "extensions": f.extensions }));
        self.order(json!({ "kind": "pick", "mode": mode, "filter": filter, "name": name }));
        Box::pin(async { Ok(None) })
    }
}

impl Shell for Lines {
    fn heard(&self, event: &AppEvent) {
        match event {
            AppEvent::Running { revision, items } => {
                let mut state = lock(&self.state);
                state.awake.sync_runs(items.iter().map(|item| item.turn_id.clone()).collect());
                self.sync_awake(&mut state);
                let Some(update) = state.watch.take(*revision, items, false) else { return };
                if update.counts != state.counts {
                    state.counts = update.counts;
                    let (running, needs_you) = (update.counts.running, update.counts.needs_you);
                    self.order(json!({ "kind": "tray", "running": running, "needsYou": needs_you, "tooltip": tooltip(&state.texts, state.counts) }));
                }
                for notice in spoken(&state.texts, &update) {
                    self.order(json!({ "kind": "notify", "title": notice.text, "conversationId": notice.conversation_id }));
                }
            }
            AppEvent::Halted { conversation_id, title, why, vendor } => {
                let text = stopped_text(&lock(&self.state).texts, title, why, *vendor);
                self.order(json!({ "kind": "notify", "title": text, "conversationId": conversation_id }));
            }
            _ => {}
        }
    }
    fn shown_settings(&self, settings: Settings) -> Settings {
        let mut settings = faber_host::shown(settings);
        settings.autostart = Some(lock(&self.state).autostart);
        settings
    }
    fn emit(&self, event: &Value) {
        self.say(json!({ "event": event }));
    }
    fn relaunch(&self) -> Res<()> {
        self.order(json!({ "kind": "relaunch" }));
        Ok(())
    }
    fn persist_settings(&self, autostart: Option<bool>, persist: &mut dyn FnMut() -> Res<Settings>) -> Res<Settings> {
        let saved = persist()?;
        if let Some(on) = autostart
            && std::mem::replace(&mut lock(&self.state).autostart, on) != on
        {
            self.order(json!({ "kind": "autostart", "on": on }));
        }
        Ok(saved)
    }
    fn settings_saved(&self, settings: &Settings) {
        let mut state = lock(&self.state);
        state.awake.set_enabled(settings.keep_awake());
        self.sync_awake(&mut state);
    }
    fn pick_folder(&self) -> BoxFuture<'_, Picked> {
        self.pick("folder", None, None)
    }
    fn pick_file(&self, filter: Option<Filter>) -> BoxFuture<'_, Picked> {
        self.pick("file", filter, None)
    }
    fn pick_save(&self, filter: Option<Filter>, name: String) -> BoxFuture<'_, Picked> {
        self.pick("save", filter, Some(name))
    }
    fn show_conversation(&self, id: &str) -> Res<()> {
        self.order(json!({ "kind": "showConversation", "id": id }));
        Ok(())
    }
    fn reveal(&self, path: PathBuf) -> Res<()> {
        self.order(json!({ "kind": "reveal", "path": path }));
        Ok(())
    }
    fn open_link(&self, url: &str) -> Res<()> {
        self.order(json!({ "kind": "openLink", "url": url }));
        Ok(())
    }
    fn set_texts(&self, texts: Value) -> Res<()> {
        let texts: ShellTexts = serde_json::from_value(texts).map_err(|_| "error.host.badArgs".to_string())?;
        tray::save_texts(&self.data, &texts)?;
        lock(&self.state).texts = texts;
        Ok(())
    }
}

fn main() {
    // The engine starts a CLI through this very program on Windows, as it does through the app.
    if let Some(code) = faber_engine::agy::stdio_mode().or_else(faber_engine::proc::guard_mode) {
        std::process::exit(code);
    }
    let cli =
        std::env::current_exe().ok().and_then(|exe| exe.parent().map(|dir| dir.join(if cfg!(windows) { "faber.exe" } else { "faber" })));
    if let Some(cli) = cli.filter(|path| path.is_file()) {
        faber_engine::proc::set_cli(cli);
    }
    faber_engine::tls::install();
    let ran = tokio::runtime::Builder::new_multi_thread().enable_all().build().map(|runtime| {
        let result = runtime.block_on(run());
        // A command that never answers must not keep a closed program alive.
        runtime.shutdown_timeout(std::time::Duration::from_secs(2));
        result
    });
    if let Err(error) = ran.unwrap_or_else(Err) {
        eprintln!("reference: {error}");
        std::process::exit(1);
    }
}

async fn run() -> std::io::Result<()> {
    let data = std::env::var_os("FABER_DATA_DIR").map(PathBuf::from).filter(|path| path.is_absolute());
    let data = data.ok_or_else(|| std::io::Error::other("set FABER_DATA_DIR to an absolute folder"))?;
    let hidden = std::env::var("FABER_HIDDEN").is_ok_and(|value| value == "1");
    let (out, mut lines) = unbounded_channel::<Value>();
    let writer = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(line) = lines.recv().await {
            if stdout.write_all(format!("{line}\n").as_bytes()).await.is_err() || stdout.flush().await.is_err() {
                break;
            }
        }
    });
    let keep_awake = faber_engine::store::Store::new(&data).settings().keep_awake();
    let shell = Arc::new(Lines {
        out: Mutex::new(Some(out.clone())),
        state: Mutex::new(State {
            texts: tray::load_texts(&data),
            watch: Watch::default(),
            counts: Counts::default(),
            awake: faber_host::awake::Policy::new(keep_awake),
            awake_on: false,
            autostart: false,
        }),
        data: data.clone(),
    });
    faber_channel::host::prepare()?;
    let options = faber_host::StartOptions {
        data_dir: data.clone(),
        storage_choice: faber_host::StorageChoice::open(&data, hidden),
        hidden,
        runtime: tokio::runtime::Handle::current(),
        installed_data_dir: None,
        game_guard: None,
        browser: None,
    };
    let host = faber_host::start(options, shell.clone())?;
    let served = host.clone();
    let channel = tokio::spawn(async move {
        if let Err(error) = faber_channel::host::serve(&data, served).await {
            eprintln!("reference: the command line's channel could not open: {error}");
        }
    });
    shell.say(json!({ "ready": true }));

    let mut input = BufReader::new(tokio::io::stdin()).lines();
    while let Some(line) = input.next_line().await? {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(mut request) = serde_json::from_str::<Value>(&line) else {
            shell.say(json!({ "id": null, "error": "error.host.badRequest" }));
            continue;
        };
        let (host, out) = (host.clone(), out.clone());
        tokio::spawn(async move {
            let command = request["command"].as_str().unwrap_or_default().to_string();
            let args = request["args"].take();
            let answer = match request["by"].as_str() {
                Some(id) => host.dispatch_as(&Caller::Agent { conversation: Some(id.to_string()) }, &command, args).await,
                None => Host::dispatch(&host, &command, args).await,
            };
            let _ = out.send(match answer {
                Ok(value) => json!({ "id": request["id"], "ok": value }),
                Err(failure) => json!({ "id": request["id"], "error": failure }),
            });
        });
    }
    let closing = host.clone();
    let _ = tokio::task::spawn_blocking(move || closing.shut_down()).await;
    channel.abort();
    lock(&shell.out).take();
    drop(out);
    // Commands still waiting hold the way out; what they would say after the end is of no use.
    let _ = tokio::time::timeout(std::time::Duration::from_secs(1), writer).await;
    Ok(())
}
