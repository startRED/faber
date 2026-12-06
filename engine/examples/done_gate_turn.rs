//! Runs one isolated task folder through `faber-engine` (with R599's hard done gate and project verifier)
//! and prints a single JSON receipt line for `scripts/bench/done-gate.mjs`.
//!
//! Never part of `cargo t`: invokes the user's installed CLI with their own sign-in and spends real quota.
//!
//! Usage:
//!   cargo run -p faber-engine --example done_gate_turn -- \
//!     --folder <dir> --prompt-file <path> [--vendor claude|codex|auto] \
//!     [--model <id>] [--effort <level>] [--timeout-secs 300] [--per-run-usd 1.5] [--state-dir <dir>]

use faber_engine::cli::{Cli, find_cli};
use faber_engine::model::{Area, ChecksState, Conversation, Message, Outcome, Permissions, Project, Role, Settings, Status, Vendor};
use faber_engine::proc;
use faber_engine::router::{Choice, Effort};
use faber_engine::{Engine, EngineOptions, SendRequest};
use serde_json::json;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

const ROW_GRACE: Duration = Duration::from_secs(8);

struct Args {
    folder: PathBuf,
    prompt_file: PathBuf,
    vendor: String,
    model: Option<String>,
    effort: Option<Effort>,
    conversation_id: Option<String>,
    timeout_secs: u64,
    per_run_usd: f64,
    state_dir: Option<PathBuf>,
    check_only: bool,
}

fn parse_effort(raw: &str) -> Result<Effort, String> {
    match raw {
        "low" => Ok(Effort::Low),
        "medium" => Ok(Effort::Medium),
        "high" => Ok(Effort::High),
        "xhigh" => Ok(Effort::Xhigh),
        _ => Err(format!("--effort must be low, medium, high, or xhigh (got {raw})")),
    }
}

impl Args {
    fn parse() -> Result<Self, String> {
        let raw: Vec<String> = std::env::args().skip(1).collect();
        Self::from_args(&raw)
    }

    fn from_args(raw: &[String]) -> Result<Self, String> {
        let mut options = BTreeMap::new();
        let mut words = raw.iter().map(String::as_str);
        while let Some(name) = words.next() {
            let argument = match name {
                "--check-only" => None,
                "--folder" | "--prompt-file" | "--vendor" | "--model" | "--effort" | "--conversation-id" | "--timeout-secs"
                | "--per-run-usd" | "--state-dir" => Some(
                    words.next().filter(|v| !v.trim().is_empty() && !v.starts_with("--")).ok_or_else(|| format!("{name} needs a value"))?,
                ),
                _ => return Err(format!("unexpected argument: {name}")),
            };
            if options.insert(name, argument).is_some() {
                return Err(format!("duplicate option: {name}"));
            }
        }
        let value = |name: &str| options.get(name).copied().flatten().map(str::to_owned);
        let check_only = options.contains_key("--check-only");
        let folder = PathBuf::from(value("--folder").ok_or("missing --folder")?);
        let prompt_file = PathBuf::from(value("--prompt-file").ok_or("missing --prompt-file")?);
        let vendor = value("--vendor").unwrap_or_else(|| "claude".into());
        if !matches!(vendor.as_str(), "claude" | "codex" | "auto") {
            return Err(format!("--vendor must be claude, codex, or auto (got {vendor})"));
        }
        let timeout_secs = value("--timeout-secs")
            .map(|v| v.parse::<u64>().map_err(|_| format!("invalid --timeout-secs: {v}")))
            .transpose()?
            .unwrap_or(300);
        let per_run_usd =
            value("--per-run-usd").map(|v| v.parse::<f64>().map_err(|_| format!("invalid --per-run-usd: {v}"))).transpose()?.unwrap_or(1.5);
        if timeout_secs == 0 {
            return Err("--timeout-secs must be a positive integer".into());
        }
        if !per_run_usd.is_finite() || per_run_usd <= 0.0 {
            return Err("--per-run-usd must be a positive finite number".into());
        }
        let effort = value("--effort").as_deref().map(parse_effort).transpose()?;
        Ok(Self {
            folder,
            prompt_file,
            vendor,
            model: value("--model"),
            effort,
            conversation_id: value("--conversation-id"),
            timeout_secs,
            per_run_usd,
            state_dir: value("--state-dir").map(PathBuf::from),
            check_only,
        })
    }
}

