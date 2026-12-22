//! What a project's agent tells the person about its own work, through three of Faber's tools (task 017): `plan`, the
//! conversation's checklist; `status`, a few words of what it is doing now; and `wrap_up`, the closing box of a task, whose
//! `done` also ends Keep going. Each call only writes down what it says: the engine stores it on the conversation or the
//! reply, the screen draws it, and the call answers at once. Both CLIs call them like the other tools of Faber's server.

pub use crate::conversation_state::first_sentence;
use crate::conversation_state::line;
use crate::model::{
    ConclusionSummary, Estimate, Outcome, PartState, Plan, PlanContract, PlanPart, PlanSize, PlanStep, Requirement, StepState, WrapUp,
};
pub use crate::project::memory::{FollowUp, follow_up_ready};
use serde_json::{Value, json};
use std::collections::HashSet;

/// The names both drivers give the calls, whatever the CLI calls them.
pub const PLAN_TOOL: &str = "Plan";
pub const STATUS_TOOL: &str = "Status";
pub const WRAP_UP_TOOL: &str = "WrapUp";
/// The tools as Codex knows them, and as Faber's MCP server lists them to Claude Code.
pub const PLAN: &str = "plan";
pub const STATUS: &str = "status";
pub const WRAP_UP: &str = "wrap_up";
/// The tools as Claude Code names them: `mcp__<server>__<tool>`.
pub const CLAUDE_PLAN: &str = "mcp__faber__plan";
pub const CLAUDE_STATUS: &str = "mcp__faber__status";
pub const CLAUDE_WRAP_UP: &str = "mcp__faber__wrap_up";

/// Steps one plan holds at most.
pub const MAX_STEPS: usize = 12;
const MAX_PARTS: usize = 60;
const MAX_AREAS: usize = 8;
/// The longest a step, a status, a recap, a question and a button are, in characters; longer ones are cut, never refused.
const STEP_CHARS: usize = 80;
const EVIDENCE_CHARS: usize = 200;
pub const STATUS_CHARS: usize = 50;
/// The longest each part of a conclusion is, in characters.
const PART_CHARS: usize = 300;
/// A done conclusion lists at most this many requirements (`crate::proof`).
const REQUIREMENTS: usize = 12;
const ASK_CHARS: usize = 120;
const ACTION_CHARS: usize = 40;
/// What a step's `id`, `files` and `waits` may hold. The agent reads these keys in the error of a refused `plan` call (they never
/// reach the screen, so the locales have no line for them), each followed by what to fix.
const ID_CHARS: usize = 24;
pub const MAX_FILES: usize = 20;
const FILE_CHARS: usize = 200;
pub const BAD_ID: &str = "error.plan.badId";
pub const DUPLICATE_ID: &str = "error.plan.duplicateId";
pub const BAD_FILE: &str = "error.plan.badFile";
pub const TOO_MANY_FILES: &str = "error.plan.tooManyFiles";
pub const UNKNOWN_WAIT: &str = "error.plan.unknownWait";
pub const SELF_WAIT: &str = "error.plan.selfWait";
pub const CYCLE: &str = "error.plan.cycle";
pub const NO_TEXT: &str = "error.plan.noText";
pub const RUNNING: &str = "error.plan.running";
pub const NO_EVIDENCE: &str = "error.plan.noEvidence";
pub const BAD_BEFORE: &str = "error.plan.badBefore";

const PLAN_DESCRIPTION: &str = "You can show a persistent checklist of up to 12 short imperative steps; update it when it changes. Keep exactly one in_progress while working. Every done step or advance needs evidence of what you ran or saw. Do not paste the list in text. Link a started conversation to its step. For big work give an estimate; for visible or behavior changes give a contract in the person's language, except questions and small fixes. For work the person can use, list parts in their words grouped by area and keep them current: add parts as the work grows, mark the one you are on now, send only changes by id, and send fresh with the new parts when the work enters a new phase.";

const STATUS_DESCRIPTION: &str = "Shows the person, in 3 to 6 words (at most 50 characters) and their language, what you are doing now, with no tool, command or file names: \"Fixing the login page\". You can use it when substantial work starts or the phase changes.";

fn plan_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "steps": {
                "type": "array",
                "maxItems": MAX_STEPS,
                "description": "The whole plan, in order.",
                "items": {
                    "type": "object",
                    "properties": {
                        "text": { "type": "string", "description": "A short imperative step." },
                        "state": { "type": "string", "enum": ["pending", "in_progress", "done"] },
                        "evidence": { "type": "string", "description": "Required when marking done: what you ran or looked at." },
                        "check": { "type": "string", "description": "Optional executable check command (or verify/look) that must pass after edits before done is accepted." },
                        "id": { "type": "string", "description": "Short id for waits; default s1, s2 by position." },
                        "files": { "type": "array", "maxItems": MAX_FILES, "items": { "type": "string" }, "description": "Paths or folders it will change, relative to the project." },
                        "waits": { "type": "array", "items": { "type": "string" }, "description": "Ids of steps to finish first." },
                        "read": { "type": "boolean", "description": "True when the step only reads (search, collect, review): a helper does it, with no copy." },
                        "conversation": { "type": "string", "description": "Id of the conversation you started for this step." }
                    },
                    "required": ["text", "state"],
                    "additionalProperties": false
                }
            },
            "parts": {
                "type": "array", "maxItems": MAX_PARTS,
                "description": "Changed parts by id. A new part needs area, name and state. At most 8 areas.",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": { "type": "string", "description": "Short, stable id." },
                        "area": { "type": "string", "description": "Up to 30 characters." },
                        "name": { "type": "string", "description": "Up to 60 characters." },
                        "state": { "type": "string", "enum": ["missing", "now", "done", "redo"] },
                        "example": { "type": "string", "description": "A plain example, up to 120 characters." },
                        "why": { "type": "string", "description": "Required for redo or removal, up to 120 characters." },
                        "evidence": { "type": "string", "description": "Required when marking done, up to 200 characters." },
                        "before": { "type": "string", "description": "A browse call id with a saved picture in this conversation." },
                        "removed": { "type": "boolean", "description": "Keep this part as a ghost with its reason." }
                    },
                    "required": ["id"],
                    "additionalProperties": false
                }
            },
            "fresh": { "type": "boolean", "description": "Start the map over: the parts sent become the whole map." },
            "contract": {
                "type": "object",
                "description": "For visible or behavior changes: what this extends or why it is new, proof, and a speed, size or cost target in the person's language; omit for questions and small fixes.",
                "properties": {
                    "extends": { "type": "string", "description": "The existing thing this extends." },
                    "new_because": { "type": "string", "description": "The closest existing thing and why it does not fit." },
                    "proof": { "type": "string", "description": "A project check or a sentence explaining the check." },
                    "target": { "type": "string", "description": "The target for speed, size or cost work." },
                    "batch": {
                        "type": "object",
                        "description": "Optional batch for coordinated project work. Each item names a writable step with its own check. Start conversations using those step ids. If a pilot is required, join it, mark it done and run its check before starting the rest. Run the integrated check after marking all the pieces done.",
                        "properties": {
                            "integratedCheck": { "type": "string", "description": "A check command for the combined result, distinct from its piece checks, or verify full." },
                            "items": { "type": "object", "minProperties": 1, "maxProperties": MAX_STEPS, "additionalProperties": {
                                "type": "object", "properties": {
                                    "requiredTools": { "type": "array", "items": { "type": "string" }, "description": "Installed catalog tool ids." },
                                    "requiredAccounts": { "type": "array", "items": { "type": "string" }, "description": "Connected AI subscription ids, such as claude or codex." },
                                    "repeatedPattern": { "type": "boolean" },
                                    "failureCostHigh": { "type": "boolean" }
                                }, "additionalProperties": false
                            }}
                        },
                        "required": ["integratedCheck", "items"], "additionalProperties": false
                    }
                },
                "additionalProperties": false
            },
            "size": { "type": "string", "enum": ["small", "normal", "risky"], "description": "Work size, default small. Never lowered. A supplied contract covers this size, including an engine raise. After a boundary hold, state what it extends or why new and its proof in contract before retrying the action." },
            "advance": { "type": "boolean", "description": "Finish the current step and start the next pending one." },
            "evidence": { "type": "string", "description": "Required with advance: what you ran or looked at." },
            "estimate": { "type": "number", "description": "For big work: the whole job's cost in US dollars at API price; at 150% Faber advises sticking to the plan and using cheaper helpers." }
        },
        "additionalProperties": false
    })
}

fn status_schema() -> Value {
    json!({
        "type": "object",
        "properties": { "text": { "type": "string", "description": "3 to 6 words, at most 50 characters." } },
        "required": ["text"],
        "additionalProperties": false
    })
}

/// The tools offered to new threads; legacy wrap_up calls are still accepted.
pub fn codex_tools() -> [Value; 2] {
    [
        json!({ "type": "function", "name": PLAN, "description": PLAN_DESCRIPTION, "inputSchema": plan_schema() }),
        json!({ "type": "function", "name": STATUS, "description": STATUS_DESCRIPTION, "inputSchema": status_schema() }),
    ]
}

/// The tools offered to Claude Code.
pub fn mcp_tools() -> [Value; 2] {
    [
        json!({ "name": PLAN, "description": PLAN_DESCRIPTION, "inputSchema": plan_schema() }),
        json!({ "name": STATUS, "description": STATUS_DESCRIPTION, "inputSchema": status_schema() }),
    ]
}

/// The machine-only conclusion at the end of a Project's final message.
const TRAILER_OPEN: &str = "<|faber-wrap-up|>";
const TRAILER_CLOSE: &str = "<|/faber-wrap-up|>";

#[derive(Default)]
pub struct Trailer {
    pending: String,
    candidate: bool,
    message_start: usize,
}

impl Trailer {
    pub fn begin(&mut self, at: usize) {
        self.message_start = at;
    }

    pub fn message_start(&self) -> usize {
        self.message_start
    }

    pub fn is_empty(&self) -> bool {
        self.pending.is_empty()
    }

    /// Hold a possible delimiter across deltas, then hold the candidate until its message ends.
    pub fn feed(&mut self, delta: &str) -> String {
        self.pending.push_str(delta);
        if self.candidate {
            return String::new();
        }
        if let Some(at) = self.pending.find(TRAILER_OPEN) {
            self.candidate = true;
            return self.pending.drain(..at).collect();
        }
        let keep = (1..TRAILER_OPEN.len()).rev().find(|&n| self.pending.ends_with(&TRAILER_OPEN[..n])).unwrap_or(0);
        self.pending.drain(..self.pending.len() - keep).collect()
    }

    /// Return visible words and, only for a final top-level trailer, its JSON or a parse error.
    pub fn finish(&mut self, prefix: &str) -> (String, Option<Result<Value, String>>) {
        self.candidate = false;
        let mut pending = std::mem::take(&mut self.pending);
        let mut marks = vec![];
        for (at, _) in pending.match_indices(TRAILER_OPEN) {
            let before = format!("{prefix}{}", &pending[..at]);
            if (before.is_empty() || before.ends_with('\n')) && !inside_fence(&before) {
                marks.push(at);
            }
        }
        let Some(&last) = marks.last() else {
            // A truncated marker is machine syntax, not part of the answer.
            return if !pending.is_empty() && TRAILER_OPEN.starts_with(&pending) && pending.starts_with("<|") {
                (String::new(), None)
            } else {
                (pending, None)
            };
        };
        // A small model may close the block with the opening mark again: with nothing after it, the mark before opens the block.
        let (mut at, mut closed_again) = (last, false);
        if marks.len() > 1 && pending[last + TRAILER_OPEN.len()..].trim().is_empty() {
            at = marks[marks.len() - 2];
            pending.truncate(last);
            closed_again = !pending[at..].contains(TRAILER_CLOSE);
            if closed_again {
                pending.push_str(TRAILER_CLOSE);
            }
        }
        let tail = &pending[at + TRAILER_OPEN.len()..];
        let body = tail.strip_prefix("\r\n").or_else(|| tail.strip_prefix('\n')).unwrap_or(tail);
        // Words between the marks are the answer itself, never a broken block: only the marks go.
        let start = body.trim_start();
        let broken = start.strip_prefix("```").is_some_and(|fenced| {
            let inner = fenced.trim_start_matches(|c: char| c.is_ascii_alphanumeric());
            let language = fenced[..fenced.len() - inner.len()].to_ascii_lowercase();
            (language.is_empty() || language.starts_with("json")) && (inner.trim().is_empty() || inner.trim_start().starts_with('{'))
        });
        let words = !start.is_empty() && !start.starts_with('{') && !broken;
        let Some(end) = body.find(TRAILER_CLOSE) else {
            let kept = if words { body } else { "" };
            return (format!("{}{kept}", &pending[..at]), Some(Err("missing closing delimiter".into())));
        };
        let trailing = &body[end + TRAILER_CLOSE.len()..];
        let value = serde_json::from_str(body[..end].trim()).map_err(|e| e.to_string());
        if value.is_err() && (closed_again || words) {
            return (format!("{}{}{trailing}", &pending[..at], &body[..end]), Some(value));
        }
        if value.is_err() && !trailing.trim().is_empty() {
            return (pending, None);
        }
        (format!("{}{trailing}", &pending[..at]), Some(value))
    }
}

