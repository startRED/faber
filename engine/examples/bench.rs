//! Faber's light benchmark (never part of `cargo t`: it talks to the real CLIs with the person's own sign-in and spends real
//! quota). It runs the requests of `bench/requests/` twice, through Faber (the engine, with Auto, kits, the guide and the
//! rules) and through the plain CLI, in new folders under the run folder, checks each result with its proof script, has a
//! fresh session selected after answer authors are known judge the two replies blind (shown as "A" and "B", revealed after the vote) and writes the
//! results and the report tables. Everything runs without a window: each child starts through the engine's own process
//! start (no shell, no console window, its own job, below-normal priority). How to run it: `docs/dev/benchmark.md`.
//!
//!     cargo run -p faber-engine --example bench -- [--dry-run] [--plain claude|codex] [--vendors claude[,codex]]
//!         [--only id,id] [--run-id id] [--dir folder] [--cap-usd 8] [--cap-tokens 3000000] [--per-run-usd 1.5]
//!         [--plain-model m] [--plain-effort e] [--judge-model m] [--judge-effort e] [--busy-account]
//!         [--partial-cost] [--typed] [--reopen]
//!         [--parts all|part,part] [--parts-model model@effort]
//!     --tool-definitions exports both toolbox wire formats as JSON without starting a CLI or spending quota.
//!
//! The pure parts (request files, the A/B deal, the verdict, what a CLI reported, the cap, the tables) are
//! `bench/pure.rs`, tested by `engine/tests/all.rs`.

#[path = "../../bench/account_quiet.rs"]
mod bench_quiet;
#[path = "../../bench/inputs.rs"]
mod inputs;
#[path = "../../bench/parts.rs"]
mod parts;
#[path = "../../bench/pure.rs"]
mod pure;
#[path = "../../bench/workflow.rs"]
mod workflow;

use faber_engine::cli::{Cli, find_cli};
use faber_engine::model::{Area, Conversation, Message, Permissions, Project, Role, Settings, Status, Vendor};
use faber_engine::proc::{self, Proc};
use faber_engine::router::Choice;
use faber_engine::{BenchPart, Engine, EngineOptions, SendRequest, WarmRequest};
use inputs::copy_tree;
use pure::turns::{Cost, Mark, Part, Session, Turn, resumed_id, usd_word};
use pure::{Cap, Kind, Outcome, Request, Row, Side, SideResult, Spend, Usage};
use serde_json::json;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

type Failure = Box<dyn std::error::Error>;

/// One message of a request on one side may take this long, whatever the cap says.
const RUN_LIMIT: Duration = Duration::from_secs(20 * 60);
const PROOF_LIMIT: Duration = Duration::from_secs(5 * 60);
/// How long a finished reply with no Checks row is given to get one (the same grace as `selfdev_accept`).
const ROW_GRACE: Duration = Duration::from_secs(8);
/// How long an idle CLI process lives in the benchmark's engine. The app closes it after two minutes.
const IDLE: Duration = Duration::from_secs(10);
/// The pause before a later message: past `IDLE`, because a person who reads the answer and tries the work takes longer than
/// the app's two minutes, and what the next message finds then is a closed CLI.
const READING: Duration = Duration::from_secs(15);
/// How much longer a CLI that something still holds gets to close before the later message goes out all the same; the report
/// then says its session was still open.
const CLOSING: Duration = Duration::from_secs(15);
/// With `--typed`, from the draft the screen hands over while the person types to the message itself.
const TYPING: Duration = Duration::from_secs(3);

struct Options {
    run_id: String,
    dir: PathBuf,
    only: Vec<String>,
    plain: Vendor,
    vendors: Vec<Vendor>,
    plain_model: String,
    plain_effort: String,
    judge_model: String,
    judge_effort: String,
    judge_vendor: Vendor,
    cap: Cap,
    per_run_usd: f64,
    dry_run: bool,
    busy_account: bool,
    partial_cost: bool,
    typed: bool,
    reopen: bool,
    workflow_pair: bool,
    parts: Vec<BenchPart>,
    parts_model: Option<String>,
}

impl Options {
    fn read() -> Result<Options, Failure> {
        let args: Vec<String> = std::env::args().skip(1).collect();
        let workflow_pair = args.iter().any(|a| a == "--workflow-pair");
        let partial_cost = args.iter().any(|a| a == "--partial-cost");
        if workflow_pair && partial_cost {
            return Err("--workflow-pair needs every cost known: it does not take --partial-cost".into());
        }
        let value = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
        let parts = if args.iter().any(|arg| arg == "--parts") {
            if workflow_pair {
                return Err("--parts and --workflow-pair are mutually exclusive".into());
            }
            pure::parse_parts(&value("--parts").ok_or("--parts needs all or a comma-separated list")?)?
        } else {
            vec![]
        };
        let parts_model = value("--parts-model");
        pure::parts_model(parts_model.as_deref(), BenchPart::Persona)?;
        let vendor = |name: &str| {
            [Vendor::Claude, Vendor::Codex].into_iter().find(|v| v.name() == name).ok_or_else(|| format!("{name} is claude or codex"))
        };
        let plain = vendor(&value("--plain").unwrap_or_else(|| "claude".into()))?;
        let vendors = value("--vendors").unwrap_or_else(|| plain.name().into()).split(',').map(vendor).collect::<Result<Vec<_>, _>>()?;
        let number = |name: &str, default: f64| -> Result<f64, Failure> {
            let number = value(name).map_or(Ok(default), |v| v.parse::<f64>().map_err(|_| format!("{name} takes a number")))?;
            if number.is_finite() && number > 0.0 { Ok(number) } else { Err(format!("{name} takes a positive finite number").into()) }
        };
        let (default_model, default_effort) = match plain {
            Vendor::Gemini | Vendor::Local => unreachable!("the bench takes only Claude and Codex"),
            Vendor::Claude => ("claude-sonnet-5-6", "medium"),
            Vendor::Codex => ("gpt-6.1-sol", "medium"),
        };
        Ok(Options {
            run_id: value("--run-id").unwrap_or_else(|| chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()),
            dir: value("--dir").map_or_else(
                || if workflow_pair { PathBuf::from("target/workflow-pilots") } else { std::env::temp_dir().join("faber-bench") },
                PathBuf::from,
            ),
            only: value("--only").map(|v| v.split(',').map(String::from).collect()).unwrap_or_default(),
            plain,
            vendors,
            plain_model: value("--plain-model").unwrap_or_else(|| default_model.into()),
            plain_effort: value("--plain-effort").unwrap_or_else(|| default_effort.into()),
            judge_model: value("--judge-model").unwrap_or_default(),
            judge_effort: value("--judge-effort").unwrap_or_default(),
            judge_vendor: plain,
            cap: Cap {
                max_usd: number("--cap-usd", if workflow_pair { 0.35 } else { 8.0 })?,
                max_fresh_tokens: number("--cap-tokens", if workflow_pair { 120_000.0 } else { 3_000_000.0 })? as u64,
            },
            per_run_usd: number("--per-run-usd", if workflow_pair { 0.175 } else { 1.5 })?,
            dry_run: args.iter().any(|a| a == "--dry-run"),
            busy_account: args.iter().any(|a| a == "--busy-account"),
            partial_cost,
            typed: args.iter().any(|a| a == "--typed"),
            reopen: args.iter().any(|a| a == "--reopen"),
            workflow_pair,
            parts,
            parts_model,
        })
    }
}

/// The checkout the runner was started in. An executable kept for a later comparison, or built through a link that is gone by
/// then, still reads the requests of the folder it is started in.
fn repo_root() -> PathBuf {
    if let Ok(here) = std::env::current_dir()
        && here.join("bench").join("requests").is_dir()
    {
        return here;
    }
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().expect("the engine sits in the repository").to_path_buf()
}

fn load_requests(inputs: &Path, only: &[String]) -> Result<Vec<Request>, Failure> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(inputs.join("requests"))?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "md"))
        .collect();
    files.sort();
    let mut requests = Vec::new();
    for file in files {
        let request = pure::parse_request(&std::fs::read_to_string(&file)?).map_err(|e| format!("{}: {e}", file.display()))?;
        if only.is_empty() || only.contains(&request.id) {
            requests.push(request);
        }
    }
    if requests.is_empty() {
        return Err("no request matches".into());
    }
    Ok(requests)
}

