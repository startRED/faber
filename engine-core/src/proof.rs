//! Done only with proof. A project agent that edited code and concludes done names, for each thing the person asked, the
//! receipt that shows it: a command it ran, `verify`, or `look` for a page it opened, and every plan step with an
//! executable `check` must have passed after the last source edit. Faber matches each against what the agent's tools
//! really ran after its last edit to source, with no process or model call, and reads the edits themselves
//! (`crate::guard`). A known check whose exit a pipe or a `;` hid is neither believed nor sent back: Faber runs it ([`rerun`]).
//! Something unproven or failing is refused at most [`MAX_ASKS`] times per done claim with the failing command, exit
//! code and error output; after that Faber does not accept done and downgrades the conclusion to `needs_you` with the
//! proof diagnostics attached (hard gate, amends R571, chosen by Erick, 2026-11-30; the count is per done claim).

use std::borrow::Cow;

use crate::guard::{self, Fact};
use crate::model::{ConclusionSummary, Conversation, Message, Proof, Role, ToolUse};

/// How many repair attempts a request's done conclusion gets before Faber stops it as `needs_you` (never `done`).
pub const MAX_ASKS: usize = 3;
/// Maximum characters of a failing command's output tail kept per check in a refusal.
const FAILURE_SNIPPET_CHARS: usize = 500;
/// How a refusal begins, so the engine counts them in the stored conclusion errors.
pub const REFUSED: &str = "Faber did not accept done";
/// The shortest command a proof may name inside its own words.
const NAMED_CHARS: usize = 6;
/// The longest requirement text kept in a label.
const ASK_CHARS: usize = 160;

/// Where the request under way starts: the person's last message that began a turn. A message sent while the reply ran
/// (`Message::joins`) adds to the request and Faber's own wakes belong to it, so neither starts a new one.
pub fn start(c: &Conversation) -> Option<usize> {
    start_in(&c.messages)
}

pub fn start_in(messages: &[crate::messages::Shared]) -> Option<usize> {
    messages.iter().rposition(|m| m.role == Role::User && m.wake.is_none() && !m.joins)
}

/// The replies of the request under way, after the message that started it.
pub fn request(c: &Conversation) -> &[crate::messages::Shared] {
    &c.messages[start(c).map_or(0, |i| i + 1)..]
}

/// The person's words for the request: the message that started it and everything they added while it ran.
pub fn asked(c: &Conversation) -> String {
    asked_in(&c.messages)
}

/// [`asked`] for the request that ended the given messages.
pub fn asked_in(messages: &[crate::messages::Shared]) -> String {
    let said: Vec<&str> = messages[start_in(messages).unwrap_or(0)..]
        .iter()
        .filter(|m| m.role == Role::User && m.wake.is_none())
        .map(|m| m.text.as_str())
        .collect();
    said.join("\n\n")
}

/// How many refusals the done claim now under way has had, the reply under way included: each refusal is counted on its
/// reply (`Message::proof_asks`), so retries inside one reply count too. A done Faber accepted earlier in the request
/// starts the count again, so a long request with several claims gets [`MAX_ASKS`] for each.
pub fn refusals(c: &Conversation) -> usize {
    let replies = request(c);
    let last = replies.iter().rposition(|m| m.role == Role::Assistant).unwrap_or(0);
    let from = replies[..last].iter().rposition(|m| m.wrap_up.as_ref().is_some_and(|w| w.done)).map_or(0, |i| i + 1);
    replies[from..].iter().map(|m| usize::from(m.proof_asks)).sum()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Verify,
    Check,
    Run,
    Look,
}

struct Receipt {
    kind: Kind,
    verify_level: Option<&'static str>,
    /// The whole command line, then each command of a chain (`cd app && npm test` also gives `npm test`).
    commands: Vec<String>,
    /// What a headless browser run in this call shows ([`headless`]).
    browser: Vec<Kind>,
}

fn command_text(text: &str) -> String {
    text.replace(['`', '"', '\''], " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

fn normal(text: &str) -> String {
    command_text(text).to_lowercase()
}

/// The picture a call opened: Claude Code's and Antigravity's `Read`, Codex's `imageView`.
pub fn picture(tool: &ToolUse) -> Option<&str> {
    let path = match tool.name.as_str() {
        "Read" | "readFile" => tool.input["file_path"].as_str(),
        "imageView" => tool.input["path"].as_str(),
        _ => None,
    }?;
    let (_, ext) = path.rsplit_once('.')?;
    ["png", "jpg", "jpeg", "webp", "gif", "bmp"].iter().any(|e| ext.eq_ignore_ascii_case(e)).then_some(path)
}

/// The looks at the work as the last edit left it: each picture opened after that edit and made after it too, so one
/// taken before the change shows nothing (`ToolUse::made`).
fn pictures(after: &[&ToolUse], edited: Option<u64>) -> impl Iterator<Item = Receipt> {
    let looks = after.iter().filter(|t| t.ok == Some(true) && !t.declined && picture(t).is_some());
    let fresh = looks.filter(|t| edited.zip(t.made).is_some_and(|(edited, made)| made >= edited)).count();
    std::iter::repeat_with(|| Receipt { kind: Kind::Look, commands: vec![], verify_level: None, browser: vec![] }).take(fresh)
}

fn is_look(tool: &ToolUse) -> bool {
    let name = tool.name.to_lowercase();
    tool.name == crate::browser::TOOL || name.contains("screenshot") || name.contains("browser")
}

fn powershell_commands(script: &str) -> Option<Vec<Vec<String>>> {
    let mut lines = script.lines().map(str::trim).filter(|line| !line.is_empty()).peekable();
    let first = lines.next()?;
    if lines.peek().is_none() {
        return bare_powershell(first);
    }
    // The live CLI also emits one executable per line, exiting on each nonzero code before the next command.
    const EXIT_IF_FAILED: &str = "if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }";
    let mut runs = vec![];
    let mut command = first;
    loop {
        let mut call = bare_powershell(command)?;
        if call.len() != 1 || !native_process(&call[0]) {
            return None;
        }
        runs.append(&mut call);
        if lines.next_if(|line| line.eq_ignore_ascii_case(EXIT_IF_FAILED)).is_none() && lines.peek().is_some() {
            return None;
        }
        let Some(next) = lines.next() else { return Some(runs) };
        command = next;
    }
}

/// A quoted expression can print a command without running it, and PowerShell's stop-parsing token can turn later
/// commands into arguments. Bare lines may contain one command or an `&&` chain.
fn bare_powershell(script: &str) -> Option<Vec<Vec<String>>> {
    if script.contains(['\'', '"', '`', '$', '{', '}', '%', '@', '<', '>']) {
        return None;
    }
    let segments = crate::nudge::successful_segments(script)?;
    segments
        .iter()
        .all(|run| {
            run.first().is_some_and(|head| !matches!(head.to_ascii_lowercase().as_str(), "exit" | "return" | "break" | "continue" | "."))
        })
        .then_some(segments)
}

/// Shell cmdlets can report success while returning a false value. A bare child process has an exit status.
fn native_process(run: &[String]) -> bool {
    let Some(first) = run.first() else { return false };
    let name = crate::nudge::program(first);
    if matches!(name.as_str(), "cmd" | "pwsh" | "powershell" | "bash" | "sh" | "zsh" | "dash") {
        return false;
    }
    let executable = first.to_ascii_lowercase();
    [".exe", ".cmd", ".bat"].iter().any(|ext| executable.ends_with(ext))
        || crate::nudge::runs_check(run, 0)
        || matches!(
            name.as_str(),
            "node"
                | "npm"
                | "npx"
                | "pnpm"
                | "yarn"
                | "bun"
                | "git"
                | "cargo"
                | "rustfmt"
                | "python"
                | "python3"
                | "py"
                | "uv"
                | "go"
                | "dotnet"
                | "make"
                | "cmake"
                | "ctest"
                | "rg"
        )
}

fn script(tool: &ToolUse) -> Option<Cow<'_, str>> {
    let command = crate::nudge::command(tool)?;
    Some(crate::nudge::native_powershell(tool).map_or(Cow::Borrowed(command), Cow::Owned))
}

/// Only successful Verify reports have exclusively verifier-authored rows. Drop a possibly clipped last row.
fn verify_commands(tool: &ToolUse) -> Vec<String> {
    if let Some(commands) = tool.verify_checks.as_deref() {
        return commands.passed.clone();
    }
    let report = tool.output.as_deref().unwrap_or_default();
    let report = if report.chars().nth(crate::events::TOOL_OUTPUT_CHARS - 1).is_some() {
        report.rsplit_once('\n').map_or("", |(whole, _)| whole)
    } else {
        report
    };
    report
        .lines()
        .skip(1)
        .take_while(|line| !line.starts_with("The whole output"))
        .filter_map(|line| {
            line.strip_prefix("unchanged since it passed: ").or_else(|| {
                let (command, duration) = line.strip_prefix("passed: ")?.rsplit_once(" (")?;
                duration.ends_with(" s)").then_some(command)
            })
        })
        .map(str::to_owned)
        .collect()
}

/// Declared checks run as whitespace-separated arguments. Keep argument and filename case intact.
fn verify_key(command: &str) -> String {
    command.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The receipt of one call, when it ended well: Faber's verify that ran checks, a command that exited cleanly (a check
/// command counts as a check), or a page or screen opened.
fn receipt(tool: &ToolUse) -> Option<Receipt> {
    if tool.declined || tool.ok != Some(true) {
        return None;
    }
    if crate::nudge::judged(tool) == Some(true) {
        let commands = verify_commands(tool);
        let report = tool.output.as_deref().unwrap_or_default();
        let verify_level = ["full", "fast"].into_iter().find(|level| {
            report.strip_prefix(crate::nudge::RAN).and_then(|s| s.strip_prefix(level)).is_some_and(|s| s.starts_with(" checks"))
        });
        // Faber's run of a check the agent named stands for that command in the agent's own shell, however it is cited.
        let kind = if own_run(tool) { Kind::Check } else { Kind::Verify };
        return Some(Receipt { kind, commands, verify_level, browser: vec![] });
    }
    if let Some(command) = crate::nudge::command(tool) {
        // Only what the clean exit covers counts (`crate::nudge::proven_segments`): never a command before `||`, nor the
        // first one after it.
        let shell_script = crate::nudge::native_powershell(tool);
        let nested = shell_script.as_deref().and_then(powershell_commands);
        // Only the commands the clean exit proves: `npm test | tail` and `npm test; echo done` exit as their last command.
        let proven = crate::nudge::proven_segments(command, tool.output.as_deref());
        let check = if shell_script.is_some() {
            nested.as_ref().is_some_and(|runs| runs.iter().any(|run| native_process(run) && crate::nudge::runs_check(run, 0)))
        } else {
            proven.as_ref().is_some_and(|all| all.iter().any(|words| crate::nudge::runs_proven_check(words, 0)))
        };
        let kind = if check { Kind::Check } else { Kind::Run };
        // The whole line names a proof only when its exit covers every command of it.
        let whole = crate::nudge::successful_segments(command).is_some();
        let mut commands = if whole { vec![command_text(command)] } else { vec![] };
        // Each command of a chain, without its redirections (`npm test > out.txt 2>&1` reads as `npm test`).
        let plain = |words: Vec<String>| crate::nudge::command_scope(&words, shell_script.as_deref().unwrap_or(command));
        commands.extend(proven.into_iter().flatten().map(|words| command_text(&plain(words))));
        commands.extend(nested.into_iter().flatten().filter(|words| native_process(words)).map(|words| command_text(&plain(words))));
        // A clean exit says nothing about a browser run around an `||`: such a call shows no headless proof.
        let browser = if command.contains("||") { vec![] } else { headless(&command_lines(command).join("\n")) };
        return Some(Receipt { kind, commands, verify_level: None, browser });
    }
    is_look(tool).then(|| Receipt { kind: Kind::Look, commands: vec![], verify_level: None, browser: vec![] })
}

/// One recorded inspection or check that names the file it opened. The caller still checks file freshness.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileReceipt {
    pub tool_id: String,
    pub started: u64,
    ended: u64,
    kind: &'static str,
}

pub fn file_receipt(tool: &ToolUse, root: &std::path::Path, path: &str) -> Option<FileReceipt> {
    if tool.declined || tool.interrupted || tool.ok != Some(true) {
        return None;
    }
    let (started, ended) = (tool.started?, tool.ended?);
    if ended < started {
        return None;
    }
    let names_file = |word: &str| {
        let word = word.replace('\\', "/");
        let word = std::path::Path::new(&word);
        word == std::path::Path::new(path) || word == root.join(path)
    };
    let kind = if matches!(tool.name.as_str(), "Read" | "readFile") && tool.input["file_path"].as_str().is_some_and(names_file) {
        "inspection"
    } else {
        let checked = receipt(tool)?;
        checked.commands.iter().find_map(|command| {
            let segments = crate::nudge::successful_segments(command)?;
            let [args] = segments.as_slice() else { return None };
            if !args.iter().skip(1).any(|arg| names_file(arg)) {
                return None;
            }
            if checked.kind == Kind::Verify || crate::nudge::runs_proven_check(args, 0) {
                return Some("check");
            }
            let program = std::path::Path::new(args.first()?).file_stem()?.to_str()?;
            (headless(command).contains(&Kind::Look) || matches!(program, "ffprobe" | "pdfinfo")).then_some("inspection")
        })?
    };
    Some(FileReceipt { tool_id: tool.id.clone(), started, ended, kind })
}

/// A failed check remains unsettled until a passing run covers the same check.
pub fn has_unsettled_checks(tools: &[&ToolUse], root: &str) -> bool {
    !failing_checks(tools, root).is_empty()
}

/// What a call says about the checks it ran: passed (`Some(true)`), failed, or nothing when it has no result yet or its
/// exit does not cover them (`npm test | tail` exits as `tail` does; `npm test; false` fails whatever the test did).
/// Faber's own record for a lead (`crate::results::record_line`) reads checks the same way.
pub(crate) fn check_verdict(tool: &ToolUse) -> Option<bool> {
    if tool.declined {
        return None;
    }
    if let Some(ok) = crate::nudge::judged(tool) {
        return Some(ok);
    }
    if !crate::nudge::is_check(tool) {
        return None;
    }
    let ok = tool.ok?;
    // A line Faber cannot read still counts when it failed: a failure it cannot place keeps a done from passing.
    let covered = match crate::nudge::native_powershell(tool) {
        // A script Faber reads runs one command per line and stops at the first failure, so its exit covers them all.
        Some(script) => powershell_commands(&script).map_or(!ok, |runs| runs.iter().any(|run| crate::nudge::runs_check(run, 0))),
        None => crate::nudge::command(tool)
            .and_then(|c| crate::nudge::proven_segments(c, if ok { tool.output.as_deref() } else { None }))
            .map_or(!ok, |all| all.iter().any(|words| crate::nudge::runs_check(words, 0))),
    };
    covered.then_some(ok)
}

/// Which checks a call ran, so a later run of the same check replaces its verdict and a different one does not: Faber's
/// verify, or each check command its exit covers, without its redirections and with the folder a `cd` before it moved to
/// (`cd api && npm test` and `cd web && npm test` are two checks; `cd` to the project's own folder changes nothing).
fn check_keys(tool: &ToolUse, root: &str) -> Vec<String> {
    if let Some(passed) = crate::nudge::judged(tool) {
        let output = tool.output.as_deref().unwrap_or_default();
        if !passed {
            if let Some(checks) = &tool.verify_checks
                && !checks.failed.is_empty()
            {
                return checks.failed.iter().map(|c| verify_key(c)).collect();
            }
            // Failure details can include a child's output. Only a later full Verify settles this aggregate failure.
            return vec!["verify".into()];
        }
        let mut keys: Vec<_> = verify_commands(tool).iter().map(|c| verify_key(c)).collect();
        if output.starts_with("Faber ran the full checks ") {
            keys.push("verify".into());
        }
        return keys;
    }
    let Some(command) = crate::nudge::command(tool) else { return vec![] };
    let shell_script = crate::nudge::native_powershell(tool);
    let plain = |words: &[String]| crate::nudge::command_scope(words, shell_script.as_deref().unwrap_or(command));
    let keys: Vec<String> = match shell_script.as_deref() {
        Some(script) => powershell_commands(script)
            .unwrap_or_default()
            .iter()
            .filter(|run| crate::nudge::runs_check(run, 0))
            .map(|run| plain(run))
            .collect(),
        None => {
            let output = if tool.ok == Some(true) { tool.output.as_deref() } else { None };
            let covered = crate::nudge::proven_segments(command, output).unwrap_or_default();
            let folder_of = |path: &str| path.trim_end_matches(['/', '\\']).to_owned();
            let root = folder_of(root);
            let mut folder = String::new();
            let mut keys = vec![];
            for words in crate::nudge::segments(command).unwrap_or_default() {
                if words.first().is_some_and(|w| w == "cd") {
                    folder = words.get(1).map(|f| folder_of(f)).filter(|f| *f != root && f != ".").unwrap_or_default();
                } else if covered.contains(&words) && crate::nudge::runs_check(&words, 0) {
                    keys.push(if folder.is_empty() { plain(&words) } else { format!("{} in {folder}", plain(&words)) });
                }
            }
            keys
        }
    };
    if keys.is_empty() { vec![command.trim().to_owned()] } else { keys }
}

/// Unsettled failures since the last edit. A passing Verify settles only the commands its report covers.
fn failing_checks(after: &[&ToolUse], root: &str) -> Vec<Vec<String>> {
    let mut failures: Vec<Vec<String>> = vec![];
    for tool in after {
        let Some(passed) = check_verdict(tool) else { continue };
        let keys = check_keys(tool, root);
        if passed {
            for failure in &mut failures {
                failure.retain(|k| !keys.contains(k));
            }
            failures.retain(|failure| !failure.is_empty());
        } else {
            failures.retain(|failure| *failure != keys);
            failures.push(keys);
        }
    }
    failures
}

/// Latest result of each command in this reply. Use the full receipts before the screen trims them.
pub(crate) fn reply_checks(message: &Message) -> Vec<(String, bool)> {
    let mut calls: Vec<_> = message
        .tools
        .iter()
        .flatten()
        .filter(|tool| !tool.interrupted && tool.parent.is_none())
        .filter_map(|tool| check_verdict(tool).map(|passed| (tool, passed)))
        .collect();
    calls.sort_by_key(|(tool, _)| tool.ended);
    let mut latest = std::collections::BTreeMap::new();
    for (tool, passed) in calls {
        if let Some(checks) = &tool.verify_checks {
            latest.extend(checks.passed.iter().map(|command| (verify_key(command), true)));
            latest.extend(checks.failed.iter().map(|command| (verify_key(command), false)));
            continue;
        }
        // A chain's failing exit does not identify which command failed or which later commands ran.
        if let Some(command) = script(tool) {
            let runs = crate::nudge::segments(&command).unwrap_or_default();
            if runs.iter().filter(|words| words.first().is_some_and(|word| word != "cd")).count() > 1 {
                if !passed {
                    latest.insert(command.trim().to_owned(), false);
                    continue;
                }
                latest.remove(command.trim());
            }
        }
        for command in check_keys(tool, "").into_iter().filter(|key| key != "verify") {
            latest.insert(command, passed);
        }
    }
    latest.into_iter().collect()
}

/// Every check the request under way ran, oldest first, with how it ended: each check command a call's exit covers, by the
/// name a later run of the same check has (`check_keys`). Faber's own reading of the tool record, never the agent's words:
/// a lesson may cite one of these as checked by a machine. The aggregate `verify` names no command, so it is left out.
pub fn check_runs(c: &Conversation, root: &str) -> Vec<(String, bool)> {
    request(c)
        .iter()
        .filter(|m| m.role == Role::Assistant)
        .flat_map(|m| m.tools.iter().flatten())
        .filter_map(|tool| check_verdict(tool).map(|passed| (tool, passed)))
        .flat_map(|(tool, passed)| check_keys(tool, root).into_iter().filter(|key| key != "verify").map(move |key| (key, passed)))
        .collect()
}

/// Remove the optional prose prefix without folding case-sensitive command arguments.
fn named_command(text: &str) -> &str {
    let text = text.trim().trim_matches('`').trim();
    for prefix in ["run:", "ran ", "run "] {
        if let Some(start) = text.get(..prefix.len())
            && start.eq_ignore_ascii_case(prefix)
        {
            return text[prefix.len()..].trim().trim_matches('`');
        }
    }
    text
}

/// A citation can put a command in prose or parentheses. Its first and last words must still be whole.
fn cites_command(citation: &str, command: &str) -> bool {
    if citation == command {
        return true;
    }
    command.len() >= NAMED_CHARS
        && citation.match_indices(command).any(|(at, _)| {
            let before = &citation[..at];
            let after = &citation[at + command.len()..];
            let enclosed = (before.ends_with('(') && after.starts_with(')')) || (before.ends_with('[') && after.starts_with(']'));
            let left = before.is_empty() || before.ends_with(char::is_whitespace);
            enclosed || (left && (after.is_empty() || after.starts_with(char::is_whitespace)))
        })
}

/// Whether a proof the agent named matches a receipt: `verify` or `check` any passing check or headless scripted walk,
/// `look` or `screenshot` any page opened or headless picture, and a command the agent ran: the proof names the command
/// (`npm test (node test.js) exit 0`; at least [`NAMED_CHARS`], so a bare `npm` proves no `npm test`) or the proof is the
/// complete command. A proof told in words is held to each kind it names. A command that only carries another as text
/// (`echo npm test`) proves nothing.
fn matches(proof: &str, receipts: &[Receipt]) -> bool {
    let p = normal(proof);
    let p = p.strip_prefix("run:").or_else(|| p.strip_prefix("ran ")).or_else(|| p.strip_prefix("run ")).unwrap_or(&p).trim();
    if p.len() < 3 {
        return false;
    }
    if let Some(level) = p
        .strip_prefix("verify ")
        .and_then(|s| s.split(|c: char| !c.is_alphanumeric() && c != '_').next())
        .filter(|s| matches!(*s, "full" | "fast"))
    {
        return receipts.iter().any(|r| r.verify_level == Some(level));
    }
    // Words split at spaces only, so a command such as `npm run check:payments` names no kind.
    let words: Vec<&str> = p.split_whitespace().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric())).collect();
    let look = |w: &&str| matches!(*w, "look" | "looked" | "screenshot" | "screenshots" | "picture" | "pictures");
    // A bare `check` or `verify` names a kind only first: later it is usually a script's name (`npm run check`).
    let check = |w: &&str| matches!(*w, "checks" | "checked" | "verified");
    let wants_look = words.first().is_some_and(look) || words.iter().any(look);
    let wants_check = words.first().is_some_and(|w| matches!(*w, "verify" | "check")) || words.iter().any(check);
    let of = |kind: Kind| {
        receipts.iter().any(|r| r.kind == kind || (kind == Kind::Check && r.kind == Kind::Verify) || r.browser.contains(&kind))
    };
    // A proof that names a kind, first or in words ("phone screenshot with the menu open", "scripted checks of the
    // sorting"), needs a receipt of each kind it names after the last edit, even beside a command it names.
    if wants_look || wants_check {
        return (!wants_look || of(Kind::Look)) && (!wants_check || of(Kind::Check));
    }
    let named = command_text(named_command(proof));
    receipts
        .iter()
        .any(|r| r.kind == Kind::Verify && r.commands.iter().any(|c| c.split_whitespace().eq(named_command(proof).split_whitespace())))
        || receipts.iter().filter(|r| matches!(r.kind, Kind::Run | Kind::Check)).flat_map(|r| &r.commands).any(|c| cites_command(&named, c))
}

