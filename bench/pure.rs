//! The benchmark's pure parts: what a request file says, who is "A" and "B", what the judge answered, what a CLI
//! reported, the spend cap and the report. Nothing here starts a process, reads a file or calls a CLI, so the engine's
//! tests run it (`engine/tests/all.rs`) and the runner (`engine/examples/bench.rs`) includes the same file.
//! How to run the benchmark: docs/dev/benchmark.md.

use serde::Serialize;
use serde_json::Value;

#[path = "quiet.rs"]
pub mod quiet;
#[path = "solved.rs"]
pub mod solved;
#[path = "turns.rs"]
pub mod turns;

// --- Requests -------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// Work in a folder: Projects on Faber's side, a folder on the plain CLI's.
    Project,
    /// A question: the Chat area on Faber's side, an empty folder on the plain CLI's.
    Chat,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub id: String,
    pub title: String,
    pub kind: Kind,
    /// `bench/fixtures/<name>.mjs` writes the starting folder; none starts from a README.
    pub fixture: Option<String>,
    /// `bench/proofs/<name>.mjs` checks the result; none leaves the verdict to the judge alone.
    pub proof: Option<String>,
    pub prompt: String,
    /// The messages the person sends after the first answer, in order (`then:` lines), each in the same conversation.
    pub then: Vec<String>,
}

impl Request {
    /// Every message of the person, first to last.
    pub fn messages(&self) -> impl Iterator<Item = &String> {
        std::iter::once(&self.prompt).chain(&self.then)
    }

    /// Every message, as the judge reads the request.
    pub fn asked(&self) -> String {
        let mut asked = self.prompt.clone();
        for message in &self.then {
            asked.push_str(&format!("\n\nThen, after an answer to that:\n{message}"));
        }
        asked
    }
}

/// A request file: `key: value` lines between two `---` lines, then the prompt exactly as the person would type it.
pub fn parse_request(text: &str) -> Result<Request, String> {
    let text = text.replace("\r\n", "\n");
    let rest = text.strip_prefix("---\n").ok_or("a request file starts with a --- line")?;
    let (head, prompt) = rest.split_once("\n---\n").ok_or("the header needs a closing --- line")?;
    let (mut id, mut title, mut kind, mut fixture, mut proof, mut then) = (None, None, None, None, None, vec![]);
    for line in head.lines().filter(|l| !l.trim().is_empty()) {
        let (key, value) = line.split_once(':').ok_or_else(|| format!("not a `key: value` line: {line}"))?;
        let value = value.trim().to_string();
        match key.trim() {
            "id" => id = Some(value),
            "title" => title = Some(value),
            "kind" => {
                kind = Some(match value.as_str() {
                    "project" => Kind::Project,
                    "chat" => Kind::Chat,
                    other => return Err(format!("kind is project or chat, not {other}")),
                })
            }
            "fixture" => fixture = Some(value).filter(|v| v != "none"),
            "proof" => proof = Some(value).filter(|v| v != "none"),
            "then" if value.is_empty() => return Err("a then: line needs the message".into()),
            "then" => then.push(value),
            other => return Err(format!("unknown header key {other}")),
        }
    }
    let prompt = prompt.trim().to_string();
    if prompt.is_empty() {
        return Err("the request has no prompt".into());
    }
    let id = id.ok_or("the header needs an id")?;
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return Err(format!("id {id} is not a lowercase word with dashes"));
    }
    Ok(Request {
        title: title.unwrap_or_else(|| id.clone()),
        id,
        kind: kind.ok_or("the header needs a kind")?,
        fixture,
        proof,
        prompt,
        then,
    })
}

// --- Blind pairs ----------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Faber,
    Plain,
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::Faber => Side::Plain,
            Side::Plain => Side::Faber,
        }
    }
}

fn fnv(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))
}

