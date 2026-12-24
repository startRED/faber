//! The install itself, on Windows: Faber hands it to a copy of itself and ends.
//!
//! The updater plugin's own `install` starts the installer and only then ends Faber. The installer's first step closes every
//! running `faber.exe`, so it met a Faber still closing, could not close it, and gave up without a word: nothing was
//! installed and nothing opened again (2026-10-30: two failed installs in `update.log`, each with Windows' Restart Manager
//! event 10006 "'Faber' could not be shut down" in the same second). Now Faber writes the installer it downloaded (the
//! plugin checked its signature) and a copy of its own program into a new temporary folder, starts that copy with
//! `--faber-update-install`, and ends. The copy (`finish`) waits until no process runs the installed `faber.exe`, runs the
//! installer into the same folder, and opens Faber again: the new version when the install worked, the same version when it
//! did not, with the reason left for the screen (`super::note_failed`). It never opens Faber under an installer that may
//! still run, nor ends one: a slow installer is waited for, and one that never ends leaves Faber closed until the person
//! opens it. The installer is silent (`/S`) in both modes.
//!
//! No shell runs: the installer is started directly. Its `/D=<folder>` must be last and unquoted (NSIS), so the line is
//! written as is; `install_dir_arg` already refused a folder with a quote in it.

use super::Reason;
use sha2::{Digest, Sha256};
use std::ffi::{OsStr, OsString};
use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

/// The first argument of the copy that finishes an install.
pub(crate) const FLAG: &str = "--faber-update-install";
/// The temporary folders of earlier installs start with this.
const FOLDER: &str = "faber-update-";
/// The copy's name in that folder.
const COPY: &str = "faber-update.exe";
/// How long the copy waits for Faber to end before leaving the installation alone.
const CLOSE_WAIT: Duration = Duration::from_secs(60);
/// An installer still running after this is slow: the log says so once, and the wait goes on.
const INSTALL_WAIT: Duration = Duration::from_secs(300);
/// Windows: start the process without a console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// The name the installed program is kept under, beside the copy, while the installer runs (`keep`).
const KEPT: &str = "faber-kept.exe";

/// Writes the installer and the copy, starts the copy, and returns. The caller ends the process right after.
/// `install_dir` is the installer's `/D=<folder>` argument (`install_dir_arg`).
pub(crate) fn start(bytes: &[u8], version: &str, install_dir: &OsString, data_dir: &Path, tray: bool) -> io::Result<()> {
    // A Windows program starts with "MZ"; anything else (an archive of an older format) is not run.
    if !bytes.starts_with(b"MZ") {
        return Err(io::Error::other("the update is not an installer"));
    }
    let folder = install_folder(install_dir).ok_or_else(|| io::Error::other("no install folder"))?;
    let exe = std::env::current_exe()?;
    let name = exe.file_name().ok_or_else(|| io::Error::other("no program name"))?;
    let temp = tempfile::Builder::new().prefix(&format!("{FOLDER}{}-", safe(version))).tempdir()?;
    let installer = temp.path().join("Faber-setup.exe");
    let mut file = OpenOptions::new().write(true).create_new(true).open(&installer)?;
    file.write_all(bytes).and_then(|()| file.sync_all())?;
    drop(file);
    let copy = temp.path().join(COPY);
    keep(&exe, &copy)?;
    Command::new(copy)
        .arg(FLAG)
        .arg(&installer)
        .arg(folder.join(name))
        .arg(data_dir)
        .arg(if tray { "tray" } else { "window" })
        .arg(faber_engine::hex(&Sha256::digest(bytes)))
        .arg(version)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()?;
    let _ = temp.keep();
    Ok(())
}

/// Recheck the authenticated download after handoff, holding the file against writes or replacement until execution.
fn checked_installer(path: &Path, expected: &OsStr) -> io::Result<File> {
    const FILE_SHARE_READ: u32 = 1;
    let mut file = OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(path)?;
    let mut hash = Sha256::new();
    let mut chunk = vec![0; 64 * 1024];
    loop {
        let read = file.read(&mut chunk)?;
        if read == 0 {
            break;
        }
        hash.update(&chunk[..read]);
    }
    if OsStr::new(&faber_engine::hex(&hash.finalize())) != expected {
        return Err(io::Error::other("installer changed after download"));
    }
    Ok(file)
}

