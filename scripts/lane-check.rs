//! `cargo t`'s own lane check (testkit/src/lanes.rs), compiled by itself in a second and reused by `cargo.mjs`: a lane
//! whose claim is missing or overlaps another's hears it before the run waits for a build folder, not minutes later.
//! Prints one problem per line; the runner still checks the claim itself.
#![allow(dead_code)]

#[path = "../testkit/src/lanes.rs"]
mod lanes;

use std::{path::Path, process::Command};

fn git(args: &[&str]) -> Option<String> {
    let mut command = Command::new("git");
    command.args(["-c", "core.quotepath=false"]).args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let output = command.output().ok().filter(|o| o.status.success())?;
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn main() {
    // What this cannot read is left to the runner.
    let (Some(list), Some(status)) = (git(&["worktree", "list", "--porcelain"]), git(&["status", "--porcelain", "-uall"])) else { return };
    for problem in lanes::check(Path::new("."), &list, &lanes::changed_paths(&status)) {
        println!("FAIL  lane    {problem}");
    }
}