/// Who is shown as "A": the run picks the first request's side by its id, then the sides alternate, so a run never shows
/// one side first in every request (a judge leans toward the first answer) and the same run id always deals the same way.
pub fn a_side(run_id: &str, index: usize) -> Side {
    let first_is_faber = fnv(run_id).is_multiple_of(2);
    if first_is_faber == index.is_multiple_of(2) { Side::Faber } else { Side::Plain }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum Pick {
    A,
    B,
    Tie,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Verdict {
    pub pick: Pick,
    pub score_a: Option<f64>,
    pub score_b: Option<f64>,
    pub reason: String,
}

/// The judge's last JSON object: `{"winner":"A"|"B"|"tie","a":7,"b":5,"reason":"..."}`. Text before it is ignored.
pub fn parse_verdict(text: &str) -> Option<Verdict> {
    let mut end = text.len();
    while let Some(close) = text[..end].rfind('}') {
        let mut start = close;
        while let Some(open) = text[..start].rfind('{') {
            if let Ok(v) = serde_json::from_str::<Value>(&text[open..=close])
                && let Some(winner) = v.get("winner").and_then(Value::as_str)
            {
                let pick = match winner.trim().to_ascii_lowercase().as_str() {
                    "a" => Pick::A,
                    "b" => Pick::B,
                    "tie" => Pick::Tie,
                    _ => return None,
                };
                return Some(Verdict {
                    pick,
                    score_a: v.get("a").and_then(Value::as_f64),
                    score_b: v.get("b").and_then(Value::as_f64),
                    reason: v.get("reason").and_then(Value::as_str).unwrap_or_default().trim().to_string(),
                });
            }
            start = open;
        }
        end = close;
    }
    None
}

/// The answer revealed after the vote: the side that won, none for a tie.
pub fn reveal(pick: Pick, a: Side) -> Option<Side> {
    match pick {
        Pick::A => Some(a),
        Pick::B => Some(a.other()),
        Pick::Tie => None,
    }
}

/// Text that names Faber would tell the judge which side it reads; the name goes before the judge sees the answer.
pub fn scrub(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while let Some(found) = lower[at..].find("faber") {
        out.push_str(&text[at..at + found]);
        out.push_str("the app");
        at += found + 5;
    }
    out.push_str(&text[at..]);
    out
}

/// A single-file page is often 8 to 30 KB: a cap below that showed the judge half a script, which it took for broken work.
const FILE_BYTES: usize = 48_000;
const FILES_BYTES: usize = 120_000;
const REPLY_CHARS: usize = 12_000;

fn clip(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut cut: String = text.chars().take(max_chars).collect();
    cut.push_str("\n[cut: the rest is not shown]");
    cut
}

/// One side's work as the judge reads it: the final reply, then the folder (every path, and the text of the files that
/// fit the caps; `None` is a file that is not text), then the automatic check.
pub fn render_entry(reply: &str, files: &[(String, Option<String>)], proof: Option<&Proof>) -> String {
    let mut out = format!("### Final reply\n{}\n", clip(&scrub(reply), REPLY_CHARS));
    if !files.is_empty() {
        out.push_str("\n### Files in the folder\n");
        for (path, _) in files {
            out.push_str(&format!("- {}\n", scrub(path)));
        }
        let mut left = FILES_BYTES;
        for (path, content) in files {
            let Some(content) = content.as_deref().filter(|c| !c.is_empty()) else { continue };
            if left == 0 {
                out.push_str("\n[more files exist than are shown]\n");
                break;
            }
            let take = content.len().min(FILE_BYTES).min(left);
            let mut cut = take;
            while !content.is_char_boundary(cut) {
                cut -= 1;
            }
            out.push_str(&format!("\n#### {}\n```\n{}", scrub(path), scrub(&content[..cut])));
            if cut < content.len() {
                out.push_str("\n[cut]");
            }
            out.push_str("\n```\n");
            left -= cut;
        }
    }
    if let Some(proof) = proof {
        out.push_str(&format!("\n### Automatic check: {}\n", if proof.pass { "passed" } else { "FAILED" }));
        for check in &proof.checks {
            out.push_str(&format!("- {}: {}{}\n", if check.ok { "ok" } else { "FAILED" }, check.name, detail(&check.detail)));
        }
    }
    out
}

fn detail(text: &str) -> String {
    if text.is_empty() { String::new() } else { format!(" ({})", clip(text, 300)) }
}

pub const JUDGE_INSTRUCTIONS: &str = "You judge two answers, A and B, to the same request from a person. You do not know who or what wrote \
either, and names that appear inside an answer say nothing about it. Judge what the person receives: does it do what was asked, is it \
correct, complete and clear, without padding or invented facts. When work was done in a folder, the files matter more than the words \
about them. An automatic check is a fact: a failed check is a real defect, and a passed one does not make the work good. A longer answer \
is not a better one. A file marked [cut] is longer than what you were shown: never count the part you cannot see as missing or broken. \
Think briefly, then end with one line of JSON and nothing after it: \
{\"winner\":\"A\" or \"B\" or \"tie\",\"a\":<1-10>,\"b\":<1-10>,\"reason\":\"one or two plain sentences\"}. Say tie only when you \
cannot tell them apart.";

pub fn judge_prompt(request: &str, a: &str, b: &str) -> String {
    format!("## The request\n{}\n\n## Answer A\n{a}\n\n## Answer B\n{b}\n", request.trim())
}

// --- What a CLI reported --------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
}

impl Usage {
    /// What the model read or wrote for the first time; cache reads are the cheap, repeated part.
    pub fn fresh(&self) -> u64 {
        self.input + self.output + self.cache_write
    }
    pub fn add(&mut self, other: &Usage) {
        self.input += other.input;
        self.output += other.output;
        self.cache_read += other.cache_read;
        self.cache_write += other.cache_write;
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Outcome {
    pub text: String,
    pub ok: bool,
    pub error: Option<String>,
    pub usage: Usage,
    pub usage_incomplete: bool,
    /// API-equivalent dollars; none when the native report or model/context pricing is unavailable.
    pub cost_usd: Option<f64>,
    pub models: Vec<String>,
    pub turns: Option<u64>,
}

fn number(v: &Value, key: &str) -> u64 {
    v.get(key).and_then(Value::as_u64).unwrap_or(0)
}

/// The CLI session a `claude -p --output-format json` run used, for the next message's `--resume`.
pub fn claude_session(stdout: &str) -> Option<String> {
    let value: Value = serde_json::from_str(stdout.trim()).ok()?;
    let id = |v: &Value| v.get("session_id").and_then(Value::as_str).filter(|id| !id.is_empty()).map(String::from);
    match &value {
        Value::Array(events) => events.iter().rev().find_map(id),
        other => id(other),
    }
}

/// `claude -p --output-format json`: one result object, or a list of events that ends with it.
pub fn parse_claude_result(stdout: &str) -> Result<Outcome, String> {
    let value: Value = serde_json::from_str(stdout.trim()).map_err(|e| format!("the CLI's result is not JSON: {e}"))?;
    let result = match &value {
        Value::Array(events) => events.iter().rev().find(|e| e.get("type").and_then(Value::as_str) == Some("result")),
        other => Some(other),
    }
    .ok_or("the CLI's result has no result object")?;
    let usage = result.get("usage").cloned().unwrap_or(Value::Null);
    let is_error = result.get("is_error").and_then(Value::as_bool).unwrap_or(false);
    let subtype = result.get("subtype").and_then(Value::as_str).unwrap_or_default();
    Ok(Outcome {
        text: result.get("result").and_then(Value::as_str).unwrap_or_default().to_string(),
        ok: !is_error && (subtype.is_empty() || subtype == "success"),
        error: (is_error || (!subtype.is_empty() && subtype != "success")).then(|| format!("is_error {is_error}, subtype {subtype}")),
        usage: Usage {
            input: number(&usage, "input_tokens"),
            output: number(&usage, "output_tokens"),
            cache_read: number(&usage, "cache_read_input_tokens"),
            cache_write: number(&usage, "cache_creation_input_tokens"),
        },
        usage_incomplete: !["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]
            .iter()
            .all(|key| usage[*key].as_u64().is_some()),
        cost_usd: result.get("total_cost_usd").and_then(Value::as_f64).filter(|cost| cost.is_finite() && *cost >= 0.0),
        models: result.get("modelUsage").and_then(Value::as_object).map(|m| m.keys().cloned().collect()).unwrap_or_default(),
        turns: result.get("num_turns").and_then(Value::as_u64),
    })
}

/// `codex exec --json`: one event per line; the last agent message is the reply and each finished turn adds its usage.
/// Codex reports no price; `price_codex` applies the shared model prices when context evidence permits. Not yet run against a
/// live account (its quota was out on 2026-10-22), so a first real run must check it.
pub fn parse_codex_events(stdout: &str) -> Result<Outcome, String> {
    let mut out = Outcome::default();
    let (mut seen, mut failed) = (false, None);
    for line in stdout.lines().filter(|l| l.trim_start().starts_with('{')) {
        let Ok(event) = serde_json::from_str::<Value>(line) else { continue };
        seen = true;
        match event.get("type").and_then(Value::as_str) {
            Some("item.completed") => {
                let item = &event["item"];
                if item.get("type").and_then(Value::as_str) == Some("agent_message")
                    && let Some(text) = item.get("text").and_then(Value::as_str)
                {
                    out.text = text.to_string();
                }
            }
            Some("turn.completed") => {
                let u = &event["usage"];
                // Codex's input count includes what it read from the cache.
                let cached = number(u, "cached_input_tokens");
                let written = number(u, "cache_write_input_tokens");
                out.usage_incomplete |= !["input_tokens", "output_tokens", "cached_input_tokens", "cache_write_input_tokens"]
                    .iter()
                    .all(|key| u[*key].as_u64().is_some())
                    || cached.checked_add(written).is_none_or(|cache| cache > number(u, "input_tokens"));
                out.usage.add(&Usage {
                    input: number(u, "input_tokens").saturating_sub(cached.saturating_add(written)),
                    output: number(u, "output_tokens"),
                    cache_read: cached,
                    cache_write: written,
                });
                out.turns = Some(out.turns.unwrap_or(0) + 1);
            }
            Some("turn.failed" | "error") => failed = Some(event.to_string()),
            _ => {}
        }
    }
    if !seen {
        return Err("Codex printed no events".into());
    }
    out.ok = failed.is_none() && !out.text.is_empty();
    out.error = failed.or_else(|| out.text.is_empty().then(|| "Codex gave no reply".into()));
    Ok(out)
}

/// CLI turn totals do not identify each request's context tier. Large totals stay unknown.
pub fn price_codex(out: &mut Outcome, model: &str, price: impl Fn(u64, u64, u64, u64) -> Option<f64>) {
    out.models = vec![model.to_string()];
    out.cost_usd = None;
    if !out.usage_incomplete && out.turns == Some(1) && out.usage.input + out.usage.cache_read + out.usage.cache_write <= 272_000 {
        out.cost_usd = price(
            out.usage.input + out.usage.cache_read + out.usage.cache_write,
            out.usage.output,
            out.usage.cache_read,
            out.usage.cache_write,
        );
    }
}

/// A private benchmark engine's ledger delta includes routing and auxiliary work, unlike messages alone.
pub fn ledger_cost(before: (f64, u64), after: (f64, u64)) -> Option<f64> {
    (before.0.is_finite() && after.0.is_finite() && after.0 >= before.0 && after.1 == before.1).then_some(after.0 - before.0)
}

/// The reply of a Faber answer from its UTF-16 offset (`Message.activity_end`): the part after the working notes.
pub fn from_utf16(text: &str, offset: usize) -> &str {
    let mut units = 0;
    for (at, c) in text.char_indices() {
        if units >= offset {
            return &text[at..];
        }
        units += c.len_utf16();
    }
    ""
}

// --- Proofs ---------------------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Check {
    pub name: String,
    pub ok: bool,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Proof {
    pub pass: bool,
    pub checks: Vec<Check>,
}

/// A proof script prints its result as the last JSON line: `{"pass":true,"checks":[{"name":"..","ok":true,"detail":".."}]}`.
/// Only a successful process exit can supply a result; `pass` requires every check, whatever the script claims.
pub fn parse_proof(stdout: &str, code: Option<i32>) -> Option<Proof> {
    if code != Some(0) {
        return None;
    }
    let v: Value = stdout.lines().rev().filter(|l| l.trim_start().starts_with('{')).find_map(|l| serde_json::from_str(l).ok())?;
    let checks: Vec<Check> = v
        .get("checks")?
        .as_array()?
        .iter()
        .map(|c| Check {
            name: c.get("name").and_then(Value::as_str).unwrap_or("check").to_string(),
            ok: c.get("ok").and_then(Value::as_bool).unwrap_or(false),
            detail: c.get("detail").and_then(Value::as_str).unwrap_or_default().to_string(),
        })
        .collect();
    (!checks.is_empty()).then(|| Proof { pass: checks.iter().all(|c| c.ok), checks })
}

// --- The cap --------------------------------------------------------------------------------------------------------

/// What a run may spend before it stops: API-equivalent dollars as the CLIs report them, and first-time tokens
/// (input, output, cache writes; cache reads are not counted).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Cap {
    pub max_usd: f64,
    pub max_fresh_tokens: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct Spend {
    pub usd: f64,
    pub unknown_cost: bool,
    /// Faber's side calls that ended without a price in a run that goes on without them: `usd` is then a floor.
    pub unmetered_calls: u64,
    pub usage: Usage,
}

impl Spend {
    pub fn add(&mut self, usage: &Usage, usd: Option<f64>) {
        match usd.filter(|c| c.is_finite() && *c >= 0.0) {
            Some(cost) => self.usd += cost,
            None => self.unknown_cost = true,
        }
        self.usage.add(usage);
    }

    pub fn add_side(&mut self, side: &SideResult) {
        self.add(&side.usage, side.cost_usd);
        self.unmetered_calls += side.unmetered_calls;
    }
}

impl Cap {
    /// Why the run must stop now, or none while it is inside the cap.
    pub fn reached(&self, spent: &Spend) -> Option<String> {
        if spent.usd >= self.max_usd {
            Some(format!("US${:.2} spent, cap US${:.2}", spent.usd, self.max_usd))
        } else if spent.usage.fresh() >= self.max_fresh_tokens {
            Some(format!("{} first-time tokens spent, cap {}", spent.usage.fresh(), self.max_fresh_tokens))
        } else if spent.unknown_cost {
            Some("cost unknown: no further paid work admitted".into())
        } else {
            None
        }
    }
    /// The dollars one more run may still spend, at most `per_run`.
    pub fn allowance(&self, spent: &Spend, per_run: f64) -> f64 {
        if self.reached(spent).is_some() { 0.0 } else { (self.max_usd - spent.usd).clamp(0.0, per_run) }
    }
}

// --- Judge independence ----------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Default, Serialize)]
pub struct Authors {
    pub vendors: Vec<String>,
    pub complete: bool,
}

impl Authors {
    pub fn independent_of(&self, vendor: &str) -> bool {
        self.complete && !self.vendors.is_empty() && !self.vendors.iter().any(|v| v == vendor)
    }

    pub fn record(&mut self, vendor: Option<&str>, untracked_delegation: bool) {
        if let Some(vendor) = vendor {
            if !self.vendors.iter().any(|v| v == vendor) {
                self.vendors.push(vendor.into());
            }
        } else {
            self.complete = false;
        }
        // Delegated sessions do not persist their vendors in the parent's tool rows.
        self.complete &= !untracked_delegation;
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct JudgeReview {
    pub vendor: String,
    pub model: String,
    pub effort: String,
    pub independent_plain: bool,
    pub independent_faber: bool,
}

impl JudgeReview {
    pub fn qualified(&self) -> bool {
        self.independent_plain && self.independent_faber
    }
}

/// Prefer a non-author of Faber; break ties with independence from plain. Overrides pin their original vendor.
pub fn choose_judge<'a>(plain: &str, authors: &Authors, available: &'a [&str], pinned: Option<&str>) -> Option<&'a str> {
    available
        .iter()
        .copied()
        .filter(|v| pinned.is_none_or(|p| p == *v))
        .min_by_key(|v| (authors.vendors.iter().any(|a| a == v), *v == plain))
}

// --- The report -----------------------------------------------------------------------------------------------------

use faber_engine::BenchPart;
use faber_engine::router::Effort;

pub fn parse_parts(value: &str) -> Result<Vec<BenchPart>, String> {
    if value == "all" {
        return Ok(BenchPart::ALL.to_vec());
    }
    let mut parts = Vec::new();
    for name in value.split(',') {
        let part = BenchPart::ALL.into_iter().find(|part| part.name() == name).ok_or_else(|| format!("unknown benchmark part: {name}"))?;
        if parts.contains(&part) {
            return Err(format!("duplicate benchmark part: {name}"));
        }
        parts.push(part);
    }
    Ok(parts)
}

/// The model both trials of a pair run on, from `--parts-model model@effort`. Auto picks per trial, and on one request it
/// may pick two models, which then decide the verdict more than the part does. The router's pair stays on Auto: choosing
/// the model is what that part does.
pub fn parts_model(value: Option<&str>, part: BenchPart) -> Result<Option<(String, Effort)>, String> {
    let Some(value) = value else { return Ok(None) };
    let efforts = [Effort::Low, Effort::Medium, Effort::High, Effort::Xhigh];
    let Some((model, effort)) = value
        .split_once('@')
        .filter(|(model, _)| !model.is_empty())
        .and_then(|(model, effort)| Some((model, efforts.into_iter().find(|known| known.name() == effort)?)))
    else {
        return Err("--parts-model takes model@effort, with effort low, medium, high or xhigh".into());
    };
    Ok((part != BenchPart::Router).then(|| (model.into(), effort)))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Condition {
    On,
    Off,
}

impl Condition {
    pub fn name(self) -> &'static str {
        match self {
            Self::On => "on",
            Self::Off => "off",
        }
    }

    pub fn other(self) -> Self {
        match self {
            Self::On => Self::Off,
            Self::Off => Self::On,
        }
    }
}

pub fn part_order(run_id: &str, index: usize) -> [Condition; 2] {
    if a_side(run_id, index) == Side::Faber { [Condition::On, Condition::Off] } else { [Condition::Off, Condition::On] }
}

#[derive(Serialize)]
pub struct PartRow {
    pub part: &'static str,
    pub request: String,
    pub order: [Condition; 2],
    pub a: Condition,
    pub on: Option<SideResult>,
    pub off: Option<SideResult>,
    pub verdict: Option<Verdict>,
    pub independent: bool,
    pub judge_cost_usd: Option<f64>,
    pub judge_usage: Usage,
    pub note: Option<String>,
}

impl PartRow {
    pub fn new(part: BenchPart, request: &str, run_id: &str, index: usize) -> Self {
        let order = part_order(run_id, index);
        Self {
            part: part.name(),
            request: request.into(),
            order,
            a: part_order(&format!("{run_id}-judge"), index)[0],
            on: None,
            off: None,
            verdict: None,
            independent: false,
            judge_cost_usd: None,
            judge_usage: Usage::default(),
            note: None,
        }
    }

    pub fn side(&self, condition: Condition) -> Option<&SideResult> {
        match condition {
            Condition::On => self.on.as_ref(),
            Condition::Off => self.off.as_ref(),
        }
    }

    pub fn side_mut(&mut self, condition: Condition) -> &mut Option<SideResult> {
        match condition {
            Condition::On => &mut self.on,
            Condition::Off => &mut self.off,
        }
    }

    fn verdict_for(&self, condition: Condition) -> &'static str {
        match self.verdict.as_ref().map(|verdict| verdict.pick) {
            Some(Pick::Tie) => "tie",
            Some(pick) if (pick == Pick::A) == (condition == self.a) => "win",
            Some(_) => "loss",
            None => "not judged",
        }
    }
}

pub fn render_parts(rows: &[PartRow]) -> String {
    use std::fmt::Write;
    let mut table = String::from(concat!(
        "Time is wall seconds. Input includes cache writes. Tokens cover recorded replies only.\n\n",
        "| Part | Request | Condition | Ran | Time (s) | Input | Cached input | Output | Extra calls | Verdict |\n",
        "| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |\n",
    ));
    for row in rows {
        for (index, condition) in row.order.into_iter().enumerate() {
            let metrics = row.side(condition).map_or_else(
                || "? | ? | ? | ? | ?".to_string(),
                |side| {
                    format!(
                        "{:.2} | {} | {} | {} | {}",
                        side.wall_secs,
                        side.usage.input + side.usage.cache_write,
                        side.usage.cache_read,
                        side.usage.output,
                        side.extra_calls.map_or_else(|| "?".into(), |n| n.to_string())
                    )
                },
            );
            let verdict = row.verdict_for(condition);
            let qualification = if row.verdict.is_some() && !row.independent { " (independence unconfirmed)" } else { "" };
            writeln!(
                table,
                "| {} | {} | {} | {} | {metrics} | {verdict}{qualification} |",
                row.part,
                row.request,
                condition.name(),
                index + 1
            )
            .expect("write to String");
        }
    }
    table
}

#[derive(Debug, Clone, Serialize)]
pub struct SideResult {
    pub side: Side,
    pub ok: bool,
    pub error: Option<String>,
    /// The reply's own time: the plain CLI's run, or the reply's `took` in Faber (from the message sent to the end of the
    /// answer, the router and a project's copy included).
    pub secs: f64,
    /// From starting the side to its end: for Faber also the engine's start, its plan check and the wait for a project's checks.
    pub wall_secs: f64,
    pub usage: Usage,
    /// Routing and auxiliary token counters are not exposed by the engine ledger.
    pub usage_incomplete: bool,
    /// None when it is not known. With `unmetered_calls` it is a floor.
    pub cost_usd: Option<f64>,
    /// Faber's side calls (router, first-request judge, title) that ended without a price, in a `--partial-cost` run.
    pub unmetered_calls: u64,
    /// One entry per message of the person.
    pub turns: Vec<turns::Turn>,
    /// What each part of Faber spent, by its ledger name; empty for the plain side.
    pub parts: std::collections::BTreeMap<String, turns::Part>,
    pub models: Vec<String>,
    /// The model the side asked its CLI for; None for Faber, whose replies record a swap themselves (`Message::asked_model`).
    pub requested_model: Option<String>,
    pub authors: Authors,
    pub reply: String,
    pub folder: Option<String>,
    pub proof: Option<Proof>,
    pub stopped_by_cap: bool,
    /// The run hit the time limit (`RUN_LIMIT`); its proof still runs, so a stop that threw away passing work shows.
    pub timed_out: bool,
    pub extra_calls: Option<u64>,
}

impl SideResult {
    /// A side that has done nothing yet.
    pub fn blank(side: Side) -> Self {
        Self {
            side,
            ok: false,
            error: None,
            secs: 0.0,
            wall_secs: 0.0,
            usage: Usage::default(),
            usage_incomplete: false,
            cost_usd: None,
            unmetered_calls: 0,
            turns: vec![],
            parts: Default::default(),
            models: vec![],
            requested_model: None,
            authors: Authors::default(),
            reply: String::new(),
            folder: None,
            proof: None,
            stopped_by_cap: false,
            timed_out: false,
            extra_calls: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Row {
    pub request: String,
    pub title: String,
    pub kind: Kind,
    pub a: Side,
    pub verdict: Option<Verdict>,
    pub winner: Option<Side>,
    pub faber: Option<SideResult>,
    pub plain: Option<SideResult>,
    pub judge_cost_usd: Option<f64>,
    pub judge_attempted: bool,
    pub judge: Option<JudgeReview>,
    pub judge_usage: Usage,
    pub skipped: Option<String>,
}

impl Row {
    pub fn blank(request: &str, kind: Kind) -> Self {
        Self {
            request: request.into(),
            title: request.into(),
            kind,
            a: Side::Faber,
            verdict: None,
            winner: None,
            faber: None,
            plain: None,
            judge_cost_usd: None,
            judge_attempted: false,
            judge: None,
            judge_usage: Usage::default(),
            skipped: None,
        }
    }
}

fn proof_word(side: &Option<SideResult>) -> String {
    match side.as_ref().and_then(|s| s.proof.as_ref()) {
        None => "none".into(),
        Some(p) => format!("{} ({}/{})", if p.pass { "pass" } else { "FAIL" }, p.checks.iter().filter(|c| c.ok).count(), p.checks.len()),
    }
}

fn tokens_word(side: &Option<SideResult>) -> String {
    side.as_ref().map_or("-".into(), |s| {
        format!("{} ({} cached){}", s.usage.fresh(), s.usage.cache_read, if s.usage_incomplete { " partial" } else { "" })
    })
}

fn usd_word(usd: Option<f64>) -> String {
    turns::usd_word(usd, 0)
}

/// A side's dollars, and how many calls are missing from them.
fn cost_word(side: &Option<SideResult>) -> String {
    let (usd, missing) = side.as_ref().map_or((None, 0), |s| (s.cost_usd, s.unmetered_calls));
    let word = turns::usd_word(usd, missing);
    match missing {
        n if usd.is_none() || n == 0 => word,
        1 => format!("{word} (1 call without a price)"),
        n => format!("{word} ({n} calls without a price)"),
    }
}

fn secs_word(side: &Option<SideResult>) -> String {
    side.as_ref().map_or("-".into(), |s| format!("{:.0}", s.secs))
}

fn winner_word(row: &Row) -> &'static str {
    match (&row.verdict, row.winner) {
        (None, _) => "no verdict",
        (Some(_), Some(Side::Faber)) => "Faber",
        (Some(_), Some(Side::Plain)) => "plain",
        (Some(_), None) => "tie",
    }
}

/// The report's table and totals, in Markdown. The writer adds the words around it.
pub fn render_tables(rows: &[Row], spent: &Spend, cap: &Cap) -> String {
    let mut out = String::from(
        "| Request | Kind | Judge (blind) | Faber proof | Plain proof | Faber s | Plain s | Faber tokens | Plain tokens | Faber US$ | Plain US$ |\n\
         | :--- | :--- | :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |\n",
    );
    for r in rows {
        out.push_str(&format!(
            "| {} | {:?} | {} | {} | {} | {} | {} | {} | {} | {} | {} |\n",
            r.request,
            r.kind,
            winner_word(r),
            proof_word(&r.faber),
            proof_word(&r.plain),
            secs_word(&r.faber),
            secs_word(&r.plain),
            tokens_word(&r.faber),
            tokens_word(&r.plain),
            cost_word(&r.faber),
            cost_word(&r.plain),
        ));
    }
    out.push_str(
        "\n| Request | Judge vendor/model/effort | Independent of plain | Independent of Faber |\n| :--- | :--- | :--- | :--- |\n",
    );
    for r in rows {
        if let Some(j) = &r.judge {
            out.push_str(&format!(
                "| {} | {} / {} / {} | {} | {} |\n",
                r.request, j.vendor, j.model, j.effort, j.independent_plain, j.independent_faber
            ));
        }
    }
    let qualified = |r: &&Row| r.verdict.is_some() && r.judge.as_ref().is_some_and(JudgeReview::qualified);
    let qualified_count = rows.iter().filter(qualified).count();
    let qualified_wins = |side| rows.iter().filter(qualified).filter(|r| r.winner == Some(side)).count();
    let qualified_ties = rows.iter().filter(qualified).filter(|r| r.winner.is_none()).count();
    out.push_str(&format!("\nCross-vendor qualified verdicts: {qualified_count} (Faber wins {}, plain wins {}, ties {qualified_ties}). These describe independent opinions; they alone do not prove the quality targets.\n", qualified_wins(Side::Faber), qualified_wins(Side::Plain)));
    let projects = rows.iter().filter(|r| r.kind == Kind::Project).count();
    let proven = rows
        .iter()
        .filter(|r| {
            r.kind == Kind::Project
                && r.skipped.is_none()
                && qualified(r)
                && r.winner != Some(Side::Plain)
                && r.faber
                    .as_ref()
                    .is_some_and(|s| s.ok && s.error.is_none() && !s.stopped_by_cap && s.proof.as_ref().is_some_and(|p| p.pass))
        })
        .count();
    out.push_str(&format!("\nProjects: {proven}/{projects} Faber wins or ties with independent review and executable proof (target 9/10). The denominator includes every recorded Project request, including failures and skips. This is not full-version qualification; Chat source accuracy and coverage of the full request set remain separate.\n"));
    let side_total = |pick: fn(&Row) -> &Option<SideResult>| {
        let mut usage = Usage::default();
        let (mut usd, mut secs, mut missing) = (Some(0.0), 0.0, 0);
        for r in rows {
            if let Some(s) = pick(r) {
                usage.add(&s.usage);
                usd = usd.zip(s.cost_usd).map(|(total, cost)| total + cost);
                secs += s.secs;
                missing += s.unmetered_calls;
            }
        }
        (usage, usd, secs, missing)
    };
    let (fu, fusd, fs, fmissing) = side_total(|r| &r.faber);
    let (pu, pusd, ps, _) = side_total(|r| &r.plain);
    let wins = |side| rows.iter().filter(|r| r.verdict.is_some() && r.winner == Some(side)).count();
    let ties = rows.iter().filter(|r| r.verdict.is_some() && r.winner.is_none()).count();
    let judge_usd: Option<f64> =
        rows.iter().filter(|r| r.judge_attempted).try_fold(0.0, |total, r| r.judge_cost_usd.map(|cost| total + cost));
    let (fword, pword) = (turns::usd_word(fusd, fmissing), usd_word(pusd));
    out.push_str(&format!(
        "\n| Totals | Faber | Plain |\n| :--- | ---: | ---: |\n| Judge wins (ties {ties}) | {} | {} |\n| Time (s) | {fs:.0} | {ps:.0} |\n\
         | First-time tokens (input, output, cache writes) | {} | {} |\n| Cache-read tokens | {} | {} |\n| API-equivalent US$ | {fword} | {pword} |\n",
        wins(Side::Faber),
        wins(Side::Plain),
        fu.fresh(),
        pu.fresh(),
        fu.cache_read,
        pu.cache_read,
    ));
    let comparable = rows.iter().filter(|r| r.faber.is_some() || r.plain.is_some()).all(|r| {
        r.faber
            .as_ref()
            .zip(r.plain.as_ref())
            .is_some_and(|(f, p)| [f, p].into_iter().all(|s| s.ok && s.error.is_none() && !s.stopped_by_cap))
    });
    if let Some((fusd, pusd)) = fusd.zip(pusd).filter(|(_, plain)| comparable && *plain > 0.0) {
        let floor = if fmissing > 0 { "at least " } else { "" };
        out.push_str(&format!("| Faber cost as a share of plain | {floor}{:.0}% | 100% |\n", fusd * 100.0 / pusd));
    }
    out.push_str(&format!(
        "\nSpend of the whole run: {}US${} for the sides, US${} for the judge; cap US${:.2} or {} first-time tokens ({} used).\n",
        if fmissing > 0 { "at least " } else { "" },
        usd_word(fusd.zip(pusd).map(|(f, p)| f + p)),
        usd_word(judge_usd),
        cap.max_usd,
        cap.max_fresh_tokens,
        spent.usage.fresh()
    ));
    if spent.unknown_cost {
        out.push_str("\nWhole-run cost unknown; reported dollars are only a lower bound. No further paid work was admitted.\n");
    }
    if spent.unmetered_calls > 0 {
        out.push_str(&format!(
            "\nCosts are partial (`--partial-cost`): {} of Faber's side calls ended without a price, so Faber's dollars are a floor. The run went on without them; the caps held on the known dollars and on the first-time tokens.\n",
            spent.unmetered_calls
        ));
    }
    if rows.iter().any(|r| r.faber.as_ref().is_some_and(|s| s.usage_incomplete)) {
        out.push_str("\nFaber tokens are partial: routing and auxiliary token counters are unavailable; their costs are included through the ledger. Token totals are lower bounds.\n");
    }
    for r in rows.iter().filter_map(|r| r.skipped.as_ref().map(|why| (r, why))) {
        out.push_str(&format!("\nNot run: {} ({}).\n", r.0.request, r.1));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn judge_selection_follows_actual_authors_and_marks_fallbacks() {
        let available = ["claude", "codex"];
        for plain in available {
            for author in available {
                let authors = Authors { vendors: vec![author.into()], complete: true };
                let selected = choose_judge(plain, &authors, &available, None).unwrap();
                assert_ne!(selected, author, "Auto's author must not judge its own answer");
                let review = JudgeReview {
                    vendor: selected.into(),
                    model: "fixture".into(),
                    effort: "high".into(),
                    independent_plain: selected != plain,
                    independent_faber: selected != author,
                };
                assert_eq!(review.qualified(), plain == author);
                assert_eq!(choose_judge(plain, &authors, &[author], None), Some(author));
                assert_eq!(choose_judge(plain, &authors, &available, Some(author)), Some(author));
            }
            let authors = Authors { vendors: available.map(String::from).into(), complete: true };
            assert_ne!(choose_judge(plain, &authors, &available, None), Some(plain));
        }
        assert_eq!(choose_judge("claude", &Authors::default(), &[], None), None);
        assert_eq!(choose_judge("claude", &Authors::default(), &available, Some("missing")), None);
    }

    #[test]
    fn unknown_authors_and_untracked_delegation_never_claim_complete_authorship() {
        let mut authors = Authors { vendors: vec![], complete: true };
        authors.record(Some("claude"), false);
        authors.record(Some("claude"), false);
        assert_eq!(authors.vendors, ["claude"]);
        assert!(authors.complete);
        assert!(authors.independent_of("codex"));
        assert!(!authors.independent_of("claude"));
        authors.record(None, false);
        authors.record(Some("codex"), false);
        assert!(!authors.complete);
        assert!(!authors.independent_of("other"));
        let mut delegated = Authors { vendors: vec![], complete: true };
        delegated.record(Some("claude"), true);
        assert!(!delegated.complete);
        assert!(!delegated.independent_of("codex"));
        assert!(!Authors::default().independent_of("codex"));
    }

    const REQUEST: &str = "---\nid: organize-folder\ntitle: Organize a messy folder\nkind: project\nfixture: organize\nproof: organize\n---\n\nPlease organize this.\nKeep every file.\n";

    #[test]
    fn every_request_file_in_the_repository_parses() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../bench/requests");
        let mut count = 0;
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|e| e == "md") {
                let text = std::fs::read_to_string(&path).unwrap();
                parse_request(&text).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
                count += 1;
            }
        }
        assert!(count >= 5, "expected the five request files, found {count}");
    }

    #[test]
    fn a_request_file_gives_its_header_and_its_prompt_untouched() {
        let r = parse_request(REQUEST).unwrap();
        assert_eq!(
            (r.id.as_str(), r.kind, r.fixture.as_deref(), r.proof.as_deref()),
            ("organize-folder", Kind::Project, Some("organize"), Some("organize"))
        );
        assert_eq!(r.prompt, "Please organize this.\nKeep every file.");
        let chat =
            parse_request(&REQUEST.replace("kind: project", "kind: chat").replace("proof: organize", "proof: none").replace("\n", "\r\n"))
                .unwrap();
        assert_eq!((chat.kind, chat.proof), (Kind::Chat, None));
    }

    #[test]
    fn a_request_goes_on_with_the_messages_of_its_then_lines_in_order() {
        assert!(parse_request(REQUEST).unwrap().then.is_empty());
        let text = REQUEST.replace("proof: organize\n", "proof: organize\nthen: Now sort them: by year.\nthen: Undo that.\n");
        let r = parse_request(&text).unwrap();
        assert_eq!(r.then, ["Now sort them: by year.", "Undo that."]);
        assert_eq!(r.prompt, "Please organize this.\nKeep every file.", "the first message is what it was");
        let judged = judge_prompt(&r.asked(), "a", "b");
        let at = |part: &str| judged.find(part).unwrap_or_else(|| panic!("{part} is missing from {judged}"));
        assert!(at("Please organize this.") < at("Now sort them") && at("Now sort them") < at("Undo that."));
    }

    #[test]
    fn a_request_file_with_a_mistake_is_refused_with_the_reason() {
        for (text, why) in [
            ("id: x\n", "starts with"),
            ("---\nid: x\nkind: chat\n", "closing"),
            ("---\nid: x\nkind: chat\n---\n   \n", "no prompt"),
            ("---\nid: x\nkind: video\n---\nhi\n", "kind is"),
            ("---\nid: X Y\nkind: chat\n---\nhi\n", "lowercase"),
            ("---\nid: x\nkind: chat\nspeed: fast\n---\nhi\n", "unknown header key"),
            ("---\nkind: chat\n---\nhi\n", "an id"),
            ("---\nid: x\n---\nhi\n", "a kind"),
            ("---\nid: x\nkind: chat\nthen:\n---\nhi\n", "then:"),
        ] {
            let error = parse_request(text).unwrap_err();
            assert!(error.contains(why), "{text:?} gave {error}");
        }
    }

    #[test]
    fn the_sides_alternate_as_a_and_b_and_the_same_run_deals_the_same_way() {
        for run in ["20261022-1", "20261022-2", "x", ""] {
            let sides: Vec<Side> = (0..5).map(|i| a_side(run, i)).collect();
            assert_eq!(sides, (0..5).map(|i| a_side(run, i)).collect::<Vec<_>>());
            assert!(sides.windows(2).all(|w| w[0] != w[1]), "{run}: {sides:?}");
        }
        let firsts: Vec<Side> = (0..40).map(|n| a_side(&format!("run-{n}"), 0)).collect();
        assert!(firsts.contains(&Side::Faber) && firsts.contains(&Side::Plain), "the first side depends on the run id");
    }

    #[test]
    fn the_judge_names_a_letter_and_the_reveal_turns_it_into_a_side() {
        let text = "A is wrong about the dates {not json}.\n{\"winner\":\"B\",\"a\":4,\"b\":8,\"reason\":\" B keeps every file. \"}";
        let v = parse_verdict(text).unwrap();
        assert_eq!((v.pick, v.score_a, v.score_b, v.reason.as_str()), (Pick::B, Some(4.0), Some(8.0), "B keeps every file."));
        assert_eq!(reveal(Pick::B, Side::Faber), Some(Side::Plain));
        assert_eq!(reveal(Pick::A, Side::Faber), Some(Side::Faber));
        assert_eq!(reveal(Pick::A, Side::Plain), Some(Side::Plain));
        assert_eq!(reveal(Pick::Tie, Side::Plain), None);
        assert_eq!(parse_verdict("{\"winner\":\"tie\"}").unwrap().pick, Pick::Tie);
        assert_eq!(parse_verdict("```json\n{\"winner\": \"a\"}\n```").unwrap().pick, Pick::A);
    }

    #[test]
    fn an_answer_that_is_not_a_verdict_is_not_taken_for_one() {
        for text in ["", "I prefer A.", "{\"winner\":\"C\"}", "{\"reason\":\"x\"}", "{\"winner\":"] {
            assert!(parse_verdict(text).is_none(), "{text:?}");
        }
    }

    #[test]
    fn what_the_judge_reads_never_names_the_app_and_is_cut_to_a_bounded_size() {
        assert_eq!(scrub("Faber and FABER and faber"), "the app and the app and the app");
        let files = vec![
            ("faber/notes.md".to_string(), Some("Written by Faber.".to_string())),
            ("pic.png".to_string(), None),
            ("big.txt".to_string(), Some("é".repeat(40_000))),
        ];
        let entry = render_entry("Done by Faber.", &files, None);
        assert!(!entry.to_ascii_lowercase().contains("faber"));
        assert!(entry.contains("- pic.png") && entry.contains("[cut]") && entry.len() < 60_000, "{}", entry.len());
        // A one-file page left in Faber's copy reaches the judge whole: at 6 KB it was cut mid-script and judged broken.
        let page = format!("<script>{}</script>", "x".repeat(20_000));
        let entry = render_entry("r", &[("index.html".to_string(), Some(page.clone()))], None);
        assert!(entry.contains(&page) && !entry.contains("[cut]"));
        assert!(JUDGE_INSTRUCTIONS.contains("[cut]"));
        let proof = Proof { pass: false, checks: vec![Check { name: "a".into(), ok: false, detail: "x".into() }] };
        assert!(render_entry("r", &[], Some(&proof)).contains("Automatic check: FAILED"));
    }

    #[test]
    fn the_claude_result_gives_the_reply_the_tokens_and_the_cost() {
        let json = r#"{"type":"result","subtype":"success","is_error":false,"result":"Done.","num_turns":3,"total_cost_usd":0.1234,
            "usage":{"input_tokens":10,"output_tokens":20,"cache_creation_input_tokens":300,"cache_read_input_tokens":4000},
            "modelUsage":{"claude-sonnet-5-5":{}}}"#;
        let o = parse_claude_result(json).unwrap();
        assert_eq!(
            (o.text.as_str(), o.ok, o.cost_usd, o.turns, o.models.clone()),
            ("Done.", true, Some(0.1234), Some(3), vec!["claude-sonnet-5-5".to_string()])
        );
        assert_eq!((o.usage.fresh(), o.usage.cache_read), (330, 4000));
        let list = format!("[{{\"type\":\"system\"}},{json}]");
        assert_eq!(parse_claude_result(&list).unwrap(), o);
        let bad = parse_claude_result(r#"{"type":"result","subtype":"error_max_budget_usd","is_error":false,"result":""}"#).unwrap();
        assert!(!bad.ok && bad.error.unwrap().contains("error_max_budget_usd"));
        assert!(parse_claude_result("not json").is_err() && parse_claude_result("[]").is_err());
        // The next message resumes the session this one names.
        assert_eq!(claude_session(json), None);
        let named = json.replacen('{', r#"{"session_id":"s-1","#, 1);
        assert_eq!(claude_session(&named).as_deref(), Some("s-1"));
        assert_eq!(claude_session(&format!("[{{\"type\":\"system\"}},{named}]")).as_deref(), Some("s-1"));
    }

    #[test]
    fn codex_events_give_the_last_message_and_the_usage_of_every_turn() {
        let lines = "{\"type\":\"thread.started\"}\nnoise\n{\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"first\"}}\n\
            {\"type\":\"turn.completed\",\"usage\":{\"input_tokens\":1000,\"cached_input_tokens\":800,\"output_tokens\":50}}\n\
            {\"type\":\"item.completed\",\"item\":{\"type\":\"agent_message\",\"text\":\"last\"}}\n\
            {\"type\":\"turn.completed\",\"usage\":{\"input_tokens\":500,\"cached_input_tokens\":0,\"output_tokens\":5}}\n";
        let o = parse_codex_events(lines).unwrap();
        assert_eq!((o.text.as_str(), o.ok, o.turns, o.cost_usd), ("last", true, Some(2), None));
        assert_eq!((o.usage.input, o.usage.cache_read, o.usage.output), (700, 800, 55));
        assert!(o.usage_incomplete, "older events without cache-write counters have incomplete pricing");
        assert!(!parse_codex_events("{\"type\":\"turn.failed\",\"error\":{}}\n").unwrap().ok);
        assert!(parse_codex_events("no events").is_err());
    }

    #[test]
    fn a_reply_is_cut_at_its_utf16_offset() {
        assert_eq!(from_utf16("notes. Answer", 6), " Answer");
        assert_eq!(from_utf16("é😀 rest", 3), " rest");
        assert_eq!(from_utf16("short", 99), "");
        assert_eq!(from_utf16("all", 0), "all");
    }

    #[test]
    fn missing_cost_blocks_further_work_and_is_not_a_free_total() {
        let cap = Cap { max_usd: 8.0, max_fresh_tokens: 1000 };
        let mut spent = Spend::default();
        spent.add(&Usage::default(), None);
        assert!(cap.reached(&spent).is_some(), "unknown spending must close admission");
        assert_eq!(cap.allowance(&spent, 1.5), 0.0);
        let mut row = Row {
            request: "x".into(),
            title: "x".into(),
            kind: Kind::Chat,
            a: Side::Plain,
            verdict: None,
            winner: None,
            faber: Some(side(Side::Faber, 0.2, None)),
            plain: Some(side(Side::Plain, 0.4, None)),
            judge_cost_usd: None,
            judge_attempted: false,
            judge: None,
            judge_usage: Usage::default(),
            skipped: None,
        };
        row.plain.as_mut().unwrap().cost_usd = None;
        let table = render_tables(&[row], &spent, &cap);
        assert!(table.contains("unknown"));
        assert!(!table.contains("Faber cost as a share"));
    }

    #[test]
    fn ledger_delta_includes_routing_and_unknown_work_is_never_free() {
        assert_eq!(ledger_cost((10.0, 2), (10.75, 2)), Some(0.75));
        assert_eq!(ledger_cost((10.0, 2), (10.75, 3)), None);
        assert_eq!(ledger_cost((10.0, 2), (9.0, 2)), None);
        let mut out =
            parse_codex_events(r#"{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":20,"cache_write_input_tokens":0,"output_tokens":5}}"#)
                .unwrap();
        price_codex(&mut out, "known", |input, output, read, prompt| {
            assert_eq!((input, output, read, prompt), (100, 5, 20, 0));
            Some(0.25)
        });
        assert_eq!(out.cost_usd, Some(0.25));
        let mut missing =
            parse_codex_events(r#"{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":20,"output_tokens":5}}"#)
                .unwrap();
        price_codex(&mut missing, "known", |_, _, _, _| panic!("missing writes are not zero"));
        assert_eq!(missing.cost_usd, None);
        price_codex(&mut out, "unknown", |_, _, _, _| None);
        assert_eq!(out.cost_usd, None);
        out.usage.input = 300_000;
        price_codex(&mut out, "known", |_, _, _, _| panic!("unknown request tier must not be guessed"));
        assert_eq!(out.cost_usd, None);
    }

    #[test]
    fn a_proof_passes_only_when_every_check_does() {
        let out = "log line\n{\"pass\":true,\"checks\":[{\"name\":\"a\",\"ok\":true},{\"name\":\"b\",\"ok\":false,\"detail\":\"d\"}]}\n";
        let p = parse_proof(out, Some(0)).unwrap();
        assert!(!p.pass);
        assert_eq!((p.checks.len(), p.checks[1].detail.as_str()), (2, "d"));
        assert!(parse_proof("{\"pass\":true,\"checks\":[]}", Some(0)).is_none() && parse_proof("nothing", Some(0)).is_none());
        assert!(parse_proof("{\"checks\":[{\"name\":\"a\",\"ok\":true}]}", Some(0)).unwrap().pass);
    }

    #[test]
    fn a_failed_or_interrupted_proof_cannot_pass_from_its_stdout() {
        let out = "{\"pass\":true,\"checks\":[{\"name\":\"files preserved\",\"ok\":true}]}\n";
        assert!(parse_proof(out, Some(0)).unwrap().pass);
        for code in [Some(1), Some(101), None] {
            assert!(parse_proof(out, code).is_none(), "failed proof accepted with exit {code:?}");
        }
    }

    #[test]
    fn the_cap_stops_a_run_on_dollars_or_on_first_time_tokens_and_never_gives_a_negative_allowance() {
        let cap = Cap { max_usd: 8.0, max_fresh_tokens: 1000 };
        let mut spent = Spend::default();
        assert!(cap.reached(&spent).is_none());
        spent.add(&Usage { input: 300, output: 200, cache_read: 9_000_000, cache_write: 400 }, Some(7.5));
        assert!(cap.reached(&spent).is_none(), "cache reads are not counted");
        assert_eq!(cap.allowance(&spent, 1.5), 0.5);
        spent.add(&Usage { input: 200, ..Default::default() }, None);
        assert!(cap.reached(&spent).unwrap().contains("first-time tokens"));
        spent.add(&Usage::default(), Some(1.0));
        assert!(cap.reached(&spent).unwrap().contains("US$8.50 spent"));
        assert_eq!(cap.allowance(&spent, 1.5), 0.0);
    }

    async fn recorded_project(disabled: Option<BenchPart>) -> (Vec<Value>, u64) {
        use faber_engine::model::{Area, Permissions, Project, Settings, Status, Vendor};
        use faber_engine::proc::{Proc, Spawner};
        use faber_engine::{Engine, EngineOptions, SendRequest};
        use serde_json::json;
        use std::{
            collections::{BTreeMap, HashMap},
            sync::{Arc, Mutex},
            time::Duration,
        };
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

        let root = tempfile::tempdir().unwrap();
        let project = root.path().join("project");
        std::fs::create_dir(&project).unwrap();
        std::fs::write(project.join("AGENTS.md"), "# Project fixture\n").unwrap();
        let state = root.path().join("state");
        std::fs::create_dir(&state).unwrap();
        let wire = Arc::new(Mutex::new(Vec::new()));
        let record = wire.clone();
        let spawn: Spawner = Arc::new(move |_, _, _| {
            let (stdin, input) = tokio::io::duplex(65536);
            let (mut output, stdout) = tokio::io::duplex(65536);
            let record = record.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(input).lines();
                let mut threads = HashMap::new();
                while let Ok(Some(line)) = lines.next_line().await {
                    let call: Value = serde_json::from_str(&line).unwrap();
                    record.lock().unwrap().push(call.clone());
                    let id = &call["id"];
                    if id.is_null() {
                        continue;
                    }
                    let params = &call["params"];
                    let mut reply = Vec::new();
                    let result = match call["method"].as_str() {
                        Some("config/read") => json!({"config":{"mcp_servers":{}}}),
                        Some("thread/start") => {
                            let thread = format!("thread-{id}");
                            threads.insert(thread.clone(), params["baseInstructions"].as_str().unwrap_or("").to_owned());
                            json!({"thread":{"id":thread}, "model": params["model"]})
                        }
                        Some("turn/start") => {
                            let thread = params["threadId"].as_str().unwrap();
                            let turn = format!("turn-{id}");
                            let prompt = threads.get(thread).map_or("", String::as_str);
                            let input = params["input"][0]["text"].as_str().unwrap_or("");
                            let answer = if prompt.contains("classif") {
                                "{\"kind\":\"code\",\"difficulty\":\"easy\",\"scope\":\"tight\",\"check\":\"glance\",\"confidence\":0.95}"
                            } else if prompt.contains("software project") {
                                "{\"verdict\":\"clear\"}"
                            } else if prompt.contains("at most six words") {
                                "Project fixture"
                            } else if input.contains("your closing box leaves work") {
                                "Already checked."
                            } else {
                                "I checked the request.\n<|faber-wrap-up|>\n{\"outcome\":\"blocked\",\"did\":\"Read the project\",\"result\":\"The issue remains\",\"not_done\":\"Check the input\"}\n<|/faber-wrap-up|>"
                            };
                            reply.push(json!({"method":"item/agentMessage/delta","params":{"threadId":thread,"turnId":turn,"itemId":"answer","delta":answer}}));
                            reply.push(
                                json!({"method":"turn/completed","params":{"threadId":thread,"turn":{"id":turn,"status":"completed"}}}),
                            );
                            json!({"turn": {"id": turn, "status": "inProgress"}})
                        }
                        _ => json!({}),
                    };
                    reply.insert(0, json!({"id":id, "result":result}));
                    for message in reply {
                        if output.write_all(format!("{message}\n").as_bytes()).await.is_err() {
                            return;
                        }
                    }
                }
            });
            Ok(Proc { stdin: Box::new(stdin), stdout: Box::new(stdout), stderr: None, child: None, contained: None })
        });
        let engine = Engine::new(
            EngineOptions {
                data_dir: state,
                #[cfg(windows)]
                chat_dir: root.path().join("chat"),
                clis: BTreeMap::from([(Vendor::Codex, faber_engine::cli::Cli { command: "fake".into(), prefix: vec![] })]),
                spawn,
                windows: false,
                claude_env_billed: false,
                max_warm: 1,
                idle: Duration::from_secs(120),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(|_| {}),
        )
        .unwrap();
        engine.set_bench_part(disabled);
        engine.enable_ask_judge();
        engine.set_verifier(faber_engine::verify::Verifier::real(None, None));
        engine.note_account_events(
            Vendor::Codex,
            vec![faber_engine::events::EngineEvent::Signals(faber_engine::signals::Signals {
                billing: Some(faber_engine::budget::Billing::Subscription),
                ..Default::default()
            })],
        );
        engine.set_codex_models(vec!["gpt-6-luna".into(), "gpt-6.1-sol".into()], Some("gpt-6.1-sol".into()));
        engine.save_settings(Settings { permissions: Some(Permissions::FullAccess), ..Default::default() }).unwrap();
        let project = engine.add_project(&project.to_string_lossy()).unwrap();
        engine.update_project(&project, &Project { separate_copies: false, ..project.clone() }).unwrap();
        let id = engine
            .send(SendRequest {
                conversation_id: None,
                project_id: Some(project.id),
                area: Area::Project,
                text: "Check whether the input is valid".into(),
                images: vec![],
                files: vec![],
                choice: faber_engine::router::Choice { vendor: "auto".into(), model: None, effort: None },
            })
            .unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if engine.open(&id).and_then(|c| c.messages.last().map(|m| m.status)) == Some(Some(Status::Done))
                    && !engine.bench_pending_title(&id)
                {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap_or_else(|_| {
            panic!(
                "the in-memory turn settles ({disabled:?}): {:?} / {}",
                engine.open(&id).map(|c| c.messages.iter().map(|m| (m.status, m.error.clone(), m.text.clone())).collect::<Vec<_>>()),
                serde_json::to_string(&*wire.lock().unwrap()).unwrap()
            )
        });
        let calls = engine.bench_extra_calls();
        engine.shutdown();
        let recording = wire.lock().unwrap().clone();
        (recording, calls)
    }

    #[tokio::test]
    async fn part_switches_remove_only_their_own_wire_payload() {
        let markers = [
            (BenchPart::Persona, "Write every message the person reads"),
            (BenchPart::Guide, "Faber\u{27}s own guide"),
            (BenchPart::StartCard, "faber-start-card"),
            (BenchPart::Checks, "\"name\":\"verify\""),
            (BenchPart::Review, "\"name\":\"review\""),
            (BenchPart::Router, "You classify a user"),
            (BenchPart::Title, "at most six words"),
            (BenchPart::AskJudge, "clarify"),
            (BenchPart::FollowUps, "your closing box leaves work"),
            (BenchPart::Delegation, "\"name\":\"conversation\""),
            (BenchPart::CreativeJudge, "\"name\":\"judge_creative\""),
        ];
        assert_eq!(markers.len(), BenchPart::ALL.len());
        let (baseline, calls) = recorded_project(None).await;
        let baseline = baseline.iter().map(Value::to_string).collect::<Vec<_>>().join("\n");
        assert!(!baseline.contains("You read the first request"), "unified one-read replaces the standalone ask-judge call on baseline");
        for (part, marker) in markers {
            assert!(baseline.contains(marker), "{part:?} missing from baseline: {baseline}");
            let (wire, off_calls) = recorded_project(Some(part)).await;
            let wire = wire.iter().map(Value::to_string).collect::<Vec<_>>().join("\n");
            assert!(!wire.contains(marker), "{part:?} was still sent: {wire}");
            match part {
                BenchPart::Title | BenchPart::FollowUps => assert_eq!(off_calls + 1, calls, "{part:?}"),
                // AskJudge rides inside unified one-read (0 extra calls); disabling Router falls back to standalone AskJudge.
                BenchPart::AskJudge => assert_eq!(off_calls, calls, "{part:?}"),
                BenchPart::Router => {
                    assert!(wire.contains("You read the first request"), "disabling Router falls back to standalone AskJudge");
                    assert_eq!(off_calls, calls, "{part:?}");
                }
                _ => {}
            }
        }
    }
    #[test]
    fn a_pinned_model_holds_both_trials_of_a_pair_but_the_router_s() {
        let pinned = Some(("gpt-6.2-sol".to_string(), Effort::Medium));
        assert_eq!(parts_model(Some("gpt-6.2-sol@medium"), BenchPart::Guide).unwrap(), pinned);
        assert_eq!(parts_model(Some("gpt-6.2-sol@medium"), BenchPart::Router).unwrap(), None, "the router's part is the pick");
        assert_eq!(parts_model(None, BenchPart::Guide).unwrap(), None);
        for wrong in ["gpt-6.2-sol", "@medium", "gpt-6.2-sol@", "gpt-6.2-sol@huge"] {
            assert!(parts_model(Some(wrong), BenchPart::Guide).is_err(), "{wrong}");
        }
    }

    #[test]
    fn part_rows_alternate_whats_run_and_reveal_both_verdicts() {
        let parts = parse_parts("guide,router").unwrap();
        assert_eq!(parts, [BenchPart::Guide, BenchPart::Router]);
        assert!(parse_parts("guide,guide").is_err());
        assert!(parse_parts("unknown").is_err());
        let mut rows = vec![];
        for part in parts {
            for (index, request) in ["a", "b", "c"].into_iter().enumerate() {
                let mut row = PartRow::new(part, request, "fixed", index);
                assert_eq!(row.order[1], row.order[0].other());
                if index == 1 {
                    assert_eq!(row.order[0], part_order("fixed", 0)[1]);
                }
                row.a = Condition::Off;
                row.verdict = parse_verdict("{\"winner\":\"A\"}");
                row.independent = true;
                for (condition, calls) in [(Condition::On, 2), (Condition::Off, 0)] {
                    let mut result = side(Side::Faber, 0.1, None);
                    result.extra_calls = Some(calls);
                    *row.side_mut(condition) = Some(result);
                }
                rows.push(row);
            }
        }
        let rendered = render_parts(&rows);
        assert_eq!(rendered.matches("| guide |").count(), 6);
        assert_eq!(rendered.matches("| router |").count(), 6);
        assert!(rendered.contains("| 120.00 | 80 | 500 | 20 | 2 | loss |"));
        assert!(rendered.contains("| 120.00 | 80 | 500 | 20 | 0 | win |"));
    }

    fn side(which: Side, usd: f64, pass: Option<bool>) -> SideResult {
        SideResult {
            side: which,
            ok: true,
            error: None,
            secs: 90.0,
            wall_secs: 120.0,
            usage: Usage { input: 10, output: 20, cache_read: 500, cache_write: 70 },
            usage_incomplete: false,
            cost_usd: Some(usd),
            models: vec![],
            requested_model: None,
            authors: Authors::default(),
            reply: String::new(),
            folder: None,
            proof: pass.map(|p| Proof { pass: p, checks: vec![Check { name: "c".into(), ok: p, detail: String::new() }] }),
            ..SideResult::blank(which)
        }
    }

    #[test]
    fn cost_comparison_needs_the_same_completed_requests_on_both_sides() {
        let row = Row {
            request: "invoice".into(),
            title: "t".into(),
            kind: Kind::Project,
            a: Side::Faber,
            verdict: None,
            winner: None,
            faber: Some(side(Side::Faber, 0.3, Some(true))),
            plain: Some(side(Side::Plain, 1.0, Some(true))),
            judge_cost_usd: None,
            judge_attempted: false,
            judge: None,
            judge_usage: Usage::default(),
            skipped: None,
        };
        let cap = Cap { max_usd: 8.0, max_fresh_tokens: 3_000_000 };
        let ratio = "| Faber cost as a share of plain |";
        let mut second = row.clone();
        second.faber.as_mut().unwrap().cost_usd = Some(0.1);
        let text = render_tables(&[row.clone(), second], &Spend::default(), &cap);
        assert!(text.contains("| Faber cost as a share of plain | 20% | 100% |"), "{text}");
        for which in [Side::Faber, Side::Plain] {
            for case in 0..6 {
                let mut incomplete = row.clone();
                let target = if which == Side::Faber { &mut incomplete.faber } else { &mut incomplete.plain };
                match case {
                    0 => *target = None,
                    1 => {
                        let s = target.as_mut().unwrap();
                        s.ok = false;
                        s.error = Some("not run: cap reached".into());
                        s.cost_usd = Some(0.0);
                    }
                    2 => target.as_mut().unwrap().ok = false,
                    3 => target.as_mut().unwrap().error = Some("interrupted".into()),
                    4 => target.as_mut().unwrap().stopped_by_cap = true,
                    _ => target.as_mut().unwrap().cost_usd = None,
                }
                for rows in [vec![incomplete.clone()], vec![row.clone(), incomplete]] {
                    let text = render_tables(&rows, &Spend::default(), &cap);
                    assert!(!text.contains(ratio), "{which:?} case {case}: {text}");
                    assert!(text.contains("| API-equivalent US$ |"), "actual spending stays visible: {text}");
                }
            }
        }
    }

    #[test]
    fn project_quality_needs_a_completed_proven_result_and_an_independent_win_or_tie() {
        let row = Row {
            request: "project".into(),
            title: "t".into(),
            kind: Kind::Project,
            a: Side::Faber,
            verdict: Some(Verdict { pick: Pick::A, score_a: None, score_b: None, reason: String::new() }),
            winner: Some(Side::Faber),
            faber: Some(side(Side::Faber, 0.2, Some(true))),
            plain: Some(side(Side::Plain, 0.4, Some(false))),
            judge_cost_usd: Some(0.3),
            judge_attempted: true,
            judge: Some(JudgeReview {
                vendor: "codex".into(),
                model: "fixture".into(),
                effort: "high".into(),
                independent_plain: true,
                independent_faber: true,
            }),
            judge_usage: Usage::default(),
            skipped: None,
        };
        let cap = Cap { max_usd: 8.0, max_fresh_tokens: 3_000_000 };
        let summary = |rows: &[Row], successes| {
            let text = render_tables(rows, &Spend::default(), &cap);
            assert!(
                text.contains(&format!("Projects: {successes}/2 Faber wins or ties with independent review and executable proof")),
                "{text}"
            );
        };
        let mut skipped = row.clone();
        skipped.verdict = None;
        skipped.faber = None;
        skipped.skipped = Some("cap reached".into());
        let mut chat = row.clone();
        chat.kind = Kind::Chat;
        let mut rows = vec![row, skipped, chat];
        summary(&rows, 1);
        rows[0].winner = None;
        summary(&rows, 1);
        rows[0].winner = Some(Side::Plain);
        summary(&rows, 0);
        rows[0].winner = Some(Side::Faber);
        let valid = rows[0].clone();
        for case in 0..11 {
            rows[0] = valid.clone();
            match case {
                0 => rows[0].faber.as_mut().unwrap().proof = None,
                1 => rows[0].faber.as_mut().unwrap().proof.as_mut().unwrap().pass = false,
                2 => rows[0].faber.as_mut().unwrap().ok = false,
                3 => rows[0].faber.as_mut().unwrap().error = Some("failed".into()),
                4 => rows[0].faber.as_mut().unwrap().stopped_by_cap = true,
                5 => rows[0].judge.as_mut().unwrap().independent_faber = false,
                6 => rows[0].judge.as_mut().unwrap().independent_plain = false,
                7 => rows[0].verdict = None,
                8 => rows[0].judge = None,
                9 => rows[0].faber = None,
                10 => rows[0].skipped = Some("not run".into()),
                _ => unreachable!(),
            }
            summary(&rows, 0);
        }
    }

    #[test]
    fn the_report_shows_the_verdict_by_side_the_proofs_and_the_totals() {
        let verdict = Some(Verdict { pick: Pick::B, score_a: None, score_b: None, reason: String::new() });
        let rows = vec![
            Row {
                request: "organize-folder".into(),
                title: "t".into(),
                kind: Kind::Project,
                a: Side::Plain,
                verdict: verdict.clone(),
                winner: Some(Side::Faber),
                faber: Some(side(Side::Faber, 0.2, Some(true))),
                plain: Some(side(Side::Plain, 0.4, Some(false))),
                judge_cost_usd: Some(0.3),
                judge_attempted: true,
                judge: None,
                judge_usage: Usage::default(),
                skipped: None,
            },
            Row {
                request: "research".into(),
                title: "t".into(),
                kind: Kind::Chat,
                a: Side::Faber,
                verdict: None,
                winner: None,
                faber: None,
                plain: None,
                judge_cost_usd: None,
                judge_attempted: false,
                judge: None,
                judge_usage: Usage::default(),
                skipped: Some("the cap was reached".into()),
            },
        ];
        let mut spent = Spend::default();
        spent.add(&Usage { input: 20, output: 40, cache_read: 1000, cache_write: 140 }, Some(0.9));
        let text = render_tables(&rows, &spent, &Cap { max_usd: 8.0, max_fresh_tokens: 3_000_000 });
        assert!(text.contains("Cross-vendor qualified verdicts: 0"), "unqualified verdicts must not prove the quality target: {text}");
        assert!(text.contains("| organize-folder | Project | Faber | pass (1/1) | FAIL (0/1) | 90 | 90 | 100 (500 cached) | 100 (500 cached) | 0.200 | 0.400 |"), "{text}");
        assert!(
            text.contains("| Judge wins (ties 0) | 1 | 0 |") && text.contains("| Faber cost as a share of plain | 50% | 100% |"),
            "{text}"
        );
        assert!(
            text.contains("Not run: research (the cap was reached)") && text.contains("US$0.600 for the sides, US$0.300 for the judge"),
            "{text}"
        );
        let mut rows = rows;
        rows[0].judge = Some(JudgeReview {
            vendor: "codex".into(),
            model: "fixture".into(),
            effort: "high".into(),
            independent_plain: true,
            independent_faber: true,
        });
        let cap = Cap { max_usd: 8.0, max_fresh_tokens: 3_000_000 };
        assert!(render_tables(&rows, &spent, &cap).contains("Cross-vendor qualified verdicts: 1 (Faber wins 1, plain wins 0, ties 0)"));
        rows[0].judge.as_mut().unwrap().independent_faber = false;
        assert!(render_tables(&rows, &spent, &cap).contains("Cross-vendor qualified verdicts: 0"));
        rows[0].judge.as_mut().unwrap().independent_faber = true;
        rows[0].judge.as_mut().unwrap().independent_plain = false;
        assert!(render_tables(&rows, &spent, &cap).contains("Cross-vendor qualified verdicts: 0"));
    }
}
