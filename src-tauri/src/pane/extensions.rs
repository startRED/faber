//! Extension developer mode (R577, R616, board F17): while the person has it on, the pane they see opens in a separate on-disk
//! WebView2 profile with browser extensions on, and loads the extension folders they picked. The usual pane stays in memory,
//! its sign-ins never come here, and the agent's pane behind and the screen's own webview never run extension code.
use super::{CALL, Pane, native};
use faber_engine::model::BrowserExtension;
use faber_host::pane::extensions::{self, Manifest, POLL, Settle};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use tauri::{Emitter, Manager, Webview};

/// What developer mode keeps of the pane it opened: the ids WebView2 gave the folders it loaded, and the folders a save reloaded.
#[derive(Default)]
pub(super) struct DevState {
    /// The pane on screen is the developer profile's (`State::made` of it), none for the usual in-memory pane.
    pub(super) made: Option<u64>,
    ids: Vec<(String, String)>,
    reloaded: Vec<String>,
    /// The mode as the last saved settings had it, none before the first save: turning it off deletes the profile's folder.
    mode: Option<bool>,
}

/// The developer profile's folder under Faber's data folder.
pub(crate) fn profile_dir(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.try_state::<crate::Faber>().map(|faber| faber.data_dir.join(extensions::PROFILE_DIR))
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

async fn within<T>(rx: tokio::sync::oneshot::Receiver<Result<T, String>>) -> Result<T, String> {
    tokio::time::timeout(CALL, rx)
        .await
        .map_err(|_| "the browser did not answer".to_string())?
        .map_err(|_| "the browser closed".to_string())?
}

fn checked(folder: &str) -> Result<Manifest, &'static str> {
    extensions::read_manifest(Path::new(folder))
}

impl Pane {
    pub(super) fn settings(&self) -> faber_engine::model::Settings {
        self.app.try_state::<crate::Faber>().map(|faber| faber.engine.settings()).unwrap_or_default()
    }

    /// Whether a pane made now opens in the developer profile: only the one the person sees, and only with the mode on.
    pub(super) fn dev_mode(&self) -> bool {
        self.behind.is_some() && self.settings().extension_dev_mode == Some(true)
    }

    /// The developer pane `made` of `webview` is ready: what the profile kept from before goes, so nothing runs in it that is
    /// not a folder the person picked now, then each kept folder loads, turned off if they left it off, and saves are followed.
    /// Fails, and the caller closes the pane, when the profile's extensions cannot be listed or removed, or when the mode went
    /// off meanwhile: never a developer pane with code nobody chose.
    pub(super) async fn start_extensions(self: &Arc<Self>, webview: &Webview, made: u64) -> Result<(), String> {
        {
            let mut s = crate::lock(&self.state);
            let mode = s.dev.mode;
            s.dev = DevState { made: Some(made), mode, ..DevState::default() };
        }
        for old in extensions::to_remove(within(native::extensions(webview)).await)? {
            let gone = within(native::change_extension(webview, old.clone(), native::Change::Remove)).await;
            extensions::left(&old, gone)?;
        }
        for kept in self.settings().browser_extensions.unwrap_or_default() {
            if let Err(e) = self.load_extension(webview, made, &kept).await {
                eprintln!("extension {}: {e}", kept.folder);
            }
        }
        if !self.dev_mode() || !self.is_dev() {
            return Err("extension developer mode went off, or its pane closed, while the browser opened".into());
        }
        self.follow_saves(made);
        Ok(())
    }

    /// Whether the pane on view now is a developer one.
    pub(super) fn is_dev(&self) -> bool {
        self.dev_view().is_some()
    }

    /// Closes `webview`; a developer one first has its browsing data cleared (cookies, storage, cache), so none stays on disk.
    pub(super) fn close_view(webview: Webview, developer: bool) {
        if !developer {
            let _ = webview.close();
            return;
        }
        tauri::async_runtime::spawn(async move {
            let _ = tokio::time::timeout(CALL, native::clear_all(&webview)).await;
            let _ = webview.close();
        });
    }