/// Programs a headless run may start: Chromium browsers, by file name with or without `.exe`.
const BROWSERS: [&str; 8] =
    ["chrome", "msedge", "brave", "chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome-headless-shell"];

/// What a shell call's headless browser runs show: frontend-proof teaches them when the session has no browser tool. A
/// picture (`--screenshot`, or `playwright screenshot`) is a look and a scripted walk read back with `--dump-dom` a check.
/// Only a command whose program is a browser, or a variable holding one (`"$C" --headless`), counts, so
/// `echo chrome --headless --screenshot` shows nothing. A variable could hold another program: this reads what ran, it
/// does not catch an agent set on deceiving it.
fn headless(script: &str) -> Vec<Kind> {
    let mut out = vec![];
    for piece in script.split(['\n', ';', '|', '&']).map(|p| p.trim().to_lowercase()) {
        if piece.starts_with("npx playwright screenshot") || piece.starts_with("playwright screenshot") {
            out.push(Kind::Look);
            continue;
        }
        // The first word, or the whole quoted path when it is quoted: `echo '/usr/bin/chrome --headless'` runs echo.
        let program = match piece.chars().next() {
            Some(q @ ('"' | '\'')) => piece[1..].split(q).next().unwrap_or(""),
            _ => piece.split_whitespace().next().unwrap_or(""),
        };
        let name = program.rsplit(['/', '\\']).next().unwrap_or("");
        let browser = program.starts_with('$') || program.starts_with('%') || BROWSERS.contains(&name.trim_end_matches(".exe"));
        // The flags may sit in a variable (`"$B" $F --screenshot=p.png`); only a browser reads the two below.
        if !browser || !(piece.contains(" --headless") || piece.contains(" $")) {
            continue;
        }
        if piece.contains(" --screenshot") {
            out.push(Kind::Look);
        }
        if piece.contains(" --dump-dom") {
            out.push(Kind::Check);
        }
    }
    out
}

/// The lines of a shell call that are commands, without the bodies of its heredocs (`<<'EOF'` … `EOF`).
fn command_lines(command: &str) -> Vec<&str> {
    let (mut out, mut end) = (vec![], None::<String>);
    for line in command.lines() {
        if let Some(e) = &end {
            if line.trim() == e {
                end = None;
            }
            continue;
        }
        out.push(line);
        end = line.split_once("<<").map(|(_, rest)| {
            rest.trim_start_matches('-').trim().trim_matches(['\'', '"']).split_whitespace().next().unwrap_or("").to_string()
        });
        end = end.filter(|e| !e.is_empty());
    }
    out
}

/// A path whose variable the same command set to plain text (`T=/f/tmp && cat > $T/x.rs`), with that text in its place. `None`
/// when that is not certain, and then the write counts as an edit. Certain is one shape: the command opens with the assignment,
/// as a statement of its own, of a plain path, and from there on only reads the variable.
fn with_variable(path: &str, lines: &str, powershell: bool) -> Option<String> {
    let in_name = |c: char| c.is_ascii_alphanumeric() || c == '_';
    // PowerShell reads a name in any case.
    let cased = |text: &str| if powershell { text.to_ascii_lowercase() } else { text.to_string() };
    let rest = path.strip_prefix('$')?;
    let (name, rest) = match rest.strip_prefix('{') {
        Some(braced) => braced.split_once('}')?,
        None => rest.split_at(rest.find(|c| !in_name(c)).unwrap_or(rest.len())),
    };
    if name.is_empty() || !name.chars().all(in_name) {
        return None;
    }
    let name = cased(name);
    let text = lines.trim_start();
    let text = if powershell { text.strip_prefix('$')? } else { text.strip_prefix("export ").unwrap_or(text) };
    let (set, text) = text.split_at_checked(name.len())?;
    if cased(set) != name {
        return None;
    }
    let text = if powershell { text.trim_start().strip_prefix('=')?.trim_start() } else { text.strip_prefix('=')? };
    let (value, after) = match text.chars().next()? {
        quote @ ('"' | '\'') => text[1..].split_once(quote)?,
        _ if powershell => return None,
        _ => text.split_at(text.find(|c: char| c.is_whitespace() || c == ';' || c == '\\')?),
    };
    let after = cased(after.trim_start());
    if !after.starts_with(';') && !after.starts_with("&&") {
        return None;
    }
    // A parameter of the same name holds another value inside its function.
    if powershell && (after.contains("function") || after.contains("param")) {
        return None;
    }
    for (at, _) in after.match_indices(name.as_str()) {
        let (before, next) = (&after[..at], &after[at + name.len()..]);
        if before.ends_with(in_name) || next.starts_with(in_name) {
            continue;
        }
        let before = before.strip_suffix('{').unwrap_or(before).strip_suffix('$')?;
        // Quoted or escaped, `$T` is the text itself. PowerShell also sets a variable by `$t = …`, `$t, $u = …` or `$t in …`.
        let next = next.strip_prefix('}').unwrap_or(next);
        let sets = |next: &str| {
            let next = next.trim_start_matches([')', ' ']);
            next.starts_with(['=', '+', '*', '/', '%', '?', ',']) || (next.starts_with('-') && !next[1..].starts_with(char::is_alphabetic))
        };
        let read = |next: &str| next.is_empty() || (next.starts_with([';', '|', ')', '-']) && !sets(next));
        if before.ends_with(['\'', '\\', '`']) || (powershell && !next.starts_with(['/', '\\', '"']) && !read(next.trim_start())) {
            return None;
        }
    }
    let path = format!("{value}{rest}").replace('\\', "/");
    let mut parts = path.split('/');
    let first = parts.next()?;
    let drive = first.len() == 2 && first.starts_with(|c: char| c.is_ascii_alphabetic()) && first.ends_with(':');
    let plain = |part: &str| !part.is_empty() && !part.ends_with('.') && part.chars().all(|c| c.is_alphanumeric() || "._-".contains(c));
    // PowerShell reads a leading slash from the drive it is on, which may be the project's.
    ((drive || (first.is_empty() && !powershell) || plain(first)) && parts.all(plain)).then_some(path)
}

/// Source files a shell command wrote in the project: the target of `>` or `>>` (`cat > form.js <<'EOF'`), of `tee`,
/// `sed -i`, `cp` or `mv`. Agents edit this way too, and an edit Faber does not see would skip the proof. A scratch file
/// outside the project (`/tmp/x.js`, or `$T/x.js` after `T=/tmp`) is not an edit.
fn written(tool: &ToolUse, root: &str) -> Vec<String> {
    let Some(command) = script(tool) else { return vec![] };
    let powershell = tool.name == "PowerShell" || matches!(command, Cow::Owned(_));
    written_by(&command_lines(&command).join("\n"), powershell, root)
}

/// [`written`] for a command already without the bodies of its heredocs.
fn written_by(command: &str, powershell: bool, root: &str) -> Vec<String> {
    let lines = command.replace('\n', " ; ");
    let words: Vec<&str> = lines.split_whitespace().collect();
    let clean = |w: &str| w.trim_matches(['"', '\'', ';', ')', '(']).to_string();
    let mut out = vec![];
    for (i, w) in words.iter().enumerate() {
        let target = match *w {
            ">" | ">>" => words.get(i + 1).map(|t| clean(t)),
            _ if w.starts_with('>') && !w.starts_with(">&") => Some(clean(w.trim_start_matches('>'))),
            _ => None,
        };
        out.extend(target);
    }
    let mut record_run = |run: &[&str]| {
        let args = || run[1..].iter().filter(|w| !w.starts_with('-'));
        let named =
            |flags: &[&str]| run.windows(2).find(|pair| flags.iter().any(|flag| pair[0].eq_ignore_ascii_case(flag))).map(|pair| pair[1]);
        let positional = |index: usize| {
            let mut words = run.iter().copied().skip(1);
            std::iter::from_fn(|| {
                while let Some(arg) = words.next() {
                    match arg.to_ascii_lowercase().as_str() {
                        "-encoding" | "-erroraction" | "-warningaction" | "-path" | "-literalpath" | "-filepath" | "-destination"
                        | "-newname" | "-itemtype" | "-value" | "-filter" | "-include" | "-exclude" | "-width" => {
                            words.next();
                        }
                        _ if !arg.starts_with('-') => return Some(arg),
                        _ => (),
                    }
                }
                None
            })
            .nth(index)
        };
        match run.first().map(|w| crate::nudge::program(&clean(w))).as_deref() {
            Some("tee") => out.extend(args().map(|w| clean(w))),
            Some("sed") if run.iter().any(|w| w.starts_with("-i")) => out.extend(run.last().map(|w| clean(w))),
            Some("cp" | "mv" | "copy" | "move" | "copy-item" | "move-item") if powershell => {
                out.extend(
                    named(&["-Destination"]).or_else(|| positional(usize::from(named(&["-Path", "-LiteralPath"]).is_none()))).map(clean),
                );
            }
            Some("cp" | "mv" | "copy" | "move" | "copy-item" | "move-item") => out.extend(args().next_back().map(|w| clean(w))),
            Some(
                "set-content" | "sc" | "add-content" | "ac" | "new-item" | "ni" | "clear-content" | "clc" | "remove-item" | "ri" | "rm"
                | "del" | "erase",
            ) if powershell => {
                out.extend(named(&["-Path", "-LiteralPath"]).or_else(|| positional(0)).map(clean));
            }
            Some("out-file" | "tee-object") if powershell => {
                out.extend(named(&["-FilePath", "-LiteralPath"]).or_else(|| positional(0)).map(clean))
            }
            Some("rename-item") if powershell => {
                let path = named(&["-Path", "-LiteralPath"]);
                out.extend(path.or_else(|| positional(0)).map(clean));
                out.extend(named(&["-NewName"]).or_else(|| positional(usize::from(path.is_none()))).map(clean));
            }
            _ => {}
        }
    };
    if let Some(runs) = powershell.then(|| crate::nudge::segments(command)).flatten() {
        for run in runs {
            record_run(&run.iter().map(String::as_str).collect::<Vec<_>>());
        }
    } else if powershell {
        words.split(|w| matches!(*w, "&&" | ";" | "|" | "||")).for_each(record_run);
    } else {
        for line in command.lines() {
            // Read whole when it can be: `sed -i s/a/b/ a.js; node a.js` writes a.js, its `;` glued to the name.
            match crate::nudge::segments(line) {
                Some(runs) => runs.iter().for_each(|run| record_run(&run.iter().map(String::as_str).collect::<Vec<_>>())),
                None => {
                    let words: Vec<&str> = line.split_whitespace().collect();
                    words.split(|w| matches!(*w, "&&" | ";" | "|" | "||")).for_each(&mut record_run);
                }
            }
        }
    }
    let source_inside = |p: &String| {
        let p = with_variable(p, &lines, powershell).unwrap_or_else(|| p.clone());
        if !is_product(&p) {
            return false;
        }
        inside(&p, root)
    };
    out.retain(source_inside);
    out
}

