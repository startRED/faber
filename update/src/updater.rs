//! The updater as an app runs it: the real world behind `flow::Release` (the release reader, the data folder, the process),
//! the loop that keeps Faber updated, and the few calls the screen reaches through the shell.

use crate::flow::{Idle, Release, fetch, idle_install};
use crate::gate::{Who, admit, confirm, gate};
use crate::{Meter, Phase, Status, install_dir_arg, installer_path, log, may_install, release, tried};
use std::any::Any;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::time::Instant;

const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);
/// After a check or a download that failed (offline, a PC that just woke up).
const RETRY_AFTER: Duration = Duration::from_secs(10 * 60);
/// How often an idle moment is looked for while an update waits.
const LOOK_EVERY: Duration = Duration::from_secs(30);
/// How long one look for a release may take before it counts as failed.
const START_CHECK: Duration = Duration::from_secs(8);
/// A download in the background has no one waiting, but a stalled one must not hold the six-hour loop forever.
const LATER_DOWNLOAD: Duration = Duration::from_secs(600);
/// The order to end the app is a line on its way to the shell; the process ends only after this, so the line is out.
const QUIT_GRACE: Duration = Duration::from_secs(2);

/// What only the app knows, and what only it can do. The updater decides; the app answers and carries out.
pub trait App: Send + Sync + 'static {
    /// Whether the person turned previews on (the preview channel is followed).
    fn previews(&self) -> bool;
    /// Whether the window is on screen and not minimized, or about to be: nothing closes it under the person.
    fn window_visible(&self) -> bool;
    /// Closes the engine admission for the install: refused (None) while an answer runs or a message waits, and every new
    /// one after, until what is returned is dropped. For `Who::Owner` (the person own restart) work that runs does not
    /// refuse it: it is cut. The guard is held until the process ends.
    fn close_engine(&self, who: Who) -> Option<Box<dyn Any + Send>>;
    /// The clean up the install needs before the process ends, as Quit does it. `resume` notes the work that runs, so it goes
    /// on after the restart (the person own restart).
    fn shut_down(&self, resume: bool);
    /// Ends the app at once, without waiting for the updater: the installer is about to replace it.
    fn quit(&self) -> std::sync::mpsc::Receiver<()>;
    /// Tells the screen where the update is.
    fn emit(&self, status: Status);
}

/// How Faber comes back after an install: with its window, or in the tray.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reopen {
    Window,
    Tray,
}