/// Markdown examples containing the marker are ordinary answer text, including at the end.
fn inside_fence(text: &str) -> bool {
    let mut open: Option<(char, usize)> = None;
    for line in text.lines() {
        let line = line.trim_start_matches(' ');
        let Some(ch @ ('`' | '~')) = line.chars().next() else { continue };
        let count = line.chars().take_while(|&c| c == ch).count();
        if count < 3 {
            continue;
        }
        match open {
            None => open = Some((ch, count)),
            Some((marker, size)) if marker == ch && count >= size && line[count..].trim().is_empty() => open = None,
            _ => {}
        }
    }
    open.is_some()
}

/// The name both drivers give a call of one of these tools, from the name Codex or the MCP server knows.
pub fn tool_of(name: &str) -> Option<&'static str> {
    match name {
        PLAN => Some(PLAN_TOOL),
        STATUS => Some(STATUS_TOOL),
        WRAP_UP => Some(WRAP_UP_TOOL),
        _ => None,
    }
}

/// The name both drivers give a call, from the name Claude Code knows.
pub fn claude_tool(name: &str) -> Option<&'static str> {
    match name {
        CLAUDE_PLAN => Some(PLAN_TOOL),
        CLAUDE_STATUS => Some(STATUS_TOOL),
        CLAUDE_WRAP_UP => Some(WRAP_UP_TOOL),
        _ => None,
    }
}

fn text_of(v: &Value, most: usize) -> Option<String> {
    v.as_str().map(|t| line(t, most)).filter(|t| !t.is_empty())
}

/// The longest conversation id a step may name; Faber's ids are far shorter.
const CONVERSATION_ID_CHARS: usize = 64;

/// The most an estimate may say, in US dollars: above it the number is a mistake, not a job.
const MAX_ESTIMATE_USD: f64 = 10_000.0;

/// What the model reads while economy mode is on (rule 7), added to the answer of every `plan` call.
pub const ECONOMY_LINE: &str =
    "The job has cost half as much again as your estimate: keep to the plan, use cheap helpers for support work, and drop extras.";

/// Whether a job has spent more than half again its estimate: `spent` is the conversation's spend now, in cents.
pub fn passed(e: &Estimate, spent: u64) -> bool {
    spent.saturating_sub(e.base) * 2 > u64::from(e.cents) * 3
}

/// The job's estimate after a `plan` call, from the one the conversation has. The first number starts the count from `spent`
/// cents; a different one later only changes what the job is measured against, and the count stays from the first, so
/// re-estimating cannot dodge the warning. Once economy mode is on, a number changes nothing. Err says what to fix.
pub fn estimate(had: Option<Estimate>, input: &Value, spent: u64) -> Result<Option<Estimate>, String> {
    let Some(v) = input.get("estimate").filter(|v| !v.is_null()) else { return Ok(had) };
    match v.as_f64() {
        Some(usd) if usd > 0.0 && usd <= MAX_ESTIMATE_USD => {
            let cents = (usd * 100.0).round().max(1.0) as u32;
            Ok(Some(match had {
                Some(e) if e.economy => e,
                Some(e) => Estimate { cents, ..e },
                None => Estimate { cents, base: spent, economy: false },
            }))
        }
        _ => Err(format!("Send estimate as a number of US dollars above 0 and at most {MAX_ESTIMATE_USD}.")),
    }
}

fn no_evidence(id: &str, text: &str) -> String {
    let who = if id.is_empty() { text.to_string() } else { format!("{id} ({text})") };
    format!("{NO_EVIDENCE}: {who}. Marking a step done needs evidence: what you ran or looked at that shows it is done.")
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PartChange {
    id: String,
    area: Option<String>,
    name: Option<String>,
    state: Option<PartState>,
    example: Option<String>,
    why: Option<String>,
    evidence: Option<String>,
    before: Option<String>,
    removed: Option<bool>,
}

fn merge_parts(before: Option<&Plan>, input: &Value, at: u64) -> Result<Vec<PlanPart>, String> {
    // `fresh` starts the map over: earlier parts are dropped, not kept as ghosts.
    let mut parts = before.filter(|_| input["fresh"] != true).map_or_else(Vec::new, |p| p.parts.clone());
    let Some(changes) = input.get("parts") else { return Ok(parts) };
    let changes = changes.as_array().ok_or("error.plan.badParts: send parts as a list")?;
    if changes.len() > MAX_PARTS {
        return Err(format!("error.plan.tooManyParts: keep at most {MAX_PARTS} parts"));
    }
    let mut seen = HashSet::new();
    for change in changes {
        if !change["id"].as_str().is_some_and(valid_id) {
            return Err(format!("{BAD_ID}: {}", line(&change["id"].to_string(), ID_CHARS)));
        }
        let change: PartChange = serde_json::from_value(change.clone()).map_err(|err| format!("error.plan.badParts: {err}"))?;
        let PartChange { id, area, name, state, example, why, evidence, before, removed } = change;
        if !seen.insert(id.clone()) {
            return Err(format!("{DUPLICATE_ID}: {id}"));
        }
        let index = parts.iter().position(|p| p.id == id);
        let had = index.map(|i| &parts[i]);
        let text = |given: Option<String>, old: Option<&String>, max| match given {
            Some(text) => {
                let bounded = line(&text, max);
                let bounded = if bounded.chars().count() > max { line(&bounded, max - 1) } else { bounded };
                Some(bounded).filter(|s| !s.is_empty())
            }
            None => old.cloned(),
        };
        let area = text(area, had.map(|p| &p.area), 30).ok_or_else(|| format!("error.plan.badParts: {id} needs an area"))?;
        let name = text(name, had.map(|p| &p.name), 60).ok_or_else(|| format!("{NO_TEXT}: part {id} needs a name"))?;
        let old_state = had.map(|p| p.state);
        let mut state = state.or(old_state).ok_or_else(|| format!("error.plan.badParts: {id} needs a state"))?;
        if old_state == Some(PartState::Done) && state == PartState::Now {
            state = PartState::Redo;
        }
        let was_removed = had.is_some_and(|p| p.removed);
        let new_reason = why.as_ref().is_some_and(|why| !why.trim().is_empty());
        let new_proof = evidence.as_ref().is_some_and(|evidence| !evidence.trim().is_empty());
        let why = text(why, had.and_then(|p| p.why.as_ref()), 120);
        let evidence = text(evidence, had.and_then(|p| p.evidence.as_ref()), EVIDENCE_CHARS);
        let removed = removed.unwrap_or(was_removed);
        if ((removed && !was_removed) || (state == PartState::Redo && old_state != Some(state))) && !new_reason
            || (removed || state == PartState::Redo) && why.is_none()
        {
            return Err(format!("error.plan.noWhy: part {id} needs a reason for redo or removal"));
        }
        let same_done = had.is_some_and(|p| p.state == PartState::Done && p.name == name);
        if state == PartState::Done && (evidence.is_none() || (!same_done && !new_proof)) {
            return Err(format!("{NO_EVIDENCE}: marking part {id} done needs evidence"));
        }
        let reset_tries = state == PartState::Missing && old_state.is_some_and(|old| old != state);
        let part = PlanPart {
            id,
            area,
            name,
            state,
            why,
            evidence,
            removed,
            example: text(example, had.and_then(|p| p.example.as_ref()), 120),
            since: had.filter(|p| p.state == state).map_or(at, |p| p.since),
            pictures: had.map_or_else(Vec::new, |p| p.pictures.clone()),
            before: before.or_else(|| had.and_then(|p| p.before.clone())),
            tries: had.filter(|_| !reset_tries).map_or(0, |p| p.tries),
            tries_passed: !reset_tries && had.is_some_and(|p| p.tries_passed),
            tries_epoch: had.map_or(0, |p| p.tries_epoch) + u64::from(reset_tries),
        };
        if let Some(i) = index {
            parts[i] = part;
        } else {
            parts.push(part);
        }
    }
    // Removed parts are ghosts the person may open; they never count toward the limits, and past as many again the oldest go.
    let live = parts.iter().filter(|p| !p.removed);
    if live.clone().count() > MAX_PARTS {
        return Err(format!("error.plan.tooManyParts: keep at most {MAX_PARTS} parts; remove finished ones or send fresh"));
    }
    if live.map(|p| &p.area).collect::<HashSet<_>>().len() > MAX_AREAS {
        return Err(format!("error.plan.tooManyAreas: group parts in at most {MAX_AREAS} areas, or send fresh"));
    }
    let mut extra = parts.iter().filter(|p| p.removed).count().saturating_sub(MAX_PARTS);
    parts.retain(|p| {
        let gone = p.removed && extra > 0;
        extra -= usize::from(gone);
        !gone
    });
    Ok(parts)
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.chars().count() <= ID_CHARS && !id.contains(char::is_whitespace)
}

/// A new step list replaces the checklist, `advance` moves it one step on, and changed parts merge by id.
/// A malformed update is refused whole. `at` is the engine's clock for the plan and its part state changes.
pub fn plan(before: Option<&Plan>, input: &Value, at: u64) -> Result<Option<Plan>, String> {
    plan_noted(before, input, at).map(|(plan, _)| plan)
}

/// `plan`, and what it changed of the call that the agent must read: steps cut or demoted, and refused parts, which no longer
/// refuse the steps sent with them.
pub fn plan_noted(before: Option<&Plan>, input: &Value, at: u64) -> Result<(Option<Plan>, Vec<String>), String> {
    let mut notes = vec![];
    let size = match input.get("size") {
        None => PlanSize::Small,
        Some(value) => serde_json::from_value::<PlanSize>(value.clone()).map_err(|_| "Send size as small, normal or risky.")?,
    }
    .max(before.map_or(PlanSize::Small, |p| p.size));
    let sent_parts = input.get("parts").is_some() || input["fresh"] == true;
    let (parts, parts_sent) = match merge_parts(before, input, at) {
        Ok(parts) => (parts, sent_parts),
        Err(why) if input["steps"].is_array() => {
            notes.push(format!("The map was not changed ({why}); the steps were."));
            (before.map_or_else(Vec::new, |p| p.parts.clone()), false)
        }
        Err(why) => return Err(why),
    };
    let earlier = before.map_or(0, |p| {
        let working = p.parts.iter().filter(|p| !p.removed && p.state == PartState::Done).count() as u32;
        p.earlier + if parts_sent && input["fresh"] == true { working } else { 0 }
    });
    let (mut cut, mut demoted) = (0, vec![]);
    let mut steps = match input.get("steps").and_then(Value::as_array) {
        Some(list) => {
            let mut active = false;
            let mut steps: Vec<PlanStep> = Vec::new();
            for s in list {
                let Some(text) = text_of(&s["text"], STEP_CHARS) else {
                    // A blank step is skipped, but one carrying other fields would drop them unseen.
                    if ["id", "files", "waits", "conversation", "check"].iter().any(|k| !s[*k].is_null()) {
                        return Err(format!("{NO_TEXT}: a step with an id, files, waits, check or conversation needs its text"));
                    }
                    continue;
                };
                if steps.len() == MAX_STEPS {
                    cut += 1;
                    continue;
                }
                let state = match s["state"].as_str() {
                    Some("done") => StepState::Done,
                    Some("in_progress") if !active => {
                        active = true;
                        StepState::Active
                    }
                    Some("in_progress") => {
                        demoted.push(text.clone());
                        StepState::Pending
                    }
                    _ => StepState::Pending,
                };
                // No id sent: `s<position>`, so a rewrite of the same list keeps every id and waits on the position stay valid.
                let id = match &s["id"] {
                    Value::Null => format!("s{}", steps.len() + 1),
                    Value::String(id) if valid_id(id) => id.clone(),
                    other => return Err(format!("{BAD_ID}: {}", line(&other.to_string(), ID_CHARS))),
                };
                let evidence = match state {
                    StepState::Done => {
                        let given = text_of(&s["evidence"], EVIDENCE_CHARS - 1);
                        let was_done = before
                            .and_then(|p| p.steps.iter().find(|old| old.id == id && old.text == text && old.state == StepState::Done));
                        match (was_done, given) {
                            (Some(old), given) => old.evidence.clone().or(given),
                            (None, Some(ev)) => Some(ev),
                            (None, None) => return Err(no_evidence(&id, &text)),
                        }
                    }
                    _ => None,
                };
                let files = names(&s["files"], BAD_FILE)?;
                if files.len() > MAX_FILES {
                    return Err(format!("{TOO_MANY_FILES}: {id} has {}, at most {MAX_FILES}", files.len()));
                }
                let files = files
                    .into_iter()
                    .map(|f| path_of(f).ok_or_else(|| format!("{BAD_FILE}: {}", line(f, FILE_CHARS))))
                    .collect::<Result<Vec<_>, _>>()?;
                let mut waits: Vec<String> = Vec::new();
                for w in names(&s["waits"], UNKNOWN_WAIT)? {
                    if !waits.iter().any(|seen| seen == w) {
                        waits.push(w.to_string());
                    }
                }
                let check = text_of(&s["check"], EVIDENCE_CHARS - 1).or_else(|| {
                    before.and_then(|p| p.steps.iter().find(|old| old.id == id && old.text == text)).and_then(|old| old.check.clone())
                });
                steps.push(PlanStep {
                    id,
                    text,
                    state,
                    evidence,
                    check,
                    files,
                    waits,
                    read: s["read"].as_bool().unwrap_or(false),
                    worker: None,
                    conversation: text_of(&s["conversation"], CONVERSATION_ID_CHARS),
                    member: None,
                });
            }
            check_waits(&steps)?;
            steps
        }
        None if before.is_none() && input.get("parts").is_some() => Vec::new(),
        None => before.map(|p| p.steps.clone()).ok_or("There is no plan yet: send steps or parts first.")?,
    };
    if cut > 0 {
        notes.push(format!("Only the first {MAX_STEPS} steps were kept; {cut} more were dropped: group steps so the list fits."));
    }
    if !demoted.is_empty() {
        notes.push(format!("Only one step can be in_progress; these became pending: {}.", demoted.join("; ")));
    }
    if steps.is_empty() && parts.is_empty() && size == PlanSize::Small {
        if input["contract"].get("batch").is_some() || before.and_then(|p| p.contract.as_ref()).is_some_and(|c| c.batch.is_some()) {
            return Err("A declared batch must keep its planned pieces for this request.".into());
        }
        return Ok((None, notes));
    }
    if input.get("advance").and_then(Value::as_bool) == Some(true) {
        let current = steps.iter_mut().find(|s| s.state == StepState::Active);
        let Some(evidence) = text_of(&input["evidence"], EVIDENCE_CHARS - 1) else {
            let (id, text) = current.map_or(("", "advance"), |s| (s.id.as_str(), s.text.as_str()));
            return Err(no_evidence(id, text));
        };
        if let Some(current) = current {
            current.state = StepState::Done;
            current.evidence = Some(evidence);
        }
        if let Some(next) = steps.iter_mut().find(|s| s.state == StepState::Pending) {
            next.state = StepState::Active;
        }
    }
    let mut contract = if input.get("contract").is_some() || input.get("steps").and_then(Value::as_array).is_some() {
        input.get("contract").filter(|v| v.is_object()).map(|v| PlanContract {
            size,
            extends: text_of(&v["extends"], PART_CHARS - 1),
            new_because: text_of(&v["new_because"], PART_CHARS - 1),
            proof: text_of(&v["proof"], PART_CHARS - 1),
            target: text_of(&v["target"], PART_CHARS - 1),
            batch: None,
        })
    } else {
        before.and_then(|p| p.contract.clone())
    };
    let previous_batch = before.and_then(|p| p.contract.as_ref()).and_then(|c| c.batch.as_ref());
    if let Some(batch) = plan_batch(previous_batch, before, &steps, input, at)? {
        contract.get_or_insert(PlanContract { size, extends: None, new_because: None, proof: None, target: None, batch: None }).batch =
            Some(batch);
    }
    let parts_at = if parts_sent { at } else { before.map_or(0, |p| p.parts_at) };
    let raised_because = before.and_then(|p| p.raised_because.clone());
    Ok((Some(Plan { steps, parts, size, raised_because, contract, at, parts_at, earlier, estimate: None }), notes))
}

fn plan_batch(
    old: Option<&crate::batch::PlanBatch>,
    before: Option<&Plan>,
    steps: &[PlanStep],
    input: &Value,
    at: u64,
) -> Result<Option<crate::batch::PlanBatch>, String> {
    let mut batch = match input["contract"].get("batch") {
        Some(value) => {
            let mut sent: crate::batch::PlanBatch = serde_json::from_value(value.clone())
                .map_err(|_| "contract.batch needs an integratedCheck and an items object keyed by step id")?;
            sent.integrated_check = sent.integrated_check.trim().to_string();
            if old.is_some_and(|old| old.integrated_check != sent.integrated_check || old.items != sent.items) {
                return Err("Keep the declared batch and its integrated check for this request.".into());
            }
            sent
        }
        None => match old {
            Some(old) => old.clone(),
            None => return Ok(None),
        },
    };
    if batch.integrated_check.is_empty()
        || batch.integrated_check.contains("&&")
        || batch.integrated_check.chars().count() >= EVIDENCE_CHARS
        || batch.items.is_empty()
        || batch.items.len() > MAX_STEPS
    {
        return Err("A batch needs one integrated check (not a chain of checks) and at least one planned piece.".into());
    }
    batch.changed_after.clear();
    for (id, access) in &batch.items {
        let step = steps
            .iter()
            .find(|step| step.id == *id && !step.read)
            .ok_or_else(|| format!("Batch piece {id} needs a writable plan step."))?;
        let check = step.check.as_deref().ok_or_else(|| format!("Batch piece {id} needs its own check."))?;
        if check.split_whitespace().eq(batch.integrated_check.split_whitespace())
            || matches!(check.to_ascii_lowercase().as_str(), "check" | "checks" | "verify")
        {
            return Err(format!("Batch piece {id} must have a check distinct from the integrated check."));
        }
        if access.required_tools.len() > MAX_FILES
            || access.required_accounts.len() > MAX_FILES
            || access.required_tools.iter().chain(&access.required_accounts).any(|name| !valid_id(name))
        {
            return Err(format!("Batch piece {id} has invalid prerequisites."));
        }
        let prior = before.and_then(|plan| plan.steps.iter().find(|prior| prior.id == *id));
        let changed = prior.is_none_or(|prior| {
            prior.text != step.text
                || prior.files != step.files
                || prior.waits != step.waits
                || prior.check != step.check
                || prior.state != step.state
        });
        let since = old.filter(|_| !changed).and_then(|old| old.changed_after.get(id)).copied().unwrap_or(at);
        batch.changed_after.insert(id.clone(), since);
    }
    Ok(Some(batch))
}

/// How long the map or the status may trail the steps before the agent is told (one sentence in the tool's answer).
pub const BEHIND_MS: u64 = 10 * 60_000;

/// One sentence when the map no longer shows the work, for the answer of a `plan` call during a reply: parts exist but none is
/// under way while a step is, or this call moved the steps and the parts were last sent more than `BEHIND_MS` before it.
pub fn map_behind(plan: &Plan, steps_moved: bool) -> Option<&'static str> {
    let live: Vec<_> = plan.parts.iter().filter(|p| !p.removed).collect();
    let step_open = plan.steps.iter().any(|s| s.state == StepState::Active);
    let none_now = !live.iter().any(|p| matches!(p.state, PartState::Now | PartState::Redo));
    let old = steps_moved && plan.at.saturating_sub(plan.parts_changed()) > BEHIND_MS;
    (!live.is_empty() && ((none_now && step_open) || old))
        .then_some("The map is behind the work: mark the part you are on now, add new parts, or send fresh with this phase's parts.")
}