fn ledger_snapshot(ledger: &faber_engine::ledger::Ledger) -> (f64, u64) {
    [&ledger.claude, &ledger.codex].iter().fold((0.0, 0), |(cost, unknown), vendor| {
        (cost + vendor.own_spend.values().sum::<f64>(), unknown + vendor.unmetered.values().map(|n| u64::from(*n)).sum::<u64>())
    })
}

fn ledger_delta(before: (f64, u64), after: (f64, u64)) -> Option<f64> {
    (after.1 == before.1).then_some((after.0 - before.0).max(0.0))
}

fn find_clis(vendor: &str) -> Result<BTreeMap<Vendor, Cli>, String> {
    let mut clis = BTreeMap::new();
    let wanted: &[Vendor] = match vendor {
        "claude" => &[Vendor::Claude],
        "codex" => &[Vendor::Codex],
        _ => &[Vendor::Claude, Vendor::Codex],
    };
    for &v in wanted {
        if let Some(cli) = find_cli(v.name()) {
            clis.insert(v, cli);
        } else if vendor != "auto" {
            return Err(format!("CLI for {} not found on PATH", v.name()));
        }
    }
    if clis.is_empty() {
        return Err("no supported CLI (claude/codex) found on PATH".into());
    }
    Ok(clis)
}

async fn settle(engine: &Engine, id: &str, limit: Duration, allowance: f64, baseline: (f64, u64)) -> (Option<Conversation>, bool, bool) {
    let started = Instant::now();
    let (mut quiet, mut capped): (Option<(String, Instant)>, bool) = (None, false);
    while started.elapsed() < limit {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let Some(conversation) = engine.open(id) else { continue };
        if !capped && ledger_delta(baseline, ledger_snapshot(&engine.ledger())).is_none_or(|cost| cost >= allowance) {
            capped = true;
            engine.interrupt(id);
        }
        let Some(reply) = conversation.messages.last().filter(|m| m.role == Role::Assistant && m.status != Some(Status::Streaming)) else {
            quiet = None;
            continue;
        };
        if !capped && engine.state().running.items.iter().any(|i| i.conversation_id == id && i.keep_wait.is_some()) {
            quiet = None;
            continue;
        }
        if capped || reply.needs_you || matches!(reply.status, Some(Status::Error | Status::Stopped)) {
            return (Some(conversation), capped, false);
        }
        match reply.checks.as_ref().map(|k| k.state) {
            Some(ChecksState::Passed | ChecksState::NeedsYou) => return (Some(conversation), capped, false),
            Some(ChecksState::Running | ChecksState::Failed) => quiet = None,
            None => {
                let since = quiet.get_or_insert_with(|| (reply.id.clone(), Instant::now()));
                if since.0 != reply.id {
                    *since = (reply.id.clone(), Instant::now());
                }
                if since.1.elapsed() >= ROW_GRACE {
                    return (Some(conversation), capped, false);
                }
            }
        }
    }
    engine.interrupt(id);
    tokio::time::sleep(Duration::from_millis(300)).await;
    (engine.open(id), capped, true)
}

fn checks_state_name(state: Option<ChecksState>) -> &'static str {
    match state {
        Some(ChecksState::Running) => "running",
        Some(ChecksState::Passed) => "passed",
        Some(ChecksState::Failed) => "failed",
        Some(ChecksState::NeedsYou) => "needs_you",
        None => "none",
    }
}

fn status_name(status: Option<Status>) -> &'static str {
    match status {
        Some(Status::Streaming) => "streaming",
        Some(Status::Done) => "done",
        Some(Status::Error) => "error",
        Some(Status::Stopped) => "stopped",
        None => "none",
    }
}

/// Sum token counters across one turn's replies, flagging incomplete usage whenever any reply lacks counters.
#[derive(Debug, Default, PartialEq, Eq)]
struct TurnTokens {
    input: Option<u64>,
    output: Option<u64>,
    cache_read: Option<u64>,
    cache_write: Option<u64>,
    incomplete: bool,
}

fn sum_turn_tokens(replies: &[&Message]) -> TurnTokens {
    if replies.is_empty() {
        return TurnTokens { incomplete: true, ..Default::default() };
    }
    let mut input = 0_u64;
    let mut output = 0_u64;
    let mut cache_read = 0_u64;
    let mut cache_write = 0_u64;
    let mut incomplete = false;
    for reply in replies {
        let Some(inp) = reply.input_tokens else {
            return TurnTokens { incomplete: true, ..Default::default() };
        };
        let Some(out) = reply.output_tokens else {
            return TurnTokens { incomplete: true, ..Default::default() };
        };
        input = input.saturating_add(inp);
        output = output.saturating_add(out);
        cache_read = cache_read.saturating_add(reply.cache_read_tokens.unwrap_or(0));
        cache_write =
            cache_write.saturating_add(reply.cache_write_tokens.unwrap_or(0)).saturating_add(reply.cache_write_1h_tokens.unwrap_or(0));
        incomplete |= reply.incomplete.unwrap_or(false);
    }
    TurnTokens { input: Some(input), output: Some(output), cache_read: Some(cache_read), cache_write: Some(cache_write), incomplete }
}