/// Finish the install with the original download hash. Returns the exit code.
pub(crate) fn finish(args: &[OsString]) -> i32 {
    let [installer, exe, data, reopen, expected, version] = args else { return 1 };
    let (exe, data) = (PathBuf::from(exe), PathBuf::from(data));
    let closed = wait_until(CLOSE_WAIT, || is_free(&exe));
    let copy = std::env::current_exe().ok();
    let job = Job { installer: Path::new(installer), exe: &exe, data: &data, expected, version: &version.to_string_lossy() };
    let open = || {
        let mut again = Command::new(&exe);
        if reopen == "tray" {
            again.arg(crate::autostart::AUTOSTART_FLAG);
        }
        again.spawn().map(drop)
    };
    job.carry_out(closed, copy.as_deref(), |folder| run_installer(installer, folder, &data), open)
}

/// One install handed over by `start`.
struct Job<'a> {
    installer: &'a Path,
    exe: &'a Path,
    data: &'a Path,
    expected: &'a OsStr,
    version: &'a str,
}

impl Job<'_> {
    /// Installs when Faber has `closed`, leaves the outcome for the screen and opens Faber again, once and in every case but
    /// `Lost`. `copy` is this helper's own program, `run` runs the installer into a folder and `open` starts the installed
    /// Faber. When the old one is stuck, the single-instance guard hands the start to it and nothing opens: the outcome is
    /// on the disk for the next start.
    fn carry_out(
        &self,
        closed: bool,
        copy: Option<&Path>,
        run: impl FnOnce(&Path) -> Installed,
        open: impl FnOnce() -> io::Result<()>,
    ) -> i32 {
        let outcome = if closed {
            self.install(copy, run)
        } else {
            super::log(self.data, "install-wait", "Faber was still closing; the install was skipped");
            Installed::NotRun(Reason::Open)
        };
        match outcome {
            Installed::Done => super::forget_failed(self.data),
            Installed::NotRun(reason) => super::note_failed(self.data, self.version, reason),
            Installed::Failed | Installed::Lost => super::note_failed(self.data, self.version, Reason::Other),
        }
        if outcome == Installed::Lost {
            return 1;
        }
        if let Err(error) = open() {
            super::log(self.data, "relaunch-failed", &error.to_string());
            return 1;
        }
        0
    }

    fn install(&self, copy: Option<&Path>, run: impl FnOnce(&Path) -> Installed) -> Installed {
        let not_run = |stage: &str, detail: &str| {
            super::log(self.data, stage, detail);
            Installed::NotRun(Reason::Other)
        };
        let Some(folder) = super::install_dir_arg(self.exe, self.data).as_ref().and_then(install_folder) else {
            return not_run("install-failed", "install folder overlaps data or could not be resolved");
        };
        // A manual install can replace Faber while this helper waits. Keep that version in place.
        if !copy.is_some_and(|copy| same(self.exe, copy).unwrap_or(false)) {
            return not_run("install-skipped", "the installed program changed before handoff");
        }
        // The program is kept beside the installer, in the folder `start` made new for this install.
        let Some(here) = self.installer.parent() else {
            return not_run("install-failed", "no folder to keep Faber in");
        };
        match checked_installer(self.installer, self.expected) {
            Ok(_file) => install_or_put_back(self.exe, here, self.data, || run(&folder)),
            Err(error) => {
                super::log(self.data, "install-failed", &error.to_string());
                Installed::NotRun(Reason::of(&error))
            }
        }
    }
}

/// How the installer ended.
#[derive(Debug, PartialEq, Clone, Copy)]
enum Installed {
    Done,
    /// It ended with an error, which can leave the installed program broken, or it changed nothing.
    Failed,
    /// It did not start: nothing was touched.
    NotRun(Reason),
    /// Whether it still runs cannot be known: nothing is touched and Faber is not started under it.
    Lost,
}