/// The strings of an optional list; anything that is not a string becomes "" (so the checks after refuse it), anything that
/// is not a list is refused with `key`.
fn names<'a>(v: &'a Value, key: &str) -> Result<Vec<&'a str>, String> {
    match v {
        Value::Null => Ok(vec![]),
        Value::Array(items) => Ok(items.iter().map(|i| i.as_str().unwrap_or("")).collect()),
        _ => Err(key.to_string()),
    }
}

/// A file or folder as the plan keeps it: relative to the project, written with `/` one way only (no `.` part, no repeated or
/// trailing `/`), so two names of the same place compare equal. None when it is empty, too long, absolute (a root, a drive or
/// a UNC share) or leaves the project with `..`.
fn path_of(raw: &str) -> Option<String> {
    let raw = raw.trim().replace('\\', "/");
    let path = raw.split('/').filter(|part| !part.is_empty() && *part != ".").collect::<Vec<_>>().join("/");
    let outside = path.is_empty()
        || raw.starts_with('/')
        || path.as_bytes().get(1) == Some(&b':')
        || path.contains('\0')
        || path.split('/').any(|part| part == "..")
        || path.chars().count() > FILE_CHARS;
    (!outside).then_some(path)
}

/// Refuses ids used twice, a step waiting on itself or on an id the plan does not have, and waits that go round in a circle.
fn check_waits(steps: &[PlanStep]) -> Result<(), String> {
    for (i, s) in steps.iter().enumerate() {
        if steps[..i].iter().any(|before| before.id == s.id) {
            return Err(format!("{DUPLICATE_ID}: {}", s.id));
        }
    }
    for s in steps {
        for w in &s.waits {
            if *w == s.id {
                return Err(format!("{SELF_WAIT}: {}", s.id));
            }
            if !steps.iter().any(|other| other.id == *w) {
                return Err(format!("{UNKNOWN_WAIT}: {} waits on {w}", s.id));
            }
        }
    }
    // Start with the steps that wait on nothing and keep adding the ones whose waits are all in: what is left never starts.
    let (mut left, mut started): (Vec<&PlanStep>, Vec<&str>) = (steps.iter().collect(), vec![]);
    loop {
        let (go, stay): (Vec<_>, Vec<_>) = left.into_iter().partition(|s| s.waits.iter().all(|w| started.contains(&w.as_str())));
        if go.is_empty() {
            return match stay.is_empty() {
                true => Ok(()),
                false => Err(format!("{CYCLE}: {}", stay.iter().map(|s| s.id.as_str()).collect::<Vec<_>>().join(", "))),
            };
        }
        started.extend(go.iter().map(|s| s.id.as_str()));
        left = stay;
    }
}

/// The steps that can start now: pending, with every step they wait on done. A plan stored before waits existed has none, so
/// all its pending steps are ready, as before.
pub fn ready(plan: &Plan) -> Vec<&PlanStep> {
    plan.steps.iter().filter(|s| s.state == StepState::Pending && waits_done(plan, s)).collect()
}

fn waits_done(plan: &Plan, step: &PlanStep) -> bool {
    step.waits.iter().all(|id| plan.steps.iter().any(|s| s.state == StepState::Done && s.id == *id))
}

/// The steps a conversation may be started for: ready ones, and the one `advance` made current (in progress, nobody at work on
/// it), since the plan tool tells the agent to use `advance`.
fn startable(plan: &Plan) -> impl Iterator<Item = &PlanStep> {
    plan.steps
        .iter()
        .filter(|s| s.worker.is_none() && s.conversation.is_none() && s.state != StepState::Done && !s.read && waits_done(plan, s))
}

/// Whether two lists of paths and folders share a file: the same path, or one inside a folder the other names. Each name is
/// written one way again first, since a plan saved before `path_of` did that may still hold `src/./db//x`.
fn overlap(a: &[String], b: &[String]) -> bool {
    let one_way = |x: &str| path_of(x).unwrap_or_else(|| x.to_string()).to_lowercase();
    let inside = |x: &str, folder: &str| {
        let (x, folder) = (one_way(x), one_way(folder));
        x == folder || x.starts_with(&format!("{folder}/"))
    };
    a.iter().any(|x| b.iter().any(|y| inside(x, y) || inside(y, x)))
}

/// The steps with a conversation at work or waiting to be joined.
fn running(plan: &Plan) -> Vec<&PlanStep> {
    plan.steps.iter().filter(|s| (s.worker.is_some() || s.conversation.is_some()) && s.state != StepState::Done).collect()
}