// --- Starting things, without a shell and without a window ---------------------------------------------------------

struct Finished {
    stdout: String,
    stderr: String,
    code: Option<i32>,
    timed_out: bool,
}

/// Runs one program to its end through the engine's own start (no shell, no console window, a job of its own that ends the
/// whole tree when it is dropped, below-normal priority), feeding it `input` on stdin. Past `limit` the tree is ended.
async fn run_program(program: &str, args: &[String], cwd: &Path, input: Option<&str>, limit: Duration) -> Result<Finished, String> {
    let mut command = tokio::process::Command::new(program);
    command.args(args).current_dir(cwd);
    run_child(command, program, input, limit).await
}

async fn run_child(command: tokio::process::Command, program: &str, input: Option<&str>, limit: Duration) -> Result<Finished, String> {
    let Proc { mut stdin, mut stdout, stderr, child, contained } =
        proc::spawn_check(command, None).map_err(|e| format!("could not start {program}: {e}"))?;
    if let Some(text) = input {
        stdin.write_all(text.as_bytes()).await.map_err(|e| format!("{program} did not take its input: {e}"))?;
    }
    drop(stdin);
    let errors = tokio::spawn(async move {
        let mut text = Vec::new();
        if let Some(mut e) = stderr {
            let _ = e.read_to_end(&mut text).await;
        }
        text
    });
    let mut child = child.ok_or("no process")?;
    let read = async {
        let mut out = Vec::new();
        let _ = stdout.read_to_end(&mut out).await;
        let status = child.wait().await;
        (out, status)
    };
    let timed_out;
    let (out, status) = match tokio::time::timeout(limit, read).await {
        Ok(done) => {
            timed_out = false;
            done
        }
        Err(_) => {
            timed_out = true;
            drop(contained);
            let _ = child.kill().await;
            (Vec::new(), child.wait().await)
        }
    };
    let err = tokio::time::timeout(Duration::from_secs(5), errors).await.ok().and_then(Result::ok).unwrap_or_default();
    Ok(Finished {
        stdout: String::from_utf8_lossy(&out).into_owned(),
        stderr: String::from_utf8_lossy(&err).into_owned(),
        code: status.ok().and_then(|s| s.code()),
        timed_out,
    })
}

/// A CLI the way the engine starts it: its program, then the prefix npm's shim needs, then the arguments.
async fn run_cli(cli: &Cli, args: &[String], cwd: &Path, input: &str, limit: Duration) -> Result<Finished, String> {
    let all: Vec<String> = cli.prefix.iter().chain(args).cloned().collect();
    run_program(&cli.command, &all, cwd, Some(input), limit).await
}

/// A quick, local command (git, a fixture script) with no window.
fn hidden(program: &str) -> std::process::Command {
    let command = std::process::Command::new(program);
    #[cfg(windows)]
    let command = {
        use std::os::windows::process::CommandExt;
        let mut command = command;
        command.creation_flags(0x0800_0000);
        command
    };
    command
}

fn git(dir: &Path, args: &[&str]) -> Result<(), Failure> {
    let out = hidden("git").args(args).current_dir(dir).env("GIT_CONFIG_GLOBAL", "/dev/null").env("GIT_CONFIG_NOSYSTEM", "1").output()?;
    if out.status.success() { Ok(()) } else { Err(format!("git {args:?} failed: {}", String::from_utf8_lossy(&out.stderr)).into()) }
}

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

// --- The two sides -------------------------------------------------------------------------------------------------

struct Work {
    /// The starting folder the proofs compare with (empty for a chat).
    pristine: PathBuf,
    /// The plain CLI's folder: the starting folder as a git repository, or an empty folder.
    plain: PathBuf,
    /// The project folder Faber is given: the same starting folder as a repository.
    repo: PathBuf,
}

fn prepare(request: &Request, root: &Path, node: &str, inputs: &Path, starting_tree: Option<&Path>) -> Result<Work, Failure> {
    let base = root.join(&request.id);
    let work = Work { pristine: base.join("pristine"), plain: base.join("plain"), repo: base.join("faber").join("repo") };
    for dir in [&work.pristine, &work.plain, &work.repo] {
        std::fs::create_dir_all(dir)?;
    }
    if request.kind == Kind::Chat {
        return Ok(work);
    }
    match (starting_tree, &request.fixture) {
        (Some(tree), _) => copy_tree(tree, &work.pristine)?,
        (None, Some(name)) => {
            let script = inputs.join("fixtures").join(format!("{name}.mjs"));
            let out = hidden(node).arg(&script).arg(&work.pristine).output()?;
            if !out.status.success() {
                return Err(format!("fixture {name} failed: {}", String::from_utf8_lossy(&out.stderr)).into());
            }
        }
        (None, None) => std::fs::write(work.pristine.join("README.md"), "# Project\n")?,
    }
    for dir in [&work.plain, &work.repo] {
        copy_tree(&work.pristine, dir)?;
        git(dir, &["init", "-q", "-b", "main"])?;
        git(dir, &["add", "--", "."])?;
        // A person's new project may be an empty folder.
        git(dir, &["-c", "user.name=Bench", "-c", "user.email=bench@example.invalid", "commit", "-q", "--allow-empty", "-m", "start"])?;
    }
    Ok(work)
}

fn failed(side: Side, secs: f64, error: impl Into<String>) -> SideResult {
    SideResult { error: Some(error.into()), secs, wall_secs: secs, usage_incomplete: true, ..SideResult::blank(side) }
}

fn not_run(side: Side, why: String) -> SideResult {
    let mut result = failed(side, 0.0, format!("not run: {why}"));
    result.cost_usd = Some(0.0);
    result.usage_incomplete = false;
    result
}

/// The plain CLI's arguments for one message. A request with later messages keeps its session, and each of them resumes it.
fn plain_args(options: &Options, request: &Request, work: &Work, allowance: f64, resume: Option<&str>) -> Vec<String> {
    match options.plain {
        Vendor::Gemini | Vendor::Local => unreachable!("the bench takes only Claude and Codex"),
        Vendor::Claude => {
            let mut cmd = args(&["-p", "--output-format", "json"]);
            if request.then.is_empty() {
                cmd.push("--no-session-persistence".into());
            }
            if let Some(session) = resume {
                cmd.extend(args(&["--resume", session]));
            }
            cmd.extend(args(&[
                "--permission-mode",
                "bypassPermissions",
                "--model",
                &options.plain_model,
                "--effort",
                &options.plain_effort,
                "--max-budget-usd",
                &format!("{allowance:.2}"),
            ]));
            cmd
        }
        Vendor::Codex => args(&[
            "exec",
            "--json",
            "--ephemeral",
            "--skip-git-repo-check",
            "-s",
            "danger-full-access",
            "-m",
            &options.plain_model,
            "-c",
            &format!("model_reasoning_effort=\"{}\"", options.plain_effort),
            "-C",
            &work.plain.to_string_lossy(),
            "-",
        ]),
    }
}

/// What one plain message cost. Claude Code's total covers the whole session a run resumed, so a later message costs the
/// difference (`usage::settle`, as Faber counts it).
fn plain_cost(session: Option<&str>, before: f64, total: Option<f64>) -> Option<f64> {
    let Some(session) = session else { return total };
    let base = faber_engine::usage::CostBase { session: session.into(), total: before };
    faber_engine::usage::settle(Some(&base), session, false, total).cost
}

