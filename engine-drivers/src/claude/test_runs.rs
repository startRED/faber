//! Faber's own hook on the AI's shell commands (task 455). A long test run that passed reaches the AI as its runner, tally
//! and the path of the whole output ([`crate::verify::shorten`]) instead of every line it printed.
//!
//! The hook is a callback of the driver's own, registered with the stream-json `initialize` request and answered as a
//! `hook_callback` control request: never a command, never a settings file. Guarded modes keep `"disableAllHooks": true`,
//! which turns off the person's and the project's hooks and not this one.
//!
//! Only a result that came back without an error is read. A command that exits with an error fires `PostToolUseFailure`,
//! whose answer may only add context, so a failing run keeps its whole output; with exit 0 assumed,
//! [`crate::project::proof::output::summary`] passes through any output that shows a failure.

use crate::helper::Helper;
use crate::model::Area;
use serde_json::{Value, json};
use std::path::Path;

/// The id of Faber's one callback.
pub(super) const CALLBACK: &str = "faber-test-runs";

/// The id of the `initialize` request that registers it. Its answer (the CLI's commands, models and account) is read by
/// nobody.
pub(super) const REGISTER: &str = "faber-hooks";

/// Whether a launch registers the hook: a project's own sessions (its agent, a helper, a reviewer), which have a shell.
/// Never Chat, a side question or a quick question on the side, which run no command.
pub(super) fn wanted(launch: &super::ClaudeLaunch) -> bool {
    launch.area == Area::Project && launch.instructions.is_none() && launch.helper != Helper::Aside
}

/// The shell tools whose results the hook reads.
const SHELLS: &str = "Bash|PowerShell";

/// The request that registers the hook: after Bash or PowerShell, and nothing else.
pub(super) fn initialize(id: &str) -> Value {
    json!({ "type": "control_request", "request_id": id, "request": { "subtype": "initialize",
        "hooks": { "PostToolUse": [{ "matcher": SHELLS, "hookCallbackIds": [CALLBACK] }] } } })
}

/// The answer to a `hook_callback` request: the result with the short form in place of its output, or an empty answer
/// that leaves it as it was. The whole output is saved under `folder`, the conversation's own working folder.
pub(super) fn answer(request: &Value, folder: &Path, millis: u64) -> Value {
    shortened(request, folder, millis).map_or_else(
        || json!({}),
        |output| json!({ "hookSpecificOutput": { "hookEventName": "PostToolUse", "updatedToolOutput": output } }),
    )
}