/// A step may start beside the running ones when it names files and none of them shares one; a step that names none runs alone.
fn clear(step: &PlanStep, running: &[&PlanStep]) -> bool {
    running.is_empty() || (!step.files.is_empty() && running.iter().all(|r| !r.files.is_empty() && !overlap(&step.files, &r.files)))
}

/// Linked steps reserve their files too, including when a plan first names an existing conversation.
pub fn check_linked(plan: &Plan) -> Result<(), String> {
    let busy = running(plan);
    for step in busy.iter().filter(|s| s.conversation.is_some()) {
        let others: Vec<_> = busy.iter().copied().filter(|s| s.id != step.id).collect();
        if !clear(step, &others) {
            return Err(format!("{RUNNING}: {} overlaps a step with a conversation at work", step.id));
        }
    }
    Ok(())
}

/// A wave: the ready steps that can start together now, beside the running ones, in plan order. Steps that only read go to a
/// helper and are not in it. How many start at once is the room for working conversations, which the engine checks.
pub fn wave(plan: &Plan) -> Vec<&PlanStep> {
    wave_where(plan, |_| true)
}

pub fn wave_where(plan: &Plan, mut can_start: impl FnMut(&PlanStep) -> bool) -> Vec<&PlanStep> {
    let mut busy = running(plan);
    let mut wave = vec![];
    for step in startable(plan) {
        if clear(step, &busy) && can_start(step) {
            busy.push(step);
            wave.push(step);
        }
    }
    wave
}

/// Whether step `id` may start now, or why not (the agent reads it).
pub fn can_start(plan: &Plan, id: &str) -> Result<(), &'static str> {
    let step = plan.steps.iter().find(|s| s.id == id).ok_or("no step of the plan has that id")?;
    if step.read {
        return Err("that step only reads: give it to a helper");
    }
    if step.worker.is_some() || step.conversation.is_some() {
        return Err("a conversation already works on that step");
    }
    if step.state == StepState::Done {
        return Err("that step is already done");
    }
    if !waits_done(plan, step) {
        return Err("that step waits for a step that is not done");
    }
    match clear(step, &running(plan)) {
        true => Ok(()),
        false => {
            Err("that step may change what a running step changes, or names no files and so runs alone: start it after that step is done")
        }
    }
}

/// A plan sent again, against the one before it: a step with a conversation at work (or waiting to be joined) is the same step in
/// the new list, with the same files, or the list is refused (`error.plan.running`); dropping or changing it would free its
/// files for a step that overlaps them. A step marked done frees its files and may be any list's; its record (`worker`) goes
/// on only to the same finished step, never to a new step that reuses its id.
pub fn keep_workers(before: &Plan, after: &mut Option<Plan>) -> Result<(), String> {
    let mut none = vec![];
    let steps = after.as_mut().map_or(&mut none, |p| &mut p.steps);
    for old in before.steps.iter().filter(|s| s.worker.is_some() || s.conversation.is_some()) {
        let same = steps.iter_mut().find(|s| s.id == old.id && !s.id.is_empty());
        if old.state == StepState::Done {
            if let Some(new) = same.filter(|n| n.state == StepState::Done && n.text == old.text) {
                (new.worker, new.conversation) = (old.worker.clone(), old.conversation.clone());
            }
            continue;
        }
        match same {
            Some(new) if new.state == StepState::Done => (new.worker, new.conversation) = (old.worker.clone(), old.conversation.clone()),
            Some(new)
                if new.files == old.files
                    && (new.conversation.is_none()
                        || new.conversation == old.conversation
                        || old.worker.as_ref().is_some_and(|w| new.conversation.as_deref() == Some(w.conversation.as_str()))) =>
            {
                (new.worker, new.conversation, new.state) = (old.worker.clone(), old.conversation.clone(), StepState::Active);
            }
            _ => {
                return Err(format!(
                    "{RUNNING}: {} has a conversation at work or to join; keep it in the list with the same files, or mark it done",
                    old.id
                ));
            }
        }
    }
    Ok(())
}

/// What a `status` call shows.
pub fn status(input: &Value) -> Result<String, String> {
    text_of(&input["text"], STATUS_CHARS).ok_or_else(|| "Send the status as text: 3 to 6 words.".into())
}

/// The outcome named in a closing call, in the words the schema gives and the camel-case one the screen stores.
fn outcome_of(v: &Value) -> Result<Option<Outcome>, String> {
    match v.as_str() {
        None if v.is_null() => Ok(None),
        Some("done") => Ok(Some(Outcome::Done)),
        Some("blocked") => Ok(Some(Outcome::Blocked)),
        Some("needs_you" | "needsYou") => Ok(Some(Outcome::NeedsYou)),
        _ => Err("Send outcome as done, blocked or needs_you.".into()),
    }
}

fn part(v: &Value) -> String {
    v.as_str().map(|t| line(t, PART_CHARS)).unwrap_or_default()
}

/// Agents fill an empty field with "nothing" or "none" (seen in the done-with-proof bench, 2026-11-13).
fn unless_empty(s: String) -> String {
    if matches!(s.trim().trim_end_matches('.').to_lowercase().as_str(), "nothing" | "none" | "n/a" | "na" | "-") {
        String::new()
    } else {
        s
    }
}

