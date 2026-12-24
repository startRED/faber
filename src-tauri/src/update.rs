//! Keeps an installed Faber on the latest release without the owner doing anything.
//!
//! Faber checks on opening and every six hours, in the background (R551). A downloaded update waits until the window
//! is closed to the tray or minimized and no work, setup install or unsent draft is active. The person can also choose
//! "Update ready, restart" (`restart_now`).
//!
//! On Windows the install is handed to a copy of Faber (`handoff`), which waits until this process has ended, runs the NSIS
//! installer with `/S /UPDATE /D=<folder>` and opens Faber again: with its window for a manual start or the person's
//! "Update ready, restart", in the tray for `--autostart` and the idle install. Silent (`/S`) shows no window and, for the
//! per-user installer (`bundle.windows.nsis.installMode = "currentUser"`, `RequestExecutionLevel user`), needs no
//! elevation. The plugin's own `install` is used only at Quit on other systems.
//!
//! Where it lands is decided by the installer's `.onInit` (tauri-bundler's `installer.nsi`): unless the command line has
//! `/D=<dir>`, it starts from `$LOCALAPPDATA\Faber` and only moves to the folder of an earlier install if the registry
//! value `HKCU\Software\<publisher>\Faber` (written by `Section Install`) says so. `install` passes no `/D`, so an install
//! whose key the new installer does not find (as happened with E:\Apps\Faber) is replaced by a second copy in
//! `%LOCALAPPDATA%\Faber`. Faber therefore always tells the installer its own folder.
//!
//! Failures go to `update.log` in the data folder (`log`), and the last install that did not happen to `update-failed`,
//! which the screen shows until that version or a later one runs (`status`).

#[cfg(windows)]
pub(crate) mod handoff;

use crate::autostart::AUTOSTART_FLAG;
use crate::{Faber, lock, main_window};
use std::ffi::OsString;
use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::time::{Instant, sleep, timeout};

const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);
/// After a check or a download that failed (offline, a PC that just woke up).
const RETRY_AFTER: Duration = Duration::from_secs(10 * 60);
/// How often an idle moment is looked for while an update waits.
const LOOK_EVERY: Duration = Duration::from_secs(30);
/// Held for the whole of a release look, the automatic one or the button's: only one runs at a time.
static LOOK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// The deadline for each release check.
const START_CHECK: Duration = Duration::from_secs(8);
/// A download in the background has no one waiting, but a stalled one must not hold the six-hour loop forever.
const LATER_DOWNLOAD: Duration = Duration::from_secs(600);
/// A version whose install was tried is not installed unattended again for this long.
const TRIED_FOR: u64 = 24 * 3600;
/// The log keeps its last half when it grows past this.
const LOG_MAX: usize = 32 * 1024;

/// The preview channel's manifest: a release with a fixed tag whose `latest.json` every release replaces with the newest build
/// (.github/workflows/release.yml, R156). The stable manifest is the endpoint in `tauri.conf.json`, which every install ever
/// shipped already reads; it is left alone so those installs keep working.
const PREVIEW_FEED: &str = "https://github.com/startRED/faber/releases/download/preview-channel/latest.json";

/// The manifest to read when `previews` is on, or none when the configured stable one stays.
fn preview_feed(previews: bool) -> Option<tauri::Url> {
    previews.then(|| PREVIEW_FEED.parse().expect("the preview feed is a valid address"))
}

/// A release is installed only when it is newer than the running version (R156). With previews on that is plain version
/// order. With previews off a running pre-release takes only the next stable line: the weekly stable `X.Y.Z` is rebuilt from
/// whichever preview was a day old, which can be older than the `X.Y.Z-preview.N` that runs, so the same `X.Y.Z` is not
/// proof of newer code. Only a strictly greater `X.Y.Z` is. A stable install is never held back by this.
fn is_upgrade(current: &semver::Version, remote: &semver::Version, previews: bool) -> bool {
    let same_line = (remote.major, remote.minor, remote.patch) <= (current.major, current.minor, current.patch);
    remote > current && (previews || (remote.pre.is_empty() && (current.pre.is_empty() || !same_line)))
}

/// How Faber comes back after an install: with its window, or in the tray.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Reopen {
    Window,
    Tray,
}

/// A line of the log with nothing of the person's in it: a URL (its query can carry anything) or a path (it holds the user
/// name) becomes a marker, word by word.
fn clean(detail: &str) -> String {
    let word = |w: &str| {
        let bare = w.trim_matches(|c: char| matches!(c, '"' | '\'' | '(' | ')' | '<' | '>' | '[' | ']' | ',' | ';'));
        if bare.contains("://") {
            "<url>".to_string()
        } else if bare.contains('\\') || bare.contains('/') || bare.starts_with('~') {
            "<path>".to_string()
        } else {
            w.to_string()
        }
    };
    detail
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .split(' ')
        .map(word)
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(200)
        .collect()
}

/// Adds a line to `update.log`, keeping the file small. Only fixed stage names and the updater's own short error text go
/// in, with every URL and path taken out (`clean`): never a path of the person's, a command or a credential.
pub(crate) fn log(data_dir: &Path, stage: &str, detail: &str) {
    log_to(data_dir, "update.log", stage, detail);
}

/// How long each start took to show its window (`main.rs` `reveal`), kept small like `update.log`.
pub(crate) const STARTUP_LOG: &str = "startup.log";

/// `log` into another small file of the data folder.
pub(crate) fn log_to(data_dir: &Path, name: &str, stage: &str, detail: &str) {
    let at = now_secs();
    let file = data_dir.join(name);
    let before = std::fs::read_to_string(&file).unwrap_or_default();
    let _ = std::fs::write(file, with_line(&before, &format!("{at} {stage} {}", clean(detail))));
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// `log` with `line` added; past `LOG_MAX` only the newest lines stay.
fn with_line(log: &str, line: &str) -> String {
    let mut text = format!("{log}{line}\n");
    if text.len() > LOG_MAX {
        let mut from = text.len() - LOG_MAX / 2;
        while !text.is_char_boundary(from) {
            from += 1;
        }
        // Starts at a whole line.
        from += text[from..].find('\n').map_or(0, |n| n + 1);
        text = text[from..].to_string();
    }
    text
}

/// The install of a version is written down before it starts: if the installer fails (or starts and dies), Faber comes back
/// on the same version and must not try the same install again at once, one relaunch after another.
const TRIED_FILE: &str = "update-tried";

/// Written and flushed to the disk: an install that cannot leave this marker behind is not started unattended, because a
/// failing installer would then bring Faber back to try it again, one relaunch after another.
fn note_tried(data_dir: &Path, version: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create(data_dir.join(TRIED_FILE))?;
    file.write_all(format!("{version} {}", now_secs()).as_bytes())?;
    file.sync_all()
}

/// Whether `text` (the tried file) says `version` was tried less than `TRIED_FOR` seconds before `now`.
fn tried_recently(text: &str, version: &str, now: u64) -> bool {
    text.split_once(' ').is_some_and(|(v, at)| v == version && at.trim().parse::<u64>().is_ok_and(|at| now.saturating_sub(at) < TRIED_FOR))
}

fn was_tried(data_dir: &Path, version: &str) -> bool {
    std::fs::read_to_string(data_dir.join(TRIED_FILE)).is_ok_and(|text| tried_recently(&text, version, now_secs()))
}

/// Whether an install of `version` was ever begun. It waits to be installed again, so it did not work.
fn install_failed(data_dir: &Path, version: &str) -> bool {
    let tried = std::fs::read_to_string(data_dir.join(TRIED_FILE)).is_ok_and(|text| text.split(' ').next() == Some(version));
    tried || read_failed(data_dir).is_some_and(|failed| failed.version == version)
}

/// The last install that did not happen: the version and why. The handoff's helper and `Live::install` write it, the screen
/// says it (`status`) while that version is newer than the one that runs, and an install that worked removes it.
const FAILED_FILE: &str = "update-failed";

/// Why an update was not installed, as far as Faber can tell; the screen has a sentence for each.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Reason {
    /// No room on the disk.
    Space,
    /// Windows or an antivirus refused it.
    Blocked,
    /// The Faber that ran did not close in time.
    Open,
    #[serde(other)]
    Other,
}