async fn run_plain(options: &Options, cli: &Cli, request: &Request, work: &Work, allowance: f64) -> SideResult {
    let started = Instant::now();
    let mut side = SideResult {
        ok: true,
        cost_usd: Some(0.0),
        requested_model: Some(options.plain_model.clone()),
        authors: pure::Authors { vendors: vec![options.plain.name().into()], complete: true },
        folder: (request.kind == Kind::Project).then(|| work.plain.to_string_lossy().into_owned()),
        ..SideResult::blank(Side::Plain)
    };
    let mut session: Option<String> = None;
    for message in request.messages() {
        let sent = Instant::now();
        let cmd = plain_args(options, request, work, allowance, session.as_deref());
        let run = match run_cli(cli, &cmd, &work.plain, message, RUN_LIMIT).await {
            Ok(run) => run,
            Err(error) => return failed(Side::Plain, started.elapsed().as_secs_f64(), error),
        };
        let secs = sent.elapsed().as_secs_f64();
        let parsed = match options.plain {
            Vendor::Gemini | Vendor::Local => unreachable!("the bench takes only Claude and Codex"),
            Vendor::Claude => pure::parse_claude_result(&run.stdout),
            Vendor::Codex => pure::parse_codex_events(&run.stdout),
        };
        let tail: String = run.stderr.chars().rev().take(300).collect::<Vec<_>>().into_iter().rev().collect();
        let outcome = match parsed {
            Ok(mut outcome) => {
                if options.plain == Vendor::Codex {
                    pure::price_codex(&mut outcome, &options.plain_model, |input, output, read, write| {
                        faber_engine::usage::api_price_for_prompt(&options.plain_model, input, output, read, write, 0, input)
                    });
                }
                outcome
            }
            Err(error) => {
                return failed(Side::Plain, started.elapsed().as_secs_f64(), format!("{error}; exit {:?}; stderr: {tail}", run.code));
            }
        };
        let now = pure::claude_session(&run.stdout);
        let cost_usd = plain_cost(session.as_deref(), side.cost_usd.unwrap_or(0.0), outcome.cost_usd);
        let models = if outcome.models.is_empty() { vec![options.plain_model.clone()] } else { outcome.models.clone() };
        let resumes: Vec<String> = session.iter().cloned().collect();
        side.turns.push(Turn {
            model: format!("{}@{}", models.join(", "), options.plain_effort),
            session: Session::of(session.as_deref(), now.as_deref(), &resumes),
            usage: outcome.usage,
            secs,
            cost_usd,
            ..Turn::default()
        });
        side.usage.add(&outcome.usage);
        side.usage_incomplete |= outcome.usage_incomplete;
        side.cost_usd = side.cost_usd.zip(cost_usd).map(|(total, cost)| total + cost);
        side.secs += secs;
        for model in models {
            if !side.models.contains(&model) {
                side.models.push(model);
            }
        }
        side.stopped_by_cap = outcome.error.as_deref().is_some_and(|e| e.contains("max_budget"));
        side.timed_out = run.timed_out;
        side.ok = outcome.ok && !run.timed_out;
        side.error = outcome.error.or(run.timed_out.then(|| "ran past the time limit".into()));
        side.reply = outcome.text;
        session = now;
        if side.turns.len() <= request.then.len() && (!side.ok || session.is_none()) {
            side.ok = false;
            side.error.get_or_insert_with(|| "the CLI named no session to go on with".into());
            break;
        }
    }
    side.wall_secs = started.elapsed().as_secs_f64();
    side
}

fn message_usage(messages: &[&Message]) -> Usage {
    let mut usage = Usage::default();
    for m in messages {
        let (read, write) = (m.cache_read_tokens.unwrap_or(0), m.cache_write_tokens.unwrap_or(0));
        // A message's input is the whole prompt, cache included (`claude::result_events`).
        usage.add(&Usage {
            input: m.input_tokens.unwrap_or(0).saturating_sub(read + write),
            output: m.output_tokens.unwrap_or(0),
            cache_read: read,
            cache_write: write,
        });
    }
    usage
}

fn ledger_snapshot(ledger: &faber_engine::ledger::Ledger) -> Mark {
    let mut mark = Mark::default();
    for vendor in [&ledger.claude, &ledger.codex] {
        mark.usd += vendor.own_spend.values().sum::<f64>();
        mark.unmetered += vendor.unmetered.values().map(|n| u64::from(*n)).sum::<u64>();
        for (name, totals) in vendor.part_spend.values().flatten() {
            let part: &mut Part = mark.parts.entry(name.clone()).or_default();
            part.calls += totals.calls;
            part.usd += totals.api_value_usd;
            part.unmetered += u64::from(totals.unmetered);
        }
    }
    mark
}

/// What a Faber side may spend, and how strictly its ledger is read.
struct Budget {
    allowance: f64,
    baseline: Mark,
    partial: bool,
}

impl Budget {
    fn spent(&self, engine: &Engine) -> Option<Cost> {
        ledger_snapshot(&engine.ledger()).since(&self.baseline, self.partial)
    }

    fn gone(&self, engine: &Engine) -> bool {
        self.spent(engine).is_none_or(|cost| cost.usd >= self.allowance)
    }
}

#[cfg(test)]
mod cost_tests {
    use super::*;

    #[test]
    fn both_vendors_and_auxiliary_work_count_after_the_baseline() {
        let mut ledger = faber_engine::ledger::Ledger::default();
        ledger.claude.spend(Some(10.0), false, 1.0, 0);
        let before = ledger_snapshot(&ledger);
        ledger.claude.spend(Some(0.05), false, 2.0, 0); // Router.
        ledger.codex.spend(Some(0.25), false, 3.0, 0); // Auxiliary.
        ledger.claude.spend(Some(0.5), false, 4.0, 0); // Main reply.
        let after = ledger_snapshot(&ledger);
        assert!((after.since(&before, false).unwrap().usd - 0.8).abs() < 1e-9);
        ledger.codex.spend(None, true, 5.0, 0);
        assert_eq!(ledger_snapshot(&ledger).since(&before, false), None);
        assert_eq!(ledger_snapshot(&ledger).since(&before, true), None, "the person's own turn has no price");
    }

    #[test]
    fn a_dropped_router_leaves_a_floor_and_shows_in_its_part() {
        use faber_engine::usage::UsagePart;
        let mut ledger = faber_engine::ledger::Ledger::default();
        let before = ledger_snapshot(&ledger);
        ledger.claude.spend_part(UsagePart::Router, None, true, 1.0, 0);
        ledger.claude.spend(Some(0.5), false, 2.0, 0);
        let after = ledger_snapshot(&ledger);
        assert_eq!(after.since(&before, false), None);
        assert_eq!(after.since(&before, true), Some(Cost { usd: 0.5, unmetered: 1 }));
        assert_eq!(after.parts_since(&before)["router"], Part { calls: 1, usd: 0.0, unmetered: 1 });
    }

    #[test]
    fn a_resumed_plain_message_costs_the_difference_and_the_first_one_its_total() {
        assert_eq!(plain_cost(None, 0.0, Some(0.25)), Some(0.25));
        assert_eq!(plain_cost(Some("s"), 0.25, Some(0.75)), Some(0.5));
        assert_eq!(plain_cost(Some("s"), 0.25, None), None);
        assert_eq!(plain_cost(Some("s"), 0.25, Some(0.125)), None, "a total that fell is not a price");
    }

    #[test]
    fn a_request_with_later_messages_keeps_the_plain_session_and_resumes_it() {
        let options = Options::read().unwrap();
        let folder = || PathBuf::from("x");
        let work = Work { pristine: folder(), plain: folder(), repo: folder() };
        let one = pure::parse_request("---\nid: x\nkind: chat\n---\nHi").unwrap();
        assert!(plain_args(&options, &one, &work, 1.0, None).contains(&"--no-session-persistence".to_string()));
        let two = pure::parse_request("---\nid: x\nkind: chat\nthen: And now?\n---\nHi").unwrap();
        let first = plain_args(&options, &two, &work, 1.0, None);
        assert!(!first.iter().any(|a| a == "--no-session-persistence" || a == "--resume"), "{first:?}");
        assert_eq!(resumed_id(&plain_args(&options, &two, &work, 1.0, Some("s-1"))).as_deref(), Some("s-1"));
    }

    #[test]
    fn an_exhausted_budget_does_not_make_unstarted_work_unknown() {
        let cap = Cap { max_usd: 1.0, max_fresh_tokens: 1000 };
        let mut spent = Spend::default();
        spent.add(&Usage::default(), Some(1.0));
        let skipped = not_run(Side::Faber, cap.reached(&spent).unwrap());
        spent.add(&skipped.usage, skipped.cost_usd);
        assert_eq!(skipped.cost_usd, Some(0.0));
        assert!(!spent.unknown_cost);
        assert_eq!(spent.usd, 1.0);
    }
}