impl Reopen {
    /// The way Faber was opened, seen from its window: one that is not on screen at open is the login start, in the tray.
    pub fn of(window_visible: bool) -> Self {
        if window_visible { Self::Window } else { Self::Tray }
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// A downloaded update, kept on the disk until it installs: only its place and version stay in memory.
#[derive(Clone)]
struct Ready {
    version: String,
    installer: PathBuf,
    #[cfg_attr(not(windows), allow(dead_code))]
    signature: String,
}

struct Inner {
    app: Arc<dyn App>,
    /// The running version, which a release must beat.
    current: semver::Version,
    data_dir: PathBuf,
    /// The installer `/D=<folder>` argument; only the Windows install (`handoff`) reads it.
    #[cfg_attr(not(windows), allow(dead_code))]
    install_dir: OsString,
    /// The install at open, as the screen shows it: looking, downloading (how far), installing.
    stage: Mutex<Status>,
    ready: Mutex<Option<Ready>>,
    #[cfg(windows)]
    retry_prepare: Mutex<Option<Instant>>,
    previews: AtomicBool,
    preferences: tokio::sync::Notify,
    /// Held for the whole of a release look, the automatic one or the button's: only one runs at a time.
    look: tokio::sync::Mutex<()>,
    /// The person has typed, pasted or dropped something since Faber opened: a draft may exist only on the screen, so the
    /// install at open waits for an idle moment.
    touched: AtomicBool,
    /// Some field on the screen holds something typed or attached and not sent: no unattended install closes the window then.
    draft_dirty: AtomicBool,
}

impl Inner {
    fn allowed(&self, version: &str) -> bool {
        version.parse().is_ok_and(|remote| crate::is_upgrade(&self.current, &remote, self.previews.load(Ordering::Relaxed)))
    }

    fn discard_disallowed(&self) {
        let mut ready = lock(&self.ready);
        if ready.as_ref().is_some_and(|ready| !self.allowed(&ready.version)) {
            let old = ready.take().unwrap();
            drop(ready);
            release::discard(&old.installer);
            self.announce();
        }
    }

    fn note(&self, stage: &str, detail: &str) {
        log(&self.data_dir, stage, detail);
    }

    fn status(&self) -> Status {
        let stage = *lock(&self.stage);
        if stage.phase != Phase::None {
            stage
        } else if lock(&self.ready).is_some() {
            Status::of(Phase::Ready)
        } else {
            Status::default()
        }
    }

    fn announce(&self) {
        self.app.emit(self.status());
    }

    fn set_stage(&self, phase: Phase) {
        *lock(&self.stage) = Status::of(phase);
        self.announce();
    }

    /// A download progress, kept only while the install at open shows one: the periodic fetch downloads in silence.
    fn report(&self, status: Status) {
        {
            let mut stage = lock(&self.stage);
            if stage.phase != Phase::Downloading {
                return;
            }
            *stage = status;
        }
        self.announce();
    }
}

fn next_check_delay(succeeded: bool) -> Duration {
    if succeeded { CHECK_EVERY } else { RETRY_AFTER }
}

fn newer_than_ready(version: &str, ready: Option<&Ready>) -> bool {
    let Ok(candidate) = semver::Version::parse(version) else { return false };
    ready.is_none_or(|ready| semver::Version::parse(&ready.version).is_ok_and(|old| candidate > old))
}

/// The real world: the release reader, the data folder and the process.
struct Live {
    inner: Arc<Inner>,
    /// How Faber comes back after this install.
    #[cfg_attr(not(windows), allow(dead_code))]
    reopen: Reopen,
    found: Mutex<Option<release::Found>>,
    /// The engine admission closed for the install (`App::close_engine`), held until the process ends.
    closed: Mutex<Option<Box<dyn Any + Send>>>,
    shutting_down: AtomicBool,
    #[cfg(windows)]
    prepared: Mutex<Option<crate::handoff::Prepared>>,
}

impl Live {
    fn new(inner: &Arc<Inner>, reopen: Reopen) -> Self {
        Self {
            inner: inner.clone(),
            reopen,
            found: Mutex::default(),
            closed: Mutex::default(),
            shutting_down: AtomicBool::new(false),
            #[cfg(windows)]
            prepared: Mutex::default(),
        }
    }

    fn editing(&self, who: Who) -> bool {
        let inner = &self.inner;
        inner.draft_dirty.load(Ordering::SeqCst)
            || (who == Who::Start && inner.touched.load(Ordering::SeqCst))
            || (who == Who::Later && inner.app.window_visible())
    }

    /// Writes the failure to `update.log` and hands it back.
    fn failed(&self, stage: &str, error: String) -> String {
        self.inner.note(stage, &error);
        error
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        #[cfg(windows)]
        drop(lock(&self.prepared).take());
        if lock(&self.closed).take().is_some() && !self.shutting_down.load(Ordering::Relaxed) {
            gate().cancel_install();
        }
    }
}

impl Release for Live {
    async fn check(&self) -> Result<Option<String>, String> {
        let key = release::platform_key().ok_or_else(|| self.failed("check-setup-failed", "no installer for this system".into()))?;
        self.inner.discard_disallowed();
        let previews = self.inner.previews.load(Ordering::Relaxed);
        let manifest = release::manifest(previews).await.map_err(|e| self.failed("check-failed", e))?;
        let found = release::newer(&manifest, key, &self.inner.current, previews)
            .map_err(|e| self.failed("check-failed", e))?
            .filter(|found| newer_than_ready(&found.version, lock(&self.inner.ready).as_ref()));
        let version = found.as_ref().map(|found| found.version.clone());
        *lock(&self.found) = found;
        Ok(version)
    }

    fn tried(&self, version: &str) -> bool {
        tried::was_tried(&self.inner.data_dir, version)
    }

    async fn download(&self) -> Result<(), String> {
        let found = lock(&self.found).take().ok_or("no release was found")?;
        let installer = installer_path(&found.version).map_err(|e| self.failed("download-failed", e.to_string()))?;
        let (inner, mut meter) = (self.inner.clone(), Meter::default());
        let progress = move |chunk: u64, total: Option<u64>| {
            if let Some(status) = meter.advance(chunk, total, std::time::Instant::now()) {
                inner.report(status);
            }
        };
        release::download(&found.platform, &found.version, &installer, progress).await.map_err(|e| self.failed("download-failed", e))?;
        let mut ready = lock(&self.inner.ready);
        if !self.inner.allowed(&found.version) {
            drop(ready);
            release::discard(&installer);
            return Err("the update channel changed".into());
        }
        // Check the preference and publish Ready under the same lock used by preference cleanup.
        let before = ready.replace(Ready { version: found.version, signature: found.platform.signature, installer: installer.clone() });
        drop(ready);
        #[cfg(windows)]
        {
            *lock(&self.inner.retry_prepare) = None;
        }
        if let Some(before) = before.filter(|before| before.installer != installer) {
            release::discard(&before.installer);
        }
        self.inner.announce();
        Ok(())
    }

    fn stage(&self, phase: Phase) {
        self.inner.set_stage(phase);
    }

    fn prepare(&self) -> Result<(), String> {
        #[cfg(windows)]
        {
            let ready =
                lock(&self.inner.ready).as_ref().filter(|ready| self.inner.allowed(&ready.version)).cloned().ok_or("no eligible update")?;
            let prepared = crate::handoff::start(
                &ready.installer,
                &ready.signature,
                &ready.version,
                &self.inner.install_dir,
                &self.inner.data_dir,
                self.reopen == Reopen::Tray,
            );
            match prepared {
                Ok(prepared) => {
                    *lock(&self.prepared) = Some(prepared);
                    Ok(())
                }
                Err(crate::handoff::PrepareError::Invalid(error)) => {
                    lock(&self.inner.ready).take();
                    release::discard(&ready.installer);
                    self.inner.preferences.notify_one();
                    self.inner.announce();
                    Err(self.failed("prepare-failed", error))
                }
                Err(crate::handoff::PrepareError::Retry(error)) => {
                    *lock(&self.inner.retry_prepare) = Some(Instant::now() + RETRY_AFTER);
                    Err(self.failed("prepare-failed", error))
                }
            }
        }
        #[cfg(not(windows))]
        Err("updates install on Windows only".into())
    }

    fn reserve(&self, who: Who) -> bool {
        let inner = &self.inner;
        if !lock(&inner.ready).as_ref().is_some_and(|ready| inner.allowed(&ready.version)) {
            return false;
        }
        let guard = admit(&mut gate(), || inner.app.close_engine(who), || who != Who::Owner && self.editing(who));
        let Some(guard) = guard else { return false };
        *lock(&self.closed) = Some(guard);
        true
    }

    fn confirm(&self, who: Who) -> bool {
        let inner = &self.inner;
        let slot = lock(&inner.ready);
        let Some(ready) = slot.as_ref().filter(|ready| inner.allowed(&ready.version)) else { return false };
        confirm(
            who,
            || self.editing(who),
            || tried::note_tried(&inner.data_dir, &ready.version),
            || {
                let _ = std::fs::remove_file(inner.data_dir.join(tried::TRIED_FILE));
            },
        )
    }

    fn shut_down(&self) {
        self.shutting_down.store(true, Ordering::Relaxed);
        // The installer ends this process without a Quit, so the cleanup Quit does happens first.
        self.inner.app.shut_down(false);
    }

    fn install(&self) -> Result<(), String> {
        lock(&self.inner.ready).take().ok_or("no update is ready")?;
        // The tried marker was written when the install was decided (`reserve`), before anything was closed.
        // Only a failure comes back: the process is gone otherwise. The update is dropped; the next check fetches it again.
        #[cfg(windows)]
        {
            lock(&self.prepared)
                .take()
                .ok_or("installer is not prepared")?
                .commit()
                .map_err(|e| self.failed("install-failed", e.to_string()))?;
            self.end();
            Ok(())
        }
        #[cfg(not(windows))]
        {
            Err(self.failed("install-failed", "updates install on Windows only".into()))
        }
    }

    /// Opens Faber again when the install did not start: the engine has already shut down.
    fn relaunch(&self) {
        #[cfg(windows)]
        {
            let inner = &self.inner;
            let tray = self.reopen == Reopen::Tray;
            self.relaunch_with(
                || crate::handoff::relaunch(&inner.install_dir, &inner.data_dir, tray),
                || crate::handoff::relaunch_direct(&inner.install_dir, &inner.data_dir, tray),
                || std::process::exit(0),
            );
        }
        #[cfg(not(windows))]
        self.end();
    }
}

impl Live {
    #[cfg(windows)]
    fn relaunch_with(
        &self,
        helper: impl FnOnce() -> Result<(), String>,
        direct: impl FnOnce() -> Result<(), String>,
        exit: impl FnOnce() + Send + 'static,
    ) {
        if let Err(error) = helper() {
            self.inner.note("reopen-helper-failed", &error);
            if let Err(error) = direct() {
                self.inner.note("reopen-failed", &error);
            }
        }
        self.end_with(exit);
    }

    /// The app ends at once, then this process: the copy of the program that runs the installer waits for both.
    fn end(&self) {
        self.end_with(|| std::process::exit(0));
    }

    fn end_with(&self, finish: impl FnOnce() + Send + 'static) {
        let closed = lock(&self.closed).take();
        let inner = self.inner.clone();
        let app = inner.app.clone();
        finish_after_flush(
            move || app.quit(),
            move |result| {
                let _closed = closed;
                if let Err(error) = result {
                    inner.note("quit-not-flushed", &error.to_string());
                }
                finish();
            },
        );
    }
}

fn finish_after_flush(
    quit: impl FnOnce() -> std::sync::mpsc::Receiver<()> + Send + 'static,
    finish: impl FnOnce(Result<(), std::sync::mpsc::RecvTimeoutError>) + Send + 'static,
) {
    // The runtime waits for this task even if the closing shell's EOF ends the host's main loop.
    tokio::task::spawn_blocking(move || {
        finish(quit().recv_timeout(QUIT_GRACE));
    });
}

/// Windows only: elsewhere the installer does not restart the app.
fn install_when_idle(inner: &Arc<Inner>) {
    if !cfg!(windows) {
        return;
    }
    let Ok(_look) = inner.look.try_lock() else { return };
    inner.discard_disallowed();
    // Nobody is looking at the window: Faber comes back in the tray.
    #[cfg(windows)]
    if lock(&inner.retry_prepare).is_some_and(|retry| Instant::now() < retry) {
        return;
    }
    let live = Live::new(inner, Reopen::Tray);
    let version = || lock(&inner.ready).as_ref().map(|ready| ready.version.clone());
    let idle = || version().is_some_and(|v| may_install(true, false, inner.app.window_visible()) && !live.tried(&v));
    idle_install(
        idle,
        || live.reserve(Who::Later),
        || live.prepare(),
        || live.confirm(Who::Later),
        || live.shut_down(),
        || live.install(),
        || live.relaunch(),
    );
}

/// Never holds the opening screen: a release found at open is downloaded in the background like any later one, and the
/// sidebar offers "Update ready, restart" once it is kept (R551, superseding the install at open of R141). Previews come
/// out about every hour, so holding the screen for each 135 MB download made almost every start take minutes
/// (2026-11-05 on the owner's PC).
async fn keep_updated(inner: Arc<Inner>) {
    let mut next_check = Instant::now();
    loop {
        if Instant::now() >= next_check {
            // A look the button started already runs: this round waits for the next tick.
            if let Ok(_look) = inner.look.try_lock() {
                next_check = Instant::now() + next_check_delay(fetch(&Live::new(&inner, Reopen::Tray), START_CHECK, LATER_DOWNLOAD).await);
            }
        }
        if lock(&inner.ready).is_some() {
            let install = inner.clone();
            let _ = tokio::task::spawn_blocking(move || install_when_idle(&install)).await;
        }
        if tokio::time::timeout(LOOK_EVERY, inner.preferences.notified()).await.is_ok() {
            next_check = Instant::now();
        }
    }
}

/// The updater of one running app. Cheap to clone; every clone is the same updater.
#[derive(Clone)]
pub struct Updater(Arc<Inner>);

impl Updater {
    /// `version` is the running app version (a release must beat it), `install_dir` the folder of its main program
    /// (`faber.exe`). Refused, with the reason in `update.log`, when the version is not one, when the folder cannot be handed
    /// to the installer safely (`install_dir_arg`: Faber stays on this version), or off Windows, where nothing installs yet.
    pub fn new(app: Arc<dyn App>, version: &str, data_dir: PathBuf, install_dir: &Path) -> Result<Self, String> {
        let refuse = |stage: &str, why: &str| {
            log(&data_dir, stage, why);
            Err(why.to_string())
        };
        if !cfg!(windows) {
            return refuse("not-supported", "updates install on Windows only");
        }
        let Ok(current) = semver::Version::parse(version.trim_start_matches('v')) else {
            return refuse("bad-version", "the running version is not a version");
        };
        let Some(install_dir) = install_dir_arg(&install_dir.join("faber.exe"), &data_dir) else {
            return refuse("no-safe-folder", "Faber stays on this version");
        };
        let previews = app.previews();
        Ok(Self(Arc::new(Inner {
            app,
            current,
            data_dir,
            install_dir,
            stage: Mutex::default(),
            ready: Mutex::default(),
            #[cfg(windows)]
            retry_prepare: Mutex::default(),
            previews: AtomicBool::new(previews),
            preferences: tokio::sync::Notify::new(),
            touched: AtomicBool::new(false),
            draft_dirty: AtomicBool::new(false),
            look: tokio::sync::Mutex::new(()),
        })))
    }

    /// Where the update is, for the screen.
    pub fn status(&self) -> Status {
        self.0.status()
    }

    pub fn update_previews(&self, previews: bool) {
        if self.0.previews.swap(previews, Ordering::Relaxed) != previews {
            self.0.discard_disallowed();
            self.0.preferences.notify_one();
        }
    }

    /// The screen saw the first input of the session: a draft may exist, so the install at open waits.
    pub fn input_seen(&self) {
        self.0.touched.store(true, Ordering::SeqCst);
    }

    /// Whether any field on the screen holds something typed or attached and not sent.
    pub fn draft_dirty(&self, dirty: bool) {
        self.0.draft_dirty.store(dirty, Ordering::SeqCst);
    }

    /// Starts keeping Faber updated on the current runtime: clears what earlier installs left and looks for a release in
    /// the background, with the screen free from the first moment.
    pub fn start(&self) {
        #[cfg(windows)]
        crate::handoff::sweep();
        tokio::spawn(keep_updated(self.0.clone()));
    }

    /// "Check for updates now": one look outside the six-hour clock. Nothing happens while a look, a download or an install
    /// already runs, or an update is already kept.
    pub async fn check_now(&self) -> Result<Status, String> {
        let _look = self.0.look.try_lock().map_err(|_| "error.update.checkFailed")?;
        self.0.discard_disallowed();
        if matches!(self.0.status().phase, Phase::None | Phase::Ready) {
            self.0.set_stage(Phase::Checking);
            let ok = fetch(&Live::new(&self.0, Reopen::Tray), START_CHECK, LATER_DOWNLOAD).await;
            self.0.set_stage(Phase::None);
            if !ok {
                return Err("error.update.checkFailed".into());
            }
        }
        Ok(self.0.status())
    }

    /// "Update ready, restart": installs the kept update now, with the window as it is. Work that runs is cut, noted first so
    /// it goes on after the restart.
    pub async fn restart_now(&self) -> Result<(), String> {
        let updater = self.clone();
        tokio::task::spawn_blocking(move || updater.restart_ready()).await.map_err(|_| "error.update.failed".to_string())?
    }

    fn restart_ready(&self) -> Result<(), String> {
        let _look = self.0.look.try_lock().map_err(|_| "error.update.busy")?;
        self.0.discard_disallowed();
        if !cfg!(windows) || lock(&self.0.ready).is_none() {
            return Err("error.update.none".into());
        }
        // The person pressed it in the window, so the window comes back, and the screen says so at once: nothing is looked up
        // first. A version tried a day ago does not stop it.
        let live = Live::new(&self.0, Reopen::Window);
        live.stage(Phase::Installing);
        let shut_down = || {
            live.shutting_down.store(true, Ordering::Relaxed);
            self.0.app.shut_down(true);
        };
        match idle_install(
            || true,
            || live.reserve(Who::Owner),
            || live.prepare(),
            || live.confirm(Who::Owner),
            shut_down,
            || live.install(),
            || live.relaunch(),
        ) {
            Idle::Installed => Ok(()),
            Idle::Waited => {
                live.stage(Phase::None);
                Err("error.update.busy".into())
            }
            Idle::Failed => {
                live.stage(Phase::None);
                Err("error.update.failed".into())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::flow::fetch_succeeded;

    /// An app with nothing real behind it: it records what the screen would be told.
    #[cfg(windows)]
    #[derive(Default)]
    struct Fake {
        told: Mutex<Vec<Status>>,
        visible: AtomicBool,
        quit_called: AtomicBool,
    }

    #[cfg(windows)]
    impl App for Fake {
        fn previews(&self) -> bool {
            false
        }
        fn window_visible(&self) -> bool {
            self.visible.load(Ordering::SeqCst)
        }
        fn close_engine(&self, _: Who) -> Option<Box<dyn Any + Send>> {
            None
        }
        fn shut_down(&self, _: bool) {}
        fn quit(&self) -> std::sync::mpsc::Receiver<()> {
            self.quit_called.store(true, Ordering::SeqCst);
            std::sync::mpsc::channel().1
        }
        fn emit(&self, status: Status) {
            lock(&self.told).push(status);
        }
    }

    #[cfg(windows)]
    fn updater(app: &Arc<Fake>) -> (Updater, tempfile::TempDir, tempfile::TempDir) {
        let (data, program) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let updater = Updater::new(app.clone(), "0.4.0", data.path().to_path_buf(), program.path()).unwrap();
        (updater, data, program)
    }

    #[cfg(windows)]
    #[test]
    fn invalid_public_staging_is_discarded_so_the_same_version_can_return() {
        let app = Arc::new(Fake::default());
        let (updater, data, _program) = updater(&app);
        let installer = data.path().join("stage").join("Faber-setup.exe");
        std::fs::create_dir(installer.parent().unwrap()).unwrap();
        std::fs::write(&installer, b"not an executable").unwrap();
        *lock(&updater.0.ready) = Some(Ready { installer: installer.clone(), version: "0.4.1".into(), signature: String::new() });
        let live = Live::new(&updater.0, Reopen::Window);
        assert!(live.prepare().is_err());
        assert!(!installer.exists());
        assert_eq!(updater.status().phase, Phase::None);
        assert!(lock(&updater.0.retry_prepare).is_none());
        assert!(newer_than_ready("0.4.1", lock(&updater.0.ready).as_ref()));
        assert!(!live.tried("0.4.1"));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn quit_waits_for_the_writer_without_blocking_its_runtime() {
        let (sent, flushed) = std::sync::mpsc::channel();
        let (finished, done) = std::sync::mpsc::channel();
        let wrote = Arc::new(AtomicBool::new(false));
        let writer = wrote.clone();
        tokio::spawn(async move {
            writer.store(true, Ordering::SeqCst);
            let _ = sent.send(());
        });
        finish_after_flush(
            move || flushed,
            move |_| {
                finished.send(wrote.load(Ordering::SeqCst)).unwrap();
            },
        );
        tokio::task::yield_now().await;
        for _ in 0..20 {
            if let Ok(wrote) = done.try_recv() {
                assert!(wrote, "the process ended before the writer flushed");
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("the writer must flush before the process ends");
    }

    #[tokio::test]
    async fn live_end_waits_for_quit_acknowledgement() {
        struct PendingQuit(Mutex<Option<std::sync::mpsc::Receiver<()>>>);
        impl App for PendingQuit {
            fn previews(&self) -> bool {
                false
            }
            fn window_visible(&self) -> bool {
                false
            }
            fn close_engine(&self, _: Who) -> Option<Box<dyn Any + Send>> {
                None
            }
            fn shut_down(&self, _: bool) {}
            fn quit(&self) -> std::sync::mpsc::Receiver<()> {
                lock(&self.0).take().unwrap()
            }
            fn emit(&self, _: Status) {}
        }
        let (ack, flushed) = std::sync::mpsc::channel();
        let data = tempfile::tempdir().unwrap();
        let app = Arc::new(PendingQuit(Mutex::new(Some(flushed))));
        let inner = Arc::new(Inner {
            app: app.clone(),
            current: semver::Version::new(1, 0, 0),
            data_dir: data.path().to_path_buf(),
            install_dir: OsString::new(),
            stage: Mutex::default(),
            ready: Mutex::default(),
            #[cfg(windows)]
            retry_prepare: Mutex::default(),
            previews: AtomicBool::default(),
            preferences: tokio::sync::Notify::new(),
            touched: AtomicBool::new(false),
            draft_dirty: AtomicBool::new(false),
            look: tokio::sync::Mutex::new(()),
        });
        let (finished, done) = std::sync::mpsc::channel();
        Live::new(&inner, Reopen::Window).end_with(move || finished.send(()).unwrap());
        assert!(matches!(done.recv_timeout(Duration::from_millis(100)), Err(std::sync::mpsc::RecvTimeoutError::Timeout)));
        ack.send(()).unwrap();
        done.recv_timeout(Duration::from_secs(1)).unwrap();

        for disconnected in [true, false] {
            let (ack, flushed) = std::sync::mpsc::channel();
            *lock(&app.0) = Some(flushed);
            let (finished, done) = std::sync::mpsc::channel();
            Live::new(&inner, Reopen::Window).end_with(move || finished.send(()).unwrap());
            if disconnected {
                drop(ack);
            } else {
                assert!(matches!(done.recv_timeout(Duration::from_millis(100)), Err(std::sync::mpsc::RecvTimeoutError::Timeout)));
            }
            done.recv_timeout(QUIT_GRACE + Duration::from_secs(2)).unwrap();
            let log = std::fs::read_to_string(data.path().join("update.log")).unwrap();
            assert!(log.contains("quit-not-flushed"));
            std::fs::remove_file(data.path().join("update.log")).unwrap();
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_failed_copy_starts_the_installed_helper_before_requesting_quit() {
        for fails in [false, true] {
            let app = Arc::new(Fake::default());
            let (updater, data, _program) = updater(&app);
            let live = Live::new(&updater.0, Reopen::Tray);
            let (sent, received) = std::sync::mpsc::channel();
            let direct = sent.clone();
            let host = app.clone();
            live.relaunch_with(
                || Err("the update helper could not start".into()),
                move || {
                    direct.send(!host.quit_called.load(Ordering::SeqCst)).unwrap();
                    if fails { Err("the installed helper could not start".into()) } else { Ok(()) }
                },
                move || sent.send(false).unwrap(),
            );
            assert!(received.recv_timeout(Duration::from_secs(2)).unwrap(), "the installed helper must start before quit");
            assert!(!received.recv_timeout(Duration::from_secs(2)).unwrap());
            assert!(app.quit_called.load(Ordering::SeqCst));
            let log = std::fs::read_to_string(data.path().join("update.log")).unwrap();
            assert!(log.contains("reopen-helper-failed the update helper could not start"));
            assert_eq!(log.contains("reopen-failed the installed helper could not start"), fails);
            assert!(!log.contains("reopened"), "starting the helper does not prove the app reopened");
        }
    }

    #[test]
    fn faber_comes_back_the_way_it_was_opened() {
        assert_eq!(Reopen::of(true), Reopen::Window, "a manual start has its window");
        assert_eq!(Reopen::of(false), Reopen::Tray, "the login start has none");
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
    fn a_waiting_update_is_only_superseded_by_a_newer_version() {
        let ready = Ready { version: "1.2.3".into(), installer: PathBuf::from("old"), signature: String::new() };
        assert!(newer_than_ready("1.2.4", Some(&ready)));
        assert!(!newer_than_ready("1.2.3", Some(&ready)));
        assert!(!newer_than_ready("1.2.2", Some(&ready)));
        assert!(!newer_than_ready("invalid", Some(&ready)));
        assert!(newer_than_ready("1.2.4", None));
    }

    #[cfg(windows)]
    #[test]
    fn an_updater_needs_a_version_and_a_folder_that_is_safe_to_install_into() {
        let app = Arc::new(Fake::default());
        let (data, program) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        assert!(Updater::new(app.clone(), "0.4.0", data.path().into(), program.path()).is_ok());
        assert!(Updater::new(app.clone(), "v0.4.0-preview.2", data.path().into(), program.path()).is_ok(), "a leading v is read");
        let bad = Updater::new(app.clone(), "not a version", data.path().into(), program.path());
        assert!(bad.is_err() && std::fs::read_to_string(data.path().join("update.log")).unwrap().contains("bad-version"));
        let inside = data.path().join("app");
        std::fs::create_dir_all(&inside).unwrap();
        assert!(Updater::new(app.clone(), "0.4.0", data.path().into(), &inside).is_err(), "never into the data folder");
        assert!(Updater::new(app.clone(), "0.4.0", data.path().into(), &data.path().join("missing")).is_err(), "not sure means no");
        assert!(std::fs::read_to_string(data.path().join("update.log")).unwrap().contains("no-safe-folder"));
    }

    #[cfg(windows)]
    #[tokio::test(flavor = "current_thread")]
    async fn the_button_reports_a_running_look_as_failed() {
        let app = Arc::new(Fake::default());
        let (updater, _data, _program) = updater(&app);
        let running = updater.0.look.try_lock().expect("the automatic look takes the lock");
        let button = tokio::spawn({
            let updater = updater.clone();
            async move { updater.check_now().await }
        });
        assert_eq!(button.await.unwrap(), Err("error.update.checkFailed".into()));
        drop(running);
        assert!(app.told.lock().unwrap().is_empty(), "a running look does not start another");
    }

    #[cfg(windows)]
    #[test]
    fn the_screen_is_told_each_phase_and_a_kept_update_shows_as_ready() {
        let app = Arc::new(Fake::default());
        let (updater, _data, _program) = updater(&app);
        assert_eq!(updater.status(), Status::default());
        updater.0.set_stage(Phase::Checking);
        assert_eq!(updater.status(), Status::of(Phase::Checking));
        updater.0.set_stage(Phase::None);
        *lock(&updater.0.ready) = Some(Ready { version: "0.4.1".into(), signature: String::new(), installer: PathBuf::from("x") });
        updater.0.announce();
        assert_eq!(updater.status(), Status::of(Phase::Ready), "no stage, but an update is kept");
        updater.0.set_stage(Phase::Installing);
        assert_eq!(updater.status(), Status::of(Phase::Installing), "the stage wins while it lasts");
        let told: Vec<_> = lock(&app.told).iter().map(|status| status.phase).collect();
        assert_eq!(told, [Phase::Checking, Phase::None, Phase::Ready, Phase::Installing]);
    }

    #[cfg(windows)]
    #[test]
    fn download_progress_is_shown_only_while_the_install_at_open_is_downloading() {
        let app = Arc::new(Fake::default());
        let (updater, _data, _program) = updater(&app);
        let percent = |n| Status { percent: Some(n), ..Status::of(Phase::Downloading) };
        updater.0.report(percent(10));
        assert!(lock(&app.told).is_empty() && updater.status() == Status::default(), "the periodic fetch downloads in silence");
        updater.0.set_stage(Phase::Downloading);
        updater.0.report(percent(42));
        assert_eq!(updater.status(), percent(42));
        assert_eq!(lock(&app.told).last(), Some(&percent(42)));
    }

    #[cfg(windows)]
    #[test]
    fn typing_and_a_dirty_draft_are_remembered_for_the_admission() {
        let app = Arc::new(Fake::default());
        let (updater, _data, _program) = updater(&app);
        let (touched, dirty) = (&updater.0.touched, &updater.0.draft_dirty);
        assert!(!touched.load(Ordering::SeqCst) && !dirty.load(Ordering::SeqCst));
        updater.input_seen();
        updater.draft_dirty(true);
        assert!(touched.load(Ordering::SeqCst) && dirty.load(Ordering::SeqCst));
        updater.draft_dirty(false);
        assert!(touched.load(Ordering::SeqCst) && !dirty.load(Ordering::SeqCst), "touching is for the whole session, a draft is not");
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn the_restart_button_without_a_kept_update_answers_none_and_touches_nothing() {
        let app = Arc::new(Fake::default());
        let (updater, _data, _program) = updater(&app);
        assert_eq!(updater.restart_now().await, Err("error.update.none".into()));
        assert!(lock(&app.told).is_empty(), "the screen was not told of an install that never began");
    }

    #[cfg(windows)]
    #[test]
    fn a_replaced_installer_goes_with_its_folder() {
        let folder = tempfile::tempdir().unwrap();
        let old = folder.path().join("old").join("Faber-setup.exe");
        std::fs::create_dir_all(old.parent().unwrap()).unwrap();
        std::fs::write(&old, b"MZ").unwrap();
        release::discard(&old);
        assert!(!old.exists() && !old.parent().unwrap().exists(), "the file and its own folder go");
        release::discard(&old);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn turning_off_previews_discards_the_staged_preview_and_wakes_the_checker() {
        let app = Arc::new(Fake::default());
        let (updater, data, _program) = updater(&app);
        let target = data.path().join("stage").join("setup.exe");
        std::fs::create_dir(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"fixture").unwrap();
        updater.update_previews(true);
        updater.0.preferences.notified().await;
        *lock(&updater.0.ready) = Some(Ready { version: "0.4.1-preview.1".into(), installer: target.clone(), signature: String::new() });
        updater.update_previews(false);
        assert!(!target.exists());
        assert_eq!(updater.status(), Status::default());
        assert!(tokio::time::timeout(Duration::from_millis(100), updater.0.preferences.notified()).await.is_ok());
    }
}