impl Reason {
    #[cfg(any(windows, test))]
    pub(crate) fn of(error: &std::io::Error) -> Self {
        // Windows: a virus was found (225) or removed (226), or a policy forbids the program (1260).
        match (error.kind(), error.raw_os_error()) {
            (std::io::ErrorKind::StorageFull, _) => Self::Space,
            (std::io::ErrorKind::PermissionDenied, _) | (_, Some(225 | 226 | 1260)) => Self::Blocked,
            _ => Self::Other,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(crate) struct Failed {
    pub(crate) version: String,
    pub(crate) reason: Reason,
}

pub(crate) fn note_failed(data_dir: &Path, version: &str, reason: Reason) {
    let failed = Failed { version: version.into(), reason };
    let _ = std::fs::write(data_dir.join(FAILED_FILE), serde_json::to_string(&failed).unwrap_or_default());
}

pub(crate) fn forget_failed(data_dir: &Path) {
    let _ = std::fs::remove_file(data_dir.join(FAILED_FILE));
}

pub(crate) fn read_failed(data_dir: &Path) -> Option<Failed> {
    serde_json::from_str(&std::fs::read_to_string(data_dir.join(FAILED_FILE)).ok()?).ok()
}

/// The failed install to tell the person about: none once the version that runs is that one or a later one.
fn failed_install(data_dir: &Path, running: &semver::Version) -> Option<Failed> {
    read_failed(data_dir).filter(|failed| semver::Version::parse(&failed.version).is_ok_and(|version| version > *running))
}

/// A downloaded update installs only when it is ready, no answer is running, and the window is not visible.
pub(crate) fn may_install(ready: bool, busy: bool, window_visible: bool) -> bool {
    ready && !busy && !window_visible
}

/// What decides, in one place, whether an install may begin: the CLI installs of the setup screen that are running, and
/// whether an install has already been decided. Starting one and deciding the other take the same lock, so a setup cannot
/// begin after the decision and an install cannot be decided in the middle of a setup.
#[derive(Debug, Default, PartialEq)]
struct Gate {
    setups: usize,
    installing: bool,
}

impl Gate {
    /// A CLI install begins; refused once an update install is decided.
    fn begin_setup(&mut self) -> bool {
        if self.installing {
            return false;
        }
        self.setups += 1;
        true
    }

    /// The install is decided unless a setup runs or `other_work` says something else does. From then on nothing new may
    /// start: a CLI install is refused (`begin_setup`), and `other_work` is where the engine's admission is closed.
    fn reserve(&mut self, other_work: impl FnOnce() -> bool) -> bool {
        if self.installing || self.setups > 0 || other_work() {
            return false;
        }
        self.installing = true;
        true
    }
}

static GATE: Mutex<Gate> = Mutex::new(Gate { setups: 0, installing: false });

fn gate() -> MutexGuard<'static, Gate> {
    GATE.lock().unwrap_or_else(|e| e.into_inner())
}

/// Held for the whole of a setup install (CLI downloads from the setup screen): they are work the engine does not know
/// about, and an update that ends the process in the middle of one leaves a half-extracted program and an unfinished PATH
/// change. While any is held no update installs.
pub(crate) struct SetupRunning;

impl SetupRunning {
    /// Refused with `error.update.closing` once an update install is decided.
    pub(crate) fn begin() -> Result<Self, String> {
        if gate().begin_setup() { Ok(Self) } else { Err("error.update.closing".into()) }
    }
}

impl Drop for SetupRunning {
    fn drop(&mut self) {
        let mut gate = gate();
        gate.setups = gate.setups.saturating_sub(1);
    }
}

/// Who asks for the install.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Who {
    /// The idle install, once an update is kept.
    Later,
    /// "Update ready, restart": the person's own choice. Work that runs does not hold it back: it is cut and goes on after.
    Owner,
}

/// The one admission of an install, all inside the gate's lock. `close` shuts the engine and the shell's work (None when
/// something runs). Then, still under the lock and as late as possible, an unattended install reads whether the person has
/// an unsent draft (`editing`) and whether its tried marker
/// reached the disk (`mark`): in either case it gives way and the engine reopens. The draft is read once more after the
/// marker is flushed, the last thing before the lock opens and the shutdown starts; a refusal there takes the marker back
/// (`unmark`), so a draft does not cost the update a day. The person's own restart ignores all of it.
fn admit<G>(
    gate: &mut Gate,
    who: Who,
    close: impl FnOnce() -> Option<G>,
    mut editing: impl FnMut() -> bool,
    mark: impl FnOnce() -> std::io::Result<()>,
    unmark: impl FnOnce(),
) -> Option<G> {
    let mut closed = None;
    gate.reserve(|| {
        let Some(guard) = close() else { return true };
        if who == Who::Owner {
            let _ = mark();
        } else if editing() || mark().is_err() {
            return true;
        } else if editing() {
            unmark();
            return true;
        }
        closed = Some(guard);
        false
    });
    closed
}

#[cfg(test)]
fn setups_running() -> bool {
    gate().setups > 0
}

/// The server answered, and a found update is also downloaded. A found update that did not download is a failure: it
/// is tried again soon, not in six hours.
fn fetch_succeeded(found: bool, downloaded: bool) -> bool {
    !found || downloaded
}

fn next_check_delay(succeeded: bool) -> Duration {
    if succeeded { CHECK_EVERY } else { RETRY_AFTER }
}

/// Folder `a` is folder `b` or inside it, or the other way round. Windows paths ignore case.
fn overlaps(a: &Path, b: &Path) -> bool {
    let low = |p: &Path| Path::new(&p.to_string_lossy().to_lowercase()).to_path_buf();
    let (a, b) = (low(a), low(b));
    a.starts_with(&b) || b.starts_with(&a)
}

/// A canonical Windows path (`\\?\C:\x`, `\\?\UNC\server\share\x`) as the installer and people write it (`C:\x`,
/// `\\server\share\x`).
fn plain(path: &str) -> String {
    if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc}");
    }
    path.strip_prefix(r"\\?\").unwrap_or(path).to_string()
}