/// A path as this PC's programs read it: Git Bash writes `C:/w` as `/c/w`.
fn drive_path(path: &str) -> String {
    let path = path.replace('\\', "/");
    match path.as_bytes() {
        [b'/', drive, b'/', ..] if cfg!(windows) && drive.is_ascii_alphabetic() => format!("{}:{}", char::from(*drive), &path[2..]),
        _ => path,
    }
}

/// Whether a path a command wrote is the project's: relative, or under its folder.
fn inside(path: &str, root: &str) -> bool {
    let root = root.replace('\\', "/").trim_end_matches('/').to_lowercase();
    let mut p = path.replace('\\', "/").to_lowercase();
    if root.get(1..2) == Some(":") && p.starts_with('/') && p.get(2..3) == Some("/") {
        p = format!("{}:{}", &p[1..2], &p[2..]);
    }
    let absolute = p.starts_with('/') || p.get(1..2) == Some(":");
    !absolute || (!root.is_empty() && p.starts_with(&format!("{root}/")))
}

/// Source the person gets. A script in `.faber/verify/`, where Faber's skills keep what proves the work, is not: writing one
/// changes nothing a check already proved.
fn is_product(path: &str) -> bool {
    let proof = |path: String| path.contains("/.faber/verify/") && !path.contains("/../");
    crate::nudge::is_source(path) && !proof(format!("/{}", path.replace('\\', "/")))
}

/// A call that changed source: an edit step that did not fail, or a shell call that writes a source file, failed or not
/// (a shell line can write its file and then fail on a later command).
fn edits_source(tool: &ToolUse, root: &str) -> bool {
    !tool.declined
        && ((tool.ok != Some(false) && crate::nudge::edited(tool).into_iter().any(is_product))
            || !written(tool, root).is_empty()
            || !guard::deleted_by_command(tool).is_empty())
}

/// What a shell call that edits ran after its last write (`cp new.js form.js && npm test` gives `npm test`), as a call
/// of its own: a check before the write (`npm test && cp broken.js a.js`) proves nothing about the written file.
fn after_write(tool: &ToolUse, root: &str) -> Option<ToolUse> {
    let script = script(tool)?;
    let powershell = matches!(script, Cow::Owned(_));
    if powershell && powershell_commands(&script).is_none() {
        return None;
    }
    let command = command_lines(&script).join("\n");
    let shell = powershell || tool.name == "PowerShell";
    let targets = written_by(&command, shell, root);
    let mut named: Vec<(usize, &str)> = targets.iter().flat_map(|t| command.match_indices(t.as_str())).collect();
    named.sort_unstable();
    // The last write, never a later mention: cut before a mention (`cat > a.py … ; python a.py`), every write is still there.
    let (at, name) =
        named.into_iter().rev().find(|(at, _)| written_by(command[..*at].trim_end_matches(['"', '\'']), shell, root) != targets)?;
    let end = at + name.len();
    let skip = |c: char| c.is_whitespace() || matches!(c, '&' | ';' | '|' | '\'' | '"');
    let mut rest = command[end..].trim_start_matches(skip);
    // A heredoc marker (`<<'EOF'`) is the write itself; its body is already gone (`command_lines`).
    if let Some(marker) = rest.strip_prefix("<<") {
        let marker = marker.trim_start_matches(['-', ' ']);
        rest = marker.find(|c: char| c.is_whitespace() || c == ';' || c == '&').map_or("", |i| &marker[i..]).trim_start_matches(skip);
    }
    (!rest.trim().is_empty()).then(|| {
        let mut own = tool.clone();
        // This is a receipt projection, not a new invocation. Preserve the same restrictions on inner scripts.
        own.input = if powershell { serde_json::json!(format!("pwsh -Command '{rest}'")) } else { serde_json::json!({ "command": rest }) };
        own
    })
}

/// The time a finished call left on disk, in Unix milliseconds (`ToolUse::made`): when the picture it opened was made, or for
/// a shell call that wrote source, when those files last changed, as it may have gone on to picture them. None when a file
/// cannot be read, and then the call counts as writing until it ended.
pub fn made(tool: &ToolUse, root: &str) -> Option<u64> {
    if let Some(path) = picture(tool) {
        return changed(root, path);
    }
    let script = script(tool)?;
    let lines = command_lines(&script).join("\n");
    let paths = written(tool, root);
    if paths.is_empty() {
        return None;
    }
    let files = paths.into_iter().filter_map(|path| {
        let path = set_once(&path, &lines).unwrap_or(path);
        (is_product(&path) && inside(&path, root)).then(|| changed(root, &path))
    });
    files.collect::<Option<Vec<u64>>>()?.into_iter().chain(tool.started).max()
}