    async fn load_extension(&self, webview: &Webview, made: u64, kept: &BrowserExtension) -> Result<(), String> {
        checked(&kept.folder)?;
        let id = within(native::add_extension(webview, PathBuf::from(&kept.folder))).await?;
        // The manifest was read a moment ago: what counts is the id the browser gave the folder. One that keeps an id of the
        // browser's own closes the pane, and the next one asks it to leave again.
        if extensions::built_in(&id) {
            if within(native::change_extension(webview, id, native::Change::Remove)).await.is_err() {
                self.close();
            }
            return Err("error.extension.builtIn".into());
        }
        if !kept.enabled
            && let Err(why) = within(native::change_extension(webview, id.clone(), native::Change::Enable(false))).await
        {
            // One the person turned off never stays running because the browser would not turn it off.
            let _ = within(native::change_extension(webview, id, native::Change::Remove)).await;
            return Err(why);
        }
        let mut s = crate::lock(&self.state);
        if s.dev.made == Some(made) {
            s.dev.ids.retain(|(folder, _)| !same(folder, &kept.folder));
            s.dev.ids.push((kept.folder.clone(), id));
        }
        Ok(())
    }

    /// The developer pane that is open now, if any.
    fn dev_view(&self) -> Option<(Webview, u64)> {
        let s = crate::lock(&self.state);
        Some((s.webview.clone()?, s.dev.made.filter(|made| *made == s.made)?))
    }

    fn id_of(&self, folder: &str) -> Option<String> {
        crate::lock(&self.state).dev.ids.iter().find(|(f, _)| same(f, folder)).map(|(_, id)| id.clone())
    }

    /// Settings were saved: a pane opened in the other profile closes, and the next one opens in the right one. Turning the
    /// mode off also deletes the profile's folder once its browser has let go of it ("Delete the developer profile" stays for a
    /// folder still held after that); the list of folders stays in settings.
    pub fn extension_mode(self: &Arc<Self>, on: bool) {
        let (open, dev, was) = {
            let mut s = crate::lock(&self.state);
            let was = s.dev.mode.replace(on);
            (s.webview.is_some(), s.dev.made.is_some_and(|made| made == s.made), was)
        };
        if open && dev != on {
            self.close();
        }
        if !on && was != Some(false) {
            let pane = Arc::downgrade(self);
            tauri::async_runtime::spawn(async move {
                // The developer browser may take a few seconds to exit after its last view closes.
                for _ in 0..30 {
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    let Some(pane) = pane.upgrade() else { return };
                    if pane.settings().extension_dev_mode == Some(true) || delete_profile(&pane.app, &pane).is_ok() {
                        return;
                    }
                }
            });
        }
    }

    /// The panel's rows: each kept folder with its manifest's name and version (or why it does not read), whether it is on
    /// and whether a save reloaded it in the pane open now.
    pub fn extension_rows(&self) -> Value {
        let reloaded = crate::lock(&self.state).dev.reloaded.clone();
        let rows: Vec<Value> = self
            .settings()
            .browser_extensions
            .unwrap_or_default()
            .iter()
            .map(|kept| {
                let manifest = checked(&kept.folder);
                json!({
                    "folder": kept.folder,
                    "name": manifest.as_ref().map(|m| m.name.clone()).ok(),
                    "version": manifest.as_ref().map(|m| m.version.clone()).ok(),
                    "error": manifest.err(),
                    "enabled": kept.enabled,
                    "reloaded": reloaded.iter().any(|f| same(f, &kept.folder)),
                })
            })
            .collect();
        Value::Array(rows)
    }

    fn keep(&self, list: Vec<BrowserExtension>) -> Result<(), String> {
        let faber = self.app.try_state::<crate::Faber>().ok_or("error.settings.saveFailed")?;
        faber.engine.set_browser_extensions(list).map(drop)
    }

    /// "Load folder", after the person picked `folder` in the system's folder dialog: kept once its manifest reads, and loaded
    /// at once in the developer pane if it is open.
    pub async fn add_extension(&self, folder: PathBuf) -> Result<Value, String> {
        let folder = folder.to_string_lossy().into_owned();
        checked(&folder)?;
        let list = extensions::added(&self.settings().browser_extensions.unwrap_or_default(), &folder)?;
        self.keep(list)?;
        if let Some((webview, made)) = self.dev_view() {
            if let Some(id) = self.id_of(&folder) {
                within(native::change_extension(&webview, id, native::Change::Remove)).await?;
            }
            self.load_extension(&webview, made, &BrowserExtension { folder, enabled: true }).await?;
        }
        Ok(self.extension_rows())
    }