/// `C:\x` or `\\server\share`: the two shapes the installer can take after `/D=`.
fn is_dos_path(path: &str) -> bool {
    (path.starts_with(r"\\") && !path.starts_with(r"\\?\")) || path.as_bytes().get(1) == Some(&b':')
}

/// The installer argument that makes an update land in the folder of the running Faber: `/D=<folder>`. NSIS wants it
/// last, unquoted, whatever the path holds (`installer_arg` values come last on the line). None when the folder cannot be
/// written that way, or holds Faber's data: an install must never go there.
///
/// Both folders are resolved first, so a junction, a symlink, a short name (`ERICK~1`) or a `..` cannot hide that they
/// are the same place. When either cannot be resolved the answer is None: not sure means no.
pub(crate) fn install_dir_arg(exe: &Path, data_dir: &Path) -> Option<OsString> {
    let dir = plain(std::fs::canonicalize(exe.parent()?).ok()?.to_str()?);
    let data = plain(std::fs::canonicalize(data_dir).ok()?.to_str()?);
    if dir.is_empty() || dir.contains('"') || (cfg!(windows) && !is_dos_path(&dir)) || overlaps(Path::new(&dir), Path::new(&data)) {
        return None;
    }
    Some(format!("/D={dir}").into())
}

/// A window still waiting for its first paint is about to be seen, so it counts as visible: nothing closes it under the person.
fn counts_as_visible(revealed: bool, visible: bool, minimized: bool) -> bool {
    !revealed || (visible && !minimized)
}

fn window_visible(app: &AppHandle) -> bool {
    let revealed = app.state::<Faber>().revealed.load(Ordering::SeqCst);
    main_window(app).is_some_and(|w| counts_as_visible(revealed, w.is_visible().unwrap_or(true), w.is_minimized().unwrap_or(false)))
}

/// Where the update is, for the screen. `Checking`, `Downloading` and `Installing` belong to the install at open (and
/// `Installing` to "Update ready, restart"); `Ready` is an update kept for an install.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Phase {
    #[default]
    None,
    Checking,
    Downloading,
    Installing,
    Ready,
}

/// What the screen shows of the update: the phase and, while downloading, how far it is: a whole percent when the server
/// said how big the file is, else the megabytes so far.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, serde::Serialize)]
pub(crate) struct Status {
    phase: Phase,
    #[serde(skip_serializing_if = "Option::is_none")]
    percent: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mb: Option<u32>,
}

impl Status {
    fn of(phase: Phase) -> Self {
        Self { phase, ..Self::default() }
    }

    fn downloading(done: u64, total: Option<u64>) -> Self {
        match total.filter(|total| *total > 0) {
            Some(total) => {
                Self { percent: Some((u128::from(done) * 100 / u128::from(total)).min(100) as u8), ..Self::of(Phase::Downloading) }
            }
            None => Self { mb: Some((done / 1_000_000).min(u64::from(u32::MAX)) as u32), ..Self::of(Phase::Downloading) },
        }
    }
}

/// The screen hears of a download at most this often, and only when what it shows has changed: the chunks come many times
/// a second, and an event for each would be a flood.
const PROGRESS_EVERY: Duration = Duration::from_millis(250);

/// Turns the download's chunk callbacks into the few updates the screen needs.
#[derive(Default)]
struct Meter {
    done: u64,
    shown: Option<Status>,
    at: Option<std::time::Instant>,
}

impl Meter {
    /// A chunk of `chunk` bytes arrived; `total` is the file's size when the server gave one. The status to show, when it is
    /// time and it differs from what is shown.
    fn advance(&mut self, chunk: u64, total: Option<u64>, now: std::time::Instant) -> Option<Status> {
        self.done += chunk;
        let status = Status::downloading(self.done, total);
        let due = self.at.is_none_or(|at| now.saturating_duration_since(at) >= PROGRESS_EVERY);
        if !due || self.shown == Some(status) {
            return None;
        }
        self.at = Some(now);
        self.shown = Some(status);
        Some(status)
    }
}

/// The update as the screen reads it: where it is now, and the last install that failed.
#[derive(Debug, Clone, serde::Serialize)]
pub(crate) struct Shown {
    #[serde(flatten)]
    stage: Status,
    #[serde(skip_serializing_if = "Option::is_none")]
    failed: Option<Failed>,
}

pub(crate) fn status(app: &AppHandle) -> Shown {
    Shown { stage: stage(app), failed: failed_install(&app.state::<Faber>().data_dir, &app.package_info().version) }
}

fn stage(app: &AppHandle) -> Status {
    let faber = app.state::<Faber>();
    let stage = *lock(&faber.stage);
    if stage.phase != Phase::None {
        stage
    } else if lock(&faber.update).is_some() {
        Status::of(Phase::Ready)
    } else {
        Status::default()
    }
}

fn set_stage(app: &AppHandle, phase: Phase) {
    *lock(&app.state::<Faber>().stage) = Status::of(phase);
    announce(app);
}

/// A download's progress, kept only while the install at open shows one: the periodic fetch downloads in silence.
fn report(app: &AppHandle, status: Status) {
    let faber = app.state::<Faber>();
    {
        let mut stage = lock(&faber.stage);
        if stage.phase != Phase::Downloading {
            return;
        }
        *stage = status;
    }
    announce(app);
}

fn allowed(app: &AppHandle, update: &Update, previews: bool) -> bool {
    semver::Version::parse(&update.version).is_ok_and(|version| is_upgrade(&app.package_info().version, &version, previews))
}

pub(crate) fn discard_disallowed(app: &AppHandle, previews: bool) {
    let Some(faber) = app.try_state::<Faber>() else { return };
    let dropped = {
        let mut kept = lock(&faber.update);
        if kept.as_ref().is_some_and(|(update, _)| !allowed(app, update, previews)) { kept.take() } else { None }
    };
    if dropped.is_some() {
        announce(app);
    }
}

fn announce(app: &AppHandle) {
    let _ = app.emit_to(tauri::EventTarget::webview("main"), "faber:update", status(app));
}

/// The network side of the background check, also exercised by the fake release tests.
trait Release {
    /// Looks for a newer release: its version when there is one.
    async fn check(&self) -> Result<Option<String>, String>;
    /// This version was already tried less than a day ago: it is not installed unattended again yet.
    fn tried(&self, version: &str) -> bool;
    /// An install of this version was begun, however long ago, and Faber still runs an older one.
    fn failed(&self, version: &str) -> bool;
    /// Downloads the release found and keeps it ready, in the place of the one kept before.
    async fn download(&self) -> Result<(), String>;
    /// Nothing newer is offered any more (a release taken back, previews turned off): there is nothing to keep or try again.
    fn withdraw(&self);
}

/// The release exists but has no file for this system: a Mac when GitHub had no Mac machine to build it
/// (`scripts/channel.mjs`, `PLATFORMS`). That is no newer version for this person, not a failed check to retry and report.
fn not_built_here(error: &tauri_plugin_updater::Error) -> bool {
    use tauri_plugin_updater::Error::{TargetNotFound, TargetsNotFound};
    matches!(error, TargetNotFound(_) | TargetsNotFound(_))
}

/// The real world: the plugin, the data folder and the process.
struct Live {
    app: AppHandle,
    /// The installer's `/D=<folder>`; only the Windows install (`handoff`) reads it.
    #[cfg_attr(not(windows), allow(dead_code))]
    install_dir: OsString,
    /// How Faber comes back after this install.
    reopen: Reopen,
    found: std::sync::Mutex<Option<Update>>,
    /// The engine's admission closed for the install (`Engine::install_admission`), held until the process ends.
    closed: std::sync::Mutex<Option<Box<dyn std::any::Any + Send>>>,
}

impl Live {
    fn new(app: &AppHandle, install_dir: &OsString, reopen: Reopen) -> Self {
        Self { app: app.clone(), install_dir: install_dir.clone(), reopen, found: Default::default(), closed: Default::default() }
    }

    fn note(&self, stage: &str, detail: &str) {
        log(&self.app.state::<Faber>().data_dir, stage, detail);
    }
}

impl Release for Live {
    async fn check(&self) -> Result<Option<String>, String> {
        let previews = self.app.state::<Faber>().engine.settings().previews == Some(true);
        let mut builder =
            self.app.updater_builder().version_comparator(move |current, remote| is_upgrade(&current, &remote.version, previews));
        if let Some(feed) = preview_feed(previews) {
            builder = builder.endpoints(vec![feed]).map_err(|e| e.to_string()).inspect_err(|e| self.note("check-setup-failed", e))?;
        }
        let updater = builder.build().map_err(|e| e.to_string()).inspect_err(|e| self.note("check-setup-failed", e))?;
        let found = match updater.check().await {
            Err(e) if not_built_here(&e) => None,
            other => other.map_err(|e| e.to_string()).inspect_err(|e| self.note("check-failed", e))?,
        };
        // The person restarted into the kept update meanwhile: it is not taken from under its own install.
        if gate().installing {
            return Err("an install began".into());
        }
        let version = found.as_ref().map(|update| update.version.clone());
        *lock(&self.found) = found;
        Ok(version)
    }

    fn tried(&self, version: &str) -> bool {
        was_tried(&self.app.state::<Faber>().data_dir, version)
    }

    fn failed(&self, version: &str) -> bool {
        install_failed(&self.app.state::<Faber>().data_dir, version)
    }

    fn withdraw(&self) {
        let faber = self.app.state::<Faber>();
        forget_failed(&faber.data_dir);
        *lock(&faber.update) = None;
    }

    async fn download(&self) -> Result<(), String> {
        let update = lock(&self.found).take().ok_or("no release was found")?;
        set_stage(&self.app, Phase::Downloading);
        let (app, mut meter) = (self.app.clone(), Meter::default());
        let progress = move |chunk: usize, total: Option<u64>| {
            if let Some(status) = meter.advance(chunk as u64, total, std::time::Instant::now()) {
                report(&app, status);
            }
        };
        let bytes = update.download(progress, || {}).await.map_err(|e| e.to_string()).inspect_err(|e| self.note("download-failed", e))?;
        let faber = self.app.state::<Faber>();
        {
            let mut kept = lock(&faber.update);
            if !allowed(&self.app, &update, faber.engine.settings().previews == Some(true)) {
                return Ok(());
            }
            *kept = Some((update, bytes));
        }
        announce(&self.app);
        Ok(())
    }
}

impl Live {
    fn reserve(&self, who: Who) -> bool {
        let faber = self.app.state::<Faber>();
        discard_disallowed(&self.app, faber.engine.settings().previews == Some(true));
        if lock(&faber.update).is_none() {
            return false;
        }
        let guard = admit(
            &mut gate(),
            who,
            || {
                // The engine's own admission closes first (it refuses when an answer runs, and every new one after), then
                // whether it is still working is read. A CLI install is a `SetupRunning` and is read by the gate itself.
                // The person's own restart is held back only by an install the agent makes.
                if who == Who::Owner {
                    return faber.engine.install_admission_stopping().ok();
                }
                let closed = faber.engine.install_admission().ok()?;
                (!faber.engine.is_working()).then_some(closed)
            },
            || faber.draft_dirty.load(Ordering::SeqCst),
            || match lock(&faber.update).as_ref() {
                Some((update, _)) => note_tried(&faber.data_dir, &update.version),
                None => Err(std::io::Error::other("no update is ready")),
            },
            || {
                let _ = std::fs::remove_file(faber.data_dir.join(TRIED_FILE));
            },
        );
        let Some(guard) = guard else { return false };
        *lock(&self.closed) = Some(Box::new(guard));
        true
    }

    fn shut_down(&self) {
        // The installer ends this process without `RunEvent::Exit`, so the cleanup Quit does happens first.
        crate::shut_down(&self.app);
    }

    fn install(&self) -> Result<(), String> {
        let (update, bytes) = lock(&self.app.state::<Faber>().update).take().ok_or("no update is ready")?;
        // The tried marker was written when the install was decided (`reserve`), before anything was closed.
        // Only a failure comes back: the process is gone otherwise. The update is dropped; the next check fetches it again.
        #[cfg(windows)]
        {
            let data_dir = &self.app.state::<Faber>().data_dir;
            let Err(error) = handoff::start(&bytes, &update.version, &self.install_dir, data_dir, self.reopen == Reopen::Tray) else {
                std::process::exit(0)
            };
            self.note("install-failed", &error.to_string());
            note_failed(data_dir, &update.version, Reason::of(&error));
            Err(error.to_string())
        }
        #[cfg(not(windows))]
        update.install(bytes).map_err(|e| e.to_string()).inspect_err(|e| {
            self.note("install-failed", e);
            note_failed(&self.app.state::<Faber>().data_dir, &update.version, Reason::Other);
        })
    }

    /// Starts Faber again and ends this process. The engine was shut down for an install that did not happen, so this
    /// process is no good any more; the new one starts clean with the same data.
    fn relaunch(&self) {
        // Releases the single-instance lock, which `RunEvent::Exit` would have done; otherwise the new process only
        // finds this one and leaves.
        tauri_plugin_single_instance::destroy(&self.app);
        // No shell, and the program is a windowless one (`windows_subsystem`), so nothing shows.
        let started = std::env::current_exe().and_then(|exe| {
            let mut command = std::process::Command::new(exe);
            if self.reopen == Reopen::Tray {
                command.arg(AUTOSTART_FLAG);
            }
            command.spawn()
        });
        if let Err(error) = started {
            self.note("relaunch-failed", &error.to_string());
        }
        std::process::exit(0)
    }
}

/// Whether a release is looked for while the version `kept` waits to be installed. A good one is installed first and the next
/// one is looked for after it. One whose install failed may never work, and the release after it may be the one that does.
fn worth_a_look(release: &impl Release, kept: Option<&str>) -> bool {
    kept.is_none_or(|version| release.failed(version))
}

/// Looks for a newer release than the version `kept` and downloads it, one that failed to install too: the person can try it
/// again, and only the unattended install waits (`unattended`). False when the check or the download failed.
async fn fetch(release: &impl Release, kept: Option<&str>, check_wait: Duration, download_wait: Duration) -> bool {
    match timeout(check_wait, release.check()).await {
        Err(_) | Ok(Err(_)) => false,
        Ok(Ok(None)) => {
            release.withdraw();
            fetch_succeeded(false, false)
        }
        // Already here: the whole installer is not downloaded again at every look.
        Ok(Ok(Some(version))) if kept == Some(version.as_str()) => true,
        Ok(Ok(Some(_))) => fetch_succeeded(true, matches!(timeout(download_wait, release.download()).await, Ok(Ok(())))),
    }
}

/// Whether the kept `version` may be installed with nobody asking. One tried less than a day ago waits, so an installer that
/// keeps failing never closes and opens Faber again and again; the person can still install it.
fn unattended(release: &impl Release, version: Option<String>, window_visible: bool) -> bool {
    version.is_some_and(|version| may_install(true, false, window_visible) && !release.tried(&version))
}

#[derive(Debug, PartialEq)]
enum Idle {
    /// Not idle, or something is running: nothing was touched.
    Waited,
    Installed,
    /// The installer did not start; Faber was relaunched.
    Failed,
}

/// The install in order: the cheap look, the one decision that reserves it against everything that could start, clean up,
/// install, and relaunch if the installer did not start.
fn idle_install(
    idle: impl Fn() -> bool,
    reserve: impl FnOnce() -> bool,
    shut_down: impl FnOnce(),
    install: impl FnOnce() -> Result<(), String>,
    relaunch: impl FnOnce(),
) -> Idle {
    if !idle() || !reserve() {
        return Idle::Waited;
    }
    shut_down();
    match install() {
        Ok(()) => Idle::Installed,
        Err(_) => {
            relaunch();
            Idle::Failed
        }
    }
}

fn install_dir(app: &AppHandle) -> Option<OsString> {
    let exe = std::env::current_exe().unwrap_or_default();
    install_dir_arg(&exe, &app.state::<Faber>().data_dir)
}

fn kept_version(app: &AppHandle) -> Option<String> {
    lock(&app.state::<Faber>().update).as_ref().map(|(update, _)| update.version.clone())
}

/// One look for a release, `check_now`'s or the six-hour one, by whoever holds `LOOK`: whether it worked, or None when the kept
/// update is installed first (`worth_a_look`). With nothing kept the screen hears of it; a kept one stays on offer meanwhile.
async fn look(app: &AppHandle, install_dir: &OsString) -> Option<bool> {
    let (live, kept) = (Live::new(app, install_dir, Reopen::Tray), kept_version(app));
    if !worth_a_look(&live, kept.as_deref()) {
        return None;
    }
    if kept.is_none() {
        set_stage(app, Phase::Checking);
    }
    let ok = fetch(&live, kept.as_deref(), START_CHECK, LATER_DOWNLOAD).await;
    // The person may have restarted into the kept update meanwhile: the screen goes on saying so.
    if stage(app).phase != Phase::Installing {
        set_stage(app, Phase::None);
    }
    Some(ok)
}

/// Windows only: elsewhere the installer does not restart the app, so the update waits for Quit.
fn install_when_idle(app: &AppHandle, install_dir: &OsString) {
    if !cfg!(windows) {
        return;
    }
    // Nobody is looking at the window: Faber comes back in the tray.
    let live = Live::new(app, install_dir, Reopen::Tray);
    let idle = || unattended(&live, kept_version(app), window_visible(app));
    idle_install(idle, || live.reserve(Who::Later), || live.shut_down(), || live.install(), || live.relaunch());
}

/// "Update ready, restart": installs the kept update now, with the window as it is. Work that runs is cut, noted first so
/// it goes on after the restart.
pub(crate) async fn restart_now(app: AppHandle) -> Result<(), String> {
    if !cfg!(windows) || lock(&app.state::<Faber>().update).is_none() {
        return Err("error.update.none".into());
    }
    let dir = install_dir(&app).ok_or("error.update.failed")?;
    // The person pressed it in the window, so the window comes back, and the screen says so at once: nothing is looked up
    // first. A version tried a day ago does not stop it.
    let live = Live::new(&app, &dir, Reopen::Window);
    set_stage(&app, Phase::Installing);
    let shut_down = || {
        app.state::<Faber>().engine.note_resume();
        live.shut_down();
    };
    match idle_install(|| true, || live.reserve(Who::Owner), shut_down, || live.install(), || live.relaunch()) {
        Idle::Installed => Ok(()),
        Idle::Waited => {
            set_stage(&app, Phase::None);
            Err("error.update.busy".into())
        }
        Idle::Failed => {
            set_stage(&app, Phase::None);
            Err("error.update.failed".into())
        }
    }
}

fn eligible_for_updates(debug: bool, hidden: bool, custom_data: bool) -> bool {
    !debug && !hidden && !custom_data
}

pub(crate) fn eligible(hidden: bool) -> bool {
    eligible_for_updates(cfg!(debug_assertions), hidden, std::env::var_os("FABER_DATA_DIR").is_some())
}

fn manual_look(lock: &tokio::sync::Mutex<()>) -> Result<tokio::sync::MutexGuard<'_, ()>, String> {
    lock.try_lock().map_err(|_| "error.update.checkFailed".into())
}