fn run_installer(installer: &OsString, folder: &Path, data: &Path) -> Installed {
    let began = Instant::now();
    match Command::new(installer).raw_arg(installer_line(folder)).creation_flags(CREATE_NO_WINDOW).spawn() {
        Ok(mut child) => wait_for_installer(
            data,
            || Ok(child.try_wait()?.map(|status| status.code().unwrap_or(-1))),
            || began.elapsed(),
            std::thread::sleep,
        ),
        Err(error) => {
            super::log(data, "install-failed", &error.to_string());
            Installed::NotRun(Reason::of(&error))
        }
    }
}

/// Waits for the installer until it ends, however long it takes: Faber closed is what the person sees meanwhile, but a
/// Faber opened under it would be a program half written. `poll` gives its exit code once it has one.
fn wait_for_installer(
    data: &Path,
    mut poll: impl FnMut() -> io::Result<Option<i32>>,
    elapsed: impl Fn() -> Duration,
    mut pause: impl FnMut(Duration),
) -> Installed {
    let mut slow = false;
    loop {
        match poll() {
            Ok(Some(0)) => {
                super::log(data, "installed", &format!("in {} ms", elapsed().as_millis()));
                return Installed::Done;
            }
            Ok(Some(code)) => {
                super::log(data, "install-failed", &format!("installer exit code {code}"));
                return Installed::Failed;
            }
            Ok(None) => {}
            Err(error) => {
                super::log(data, "install-lost", &error.to_string());
                return Installed::Lost;
            }
        }
        if !slow && elapsed() >= INSTALL_WAIT {
            slow = true;
            super::log(data, "install-slow", "the installer still runs; Faber opens again when it ends");
        }
        pause(Duration::from_millis(if slow { 1000 } else { 100 }));
    }
}

/// Runs `install` only once the installed program is kept in `dir`, and puts it back when the install fails and left it
/// changed: an installer that ends with an error can leave `faber.exe` empty (2026-11-01: exit code 1, a 0-byte
/// `faber.exe`, and Faber could not open again until it was installed by hand). When it cannot be kept (most likely a full
/// disk) nothing is installed and the same version opens again. An installer that says it worked and left the very same
/// program, or none (an antivirus took it away), failed too: an update is never the version that runs.
fn install_or_put_back(exe: &Path, dir: &Path, data: &Path, install: impl FnOnce() -> Installed) -> Installed {
    let kept = dir.join(KEPT);
    if let Err(error) = keep(exe, &kept) {
        super::log(data, "install-failed", &format!("Faber could not be kept before the install: {error}"));
        return Installed::NotRun(Reason::of(&error));
    }
    let mut installed = install();
    if installed == Installed::Done && same(exe, &kept).unwrap_or_else(|_| !exe.is_file()) {
        super::log(data, "install-failed", "the installer said it worked and left the same program or none");
        installed = Installed::Failed;
    }
    // This build is one program, so a changed one goes back whole: nothing beside it can be of another version.
    if installed == Installed::Failed && !same(exe, &kept).unwrap_or(false) {
        match put_back(exe, &kept) {
            Ok(()) => super::log(data, "install-undone", "the failed install was undone; the same version opens"),
            Err(error) => super::log(data, "put-back-failed", &error.to_string()),
        }
    }
    installed
}

/// Copies `exe` to the new file `kept` (nothing already there is written through) and checks the copy.
/// A copy that could not be finished (a full disk) is removed; someone else's file under that name is left as it is.
fn keep(exe: &Path, kept: &Path) -> std::io::Result<()> {
    copy_new(exe, kept)?;
    let checked = same(exe, kept).and_then(|same| if same { Ok(()) } else { Err(std::io::Error::other("the kept copy differs")) });
    if checked.is_err() {
        let _ = std::fs::remove_file(kept);
    }
    checked
}

/// Copies `from` to the new file `to`. A copy cut short is removed; a file already at `to` is never touched.
fn copy_new(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut target = std::fs::OpenOptions::new().write(true).create_new(true).open(to)?;
    let written = std::fs::File::open(from).and_then(|mut source| std::io::copy(&mut source, &mut target)).and_then(|_| target.sync_all());
    if written.is_err() {
        drop(target);
        let _ = std::fs::remove_file(to);
    }
    written
}