/// Preserve absent timings for interrupted or older replies instead of reporting a partial sum.
fn reply_ms(replies: &[&Message]) -> Option<u64> {
    if replies.is_empty() {
        return None;
    }
    replies.iter().try_fold(0_u64, |sum, reply| sum.checked_add(reply.took?))
}

fn tail_chars(text: &str, max: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    if chars.len() <= max { text.to_string() } else { chars[chars.len() - max..].iter().collect() }
}

async fn run(args: Args) -> Result<serde_json::Value, String> {
    let prompt = std::fs::read_to_string(&args.prompt_file).map_err(|e| format!("read prompt: {e}"))?;
    if args.check_only {
        return Ok(json!({ "checkOnly": true, "vendor": args.vendor, "folder": args.folder }));
    }
    let clis = find_clis(&args.vendor)?;
    let started = Instant::now();
    let state_base = args.state_dir.unwrap_or_else(|| {
        std::env::temp_dir().join(format!("faber-done-gate-state-{}-{}", std::process::id(), started.elapsed().as_nanos()))
    });
    let engine = Engine::new(
        EngineOptions {
            data_dir: state_base.join("state"),
            #[cfg(windows)]
            chat_dir: state_base.join("chat-work"),
            clis,
            spawn: proc::real_spawner(),
            windows: cfg!(windows),
            claude_env_billed: false,
            max_warm: 1,
            idle: Duration::from_secs(10),
            runtime: tokio::runtime::Handle::current(),
            ask: None,
        },
        Arc::new(|_| {}),
    )
    .map_err(|e| format!("engine init: {e}"))?;
    let baseline = ledger_snapshot(&engine.ledger());
    engine.set_git(Arc::new(|| {
        faber_engine::project::git::Process::find().ok().map(|git| Box::new(git) as Box<dyn faber_engine::project::git::Executor + Send>)
    }));
    engine.set_verifier(faber_engine::verify::Verifier::real(None, None));
    engine.save_settings(Settings { permissions: Some(Permissions::FullAccess), ..Default::default() })?;

    let folder_str = args.folder.to_string_lossy().to_string();
    let project = match engine.projects().into_iter().find(|p| p.path == folder_str) {
        Some(existing) => existing,
        None => engine.add_project(&folder_str)?,
    };
    engine.update_project(&project, &Project { separate_copies: false, ..project.clone() })?;
    let prior_replies = args
        .conversation_id
        .as_deref()
        .and_then(|cid| engine.open(cid))
        .map(|c| c.messages.iter().filter(|m| m.role == Role::Assistant).count())
        .unwrap_or(0);
    let id = engine.send(SendRequest {
        conversation_id: args.conversation_id.clone(),
        area: Area::Project,
        project_id: Some(project.id),
        text: prompt,
        images: vec![],
        files: vec![],
        choice: Choice { vendor: args.vendor.clone(), model: args.model.clone(), effort: args.effort },
    })?;

    let (conv, capped, timed_out) = settle(&engine, &id, Duration::from_secs(args.timeout_secs), args.per_run_usd, baseline).await;
    engine.shutdown();
    tokio::time::sleep(Duration::from_millis(300)).await;
    let cost_usd = ledger_delta(baseline, ledger_snapshot(&engine.ledger()));

    let all_replies: Vec<&Message> =
        conv.as_ref().map(|c| c.messages.iter().filter(|m| m.role == Role::Assistant).collect()).unwrap_or_default();
    let replies: Vec<&Message> = all_replies.into_iter().skip(prior_replies).collect();
    let tokens = sum_turn_tokens(&replies);
    let last = replies.last().copied();
    let wrap = last.and_then(|m| m.wrap_up.as_ref());
    let proof = wrap.and_then(|w| w.proof.as_ref());
    let checks_state = last.and_then(|m| m.checks.as_ref()).map(|k| k.state);
    let labelled = proof.is_some_and(|p| p.labelled);
    let no_check = proof.is_some_and(|p| p.no_check);
    let needs_you = last.is_some_and(|m| m.needs_you)
        || wrap.and_then(|w| w.outcome) == Some(Outcome::NeedsYou)
        || matches!(checks_state, Some(ChecksState::NeedsYou));
    let claimed_done = last.is_some_and(|m| m.status == Some(Status::Done))
        && wrap.and_then(|w| w.outcome()) == Some(Outcome::Done)
        && !needs_you
        && !labelled
        && !timed_out
        && !capped;
    let proof_asks: u32 = replies.iter().map(|m| u32::from(m.proof_asks)).sum();
    let error = last.and_then(|m| m.error.clone());
    let reply_tail = last.map(|m| tail_chars(&m.text, 1000)).unwrap_or_default();

    Ok(json!({
        "conversationId": id,
        "claimedDone": claimed_done,
        "needsYou": needs_you,
        "labelled": labelled,
        "noCheck": no_check,
        "checksState": checks_state_name(checks_state),
        "status": status_name(last.and_then(|m| m.status)),
        "turns": replies.len(),
        "proofAsks": proof_asks,
        "tookMs": started.elapsed().as_millis() as u64,
        "replyMs": reply_ms(&replies),
        "costUsd": cost_usd,
        "inputTokens": tokens.input,
        "outputTokens": tokens.output,
        "cacheReadTokens": tokens.cache_read,
        "cacheWriteTokens": tokens.cache_write,
        "incompleteUsage": tokens.incomplete,
        "timedOut": timed_out,
        "capped": capped,
        "error": error,
        "replyTail": reply_tail,
    }))
}