    /// Turns a kept folder `on` or `off`, or `remove`s it, in the list and in the developer pane open now.
    pub async fn set_extension(&self, folder: &str, step: &str) -> Result<(), String> {
        let list = self.settings().browser_extensions.unwrap_or_default();
        let (list, change) = match step {
            "on" | "off" => (extensions::toggled(&list, folder, step == "on"), native::Change::Enable(step == "on")),
            "remove" => (extensions::removed(&list, folder), native::Change::Remove),
            _ => return Err("error.host.badArgs".into()),
        };
        self.keep(list.ok_or("error.extension.folder")?)?;
        if let (Some((webview, _)), Some(id)) = (self.dev_view(), self.id_of(folder)) {
            within(native::change_extension(&webview, id, change)).await?;
        }
        if matches!(change, native::Change::Remove) {
            let mut s = crate::lock(&self.state);
            s.dev.ids.retain(|(f, _)| !same(f, folder));
            s.dev.reloaded.retain(|f| !same(f, folder));
        }
        Ok(())
    }

    /// While developer pane `made` lives, looks at the loaded folders every [`POLL`] and reloads an extension whose files
    /// were saved, once they settle. Only with "Reload the extension on save" on; only folders that are on.
    fn follow_saves(self: &Arc<Self>, made: u64) {
        let pane = Arc::downgrade(self);
        tauri::async_runtime::spawn(async move {
            let mut settles: HashMap<String, Settle> = HashMap::new();
            loop {
                tokio::time::sleep(POLL).await;
                let Some(pane) = pane.upgrade() else { return };
                let Some((webview, now)) = pane.dev_view() else { return };
                if now != made {
                    return;
                }
                let settings = pane.settings();
                if settings.extension_reload == Some(false) {
                    settles.clear();
                    continue;
                }
                let folders: Vec<String> =
                    settings.browser_extensions.unwrap_or_default().into_iter().filter(|e| e.enabled).map(|e| e.folder).collect();
                settles.retain(|folder, _| folders.contains(folder));
                let looked = folders.clone();
                let Ok(stamps) = tauri::async_runtime::spawn_blocking(move || {
                    looked.iter().map(|f| extensions::stamp(Path::new(f))).collect::<Vec<_>>()
                })
                .await
                else {
                    continue;
                };
                for (folder, seen) in folders.into_iter().zip(stamps) {
                    if settles.entry(folder.clone()).or_default().step(seen, Instant::now()) {
                        pane.reload_extension(&webview, made, folder).await;
                    }
                }
            }
        });
    }

    async fn reload_extension(&self, webview: &Webview, made: u64, folder: String) {
        if let Some(id) = self.id_of(&folder) {
            let _ = within(native::change_extension(webview, id, native::Change::Remove)).await;
        }
        match self.load_extension(webview, made, &BrowserExtension { folder: folder.clone(), enabled: true }).await {
            Ok(()) => {
                let mut s = crate::lock(&self.state);
                if !s.dev.reloaded.iter().any(|f| same(f, &folder)) {
                    s.dev.reloaded.push(folder);
                }
            }
            Err(e) => eprintln!("extension reload {folder}: {e}"),
        }
        let _ = self.app.emit_to("main", "faber:site-extensions", ());
    }
}

/// Deletes the developer profile's folder; refused while developer mode is on or its pane is open.
pub(crate) fn delete_profile(app: &tauri::AppHandle, pane: &Pane) -> Result<(), String> {
    let busy = pane.settings().extension_dev_mode == Some(true) || pane.dev_view().is_some();
    let dir = profile_dir(app).ok_or("error.extension.profileBusy")?;
    if busy {
        return Err("error.extension.profileBusy".into());
    }
    match std::fs::remove_dir_all(&dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err("error.extension.profileBusy".into()),
        _ => Ok(()),
    }
}