/// Waits for the reply to settle: it ended and Faber's checks on it ended (or a project has none to run), or it needs the
/// person. `seen` is how many messages the conversation had before the one waited for. A title still being written is waited
/// for: cut short, it would be one more call without a price. Ledger costs arrive at completed work boundaries; internal and
/// auxiliary calls already in flight can overshoot.
async fn settle(engine: &Engine, id: &str, project: bool, seen: usize, budget: &Budget) -> (Option<Conversation>, bool) {
    let started = Instant::now();
    let (mut quiet, mut capped): (Option<(String, Instant)>, bool) = (None, false);
    while started.elapsed() < RUN_LIMIT {
        tokio::time::sleep(Duration::from_millis(500)).await;
        let Some(conversation) = engine.open(id) else { continue };
        if !capped && budget.gone(engine) {
            capped = true;
            engine.interrupt(id);
        }
        let Some(reply) =
            conversation.messages.iter().skip(seen).last().filter(|m| m.role == Role::Assistant && m.status != Some(Status::Streaming))
        else {
            continue;
        };
        // A reply that ended to wait for its own background command (a render) is still at work: the command's end continues it.
        if !capped && engine.state().running.items.iter().any(|i| i.conversation_id == id && i.keep_wait.is_some()) {
            quiet = None;
            continue;
        }
        if capped || reply.needs_you || matches!(reply.status, Some(Status::Error | Status::Stopped)) {
            return (Some(conversation), capped);
        }
        if engine.bench_pending_title(id) {
            continue;
        }
        if !project {
            return (Some(conversation), capped);
        }
        match reply.checks.as_ref().map(|k| k.state) {
            Some(faber_engine::model::ChecksState::Passed | faber_engine::model::ChecksState::NeedsYou) => {
                return (Some(conversation), capped);
            }
            Some(_) => quiet = None,
            None => {
                let since = quiet.get_or_insert_with(|| (reply.id.clone(), Instant::now()));
                if since.0 != reply.id {
                    *since = (reply.id.clone(), Instant::now());
                }
                if since.1.elapsed() >= ROW_GRACE {
                    return (Some(conversation), capped);
                }
            }
        }
    }
    (engine.open(id), capped)
}

/// The engine's own start, writing what each CLI it starts was given (its arguments and folder, one JSON line each) next to the
/// run, and keeping the session each of them was told to resume.
fn logging_spawner(log: PathBuf, resumes: Arc<Mutex<Vec<String>>>) -> proc::Spawner {
    let real = proc::real_spawner();
    Arc::new(move |bin, args, cwd| {
        resumes.lock().unwrap_or_else(|e| e.into_inner()).extend(resumed_id(args));
        // A config blob (settings, MCP servers, a system prompt) may hold a token: log its length only.
        let mut hide = false;
        let shown: Vec<String> = args
            .iter()
            .map(|a| {
                let out = if hide { format!("<{} bytes>", a.len()) } else { a.clone() };
                hide = matches!(a.as_str(), "--settings" | "--mcp-config" | "--system-prompt" | "--append-system-prompt");
                out
            })
            .collect();
        let line = format!("{}\n", json!({ "bin": bin, "args": shown, "cwd": cwd }));
        let _ = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log)
            .and_then(|mut f| std::io::Write::write_all(&mut f, line.as_bytes()));
        real(bin, args, cwd)
    })
}

/// How a Faber side runs. The default is the plain comparison: Auto, Full access, every cost known.
#[derive(Default)]
struct Trial<'a> {
    /// The workflow pair's pinned profile, in a guarded project.
    paired: Option<&'a Choice>,
    /// A paired-parts trial, with the part it switches off.
    parts: Option<Option<BenchPart>>,
    pinned: Option<Choice>,
    /// Side calls without a price leave the run going (`--partial-cost`).
    partial: bool,
    /// Auto reads the first message while it is typed, as the screen has it do (`--typed`).
    typed: bool,
    /// Faber closes and opens again before each later message (`--reopen`).
    reopen: bool,
}

/// One message as it went to Faber: what the conversation, the ledger and the CLI starts were just before it.
struct Sent {
    seen: usize,
    mark: Mark,
    sessions: BTreeMap<Vendor, String>,
    after: BTreeMap<Vendor, String>,
    resumes: Vec<String>,
    secs: f64,
}

/// The models of some replies, `model@effort` each once.
fn profiles(replies: &[&Message]) -> String {
    let mut names: Vec<String> = Vec::new();
    for m in replies {
        let name = format!("{}@{}", m.model.as_deref().unwrap_or("?"), m.effort.as_deref().unwrap_or("?"));
        if !names.contains(&name) {
            names.push(name);
        }
    }
    names.join(", ")
}

/// Each message of the person with what answered it. `end` is the ledger after the engine closed, late usage included.
fn faber_turns(messages: &[Message], sent: &[Sent], end: &Mark, partial: bool) -> Vec<Turn> {
    sent.iter()
        .enumerate()
        .map(|(index, step)| {
            let next = sent.get(index + 1);
            let own = &messages[step.seen.min(messages.len())..next.map_or(messages.len(), |n| n.seen.min(messages.len()))];
            let replies: Vec<&Message> = own.iter().filter(|m| m.role == Role::Assistant).collect();
            let vendor = replies.last().and_then(|m| m.vendor).unwrap_or(Vendor::Claude);
            let cost = next.map_or(end, |n| &n.mark).since(&step.mark, partial);
            Turn {
                model: profiles(&replies),
                reason: replies.first().and_then(|m| m.reason.clone()),
                session: Session::of(
                    step.sessions.get(&vendor).map(String::as_str),
                    step.after.get(&vendor).map(String::as_str),
                    &step.resumes,
                ),
                usage: message_usage(&replies),
                secs: Some(replies.iter().filter_map(|m| m.took).sum::<u64>()).filter(|t| *t > 0).map_or(step.secs, |t| t as f64 / 1000.0),
                cost_usd: cost.map(|c| c.usd),
                unmetered_calls: cost.map_or(0, |c| c.unmetered),
                note: replies.iter().find_map(|m| m.note.clone()),
            }
        })
        .collect()
}