#[tokio::main]
async fn main() {
    let args = match Args::parse() {
        Ok(args) => args,
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(2);
        }
    };
    match run(args).await {
        Ok(value) => println!("{value}"),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_limits_cannot_start_a_run() {
        let parse = |extra: &[&str]| {
            let words = ["--folder", ".", "--prompt-file", "prompt"]
                .into_iter()
                .chain(extra.iter().copied())
                .map(str::to_owned)
                .collect::<Vec<_>>();
            Args::from_args(&words)
        };
        for cap in ["NaN", "inf", "0", "-1"] {
            assert!(parse(&["--per-run-usd", cap]).is_err());
        }
        for args in [&["--per-run-usd"][..], &["--per-run-usd", "--check-only"], &["--timeout-secs", "0"], &["--per-run-usdd", "1"]] {
            assert!(parse(args).is_err());
        }
        for args in [&["-check-only"][..], &["extra"], &["--check-only", "trailing"], &["--per-run-usd", "10", "--per-run-usd", "0"]] {
            assert!(parse(args).is_err(), "{args:?}");
        }
        assert_eq!(parse(&["--per-run-usd", "0.50"]).unwrap().per_run_usd, 0.5);
        assert_eq!(parse(&["--conversation-id", "conv-42"]).unwrap().conversation_id.as_deref(), Some("conv-42"));
    }

    #[test]
    fn turn_tokens_flag_missing_counters_as_incomplete() {
        let mut ok = Message::new("r1".into(), Role::Assistant, String::new(), 0);
        ok.input_tokens = Some(1200);
        ok.output_tokens = Some(300);
        ok.cache_read_tokens = Some(800);
        ok.cache_write_tokens = Some(100);
        let mut missing = Message::new("r2".into(), Role::Assistant, String::new(), 0);
        missing.input_tokens = Some(500);
        assert_eq!(
            sum_turn_tokens(&[&ok]),
            TurnTokens { input: Some(1200), output: Some(300), cache_read: Some(800), cache_write: Some(100), incomplete: false }
        );
        assert!(sum_turn_tokens(&[]).incomplete);
        assert!(sum_turn_tokens(&[&ok, &missing]).incomplete);
        assert_eq!(sum_turn_tokens(&[&ok, &missing]).input, None);
    }

    #[test]
    fn reply_time_requires_every_turn_and_preserves_zero() {
        let reply = |took| {
            let mut m = Message::new("r".into(), Role::Assistant, String::new(), 0);
            m.took = took;
            m
        };
        assert_eq!(reply_ms(&[]), None);
        assert_eq!(reply_ms(&[&reply(Some(0))]), Some(0));
        assert_eq!(reply_ms(&[&reply(Some(250)), &reply(Some(500))]), Some(750));
        assert_eq!(reply_ms(&[&reply(Some(250)), &reply(None)]), None);
        assert_eq!(reply_ms(&[&reply(Some(u64::MAX)), &reply(Some(1))]), None);
    }
}