/// Puts `kept` back at `exe` whole or not at all: it is written beside it under another name, checked, and only then
/// renamed over it, so an error (a full disk) never leaves a half-written program. Its folder is made again if the
/// installer removed it.
fn put_back(exe: &Path, kept: &Path) -> std::io::Result<()> {
    let folder = exe.parent().ok_or_else(|| std::io::Error::other("no folder for the program"))?;
    std::fs::create_dir_all(folder)?;
    let staged = exe.with_extension("exe.faber-put-back");
    let _ = std::fs::remove_file(&staged);
    let written = copy_new(kept, &staged).and_then(|()| {
        if same(kept, &staged)? { Ok(()) } else { Err(std::io::Error::other("the program put back differs from the kept one")) }
    });
    let renamed = written.and_then(|()| std::fs::rename(&staged, exe));
    if renamed.is_err() {
        let _ = std::fs::remove_file(&staged);
    }
    renamed
}

/// Whether two files hold the same bytes, read in pieces so the program is never held in memory whole.
fn same(a: &Path, b: &Path) -> std::io::Result<bool> {
    use std::io::Read;
    let (mut a, mut b) = (std::fs::File::open(a)?, std::fs::File::open(b)?);
    if a.metadata()?.len() != b.metadata()?.len() {
        return Ok(false);
    }
    let (mut x, mut y) = (vec![0u8; 1 << 16], vec![0u8; 1 << 16]);
    loop {
        let n = a.read(&mut x)?;
        if n == 0 {
            return Ok(true);
        }
        b.read_exact(&mut y[..n])?;
        if x[..n] != y[..n] {
            return Ok(false);
        }
    }
}

/// Removes the folders earlier installs left in the temporary folder. A folder whose copy still runs is an install under
/// way (Faber opened while it waits): it is left whole, so its installer is not taken from under it.
pub(crate) fn sweep() {
    sweep_in(&std::env::temp_dir());
}