/// The account facts the app gives a new engine at start: Claude's plan, then Codex's limits and models (src-tauri/src/main.rs);
/// Auto needs them.
async fn read_accounts(
    engine: &Engine,
    clis: &BTreeMap<Vendor, Cli>,
    work: &Work,
    state: &Path,
    paired: Option<&Choice>,
) -> Result<(), String> {
    if paired.is_none() {
        engine.check_plans(Duration::from_secs(30)).await;
    }
    let Some(codex) = clis.get(&Vendor::Codex) else { return Ok(()) };
    let real = proc::real_spawner();
    let prefix = codex.prefix.clone();
    let spawn: proc::Spawner = Arc::new(move |bin, args, cwd| real(bin, &prefix.iter().chain(args).cloned().collect::<Vec<_>>(), cwd));
    #[cfg(windows)]
    if paired.is_some() {
        workflow::check_local_command(&work.repo, state).await.map_err(|error| error.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = state;
    let limits =
        faber_engine::codex::read_codex_limits(&codex.command, &work.repo, cfg!(windows), spawn.clone(), Duration::from_secs(20)).await;
    if paired.is_some() && !workflow::account_is_safe(&limits) {
        return Err("fresh account check did not confirm a usable subscription with paid credits unavailable; no request started".into());
    }
    engine.note_account_events(Vendor::Codex, limits);
    let list = faber_engine::codex::list_codex_models(&codex.command, &work.repo, cfg!(windows), spawn, Duration::from_secs(20)).await;
    if let Some(profile) = paired
        && !list.iter().any(|model| Some(&model.id) == profile.model.as_ref())
    {
        return Err("the account did not list the pinned model; no request started".into());
    }
    let recommended = list.iter().find(|m| m.is_default).map(|m| m.id.clone());
    engine.set_codex_models(list.iter().map(|m| m.id.clone()).collect(), recommended);
    Ok(())
}

async fn run_faber(
    clis: &BTreeMap<Vendor, Cli>,
    request: &Request,
    work: &Work,
    root: &Path,
    allowance: f64,
    trial: Trial<'_>,
) -> SideResult {
    let Trial { paired, parts, pinned, partial, typed, reopen } = trial;
    let requested = pinned.as_ref().and_then(|choice| choice.model.clone());
    let started = Instant::now();
    let state = root.join(&request.id).join("faber").join("state");
    let resumes = Arc::new(Mutex::new(Vec::new()));
    let open = || {
        let engine = Engine::new(
            EngineOptions {
                data_dir: state.clone(),
                #[cfg(windows)]
                chat_dir: root.join(&request.id).join("faber").join("chat-work"),
                clis: clis.clone(),
                spawn: logging_spawner(root.join(&request.id).join("faber").join("spawns.log"), resumes.clone()),
                windows: cfg!(windows),
                claude_env_billed: false,
                max_warm: 1,
                idle: IDLE,
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(|_| {}),
        )
        .map_err(|error| error.to_string())?;
        // What the app's shell gives the engine: the native git for separate copies, and the verifier for the checks.
        engine.set_git(Arc::new(|| {
            faber_engine::project::git::Process::find()
                .ok()
                .map(|git| Box::new(git) as Box<dyn faber_engine::project::git::Executor + Send>)
        }));
        engine.set_verifier(faber_engine::verify::Verifier::real(None, None));
        Ok::<_, String>(engine)
    };
    let mut engine = match open() {
        Ok(engine) => engine,
        Err(error) => return failed(Side::Faber, started.elapsed().as_secs_f64(), error),
    };
    if let Some(disabled) = parts {
        engine.set_bench_part(disabled);
        engine.enable_ask_judge();
    }
    let budget = Budget { allowance, baseline: ledger_snapshot(&engine.ledger()), partial };
    let mut sent: Vec<Sent> = Vec::new();
    let result = async {
        // The plain comparison needs equal trust. The pair accepts edits in a disposable project.
        let permissions = if paired.is_some() { Permissions::AcceptEdits } else { Permissions::FullAccess };
        engine.save_settings(Settings { permissions: Some(permissions), ..Default::default() })?;
        read_accounts(&engine, clis, work, &state, paired).await?;
        if budget.gone(&engine) {
            return Err("the budget is exhausted or setup cost is unknown; no request started".into());
        }
        let (area, project_id) = match request.kind {
            Kind::Chat => (Area::Chat, None),
            Kind::Project => {
                let project = engine.add_project(&work.repo.to_string_lossy())?;
                if paired.is_some() {
                    // Each trial already has its own fixture outside the engine's protected data folder.
                    engine.update_project(&project, &Project { separate_copies: false, ..project.clone() })?;
                }
                (Area::Project, Some(project.id))
            }
        };
        let choice = paired.cloned().or(pinned).unwrap_or_else(|| Choice { vendor: "auto".into(), model: None, effort: None });
        if typed {
            let draft = WarmRequest { conversation_id: None, area, project_id: project_id.clone(), choice: choice.clone() };
            engine.route_draft(draft, request.prompt.clone());
            tokio::time::sleep(TYPING).await;
        }
        let mut last: Option<(String, Option<Conversation>, bool)> = None;
        for message in request.messages() {
            let before = match &last {
                None => None,
                Some((id, Some(conversation), false))
                    if conversation.messages.last().is_some_and(|m| m.status == Some(Status::Done) && m.error.is_none()) =>
                {
                    if reopen {
                        engine.shutdown();
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        engine = open()?;
                        read_accounts(&engine, clis, work, &state, paired).await?;
                    } else {
                        tokio::time::sleep(READING).await;
                        let waited = Instant::now();
                        while engine.live_mode(id).is_some() && waited.elapsed() < CLOSING {
                            tokio::time::sleep(Duration::from_millis(500)).await;
                        }
                    }
                    Some(engine.open(id).ok_or("the engine lost the conversation")?)
                }
                // An answer that did not end well has no next message.
                Some(_) => break,
            };
            let at = Instant::now();
            let started_before = resumes.lock().unwrap_or_else(|e| e.into_inner()).len();
            let step = Sent {
                seen: before.as_ref().map_or(0, |c| c.messages.len()),
                mark: if before.is_none() { budget.baseline.clone() } else { ledger_snapshot(&engine.ledger()) },
                sessions: before.map(|c| c.sessions.clone()).unwrap_or_default(),
                after: BTreeMap::new(),
                resumes: vec![],
                secs: 0.0,
            };
            let id = engine.send(SendRequest {
                conversation_id: last.as_ref().map(|(id, ..)| id.clone()),
                area,
                project_id: project_id.clone(),
                text: message.clone(),
                images: vec![],
                files: vec![],
                choice: choice.clone(),
            })?;
            let (conversation, capped) = settle(&engine, &id, request.kind == Kind::Project, step.seen, &budget).await;
            sent.push(Sent {
                after: conversation.as_ref().map(|c| c.sessions.clone()).unwrap_or_default(),
                resumes: resumes.lock().unwrap_or_else(|e| e.into_inner()).split_off(started_before),
                secs: at.elapsed().as_secs_f64(),
                ..step
            });
            last = Some((id, conversation, capped));
        }
        last.ok_or_else(|| "the request has no message".to_string())
    }
    .await;
    let wall = started.elapsed().as_secs_f64();
    let mut messages: Vec<Message> = Vec::new();
    let mut side = match result {
        Err(error) => failed(Side::Faber, wall, error),
        Ok((_, None, _)) => failed(Side::Faber, wall, "the engine lost the conversation"),
        Ok((_, Some(conversation), capped)) => {
            let replies: Vec<&Message> = conversation.messages.iter().filter(|m| m.role == Role::Assistant).collect();
            let usage = message_usage(&replies);
            if let Some(choice) = paired {
                workflow::observe(root, choice, &replies);
            }
            let last = replies.last();
            let reply = last.map_or("", |m| {
                let tail = pure::from_utf16(&m.text, m.activity_end.unwrap_or(0));
                if tail.trim().is_empty() { m.text.as_str() } else { tail }
            });
            let mut models: Vec<String> = Vec::new();
            let mut authors = pure::Authors { vendors: Vec::new(), complete: !replies.is_empty() };
            for m in &replies {
                let delegated = m.tools.iter().flatten().any(|t| {
                    let name = t.name.to_ascii_lowercase();
                    name.contains("helper") || name.contains("conversation")
                });
                authors.record(m.vendor.map(Vendor::name), delegated);
                // A CLI that ran another model than Faber asked for says so in the row.
                let swapped = m.asked_model.as_deref().map(|asked| format!(", asked {asked}")).unwrap_or_default();
                let name = format!("{} ({}{swapped})", profiles(&[m]), m.reason.as_deref().unwrap_or("no route"));
                if !models.contains(&name) {
                    models.push(name);
                }
            }
            let error = last.and_then(|m| m.error.clone()).or_else(|| match last.map(|m| m.status) {
                Some(Some(Status::Done)) => None,
                other => Some(format!("the last reply ended as {other:?}")),
            });
            let waiting = last.is_some_and(|m| m.needs_you);
            let unsent = sent.len() < 1 + request.then.len();
            let side = SideResult {
                // Auto asks per reply; a reply whose CLI swapped the model says so in `models`.
                requested_model: requested,
                ok: error.is_none() && !reply.trim().is_empty() && !waiting && !unsent,
                error: error
                    .or(waiting.then(|| "the answer waits for the person".into()))
                    .or(unsent.then(|| "a later message was not sent: the side stopped before it".into())),
                secs: Some(replies.iter().filter_map(|m| m.took).sum::<u64>()).filter(|t| *t > 0).map_or(wall, |t| t as f64 / 1000.0),
                wall_secs: wall,
                usage,
                usage_incomplete: true,
                cost_usd: None, // The complete ledger delta is taken after shutdown, including late usage.
                models,
                authors,
                reply: reply.to_string(),
                folder: (request.kind == Kind::Project)
                    .then(|| conversation.copy.as_ref().map_or_else(|| work.repo.clone(), |c| c.folder()).to_string_lossy().into_owned()),
                stopped_by_cap: capped,
                // Still answering when the time limit came.
                timed_out: last.is_some_and(|m| m.status == Some(Status::Streaming)),
                ..SideResult::blank(Side::Faber)
            };
            messages = conversation.messages.iter().cloned().collect();
            side
        }
    };
    engine.shutdown();
    // The engine's processes end with it; give Windows a moment to release the folders before the next step reads them.
    tokio::time::sleep(Duration::from_millis(500)).await;
    let end = ledger_snapshot(&engine.ledger());
    let cost = end.since(&budget.baseline, partial);
    side.cost_usd = cost.map(|c| c.usd);
    side.unmetered_calls = cost.map_or(0, |c| c.unmetered);
    side.parts = end.parts_since(&budget.baseline);
    side.turns = faber_turns(&messages, &sent, &end, partial);
    side.extra_calls = parts.map(|_| engine.bench_extra_calls());
    side
}

#[cfg(test)]
mod turn_tests {
    use super::*;

    #[test]
    fn each_message_gets_its_own_replies_cost_and_session() {
        let reply = |id: &str, model: &str, reason: &str, input: u64, took: u64| {
            let mut m = Message::new(id.into(), Role::Assistant, "Done.".into(), 0);
            (m.vendor, m.model, m.effort) = (Some(Vendor::Claude), Some(model.into()), Some("medium".into()));
            (m.reason, m.input_tokens, m.cache_read_tokens, m.took) = (Some(reason.into()), Some(input), Some(100), Some(took));
            m
        };
        let ask = |id: &str| Message::new(id.into(), Role::User, "Do it".into(), 0);
        let mut later = reply("a3", "small", "reason.kept", 900, 3000);
        later.note = Some("note.rewind.savedMessages".into());
        // The first message was answered twice: the checks sent the agent back once.
        let messages =
            [ask("q1"), reply("a1", "big", "reason.first", 500, 1000), reply("a2", "big", "reason.checks", 300, 500), ask("q2"), later];
        let mark = |usd: f64, unmetered: u64| Mark {
            usd,
            unmetered,
            parts: BTreeMap::from([("router".to_string(), Part { calls: unmetered, usd: 0.0, unmetered })]),
        };
        let sessions = |id: &str| BTreeMap::from([(Vendor::Claude, id.to_string())]);
        let sent = [
            Sent { seen: 0, mark: mark(1.0, 0), sessions: BTreeMap::new(), after: sessions("one"), resumes: vec![], secs: 9.0 },
            Sent { seen: 3, mark: mark(1.25, 1), sessions: sessions("one"), after: sessions("two"), resumes: vec![], secs: 9.0 },
        ];
        let turns = faber_turns(&messages, &sent, &mark(1.75, 1), true);
        assert_eq!(turns.iter().map(|t| t.model.as_str()).collect::<Vec<_>>(), ["big@medium", "small@medium"]);
        assert_eq!(turns.iter().map(|t| t.reason.as_deref()).collect::<Vec<_>>(), [Some("reason.first"), Some("reason.kept")]);
        assert_eq!(turns.iter().map(|t| t.session).collect::<Vec<_>>(), [Session::New, Session::Replaced]);
        assert_eq!(turns.iter().map(|t| (t.usage.fresh(), t.usage.cache_read)).collect::<Vec<_>>(), [(600, 200), (800, 100)]);
        assert_eq!(turns.iter().map(|t| (t.cost_usd, t.unmetered_calls)).collect::<Vec<_>>(), [(Some(0.25), 1), (Some(0.5), 0)]);
        assert_eq!(turns.iter().map(|t| t.secs).collect::<Vec<_>>(), [1.5, 3.0]);
        assert_eq!(turns[1].note.as_deref(), Some("note.rewind.savedMessages"));
        assert_eq!(faber_turns(&messages, &sent, &mark(1.75, 1), false)[0].cost_usd, None, "strict: a dropped call hides the price");
    }
}

// --- Proofs and the judge ------------------------------------------------------------------------------------------

async fn prove(node: &Cli, request: &Request, work: &Work, side: &mut SideResult, run_dir: &Path, inputs: &Path) {
    let Some(name) = &request.proof else { return };
    let answer = run_dir.join(&request.id).join(format!("answer-{:?}.txt", side.side).to_lowercase());
    if std::fs::write(&answer, &side.reply).is_err() {
        return;
    }
    let folder = side.folder.clone().map(PathBuf::from).unwrap_or_else(|| work.plain.clone());
    let script = inputs.join("proofs").join(format!("{name}.mjs"));
    let call = args(&[&script.to_string_lossy(), &folder.to_string_lossy(), &work.pristine.to_string_lossy(), &answer.to_string_lossy()]);
    side.proof = match run_cli(node, &call, run_dir, "", PROOF_LIMIT).await {
        Ok(run) => pure::parse_proof(&run.stdout, run.code).or_else(|| {
            Some(pure::Proof {
                pass: false,
                checks: vec![pure::Check {
                    name: "the proof ran".into(),
                    ok: false,
                    detail: format!("exit {:?}: {}", run.code, run.stderr.chars().take(300).collect::<String>()),
                }],
            })
        }),
        Err(error) => {
            Some(pure::Proof { pass: false, checks: vec![pure::Check { name: "the proof started".into(), ok: false, detail: error }] })
        }
    };
}

/// The files of a folder as the judge reads them: every path, the text of the ones that are text. Dot folders and
/// `node_modules` are not the work.
fn collect(dir: &Path) -> Vec<(String, Option<String>)> {
    fn walk(dir: &Path, base: &Path, out: &mut Vec<(String, Option<String>)>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        let mut entries: Vec<_> = entries.filter_map(Result::ok).collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            if name.starts_with('.') || name == "node_modules" || out.len() >= 200 {
                continue;
            }
            if path.is_dir() {
                walk(&path, base, out);
            } else {
                let text = std::fs::read(&path).ok().and_then(|b| String::from_utf8(b).ok()).filter(|t| !t.contains('\0'));
                out.push((path.strip_prefix(base).unwrap_or(&path).to_string_lossy().replace('\\', "/"), text));
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out
}

fn entry_of(side: &SideResult) -> String {
    let files = side.folder.as_deref().map(|f| collect(Path::new(f))).unwrap_or_default();
    pure::render_entry(&side.reply, &files, side.proof.as_ref())
}

struct Judged {
    verdict: Option<pure::Verdict>,
    usage: Usage,
    cost_usd: Option<f64>,
    note: Option<String>,
}

fn strongest_judge(vendor: Vendor) -> faber_engine::route::Profile {
    faber_engine::route::PROFILES
        .iter()
        .filter(|p| p.vendor == vendor)
        .max_by_key(|p| (p.iq, p.agent))
        .copied()
        .expect("each supported vendor has measured profiles")
}

#[cfg(test)]
mod judge_tests {
    use super::*;

    #[test]
    fn fake_judge_outputs_keep_verdicts_blind_and_count_both_vendors() {
        for vendor in [Vendor::Claude, Vendor::Codex] {
            let profile = strongest_judge(vendor);
            assert!(
                faber_engine::route::PROFILES.iter().filter(|p| p.vendor == vendor).all(|p| (p.iq, p.agent) <= (profile.iq, profile.agent))
            );
            let cmd = judge_args(vendor, profile.model, profile.effort, 0.5);
            if vendor == Vendor::Codex {
                assert!(cmd.iter().any(|arg| arg == "--ignore-user-config"));
            }
            assert!(cmd.contains(&profile.model.to_string()));
            assert!(cmd.contains(&if vendor == Vendor::Claude { "--no-session-persistence" } else { "--ephemeral" }.to_string()));
            let stdout = match vendor {
                Vendor::Gemini | Vendor::Local => unreachable!("the bench takes only Claude and Codex"),
                Vendor::Claude => {
                    r#"{"type":"result","subtype":"success","result":"{\"winner\":\"B\"}","total_cost_usd":0.2,"usage":{"input_tokens":100,"output_tokens":5,"cache_read_input_tokens":20,"cache_creation_input_tokens":0}}"#
                }
                Vendor::Codex => {
                    "{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"{\\\"winner\\\":\\\"B\\\"}\"}}\n{\"type\":\"turn.completed\",\"usage\":{\"input_tokens\":100,\"output_tokens\":5,\"cached_input_tokens\":20,\"cache_write_input_tokens\":0}}"
                }
            };
            let mut run = Finished { stdout: stdout.into(), stderr: String::new(), code: Some(0), timed_out: false };
            let result = judge_result(vendor, profile.model, &run);
            assert_eq!(result.verdict.unwrap().pick, pure::Pick::B);
            assert!(result.cost_usd.is_some_and(|cost| cost > 0.0));
            run.code = Some(1);
            assert!(judge_result(vendor, profile.model, &run).verdict.is_none());
        }
    }

    #[tokio::test]
    async fn exhausted_budget_starts_no_judge_even_with_a_missing_cli() {
        let options = Options::read().unwrap();
        let request = pure::parse_request("---\nid: x\nkind: chat\n---\nQuestion").unwrap();
        let side = not_run(Side::Plain, "fixture".into());
        let result = judge(
            &options,
            &Cli { command: "missing-judge-must-not-start".into(), prefix: vec![] },
            &request,
            &side,
            &side,
            Path::new("."),
            0.0,
        )
        .await;
        assert_eq!(result.cost_usd, Some(0.0));
        assert!(result.verdict.is_none());
    }
}

async fn judge(options: &Options, cli: &Cli, request: &Request, a: &SideResult, b: &SideResult, dir: &Path, allowance: f64) -> Judged {
    if !allowance.is_finite() || allowance <= 0.0 {
        return Judged { verdict: None, usage: Usage::default(), cost_usd: Some(0.0), note: Some("not judged: no budget remains".into()) };
    }
    let prompt = pure::judge_prompt(&request.asked(), &entry_of(a), &entry_of(b));
    let cmd = judge_args(options.judge_vendor, &options.judge_model, &options.judge_effort, allowance);
    let none = |note: String| Judged { verdict: None, usage: Usage::default(), cost_usd: None, note: Some(note) };
    let input = if options.judge_vendor == Vendor::Codex { format!("{}\n\n{prompt}", pure::JUDGE_INSTRUCTIONS) } else { prompt };
    let run = match run_cli(cli, &cmd, dir, &input, Duration::from_secs(10 * 60)).await {
        Ok(run) => run,
        Err(error) => return none(error),
    };
    judge_result(options.judge_vendor, &options.judge_model, &run)
}

fn judge_args(vendor: Vendor, model: &str, effort: &str, allowance: f64) -> Vec<String> {
    if vendor == Vendor::Codex {
        return args(&[
            "exec",
            "--json",
            "--ephemeral",
            "--ignore-user-config",
            "--skip-git-repo-check",
            "-s",
            "read-only",
            "-m",
            model,
            "-c",
            &format!("model_reasoning_effort=\"{effort}\""),
            "-c",
            "approval_policy=\"never\"",
            "-c",
            "mcp_servers={}",
            "-c",
            "features.shell_tool=false",
            "-c",
            "web_search=\"disabled\"",
            "-c",
            "project_doc_max_bytes=0",
            "--disable",
            "hooks",
            "--disable",
            "apps",
            "--disable",
            "plugins",
            "--disable",
            "computer_use",
            "--disable",
            "browser_use",
            "-",
        ]);
    }
    args(&[
        "-p",
        "--output-format",
        "json",
        "--no-session-persistence",
        "--permission-mode",
        "dontAsk",
        "--model",
        model,
        "--effort",
        effort,
        "--max-budget-usd",
        &format!("{allowance:.2}"),
        "--tools",
        "",
        "--strict-mcp-config",
        "--mcp-config",
        "{\"mcpServers\":{}}",
        "--safe-mode",
        "--setting-sources",
        "",
        "--system-prompt",
        pure::JUDGE_INSTRUCTIONS,
    ])
}

fn judge_result(vendor: Vendor, model: &str, run: &Finished) -> Judged {
    let none = |note: String| Judged { verdict: None, usage: Usage::default(), cost_usd: None, note: Some(note) };
    let parsed = match vendor {
        Vendor::Gemini | Vendor::Local => unreachable!("the bench takes only Claude and Codex"),
        Vendor::Claude => pure::parse_claude_result(&run.stdout),
        Vendor::Codex => pure::parse_codex_events(&run.stdout).map(|mut out| {
            pure::price_codex(&mut out, model, |input, output, read, write| {
                faber_engine::usage::api_price_for_prompt(model, input, output, read, write, 0, input)
            });
            out
        }),
    };
    match parsed {
        Err(error) => none(format!("{error}; stderr: {}", run.stderr.chars().take(300).collect::<String>())),
        Ok(Outcome { text, usage, cost_usd, ok, .. }) => {
            let verdict = (ok && !run.timed_out && run.code == Some(0)).then(|| pure::parse_verdict(&text)).flatten();
            let note = verdict.is_none().then(|| format!("the judge gave no verdict: {}", text.chars().take(300).collect::<String>()));
            Judged { verdict, usage, cost_usd, note }
        }
    }
}

// --- The run -------------------------------------------------------------------------------------------------------

fn write_results(run_dir: &Path, options: &Options, rows: &[Row], spent: &Spend) -> Result<(), Failure> {
    let value = json!({
        "runId": options.run_id,
        "inputs": "inputs",
        "only": options.only,
        "plain": { "cli": options.plain.name(), "model": options.plain_model, "effort": options.plain_effort },
        "faberVendors": options.vendors.iter().map(|v| v.name()).collect::<Vec<_>>(),
        "accountQuiet": !options.busy_account,
        "partialCost": options.partial_cost,
        "typed": options.typed,
        "reopened": options.reopen,
        "judgeOverrides": { "model": options.judge_model, "effort": options.judge_effort },
        "cap": { "usd": options.cap.max_usd, "freshTokens": options.cap.max_fresh_tokens, "perRunUsd": options.per_run_usd },
        "spent": spent,
        "rows": rows,
    });
    std::fs::write(run_dir.join("results.json"), serde_json::to_string_pretty(&value)?)?;
    let tables = render_report(options, rows, spent);
    std::fs::write(run_dir.join("tables.md"), tables)?;
    Ok(())
}

fn render_report(options: &Options, rows: &[Row], spent: &Spend) -> String {
    pure::render_tables(rows, spent, &options.cap) + &pure::solved::render(rows) + &pure::turns::render(rows)
}

fn write_checkpoint(run_dir: &Path, options: &Options, rows: &[Row], row: &Row, spent: &Spend) -> Result<(), Failure> {
    let mut checkpoint = rows.to_vec();
    checkpoint.push(row.clone());
    write_results(run_dir, options, &checkpoint, spent)
}

#[tokio::main]
async fn main() -> Result<(), Failure> {
    // Export the actual wire definitions for paired CLI token measurements, without spending quota.
    if std::env::args().any(|arg| arg == "--tool-definitions") {
        println!("{}", json!({ "mcp": faber_engine::toolbox::mcp_tools(), "dynamic": faber_engine::toolbox::codex_tools() }));
        return Ok(());
    }
    let mut options = Options::read()?;
    if !options.parts.is_empty() {
        return parts::run(options).await;
    }
    if options.workflow_pair {
        return workflow::run(&options).await;
    }
    let root = std::path::absolute(options.dir.join(&options.run_id))?;
    let inputs = if options.dry_run {
        repo_root().join("bench")
    } else {
        std::fs::create_dir_all(&options.dir)?;
        std::fs::create_dir(&root)?;
        inputs::snapshot(&repo_root().join("bench"), &root)?
    };
    let requests = load_requests(&inputs, &options.only)?;
    println!(
        "run {}: {} request(s), Faber on {:?} (Auto) against plain {} ({} {}), judge {} {} (automatic vendor selection), cap US${} or {} first-time tokens",
        options.run_id,
        requests.len(),
        options.vendors.iter().map(|v| v.name()).collect::<Vec<_>>(),
        options.plain.name(),
        options.plain_model,
        options.plain_effort,
        if options.judge_model.is_empty() { "strongest measured profile" } else { &options.judge_model },
        if options.judge_effort.is_empty() { "(profile effort)" } else { &options.judge_effort },
        options.cap.max_usd,
        options.cap.max_fresh_tokens
    );
    for (i, r) in requests.iter().enumerate() {
        println!(
            "  {}. {} [{:?}, {} message(s)] proof {:?}, A is {:?}",
            i + 1,
            r.id,
            r.kind,
            1 + r.then.len(),
            r.proof,
            pure::a_side(&options.run_id, i)
        );
    }
    if options.dry_run {
        return Ok(());
    }
    let node = find_cli("node").ok_or("node is not on the PATH (the fixtures and proofs are Node scripts)")?;
    let judges: BTreeMap<_, _> =
        [Vendor::Claude, Vendor::Codex].into_iter().filter_map(|v| find_cli(v.name()).map(|cli| (v, cli))).collect();
    if judges.is_empty() {
        return Err("no judge CLI is installed".into());
    }
    let available: Vec<_> = judges.keys().map(|v| v.name()).collect();
    // Existing overrides stay on the old default vendor; never send its model to another CLI.
    let pinned = (!options.judge_model.is_empty() || !options.judge_effort.is_empty())
        .then(|| pure::choose_judge(options.plain.name(), &pure::Authors::default(), &available, None).expect("a judge is installed"));
    let (judge_model, judge_effort) = (options.judge_model.clone(), options.judge_effort.clone());
    if (options.plain == Vendor::Claude
        || options.vendors.contains(&Vendor::Claude)
        || (judges.contains_key(&Vendor::Claude) && pinned != Some("codex")))
        && faber_engine::signals::claude_env_billed(std::env::vars_os())
    {
        return Err("an environment variable would bill Claude Code per use; the benchmark runs on the subscription only".into());
    }
    let mut clis = BTreeMap::new();
    for vendor in &options.vendors {
        clis.insert(*vendor, find_cli(vendor.name()).ok_or_else(|| format!("{} is not installed", vendor.name()))?);
    }
    let plain_cli = find_cli(options.plain.name()).ok_or_else(|| format!("{} is not installed", options.plain.name()))?;
    let judge_dir = root.join("judge");
    std::fs::create_dir_all(&judge_dir)?;

    let (mut rows, mut spent) = (Vec::new(), Spend::default());
    let mut accounts = bench_quiet::Accounts::new(&root);
    accounts.busy = options.busy_account;
    write_results(&root, &options, &rows, &spent)?;
    for (index, request) in requests.iter().enumerate() {
        let a = pure::a_side(&options.run_id, index);
        let mut row = Row { title: request.title.clone(), a, ..Row::blank(&request.id, request.kind) };
        if options.plain != Vendor::Claude && !request.then.is_empty() {
            row.skipped = Some("its later messages need --plain claude".into());
            rows.push(row);
            continue;
        }
        if let Some(why) = options.cap.reached(&spent) {
            println!("stopping before {}: {why}", request.id);
            row.skipped = Some(format!("the cap was reached: {why}"));
            rows.push(row);
            continue;
        }
        println!("[{}/{}] {}", index + 1, requests.len(), request.id);
        let work = prepare(request, &root, &node.command, &inputs, None)?;
        if let Err(error) = accounts.wait(&judges, &[options.plain], &mut spent).await {
            write_checkpoint(&root, &options, &rows, &row, &spent)?;
            return Err(error.into());
        }
        let mut plain = run_plain(&options, &plain_cli, request, &work, options.cap.allowance(&spent, options.per_run_usd)).await;
        accounts.worked(&[options.plain]);
        spent.add_side(&plain);
        row.plain = Some(plain.clone());
        write_checkpoint(&root, &options, &rows, &row, &spent)?;
        println!("  plain: ok {}, {:.0}s, US${:?}, {}", plain.ok, plain.secs, plain.cost_usd, plain.error.as_deref().unwrap_or(""));
        let mut faber = if let Some(why) = options.cap.reached(&spent) {
            not_run(Side::Faber, why)
        } else {
            if let Err(error) = accounts.wait(&judges, &options.vendors, &mut spent).await {
                write_checkpoint(&root, &options, &rows, &row, &spent)?;
                return Err(error.into());
            }
            let trial = Trial { partial: options.partial_cost, typed: options.typed, reopen: options.reopen, ..Trial::default() };
            run_faber(&clis, request, &work, &root, options.cap.allowance(&spent, options.per_run_usd), trial).await
        };
        accounts.worked(&options.vendors);
        spent.add_side(&faber);
        row.faber = Some(faber.clone());
        write_checkpoint(&root, &options, &rows, &row, &spent)?;
        println!(
            "  faber: ok {}, {:.0}s, US$ {}, {} [{}]",
            faber.ok,
            faber.secs,
            usd_word(faber.cost_usd, faber.unmetered_calls),
            faber.error.as_deref().unwrap_or(""),
            faber.models.join("; ")
        );
        prove(&node, request, &work, &mut plain, &root, &inputs).await;
        prove(&node, request, &work, &mut faber, &root, &inputs).await;
        row.plain = Some(plain.clone());
        row.faber = Some(faber.clone());
        write_checkpoint(&root, &options, &rows, &row, &spent)?;
        let proofs = |s: &SideResult| s.proof.as_ref().map(|p| p.pass);
        println!("  proofs: faber {:?}, plain {:?}", proofs(&faber), proofs(&plain));
        if faber.reply.trim().is_empty() || plain.reply.trim().is_empty() {
            println!("  no judging: a side gave no reply");
        } else if let Some(why) = options.cap.reached(&spent) {
            row.skipped = Some(format!("not judged, the cap was reached: {why}"));
        } else {
            let (first, second) = if a == Side::Faber { (&faber, &plain) } else { (&plain, &faber) };
            let name = pure::choose_judge(options.plain.name(), &faber.authors, &available, pinned).expect("a judge is installed");
            let vendor = *judges.keys().find(|v| v.name() == name).expect("selected an installed CLI");
            let profile = strongest_judge(vendor);
            options.judge_vendor = vendor;
            options.judge_model = if judge_model.is_empty() { profile.model.into() } else { judge_model.clone() };
            options.judge_effort = if judge_effort.is_empty() { profile.effort.into() } else { judge_effort.clone() };
            if let Err(error) = accounts.wait(&judges, &[vendor], &mut spent).await {
                write_checkpoint(&root, &options, &rows, &row, &spent)?;
                return Err(error.into());
            }
            row.judge = Some(pure::JudgeReview {
                vendor: name.into(),
                model: options.judge_model.clone(),
                effort: options.judge_effort.clone(),
                independent_plain: name != options.plain.name(),
                independent_faber: faber.authors.independent_of(name),
            });
            row.judge_attempted = true;
            let judged =
                judge(&options, &judges[&vendor], request, first, second, &judge_dir, options.cap.allowance(&spent, options.per_run_usd))
                    .await;
            accounts.worked(&[vendor]);
            spent.add(&judged.usage, judged.cost_usd);
            row.judge_cost_usd = judged.cost_usd;
            row.judge_usage = judged.usage;
            row.winner = judged.verdict.as_ref().and_then(|v| pure::reveal(v.pick, a));
            println!(
                "  judge: {:?} -> {:?}; {}",
                judged.verdict.as_ref().map(|v| v.pick),
                row.winner,
                judged.verdict.as_ref().map_or("", |v| &v.reason)
            );
            row.verdict = judged.verdict;
            if let Some(note) = judged.note {
                println!("  {note}");
            }
        }
        row.faber = Some(faber);
        row.plain = Some(plain);
        rows.push(row);
        options.judge_model.clone_from(&judge_model);
        options.judge_effort.clone_from(&judge_effort);
        write_results(&root, &options, &rows, &spent)?;
    }
    write_results(&root, &options, &rows, &spent)?;
    println!("\n{}", render_report(&options, &rows, &spent));
    println!("results: {}", root.join("results.json").display());
    Ok(())
}

#[cfg(test)]
mod checkpoint_tests {
    use super::*;

    #[test]
    fn a_completed_side_is_saved_before_the_next_admission_without_changing_spending() {
        let dir = tempfile::tempdir().unwrap();
        let options = Options::read().unwrap();
        let mut plain = failed(Side::Plain, 1.0, "fixture");
        plain.reply = "saved reply".into();
        plain.cost_usd = Some(0.75);
        let spent = Spend { usd: 0.75, ..Default::default() };
        let row = Row { a: Side::Plain, plain: Some(plain), ..Row::blank("fixture", Kind::Chat) };
        write_checkpoint(dir.path(), &options, &[], &row, &spent).unwrap();
        let saved: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(dir.path().join("results.json")).unwrap()).unwrap();
        assert_eq!(saved["rows"][0]["plain"]["reply"], "saved reply");
        assert!(saved["rows"][0]["faber"].is_null());
        assert_eq!(saved["spent"]["usd"], 0.75);
        assert!(!spent.unknown_cost);
    }
}