/// "Check for updates now": one look outside the six-hour clock. Nothing happens while a look, a download or an install
/// already runs, or a good update is already kept.
pub(crate) async fn check_now(app: AppHandle) -> Result<Shown, String> {
    if !eligible(app.state::<Faber>().hidden) {
        return Err("error.update.checkFailed".into());
    }
    let Some(install_dir) = install_dir(&app) else { return Err("error.update.none".into()) };
    let _look = manual_look(&LOOK)?;
    let phase = stage(&app).phase;
    if matches!(phase, Phase::Checking | Phase::Downloading)
        || (phase != Phase::Installing && look(&app, &install_dir).await == Some(false))
    {
        return Err("error.update.checkFailed".into());
    }
    Ok(status(&app))
}

pub(crate) fn keep_updated(app: &AppHandle) {
    let Some(install_dir) = install_dir(app) else {
        log(&app.state::<Faber>().data_dir, "no-safe-folder", "Faber stays on this version");
        return;
    };
    let app = app.clone();
    #[cfg(windows)]
    handoff::sweep();
    tauri::async_runtime::spawn(async move {
        let mut next_check = Instant::now();
        let mut previews = app.state::<Faber>().engine.settings().previews == Some(true);
        loop {
            let selected = app.state::<Faber>().engine.settings().previews == Some(true);
            if selected != previews {
                previews = selected;
                discard_disallowed(&app, previews);
                next_check = Instant::now();
            }
            // A look the button started already runs: this round waits for the next tick.
            if Instant::now() >= next_check
                && let Ok(_look) = LOOK.try_lock()
                && let Some(ok) = look(&app, &install_dir).await
            {
                next_check = Instant::now() + next_check_delay(ok);
            }
            install_when_idle(&app, &install_dir);
            sleep(LOOK_EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{CHECK_EVERY, RETRY_AFTER, TRIED_FOR, clean, next_check_delay, plain, tried_recently, with_line};
    use super::{FAILED_FILE, Reason, Shown, failed_install, forget_failed, install_failed, note_failed, unattended, worth_a_look};
    use super::{Gate, Idle, LOG_MAX, Release, SetupRunning, Who, admit, fetch, fetch_succeeded, idle_install, note_tried};
    use super::{Meter, PROGRESS_EVERY, Phase, Status, counts_as_visible};
    use super::{PREVIEW_FEED, is_dos_path, is_upgrade, may_install, preview_feed, setups_running};

    fn mb(n: u32) -> Status {
        Status { mb: Some(n), ..Status::of(Phase::Downloading) }
    }

    fn percent(n: u8) -> Status {
        Status { percent: Some(n), ..Status::of(Phase::Downloading) }
    }

    #[test]
    fn a_release_without_a_file_for_this_system_is_no_update_and_other_errors_still_count() {
        use tauri_plugin_updater::Error;
        assert!(super::not_built_here(&Error::TargetsNotFound(vec!["darwin-aarch64".into()])));
        assert!(super::not_built_here(&Error::TargetNotFound("darwin-aarch64".into())));
        assert!(!super::not_built_here(&Error::ReleaseNotFound));
    }

    #[test]
    fn progress_is_a_whole_percent_of_the_size_and_never_passes_a_hundred() {
        assert_eq!(Status::downloading(0, Some(200)), percent(0));
        assert_eq!(Status::downloading(84, Some(200)), percent(42));
        assert_eq!(Status::downloading(199, Some(200)), percent(99), "rounds down: 100 means done");
        assert_eq!(Status::downloading(250, Some(200)), percent(100), "a server that undercounts does not show 125");
        assert_eq!(Status::downloading(u64::MAX, Some(u64::MAX)), percent(100), "no overflow on huge sizes");
    }

    #[test]
    fn an_unknown_size_shows_the_megabytes_so_far() {
        assert_eq!(Status::downloading(12_500_000, None), mb(12));
        assert_eq!(Status::downloading(999_999, None), mb(0));
        assert_eq!(Status::downloading(12_500_000, Some(0)), mb(12), "a size of zero is no size");
    }

    #[test]
    fn the_screen_hears_a_whole_percent_at_most_four_times_a_second() {
        let (mut meter, start) = (Meter::default(), std::time::Instant::now());
        // 1000 chunks of 1 byte in 100 ms: the first is shown at once, the rest wait for the next quarter second.
        let shown: Vec<_> =
            (0..1000u32).filter_map(|i| meter.advance(1, Some(1000), start + Duration::from_micros(u64::from(i) * 100))).collect();
        assert_eq!(shown, [percent(0)]);
        // A quarter of a second later the percent has moved, and it is shown once.
        assert_eq!(meter.advance(0, Some(1000), start + PROGRESS_EVERY + Duration::from_millis(100)), Some(percent(100)));
        assert_eq!(meter.advance(0, Some(1000), start + Duration::from_secs(5)), None, "the same percent is not said twice");
    }

    #[test]
    fn a_slow_download_says_each_new_value_once_and_a_fast_one_never_floods() {
        let (mut meter, start) = (Meter::default(), std::time::Instant::now());
        let mut told = 0;
        // 100 MB with no size, in 64 KB chunks over 10 seconds: the screen hears at most 40 times, each a new megabyte count.
        let mut last = None;
        for i in 0..1600u64 {
            if let Some(status) = meter.advance(65_536, None, start + Duration::from_micros(i * 6_250)) {
                assert_ne!(Some(status), last);
                last = Some(status);
                told += 1;
            }
        }
        assert!((30..=41).contains(&told), "{told} events for 10 seconds");
        assert!(last.is_some_and(|status| status.mb >= Some(100)), "{last:?}");
    }

    #[test]
    fn a_window_waiting_for_its_first_paint_counts_as_seen() {
        assert!(counts_as_visible(false, false, false), "not revealed yet: nothing closes it");
        assert!(counts_as_visible(true, true, false));
        assert!(!counts_as_visible(true, false, false), "closed to the tray");
        assert!(!counts_as_visible(true, true, true), "minimized");
    }

    use std::cell::{Cell, RefCell};
    use std::time::Duration;

    fn v(text: &str) -> semver::Version {
        text.parse().unwrap()
    }

    #[test]
    fn previews_off_keeps_the_configured_stable_manifest_and_on_reads_the_preview_one() {
        assert_eq!(preview_feed(false), None, "off leaves the endpoint of tauri.conf.json, the one every install already reads");
        let feed = preview_feed(true).unwrap();
        assert_eq!(feed.as_str(), PREVIEW_FEED);
        assert_eq!(feed.scheme(), "https");
        assert!(feed.path().ends_with("/preview-channel/latest.json"), "a fixed tag, never the newest release");
    }

    #[test]
    fn the_stable_manifest_is_still_the_latest_release() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(
            conf["plugins"]["updater"]["endpoints"],
            serde_json::json!(["https://github.com/startRED/faber/releases/latest/download/latest.json"]),
            "installs shipped so far read this address; changing it strands them"
        );
        assert_ne!(PREVIEW_FEED, conf["plugins"]["updater"]["endpoints"][0].as_str().unwrap());
    }

    #[test]
    fn a_release_installs_only_when_it_is_newer_so_nothing_ever_goes_back() {
        // Turned off while running a preview: the stable manifest holds the older stable.
        assert!(!is_upgrade(&v("0.3.16-preview.2"), &v("0.3.15"), false), "off never downgrades");
        assert!(!is_upgrade(&v("0.3.17-preview.1"), &v("0.3.16"), false));
        assert!(!is_upgrade(&v("0.3.16"), &v("0.3.16"), false));
        assert!(!is_upgrade(&v("0.3.16"), &v("0.3.16"), true));
        assert!(!is_upgrade(&v("0.3.16"), &v("0.3.17-preview.1"), false), "a previously downloaded preview is no longer allowed");
        // Forward moves with previews on: the next preview, the stable of the preview that runs, the next stable.
        assert!(is_upgrade(&v("0.3.16-preview.1"), &v("0.3.16-preview.2"), true));
        assert!(is_upgrade(&v("0.3.16-preview.9"), &v("0.3.16"), true), "the preview feed holds the newest build");
        assert!(is_upgrade(&v("0.3.15"), &v("0.3.16"), true));
        assert!(is_upgrade(&v("0.3.15"), &v("0.3.16-preview.1"), true), "previews on offers the next preview to a stable install");
        assert!(is_upgrade(&v("0.3.16"), &v("0.3.17-preview.1"), true));
        // Previews off: a stable install follows the stable line as ever.
        assert!(is_upgrade(&v("0.3.15"), &v("0.3.16"), false));
        assert!(is_upgrade(&v("0.3.16"), &v("0.3.17"), false));
    }

    #[test]
    fn previews_off_never_takes_the_stable_of_the_version_that_runs_as_a_preview() {
        // The stable 0.3.16 may be built from preview.2, so it is not newer code than a running preview.3 (R156).
        assert!(!is_upgrade(&v("0.3.16-preview.3"), &v("0.3.16"), false), "same X.Y.Z: not proven newer");
        assert!(!is_upgrade(&v("0.3.16-preview.1"), &v("0.3.16"), false));
        // Only the next stable line is.
        assert!(is_upgrade(&v("0.3.16-preview.3"), &v("0.3.17"), false));
        assert!(is_upgrade(&v("0.3.16-preview.3"), &v("0.4.0"), false));
    }

    #[test]
    fn a_ready_update_waits_while_an_answer_runs() {
        assert!(!may_install(true, true, false));
    }

    #[test]
    fn a_ready_update_installs_when_idle_with_the_window_hidden() {
        assert!(may_install(true, false, false));
    }

    #[test]
    fn a_ready_update_waits_while_the_window_is_visible() {
        assert!(!may_install(true, false, true));
        assert!(!may_install(true, true, true));
    }

    #[test]
    fn nothing_installs_without_a_downloaded_update() {
        assert!(!may_install(false, false, false));
    }

    #[test]
    fn a_setup_install_counts_as_work_until_it_ends() {
        assert!(!setups_running());
        let first = SetupRunning::begin().unwrap();
        let second = SetupRunning::begin().unwrap();
        assert!(setups_running());
        drop(first);
        assert!(setups_running(), "one install is still running");
        drop(second);
        assert!(!setups_running());
    }

    #[test]
    fn the_install_is_decided_once_and_nothing_starts_after_it() {
        let mut gate = Gate::default();
        assert!(gate.begin_setup(), "a setup may start before the decision");
        assert!(!gate.reserve(|| false), "a setup that runs stops the install");
        gate.setups = 0;
        assert!(!gate.reserve(|| true), "work the shell or the engine reports stops it too");
        assert!(!gate.installing, "a refused decision reserves nothing");
        assert!(gate.reserve(|| false));
        assert!(!gate.begin_setup(), "no CLI install may begin once the install is decided");
        assert!(!gate.reserve(|| false), "and it is decided only once");
        assert_eq!(gate.setups, 0);
    }

    /// `admit` with the given answers; the guard is a plain string so a dropped one shows in `dropped`.
    fn admission(gate: &mut Gate, who: Who, closes: bool, editing: bool, marks: bool, seen: &RefCell<Vec<&'static str>>) -> bool {
        admission_late(gate, who, (closes, editing, false), marks, seen)
    }

    /// Like `admission`, with the draft read once more after the marker (`late`).
    fn admission_late(
        gate: &mut Gate,
        who: Who,
        (closes, editing, late): (bool, bool, bool),
        marks: bool,
        seen: &RefCell<Vec<&'static str>>,
    ) -> bool {
        let reads = Cell::new(0);
        admit(
            gate,
            who,
            || {
                seen.borrow_mut().push("close");
                closes.then_some("closed")
            },
            || {
                seen.borrow_mut().push("read draft");
                reads.set(reads.get() + 1);
                if reads.get() == 1 { editing } else { late }
            },
            || {
                seen.borrow_mut().push("mark");
                if marks { Ok(()) } else { Err(std::io::Error::other("disk")) }
            },
            || seen.borrow_mut().push("unmark"),
        )
        .is_some()
    }

    #[test]
    fn an_unattended_install_gives_way_to_an_unsent_draft_and_the_owner_does_not() {
        {
            let who = Who::Later;
            let (mut gate, seen) = (Gate::default(), RefCell::new(vec![]));
            assert!(!admission(&mut gate, who, true, true, true, &seen), "{who:?}");
            assert!(!gate.installing, "a refused install decides nothing, so the window and the draft stay");
            assert!(admission(&mut gate, who, true, false, true, &seen), "{who:?}: an empty draft does not stop it");
        }
        let (mut gate, seen) = (Gate::default(), RefCell::new(vec![]));
        assert!(admission(&mut gate, Who::Owner, true, true, true, &seen), "\"Update ready, restart\" is the person's own choice");
    }

    #[test]
    fn the_draft_is_read_inside_the_decision_after_the_engine_closed() {
        let (mut gate, seen) = (Gate::default(), RefCell::new(vec![]));
        assert!(admission(&mut gate, Who::Later, true, false, true, &seen));
        assert_eq!(
            *seen.borrow(),
            ["close", "read draft", "mark", "read draft"],
            "the draft is read again after the marker, as the last thing under the lock"
        );
        let (mut busy, seen) = (Gate::default(), RefCell::new(vec![]));
        assert!(!admission(&mut busy, Who::Later, false, false, true, &seen));
        assert_eq!(*seen.borrow(), ["close"], "work that runs stops it before the draft or the marker are touched");
    }

    #[test]
    fn input_during_the_marker_sync_is_caught_by_the_second_read_and_takes_the_marker_back() {
        {
            let who = Who::Later;
            let (mut gate, seen) = (Gate::default(), RefCell::new(vec![]));
            assert!(!admission_late(&mut gate, who, (true, false, true), true, &seen), "{who:?}");
            assert!(!gate.installing, "nothing is decided, so nothing shuts down");
            assert_eq!(*seen.borrow(), ["close", "read draft", "mark", "read draft", "unmark"], "{who:?}");
        }
        let (mut gate, seen) = (Gate::default(), RefCell::new(vec![]));
        assert!(admission_late(&mut gate, Who::Owner, (true, true, true), true, &seen), "the person's own restart still goes ahead");
    }

    #[test]
    fn a_marker_that_cannot_be_written_stops_every_unattended_install_before_anything_closes() {
        {
            let who = Who::Later;
            let (mut gate, seen) = (Gate::default(), RefCell::new(vec![]));
            assert!(!admission(&mut gate, who, true, false, false, &seen), "{who:?}");
            assert!(!gate.installing, "nothing is decided, so nothing is shut down and no restart loop can begin");
        }
        let (mut gate, seen) = (Gate::default(), RefCell::new(vec![]));
        assert!(admission(&mut gate, Who::Owner, true, false, false, &seen), "the person's own restart cannot loop by itself");
        let missing = std::env::temp_dir().join("faber-no-such-folder-for-the-marker").join("deeper");
        assert!(note_tried(&missing, "1.2.3").is_err(), "a folder that cannot be written is an error, not silence");
        let here = std::env::temp_dir();
        assert!(note_tried(&here, "1.2.3").is_ok());
        let _ = std::fs::remove_file(here.join(super::TRIED_FILE));
    }

    #[test]
    fn a_cli_install_holds_the_admission_to_its_end_and_none_begins_after_the_decision() {
        let (mut gate, seen) = (Gate::default(), RefCell::new(vec![]));
        assert!(gate.begin_setup(), "a CLI install begins");
        assert!(!admission(&mut gate, Who::Owner, true, false, true, &seen), "even the owner's restart waits for it");
        gate.setups -= 1;
        assert!(admission(&mut gate, Who::Later, true, false, true, &seen));
        assert!(!gate.begin_setup(), "a CLI install asked for after the decision is refused");
    }

    /// The install in order, with `reserve` answering as given.
    fn run(idle: bool, reserve: bool, install: Result<(), String>) -> (Idle, Vec<&'static str>) {
        let seen = RefCell::new(Vec::new());
        let outcome = idle_install(
            || idle,
            || {
                seen.borrow_mut().push("reserve");
                reserve
            },
            || seen.borrow_mut().push("shut down"),
            || {
                seen.borrow_mut().push("install");
                install
            },
            || seen.borrow_mut().push("relaunch"),
        );
        (outcome, seen.into_inner())
    }

    #[test]
    fn an_idle_install_reserves_cleans_up_then_installs() {
        assert_eq!(run(true, true, Ok(())), (Idle::Installed, vec!["reserve", "shut down", "install"]));
    }

    #[test]
    fn nothing_is_closed_unless_the_one_decision_is_made() {
        assert_eq!(run(false, true, Ok(())), (Idle::Waited, vec![]), "a visible window never gets as far as the decision");
        assert_eq!(run(true, false, Ok(())), (Idle::Waited, vec!["reserve"]), "work that began stops it before anything is closed");
    }

    #[test]
    fn an_installer_that_does_not_start_leaves_a_relaunched_faber_not_a_dead_one() {
        let (outcome, seen) = run(true, true, Err("blocked".into()));
        assert_eq!((outcome, seen), (Idle::Failed, vec!["reserve", "shut down", "install", "relaunch"]));
    }

    #[test]
    fn a_found_update_that_did_not_download_is_tried_again_soon() {
        assert!(fetch_succeeded(false, false), "nothing new is a success");
        assert!(fetch_succeeded(true, true));
        assert!(!fetch_succeeded(true, false));
        assert_eq!(next_check_delay(false), RETRY_AFTER);
        assert_eq!(next_check_delay(true), CHECK_EVERY);
    }

    #[test]
    fn a_verbatim_path_is_written_as_the_installer_reads_it() {
        assert_eq!(plain(r"\\?\E:\Apps\Faber"), r"E:\Apps\Faber");
        assert_eq!(plain(r"\\?\UNC\server\share\Faber"), r"\\server\share\Faber");
        assert_eq!(plain(r"E:\Apps\Faber"), r"E:\Apps\Faber");
        assert!(is_dos_path(r"E:\Apps") && is_dos_path(r"\\server\share\x"));
        assert!(!is_dos_path(r"\\?\Volume{1234}\x"));
    }

    /// A release with nothing real behind it: it records what the start did, in order.
    struct Fake {
        found: Result<Option<String>, String>,
        /// The check never answers (a network that is down without saying so).
        hangs: bool,
        /// The download never ends.
        stalls: bool,
        download: Result<(), String>,
        /// This version was tried less than a day ago.
        tried: bool,
        /// An install of this version was begun and did not work.
        failed: Option<&'static str>,
        seen: RefCell<Vec<&'static str>>,
    }

    impl Fake {
        fn found() -> Self {
            Self {
                found: Ok(Some("1.2.3".into())),
                hangs: false,
                stalls: false,
                download: Ok(()),
                tried: false,
                failed: None,
                seen: RefCell::new(vec![]),
            }
        }
        fn saw(&self) -> Vec<&'static str> {
            self.seen.borrow().clone()
        }
    }

    impl Release for Fake {
        async fn check(&self) -> Result<Option<String>, String> {
            self.seen.borrow_mut().push("check");
            if self.hangs {
                tokio::time::sleep(Duration::from_secs(3600)).await;
            }
            self.found.clone()
        }
        fn tried(&self, _: &str) -> bool {
            self.tried
        }
        fn failed(&self, version: &str) -> bool {
            self.failed == Some(version)
        }
        fn withdraw(&self) {
            self.seen.borrow_mut().push("withdraw");
        }
        async fn download(&self) -> Result<(), String> {
            self.seen.borrow_mut().push("download");
            if self.stalls {
                tokio::time::sleep(Duration::from_secs(3600)).await;
            }
            self.download.clone()
        }
    }

    #[test]
    fn updates_only_run_in_installed_non_test_runs() {
        assert!(super::eligible_for_updates(false, false, false));
        assert!(!super::eligible_for_updates(true, false, false));
        assert!(!super::eligible_for_updates(false, true, false));
        assert!(!super::eligible_for_updates(false, false, true));
    }

    #[test]
    fn a_running_check_is_reported_as_failed() {
        let lock = tokio::sync::Mutex::new(());
        let running = lock.try_lock().unwrap();
        assert!(matches!(super::manual_look(&lock), Err(error) if error == "error.update.checkFailed"));
        drop(running);
        assert!(super::manual_look(&lock).is_ok());
    }

    #[tokio::test]
    async fn a_hung_manifest_check_times_out_without_downloading() {
        let release = Fake { hangs: true, ..Fake::found() };
        assert!(!fetch(&release, None, WAIT, WAIT).await);
        assert_eq!(release.saw(), ["check"]);
    }

    const WAIT: Duration = Duration::from_millis(50);

    #[tokio::test]
    async fn a_background_check_downloads_a_new_release_without_installing_it() {
        let release = Fake::found();
        assert!(fetch(&release, None, WAIT, WAIT).await);
        assert_eq!(release.saw(), ["check", "download"]);
    }

    #[tokio::test]
    async fn a_failed_or_stalled_background_download_is_retried_later() {
        for release in [Fake { download: Err("cut".into()), ..Fake::found() }, Fake { stalls: true, ..Fake::found() }] {
            assert!(!fetch(&release, None, WAIT, WAIT).await);
            assert_eq!(release.saw(), ["check", "download"]);
        }
    }

    #[tokio::test]
    async fn a_recently_tried_version_is_still_downloaded_and_offered_and_only_the_unattended_install_waits() {
        let release = Fake { tried: true, ..Fake::found() };
        assert!(fetch(&release, None, WAIT, WAIT).await);
        assert_eq!(release.saw(), ["check", "download"], "\"Check now\" must not answer that Faber is up to date");
        assert!(!unattended(&release, Some("1.2.3".into()), false), "a failing installer never relaunches Faber in a loop");
        assert!(unattended(&Fake::found(), Some("1.2.3".into()), false));
        assert!(!unattended(&Fake::found(), Some("1.2.3".into()), true) && !unattended(&Fake::found(), None, false));
    }

    /// What one look does while `kept` waits and the server offers `offered`: nothing at all when it is not made.
    async fn looked(kept: &str, failed: Option<&'static str>, offered: Option<&str>) -> Vec<&'static str> {
        let release = Fake { found: Ok(offered.map(Into::into)), failed, ..Fake::found() };
        if worth_a_look(&release, Some(kept)) {
            assert!(fetch(&release, Some(kept), WAIT, WAIT).await);
        }
        release.saw()
    }

    #[tokio::test]
    async fn a_version_that_failed_to_install_never_hides_the_release_that_fixes_it() {
        let failed = Some("2.0.1");
        assert_eq!(looked("2.0.1", failed, Some("2.0.2")).await, ["check", "download"], "the fix takes its place");
        assert_eq!(looked("2.0.1", failed, Some("2.0.1")).await, ["check"], "the one kept is not downloaded again");
        assert_eq!(looked("2.0.1", failed, None).await, ["check", "withdraw"], "a release taken back is not offered any more");
        assert!(looked("2.0.2", failed, Some("2.0.3")).await.is_empty(), "a good one is installed first");
    }

    #[test]
    fn a_version_counts_as_failed_from_its_marker_or_its_record_however_old() {
        let data = tempfile::tempdir().unwrap();
        assert!(!install_failed(data.path(), "2.0.1"));
        std::fs::write(data.path().join(super::TRIED_FILE), "2.0.1 1").unwrap();
        assert!(install_failed(data.path(), "2.0.1") && !install_failed(data.path(), "2.0.10"));
        std::fs::remove_file(data.path().join(super::TRIED_FILE)).unwrap();
        note_failed(data.path(), "2.0.1", Reason::Other);
        assert!(install_failed(data.path(), "2.0.1") && !install_failed(data.path(), "2.0.2"));
    }

    #[test]
    fn a_failed_install_is_told_until_that_version_or_a_later_one_runs() {
        let data = tempfile::tempdir().unwrap();
        assert_eq!(failed_install(data.path(), &v("2.0.0")), None);
        note_failed(data.path(), "2.0.1", Reason::Space);
        let failed = failed_install(data.path(), &v("2.0.0")).unwrap();
        let shown = serde_json::to_value(Shown { stage: Status::of(Phase::Ready), failed: Some(failed) }).unwrap();
        assert_eq!(shown, serde_json::json!({ "phase": "ready", "failed": { "version": "2.0.1", "reason": "space" } }));
        assert_eq!(failed_install(data.path(), &v("2.0.1")), None);
        assert_eq!(failed_install(data.path(), &v("2.0.2")), None);
        std::fs::write(data.path().join(FAILED_FILE), r#"{"version":"2.0.1","reason":"not known yet"}"#).unwrap();
        assert_eq!(failed_install(data.path(), &v("2.0.0")).unwrap().reason, Reason::Other);
        forget_failed(data.path());
        assert_eq!(failed_install(data.path(), &v("2.0.0")), None);
    }

    #[test]
    fn a_full_disk_and_a_refusal_have_their_own_reason() {
        use std::io::{Error, ErrorKind};
        assert_eq!(Reason::of(&ErrorKind::StorageFull.into()), Reason::Space);
        assert_eq!(Reason::of(&ErrorKind::PermissionDenied.into()), Reason::Blocked);
        assert_eq!(Reason::of(&Error::other("anything else")), Reason::Other);
        #[cfg(windows)]
        for (code, reason) in [(112, Reason::Space), (5, Reason::Blocked), (225, Reason::Blocked), (1260, Reason::Blocked)] {
            assert_eq!(Reason::of(&Error::from_raw_os_error(code)), reason, "{code}");
        }
    }

    #[test]
    fn a_tried_version_is_remembered_for_a_day_and_only_that_version() {
        let now = 1_000_000;
        assert!(tried_recently(&format!("0.3.15 {}", now - 60), "0.3.15", now));
        assert!(tried_recently(&format!("0.3.15 {}", now - TRIED_FOR + 1), "0.3.15", now));
        assert!(!tried_recently(&format!("0.3.15 {}", now - TRIED_FOR), "0.3.15", now), "a day later it is tried again");
        assert!(!tried_recently(&format!("0.3.14 {}", now - 60), "0.3.15", now), "a newer version is a new chance");
        assert!(!tried_recently("garbage", "0.3.15", now) && !tried_recently("", "0.3.15", now));
    }

    #[test]
    fn the_log_stays_small_and_keeps_the_newest_lines_whole() {
        let mut text = String::new();
        for n in 0..5000 {
            text = with_line(&text, &format!("{n} check-failed some error text"));
        }
        assert!(text.len() <= LOG_MAX, "bounded");
        assert!(text.ends_with("4999 check-failed some error text\n"), "the newest line is kept");
        assert!(text.starts_with(|c: char| c.is_ascii_digit()) && !text.starts_with("heck"), "starts at a whole line");
    }

    #[test]
    fn the_log_holds_no_url_query_and_no_path_of_the_person() {
        let url = clean("error sending request for url (https://example.com/latest.json?token=abc123&u=erick): timed out");
        assert!(!url.contains("token") && !url.contains("example.com") && url.contains("<url>") && url.contains("timed out"), "{url}");
        let temp = clean(r#"The system cannot find "C:\Users\Erick Silva\AppData\Local\Temp\faber-setup.exe" (os error 2)"#);
        assert!(!temp.contains("Erick") && !temp.contains("Silva") && !temp.contains("Temp") && temp.contains("<path>"), "{temp}");
        assert!(!clean("failed at /home/erick/.cache/x").contains("erick") && !clean(r"\\server\share\x").contains("share"));
        assert_eq!(clean("Access is denied. (os error 5)"), "Access is denied. (os error 5)", "plain text is kept");
    }

    // The folder tests need real folders, because the guard resolves them; they are Windows-only like the feature.
    #[cfg(windows)]
    mod folders {
        use super::super::{install_dir_arg, overlaps, plain};
        use std::path::Path;

        #[test]
        fn the_update_goes_into_the_folder_of_the_running_faber() {
            let root = tempfile::tempdir().unwrap();
            let data = root.path().join("data");
            let spaced = root.path().join("Program Files").join("Faber");
            std::fs::create_dir_all(&data).unwrap();
            std::fs::create_dir_all(&spaced).unwrap();
            let arg = install_dir_arg(&spaced.join("faber.exe"), &data).unwrap().into_string().unwrap();
            let want = plain(std::fs::canonicalize(&spaced).unwrap().to_str().unwrap());
            assert_eq!(arg, format!("/D={want}"), "NSIS reads the rest of the line, and quotes are not allowed");
            assert!(arg.ends_with(r"Program Files\Faber") && !arg.contains(r"\\?\"));
        }

        #[test]
        fn an_update_never_goes_where_faber_keeps_its_data() {
            let root = tempfile::tempdir().unwrap();
            let data = root.path().join("Faber");
            let inside = data.join("bin");
            std::fs::create_dir_all(&inside).unwrap();
            assert!(install_dir_arg(&data.join("faber.exe"), &data).is_none(), "same folder");
            assert!(install_dir_arg(&inside.join("faber.exe"), &data).is_none(), "inside the data");
            assert!(install_dir_arg(&root.path().join("faber.exe"), &data).is_none(), "holding the data");
        }

        #[test]
        fn a_dotdot_or_a_junction_does_not_hide_the_data_folder() {
            let root = tempfile::tempdir().unwrap();
            let data = root.path().join("Faber");
            std::fs::create_dir_all(data.join("sub")).unwrap();
            let roundabout = data.join("sub").join("..");
            assert!(install_dir_arg(&roundabout.join("faber.exe"), &data).is_none(), "..");
            let link = root.path().join("shortcut");
            junction::create(&data, &link).unwrap();
            assert!(install_dir_arg(&link.join("faber.exe"), &data).is_none(), "a junction to the data");
            assert!(install_dir_arg(&data.join("faber.exe"), &link).is_none(), "the data reached through a junction");
        }

        #[test]
        fn a_folder_that_cannot_be_resolved_is_refused() {
            let root = tempfile::tempdir().unwrap();
            let there = root.path().join("here");
            std::fs::create_dir_all(&there).unwrap();
            assert!(install_dir_arg(&root.path().join("missing").join("faber.exe"), &there).is_none(), "no program folder");
            assert!(install_dir_arg(&there.join("faber.exe"), &root.path().join("missing")).is_none(), "no data folder");
        }

        #[test]
        fn the_installers_default_folder_is_not_the_default_data_folder() {
            // The per-user installer starts from $LOCALAPPDATA\Faber; the data lives under the config folder (Roaming).
            let data = crate::default_data_dir(Path::new(r"C:\Users\a\AppData\Roaming"));
            assert!(!overlaps(Path::new(r"C:\Users\a\AppData\Local\Faber"), &data));
        }
    }
}