fn sweep_in(temp: &Path) {
    for entry in std::fs::read_dir(temp).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(FOLDER) && is_free(&entry.path().join(COPY)) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// The folder in `/D=<folder>`.
fn install_folder(arg: &OsString) -> Option<PathBuf> {
    arg.to_str()?.strip_prefix("/D=").filter(|dir| !dir.is_empty()).map(PathBuf::from)
}

/// The installer's command line: a silent update into `folder`, with `/D=` last and unquoted, as NSIS wants.
fn installer_line(folder: &Path) -> String {
    format!("/S /UPDATE /D={}", folder.display())
}

/// A version as a folder name: only letters, digits, dots and dashes.
fn safe(version: &str) -> String {
    version.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect()
}

/// No process runs `exe`: Windows refuses to open a running program for writing, as a file in use. Any other refusal (no
/// permission, no file) says nothing of a running one, and waiting would not change it. Nothing is written.
fn is_free(exe: &Path) -> bool {
    const ERROR_SHARING_VIOLATION: i32 = 32;
    OpenOptions::new().write(true).open(exe).err().is_none_or(|error| error.raw_os_error() != Some(ERROR_SHARING_VIOLATION))
}

fn wait_until(limit: Duration, mut done: impl FnMut() -> bool) -> bool {
    let began = Instant::now();
    loop {
        if done() {
            return true;
        }
        if began.elapsed() >= limit {
            return false;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(test)]
mod tests {
    use super::{COPY, INSTALL_WAIT, Installed, Job, KEPT, install_folder, install_or_put_back, installer_line, is_free, safe, sweep_in};
    use super::{wait_for_installer, wait_until};
    use crate::update::{Reason, read_failed};
    use sha2::{Digest, Sha256};
    use std::cell::Cell;
    use std::ffi::OsString;
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    #[test]
    fn the_installer_lands_in_the_same_folder_with_d_last_and_unquoted() {
        let folder = install_folder(&OsString::from(r"/D=E:\Program Files\Faber")).unwrap();
        assert_eq!(folder, PathBuf::from(r"E:\Program Files\Faber"));
        assert_eq!(installer_line(&folder), r"/S /UPDATE /D=E:\Program Files\Faber", "nothing shows");
        assert_eq!(install_folder(&OsString::from("/D=")), None);
        assert_eq!(install_folder(&OsString::from(r"E:\Apps\Faber")), None, "only the installer argument is read");
    }

    /// An installed `faber.exe`, a data folder, and the copy's own folder where it is kept.
    fn installed() -> (tempfile::TempDir, PathBuf, PathBuf, PathBuf) {
        let root = tempfile::tempdir().unwrap();
        let (app, data, here) = (root.path().join("Faber"), root.path().join("data"), root.path().join("faber-update-1"));
        for dir in [&app, &data, &here] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::fs::write(app.join("faber.exe"), b"MZ old program").unwrap();
        (root, app.join("faber.exe"), data, here)
    }

    fn log(data: &Path) -> String {
        std::fs::read_to_string(data.join("update.log")).unwrap_or_default()
    }

    #[test]
    fn a_failed_install_that_emptied_faber_puts_the_old_program_back() {
        let (_root, exe, data, here) = installed();
        let installed = install_or_put_back(&exe, &here, &data, || {
            // 2026-11-01: the installer ended with code 1 and left `faber.exe` with no bytes.
            std::fs::write(&exe, b"").unwrap();
            Installed::Failed
        });
        assert_eq!(installed, Installed::Failed);
        assert_eq!(std::fs::read(&exe).unwrap(), b"MZ old program", "Faber opens again on the same version");
        assert!(log(&data).contains("install-undone"));
        assert!(!exe.with_extension("exe.faber-put-back").exists(), "nothing is left beside the program");
    }

    #[test]
    fn a_failed_install_that_removed_the_folder_gets_it_back() {
        let (_root, exe, data, here) = installed();
        install_or_put_back(&exe, &here, &data, || {
            std::fs::remove_dir_all(exe.parent().unwrap()).unwrap();
            Installed::Failed
        });
        assert_eq!(std::fs::read(&exe).unwrap(), b"MZ old program");
    }

    #[test]
    fn a_failed_install_that_touched_nothing_puts_nothing_back() {
        let (_root, exe, data, here) = installed();
        assert_eq!(install_or_put_back(&exe, &here, &data, || Installed::Failed), Installed::Failed);
        assert_eq!(std::fs::read(&exe).unwrap(), b"MZ old program");
        assert!(!log(&data).contains("install-undone"));
    }

    #[test]
    fn a_finished_or_running_install_is_never_undone() {
        for outcome in [Installed::Done, Installed::Lost] {
            let (_root, exe, data, here) = installed();
            install_or_put_back(&exe, &here, &data, || {
                std::fs::write(&exe, b"MZ new program").unwrap();
                outcome
            });
            assert_eq!(std::fs::read(&exe).unwrap(), b"MZ new program", "{outcome:?}");
        }
    }

    #[test]
    fn the_installer_never_runs_when_faber_cannot_be_kept_first() {
        let (_root, exe, data, here) = installed();
        // Something already holds the name the copy is kept under: nothing is written through it.
        std::fs::write(here.join(KEPT), b"planted").unwrap();
        let mut ran = false;
        let installed = install_or_put_back(&exe, &here, &data, || {
            ran = true;
            Installed::Done
        });
        assert_eq!(installed, Installed::NotRun(Reason::Other));
        assert!(!ran, "no installer runs without a way back");
        assert_eq!(std::fs::read(here.join(KEPT)).unwrap(), b"planted");
        assert!(log(&data).contains("could not be kept"));
    }

    #[test]
    fn the_download_is_rechecked_and_cannot_be_changed_while_held() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("Faber-setup.exe");
        let bytes = b"MZ signed download";
        let expected = OsString::from(faber_engine::hex(&Sha256::digest(bytes)));
        std::fs::write(&path, bytes).unwrap();
        let held = super::checked_installer(&path, &expected).unwrap();
        assert!(std::fs::write(&path, b"MZ replaced download").is_err());
        drop(held);
        std::fs::write(&path, b"MZ replaced download").unwrap();
        assert!(super::checked_installer(&path, &expected).is_err());
    }

    #[test]
    fn a_version_cannot_leave_its_temporary_folder() {
        assert_eq!(safe("0.3.18-preview.19"), "0.3.18-preview.19");
        assert_eq!(safe(r"..\..\x"), ".._.._x");
    }

    #[test]
    fn a_program_that_runs_is_not_free_and_a_missing_one_is() {
        let running = std::env::current_exe().unwrap();
        assert!(!is_free(&running), "Windows refuses to open the running test program for writing");
        assert!(is_free(Path::new(r"C:\no\such\faber.exe")));
        // Refused for another reason than being in use (here read-only): waiting would not change it.
        let (_root, exe, ..) = installed();
        let mut permissions = std::fs::metadata(&exe).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&exe, permissions).unwrap();
        assert!(is_free(&exe), "a program that cannot be written does not run");
    }

    const NEXT: &str = "9.0.1";

    /// The whole helper with a stand-in for the installer: its exit code, how often it ran and how often Faber opened.
    fn carried(
        change: impl FnOnce(&Path),
        closed: bool,
        run: impl FnOnce(&Path) -> Installed,
    ) -> (tempfile::TempDir, i32, u32, u32, Option<Reason>) {
        let (root, exe, data, here) = installed();
        let (installer, copy) = (here.join("Faber-setup.exe"), here.join(COPY));
        std::fs::write(&installer, b"MZ setup").unwrap();
        std::fs::copy(&exe, &copy).unwrap();
        change(&exe);
        let expected = OsString::from(faber_engine::hex(&Sha256::digest(b"MZ setup")));
        let (ran, opened) = (Cell::new(0), Cell::new(0));
        let job = Job { installer: &installer, exe: &exe, data: &data, expected: &expected, version: NEXT };
        let code = job.carry_out(
            closed,
            Some(&copy),
            |_| {
                ran.set(ran.get() + 1);
                run(&exe)
            },
            || {
                opened.set(opened.get() + 1);
                Ok(())
            },
        );
        let failed = read_failed(&data);
        assert!(failed.as_ref().is_none_or(|failed| failed.version == NEXT));
        (root, code, ran.get(), opened.get(), failed.map(|failed| failed.reason))
    }

    #[test]
    fn an_install_that_was_skipped_opens_faber_again_once_and_says_so() {
        let (_root, code, ran, opened, failed) = carried(|exe| std::fs::write(exe, b"MZ by hand").unwrap(), true, |_| Installed::Done);
        assert_eq!((code, ran, opened, failed), (0, 0, 1, Some(Reason::Other)), "the program changed before the handoff");
    }

    #[test]
    fn a_folder_that_cannot_be_resolved_opens_faber_again_once_and_says_so() {
        let gone = |exe: &Path| std::fs::remove_dir_all(exe.parent().unwrap()).unwrap();
        let (_root, code, ran, opened, failed) = carried(gone, true, |_| Installed::Done);
        assert_eq!((code, ran, opened, failed), (0, 0, 1, Some(Reason::Other)));
    }

    #[test]
    fn a_faber_that_never_closed_is_asked_to_open_again_and_the_reason_is_kept() {
        let (_root, code, ran, opened, failed) = carried(|_| {}, false, |_| Installed::Done);
        assert_eq!((code, ran, opened, failed), (0, 0, 1, Some(Reason::Open)));
    }

    #[test]
    fn a_failed_install_says_so_and_a_later_good_one_takes_it_back() {
        let (root, code, ran, opened, failed) = carried(|_| {}, true, |_| Installed::Failed);
        assert_eq!((code, ran, opened, failed), (0, 1, 1, Some(Reason::Other)));
        let (_root, _, _, opened, failed) = carried(
            |exe| {
                let data = exe.parent().unwrap().with_file_name("data");
                std::fs::copy(root.path().join("data/update-failed"), data.join("update-failed")).unwrap();
            },
            true,
            |exe| {
                std::fs::write(exe, b"MZ new program").unwrap();
                Installed::Done
            },
        );
        assert_eq!((opened, failed), (1, None));
    }

    #[test]
    fn an_install_that_worked_but_left_the_same_program_is_a_failure() {
        let (_root, _, ran, opened, failed) = carried(|_| {}, true, |_| Installed::Done);
        assert_eq!((ran, opened, failed), (1, 1, Some(Reason::Other)), "it still is the old version");
    }

    #[test]
    fn an_install_that_worked_but_left_no_program_gets_the_old_one_back_and_opens_it() {
        let (root, _, ran, opened, failed) = carried(
            |_| {},
            true,
            |exe| {
                std::fs::remove_file(exe).unwrap();
                Installed::Done
            },
        );
        assert_eq!((ran, opened, failed), (1, 1, Some(Reason::Other)), "an antivirus can take the new program away at once");
        assert_eq!(std::fs::read(root.path().join("Faber/faber.exe")).unwrap(), b"MZ old program");
    }

    #[test]
    fn faber_never_opens_under_an_installer_that_may_still_run() {
        let (_root, code, ran, opened, failed) = carried(|_| {}, true, |_| Installed::Lost);
        assert_eq!((code, ran, opened, failed), (1, 1, 0, Some(Reason::Other)));
    }

    /// An installer that ends with `code` well after `INSTALL_WAIT`, on a clock that only the pauses move.
    fn slow_installer(data: &Path, code: i32) -> Installed {
        let clock = Cell::new(Duration::ZERO);
        let poll = || Ok((clock.get() > INSTALL_WAIT * 3).then_some(code));
        wait_for_installer(data, poll, || clock.get(), |pause| clock.set(clock.get() + pause))
    }

    #[test]
    fn a_slow_installer_that_ends_well_opens_the_new_faber() {
        let (root, _, _, opened, failed) = carried(
            |_| {},
            true,
            |exe| {
                let ended = slow_installer(&exe.parent().unwrap().with_file_name("data"), 0);
                std::fs::write(exe, b"MZ new program").unwrap();
                ended
            },
        );
        assert_eq!((opened, failed), (1, None));
        assert_eq!(std::fs::read(root.path().join("Faber/faber.exe")).unwrap(), b"MZ new program");
        assert_eq!(log(&root.path().join("data")).matches("install-slow").count(), 1, "said once");
    }

    #[test]
    fn a_slow_installer_that_fails_gets_the_old_program_back_and_opens_it() {
        let (root, _, _, opened, failed) = carried(
            |_| {},
            true,
            |exe| {
                std::fs::write(exe, b"").unwrap();
                slow_installer(&exe.parent().unwrap().with_file_name("data"), 1)
            },
        );
        assert_eq!((opened, failed), (1, Some(Reason::Other)));
        assert_eq!(std::fs::read(root.path().join("Faber/faber.exe")).unwrap(), b"MZ old program");
    }

    #[test]
    fn an_installer_whose_end_cannot_be_read_is_not_waited_for_for_ever() {
        let (_root, _, data, _) = installed();
        let lost = || Err(std::io::Error::other("no handle"));
        assert_eq!(wait_for_installer(&data, lost, || Duration::ZERO, |_| panic!("nothing to wait for")), Installed::Lost);
    }

    #[test]
    fn the_wait_ends_when_the_program_is_free_or_the_limit_passes() {
        let mut calls = 0;
        assert!(wait_until(Duration::from_secs(5), || {
            calls += 1;
            calls == 3
        }));
        assert!(!wait_until(Duration::from_millis(150), || false));
    }

    #[test]
    fn the_sweep_removes_only_finished_install_folders() {
        let temp = tempfile::tempdir().unwrap();
        let done = temp.path().join("faber-update-0.3.18-1");
        std::fs::create_dir_all(&done).unwrap();
        std::fs::write(done.join(COPY), b"MZ").unwrap();
        std::fs::write(done.join("Faber-setup.exe"), b"MZ").unwrap();
        let other = temp.path().join("something-else");
        std::fs::create_dir_all(&other).unwrap();
        sweep_in(temp.path());
        assert!(!done.exists(), "a copy that no longer runs: the folder goes");
        assert!(other.exists(), "nothing else in the temporary folder is touched");
    }
}