/// The closing box a `wrap_up` call draws. A question needs at least one action, and actions need a question. A call with an
/// `outcome` is a conclusion: `did` and `result` are required, and `done` also needs `verified`, what the agent saw. The older
/// shape (`recap` and `done`) still loads from stored conversations but is refused here, so no live call can claim done unchecked.
pub fn wrap_up(input: &Value) -> Result<WrapUp, String> {
    let outcome = outcome_of(&input["outcome"])?;
    let ask = text_of(&input["ask"], ASK_CHARS);
    let actions: Vec<String> = match &ask {
        Some(_) => input["actions"].as_array().into_iter().flatten().filter_map(|a| text_of(a, ACTION_CHARS)).take(2).collect(),
        None => vec![],
    };
    let ask = ask.filter(|_| !actions.is_empty());
    let outcome = outcome.ok_or("Send outcome (done, blocked or needs_you), did and result.")?;
    let summary = ConclusionSummary {
        did: part(&input["did"]),
        result: part(&input["result"]),
        not_done: part(&input["not_done"]),
        verified: part(&input["verified"]),
        requirements: input["requirements"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| {
                let asked = text_of(&r["asked"], PART_CHARS)?;
                Some(Requirement { asked, proof: part(&r["proof"]), confirmed: false })
            })
            .take(REQUIREMENTS)
            .collect(),
        assumed: part(&input["assumed"]),
        could_not_reach: unless_empty(part(&input["could_not_reach"])),
        left_out: unless_empty(part(&input["left_out"])),
    };
    if summary.did.is_empty() || summary.result.is_empty() {
        return Err("A conclusion needs did (what you did) and result (what is now true).".into());
    }
    // Something the agent could not reach (a key, a login) is never done: it is the person's to give.
    let outcome = if outcome == Outcome::Done && !summary.could_not_reach.is_empty() { Outcome::NeedsYou } else { outcome };
    if outcome == Outcome::Done && summary.verified.is_empty() {
        return Err("A done conclusion needs verified: what you ran or looked at that shows the result. If you did not check it, conclude with needs_you or blocked and say what is not verified in not_done."
            .into());
    }
    // The line the sidebar, the cards, the notices and a lead's report show: what is now true, what is left, and what was
    // left outside the request, so a caveat is seen even when it sends nobody on.
    let mut recap = summary.result.clone();
    for (label, part) in [("Not done", &summary.not_done), ("Left out", &summary.left_out)] {
        if !part.is_empty() {
            recap = format!("{}. {label}: {part}", recap.trim_end_matches('.'));
        }
    }
    Ok(WrapUp {
        recap,
        ask,
        actions,
        done: outcome == Outcome::Done,
        outcome: Some(outcome),
        summary: Some(summary),
        answered: None,
        proof: None,
        present: serde_json::from_value(input["present"].clone()).ok(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presentation_is_optional_restricted_and_never_discards_a_conclusion() {
        for value in [json!("comparison"), json!("media"), json!("sites"), json!("summary"), json!("unknown"), json!(42), json!(null)] {
            let input = json!({"outcome":"done", "did":"Built it.", "result":"Ready.", "verified":"Checked.", "present":value});
            let closing = wrap_up(&input).unwrap();
            assert_eq!(closing.present.is_some(), value.as_str().is_some_and(|s| ["comparison", "media", "sites", "summary"].contains(&s)));
            let mut stored = serde_json::to_value(&closing).unwrap();
            stored["present"] = value;
            let restored: WrapUp = serde_json::from_value(stored).unwrap();
            assert_eq!(restored.present, closing.present);
            assert!(restored.done);
        }
        let old: WrapUp = serde_json::from_value(json!({"recap":"Old", "done":true})).unwrap();
        assert!(old.present.is_none() && old.done);
    }

    #[test]
    fn plan_parts_repeating_removal_keeps_the_first_reason() {
        let plan = plan(
            None,
            &json!({"parts":[
                {"id":"a","area":"Search","name":"Old route","state":"missing","removed":true,"why":"Covered by the new route"}
            ]}),
            1,
        )
        .unwrap()
        .unwrap();
        let next = super::plan(Some(&plan), &json!({"parts":[{"id":"a","removed":true}]}), 2).unwrap().unwrap();
        assert_eq!(next.parts, plan.parts);
        let restored = super::plan(Some(&next), &json!({"parts":[{"id":"a","removed":false}]}), 3).unwrap().unwrap();
        assert!(
            super::plan(Some(&restored), &json!({"parts":[{"id":"a","removed":true}]}), 4).unwrap_err().starts_with("error.plan.noWhy")
        );
    }

    #[test]
    fn plan_parts_keep_their_tries_through_done_and_redo_and_reset_only_when_missing_again() {
        let mut plan = plan(None, &json!({"parts":[{"id":"a","area":"Cart","name":"Total","state":"now"}]}), 1).unwrap().unwrap();
        plan.parts[0].tries = 2;
        plan.parts[0].tries_passed = true;
        let done = super::plan(Some(&plan), &json!({"parts":[{"id":"a","state":"done","evidence":"ran it"}]}), 2).unwrap().unwrap();
        let redo = super::plan(Some(&done), &json!({"parts":[{"id":"a","state":"redo","why":"Total wrong"}]}), 3).unwrap().unwrap();
        assert_eq!((done.parts[0].tries, redo.parts[0].tries), (2, 2));
        assert!(done.parts[0].tries_passed && redo.parts[0].tries_passed);
        let missing = super::plan(Some(&redo), &json!({"parts":[{"id":"a","state":"missing"}]}), 4).unwrap().unwrap();
        assert_eq!(missing.parts[0].tries, 0);
        assert!(!missing.parts[0].tries_passed);
        assert!(!serde_json::to_string(&missing.parts[0]).unwrap().contains("tries"), "no tries are not stored");
        let mut stored: PlanPart =
            serde_json::from_value(json!({"id":"a","area":"Cart","name":"Total","state":"missing","since":1})).unwrap();
        assert_eq!(stored.tries, 0, "older saved parts start with no tries");
        assert!(!stored.tries_passed, "older saved parts have no recorded pass");
        stored.tries = 1;
        assert!(serde_json::to_string(&stored).unwrap().contains("\"tries\":1"));
    }

    #[test]
    fn plan_parts_merge_the_shared_example_without_checklist_steps() {
        let first = plan(
            None,
            &json!({"parts":[
                {"id":"search","area":"Busca","name":"Digitar na busca","state":"done","evidence":"Typed pizza, list showed 3 results"},
                {"id":"open","area":"Busca","name":"Abrir a conversa","state":"now","example":"\"pizza\" -> looked at 40, found 3"},
                {"id":"back","area":"Busca","name":"Voltar sem perder a busca","state":"missing"}
            ]}),
            10,
        )
        .unwrap()
        .unwrap();
        let first_json = json!(first);
        assert_eq!(first_json["steps"], json!([]));
        assert_eq!(first_json["parts"][0]["evidence"], "Typed pizza, list showed 3 results");
        let next = plan(
            Some(&first),
            &json!({"steps":[],"parts":[
            {"id":"search","state":"redo","why":"Total was wrong going from 1 to 2"}
            ]}),
            20,
        )
        .unwrap()
        .unwrap();
        let next_json = json!(next);
        assert_eq!(next_json["parts"][0]["state"], "redo");
        assert_eq!(next_json["parts"][0]["since"], 20);
        assert_eq!(next_json["parts"][1], first_json["parts"][1]);
        assert_eq!(next_json["parts"][2], first_json["parts"][2]);
        let now = plan(Some(&first), &json!({"parts":[{"id":"search","state":"now","why":"Rechecking the total"}]}), 20).unwrap().unwrap();
        assert_eq!(now.parts[0].state, PartState::Redo);
        assert!(serde_json::from_value::<Plan>(json!({"steps":[],"at":5})).unwrap().parts.is_empty());
    }

    #[test]
    fn plan_parts_bound_text_and_the_merged_list() {
        let sample = json!({"id":"first","area":"á".repeat(31),"name":"é".repeat(60),"state":"done",
            "example":"å".repeat(121),"why":"ç".repeat(121),"evidence":"ø".repeat(201)});
        let first = plan(None, &json!({"parts":[sample]}), 10).unwrap().unwrap();
        let part = &first.parts[0];
        assert_eq!(part.area, format!("{}…", "á".repeat(29)));
        assert_eq!(part.name, "é".repeat(60));
        for (text, max) in [(&part.example, 120), (&part.why, 120), (&part.evidence, 200)] {
            assert_eq!(text.as_ref().unwrap().chars().count(), max);
            assert!(text.as_ref().unwrap().ends_with('…'));
        }
        let many = |count, areas| {
            (0..count)
                .map(|i| {
                    json!({"id":format!("p{i}"),"area":format!("Area {}",i % areas),
            "name":"Find","state":"missing"})
                })
                .collect::<Vec<_>>()
        };
        assert!(plan(Some(&first), &json!({"parts":many(60, 1)}), 20).unwrap_err().starts_with("error.plan.tooManyParts"));
        assert!(plan(Some(&first), &json!({"parts":many(8, 8)}), 20).unwrap_err().starts_with("error.plan.tooManyAreas"));
        assert!(plan(Some(&first), &json!({"parts":[{"id":"bad id"}]}), 20).unwrap_err().starts_with(BAD_ID));
        assert!(plan(Some(&first), &json!({"parts":[{"id":"first","since":20}]}), 20).is_err());
    }

    #[test]
    fn plan_parts_require_proof_for_done_and_a_reason_for_redo_or_removal() {
        let first = plan(
            None,
            &json!({"steps":[{"text":"Check","state":"pending"}],"parts":[
                {"id":"a","area":"Search","name":"Type a query","state":"done","evidence":"Found three"},
                {"id":"b","area":"Search","name":"Open a result","state":"now"}
            ]}),
            10,
        )
        .unwrap()
        .unwrap();
        for (part, key) in [
            (json!({"id":"a","state":"redo","why":" "}), "error.plan.noWhy"),
            (json!({"id":"b","state":"done"}), "error.plan.noEvidence"),
            (json!({"id":"b","removed":true}), "error.plan.noWhy"),
        ] {
            assert!(plan(Some(&first), &json!({"parts":[part]}), 20).unwrap_err().starts_with(key));
        }
        let next =
            plan(Some(&first), &json!({"parts":[{"id":"b","removed":true,"why":"Already covered by search"}]}), 30).unwrap().unwrap();
        let ghost = &json!(next)["parts"][1];
        assert_eq!(ghost["id"], "b");
        assert_eq!(ghost["removed"], true);
        assert_eq!(ghost["why"], "Already covered by search");
        assert_eq!(ghost["since"], 10);
    }

    fn parts(range: std::ops::Range<usize>, area: &str, extra: Value) -> Value {
        let mut list: Vec<Value> = range.map(|i| json!({"id":format!("p{i}"),"area":area,"name":"Part","state":"missing"})).collect();
        for part in &mut list {
            part.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        }
        Value::Array(list)
    }

    #[test]
    fn fresh_starts_the_map_over_and_keeps_only_how_many_earlier_parts_worked() {
        let done = json!({"state":"done","evidence":"seen"});
        let first = plan(None, &json!({"parts": parts(0..15, "Settings", done.clone())}), 1).unwrap().unwrap();
        assert_eq!((first.parts_at, first.earlier), (1, 0));
        let next = plan(Some(&first), &json!({"fresh":true,"parts": parts(20..22, "Window", json!({}))}), 9).unwrap().unwrap();
        assert_eq!(next.parts.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["p20", "p21"], "no ghosts of the old map");
        assert_eq!((next.earlier, next.parts_at, next.parts[0].since), (15, 9, 9));
        let steps = plan(Some(&next), &json!({"steps":[{"text":"Go","state":"in_progress"}]}), 12).unwrap().unwrap();
        assert_eq!((steps.earlier, steps.parts_at, steps.at), (15, 9, 12), "a steps-only call keeps when the map last changed");
        let again = plan(Some(&steps), &json!({"fresh":true,"parts": parts(30..31, "Done", done)}), 20).unwrap().unwrap();
        assert_eq!(again.earlier, 15, "the earlier count adds the parts that worked, none here");
    }

    #[test]
    fn removed_parts_never_count_toward_the_part_and_area_limits() {
        let why = json!({"removed":true,"why":"Changed"});
        let mut p = plan(None, &json!({"parts": parts(0..60, "Old", json!({}))}), 1).unwrap().unwrap();
        p = plan(Some(&p), &json!({"parts": parts(0..60, "Old", why.clone())}), 2).unwrap().unwrap();
        for (i, area) in ["A", "B", "C", "D", "E", "F", "G", "H"].iter().enumerate() {
            p = plan(Some(&p), &json!({"parts": parts(100 + i * 7..107 + i * 7, area, json!({}))}), 3).unwrap().unwrap();
        }
        assert_eq!(p.parts.iter().filter(|p| !p.removed).count(), 56, "60 ghosts and 8 areas live beside 56 live parts");
        p = plan(Some(&p), &json!({"parts": parts(100..105, "A", why)}), 4).unwrap().unwrap();
        assert_eq!(p.parts.iter().filter(|p| p.removed).count(), MAX_PARTS, "past the limit the oldest ghosts go");
        assert!(plan(Some(&p), &json!({"parts": parts(200..201, "Ninth", json!({}))}), 5).unwrap_err().contains("send fresh"));
    }

    #[test]
    fn a_cut_a_demotion_or_refused_parts_are_reported_and_the_steps_still_apply() {
        let long = json!({"steps": (0..15).map(|i| json!({"text": format!("Step {i}"), "state": if i < 2 { "in_progress" } else { "pending" }})).collect::<Vec<_>>()});
        let (p, notes) = plan_noted(None, &long, 1).unwrap();
        assert_eq!(p.unwrap().steps.len(), MAX_STEPS);
        assert!(notes[0].contains("3 more were dropped"), "{notes:?}");
        assert!(notes[1].contains("became pending: Step 1"), "{notes:?}");
        let first = plan(None, &json!({"parts": parts(0..2, "A", json!({}))}), 1).unwrap().unwrap();
        let call = json!({"steps":[{"text":"Build","state":"in_progress"}],"parts":[{"id":"p0","state":"done"}]});
        let (p, notes) = plan_noted(Some(&first), &call, 2).unwrap();
        let p = p.unwrap();
        assert_eq!((p.steps[0].text.as_str(), p.parts, p.parts_at), ("Build", first.parts.clone(), 1));
        assert!(notes[0].starts_with("The map was not changed (error.plan.noEvidence"), "{notes:?}");
        assert!(plan_noted(Some(&first), &json!({"parts":[{"id":"p0","state":"done"}]}), 2).is_err(), "parts alone still refuse");
        assert!(plan_noted(None, &json!({"steps":[{"text":"One","state":"pending"}]}), 1).unwrap().1.is_empty());
    }

    #[test]
    fn the_map_is_behind_when_no_part_is_under_way_or_the_steps_moved_long_after_it() {
        let call = json!({"steps":[{"text":"Build","state":"in_progress"}],"parts":[
            {"id":"a","area":"A","name":"One","state":"now"},{"id":"b","area":"A","name":"Two","state":"missing"}]});
        let p = plan(None, &call, 1).unwrap().unwrap();
        assert_eq!(map_behind(&p, true), None, "a part under way, sent with the steps");
        let later = plan(
            Some(&p),
            &json!({"steps":[{"text":"Build","state":"done","evidence":"ran"},{"text":"Test","state":"in_progress"}]}),
            1 + BEHIND_MS + 1,
        )
        .unwrap()
        .unwrap();
        assert!(map_behind(&later, true).is_some(), "steps moved over ten minutes after the map");
        assert_eq!(map_behind(&later, false), None, "a call that moved no step");
        let caught_up = plan(Some(&later), &json!({"parts":[{"id":"b","state":"now"}]}), 2 + BEHIND_MS).unwrap().unwrap();
        assert_eq!(map_behind(&caught_up, true), None);
        let idle = plan(Some(&caught_up), &json!({"parts":[{"id":"b","state":"missing"},{"id":"a","state":"missing"}]}), 3 + BEHIND_MS)
            .unwrap()
            .unwrap();
        assert!(map_behind(&idle, false).is_some(), "a step in progress and no part under way");
    }

    #[test]
    fn follow_up_brief_keeps_its_contents_and_refuses_oversize() {
        let mut task = FollowUp {
            title: "Fix export".into(),
            area: "Projects".into(),
            files: "ui/Export.tsx".into(),
            depends: vec!["010-login".into()],
            size: "small".into(),
            done: "Export opens correctly.".into(),
        };
        assert_eq!(
            task.task_file().unwrap(),
            "# Fix export\n\nArea: Projects\nFiles: ui/Export.tsx\nDepends: 010-login\nSize: small\n\nExport opens correctly.\n"
        );
        task.done = "é".repeat(3000);
        assert!(task.task_file().unwrap_err().contains("6,000 bytes"));
        task.done = "Done".into();
        task.title = "One\n# Another".into();
        assert!(task.task_file().is_err());
    }

    #[test]
    fn follow_up_waits_only_while_its_dependency_is_a_task_file() {
        let files = vec!["010-login.md".into(), "020-export.md".into(), "notes.md".into()];
        assert!(!follow_up_ready("# Export\nDepends: login, old\n", &files));
        assert!(follow_up_ready("# Export\nDepends: old\n", &files));
        assert!(follow_up_ready("# Export\nDepends: none\n", &files));
    }

    fn states(p: &Plan) -> Vec<(&str, StepState)> {
        p.steps.iter().map(|s| (s.text.as_str(), s.state)).collect()
    }

    #[test]
    fn a_plan_is_replaced_whole_moves_on_with_advance_and_keeps_one_step_in_progress() {
        let list = json!({ "steps": [
            { "text": "Read the login page", "state": "in_progress" },
            { "text": "Fix the redirect", "state": "in_progress" },
            { "text": "  Check   it\nworks ", "state": "pending" }
        ]});
        let p = plan(None, &list, 1).unwrap().unwrap();
        assert_eq!(
            states(&p),
            [("Read the login page", StepState::Active), ("Fix the redirect", StepState::Pending), ("Check it works", StepState::Pending)],
            "one step in progress, the first; words on one line"
        );
        let p = plan(Some(&p), &json!({ "advance": true, "evidence": "Read auth.rs" }), 2).unwrap().unwrap();
        assert_eq!(states(&p)[..2], [("Read the login page", StepState::Done), ("Fix the redirect", StepState::Active)]);
        assert_eq!(p.steps[0].evidence.as_deref(), Some("Read auth.rs"));
        let p = plan(Some(&p), &json!({ "advance": true, "evidence": "Redirect updated" }), 3)
            .and_then(|p| plan(p.as_ref(), &json!({ "advance": true, "evidence": "Login test passed" }), 4))
            .unwrap()
            .unwrap();
        assert!(p.steps.iter().all(|s| s.state == StepState::Done), "advancing past the end finishes it: {p:?}");
        assert!(plan(None, &json!({ "advance": true, "evidence": "Nothing" }), 5).is_err(), "nothing to advance yet");
        assert_eq!(plan(Some(&p), &json!({ "steps": [] }), 6).unwrap(), None, "an empty list clears it");
        let long = json!({ "steps": (0..20).map(|i| json!({ "text": format!("Step {i}"), "state": "pending" })).collect::<Vec<_>>() });
        assert_eq!(plan(None, &long, 7).unwrap().unwrap().steps.len(), MAX_STEPS);
    }

    #[test]
    fn the_first_estimate_starts_the_count_a_new_number_keeps_it_and_economy_mode_holds_its_estimate() {
        let with = |usd: Value| json!({ "estimate": usd });
        let first = estimate(None, &with(json!(1.0)), 0).unwrap();
        assert_eq!(first, Some(Estimate { cents: 100, base: 0, economy: false }), "counted from what was spent when it came");
        assert_eq!(estimate(first, &json!({}), 300).unwrap(), first, "a call with no number keeps it");
        assert_eq!(estimate(first, &with(json!(null)), 300).unwrap(), first, "a null is no number");
        assert_eq!(estimate(first, &with(json!(1.0)), 450).unwrap(), first, "the same number again changes nothing");
        // The estimate is for the whole job: another number moves the target, never the start of the count.
        let revised = estimate(first, &with(json!(0.8)), 140).unwrap();
        assert_eq!(revised, Some(Estimate { cents: 80, base: 0, economy: false }));
        assert!(passed(&revised.unwrap(), 140), "1.40 spent past a revised 0.80");
        assert!(!passed(&Estimate { base: 140, ..revised.unwrap() }, 140), "a reset base would have dodged the warning");
        let on = Some(Estimate { economy: true, ..first.unwrap() });
        assert_eq!(estimate(on, &with(json!(2.5)), 900).unwrap(), on, "in economy mode a number changes nothing");
        for bad in [json!(0), json!(-3), json!("5"), json!(1e9)] {
            assert!(estimate(None, &with(bad.clone()), 0).is_err(), "{bad}");
        }
        assert!(PLAN_DESCRIPTION.contains("estimate"), "the lead is told to give one for big work");
    }

    #[test]
    fn a_plan_never_carries_the_estimate_it_belongs_to_the_job_not_the_list() {
        let list = json!({
            "steps": [{ "text": "Build it", "state": "in_progress" }, { "text": "Check it", "state": "done", "evidence": "Checked" }],
            "estimate": 1.0
        });
        assert_eq!(plan(None, &list, 1).unwrap().unwrap().estimate, None);
        assert_eq!(plan(None, &json!({ "steps": [], "estimate": 1.0 }), 2).unwrap(), None, "an empty list clears the plan alone");
    }

    #[test]
    fn a_job_has_passed_its_estimate_only_above_one_and_a_half_times_it() {
        let e = Estimate { cents: 100, base: 40, economy: false };
        assert!(!passed(&e, 40) && !passed(&e, 189), "under");
        assert!(!passed(&e, 190), "exactly one and a half times: no");
        assert!(passed(&e, 191), "just above");
        assert!(!passed(&e, 10), "spend below the base never counts");
    }

    #[test]
    fn a_done_conclusion_reads_its_requirements_and_an_empty_could_not_reach() {
        let box_ = wrap_up(&json!({
            "outcome": "done", "did": "d", "result": "r", "verified": "v", "could_not_reach": "nothing",
            "requirements": [{"asked": "blue button", "proof": "npm test"}, {"proof": "no ask"}], "assumed": "metric units"
        }))
        .unwrap();
        let s = box_.summary.unwrap();
        assert_eq!(s.requirements.len(), 1, "a requirement with no ask is dropped");
        assert_eq!((s.requirements[0].asked.as_str(), s.requirements[0].proof.as_str()), ("blue button", "npm test"));
        assert_eq!(s.could_not_reach, "", "\"nothing\" is not something unreached");
        assert_eq!(s.assumed, "metric units");
        let unreached =
            wrap_up(&json!({"outcome": "done", "did": "d", "result": "r", "verified": "v", "could_not_reach": "the API key"})).unwrap();
        assert_eq!((unreached.outcome, unreached.done), (Some(Outcome::NeedsYou), false), "what it could not reach is the person's");
    }

    #[test]
    fn what_the_agent_leaves_outside_the_request_is_kept_apart_from_what_is_left_of_it() {
        // The bakery-dashboard bench of 2026-11-28: caveats in not_done sent the agent on for work nobody asked for.
        let caveats = "No screen reader here; not committed, since it was not asked.";
        let box_ = wrap_up(&json!({"outcome": "done", "did": "d", "result": "r", "verified": "v", "left_out": caveats})).unwrap();
        let s = box_.summary.unwrap();
        assert_eq!((s.left_out.as_str(), s.not_done.as_str()), (caveats, ""));
        assert_eq!(box_.outcome, Some(Outcome::Done), "left out is neither work left nor a blocker");
        assert_eq!(box_.recap, format!("r. Left out: {caveats}"), "the person and a lead still see it");
        let none = wrap_up(&json!({"outcome": "done", "did": "d", "result": "r", "verified": "v", "left_out": "None."})).unwrap();
        assert_eq!(none.summary.unwrap().left_out, "");
    }

    #[test]
    fn a_status_is_one_short_line_and_a_wrap_up_question_comes_with_its_buttons() {
        assert_eq!(status(&json!({ "text": " Fixing the\nlogin page " })).unwrap(), "Fixing the login page");
        assert!(
            status(&json!({ "text": "Checking every screen of the app in all five languages at once" })).unwrap().chars().count()
                <= STATUS_CHARS + 1
        );
        assert!(status(&json!({})).is_err());
        let w = wrap_up(&json!({ "outcome": "done", "did": "Built the page.", "result": "The page works.", "verified": "Opened it.",
            "ask": "Ship it?", "actions": ["Yes", "Not yet", "Later"] }))
        .unwrap();
        assert_eq!((w.ask.as_deref(), w.actions.len(), w.done), (Some("Ship it?"), 2, true));
        let w = wrap_up(&json!({ "outcome": "needs_you", "did": "Built the page.", "result": "Done.", "ask": "Ship it?" })).unwrap();
        assert_eq!((w.ask, w.actions.len(), w.done), (None, 0, false), "a question with no button is no question");
        assert!(wrap_up(&json!({ "outcome": "done", "did": " ", "result": "x", "verified": "y" })).is_err());
        for old in [json!({ "recap": "Finished", "done": true }), json!({ "recap": "Finished" })] {
            assert!(wrap_up(&old).is_err(), "the older shape cannot claim done on a live call: {old}");
        }
    }

    #[test]
    fn trailer_streams_only_visible_text_and_accepts_split_markers() {
        let mut parser = Trailer::default();
        let mut visible = String::new();
        for part in [
            "Done.\n<|fa",
            "ber-wrap-",
            "up|>\n{\"outcome\":\"done\",\"did\":\"Fixed\",",
            "\"result\":\"Works\",\"verified\":\"Tests\"}\n<|/faber-wrap-up|>",
        ] {
            visible.push_str(&parser.feed(part));
            assert!(!visible.contains("<|"));
        }
        let (rest, payload) = parser.finish(&visible);
        visible.push_str(&rest);
        assert_eq!(visible, "Done.\n");
        assert!(wrap_up(&payload.unwrap().unwrap()).unwrap().done);
    }

    #[test]
    fn trailer_keeps_quoted_or_nonfinal_blocks_and_rejects_bad_or_missing_ones() {
        let block = "<|faber-wrap-up|>\n{bad}\n<|/faber-wrap-up|>";
        let mut parser = Trailer::default();
        let prefix = parser.feed(&format!("Example:\n{block}\nMore text."));
        let (rest, payload) = parser.finish(&prefix);
        assert_eq!(format!("{prefix}{rest}"), format!("Example:\n{block}\nMore text."));
        assert!(payload.is_none());
        let prefix = parser.feed(&format!("```text\n{block}\n```"));
        let (rest, payload) = parser.finish(&prefix);
        assert_eq!(format!("{prefix}{rest}"), format!("```text\n{block}\n```"));
        assert!(payload.is_none());
        let prefix = parser.feed(&format!("Answer.\n{block}"));
        let (rest, payload) = parser.finish(&prefix);
        assert_eq!(format!("{prefix}{rest}"), "Answer.\n");
        assert!(payload.unwrap().is_err());
        let prefix =
            parser.feed("Answer.\n<|faber-wrap-up|>\n{\"outcome\":\"done\",\"did\":\"Fixed\",\"result\":\"Works\"}\n<|/faber-wrap-up|>");
        let (rest, payload) = parser.finish(&prefix);
        assert_eq!(format!("{prefix}{rest}"), "Answer.\n");
        assert!(wrap_up(&payload.unwrap().unwrap()).is_err());
        assert_eq!(parser.feed("No block."), "No block.");
        assert!(parser.finish("No block.").1.is_none());
        assert_eq!(parser.feed("Working.\n<|faber-wrap-up|>"), "Working.\n");
        let (rest, invalid) = parser.finish("Working.\n");
        assert!(rest.is_empty() && invalid.unwrap().is_err());
    }

    #[test]
    fn trailer_strips_valid_blocks_with_following_text_or_inline_json() {
        for block in [
            "<|faber-wrap-up|>\n{\"outcome\":\"blocked\",\"did\":\"Tried\",\"result\":\"Waiting\"}\n<|/faber-wrap-up|>",
            "<|faber-wrap-up|>{\"outcome\":\"blocked\",\"did\":\"Tried\",\"result\":\"Waiting\"}<|/faber-wrap-up|>",
        ] {
            let mut parser = Trailer::default();
            let prefix = parser.feed(&format!("Words.\n{block}\nMore words."));
            let (rest, payload) = parser.finish(&prefix);
            assert_eq!(format!("{prefix}{rest}"), "Words.\n\nMore words.");
            assert!(wrap_up(&payload.unwrap().unwrap()).is_ok());
        }
    }

    /// Found with a real model on this PC on 2026-12-22: the whole block stayed on the screen.
    #[test]
    fn a_block_closed_with_its_opening_mark_leaves_the_answer() {
        let json = "{\"outcome\":\"blocked\",\"did\":\"Tried\",\"result\":\"Waiting\"}";
        for (block, kept, valid) in [
            (format!("<|faber-wrap-up|>\n{json}\n<|faber-wrap-up|>"), "", true),
            (format!("<|faber-wrap-up|>\n{json}\n<|/faber-wrap-up|>\n<|faber-wrap-up|>\n"), "\n", true),
            (format!("<|faber-wrap-up|>\n{json}\n<|/faber-wrap-up|>\nWait.\n<|faber-wrap-up|>"), "\nWait.\n", true),
            ("<|faber-wrap-up|>\nAll good\n<|faber-wrap-up|>".to_string(), "All good\n", false),
            ("<|faber-wrap-up|>\nAll good\n<|/faber-wrap-up|>".to_string(), "All good\n", false),
            ("<|faber-wrap-up|>\n`parse()` is fixed".to_string(), "`parse()` is fixed", false),
            ("<|faber-wrap-up|>\n`{a}` is fixed".to_string(), "`{a}` is fixed", false),
            ("<|faber-wrap-up|>\n```JSON\n{\"outcome\":".to_string(), "", false),
            ("<|faber-wrap-up|>\n```rust\nfn a() {}\n```\n<|/faber-wrap-up|>".to_string(), "```rust\nfn a() {}\n```\n", false),
        ] {
            let mut parser = Trailer::default();
            let prefix = parser.feed(&format!("Words.\n{block}"));
            let (rest, payload) = parser.finish(&prefix);
            assert_eq!(format!("{prefix}{rest}"), format!("Words.\n{kept}"), "{block}");
            assert_eq!(payload.unwrap().is_ok_and(|input| wrap_up(&input).is_ok()), valid, "{block}");
        }
    }

    #[test]
    fn helpers_of_both_drivers_are_told_to_return_plain_reports() {
        use crate::helper::Helper;
        use crate::model::{Area, Permissions};
        let launch = crate::claude::ClaudeLaunch {
            subagents: None,
            temporary: false,
            area: Area::Project,
            model: None,
            effort: None,
            resume: None,
            user_hooks: false,
            permissions: Permissions::Ask,
            instructions: None,
            user_name: None,
            research: None,
            group_instructions: None,
            flags: Default::default(),
            tuning: Default::default(),
            helper: Helper::Is,
            browse: false,
            conversations: false,
            leads: false,
            verify: false,
            progress: false,
            faber: false,
            tools: Default::default(),
        };
        let args = crate::claude::claude_args(&launch);
        assert!(args.iter().any(|arg| arg.contains("As a helper, return an ordinary report without a faber-wrap-up block.")));
        assert!(!args.iter().any(|arg| arg.contains("<|faber-wrap-up|>")), "a helper hears no closing-box contract it must ignore");
        let thread = crate::codex::CodexThread {
            subagents: None,
            temporary: false,
            title: None,
            leave_plan: false,
            cwd: Default::default(),
            model: None,
            effort: None,
            resume: None,
            instructions: None,
            research: None,
            user_name: None,
            group_instructions: None,
            permissions: Permissions::Ask,
            tuning: Default::default(),
            helper: Helper::Is,
            browse: false,
            conversations: false,
            leads: false,
            progress: false,
            faber: false,
            verify: false,
        };
        let (_, params) = crate::codex::thread_params(Area::Project, &thread);
        assert!(
            params["developerInstructions"]
                .as_str()
                .unwrap()
                .contains("As a helper, return an ordinary report without a faber-wrap-up block.")
        );
        assert!(!params["developerInstructions"].as_str().unwrap().contains("<|faber-wrap-up|>"));
    }

    #[test]
    fn new_tools_omit_wrap_up_but_legacy_calls_are_recognized() {
        assert!(codex_tools().iter().all(|tool| tool["name"] != WRAP_UP));
        assert!(mcp_tools().iter().all(|tool| tool["name"] != WRAP_UP));
        assert_eq!(tool_of(WRAP_UP), Some(WRAP_UP_TOOL));
        assert_eq!(claude_tool(CLAUDE_WRAP_UP), Some(WRAP_UP_TOOL));
        assert!(wrap_up(&json!({"outcome":"done","did":"Fixed it.","result":"Works."})).is_err());
        assert!(wrap_up(&json!({"outcome":"done","did":"Fixed it.","result":"Works.","verified":"Tests passed."})).unwrap().done);
        for words in ["required for done", "one or two", "left_out"] {
            assert!(crate::persona::PROJECT_DETAILS.contains(words), "{words}");
        }
    }

    fn refused(input: Value) -> String {
        plan(None, &input, 1).unwrap_err()
    }

    #[test]
    fn a_step_names_its_files_and_the_steps_it_waits_on_and_the_plan_round_trips() {
        let list = json!({ "steps": [
            { "text": "Build the model", "state": "in_progress", "id": "model", "files": ["src/model.rs", "./src\\db/", "src/model.rs"] },
            { "text": "Build the screen", "state": "pending", "files": ["ui"], "waits": ["model", "model"] },
            { "text": "Check it", "state": "pending", "waits": ["model", "s2"] }
        ]});
        let p = plan(None, &list, 1).unwrap().unwrap();
        let ids: Vec<_> = p.steps.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, ["model", "s2", "s3"], "an id left out is its position");
        assert_eq!(p.steps[0].files, ["src/model.rs", "src/db", "src/model.rs"], "paths use / with no ./ or trailing /");
        assert_eq!(
            (p.steps[1].waits.as_slice(), p.steps[2].waits.as_slice()),
            (&["model".to_string()][..], &["model".into(), "s2".into()][..])
        );
        let again: Plan = serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
        assert_eq!(again, p, "stored and loaded back");
        // A rewrite of the same list keeps every id, and an advance only moves the states.
        assert_eq!(plan(Some(&p), &list, 2).unwrap().unwrap().steps, p.steps);
        let moved = plan(Some(&p), &json!({ "advance": true, "evidence": "Model built" }), 3).unwrap().unwrap();
        assert_eq!((moved.steps[1].id.as_str(), moved.steps[1].waits.len()), ("s2", 1));
    }

    #[test]
    fn a_plan_stored_before_ids_files_and_waits_loads_and_every_pending_step_is_ready() {
        let old =
            r#"{"steps":[{"text":"Read","state":"done"},{"text":"Fix","state":"pending"},{"text":"Check","state":"pending"}],"at":5}"#;
        let p: Plan = serde_json::from_str(old).unwrap();
        assert!(p.steps.iter().all(|s| s.id.is_empty() && s.files.is_empty() && s.waits.is_empty() && s.evidence.is_none()));
        assert_eq!(ready(&p).len(), 2);
        let stored = serde_json::to_string(&p).unwrap();
        assert!(
            !stored.contains("\"id\"") && !stored.contains("files") && !stored.contains("waits") && !stored.contains("evidence"),
            "nothing new is written for them"
        );
        let advanced = plan(Some(&p), &json!({ "advance": true, "evidence": "Read the file" }), 6).unwrap().unwrap();
        assert_eq!(advanced.steps[1].state, StepState::Active);
    }

    #[test]
    fn an_unknown_wait_a_wait_on_itself_a_cycle_and_a_repeated_id_are_refused_with_their_keys() {
        let wait = |waits: Value| {
            refused(json!({ "steps": [
                { "text": "A", "state": "pending" },
                { "text": "B", "state": "pending", "waits": waits }
            ]}))
        };
        assert!(wait(json!(["s9"])).starts_with(UNKNOWN_WAIT), "an id the plan does not have");
        assert!(wait(json!([7])).starts_with(UNKNOWN_WAIT), "a wait that is no id");
        assert!(wait(json!("s1")).starts_with(UNKNOWN_WAIT), "waits that is no list");
        assert!(wait(json!(["s2"])).starts_with(SELF_WAIT));
        let round = refused(json!({ "steps": [
            { "text": "A", "state": "pending", "waits": ["s3"] },
            { "text": "B", "state": "pending", "waits": ["s1"] },
            { "text": "C", "state": "pending", "waits": ["s1"] },
            { "text": "D", "state": "pending" }
        ]}));
        assert!(round.starts_with(CYCLE) && round.ends_with("s1, s2, s3"), "{round}: the steps that never start, not the ones that do");
        let twice = refused(json!({ "steps": [{ "text": "A", "state": "pending", "id": "s2" }, { "text": "B", "state": "pending" }] }));
        assert!(twice.starts_with(DUPLICATE_ID), "{twice}");
        assert!(refused(json!({ "steps": [{ "text": "A", "state": "pending", "id": "two words" }] })).starts_with(BAD_ID));
        assert!(refused(json!({ "steps": [{ "text": "A", "state": "pending", "id": "x".repeat(25) }] })).starts_with(BAD_ID));
        for id in [json!(" "), json!(""), json!(3)] {
            assert!(
                refused(json!({ "steps": [{ "text": "A", "state": "pending", "id": id }] })).starts_with(BAD_ID),
                "{id} is sent, so never replaced"
            );
        }
        // A blank step that carries a wait would otherwise vanish with it, and an all-blank list would clear the plan.
        let blank = refused(json!({ "steps": [{ "text": "", "state": "pending", "id": "a", "waits": ["missing"] }] }));
        assert!(blank.starts_with(NO_TEXT), "{blank}");
        // A refused list changes nothing: the plan before stays, since the engine writes it only on Ok.
        let before = plan(None, &json!({ "steps": [{ "text": "A", "state": "pending" }] }), 1).unwrap();
        assert!(plan(before.as_ref(), &json!({ "steps": [{ "text": "A", "state": "pending", "waits": ["A"] }] }), 2).is_err());
    }

    #[test]
    fn a_file_stays_inside_the_project_and_a_step_names_at_most_twenty() {
        let files = |files: Value| refused(json!({ "steps": [{ "text": "A", "state": "pending", "files": files }] }));
        for bad in
            ["/etc/passwd", "\\\\server\\share\\a", "C:\\work\\a.rs", "c:a.rs", "../x", "src/../../x", "a\\..\\..\\x", "", "./", " ", "."]
        {
            assert!(files(json!([bad])).starts_with(BAD_FILE), "{bad:?}");
        }
        assert!(files(json!(["a".repeat(201)])).starts_with(BAD_FILE), "too long is refused, never cut");
        assert!(files(json!([3])).starts_with(BAD_FILE) && files(json!("a.rs")).starts_with(BAD_FILE));
        let ok = json!({ "steps": [{ "text": "A", "state": "pending", "files": ["a".repeat(200), "..hidden/x", "a..b"] }] });
        assert_eq!(plan(None, &ok, 1).unwrap().unwrap().steps[0].files.len(), 3);
        let many = |n: usize| json!((0..n).map(|i| format!("f{i}.rs")).collect::<Vec<_>>());
        assert!(files(many(21)).starts_with(TOO_MANY_FILES));
        assert!(plan(None, &json!({ "steps": [{ "text": "A", "state": "pending", "files": many(20) }] }), 1).is_ok());
    }

    #[test]
    fn ready_follows_the_waits_of_the_pending_steps() {
        let list = json!({ "steps": [
            { "text": "A", "state": "in_progress", "id": "a" },
            { "text": "B", "state": "pending", "id": "b" },
            { "text": "C", "state": "pending", "id": "c", "waits": ["a"] },
            { "text": "D", "state": "pending", "id": "d", "waits": ["b", "c"] }
        ]});
        let ids = |p: &Plan| ready(p).iter().map(|s| s.id.clone()).collect::<Vec<_>>();
        let mut p = plan(None, &list, 1).unwrap().unwrap();
        assert_eq!(ids(&p), ["b"], "C waits on a step in progress, D on two that are not done");
        p.steps[0].state = StepState::Done;
        assert_eq!(ids(&p), ["b", "c"], "a started or finished step is not ready to start");
        p.steps[1].state = StepState::Done;
        p.steps[2].state = StepState::Done;
        assert_eq!(ids(&p), ["d"]);
        p.steps[3].state = StepState::Done;
        assert!(ready(&p).is_empty());
    }

    #[test]
    fn a_wave_holds_the_ready_steps_that_share_no_file_with_each_other_or_with_a_running_one() {
        let list = json!({ "steps": [
            { "text": "A", "state": "pending", "id": "a", "files": ["src/db"] },
            { "text": "B", "state": "pending", "id": "b", "files": ["src/ui", "README.md"] },
            { "text": "C", "state": "pending", "id": "c", "files": ["SRC/db/model.rs"] },
            { "text": "D", "state": "pending", "id": "d", "files": ["src"], "waits": ["a"] },
            { "text": "E", "state": "pending", "id": "e" },
            { "text": "F", "state": "pending", "id": "f", "files": ["docs"], "read": true }
        ]});
        let mut p = plan(None, &list, 1).unwrap().unwrap();
        let ids = |p: &Plan| wave(p).iter().map(|s| s.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&p), ["a", "b"], "c is inside a's folder, d waits, e names no files, f only reads");
        assert_eq!(can_start(&p, "a"), Ok(()));
        assert_eq!(can_start(&p, "c"), Ok(()), "alone, c may start: only a running step blocks it");
        assert!(can_start(&p, "f").unwrap_err().contains("helper") && can_start(&p, "d").unwrap_err().contains("waits"));
        use crate::model::StepWorker;
        let worker = |joining| Some(StepWorker { conversation: "w".into(), branch: String::new(), base: String::new(), joining });
        (p.steps[0].state, p.steps[0].worker) = (StepState::Active, worker(false));
        assert_eq!(ids(&p), ["b"], "a runs, so c waits for it");
        assert!(can_start(&p, "c").unwrap_err().contains("running step") && can_start(&p, "a").unwrap_err().contains("already"));
        p.steps[0].worker = worker(true);
        assert_eq!(ids(&p), ["b"], "a step waiting to be joined still holds its files");
        p.steps[0].state = StepState::Done;
        assert_eq!(ids(&p), ["b", "c"], "done, a frees its files; d no longer waits but overlaps c, which comes first");
        p.steps[1].state = StepState::Done;
        p.steps[3].state = StepState::Done;
        p.steps[2].state = StepState::Done;
        assert_eq!(ids(&p), ["e"], "a step with no files starts when nothing runs");
        (p.steps[4].state, p.steps[4].worker) = (StepState::Active, worker(false));
        p.steps[0].state = StepState::Pending;
        p.steps[0].worker = None;
        assert!(wave(&p).is_empty() && can_start(&p, "a").is_err(), "nothing starts beside a step with no files");
    }

    fn delegated(list: Value) -> Plan {
        use crate::model::StepWorker;
        let mut p = plan(None, &list, 1).unwrap().unwrap();
        for s in p.steps.iter_mut().filter(|s| s.state == StepState::Active || s.state == StepState::Done) {
            let conversation = format!("conv-{}", s.id);
            s.worker = Some(StepWorker { conversation, branch: String::new(), base: String::new(), joining: false });
        }
        p
    }

    #[test]
    fn a_plan_sent_again_keeps_the_files_of_a_running_step_and_never_drops_it() {
        let before = delegated(json!({ "steps": [
            { "text": "Model", "state": "in_progress", "id": "a", "files": ["src/model"] },
            { "text": "Screen", "state": "pending", "id": "b", "files": ["ui"] }
        ]}));
        let send = |list: Value| {
            let mut after = plan(Some(&before), &list, 2).unwrap();
            keep_workers(&before, &mut after).map(|()| after.unwrap())
        };
        // The running step moved its files away and a pending one took them.
        let moved = json!({ "steps": [
            { "text": "Model", "state": "in_progress", "id": "a", "files": ["ui"] },
            { "text": "Screen", "state": "pending", "id": "b", "files": ["src/model"] }
        ]});
        assert!(send(moved).unwrap_err().starts_with(RUNNING));
        let dropped = json!({ "steps": [{ "text": "Screen", "state": "pending", "id": "b", "files": ["src/model"] }] });
        assert!(send(dropped).unwrap_err().starts_with(RUNNING), "dropping a running step would drop its reservation");
        assert!(keep_workers(&before, &mut None).unwrap_err().starts_with(RUNNING), "so would clearing the plan");
        // Sent again as it is, even marked pending: still the same step, with its conversation.
        let same = json!({ "steps": [
            { "text": "Model v2", "state": "pending", "id": "a", "files": ["./src//model/"] },
            { "text": "Screen", "state": "pending", "id": "b", "files": ["ui"] }
        ]});
        let after = send(same).unwrap();
        assert_eq!((after.steps[0].state, &after.steps[0].worker), (StepState::Active, &before.steps[0].worker));
        assert_eq!(after.steps[0].files, ["src/model"]);
        assert_eq!(wave(&after).iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["b"], "only b, beside a that still holds src/model");
        // Done frees the files.
        let done = json!({ "steps": [
            { "text": "Model", "state": "done", "id": "a", "evidence": "Model unit tests pass" },
            { "text": "Screen", "state": "pending", "id": "b", "files": ["src/model"] }
        ]});
        assert_eq!(wave(&send(done).unwrap()).len(), 1);
    }

    #[test]
    fn a_new_plan_never_inherits_the_conversation_of_a_finished_step_that_had_its_id() {
        let before = delegated(json!({ "steps": [
            { "text": "Model", "state": "done", "id": "s1", "files": ["src"], "evidence": "Model built" },
            { "text": "Screen", "state": "done", "id": "s2", "files": ["ui"], "evidence": "Screen built" }
        ]}));
        let list = json!({ "steps": [{ "text": "Something else", "state": "pending" }, { "text": "Screen", "state": "done" }] });
        let mut after = plan(Some(&before), &list, 2).unwrap();
        keep_workers(&before, &mut after).unwrap();
        let after = after.unwrap();
        assert_eq!((after.steps[0].state, after.steps[0].worker.as_ref()), (StepState::Pending, None));
        assert_eq!(can_start(&after, "s1"), Ok(()));
        assert_eq!(after.steps[1].worker, before.steps[1].worker, "the same finished step keeps its record");
        assert_eq!(after.steps[1].evidence.as_deref(), Some("Screen built"), "and keeps its stored evidence");
    }

    #[test]
    fn advance_makes_a_step_current_and_a_conversation_may_still_be_started_for_it() {
        let list = json!({ "steps": [
            { "text": "A", "state": "in_progress", "files": ["a"] },
            { "text": "B", "state": "pending", "files": ["b"] }
        ]});
        let p = plan(None, &list, 1).unwrap().unwrap();
        let p = plan(Some(&p), &json!({ "advance": true, "evidence": "Built a" }), 2).unwrap().unwrap();
        assert_eq!((p.steps[1].state, p.steps[1].worker.as_ref()), (StepState::Active, None));
        assert_eq!(can_start(&p, "s2"), Ok(()));
        assert_eq!(wave(&p).iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["s2"]);
        assert_eq!(can_start(&p, "s1"), Err("that step is already done"));
    }

    #[test]
    fn marking_a_step_done_requires_evidence_and_already_done_steps_keep_theirs() {
        let first_no_ev = refused(json!({ "steps": [{ "text": "Read the login page", "state": "done" }] }));
        assert!(
            first_no_ev.starts_with(NO_EVIDENCE)
                && first_no_ev.contains("s1")
                && first_no_ev.contains("Read the login page")
                && first_no_ev.contains("Marking a step done needs evidence: what you ran or looked at that shows it is done."),
            "{first_no_ev}"
        );
        let p = plan(
            None,
            &json!({ "steps": [
                { "text": "Read the login page", "state": "in_progress", "id": "read" },
                { "text": "Fix the redirect", "state": "pending", "id": "fix" }
            ]}),
            1,
        )
        .unwrap()
        .unwrap();
        for bad in [json!({ "advance": true }), json!({ "advance": true, "evidence": "   " })] {
            let err = plan(Some(&p), &bad, 2).unwrap_err();
            assert!(err.starts_with(NO_EVIDENCE) && err.contains("read"), "{err}");
        }
        let err = plan(
            Some(&p),
            &json!({ "steps": [
                { "text": "Read the login page", "state": "done", "id": "read" },
                { "text": "Fix the redirect", "state": "in_progress", "id": "fix" }
            ]}),
            2,
        )
        .unwrap_err();
        assert!(err.starts_with(NO_EVIDENCE) && err.contains("read"), "{err}");

        let long_ev = format!("  {}\nsecond line  ", "x".repeat(210));
        let p = plan(Some(&p), &json!({ "advance": true, "evidence": long_ev }), 2).unwrap().unwrap();
        let ev = p.steps[0].evidence.as_deref().unwrap();
        assert!(ev.ends_with('…') && !ev.contains('\n') && ev.chars().count() == EVIDENCE_CHARS, "{ev}");
        assert_eq!(p.steps[1].evidence, None);

        // Sending the list again may omit evidence on a step that was already done, and a newly done step still needs its own.
        let err = plan(
            Some(&p),
            &json!({ "steps": [
                { "text": "Read the login page", "state": "done", "id": "read" },
                { "text": "Fix the redirect", "state": "done", "id": "fix" }
            ]}),
            3,
        )
        .unwrap_err();
        assert!(err.starts_with(NO_EVIDENCE) && err.contains("fix"), "{err}");

        let both = plan(
            Some(&p),
            &json!({ "steps": [
                { "text": "Read the login page", "state": "done", "id": "read" },
                { "text": "Fix the redirect", "state": "done", "id": "fix", "evidence": "Ran redirect check." }
            ]}),
            4,
        )
        .unwrap()
        .unwrap();
        assert!(
            plan(Some(&both), &json!({ "steps": [{ "text": "Publish", "state": "done", "id": "read" }] }), 5)
                .unwrap_err()
                .starts_with(NO_EVIDENCE)
        );
        assert_eq!(both.steps[0].evidence, p.steps[0].evidence, "stored evidence is kept when omitted");
        assert_eq!(both.steps[1].evidence.as_deref(), Some("Ran redirect check."));
    }

    #[test]
    fn a_name_that_differs_only_in_case_beyond_ascii_is_the_same_file() {
        assert!(overlap(&["src/État.rs".into()], &["src/état.rs".into()]));
        assert!(overlap(&["Données".into()], &["données/x.rs".into()]));
        assert!(!overlap(&["src/état.rs".into()], &["src/etat.rs".into()]));
    }

    #[test]
    fn two_names_of_one_place_are_kept_as_one_and_overlap() {
        let list = json!({ "steps": [
            { "text": "A", "state": "pending", "files": ["src/db"] },
            { "text": "B", "state": "pending", "files": ["src/./db//model.rs", ".\\src\\db\\.\\"] }
        ]});
        let p = plan(None, &list, 1).unwrap().unwrap();
        assert_eq!(p.steps[1].files, ["src/db/model.rs", "src/db"]);
        assert_eq!(wave(&p).iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), ["s1"], "b shares a's folder");
        let saved = vec!["src/./DB//x".to_string()];
        assert!(overlap(&saved, &["src/db/x".into()]) && overlap(&["src/É.rs".into()], &["SRC/é.rs".into()]));
        for bad in ["/src", "//server/share", "C:/x", "./../x", "src/../../x", ".", "./", "//"] {
            assert!(path_of(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn linked_conversations_reserve_files_and_cannot_be_dropped() {
        let before = plan(
            None,
            &json!({"steps": [
                {"text": "Model", "state": "in_progress", "files": ["src"], "conversation": "child"},
                {"text": "Test", "state": "pending", "files": ["src/test"]}
            ]}),
            1,
        )
        .unwrap()
        .unwrap();
        assert!(can_start(&before, "s1").is_err());
        assert!(can_start(&before, "s2").is_err());
        assert!(wave(&before).is_empty());
        assert!(keep_workers(&before, &mut None).is_err());
        let mut changed = before.clone();
        changed.steps[0].files = vec!["other".into()];
        assert!(keep_workers(&before, &mut Some(changed)).is_err());
        let mut overlap = before.clone();
        overlap.steps[1].conversation = Some("other".into());
        assert!(check_linked(&overlap).is_err());
    }

    #[test]
    fn the_plan_tool_offers_the_new_fields_and_the_lead_is_asked_for_them() {
        let schema = plan_schema();
        let props = &schema["properties"]["steps"]["items"]["properties"];
        assert!(props["id"].is_object() && props["files"]["maxItems"] == MAX_FILES && props["waits"]["type"] == "array");
        assert!(props["evidence"]["type"] == "string" && schema["properties"]["evidence"]["type"] == "string");
        assert!(PLAN_DESCRIPTION.contains("evidence"));
        let team = crate::guide::skill_body("team-work");
        assert!(crate::persona::LEADS.contains("team-work guide") && team.contains("(files)") && team.contains("(waits)"));
    }

    #[test]
    fn the_first_sentence_of_a_recap_ends_at_its_first_stop() {
        assert_eq!(first_sentence("The page works again. It was not seen on a phone."), "The page works again.");
        assert_eq!(first_sentence("Version 1.2 is out"), "Version 1.2 is out");
        assert_eq!(first_sentence("Pronto! Falta ver no celular."), "Pronto!");
    }

    #[test]
    fn plan_step_check_is_parsed_and_preserved_across_updates_and_advance() {
        let first = plan(
            None,
            &json!({
                "steps": [
                    { "id": "s1", "text": "Fix parser", "state": "in_progress", "check": "cargo test parser" },
                    { "id": "s2", "text": "Lint", "state": "pending", "check": "npm run lint" }
                ]
            }),
            1,
        )
        .unwrap()
        .unwrap();
        assert_eq!(first.steps[0].check.as_deref(), Some("cargo test parser"));
        assert_eq!(first.steps[1].check.as_deref(), Some("npm run lint"));

        // Marking the step done without repeating `check` preserves its executable check requirement.
        let updated = plan(
            Some(&first),
            &json!({
                "steps": [
                    { "id": "s1", "text": "Fix parser", "state": "done", "evidence": "cargo test parser" },
                    { "id": "s2", "text": "Lint", "state": "in_progress" }
                ]
            }),
            2,
        )
        .unwrap()
        .unwrap();
        assert_eq!(updated.steps[0].check.as_deref(), Some("cargo test parser"));
        assert_eq!(updated.steps[1].check.as_deref(), Some("npm run lint"));

        let advanced = plan(Some(&updated), &json!({ "advance": true, "evidence": "npm run lint" }), 3).unwrap().unwrap();
        assert_eq!(advanced.steps[1].state, StepState::Done);
        assert_eq!(advanced.steps[1].check.as_deref(), Some("npm run lint"));
    }
}

#[cfg(test)]
mod contract_tests {
    use crate::{model::Plan, progress};
    use serde_json::json;

    #[test]
    fn contract_is_bounded_saved_and_replaced_with_the_plan() {
        let steps = json!([{ "text": "Build", "state": "in_progress" }]);
        let long = "é".repeat(400);
        let first = progress::plan(
            None,
            &json!({ "steps": steps, "contract": {
                "extends": long, "proof": "Run checks", "target": "Under 1 second"
            }}),
            1,
        )
        .unwrap()
        .unwrap();
        let contract = first.contract.as_ref().unwrap();
        assert_eq!(contract.extends.as_ref().unwrap().chars().count(), 300);
        assert_eq!(contract.proof.as_deref(), Some("Run checks"));
        let saved = serde_json::to_string(&first).unwrap();
        assert_eq!(serde_json::from_str::<Plan>(&saved).unwrap(), first);
        let advanced = progress::plan(Some(&first), &json!({ "advance": true, "evidence": "Checked" }), 2).unwrap().unwrap();
        assert_eq!(advanced.contract, first.contract);
        let replaced = progress::plan(
            Some(&advanced),
            &json!({ "steps": steps, "contract": {
                "new_because": "No existing feature fits", "proof": "Inspect it"
            }}),
            3,
        )
        .unwrap()
        .unwrap();
        assert_eq!(replaced.contract.unwrap().new_because.as_deref(), Some("No existing feature fits"));
        let without = progress::plan(Some(&first), &json!({ "steps": steps }), 4).unwrap().unwrap();
        assert!(without.contract.is_none());
        let old = serde_json::json!({ "steps": [], "at": 1 });
        let loaded: Plan = serde_json::from_value(old.clone()).unwrap();
        assert!(loaded.contract.is_none());
        assert_eq!(serde_json::to_value(loaded).unwrap(), old);
    }
}