fn shortened(request: &Value, folder: &Path, millis: u64) -> Option<Value> {
    let input = &request["input"];
    if request["callback_id"] != CALLBACK || input["hook_event_name"] != "PostToolUse" {
        return None;
    }
    if !matches!(input["tool_name"].as_str(), Some("Bash" | "PowerShell")) {
        return None;
    }
    let result = &input["tool_response"];
    // A finished run in the foreground only: an interrupted or timed-out one, one left running in the background, an
    // image, or one whose exit code the tool read as something other than an error (`returnCodeInterpretation`, as
    // for grep) keeps its output.
    let plain = result.is_object()
        && result["interrupted"] != true
        && result["isImage"] != true
        && result["backgroundTaskId"].is_null()
        && result["returnCodeInterpretation"].is_null();
    let (Some(stdout), Some(command)) = (result["stdout"].as_str(), input["tool_input"]["command"].as_str()) else { return None };
    if !plain {
        return None;
    }
    // Bash's `stdout` holds the command's two streams, interleaved; its `stderr` holds the tool's own notices (a reset of
    // the shell's folder), which are not the run's and reach the agent as they were.
    let text = crate::verify::shorten(command, stdout, "", Some(0), folder, millis)?;
    let mut output = result.clone();
    output["stdout"] = text.into();
    Some(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> String {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/check-output").join(name);
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    /// A `hook_callback` request as Claude Code sends it after a shell command.
    fn callback(tool: &str, command: &str, response: Value) -> Value {
        json!({ "subtype": "hook_callback", "callback_id": CALLBACK, "tool_use_id": "toolu_1", "input": {
            "session_id": "s", "cwd": "C:\\elsewhere", "hook_event_name": "PostToolUse", "tool_name": tool,
            "tool_input": { "command": command, "description": "Run the tests" }, "tool_use_id": "toolu_1",
            "tool_response": response } })
    }

    /// What Bash itself adds in `stderr`; the command's own two streams are both in `stdout`.
    const NOTICE: &str = r"Shell cwd was reset to C:\project";

    fn ran(stdout: &str) -> Value {
        json!({ "stdout": stdout, "stderr": NOTICE, "interrupted": false, "isImage": false, "noOutputExpected": false })
    }

    #[test]
    fn the_hook_is_registered_after_shell_commands_only() {
        let request = initialize("faber-hooks");
        assert_eq!(request["request"]["subtype"], "initialize");
        assert_eq!(
            request["request"]["hooks"],
            json!({ "PostToolUse": [{ "matcher": "Bash|PowerShell", "hookCallbackIds": [CALLBACK] }] })
        );
    }

    #[test]
    fn a_long_passing_run_reaches_the_ai_as_its_tally_and_the_log() {
        let dir = tempfile::tempdir().unwrap();
        let output = fixture("cargo-run-pass.txt");
        for tool in ["Bash", "PowerShell"] {
            let answer = answer(&callback(tool, "cargo test", ran(&output)), dir.path(), 5);
            let replaced = &answer["hookSpecificOutput"];
            assert_eq!(replaced["hookEventName"], "PostToolUse");
            let stdout = replaced["updatedToolOutput"]["stdout"].as_str().unwrap();
            assert!(stdout.starts_with("cargo test passed: 62 passed, 0 failed, 1 ignored"), "{stdout}");
            let log = Path::new(stdout.rsplit("all of it is in ").next().unwrap().trim_end_matches('.'));
            assert!(
                log.starts_with(dir.path().join(".faber").join("verify")),
                "named by its whole path in the conversation's folder: {log:?}"
            );
            assert_eq!(std::fs::read_to_string(log).unwrap(), output);
            // The rest of the result keeps its shape, and the tool's own notice reaches the agent.
            assert_eq!(replaced["updatedToolOutput"]["stderr"], NOTICE);
            assert_eq!(replaced["updatedToolOutput"]["interrupted"], false);
            assert_eq!(replaced["updatedToolOutput"]["noOutputExpected"], false);
        }
        assert!(!Path::new(r"C:\elsewhere\.faber").exists(), "the folder the CLI names is not where the log goes");
    }

    #[test]
    fn anything_else_keeps_its_output_and_writes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let pass = fixture("cargo-run-pass.txt");
        let mut cases = vec![
            ("another tool", callback("Read", "cargo test", ran(&pass))),
            ("not a test run", callback("Bash", "cargo build", ran(&pass))),
            ("short", callback("Bash", "go test ./...", ran(&fixture("go-fail.txt")))),
            // Exit 0 is assumed here, so output that shows a failure is never shortened.
            ("failures under exit 0", callback("Bash", "cargo test", ran(&fixture("cargo-run-fail.txt")))),
            ("a crash", callback("Bash", "cargo test", ran(&fixture("cargo-run-crash.txt")))),
            ("no output field", callback("Bash", "cargo test", json!({ "interrupted": false }))),
        ];
        for (field, value) in [
            ("interrupted", json!(true)),
            ("isImage", json!(true)),
            ("backgroundTaskId", json!("b1")),
            ("returnCodeInterpretation", json!("No matches found")),
        ] {
            let mut response = ran(&pass);
            response[field] = value;
            cases.push((field, callback("Bash", "cargo test", response)));
        }
        let mut other = callback("Bash", "cargo test", ran(&pass));
        other["callback_id"] = "someone-else".into();
        cases.push(("another callback", other));
        let mut failure = callback("Bash", "cargo test", ran(&pass));
        failure["input"]["hook_event_name"] = "PostToolUseFailure".into();
        cases.push(("a failure event", failure));
        for (case, request) in cases {
            assert_eq!(answer(&request, dir.path(), 5), json!({}), "{case}");
        }
        assert!(!dir.path().join(".faber").exists());
    }
}
