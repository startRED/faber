//! A long test run the AI started in its own shell (task 455): its whole output goes to `.faber/verify/<millis>-run.log`
//! in the conversation's folder, where the AI may read it, and the AI gets the run's short form instead
//! ([`output::summary`]). Nothing here starts a process; the CLI ran the command, and its driver hands the output over.

use super::run::{Log, MAX_LOG};
use crate::project::proof::output;
use std::io;
use std::path::Path;

/// The short form of a test run whose `stdout` and `stderr` the AI's own shell returned, after its whole output was saved
/// to a log in `folder`. `None` leaves the output as it was: the run is not one to shorten (see [`output::summary`]), or
/// its log could not be written whole, since the short form must never point at a log that is not there. A name already
/// taken (another run that ended in the same millisecond, or a link) is left alone and the next number is tried.
pub fn shorten(command: &str, stdout: &str, stderr: &str, exit: Option<i32>, folder: &Path, millis: u64) -> Option<String> {
    let whole = match (stdout.is_empty(), stderr.is_empty()) {
        (_, true) => stdout.to_string(),
        (true, false) => stderr.to_string(),
        (false, false) => format!("{}\n{stderr}", stdout.trim_end_matches('\n')),
    };
    save(command, &whole, exit, folder, millis, MAX_LOG)
}