/// When a file was last changed, by the name a shell of this PC gives it (`/c/w/a.js` is `C:/w/a.js`).
fn changed(root: &str, path: &str) -> Option<u64> {
    let time = std::fs::metadata(std::path::Path::new(root).join(drive_path(path))).ok()?.modified().ok()?;
    time.duration_since(std::time::UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
}

/// A path whose opening variable the command sets exactly once, to plain text, with that text in its place. Only to date a
/// write: what counts as an edit asks for more ([`with_variable`]).
fn set_once(path: &str, lines: &str) -> Option<String> {
    let rest = path.strip_prefix('$')?;
    let at = rest.find(|c: char| !c.is_ascii_alphanumeric() && c != '_').unwrap_or(rest.len());
    let set = format!("{}=", &rest[..at]);
    let mut values = lines.split([' ', ';', '\n']).filter_map(|word| word.strip_prefix(set.as_str()));
    let value = values.next().filter(|_| values.next().is_none())?.trim_matches(['"', '\'']);
    (!value.is_empty() && !value.contains(['$', '`', '"', '\''])).then(|| format!("{value}{}", &rest[at..]))
}

/// How the id of a check Faber ran by itself begins (`Core::start_named_checks`).
pub const OWN_RUN: &str = "faber-check-";

/// Whether the call is Faber's own run of the checks a conclusion named. It proves those commands and never the project's
/// whole list, so the done gate still runs that.
fn own_run(tool: &ToolUse) -> bool {
    tool.name == crate::nudge::TOOL && tool.id.starts_with(OWN_RUN)
}

/// Where a shell stands, as its `cd`s say. None once a line leaves it unknown.
#[derive(Clone)]
struct Stands {
    now: Option<String>,
    before: Option<String>,
}

impl Stands {
    fn goes(&mut self, to: Option<&str>) {
        let next = match (to, &self.now) {
            (Some("-"), _) => self.before.clone(),
            (Some(to), now) if !to.is_empty() && !to.starts_with(['~', '-']) && !to.contains(['$', '%', '`', '*']) => {
                let to = place(to);
                let absolute = to.starts_with('/') || to.get(1..2) == Some(":");
                let whole = if absolute { Some(to) } else { now.as_ref().map(|now| format!("{now}/{to}")) };
                whole.map(|whole| place(&whole))
            }
            _ => None,
        };
        self.before = std::mem::replace(&mut self.now, next);
    }
}

/// A folder's path with one spelling: `/f/w/../w/` and `F:\w` are the same place.
fn place(path: &str) -> String {
    let path = path.replace('\\', "/");
    let path = match path.as_bytes() {
        [b'/', drive] if cfg!(windows) && drive.is_ascii_alphabetic() => format!("{}:", char::from(*drive)),
        _ => drive_path(&path),
    };
    let mut parts: Vec<&str> = vec![];
    for part in path.split('/') {
        match part {
            "." => {}
            "" if !parts.is_empty() => {}
            ".." if parts.last().is_some_and(|p| !p.is_empty() && *p != "..") => drop(parts.pop()),
            _ => parts.push(part),
        }
    }
    let path = parts.join("/");
    if cfg!(windows) { path.to_lowercase() } else { path }
}

/// A known check Faber may run again by itself: plain words, no shell around it, and nothing that changes files, waits for
/// changes or publishes.
fn repeatable(words: &[String]) -> bool {
    let Some(first) = words.first() else { return false };
    let shell = ["time", "exec", "env", "bash", "sh", "zsh", "dash", "pwsh", "powershell", "cmd"];
    if first.contains('=') || shell.contains(&crate::nudge::program(first).as_str()) || !crate::nudge::runs_check(words, 0) {
        return false;
    }
    let args: Vec<String> = words.iter().map(|w| w.to_lowercase()).collect();
    // `--watch=false` asks for one run; `-update`, `--updateSnapshot` and `--test-update-snapshots` rewrite expected files.
    let changes = |w: &String| {
        w.starts_with('-')
            && !w.ends_with("=false")
            && (["-u", "-w"].contains(&w.as_str())
                || ["--fix", "--write", "--watch"].iter().any(|flag| w.starts_with(flag))
                || w.contains("update"))
    };
    // These two run any goal by name, a deployment included.
    let goals = args.iter().position(|w| matches!(crate::nudge::program(w).as_str(), "mvn" | "mvnw" | "gradle" | "gradlew"));
    let checks = ["test", "check", "verify", "build", "compile", "test-compile", "package", "clean"];
    !words.iter().any(|w| w.is_empty() || w.contains(char::is_whitespace))
        && !args.iter().any(changes)
        && goals.is_none_or(|at| args[at + 1..].iter().all(|w| w.starts_with('-') || checks.contains(&w.as_str())))
}

/// The known checks the request's own shell calls ran in the project's folder, however the call hid their exit
/// (`node --test | tail -5`, `npm test; git status`): the commands Faber may run again to read it. A shell may keep its folder
/// from one message to the next, so the whole conversation says where the request found it. Codex's shell calls carry no
/// folder, so none of theirs is taken.
fn ran_in_project(c: &Conversation, root: &str) -> Vec<String> {
    let home = Stands { now: Some(place(root)), before: Some(place(root)) };
    // One CLI's shell keeps its folder between calls and another's starts in the project's: a check counts where both agree.
    let mut kept = home.clone();
    let mut out: Vec<String> = vec![];
    let from = start(c).map_or(0, |at| at + 1);
    let calls = c.messages.iter().enumerate().filter(|(_, m)| m.role == Role::Assistant);
    let calls = calls.flat_map(|(at, m)| m.tools.iter().flatten().map(move |tool| (at >= from, tool)));
    for (asked, tool) in calls.filter(|(_, t)| matches!(t.name.as_str(), "Bash" | "PowerShell") && !t.declined) {
        let Some(command) = crate::nudge::command(tool) else { continue };
        let elsewhere = ["cwd", "workdir"].iter().any(|key| tool.input[*key].as_str().is_some_and(|dir| Some(place(dir)) != home.now));
        let mut fresh = home.clone();
        // A subagent's shell is its own: it starts where the agent's stands and never moves it.
        let agents = tool.parent.is_some().then(|| kept.clone());
        let mut strayed = kept.now != home.now;
        for line in command_lines(command) {
            // As far as this reader follows the line (`npm test | tail & node "$(…)"`): the longest start of it that ends at a
            // separator and reads whole. The rest still says where the shell went.
            let ends = line.match_indices([';', '&', '|']).map(|(at, _)| at).chain([line.len()]);
            let read = ends.rev().find_map(|at| crate::nudge::segments(&line[..at]).map(|runs| (at, runs)));
            let (at, runs) = read.unwrap_or_default();
            let (line, rest) = line.split_at(at);
            let rest = rest
                .split([';', '&', '|'])
                .map(|piece| piece.split_whitespace().map(|w| w.trim_matches(['"', '\'']).to_string()).collect());
            for (words, known) in runs.into_iter().map(|run| (run, true)).chain(rest.map(|run: Vec<String>| (run, false))) {
                match words.first().map(|w| crate::nudge::program(w)).as_deref() {
                    Some("cd" | "chdir" | "set-location" | "sl" | "pushd" | "push-location" | "popd" | "pop-location") => {
                        let to = words.get(1).map(String::as_str);
                        kept.goes(to);
                        fresh.goes(to);
                        strayed |= kept.now != home.now;
                    }
                    // `then cd web`, `do cd web`: somewhere this reader does not follow. A subshell's own `cd` ends with it.
                    Some(first) if !first.starts_with('(') && words.iter().any(|w| w == "cd") => {
                        kept.goes(None);
                        fresh.goes(None);
                        strayed = true;
                    }
                    Some(_)
                        if asked
                            && known
                            && !elsewhere
                            && !tool.interrupted
                            && tool.ok.is_some()
                            && kept.now == home.now
                            && fresh.now == home.now =>
                    {
                        let plain: Vec<String> = crate::nudge::command_scope(&words, line).split(' ').map(String::from).collect();
                        let check = plain.join(" ");
                        if repeatable(&plain) && !out.contains(&check) {
                            out.push(check);
                        }
                    }
                    _ => {}
                }
            }
        }
        // A call that failed, never ended or went to the background may have stopped before the `cd` that brings it back.
        if strayed && (tool.ok != Some(true) || tool.interrupted || tool.input["run_in_background"] == true) {
            kept = Stands { now: None, before: None };
        }
        if let Some(agents) = agents {
            kept = agents;
        }
    }
    out
}

/// The checks a refused done names and already ran, when all it lacks is their exit, hidden by a pipe or a `;`: passing,
/// they would prove it whole, so Faber runs them itself instead of sending the agent back. None when anything else is
/// missing. `runs` says whether Faber's checks take a command.
pub fn rerun(c: &Conversation, summary: &ConclusionSummary, root: &str, runs: impl Fn(&str) -> bool) -> Option<Vec<String>> {
    let now = assess(c, summary, root)?;
    // A check that failed after the last edit is a failure already; running it again would only fish for a pass.
    if now.problems.is_empty() || now.proof.failed {
        return None;
    }
    let plan = crate::conversation_state::fresh_plan(c).or(c.plan.as_ref().filter(|p| p.contract.is_some()));
    let batch = plan.and_then(|p| p.contract.as_ref()).and_then(|contract| contract.batch.as_ref());
    let unproven = summary.requirements.iter().zip(&now.requirements).filter(|(_, ok)| !**ok).map(|(r, _)| r.proof.as_str());
    let steps = plan.iter().flat_map(|p| &p.steps).filter_map(|s| s.check.as_deref());
    let named: Vec<String> =
        unproven.chain(steps).chain(batch.map(|b| b.integrated_check.as_str())).map(|proof| command_text(named_command(proof))).collect();
    let commands: Vec<String> =
        ran_in_project(c, root).into_iter().filter(|check| runs(check) && named.iter().any(|n| cites_command(n, check))).collect();
    if commands.is_empty() {
        return None;
    }
    let checks = crate::model::VerifyChecks { passed: commands.clone(), failed: vec![] };
    let passing = ToolUse {
        id: OWN_RUN.into(),
        name: crate::nudge::TOOL.into(),
        ok: Some(true),
        output: Some(crate::nudge::RAN.into()),
        verify_checks: Some(checks.into()),
        started: Some(u64::MAX),
        ..Default::default()
    };
    assess_with(c, summary, root, Some(&passing))?.problems.is_empty().then_some(commands)
}

/// Strict receipt matching for an executable `PlanStep.check`: a compound `a && b` check requires every segment to have
/// passed, and a weaker command (`cargo test`) never satisfies a flag-qualified check (`cargo test --all-features`).
fn matches_step_check(check: &str, receipts: &[Receipt]) -> bool {
    let trimmed = check.trim();
    if trimmed.is_empty() {
        return true;
    }
    let parts: Vec<&str> = named_command(trimmed).split("&&").map(str::trim).filter(|s| !s.is_empty()).collect();
    if parts.is_empty() {
        return false;
    }
    parts.iter().all(|part| {
        let exact = command_text(part);
        if matches!(
            exact.to_ascii_lowercase().as_str(),
            "verify" | "verify fast" | "verify full" | "check" | "checks" | "look" | "looked" | "screenshot"
        ) {
            return matches(part, receipts);
        }
        receipts.iter().any(|r| match r.kind {
            Kind::Verify => r.commands.iter().any(|c| c.split_whitespace().eq(part.trim_matches('`').split_whitespace())),
            Kind::Run | Kind::Check => r.commands.iter().any(|c| c == &exact),
            Kind::Look => false,
        })
    })
}

/// Whether the request under way edited any source file.
pub fn has_source_edits(c: &Conversation, root: &str) -> bool {
    request(c).iter().filter(|m| m.role == Role::Assistant).flat_map(|m| m.tools.iter().flatten()).any(|t| edits_source(t, root))
}

/// Whether Faber's own `verify` tool passed after the last source edit and no later check failed. Faber's run of a check the
/// conclusion named is not it: that one covers the check alone, never the project's list.
pub fn has_passing_verify_after_last_edit(c: &Conversation, root: &str) -> bool {
    let tools: Vec<&ToolUse> = request(c).iter().filter(|m| m.role == Role::Assistant).flat_map(|m| m.tools.iter().flatten()).collect();
    let Some(last_edit) = tools.iter().rposition(|t| edits_source(t, root)) else { return false };
    let own = after_write(tools[last_edit], root);
    let after: Vec<&ToolUse> = own.iter().chain(tools[last_edit + 1..].iter().copied()).collect();
    if !failing_checks(&after, root).is_empty() {
        return false;
    }
    after.iter().any(|t| !t.declined && !own_run(t) && crate::nudge::judged(t) == Some(true))
}

/// Whether any passing check command or `verify` ran after the last source edit and no check failed since.
pub fn has_check_receipt_after_last_edit(c: &Conversation, root: &str) -> bool {
    let tools: Vec<&ToolUse> = request(c).iter().filter(|m| m.role == Role::Assistant).flat_map(|m| m.tools.iter().flatten()).collect();
    let Some(last_edit) = tools.iter().rposition(|t| edits_source(t, root)) else { return false };
    let own = after_write(tools[last_edit], root);
    let after: Vec<&ToolUse> = own.iter().chain(tools[last_edit + 1..].iter().copied()).collect();
    if !failing_checks(&after, root).is_empty() {
        return false;
    }
    after.iter().filter_map(|t| receipt(t)).any(|r| matches!(r.kind, Kind::Check | Kind::Verify))
}

/// The bounded tail of a failed check's output, kept short so repair turns get the exact error without bloating context.
fn failure_snippet(tool: &ToolUse) -> Option<String> {
    let raw = tool.failure_tail.as_deref().or(tool.output.as_deref())?.trim();
    if raw.is_empty() {
        return None;
    }
    let count = raw.chars().count();
    let tail = if count <= FAILURE_SNIPPET_CHARS {
        raw
    } else {
        let start = raw.char_indices().nth(count - FAILURE_SNIPPET_CHARS).map_or(0, |(i, _)| i);
        let slice = &raw[start..];
        slice.find('\n').map_or(slice, |nl| &slice[nl + 1..]).trim()
    };
    (!tail.is_empty()).then(|| tail.to_string())
}

/// Each unsettled failing check with its exit code and bounded error tail when recorded on the tool call.
fn failing_details(after: &[&ToolUse], failing: &[Vec<String>], root: &str) -> Vec<String> {
    failing
        .iter()
        .map(|keys| {
            let label = keys.join(" && ");
            let matched = after.iter().rev().find(|t| {
                check_verdict(t) == Some(false) && {
                    let tool_keys = check_keys(t, root);
                    keys.iter().any(|k| tool_keys.contains(k))
                }
            });
            let Some(tool) = matched else { return label };
            let mut out = label;
            if let Some(code) = tool.exit_code {
                out.push_str(&format!(" (exit {code})"));
            }
            if let Some(snippet) = failure_snippet(tool) {
                out.push_str(": ");
                out.push_str(&snippet);
            }
            out
        })
        .collect()
}

/// What Faber reads behind a done conclusion, and what it would tell the agent (English, empty when all is proven).
pub struct Assessment {
    pub proof: Proof,
    pub requirements: Vec<bool>,
    pub problems: Vec<String>,
}

fn passing_receipt(tool: &ToolUse, failing: &[Vec<String>], root: &str) -> Option<Receipt> {
    if crate::nudge::judged(tool) != Some(true) {
        let stale = check_verdict(tool) == Some(true)
            && check_keys(tool, root).iter().any(|key| failing.iter().flatten().any(|failed| failed == key));
        return if stale { None } else { receipt(tool) };
    }
    if failing.iter().flatten().any(|key| key == "verify") {
        return None;
    }
    let mut result = receipt(tool)?;
    if !failing.is_empty() {
        result.commands.retain(|c| !failing.iter().flatten().any(|f| *f == verify_key(c)));
        if result.commands.is_empty() {
            return None;
        }
    }
    Some(result)
}

/// Check the joined pilot in the lead's copy, after its plan state and any source edits.
pub fn batch_check_passed(c: &Conversation, check: &str, root: &str, since: u64) -> bool {
    let tools: Vec<_> = request(c).iter().filter(|m| m.role == Role::Assistant).flat_map(|m| m.tools.iter().flatten()).collect();
    let last_edit = tools.iter().rposition(|tool| edits_source(tool, root));
    let own = last_edit.and_then(|at| after_write(tools[at], root));
    let after: Vec<_> = own.iter().chain(tools[last_edit.map_or(0, |at| at + 1)..].iter().copied()).collect();
    let failing = failing_checks(&after, root);
    let receipts: Vec<_> = after
        .iter()
        .filter(|tool| tool.started.is_some_and(|at| at > since))
        .filter_map(|tool| passing_receipt(tool, &failing, root))
        .collect();
    matches_step_check(check, &receipts)
}

/// Weigh a done conclusion against the request's own calls. None when the request edited no source file: an answer or a
/// note needs no receipt, unless the lead declared a batch.
pub fn assess(c: &Conversation, summary: &ConclusionSummary, root: &str) -> Option<Assessment> {
    assess_with(c, summary, root, None)
}

/// [`assess`] as it would read with one more call at the end.
fn assess_with(c: &Conversation, summary: &ConclusionSummary, root: &str, next: Option<&ToolUse>) -> Option<Assessment> {
    let saved_batch = c.plan.as_ref().filter(|p| p.contract.as_ref().is_some_and(|contract| contract.batch.is_some()));
    let plan = crate::conversation_state::fresh_plan(c).or(saved_batch);
    let batch = saved_batch.and_then(|p| p.contract.as_ref()).and_then(|contract| contract.batch.as_ref());
    let tools: Vec<&ToolUse> = request(c).iter().filter(|m| m.role == Role::Assistant).flat_map(|m| m.tools.iter().flatten()).collect();
    let last_edit = tools.iter().rposition(|t| edits_source(t, root));
    if last_edit.is_none() && batch.is_none() {
        return None;
    }
    // A shell call that writes and then tests (`cp new.js form.js && npm test`) proves its own edit.
    let own = last_edit.and_then(|at| after_write(tools[at], root));
    let after: Vec<&ToolUse> = own.iter().chain(tools[last_edit.map_or(0, |at| at + 1)..].iter().copied()).chain(next).collect();
    let failing = failing_checks(&after, root);
    // A shell call that went on after its write may have pictured it: its files say when it ended, any other call its end.
    let edited = last_edit.and_then(|at| tools[at].made.filter(|_| own.is_some()).or(tools[at].ended));
    let receipts: Vec<Receipt> =
        after.iter().filter_map(|tool| passing_receipt(tool, &failing, root)).chain(pictures(&after, edited)).collect();
    let failing_desc = failing_details(&after, &failing, root);
    let failed = !failing_desc.is_empty();
    let confirmed: Vec<bool> = summary.requirements.iter().map(|r| matches(&r.proof, &receipts)).collect();
    let mut missing: Vec<String> = summary
        .requirements
        .iter()
        .zip(&confirmed)
        .filter(|(_, ok)| !**ok)
        .map(|(r, _)| r.asked.chars().take(ASK_CHARS).collect())
        .collect();
    let facts = guard::facts(&tools, &asked(c), plan, root);
    let said =
        normal(&[&summary.did, &summary.result, &summary.not_done, &summary.assumed, &summary.verified].map(|s| s.as_str()).join(" "));
    let explained = |f: &Fact| f.files().iter().all(|file| said.contains(&normal(file.rsplit('/').next().unwrap_or(file))));
    let mut problems = vec![];
    if failed {
        problems.push(format!("a check after your last edit failed and has not passed since: {}", failing_desc.join(", ")));
    }
    if summary.requirements.is_empty() {
        problems.push("requirements is empty: list each thing the person asked, with the command, verify or look that proves it".into());
    }
    if receipts.is_empty() {
        problems.push("nothing ran after your last edit: no check, command or look".into());
    }
    for (r, ok) in summary.requirements.iter().zip(&confirmed) {
        if !ok {
            problems.push(match r.proof.trim() {
                "" => format!("\"{}\" names no proof", r.asked),
                proof => format!("\"{}\": \"{proof}\" matches nothing your tools ran after the last edit", r.asked),
            });
        }
    }
    // A step the person redirected the agent from, named in left_out (its words or id), is dropped work: it owes no check.
    let dropped = normal(&summary.left_out);
    if let Some(plan) = plan {
        for step in &plan.steps {
            let Some(check) = step.check.as_deref().map(str::trim).filter(|s| !s.is_empty()) else { continue };
            let by_text = !step.text.trim().is_empty() && dropped.contains(&normal(&step.text));
            let by_id = !step.id.is_empty() && dropped.split_whitespace().any(|w| w == normal(&step.id));
            if by_text || by_id {
                continue;
            }
            if !matches_step_check(check, &receipts) {
                let item: String = format!("{}: {check}", step.text).chars().take(ASK_CHARS).collect();
                if !missing.contains(&item) {
                    missing.push(item);
                }
                problems.push(format!("plan step \"{}\": check \"{check}\" has not passed after the last edit", step.text));
            }
        }
        if let Some(batch) = batch {
            let mut proof = crate::batch::BatchProof::new(batch.items.keys().cloned());
            for step in plan.steps.iter().filter(|s| batch.items.contains_key(&s.id)) {
                let passed = step.state == crate::model::StepState::Done
                    && step.check.as_deref().is_some_and(|check| matches_step_check(check, &receipts));
                proof.record_piece_proof(&step.id, passed);
            }
            let since = batch.changed_after.values().copied().max().unwrap_or(plan.at);
            let integrated_receipts: Vec<_> = after
                .iter()
                .filter(|tool| tool.started.is_some_and(|at| at > since))
                .filter_map(|tool| passing_receipt(tool, &failing, root))
                .filter(|receipt| matches!(receipt.kind, Kind::Verify | Kind::Check))
                .collect();
            proof.record_integrated_proof(matches_step_check(&batch.integrated_check, &integrated_receipts));
            if !proof.is_complete() {
                missing.push(batch.integrated_check.chars().take(ASK_CHARS).collect());
                problems.push(format!(
                    "batch proof is incomplete: finish and check every piece, then run \"{}\" on the combined work after the last change",
                    batch.integrated_check
                ));
            }
        }
    }
    if !summary.could_not_reach.is_empty() {
        missing.push(summary.could_not_reach.chars().take(ASK_CHARS).collect());
        problems.push(format!("you could not reach {}, so the request is not done", summary.could_not_reach));
    }
    problems.extend(facts.iter().filter(|f| !explained(f)).map(|f| format!("{}; restore it, or say why in not_done", f.told())));
    let total = summary.requirements.len() as u32;
    let proof = Proof {
        confirmed: confirmed.iter().filter(|ok| **ok).count() as u32,
        total,
        missing,
        unchecked: receipts.is_empty(),
        failed,
        facts,
        no_check: false,
        labelled: false,
    };
    Some(Assessment { proof, requirements: confirmed, problems })
}

/// What the agent reads when its done conclusion is refused.
pub fn refusal(problems: &[String]) -> String {
    format!(
        "{REFUSED}: If Verify already passed after your last edit, cite the exact command from its report for each requirement it actually tested. {}. Run any missing or failing check by itself, with no pipe and nothing after it, until it exits 0. Name the proof (the command, verify, or look), or conclude needs_you if only the person can resolve it. After {MAX_ASKS} failed attempts, Faber stops the task as needs_you (never done).",
        problems.join("; ")
    )
}

/// Whether the screen has something to say under the conclusion.
pub fn worth_showing(p: &Proof) -> bool {
    p.total > 0 || p.labelled || !p.facts.is_empty() || p.failed || p.no_check
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Requirement;
    use serde_json::json;

    fn tool(name: &str, input: serde_json::Value, ok: bool) -> ToolUse {
        serde_json::from_value(json!({"id": "t", "name": name, "input": input, "ok": ok})).unwrap()
    }
    fn edit(path: &str) -> ToolUse {
        tool("Edit", json!({"file_path": path, "old_string": "a", "new_string": "b"}), true)
    }
    fn bash(command: &str, ok: bool) -> ToolUse {
        tool("Bash", json!({"command": command}), ok)
    }
    fn conversation(tools: Vec<ToolUse>) -> Conversation {
        let mut c: Conversation = serde_json::from_value(json!({
            "id": "c", "title": "", "area": "project", "createdAt": 0, "updatedAt": 0,
            "messages": [
                {"id": "u", "role": "user", "text": "Add a blue Save button and keep the phone layout", "at": 1},
                {"id": "r", "role": "assistant", "text": "", "at": 2}
            ]
        }))
        .unwrap();
        c.messages[1].tools = Some(tools);
        c
    }
    fn summary(requirements: &[(&str, &str)]) -> ConclusionSummary {
        ConclusionSummary {
            did: "Added the button.".into(),
            result: "It is blue.".into(),
            verified: "Tests.".into(),
            requirements: requirements
                .iter()
                .map(|(a, p)| Requirement { asked: (*a).into(), proof: (*p).into(), confirmed: false })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn each_requirement_needs_a_receipt_after_the_last_edit() {
        let c = conversation(vec![
            bash("npm test", true),
            edit("/w/src/Save.tsx"),
            bash("npm test", true),
            bash("npx playwright screenshot --viewport-size=390,844 page.html", true),
        ]);
        let a = assess(
            &c,
            &summary(&[
                ("blue Save button", "npm test"),
                ("keep the phone layout", "npx playwright screenshot --viewport-size=390,844 page.html"),
                ("works offline", ""),
            ]),
            "/w",
        )
        .unwrap();
        assert_eq!(a.requirements, [true, true, false]);
        assert_eq!((a.proof.confirmed, a.proof.total), (2, 3));
        assert_eq!(a.proof.missing, ["works offline"]);
        assert_eq!(a.problems, ["\"works offline\" names no proof"]);
    }

    #[test]
    fn a_receipt_before_the_last_edit_or_a_failed_check_proves_nothing() {
        let c = conversation(vec![bash("npm test", true), edit("/w/src/Save.tsx")]);
        let a = assess(&c, &summary(&[("blue Save button", "npm test passed")]), "/w").unwrap();
        assert_eq!(a.requirements, [false]);
        assert!(a.proof.unchecked);
        let c = conversation(vec![edit("/w/src/Save.tsx"), bash("npm test", false)]);
        let a = assess(&c, &summary(&[]), "/w").unwrap();
        assert!(a.proof.failed);
        assert_eq!(
            a.problems,
            [
                "a check after your last edit failed and has not passed since: npm test",
                "requirements is empty: list each thing the person asked, with the command, verify or look that proves it",
                "nothing ran after your last edit: no check, command or look"
            ]
        );
    }

    #[test]
    fn verify_receipts_name_only_covered_commands_after_the_last_edit() {
        let report = "Faber ran the fast checks of this folder in 0.2 s: 1 passed, 1 unchanged since it passed, 1 left out (no changed file it reads).\n\npassed: node --test (0.2 s)\nunchanged since it passed: npm run lint\nleft out: cargo test\n\nThe whole output is in .faber/verify/log.";
        let verify = ToolUse { output: Some(report.into()), ..tool(crate::nudge::TOOL, json!({}), true) };
        let requirements = summary(&[("suite", "node --test"), ("lint", "npm run lint"), ("native", "cargo test")]);
        let assess_calls = |calls| assess(&conversation(calls), &requirements, "/w").unwrap().requirements;
        let edit = || edit("/w/src/a.js");
        assert_eq!(assess_calls(vec![edit(), verify.clone()]), [true, true, false]);
        assert_eq!(assess_calls(vec![verify.clone(), edit()]), [false; 3]);
        assert_eq!(assess_calls(vec![edit(), ToolUse { ok: Some(false), ..verify.clone() }]), [false; 3]);
        let receipts = [receipt(&verify).unwrap()];
        assert!(matches_step_check("node --test && npm run lint", &receipts));
        assert!(!matches_step_check("node --test --watch", &receipts));
        assert!(!matches_step_check("node --test && cargo test", &receipts));
    }

    #[test]
    fn a_misquoted_check_can_be_corrected_without_running_verify_again() {
        let report = format!("{}fast checks of this folder in 0.2 s: 1 passed.\npassed: node --test (0.2 s)", crate::nudge::RAN);
        let verify = ToolUse { output: Some(report), ..tool(crate::nudge::TOOL, json!({}), true) };
        let c = conversation(vec![edit("/w/src/index.mjs"), verify]);
        let wrong = assess(&c, &summary(&[("detects changed bytes", "Inspected src/index.mjs")]), "/w").unwrap();
        assert_eq!(wrong.requirements, [false]);
        let long_problem = format!("{} {}", wrong.problems[0], "x".repeat(2000));
        assert!(refusal(&[long_problem]).chars().take(2000).collect::<String>().contains("If Verify already passed"));
        let corrected = assess(&c, &summary(&[("detects changed bytes", "node --test")]), "/w").unwrap();
        assert!(corrected.problems.is_empty(), "{:?}", corrected.problems);
    }

    #[test]
    fn a_clipped_verify_preview_cannot_invent_or_drop_structured_commands() {
        let prefix = format!("{}fast checks: 2 passed.\n", crate::nudge::RAN);
        let last = "\nunchanged since it passed: node --test";
        let preview = format!("{prefix}{}{last}", "x".repeat(crate::events::TOOL_OUTPUT_CHARS - prefix.len() - last.len()));
        let mut verify = ToolUse { output: Some(preview), ..tool(crate::nudge::TOOL, json!({}), true) };
        assert!(verify_commands(&verify).is_empty(), "a clipped legacy line cannot name a command");
        verify.verify_checks = Some(
            crate::model::VerifyChecks { passed: vec!["node --test integration.mjs".into(), "npm run lint".into()], failed: vec![] }.into(),
        );
        let a = assess(
            &conversation(vec![edit("/w/a.js"), verify]),
            &summary(&[("full", "node --test"), ("specific", "node --test integration.mjs"), ("lint", "npm run lint")]),
            "/w",
        )
        .unwrap();
        assert_eq!(a.requirements, [false, true, true]);
    }

    #[test]
    fn skipped_checks_do_not_revive_stale_verify_receipts() {
        let verify = |rows: &str| ToolUse {
            output: Some(format!("Faber ran the fast checks of this folder in 1.0 s:\n\n{rows}")),
            ..tool(crate::nudge::TOOL, json!({}), true)
        };
        let suite = verify("passed: node --test (0.2 s)");
        let lint = verify("passed: npm run lint (0.1 s)\nleft out: node --test");
        let mut calls = vec![edit("/w/a.js"), suite.clone(), bash("node --test", false), lint];
        let requirements = summary(&[("suite", "node --test"), ("lint", "npm run lint")]);
        let a = assess(&conversation(calls.clone()), &requirements, "/w").unwrap();
        assert!(a.proof.failed);
        assert_eq!(a.requirements, [false, true]);
        calls.push(suite);
        let a = assess(&conversation(calls), &requirements, "/w").unwrap();
        assert!(!a.proof.failed);
        assert_eq!(a.requirements, [true, true]);
    }

    #[test]
    fn fast_verify_settles_only_the_same_failed_command() {
        let check = "node --test A.mjs";
        let failed = ToolUse {
            verify_checks: Some(crate::model::VerifyChecks { passed: vec![], failed: vec![check.into()] }.into()),
            output: Some("Faber ran the fast checks: 1 failed".into()),
            ..tool(crate::nudge::TOOL, json!({}), false)
        };
        let pass = |command: &str| ToolUse {
            output: Some(format!("Faber ran the fast checks: 1 passed\n\npassed: {command} (0.2 s)")),
            ..tool(crate::nudge::TOOL, json!({}), true)
        };
        for failure in [failed, bash(check, false)] {
            let mut calls = vec![edit("/w/a.js"), pass(check), failure, pass("node --test a.mjs")];
            let req = summary(&[("suite A", check)]);
            let a = assess(&conversation(calls.clone()), &req, "/w").unwrap();
            assert!(a.proof.failed);
            assert_eq!(a.requirements, [false]);
            calls.push(pass("node  --test   A.mjs"));
            let a = assess(&conversation(calls), &req, "/w").unwrap();
            assert!(!a.proof.failed);
            assert_eq!(a.requirements, [true]);
        }
    }

    #[test]
    fn verify_and_look_are_named_by_kind() {
        let verify = ToolUse { output: Some(format!("{}fast checks", crate::nudge::RAN)), ..tool(crate::nudge::TOOL, json!({}), true) };
        let c = conversation(vec![edit("/w/src/a.rs"), verify, tool(crate::browser::TOOL, json!({"url": "http://localhost"}), true)]);
        let a = assess(&c, &summary(&[("saves", "verify fast"), ("shows", "look at the page on a phone")]), "/w").unwrap();
        assert_eq!(a.requirements, [true, true]);
        assert!(a.problems.is_empty());
    }

    #[test]
    fn a_headless_browser_picture_or_scripted_walk_proves_a_look_or_a_check() {
        // Found in a three-way benchmark on 2026-11-28: every frontend done that followed frontend-proof's own headless
        // recipe was refused, because its pictures and walks ran through the shell and the proofs were told in words.
        let chrome = r#""/c/Program Files/Google/Chrome/Application/chrome.exe""#;
        let shot = bash(
            &format!("{chrome} --headless --disable-gpu --screenshot=.faber/verify/look/phone.png --window-size=390,844 p.html"),
            true,
        );
        let walk = bash(&format!("{chrome} --headless --virtual-time-budget=3000 --dump-dom t.html > .faber/verify/look/out.txt"), true);
        let s = summary(&[
            ("sidebar collapses", "phone screenshot with the menu opened"),
            ("theme remembered", "scripted checks: theme saved, read back from storage"),
            ("layout", "look"),
            ("sorts", "check"),
            ("both", "the scripted checks plus desktop and phone screenshots"),
        ]);
        let c = conversation(vec![edit("/w/src/app.js"), shot.clone(), walk.clone()]);
        assert_eq!(assess(&c, &s, "/w").unwrap().requirements, [true; 5]);
        // A picture alone does not prove a walk, and neither proves anything from before the last edit.
        let c = conversation(vec![edit("/w/src/app.js"), shot.clone()]);
        assert_eq!(assess(&c, &s, "/w").unwrap().requirements, [true, false, true, false, false]);
        let c = conversation(vec![shot, walk, edit("/w/src/app.js"), bash("ls", true)]);
        assert_eq!(assess(&c, &s, "/w").unwrap().requirements, [false; 5]);
        // Words with no receipt behind them stay unproven.
        let c = conversation(vec![edit("/w/src/app.js"), bash("npm run build", true)]);
        assert_eq!(assess(&c, &summary(&[("menu", "phone screenshot with the menu opened")]), "/w").unwrap().requirements, [false]);
        // A shell variable holding the browser, as the agents write it, with a multi-line script around it.
        let script = "cd .faber/verify/look && C=\"/c/chrome.exe\"; U=\"file:///$(cygpath -m $PWD)\"\n\"$C\" --headless --screenshot=\"$PWD/p.png\" --window-size=390,844 \"$U/p.html\" 2>/dev/null";
        let c = conversation(vec![edit("/w/src/app.js"), bash(script, true)]);
        assert_eq!(assess(&c, &summary(&[("phone", "phone screenshot")]), "/w").unwrap().requirements, [true]);
        // Found by the cross-vendor review: text that only names a browser, a browser behind `||`, a kind inside a
        // command's name, and a second kind with no receipt prove nothing; an exact command still proves itself.
        let mut s = summary(&[("look", "look")]);
        for fake in [
            "echo 'chrome --headless --dump-dom --screenshot=x.png'",
            "true || chrome --headless --screenshot=x.png",
            "printf chrome --headless --screenshot=x.png",
            "echo '/usr/bin/chrome --headless --screenshot=x.png'",
        ] {
            assert_eq!(
                assess(&conversation(vec![edit("/w/src/app.js"), bash(fake, true)]), &s, "/w").unwrap().requirements,
                [false],
                "{fake}"
            );
        }
        let c = conversation(vec![edit("/w/src/app.js"), bash("npm test", true)]);
        s = summary(&[("payments", "npm run check:payments"), ("all", "npm run check")]);
        assert_eq!(assess(&c, &s, "/w").unwrap().requirements, [false, false]);
        let c = conversation(vec![edit("/w/src/app.js"), bash("npm run build", true)]);
        s = summary(&[("built and seen", "npm run build plus screenshots"), ("built", "npm run build")]);
        assert_eq!(assess(&c, &s, "/w").unwrap().requirements, [false, true]);
        let c = conversation(vec![edit("/w/src/app.js"), bash(&format!("{chrome} --headless --screenshot=x.png"), true)]);
        s = summary(&[("checkout", "pictures and checks confirm checkout")]);
        assert_eq!(assess(&c, &s, "/w").unwrap().requirements, [false]);
        let c = conversation(vec![edit("/w/src/app.js"), bash("check-layout.sh", true)]);
        assert_eq!(assess(&c, &summary(&[("layout", "check-layout.sh")]), "/w").unwrap().requirements, [true]);
    }

    #[test]
    fn no_source_edit_needs_no_proof_and_a_done_after_edits_names_its_requirements() {
        assert!(assess(&conversation(vec![edit("/w/README.md")]), &summary(&[]), "/w").is_none());
        let c = conversation(vec![edit("/w/src/a.rs"), bash("cargo test", true)]);
        let a = assess(&c, &summary(&[]), "/w").unwrap();
        assert_eq!(a.problems.len(), 1, "something ran, but nothing says what it proves: {:?}", a.problems);
        let a = assess(&c, &summary(&[("fix a", "cargo test")]), "/w").unwrap();
        assert!(a.problems.is_empty() && worth_showing(&a.proof));
    }

    #[test]
    fn native_powershell_receipts_name_the_command_executed_inside_the_wrapper() {
        let call = |script| powershell(script, true);
        let c = conversation(vec![edit("/w/invoice.mjs"), call("node --test"), call("git diff --exit-code HEAD -- README.md")]);
        let summary = summary(&[("tests the invoice", "node --test"), ("keeps the README", "git diff --exit-code HEAD -- README.md")]);
        let a = assess(&c, &summary, "/w").unwrap();
        assert_eq!(a.requirements, [true, true], "{:?}", a.problems);

        let c = conversation(vec![edit("/w/invoice.mjs"), call("node --test && git diff --exit-code HEAD -- README.md")]);
        assert_eq!(assess(&c, &summary, "/w").unwrap().requirements, [true, true]);
        // The live invoice pilot checked each native exit code before starting the next command.
        let guarded = "node --test\nif ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }\ngit diff --exit-code HEAD -- README.md";
        let c = conversation(vec![edit("/w/invoice.mjs"), call(guarded)]);
        assert_eq!(assess(&c, &summary, "/w").unwrap().requirements, [true, true]);
        for script in [
            "echo node --test && echo git diff --exit-code HEAD -- README.md",
            "node --test; git diff --exit-code HEAD -- README.md; exit 0",
            "node --test && git diff --exit-code HEAD -- README.md || exit 0",
            "exit 0 && node --test && git diff --exit-code HEAD -- README.md",
            "node --test\nif ($LASTEXITCODE -ne 0) { exit 0 }\ngit diff --exit-code HEAD -- README.md",
            "node --test\ngit diff --exit-code HEAD -- README.md",
            r#""node --test" && "git diff --exit-code HEAD -- README.md""#,
            "cmd /c echo --% && node --test && git diff --exit-code HEAD -- README.md",
        ] {
            let c = conversation(vec![edit("/w/invoice.mjs"), call(script)]);
            assert_eq!(assess(&c, &summary, "/w").unwrap().requirements, [false, false], "{script}");
        }
        let c = conversation(vec![edit("/w/invoice.mjs"), powershell("node --test && git diff --exit-code HEAD -- README.md", false)]);
        assert_eq!(assess(&c, &summary, "/w").unwrap().requirements, [false, false]);

        for (script, expected) in [("npm test", Kind::Check), ("npm test; exit 0", Kind::Run)] {
            assert_eq!(receipt(&call(script)).unwrap().kind, expected);
        }
        let bypass = tool("commandExecution", json!("pwsh.exe -NoLogo -ExecutionPolicy Bypass -c 'npm test; exit 0'"), true);
        assert_eq!(receipt(&bypass).unwrap().kind, Kind::Run);
        assert_eq!(check_verdict(&powershell("cargo test 2>&1", false)), Some(false));
        let test_path = "Test-Path absent.mjs";
        assert!(!matches(test_path, &[receipt(&call(test_path)).unwrap()]));
    }

    #[test]
    fn reply_checks_keep_the_latest_confirmed_result_per_command() {
        let mut reply = Message::new("r".into(), Role::Assistant, String::new(), 1);
        let mut later = powershell("cargo test", true);
        later.ended = Some(40);
        let mut earlier = powershell("cargo test", false);
        earlier.ended = Some(30);
        let mut refused = powershell("cargo fmt --check", false);
        refused.declined = true;
        reply.tools = Some(vec![later, earlier, powershell("npm run lint", false), refused]);
        assert_eq!(reply_checks(&reply), vec![("cargo test".into(), true), ("npm run lint".into(), false)]);
    }

    #[test]
    fn reply_checks_do_not_guess_which_command_in_a_chain_failed() {
        let mut reply = Message::new("r".into(), Role::Assistant, String::new(), 1);
        let command = "npm run lint && npm test";
        let chain = |ok| tool("Bash", json!({ "command": command }), ok);
        reply.tools = Some(vec![chain(false)]);
        assert_eq!(reply_checks(&reply), vec![(command.into(), false)]);
        reply.tools.as_mut().unwrap().push(chain(true));
        assert_eq!(reply_checks(&reply), vec![("npm run lint".into(), true), ("npm test".into(), true)]);
    }

    fn powershell(script: &str, ok: bool) -> ToolUse {
        tool("commandExecution", json!(format!(r#""C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command '{script}'"#)), ok)
    }

    #[test]
    fn native_powershell_copy_invalidates_earlier_proof() {
        let summary = summary(&[("tests the invoice", "node --test")]);
        for (script, expected) in [
            ("cp b.mjs invoice.mjs", false),
            ("Copy-Item -Force C:/tmp/b.mjs invoice.mjs", false),
            ("Copy-Item -Destination invoice.mjs -Path C:/tmp/b.mjs", false),
            (r#"Set-Content -Value "new content" -LiteralPath invoice.mjs"#, false),
            ("Set-Content -Value 'new content' invoice.mjs", false),
            (r#"(Get-Content source.mjs) -replace "x", "y" | Set-Content -Encoding utf8 invoice.mjs"#, false),
            ("Remove-Item -Force invoice.mjs", false),
            ("New-Item -ItemType File invoice.mjs", false),
            ("node --test && Copy-Item b.mjs invoice.mjs", false),
            ("Copy-Item b.mjs invoice.mjs && node --test", true),
            ("Copy-Item b.mjs invoice.mjs; node --test; exit 0", false),
        ] {
            let c = conversation(vec![edit("invoice.mjs"), powershell("node --test", true), powershell(script, true)]);
            assert_eq!(assess(&c, &summary, "/w").unwrap().requirements, [expected], "{script}");
        }
        // The other vendor's agent has a shell tool of that name, whose input is the script itself.
        let direct = |script: &str| tool("PowerShell", json!({ "command": script }), true);
        for (script, expected) in [("Set-Content -Path invoice.mjs -Value 'new content'", false), ("Get-Content invoice.mjs", true)] {
            let c = conversation(vec![edit("invoice.mjs"), direct("node --test"), direct(script)]);
            assert_eq!(assess(&c, &summary, "/w").unwrap().requirements, [expected], "{script}");
        }
        assert_eq!(guard::deleted_by_command(&powershell("Remove-Item tests/invoice.test.mjs", true)), ["tests/invoice.test.mjs"]);
    }

    #[test]
    fn could_not_reach_and_unexplained_facts_are_problems() {
        let skip =
            tool("Edit", json!({"file_path": "/w/src/pay.test.ts", "old_string": "it('pays'", "new_string": "it.skip('pays'"}), true);
        let c = conversation(vec![skip, bash("npm test", true)]);
        let mut s = summary(&[("pays", "npm test")]);
        s.could_not_reach = "the payments key".into();
        let a = assess(&c, &s, "/w").unwrap();
        assert_eq!(a.proof.missing, ["the payments key"]);
        assert_eq!(a.problems.len(), 2, "{:?}", a.problems);
        assert!(a.problems[1].starts_with("a test was turned off in src/pay.test.ts"));
        s.could_not_reach.clear();
        s.not_done = "pay.test.ts is skipped until the sandbox is back".into();
        assert!(assess(&c, &s, "/w").unwrap().problems.is_empty(), "a fact the conclusion explains is shown, not refused");
    }

    #[test]
    fn refusals_count_only_this_request() {
        let mut c = conversation(vec![]);
        c.messages[1].proof_asks = 1;
        let wake: Message =
            serde_json::from_value(json!({"id": "w", "role": "user", "text": "", "at": 3, "wake": {"why": "wake.conclusion"}})).unwrap();
        let reply: Message = serde_json::from_value(json!({"id": "r2", "role": "assistant", "text": "", "at": 4})).unwrap();
        c.messages.extend([wake, reply]);
        assert_eq!(refusals(&c), 1);
        c.messages.last_mut().unwrap().proof_asks = 1;
        assert_eq!(refusals(&c), 2, "a retry within the reply under way counts too");
        let user: Message = serde_json::from_value(json!({"id": "u2", "role": "user", "text": "next", "at": 5})).unwrap();
        c.messages.push(user);
        assert_eq!(refusals(&c), 0);
    }

    #[test]
    fn what_the_person_adds_while_it_runs_joins_the_request_and_a_passing_done_restarts_the_count() {
        let mut c = conversation(vec![]);
        let extra: Message =
            serde_json::from_value(json!({"id": "u2", "role": "user", "text": "also the footer", "at": 3, "joins": true})).unwrap();
        let reply: Message = serde_json::from_value(json!({"id": "r2", "role": "assistant", "text": "", "at": 4})).unwrap();
        c.messages.extend([extra, reply]);
        assert_eq!(
            asked(&c),
            "Add a blue Save button and keep the phone layout

also the footer"
        );
        assert_eq!(request(&c).len(), 3, "the first reply still belongs to the request");
        c.messages[1].proof_asks = 2;
        assert_eq!(refusals(&c), 2, "a message added mid-run does not give the gate a fresh budget");
        assert!(!crate::conversation_state::needs_conclusion(&c), "no work yet");
        let accepted: crate::model::WrapUp = serde_json::from_value(json!({"recap": "ok", "done": true})).unwrap();
        c.messages[1].wrap_up = Some(accepted);
        c.messages[3].proof_asks = 1;
        assert_eq!(refusals(&c), 1, "a done Faber accepted ends the count for the claim before it");
        c.messages[3].wrap_up = serde_json::from_value(json!({"recap": "ok", "done": true})).unwrap();
        assert_eq!(refusals(&c), 1, "the reply under way is never reset by its own claim");
    }

    /// Seen in the bench: an agent wrote the file through the shell and named the test it ran inside a `cd` chain.
    #[test]
    fn shell_writes_count_as_edits_and_chained_commands_are_receipts() {
        let write = bash(
            "cd \"E:/w\" && cat > form.js <<'EOF'
function render() {}
EOF",
            true,
        );
        let c = conversation(vec![write.clone()]);
        let a = assess(&c, &summary(&[]), "/w").expect("a heredoc into form.js is an edit");
        assert!(a.problems.iter().any(|p| p.starts_with("nothing ran")), "{:?}", a.problems);
        let mut ran = bash("cd \"E:/w\" && node test.js; echo exit $?", true);
        ran.output = Some(
            "all passed
exit 0"
                .into(),
        );
        let c = conversation(vec![write.clone(), ran.clone()]);
        let a = assess(&c, &summary(&[("blue button", "node test.js (exit 0) after the edit")]), "/w").unwrap();
        assert_eq!(a.requirements, vec![true], "{:?}", a.problems);
        ran.output = None;
        let c = conversation(vec![write, ran]);
        let a = assess(&c, &summary(&[("blue button", "node test.js (exit 0) after the edit")]), "/w").unwrap();
        assert_eq!(a.requirements, vec![false], "without the printed code the echo's own exit proves nothing");
        assert_eq!(written(&bash("echo hi > notes.txt && sed -i s/a/b/ src/a.rs", true), "/w"), vec!["src/a.rs".to_string()]);
        assert!(written(&bash("npm test 2>&1 | tee out.log", true), "/w").is_empty());
        let multi = bash(
            "cd /w
cat > csv.js <<'EOF'
const x = a > b.js
EOF
node test.js",
            true,
        );
        assert_eq!(written(&multi, "/w"), vec!["csv.js".to_string()], "a later line writes; a heredoc body is not a command");
        let failed_write = bash(
            "cat > cart.js <<'EOF'
x
EOF
false",
            false,
        );
        let c = conversation(vec![failed_write, bash("cd /w && npm test > /w/out.txt 2>&1", true)]);
        let a = assess(&c, &summary(&[("discount", "npm test (exit 0) after the edit")]), "/w")
            .expect("a failed shell call may still have written");
        assert_eq!(a.requirements, vec![true], "a redirected command still proves itself: {:?}", a.problems);
        assert!(written(&bash("git show HEAD:csv.js > /tmp/old.js", true), "/w").is_empty(), "a scratch copy is not an edit");
        assert_eq!(written(&bash("cp /tmp/new.js /w/form.js", true), "/w"), vec!["/w/form.js".to_string()]);
        let c = conversation(vec![bash("cp /tmp/new.js form.js && npm test", true)]);
        let a = assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap();
        assert_eq!(a.requirements, vec![true], "the call that wrote and tested proves its own edit");
    }

    /// From the 2026-12-24 benchmark: the script a call writes and then runs is named twice, and only the first is the write.
    #[test]
    fn a_script_written_and_run_in_one_call_keeps_its_run() {
        for (call, proof) in [
            ("cat > check.py <<'E'\nprint(1)\nE\npython check.py", "python check.py"),
            (
                "cat > migrate.mjs <<'E'\nx\nE\ncat > check.mjs <<'E'\ny\nE\nnode check.mjs && node migrate.mjs a.json",
                "node migrate.mjs a.json",
            ),
            ("sed -i 's/a/b/' calc.js; node calc.js", "node calc.js"),
        ] {
            let c = conversation(vec![edit("/w/a.js"), bash(call, true)]);
            let a = assess(&c, &summary(&[("it works", proof)]), "/w").unwrap();
            assert_eq!(a.requirements, [true], "{call}: {:?}", a.problems);
        }
        // The run before the write still proves nothing about the file as it is now.
        for call in
            ["node calc.js && cp new.js calc.js", "node calc.js; sed -i 's/a/b/' calc.js; ls", "cp new.js calc.js; node calc.js | tail"]
        {
            let c = conversation(vec![edit("/w/a.js"), bash(call, true)]);
            assert_eq!(assess(&c, &summary(&[("it works", "node calc.js")]), "/w").unwrap().requirements, [false], "{call}");
        }
    }

    /// What the gate does with a done: accepts it, runs the named checks itself, or sends the agent back.
    #[derive(Debug, PartialEq)]
    enum Gate {
        Done,
        Faber(Vec<String>),
        Back,
    }
    fn gate(tools: Vec<ToolUse>, proofs: &[&str]) -> Gate {
        let (c, s) = (conversation(tools), summary(&proofs.iter().map(|p| ("it works", *p)).collect::<Vec<_>>()));
        if assess(&c, &s, "F:/w").is_none_or(|a| a.problems.is_empty()) {
            return Gate::Done;
        }
        rerun(&c, &s, "F:/w", |_| true).map_or(Gate::Back, Gate::Faber)
    }
    /// A shell call from 10 to 100 whose files last changed at 40.
    fn shell(command: &str) -> ToolUse {
        ToolUse { started: Some(10), made: Some(40), ended: Some(100), ..bash(command, true) }
    }
    fn picture_of(path: &str, made: u64) -> ToolUse {
        ToolUse { made: Some(made), ..tool("Read", json!({"file_path": path}), true) }
    }

    /// The calls and proofs of the 2026-12-24 benchmark whose done was refused, cut to what the gate reads. None had a
    /// broken result. What is not a known check still goes back: Faber runs no other command by itself.
    #[test]
    fn the_dones_the_benchmark_had_refused() {
        let page =
            |rest: &str| shell(&format!("cat > calc.js <<'E'\nx\nE\ncat > calc.test.js <<'E'\ny\nE\ncat > index.html <<'E'\nz\nE\n{rest}"));
        let tests = || Gate::Faber(vec!["node --test".into()]);
        let own = "\"$C\" --headless --user-data-dir=\"$W/profile\"";
        for (name, tools, proofs, expected) in [
            (
                "a page pictured by a script kept outside the project",
                vec![
                    page(
                        "sed -i \"s/e && n(e))/e \\&\\& n(e))/\" index.html\nnode --test 2>&1 | tail -15\nP=\"F:/wt/proof\"; mkdir -p $P\ncat > $P/drive.mjs <<'E'\nx\nE\ntimeout 90 node $P/drive.mjs \"$(pwd -W)/index.html\"; git status --short",
                    ),
                    picture_of("F:/wt/proof/wide.png", 60),
                    shell("rm -rf F:/wt/proof; ls -d F:/wt/proof; ls"),
                ],
                vec!["look", "node --test"],
                tests(),
            ),
            (
                "the tests in the background beside the pictures",
                vec![
                    edit("F:/w/index.html"),
                    shell(
                        "sed -i 's|font: 3.5rem/1.1 serif;|font-size: 3.5rem;|' index.html; grep -n '#total {' index.html\nP=/f/wt/proof; rm -rf $P/profile\nnode --test 2>&1 | grep -E '^. (pass|fail)' & node $P/proof.mjs \"$(cygpath -m $P)\" & wait",
                    ),
                    picture_of("F:\\wt\\proof\\phone.png", 60),
                ],
                vec!["look", "node --test"],
                tests(),
            ),
            (
                "the tests before and after the fix, both filtered",
                vec![shell(
                    "cat > invoice.test.mjs <<'E'\nx\nE\necho BEFORE; node --test 2>&1 | grep -E \"^(ok|(pass|fail))\"\ncat > invoice.mjs <<'E'\ny\nE\necho AFTER; node --test 2>&1 | grep -E \"^(ok|(pass|fail))\"; git status --short",
                )],
                vec!["node --test", "node --test"],
                tests(),
            ),
            (
                "a script of the agent's own under a pipe",
                vec![shell("sed -i 's/a/b/' index.html\nbash .faber/verify/look/run.sh | grep -c PASS; git status --short")],
                vec!["bash .faber/verify/look/run.sh"],
                Gate::Back,
            ),
            (
                "a file only read back",
                vec![
                    shell("cat > todo.js <<'E'\nx\nE\nnode --test 2>&1 | tail -5"),
                    shell("cat >> README.md <<'E'\ny\nE\nhead -5 README.md\nnode todo.js list; rm tasks.json"),
                ],
                vec!["node --test", "head -5 README.md"],
                Gate::Back,
            ),
            (
                "the tests alone, of the same work",
                vec![
                    shell("cat > todo.js <<'E'\nx\nE\nnode --test 2>&1 | tail -5"),
                    shell("cat >> README.md <<'E'\ny\nE\nhead -5 README.md"),
                ],
                vec!["node --test"],
                tests(),
            ),
            (
                "pictures of a page drawn by a script in Faber's own proof folder",
                vec![
                    shell("cat > rainbow.html <<'E'\nx\nE"),
                    shell(
                        "L=.faber/verify/look\nsed -i 's/15px/16px/' $L/page.tpl\nsed -i 's/a/b/' $L/build.js\nbash $L/run.sh | grep -cE 'Correct'\nrm -rf $L/profile; git status --short",
                    ),
                    picture_of("F:/w/.faber/verify/look/both.png", 120),
                ],
                vec!["look"],
                Gate::Done,
            ),
            (
                "the migration run before a semicolon",
                vec![shell(
                    "cat > migrate.mjs <<'E'\nx\nE\nnode --test 2>&1 | tail -30\nnode migrate.mjs settings.json; echo \"exit $?\"; sha1sum settings.json\ngit diff; git status --short",
                )],
                vec!["node --test", "node migrate.mjs settings.json"],
                Gate::Back,
            ),
            (
                "one test file, filtered",
                vec![shell(
                    "sed -i \"/node:os/d\" summarize.test.mjs\nnode --test summarize.test.mjs | grep -E '^. (tests|pass|fail)'; git status --short; sha256sum sales.csv",
                )],
                vec!["node --test summarize.test.mjs"],
                Gate::Faber(vec!["node --test summarize.test.mjs".into()]),
            ),
            (
                "a walk, pictures and tests in one call",
                vec![
                    page(&format!(
                        "node --test 2>&1 | tail -12\nL=.faber/verify/look; mkdir -p $L\nW=\"$(pwd -W)/$L\"\ncat > $L/walk.js <<'E'\nx\nE\n{own} --dump-dom \"file:///$W/walk.html\" > $L/w.txt\n{own} --screenshot=\"$W/phone.png\" \"file:///$W/index.html\"\nls $L; git status --short"
                    )),
                    picture_of("F:/w/.faber/verify/look/phone.png", 60),
                    shell("sleep 1; rm -rf .faber/verify/look; rmdir .faber/verify .faber 2>/dev/null; git status --short --ignored"),
                ],
                vec!["check", "look", "node --test"],
                tests(),
            ),
            (
                "looks told in words, from a scratch folder in the project",
                vec![
                    page("node --test 2>&1 | tail -15\nmkdir .proof && cat > .proof/run.mjs <<'E'\nx\nE\ntimeout 90 node .proof/run.mjs"),
                    picture_of("F:\\w\\.proof\\wide.png", 60),
                    shell("rm -rf .proof; git status --short; node --test 2>&1 | grep -E \"^. (pass|fail)\""),
                ],
                vec!["look: index.html in headless Chrome, three expenses added by click and Enter", "node --test"],
                tests(),
            ),
            (
                "a color changed after the first pictures",
                vec![
                    picture_of("F:/w/.faber/verify/look/phone.png", 5),
                    ToolUse { ended: Some(9), ..edit("F:/w/index.html") },
                    shell(
                        "L=.faber/verify/look; mkdir -p $L\nprintf '<body>' > $L/phone.html\nnode --test 2>&1 | grep -E \". (pass|fail)\"; ls $L",
                    ),
                    shell("cat > .faber/verify/look/shot.py <<'E'\nx\nE\npython .faber/verify/look/shot.py; ls .faber/verify/look"),
                    picture_of("F:/w/.faber/verify/look/phone.png", 60),
                    shell("rm -rf .faber && git status --short"),
                ],
                vec!["look: desktop and phone screenshots after the color change", "node --test"],
                tests(),
            ),
            (
                "a walk script written after the tests",
                vec![
                    ToolUse { ended: Some(9), ..edit("F:/w/index.html") },
                    bash("node --test", true),
                    picture_of("F:/w/.faber/verify/look/desktop.png", 60),
                    shell("cat > .faber/verify/look/walk.py <<'E'\nx\nE\npython .faber/verify/look/walk.py"),
                ],
                vec!["look", "python .faber/verify/look/walk.py", "node --test"],
                Gate::Done,
            ),
            (
                "the tests cut to their last lines",
                vec![
                    edit("F:/w/invoice.test.mjs"),
                    shell(
                        "node --test 2>&1 | grep -E \"^(not ok|ok)\"\ncat > invoice.mjs <<'E'\nx\nE\necho --- after; node --test 2>&1 | tail -12; git status --short",
                    ),
                ],
                vec!["node --test"],
                tests(),
            ),
            (
                "a proof only told",
                vec![edit("F:/w/todo.js"), shell("node --test 2>&1 | tail -15; git status --short")],
                vec!["node --test", "wrote the Usage section in README.md"],
                Gate::Back,
            ),
            (
                "one color changed, walked and tested in one line",
                vec![
                    shell(
                        "sed -i 's/#f6f4ec/#edf4f0/' index.html && grep -c '#edf4f0' index.html && python .faber/verify/look/walk.py && node --test 2>&1 | grep -E \". (pass|fail)\"; rm -rf .faber/verify/look/profile",
                    ),
                    picture_of("F:/w/.faber/verify/look/desktop.png", 60),
                ],
                vec!["look", "node --test"],
                tests(),
            ),
            (
                "the browser's flags kept in a variable",
                vec![shell(
                    "cd F:/w; sed -i 's/a/b/' index.html; cd .faber/verify/look; W=$(pwd -W)\nF=\"--headless --user-data-dir=$W/profile\"\n\"$B\" $F --dump-dom \"file:///$W/walk.html\" > dom.txt 2>/dev/null; grep -c FAIL dom.txt\n\"$B\" $F --screenshot=\"$W/phone.png\" \"file:///$W/phone.html\" 2>/dev/null",
                )],
                vec!["check: scripted walk in headless Chrome, 10 of 10 passed", "look: desktop and phone screenshots"],
                Gate::Done,
            ),
            (
                "a check of the agent's own, deleted after it ran",
                vec![edit("F:/w/migrate.mjs"), shell("cat > check.tmp.mjs <<'E'\nx\nE\nnode check.tmp.mjs; rm -rf check.tmp.mjs t.tmp")],
                vec!["node check.tmp.mjs"],
                Gate::Back,
            ),
        ] {
            assert_eq!(gate(tools, &proofs), expected, "{name}");
        }
    }

    /// A picture shows the work only when it was made after the last edit, whenever it was opened.
    #[test]
    fn a_picture_from_before_the_last_edit_is_no_look() {
        let edited = |ended| ToolUse { ended, ..edit("F:/w/index.html") };
        assert_eq!(gate(vec![edited(Some(50)), picture_of("F:/w/a.png", 50)], &["look"]), Gate::Done);
        assert_eq!(gate(vec![edited(Some(50)), picture_of("F:/w/a.png", 49)], &["look"]), Gate::Back);
        // Nothing says when: a call from before Faber kept it, or a picture gone before it could be dated.
        assert_eq!(gate(vec![edited(None), picture_of("F:/w/a.png", 60)], &["look"]), Gate::Back);
        let undated = ToolUse { made: None, ..picture_of("F:/w/a.png", 0) };
        assert_eq!(gate(vec![edited(Some(50)), undated], &["look"]), Gate::Back);
        assert_eq!(gate(vec![edited(Some(50)), tool("Read", json!({"file_path": "F:/w/notes.md"}), true)], &["look"]), Gate::Back);
        // A write that ends its call has nothing after it to picture: the call's own end counts, not the file's time.
        assert_eq!(gate(vec![shell("cp new.html index.html"), picture_of("F:/w/a.png", 60)], &["look"]), Gate::Back);
    }

    #[test]
    fn a_call_is_dated_by_the_files_it_left() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().to_string_lossy().into_owned();
        std::fs::write(folder.path().join("a.js"), "x").unwrap();
        std::fs::write(folder.path().join("p.png"), "x").unwrap();
        let time = |tool: ToolUse| made(&tool, &root).map(|at| at > 1_000_000);
        assert_eq!(time(tool("Read", json!({"file_path": folder.path().join("p.png")}), true)), Some(true));
        assert_eq!(time(tool("Read", json!({"file_path": "a.js"}), true)), None, "only pictures are dated");
        assert_eq!(time(shell("cat > a.js <<'E'\nx\nE\nnode a.js")), Some(true));
        assert_eq!(
            time(shell("cat > a.js <<'E'\nx\nE\nP=/tmp/x; cat > $P/b.js <<'E'\ny\nE\nnode $P/b.js")),
            Some(true),
            "outside the project"
        );
        assert_eq!(time(shell("cat > gone.js; rm gone.js")), None);
        assert_eq!(time(shell("cat > $X/a.js; ls")), None, "nothing says which file that was");
        assert_eq!(time(shell("npm test")), None);
    }

    /// Faber repeats only a known check, in the folder it ran in, that changes nothing.
    #[test]
    fn faber_repeats_only_a_known_check_that_ran_in_the_project() {
        let after = |command: &str, proof: &str| gate(vec![edit("F:/w/a.js"), bash(command, true)], &[proof]);
        for (command, proof) in [
            ("npm test | tail -5", "npm test"),
            ("npm test; git status", "npm test"),
            ("cd F:/w && npm test 2>&1 | tail", "npm test"),
            ("cd web; ls; cd ..; npm test | tail", "npm test"),
            ("cargo test --all > out.txt; tail out.txt", "cargo test --all"),
            ("mvn -q clean verify | tail", "mvn -q clean verify"),
            ("npm test -- --watch=false | tail", "npm test -- --watch=false"),
            ("npm test -- --watchAll=false | tail", "npm test -- --watchAll=false"),
        ] {
            assert_eq!(after(command, proof), Gate::Faber(vec![proof.into()]), "{command}");
        }
        // Git Bash writes `F:` as `/f`; on a Mac or Linux that is another folder.
        let drive = if cfg!(windows) { Gate::Faber(vec!["npm test".into()]) } else { Gate::Back };
        assert_eq!(after("cd /f/w; npm test | tail", "npm test"), drive);
        for (command, proof) in [
            ("node server.js | tail", "node server.js"),
            ("cd web && npm test | tail", "npm test"),
            ("cd $D; npm test | tail", "npm test"),
            ("if true; then cd web; fi; npm test | tail", "npm test"),
            ("(cd web; npm test) | tail", "npm test"),
            ("npm run lint -- --fix | tail", "npm run lint -- --fix"),
            ("npm test -- -u | tail", "npm test -- -u"),
            ("npm test -- --watchAll | tail", "npm test -- --watchAll"),
            ("npx tsc -w | tail", "npx tsc -w"),
            ("go test ./... -update | tail", "go test ./... -update"),
            ("node --test --test-update-snapshots | tail", "node --test --test-update-snapshots"),
            ("mvn clean deploy | tail", "mvn clean deploy"),
            ("CI=1 npm test | tail", "CI=1 npm test"),
            ("bash -c 'npm test' | tail", "bash -c npm test"),
            ("echo npm test | tail", "npm test"),
            ("npm run build | tail", "npm test"),
        ] {
            assert_eq!(after(command, proof), Gate::Back, "{command}");
        }
        // A shell that moved in an earlier call may still be there.
        assert_eq!(gate(vec![edit("F:/w/a.js"), bash("cd web", true), bash("npm test | tail", true)], &["npm test"]), Gate::Back);
        // A path that only passes through Faber's proof folder is the project's own file.
        let through = vec![edit("F:/w/a.js"), bash("npm test", true), edit("F:/w/.faber/verify/../../a.js")];
        assert_eq!(gate(through, &["npm test"]), Gate::Faber(vec!["npm test".into()]));
        // A check seen failing is a failure to fix, never one to try again.
        assert_eq!(gate(vec![edit("F:/w/a.js"), bash("npm test | tail", true), bash("npm test", false)], &["npm test"]), Gate::Back);
        // Anything else missing goes back whole, and so does a done Faber's checks cannot run.
        assert_eq!(gate(vec![edit("F:/w/a.js"), bash("npm test | tail", true)], &["npm test", "look"]), Gate::Back);
        let c = conversation(vec![edit("F:/w/a.js"), bash("npm test | tail", true)]);
        assert_eq!(rerun(&c, &summary(&[("it works", "npm test")]), "F:/w", |_| false), None);
    }

    /// `cd web` in the person's last message, `npm test | tail` in this one: the tests ran in web/, and the project's own say
    /// nothing about them.
    #[test]
    fn a_shell_moved_in_an_earlier_message_is_still_there() {
        let gate = |earlier: Vec<ToolUse>, now: Vec<ToolUse>| {
            let mut c = conversation([vec![edit("F:/w/web/a.js")], now].concat());
            let mut messages = conversation(earlier).messages;
            c.messages.iter().for_each(|m| messages.push(m.clone()));
            c.messages = messages;
            rerun(&c, &summary(&[("it works", "npm test")]), "F:/w", |_| true)
        };
        let piped = || bash("npm test | tail -5", true);
        let with = |key: &str, value: serde_json::Value, mut tool: ToolUse| {
            tool.input[key] = value;
            tool
        };
        let helpers = |command: &str| ToolUse { parent: Some("agent".into()), ..bash(command, true) };
        let runs = Some(vec!["npm test".to_string()]);
        for (earlier, now) in [
            (vec![bash("cd web", true)], vec![piped()]),
            (vec![bash("cd web && npm run dev", true)], vec![piped()]),
            (vec![bash("cd $D", true)], vec![piped()]),
            // Coming back is certain only when the call that says so ended well.
            (vec![bash("cd web && npm test && cd ..", false)], vec![piped()]),
            (vec![bash("cd web", true), with("run_in_background", json!(true), bash("cd F:/w && npm run dev", true))], vec![piped()]),
            // A subagent's shell is not the agent's.
            (vec![bash("cd web", true), helpers("cd F:/w")], vec![piped()]),
            (vec![], vec![bash("cd web", true), helpers("cd F:/w"), piped()]),
        ] {
            assert_eq!(gate(earlier.clone(), now), None, "{earlier:?}");
        }
        for (earlier, now) in [
            (vec![], vec![piped()]),
            (vec![bash("npm test", false)], vec![piped()]),
            (vec![bash("cd web && npm test && cd ..", true)], vec![piped()]),
            (vec![bash("cd web", true)], vec![bash("cd F:/w && npm test | tail -5", true)]),
            (vec![bash("cd web", true), bash("cd F:/w && npm test", true)], vec![piped()]),
            (vec![helpers("cd web && npm test")], vec![piped()]),
        ] {
            assert_eq!(gate(earlier.clone(), now), runs, "{earlier:?}");
        }
        // What an earlier message ran is not this request's check.
        assert_eq!(gate(vec![piped()], vec![]), None);
    }

    /// Faber's own run proves the commands it names and never the project's whole list, so the done gate still runs that.
    #[test]
    fn fabers_own_run_settles_the_check_and_not_the_projects_list() {
        let ran = |ok: bool, passed: &[&str], failed: &[&str]| {
            let list = |all: &[&str]| all.iter().map(|c| c.to_string()).collect::<Vec<_>>();
            ToolUse {
                id: format!("{OWN_RUN}1"),
                output: Some(format!("{}checks this conclusion names in 1 s", crate::nudge::RAN)),
                verify_checks: Some(crate::model::VerifyChecks { passed: list(passed), failed: list(failed) }.into()),
                ..tool(crate::nudge::TOOL, json!({}), ok)
            }
        };
        let piped = || vec![edit("F:/w/a.js"), bash("npm test | tail", true)];
        let with = |run: ToolUse| [piped(), vec![run]].concat();
        assert_eq!(gate(with(ran(true, &["npm test"], &[])), &["npm test"]), Gate::Done);
        assert!(!has_passing_verify_after_last_edit(&conversation(with(ran(true, &["npm test"], &[]))), "F:/w"));
        let c = conversation(with(ran(false, &[], &["npm test"])));
        let a = assess(&c, &summary(&[("it works", "npm test")]), "F:/w").unwrap();
        assert!(a.proof.failed && a.problems[0].contains("npm test"), "{:?}", a.problems);
        assert_eq!(gate(with(ran(false, &[], &["npm test"])), &["npm test"]), Gate::Back);
    }

    /// An analysis that kept notes in `$T/persona.rs`, with `T` outside the project, had its conclusion refused as unproven.
    #[test]
    fn a_scratch_file_named_through_a_variable_is_no_edit_and_an_unknown_one_still_is() {
        let writes = |command: &str, root: &str| written(&bash(command, true), root);
        for scratch in [
            "T=/f/tmp && cat > $T/a.rs",
            "export T=\"/f/tmp\"; sed -n 1p b.rs > ${T}/a.rs",
            "T='F:\\tmp'\ncp b.rs \"$T/a.rs\"",
            "T=/f/tmp; mkdir -p $T && cp b.rs ${T}/a.rs && node $T/a.rs",
        ] {
            assert!(writes(scratch, "C:\\w").is_empty(), "{scratch}");
        }
        for edit in [
            "cat > $T/a.rs",
            "T=src && cat > $T/a.rs",
            "T=/c/w && cat > $T/a.rs",
            "T=C:/w/src && cat > $T/a.rs",
            "T=/f/tmp; T=/c/w; cat > $T/a.rs",
            "T=/f/tmp; T+=/x; cat > $T/a.rs",
            "T=/f/tmp; for T in src lib; do cat > $T/a.rs; done",
            "T=/f/tmp; read T; cat > $T/a.rs",
            "T=$(pwd) && cat > $T/a.rs",
            "T=\"/c/my w\" && cat > $T/a.rs",
            "T=/f/../c/w && cat > $T/a.rs",
            "T=/c/w;cat > $T/a.rs",
            "T=/f/tmp;T=/c/w;cat > $T/a.rs",
            "T=/f/tmp; read -r T; cat > $T/a.rs",
            "T=/f/tmp; printf -v T /c/w; cat > $T/a.rs",
            "cat > $T/a.rs; T=/f/tmp",
            "T=~/w && cat > $T/a.rs",
            "T=/f/tmp; true;T=/c/w; cat > $T/a.rs",
            "T=/f/tmp; export \"T=/c/w\"; cat > $T/a.rs",
            "T=/f/tmp true; cat > $T/a.rs",
            "(T=/f/tmp); cat > $T/a.rs",
            "T=/f/tmp; cat > '$T/a.rs'",
            "T=\"C:\\\\w\"; cat > $T/a.rs",
            "T=/c//w; cat > $T/a.rs",
            "T=C:w; cat > $T/a.rs",
            "T='é' cat > $T/a.rs",
            "T='; cat > $T/a.rs",
            "t=/f/tmp; cat > $T/a.rs",
        ] {
            assert_eq!(writes(edit, "C:\\w"), ["$T/a.rs"], "{edit}");
        }
        for edit in [
            "T=/c/w && cat > \"$T\"/src/a.rs",
            "T=/f/tmp && cat > $T/../w/a.rs",
            "B=/c; N=w; cat > $B/$N/src/a.rs",
            "T=/f/tmp && cat > ${T%tmp}/a.rs",
        ] {
            assert_eq!(writes(edit, "C:\\w").len(), 1, "{edit}");
        }
        assert_eq!(writes("T=/c/w/a.rs; cat > $T", "C:\\w"), ["$T"], "the whole path is in the variable");
        assert_eq!(writes("F=src/form.js && sed -i s/a/b/ $F", "C:\\w"), ["$F"]);
        let powershell = |command: &str| written(&tool("PowerShell", serde_json::json!({ "command": command }), true), "C:\\w");
        for scratch in ["$t = 'F:\\tmp'; Set-Content $T/a.rs x", "$t='F:\\tmp'\nNew-Item $t -ItemType Directory\nSet-Content $t\\a.rs x"] {
            assert!(powershell(scratch).is_empty(), "{scratch}");
        }
        for edit in [
            "$t = 'F:\\tmp'; $t='C:\\w'; Set-Content $t/a.rs x",
            "$t = 'F:\\tmp'; $T = 'C:\\w'; Set-Content $t/a.rs x",
            "$t = 'C:' + '/w'; Set-Content $t/a.rs x",
            "$t = 'F:\\tmp'; foreach ($t in 'C:\\w') { 'x' > $t/a.rs }",
            "T=/f/tmp; Set-Content $T/a.rs x",
            "$t = '\\w\\src'; Set-Content $t\\a.rs x",
            "$p = 'C:\\w\\a.js'; (Get-Content $p) -replace 'a', 'b' | Set-Content $p",
            "$t = 'F:\\tmp'; ($t) = 'C:\\w'; 'x' > $t/a.rs",
            "$t = 'F:\\tmp'; function Save($t) { 'x' > $t/a.rs }; Save 'C:\\w'",
            "$t = 'F:\\tmp'; & { param($t) 'x' > $t/a.rs } 'C:\\w'",
        ] {
            assert_eq!(powershell(edit).len(), 1, "{edit}");
        }
        assert_eq!(writes("cat > /c/w/a.rs", "C:\\w"), ["/c/w/a.rs"], "Git Bash's own spelling of the project");
        assert!(writes("cat > /c/other/a.rs", "C:\\w").is_empty());
    }

    /// From the other AI's review: a proof that only names a command, masks its failure, or ran before the last write
    /// proves nothing; a done with no requirements after edits is asked for them.
    #[test]
    fn a_proof_cannot_be_named_masked_or_run_before_the_write() {
        let proven = |calls: Vec<ToolUse>| {
            let c = conversation(calls);
            assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap().requirements == vec![true]
        };
        assert!(!proven(vec![edit("/w/a.js"), bash("echo npm test", true)]), "echo only names the test");
        assert!(!proven(vec![edit("/w/a.js"), bash("npm", true)]), "a bare npm is no npm test");
        let mut echoed = bash("cd /w && node test.js; echo exit=$?", true);
        echoed.output = Some(
            "1 passing
exit=0
"
            .into(),
        );
        let named = conversation(vec![edit("/w/a.js"), echoed.clone()]);
        assert_eq!(
            assess(&named, &summary(&[("blue", "npm test (node test.js) exit 0, after edits")]), "/w").unwrap().requirements,
            [true],
            "the echoed exit code shows the test passed"
        );
        echoed.output = Some(
            "1 failing
exit=1
"
            .into(),
        );
        let named = conversation(vec![edit("/w/a.js"), echoed]);
        assert_eq!(
            assess(&named, &summary(&[("blue", "npm test (node test.js) exit 0, after edits")]), "/w").unwrap().requirements,
            [false],
            "an echoed non-zero exit proves nothing"
        );
        assert!(!proven(vec![edit("/w/a.js"), bash("npm test || true", true)]), "|| true hides a failed test");
        assert!(proven(vec![edit("/w/a.js"), bash("npm test || true; npm test", true)]), "what follows the last || counts");
        assert!(!proven(vec![bash("npm test && cp /tmp/broken.js a.js", true)]), "the test ran before the write");
        assert!(proven(vec![bash("cp /tmp/new.js a.js && npm test", true)]));
        let c = conversation(vec![edit("/w/a.js"), bash("npm test", true)]);
        let a = assess(&c, &summary(&[]), "/w").unwrap();
        assert!(a.problems.iter().any(|p| p.starts_with("requirements is empty")), "{:?}", a.problems);
        let c = conversation(vec![bash("rm src/pay.test.ts", true)]);
        assert!(assess(&c, &summary(&[]), "/w").is_some_and(|a| !a.proof.facts.is_empty()), "deleting a test is weighed too");
    }

    /// From the 2026-11-30 harness audit: a pipe or `;` leaves the line's exit to its last command, so the check before
    /// it proves nothing; a later passing check of another kind does not hide a failed one; pages and styles need proof.
    #[test]
    fn a_pipe_or_separator_hides_a_failed_check() {
        let proven = |calls: Vec<ToolUse>| {
            let c = conversation(calls);
            assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap().requirements == vec![true]
        };
        assert!(!proven(vec![edit("/w/a.js"), bash("npm test | tail -20", true)]), "tail's exit hides the test's");
        assert!(!proven(vec![edit("/w/a.js"), bash("npm test; echo ok", true)]), "echo's exit hides the test's");
        assert!(!proven(vec![edit("/w/a.js"), bash("npm test 2>&1 | head -50", true)]));
        assert!(proven(vec![edit("/w/a.js"), bash("cd /w && npm test", true)]), "an && chain proves each command");
        assert!(proven(vec![edit("/w/a.js"), bash("npm test;", true)]), "a trailing separator ends nothing");
        assert!(proven(vec![edit("/w/a.js"), bash("npm run lint | tail; npm test", true)]), "the last command is proven");
        let piped = conversation(vec![edit("/w/a.js"), bash("npm test | tail -20", true)]);
        let a = assess(&piped, &summary(&[("blue", "npm test")]), "/w").unwrap();
        assert!(!a.proof.failed, "an unproven run is not a failure either");
        assert_eq!(a.requirements, [false]);
    }

    #[test]
    fn a_later_passing_check_of_another_kind_keeps_a_failure() {
        let c = conversation(vec![edit("/w/a.js"), bash("npm test", false), bash("npm run lint", true)]);
        let a = assess(&c, &summary(&[("blue", "npm run lint")]), "/w").unwrap();
        assert!(a.proof.failed, "lint passing does not clear the failed test");
        assert!(a.problems[0].ends_with("npm test"), "{:?}", a.problems);
        let c = conversation(vec![edit("/w/a.js"), bash("npm test", false), bash("cd /w && npm test", true)]);
        assert!(!assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap().proof.failed, "the same check passing settles it");
        let c = conversation(vec![edit("/w/a.js"), bash("npm test", false), bash("npm test | tail", true)]);
        assert!(assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap().proof.failed, "a piped rerun settles nothing");
        // 2026-11-30 review: the folder tells checks apart, one passing call settles each check it covered, and a
        // failure under a pipe or after `;` belongs to no check.
        let c = conversation(vec![edit("/w/a.js"), bash("cd api && npm test", false), bash("cd web && npm test", true)]);
        assert!(assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap().proof.failed, "another folder's test settles nothing");
        let c = conversation(vec![edit("/w/a.js"), bash("npm test", false), bash("npm test && npm run lint", true)]);
        assert!(!assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap().proof.failed, "a passing chain settles its test");
        let c = conversation(vec![edit("/w/a.js"), bash("npm test; false", false)]);
        assert!(!assess(&c, &summary(&[("blue", "npm run lint")]), "/w").unwrap().proof.failed, "`false` failed, not the test");
    }

    #[test]
    fn a_check_that_never_ran_or_failed_last_proves_nothing() {
        for line in ["true || npm test", "npm test &", "echo ready # later && npm test"] {
            let c = conversation(vec![edit("/w/a.js"), bash(line, true)]);
            assert!(!assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap().requirements[0], "{line}");
        }
        let c = conversation(vec![edit("/w/a.js"), bash("npm test", true), bash("npm test", false)]);
        let a = assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap();
        assert!(a.proof.failed && !a.requirements[0], "the newest run of the test failed, so its earlier pass proves nothing");
        let mut running = bash("npm test", true);
        running.ok = None;
        let c = conversation(vec![edit("/w/a.js"), bash("npm test", false), running]);
        assert!(assess(&c, &summary(&[("blue", "npm test")]), "/w").unwrap().proof.failed, "a run with no result yet settles nothing");
    }

    #[test]
    fn pages_and_styles_need_a_proof_too() {
        for file in ["/w/index.html", "/w/src/app.css", "/w/src/App.vue", "/w/src/Card.svelte", "/w/styles/main.scss"] {
            assert!(assess(&conversation(vec![edit(file)]), &summary(&[]), "/w").is_some(), "{file}");
        }
        assert!(assess(&conversation(vec![edit("/w/README.md")]), &summary(&[]), "/w").is_none(), "notes need none");
    }

    #[test]
    fn plan_step_executable_check_blocks_done_until_exact_check_and_all_segments_pass() {
        let mut c = conversation(vec![edit("/w/src/a.rs"), bash("cargo test", true), bash("npm run lint", true)]);
        c.plan = Some(
            serde_json::from_value(json!({
                "at": 2,
                "steps": [
                    {"id": "s1", "text": "Fix foo", "state": "done", "evidence": "ran foo", "check": "cargo test --all-features"},
                    {"id": "s2", "text": "Lint and test", "state": "done", "evidence": "ok", "check": "npm run lint && npm test"}
                ]
            }))
            .unwrap(),
        );
        let s = summary(&[("fix foo", "cargo test")]);
        let a = assess(&c, &s, "/w").unwrap();
        assert!(a.problems.iter().any(|p| p.contains("cargo test --all-features")), "weaker command must not pass: {:?}", a.problems);
        assert!(a.problems.iter().any(|p| p.contains("npm run lint && npm test")), "partial && must not pass: {:?}", a.problems);

        c.messages[1].tools.as_mut().unwrap().extend([bash("cargo test --all-features", true), bash("npm test", true)]);
        let a = assess(&c, &s, "/w").unwrap();
        assert!(a.problems.is_empty(), "{:?}", a.problems);
    }

    #[test]
    fn a_step_the_person_redirected_the_agent_from_owes_no_check_once_left_out_names_it() {
        let mut c = conversation(vec![edit("/w/src/login.rs"), bash("cargo test", true)]);
        c.plan = Some(
            serde_json::from_value(json!({
                "at": 2,
                "steps": [{"id": "s1", "text": "Build the footer", "state": "active", "check": "npm run footer-check"}]
            }))
            .unwrap(),
        );
        let mut s = summary(&[("the login page", "cargo test")]);
        assert!(assess(&c, &s, "/w").unwrap().problems.iter().any(|p| p.contains("plan step")), "dropped silently, the gate refuses");
        s.left_out = "Build the footer: the person asked for the login page instead".into();
        assert!(assess(&c, &s, "/w").unwrap().problems.is_empty(), "named by its words");
        s.left_out = "S1 dropped at the person's word".into();
        assert!(assess(&c, &s, "/w").unwrap().problems.is_empty(), "named by its id");
        s.left_out = "the header, which nobody asked for".into();
        assert!(assess(&c, &s, "/w").unwrap().problems.iter().any(|p| p.contains("plan step")), "another part named is not this one");
    }

    #[test]
    fn only_an_accepted_done_restarts_the_refusal_count() {
        let reply = |id: &str, asks: u8, done: Option<bool>| -> Message {
            let mut m: Message = serde_json::from_value(json!({"id": id, "role": "assistant", "text": "", "at": 3})).unwrap();
            m.proof_asks = asks;
            m.wrap_up = done.map(|done| serde_json::from_value(json!({"recap": "r", "done": done})).unwrap());
            m
        };
        let wake: Message =
            serde_json::from_value(json!({"id": "w", "role": "user", "text": "", "at": 3, "wake": {"why": "wake.conclusion"}})).unwrap();
        let mut c = conversation(vec![]);
        // Refused, repaired (needs-you box kept, not done), refused again, then the one under way.
        c.messages[1] = reply("r1", 1, None);
        c.messages.extend([wake.clone(), reply("r2", 1, Some(false)), wake.clone(), reply("r3", 1, None)]);
        assert_eq!(refusals(&c), 3, "a stored box that is not done restarts nothing");
        // An accepted done in the middle restarts it; the claims after it start from zero.
        c.messages[3] = reply("r2", 1, Some(true));
        assert_eq!(refusals(&c), 1, "only the refusals after the accepted done count");
        // Refused again after that, in the reply under way: counted with the one before it.
        c.messages[5].proof_asks = 2;
        assert_eq!(refusals(&c), 2);
        // A done stored on the reply under way never erases its own refusals.
        c.messages[5].wrap_up = Some(serde_json::from_value(json!({"recap": "r", "done": true})).unwrap());
        assert_eq!(refusals(&c), 2);
    }

    #[test]
    fn a_single_test_file_cannot_cover_the_full_suite() {
        let assess_run = |run: ToolUse, check: &str| {
            let mut c = conversation(vec![edit("/w/src/price.js"), run]);
            c.plan = Some(
                serde_json::from_value(json!({
                    "at": 2, "steps": [{"id": "s1", "text": "Test pricing", "state": "done", "check": check}]
                }))
                .unwrap(),
            );
            assess(&c, &summary(&[("Test pricing", check)]), "/w").unwrap()
        };
        for run in [bash("node --test basic.test.js", true), powershell("node --test basic.test.js", true)] {
            let a = assess_run(run.clone(), "node --test");
            assert!(a.problems.iter().any(|p| p.contains("plan step")), "{:?}", a.problems);
            assert_eq!(a.requirements, [false]);
            assert!(assess_run(run, "node --test basic.test.js").problems.is_empty());
        }
        for line in ["node --test > out.log basic.test.js", "node --test basic.test.js > out.log", "node --test '>basic.test.js'"] {
            let a = assess_run(bash(line, true), "node --test");
            assert!(!a.requirements[0] && !a.problems.is_empty(), "{line}");
        }
        for line in [r#"node --test > "test results.log""#, "echo 'a > b' && node --test > out.log"] {
            assert!(assess_run(bash(line, true), "node --test").problems.is_empty(), "{line}");
        }
        let reported = |level| ToolUse {
            output: Some(format!("{}{level} checks of this folder in 0.2 s: 1 passed.\npassed: node --test (0.2 s)", crate::nudge::RAN)),
            ..tool(crate::nudge::TOOL, json!({}), true)
        };
        for partial in [bash("node --test basic.test.js", true), reported("fast")] {
            let punctuated = assess_run(partial.clone(), "verify full.");
            assert_eq!(punctuated.requirements, [false]);
            let a = assess_run(partial, "verify full");
            assert_eq!(a.requirements, [false]);
            assert!(a.problems.iter().any(|p| p.contains("plan step")));
        }
        assert!(assess_run(reported("full"), "verify full").problems.is_empty());
        let mut c =
            conversation(vec![edit("/w/src/price.js"), bash("node --test", false), bash("node --test > out.log basic.test.js", true)]);
        let all = summary(&[("Test pricing", "node --test")]);
        assert!(assess(&c, &all, "/w").unwrap().proof.failed);
        c.messages[1].tools.as_mut().unwrap().push(bash(r#"node --test > "test results.log""#, true));
        assert!(assess(&c, &all, "/w").unwrap().problems.is_empty());
        assert!(assess_run(bash("node --test", true), "node --test").problems.is_empty());
    }

    #[test]
    fn a_test_filename_prefix_does_not_prove_a_different_file() {
        let ran = "node --test cart.test.cjs";
        for run in [bash(ran, true), powershell(ran, true)] {
            let c = conversation(vec![edit("/w/src/cart.js"), run]);
            let result = assess(
                &c,
                &summary(&[
                    ("original cart tests", "Ran node --test cart.test.cjs (exit 0)"),
                    ("archived cart tests", "Ran node --test cart.test.cjs.legacy.cjs (exit 0)"),
                    ("other executable", "anode --test cart.test.cjs"),
                    ("terminal punctuation is part of a filename", "node --test cart.test.cjs!"),
                    ("punctuated file with output", "Ran node --test cart.test.cjs! (exit 0)"),
                    ("original cart tests in prose", "passed (node --test cart.test.cjs), after editing"),
                ]),
                "/w",
            )
            .unwrap();
            assert_eq!(result.requirements, [true, false, false, false, false, true]);
        }
    }

    #[test]
    fn differently_cased_test_names_do_not_share_a_shell_receipt() {
        let requested = "node --test --test-name-pattern Invoice";
        let other = "node --test --test-name-pattern invoice";
        for run in [bash(other, true), powershell(other, true)] {
            let mut c = conversation(vec![edit("/w/src/cart.js"), run]);
            c.plan = Some(
                serde_json::from_value(json!({
                    "at": 2, "steps": [{"id": "s1", "text": "Test Invoice", "state": "done", "check": requested}]
                }))
                .unwrap(),
            );
            let req = summary(&[("Test Invoice", "Ran node --test --test-name-pattern Invoice (exit 0)")]);
            let wrong = assess(&c, &req, "/w").unwrap();
            assert_eq!(wrong.requirements, [false]);
            assert!(wrong.problems.iter().any(|p| p.contains("plan step")));
            c.messages[1].tools.as_mut().unwrap().push(bash(requested, true));
            assert!(assess(&c, &req, "/w").unwrap().problems.is_empty());
        }
    }

    #[test]
    fn failing_check_includes_exit_code_and_error_output_in_problems() {
        let mut failed = bash("cargo test", false);
        failed.exit_code = Some(101);
        failed.output = Some("running 2 tests\ntest auth::rejects_expired ... FAILED\nassertion failed: expected 401".into());
        let c = conversation(vec![edit("/w/src/auth.rs"), failed]);
        let a = assess(&c, &summary(&[("auth", "cargo test")]), "/w").unwrap();
        assert!(a.proof.failed);
        assert!(a.problems[0].contains("cargo test (exit 101)"), "{:?}", a.problems);
        assert!(a.problems[0].contains("assertion failed: expected 401"), "{:?}", a.problems);
        let text = refusal(&a.problems);
        assert!(text.contains("needs_you (never done)"), "{text}");
        assert!(!text.contains("shows as not confirmed"), "{text}");
    }

    #[test]
    fn has_passing_verify_and_check_receipt_reject_later_failures() {
        let verify = ToolUse { output: Some(format!("{}fast checks", crate::nudge::RAN)), ..tool(crate::nudge::TOOL, json!({}), true) };
        let c = conversation(vec![edit("/w/src/a.rs"), verify.clone()]);
        assert!(has_source_edits(&c, "/w"));
        assert!(has_passing_verify_after_last_edit(&c, "/w"));
        assert!(has_check_receipt_after_last_edit(&c, "/w"));

        let c = conversation(vec![verify.clone(), edit("/w/src/a.rs")]);
        assert!(!has_passing_verify_after_last_edit(&c, "/w"), "verify before the last edit does not cover it");

        let c = conversation(vec![edit("/w/src/a.rs"), verify, bash("cargo test", false)]);
        assert!(!has_passing_verify_after_last_edit(&c, "/w"), "a later failing check invalidates the pass");
        assert!(!has_check_receipt_after_last_edit(&c, "/w"), "a later failing check invalidates check receipt");
    }
}