/// [`shorten`] with a log that may take at most `limit` bytes.
fn save(command: &str, whole: &str, exit: Option<i32>, folder: &Path, millis: u64, limit: u64) -> Option<String> {
    let root = folder.to_string_lossy();
    for n in millis..millis.saturating_add(1000) {
        let name = format!("{n}-run.log");
        // The short form names its log by its whole path, since the shell may have moved to another folder since; it is
        // made again for each name tried, and a taken name is rare.
        let path = folder.join(".faber").join("verify").join(&name);
        let text = output::summary(command, whole, exit, &root, &path.to_string_lossy())?;
        match Log::create(folder, &name) {
            Ok((log, _)) => {
                let mut log = log.limit(limit);
                log.write(whole.as_bytes());
                log.flush();
                return log.whole().then_some(text);
            }
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => return None,
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> String {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/check-output").join(name);
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    /// How the short form names run log `n` in `folder`: by its whole path.
    fn named(folder: &Path, n: u64) -> String {
        folder.join(".faber").join("verify").join(format!("{n}-run.log")).display().to_string()
    }

    #[test]
    fn a_long_test_run_is_saved_whole_and_the_ai_reads_its_short_form() {
        let dir = tempfile::tempdir().unwrap();
        let output = fixture("cargo-run-fail.txt");
        // Cargo prints its build lines on stderr and the tests on stdout.
        let (stderr, stdout) = output.split_at(output.find("running 63 tests").unwrap());
        let text = shorten("cargo test", stdout, stderr, Some(101), dir.path(), 7).unwrap();
        assert!(text.starts_with("cargo test failed (exit 101): 60 passed, 2 failed, 1 ignored"), "{text}");
        assert!(text.ends_with(&format!("all of it is in {}.", named(dir.path(), 7))), "{text}");
        let saved = std::fs::read_to_string(dir.path().join(".faber/verify/7-run.log")).unwrap();
        assert_eq!(saved, format!("{}\n{stderr}", stdout.trim_end_matches('\n')), "both streams are kept whole");
        assert_eq!(std::fs::read_to_string(dir.path().join(".faber/verify/.gitignore")).unwrap(), "*\n");
    }

    #[test]
    fn a_link_left_under_a_log_s_name_is_never_written_through() {
        let (outside, project) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let target = outside.path().join("kept.txt");
        std::fs::write(&target, "the person's file").unwrap();
        let dir = project.path().join(".faber/verify");
        std::fs::create_dir_all(&dir).unwrap();
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&target, dir.join("7-run.log")).is_ok();
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&target, dir.join("7-run.log")).is_ok();
        if !linked {
            return; // Windows without the right to make links: nothing could have left one either.
        }
        let (mut log, path) = Log::open(project.path(), "7-run.log");
        assert_eq!(path, None, "a check's log is not opened through a link");
        log.write(b"overwritten");
        log.flush();
        let text = shorten("cargo test", &fixture("cargo-run-pass.txt"), "", Some(0), project.path(), 7).unwrap();
        assert!(text.ends_with(&format!("{}.", named(project.path(), 8))), "{text}");
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "the person's file");
    }

    #[test]
    fn two_runs_ending_in_the_same_millisecond_keep_two_logs() {
        let dir = tempfile::tempdir().unwrap();
        let (pass, fail) = (fixture("cargo-run-pass.txt"), fixture("cargo-run-fail.txt"));
        let first = shorten("cargo test", &pass, "", Some(0), dir.path(), 7).unwrap();
        let second = shorten("cargo test", &fail, "", Some(101), dir.path(), 7).unwrap();
        let ends = |text: &str, n| text.ends_with(&format!("{}.", named(dir.path(), n)));
        assert!(ends(&first, 7) && ends(&second, 8), "{first}\n{second}");
        let read = |n| std::fs::read_to_string(dir.path().join(format!(".faber/verify/{n}-run.log"))).unwrap();
        assert_eq!((read(7), read(8)), (pass, fail));
    }

    #[test]
    fn a_link_left_as_the_folder_s_git_ignore_is_never_written_through() {
        let (outside, project) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let dir = project.path().join(".faber/verify");
        std::fs::create_dir_all(&dir).unwrap();
        let target = outside.path().join("absent.txt");
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_file(&target, dir.join(".gitignore")).is_ok();
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(&target, dir.join(".gitignore")).is_ok();
        if !linked {
            return; // Windows without the right to make links: nothing could have left one either.
        }
        assert!(Log::open(project.path(), "1-full.log").1.is_some());
        assert!(!target.exists(), "the link's target was not created");
    }

    #[test]
    fn another_writer_s_log_under_the_same_name_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        let theirs = dir.path().join(".faber/verify/7-run.log");
        std::fs::create_dir_all(theirs.parent().unwrap()).unwrap();
        std::fs::write(&theirs, "another run").unwrap();
        assert_eq!(Log::create(dir.path(), "7-run.log").err().map(|e| e.kind()), Some(io::ErrorKind::AlreadyExists));
        let text = shorten("cargo test", &fixture("cargo-run-pass.txt"), "", Some(0), dir.path(), 7).unwrap();
        assert!(text.ends_with(&format!("{}.", named(dir.path(), 8))), "{text}");
        assert_eq!(std::fs::read_to_string(&theirs).unwrap(), "another run");
    }

    #[test]
    fn a_log_cut_at_its_limit_gives_no_short_form() {
        let dir = tempfile::tempdir().unwrap();
        let output = fixture("cargo-run-pass.txt");
        assert_eq!(save("cargo test", &output, Some(0), dir.path(), 7, 100), None);
        assert!(std::fs::read_to_string(dir.path().join(".faber/verify/7-run.log")).unwrap().contains("the log stops here"));
        assert!(save("cargo test", &output, Some(0), dir.path(), 9, output.len() as u64).is_some(), "exactly its size is whole");
    }

    #[test]
    fn a_run_that_passes_through_writes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(shorten("go test ./...", &fixture("go-fail.txt"), "", Some(1), dir.path(), 7), None, "short");
        assert_eq!(shorten("cargo build", &fixture("cargo-run-fail.txt"), "", Some(101), dir.path(), 8), None, "not a test command");
        assert!(!dir.path().join(".faber").exists());
    }

    #[test]
    fn no_log_no_short_form() {
        let elsewhere = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let linked = std::os::windows::fs::symlink_dir(elsewhere.path(), project.path().join(".faber")).is_ok();
        #[cfg(unix)]
        let linked = std::os::unix::fs::symlink(elsewhere.path(), project.path().join(".faber")).is_ok();
        if linked {
            assert_eq!(shorten("cargo test", &fixture("cargo-run-pass.txt"), "", Some(0), project.path(), 7), None);
            assert!(std::fs::read_dir(elsewhere.path()).unwrap().next().is_none());
        }
    }

    #[test]
    fn run_logs_and_check_logs_each_keep_their_own_last_twenty() {
        let dir = tempfile::tempdir().unwrap();
        Log::open(dir.path(), "1-full.log").0.flush();
        let output = fixture("cargo-run-pass.txt");
        for n in 100..125 {
            assert!(shorten("cargo test", &output, "", Some(0), dir.path(), n).is_some());
        }
        let folder = dir.path().join(".faber/verify");
        let runs =
            std::fs::read_dir(&folder).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().ends_with("-run.log")).count();
        assert_eq!(runs, super::super::KEPT_LOGS);
        assert!(folder.join("1-full.log").is_file(), "a check's log is not pushed out by test runs");
        assert!(!folder.join("100-run.log").exists() && folder.join("124-run.log").is_file());
    }
}
