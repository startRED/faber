//! "Keep going" (R199): the person tells a project conversation to go on while they are away, and each time a turn ends
//! Faber sends the next one by itself (`by_itself.rs`), until the whole request is done and checked, the agent needs the
//! person, only an AI billed per use is left, or the cap of turns is reached. Then it stops and says why on the reply, and
//! the tray tells the person (R92). Nothing else stops it. Quota never does: when the AI it runs on is out it moves to
//! another one, picked by hand or not, and only when every AI is out it waits for the first reset (or looks again after a
//! while when no reset is known), which the running list shows. An error passes after a longer rest each time, a turn that
//! only waited rests before the next (until its background command ends, when it has one), and a question nobody answered
//! gets its first choice. It survives a restart of Faber.
//! It reacts to the end of a turn, to quota readings and to its own timers, and never polls.

use super::*;
use crate::budget::{Reach, Why};
pub(super) use crate::conversation_state::{asks, progress_line, unanswered_question};
use crate::model::{AutoAnswer, Away, KeepCommandLimit, KeepGoing, KeepWait, Wake};

/// What the agent is told at each turn Faber sends. It is for the model, so it is English like every prompt of the engine;
/// the person sees `wake.keepGoing` in their language instead. It names no project's own tools: the project's
/// instructions say where its task list is.
pub const CONTINUE: &str = "The person is away and asked you to keep going on your own until their whole request is done. \
Continue with the next item of your plan, or take the next task from the project's task list as its instructions describe, do it, \
and check it the way the project says. When the task you take next has nothing to do with what this conversation did so far, start it on a fresh context with your conversation tool's clear, when you have it. Do not stop to propose work or to ask for a go-ahead: decide what is yours to decide. \
Waiting on CI, a queue, a build, a monitor or a review is never a reason to stop: do the next item meanwhile. When nothing else can be done until it ends, say in one line what you wait for \
and end your turn without checking it again: Faber sends your next turn when a background command of yours ends, and after a few minutes otherwise. \
Stop only when the whole request is done and verified, or when only the person can decide something; in that case ask it with your \
question tool when you have one, and say exactly what you need. When the whole request is done and verified, end your closing message with the <|faber-wrap-up|> JSON block, outcome done, and say what you checked.";

/// The line the agent ended its reply with when nothing was left, before the closing box's `done` (task 017). Still read for a
/// release, so a run under way stops, and always taken off the answer.
pub const STOP: &str = "[keep going: stop]";

/// At most this many turns that did real work Faber sends by itself before it stops and lets the person look. A turn that
/// only waited (a quick answer with no tool) does not count.
pub const MAX_TURNS: u32 = 200;

/// Failures in a row (an error, or no AI Faber can reach) before it stops.
pub const MAX_FAILED: u32 = 6;

/// The longest it waits for a reset it knows (a week and a day), so a reset it reads wrongly never holds it forever.
pub const MAX_WAIT_SECS: f64 = 8.0 * 24.0 * 3600.0;

/// Without a known reset (or one past `MAX_WAIT_SECS`) it looks again this often. A quota reading that shows room wakes it
/// sooner (`keep_going_recheck`).
pub const RETRY_SECS: f64 = 600.0;

/// Moves to another AI inside one turn.
pub const MAX_MOVES: u8 = 4;

/// How long it rests after the first, second and later failures in a row.
const BACKOFF: [f64; 3] = [60.0, 300.0, 900.0];
/// Faber was busy with an update and could not start the turn.
const BUSY_RETRY: f64 = 30.0;
/// After Faber opens, the accounts need a moment to be read before the work goes on.
const START_WAIT: f64 = 20.0;
/// A question nobody answered in this time gets its first choice.
const QUESTION_WAIT: f64 = 600.0;
/// The person counts as away once it has run this long (milliseconds).
const AWAY_MS: u64 = 30 * 60 * 1000;
/// A turn shorter than this that changed no file did not work, it only waited or looked.
const QUICK_MS: u64 = 60_000;
/// The longest it waits for a background command of the conversation before it looks again; the command's end wakes it sooner.
const COMMAND_WAIT: f64 = 900.0;
/// After that command ended, Faber sends the next turn this much later.
pub(super) const COMMAND_GRACE: f64 = 2.0;
/// The same for Claude Code, which tells its agent itself: that turn joins the conversation (`own_turn`) and takes this wait
/// off. Faber's own turn is only the net under it, far enough away that the two do not cross in practice: a turn of
/// Faber's sent while the CLI was starting its own would take the CLI's answer as its reply and then run a second time.
/// Nothing in the driver rules that out for a CLI that takes longer than this to start.
pub(super) const COMMAND_OWN: f64 = 120.0;
/// Errors that do not mend by waiting: one that comes twice in a row ends it.
const PERMANENT: [&str; 6] =
    ["error.notConnected", "error.noSubscription", "error.workingFolder", "error.projectGone", "error.conversationGone", "error.keepGoing"];
/// What the door says when an account is not read yet: a rest like a failure, never shown.
const UNKNOWN: &str = "reason.keepGoing.unknown";

/// What follows the end of a turn that finished while "keep going" is on.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Next {
    Continue,
    /// Send the next turn after `secs` (one of Faber's own waits, `why` for the screen).
    Wait {
        secs: f64,
        why: &'static str,
    },
    /// Stops, or waits for quota when the reason is the quota's (`wait_for_room`).
    Halt(&'static str),
}

/// The end of one turn that finished, as the decision reads it.
#[derive(Debug, Clone, Copy)]
pub struct Ended {
    /// A question the agent asked the person was still unanswered at the end of the turn.
    pub asked: bool,
    /// The reply ended with [`STOP`], or its closing box says the whole request is done.
    pub said_stop: bool,
    /// The reply's closing box asks the person something, with buttons Faber can answer for them.
    pub boxed: bool,
    /// The turn only waited: under a minute and nothing changed, with no tool at all, a command of its own still running in
    /// the background, or for the second time in a row.
    pub idle: bool,
    /// A background command of the conversation still runs: its end is what the turn waits for.
    pub command: bool,
}

/// How long it rests after `n` failures in a row.
pub fn backoff(n: u32) -> f64 {
    BACKOFF[(n.max(1) as usize - 1).min(BACKOFF.len() - 1)]
}

/// How long a turn that only waited rests before the next: two minutes, up to five when it keeps happening.
pub fn rest(kg: &KeepGoing) -> f64 {
    120.0 + 60.0 * f64::from(kg.idle.min(3))
}

/// What follows a failure: a longer rest each time, then the end after [`MAX_FAILED`] in a row, or at once when an error that
/// waiting cannot mend comes twice.
pub fn failure(kg: &KeepGoing, error: &str) -> Next {
    let n = kg.failed + 1;
    if n >= MAX_FAILED || (PERMANENT.contains(&error) && kg.last_error.as_deref() == Some(error)) {
        return Next::Halt("reason.keepGoing.failed");
    }
    Next::Wait { secs: backoff(n), why: "retry" }
}

/// The decision after a turn that finished, without the engine: `room` is the door of the AI that answers next (`Err` holds
/// the reason it says). `kg.work` already counts the turn that ended.
pub fn next(kg: &KeepGoing, ended: Ended, room: Result<(), &'static str>) -> Next {
    if ended.asked {
        return Next::Halt("reason.keepGoing.asked");
    }
    if ended.said_stop {
        return Next::Halt("reason.keepGoing.done");
    }
    if kg.work >= MAX_TURNS {
        return Next::Halt("reason.keepGoing.cap");
    }
    // The closing box's question waits for the person like a question card, then gets its first button.
    if ended.boxed {
        return Next::Wait { secs: QUESTION_WAIT, why: "question" };
    }
    if let Err(why) = room {
        return Next::Halt(why);
    }
    if ended.idle && ended.command {
        return Next::Wait { secs: COMMAND_WAIT, why: "command" };
    }
    if ended.idle {
        return Next::Wait { secs: rest(kg), why: "rest" };
    }
    Next::Continue
}

/// Where the answer ends once [`STOP`] is taken off, when it ends with it, whatever its case and the marks a model puts
/// around a line (quotes, bold, a final full stop). Marks are taken only from the line of the stop: the answer before it
/// keeps every character.
pub fn stop_at(text: &str) -> Option<usize> {
    let mark = |c: char| matches!(c, '`' | '*' | '_' | '"' | '\'');
    let end = text.trim_end_matches(|c: char| c.is_whitespace() || mark(c) || c == '.').len();
    let start = end.checked_sub(STOP.len())?;
    text.get(start..end)?.eq_ignore_ascii_case(STOP).then_some(())?;
    let line = text[..start].rfind('\n').map_or(0, |n| n + 1);
    let cut = if text[line..start].chars().all(|c| c.is_whitespace() || mark(c)) { line } else { start };
    Some(text[..cut].trim_end().len())
}

/// Takes every [`STOP`] out of a reply, since it is a signal for Faber and never words for the person (task 015): a line that
/// holds only it (with the marks a model puts around a line) wherever it is, such as before the answer to a hook, and one at
/// the very end of the last line. `positions` are offsets into the text in UTF-16 units (the reply's `activity_end` and
/// `text_breaks`, where its steps and thinking sit); each one after a cut moves back with it. True when there was one.
pub fn strip_stop(text: &mut String, positions: &mut [&mut usize]) -> bool {
    let mark = |c: char| matches!(c, '`' | '*' | '_' | '"' | '\'');
    let bare = |line: &str| line.trim().trim_matches(|c: char| mark(c) || c == '.').trim().eq_ignore_ascii_case(STOP);
    let units = |s: &str| s.encode_utf16().count();
    // Each cut as (start, end) in bytes, in order.
    let mut cuts = Vec::new();
    let mut at = 0;
    for line in text.split_inclusive('\n') {
        if bare(line) {
            cuts.push((at, at + line.len()));
        }
        at += line.len();
    }
    let mut kept = String::with_capacity(text.len());
    let mut from = 0;
    for &(start, end) in &cuts {
        kept.push_str(&text[from..start]);
        from = end;
    }
    kept.push_str(&text[from..]);
    if let Some(end) = stop_at(&kept) {
        cuts.push((usize::MAX, usize::MAX));
        kept.truncate(end);
    }
    if cuts.is_empty() {
        return false;
    }
    // Positions move back by the UTF-16 length of every whole-line cut before them; none passes the end.
    let line_cuts: Vec<(usize, usize)> =
        cuts.iter().filter(|c| c.0 != usize::MAX).map(|&(start, end)| (units(&text[..start]), units(&text[start..end]))).collect();
    let trimmed = kept.trim_end().len();
    kept.truncate(trimmed);
    let len = units(&kept);
    for p in positions.iter_mut() {
        let shift: usize = line_cuts.iter().filter(|(start, _)| *start < **p).map(|(start, n)| (**p - start).min(*n)).sum();
        **p = (**p - shift).min(len);
    }
    *text = kept;
    true
}

/// What it did since it was turned on, once that was long enough for the person to be away.
fn away_of(kg: &KeepGoing) -> Option<Away> {
    let ms = now().saturating_sub(kg.since);
    (kg.since > 0 && ms >= AWAY_MS).then_some(Away {
        minutes: (ms / 60_000) as u32,
        turns: kg.work,
        switches: kg.switches,
        answered: kg.answered,
    })
}

/// A reply to Keep going's own prompt that ended well with no words, no steps and no closing box.
fn empty_keep_going_reply(c: &Conversation, at: usize) -> bool {
    let Some(u) = at.checked_sub(1).and_then(|i| c.messages.get(i)) else { return false };
    let Some(m) = c.messages.get(at) else { return false };
    u.role == Role::User
        && u.wake.as_ref().is_some_and(|w| matches!(w.why.as_str(), "wake.keepGoing" | "wake.stuck"))
        && m.role == Role::Assistant
        && m.status == Some(Status::Done)
        && m.text.trim().is_empty()
        && m.tools.iter().flatten().next().is_none()
        && m.wrap_up.is_none()
}

/// The first choice of every question of an `AskUserQuestion` call, the way the screen answers it (each question's text to the
/// label picked), and what to write on the reply. None when a question has no choices: only the person can answer that one.
pub(super) fn first_choices(input: &serde_json::Value) -> Option<(serde_json::Value, Vec<AutoAnswer>)> {
    let mut answers = serde_json::Map::new();
    let mut chosen = vec![];
    for q in input.get("questions")?.as_array()? {
        let question = q.get("question")?.as_str()?.to_string();
        let labels: Vec<String> = q
            .get("options")?
            .as_array()?
            .iter()
            .filter_map(|o| o.get("label").and_then(|l| l.as_str()).or_else(|| o.as_str()).map(str::to_string))
            .collect();
        let (label, others) = labels.split_first()?;
        answers.insert(question.clone(), serde_json::Value::String(label.clone()));
        chosen.push(AutoAnswer { question, answer: label.clone(), others: others.to_vec() });
    }
    (!chosen.is_empty()).then_some((serde_json::Value::Object(answers), chosen))
}

impl Engine {
    /// Turns "keep going" on or off in a project conversation. Turned on while the last reply has ended (done, failed or
    /// stopped), the next turn starts now; turned off, nothing more is sent (a turn that runs goes on until it ends or the person stops it).
    pub fn keep_going(&self, id: &str, on: bool) -> Result<(), String> {
        self.with(|c| c.set_keep_going(id, on))
    }
}

impl Core {
    pub(super) fn set_keep_going(&mut self, id: &str, on: bool) -> Result<(), String> {
        let c = self.load(id).ok_or("error.conversationGone")?;
        if on && c.area != Area::Project {
            return Err("error.keepGoing".into());
        }
        if on == c.keep_going.is_some() {
            return Ok(());
        }
        if on && let Some(intent) = c.codex_goal_intent.as_mut() {
            intent.hold = false;
        }
        c.keep_going = on.then(|| KeepGoing { since: now(), ..KeepGoing::default() });
        drop_own_turns(c);
        // A pending compaction owns the continuation until it ends.
        let idle_reply = c
            .messages
            .last()
            .filter(|m| m.role == Role::Assistant && m.status != Some(Status::Streaming) && !c.compacting)
            .map(|m| m.id.clone());
        // A question that already waits is answered for the person if they do not come back in time.
        let waiting: Vec<(String, String)> = c
            .messages
            .last()
            .filter(|m| m.status == Some(Status::Streaming))
            .map(|m| {
                let cards = m.permissions.iter().flatten().filter(|p| p.tool == "AskUserQuestion");
                cards.map(|p| (m.id.clone(), p.request_id.clone())).collect()
            })
            .unwrap_or_default();
        if on {
            self.command_waits.remove(id);
        }
        self.save(id);
        self.emit_queue(id);
        self.list_changed();
        self.refresh_running();
        for (turn, request) in waiting.into_iter().filter(|_| on) {
            self.watch_question(id, &turn, &request);
        }
        if on
            && let Some(reply) = idle_reply
            && !self.live.get(id).is_some_and(|l| l.turn.is_some())
        {
            self.go_on(id, &reply);
        }
        // Turned off between two turns of a list, a conversation an agent started has ended: its parent hears now.
        if !on {
            self.turn_ended(id);
        }
        Ok(())
    }

    /// Tells the newest reply what keep going did while the person was away (once it has run for half an hour); an older
    /// reply loses it, so the screen shows one summary, at the top of the newest.
    pub(super) fn note_away(&mut self, conv: &str, reply_id: &str) {
        let Some(c) = self.convs.get_mut(conv) else { return };
        let away = c.keep_going.as_ref().and_then(away_of);
        for old in set_away(c, reply_id, away) {
            self.push(conv, Some(&old), true);
        }
    }

    /// The person stopped the conversation: nothing more goes out by itself.
    pub(super) fn keep_going_off(&mut self, id: &str) {
        let mut cleared = vec![];
        let was_on = self.convs.get(id).is_some_and(|c| c.keep_going.is_some());
        if let Some(c) = self.convs.get_mut(id)
            && c.keep_going.is_some()
        {
            // What it did while the person was away is told on its last reply even when they stop it.
            let away = c.keep_going.as_ref().and_then(away_of);
            if let Some(last) = c.messages.iter().rev().find(|m| m.role == Role::Assistant).map(|m| m.id.clone()) {
                cleared = set_away(c, &last, away);
                cleared.push(last);
            }
            c.keep_going = None;
            drop_own_turns(c);
            self.save(id);
            self.emit_queue(id);
            self.list_changed();
            self.refresh_running();
        }
        for reply in cleared {
            self.push(id, Some(&reply), true);
        }
        // A conversation an agent started reports once, when its list ends, not at every turn of it.
        if was_on {
            self.turn_ended(id);
        }
    }

    /// Faber just opened: each conversation "keep going" was on in goes on after a short wait for the accounts to be read.
    /// Whatever it waited for before (a reset, a rest) is looked at again then, by the same door as any other turn.
    pub(super) fn resume_keep_going(&mut self, ids: Vec<String>) {
        // A rest it was in goes on for what is left of it; the start wait is only the least.
        let (start, now) = (START_WAIT * self.keep_pace, self.secs());
        for id in ids {
            let Some(c) = self.load(&id) else { continue };
            if c.keep_going.is_none() {
                continue;
            }
            let Some(reply) = c.messages.iter().rev().find(|m| m.role == Role::Assistant).map(|m| m.id.clone()) else {
                c.keep_going = None;
                self.save(&id);
                continue;
            };
            // Its members' reports wake it (`restore_parent_reports`), not a timer: a start wait armed here was never
            // taken off, and its row said "starting again" for six hours (the owner's project, 2026-11-11).
            if c.waiting_on.is_some() {
                if c.keep_going.as_mut().is_some_and(|kg| kg.waiting.take().is_some()) {
                    self.save(&id);
                }
                continue;
            }
            // A command it waited for ended with the Faber that ran it.
            let saved = c.keep_going.as_ref().and_then(|k| k.waiting.clone()).filter(|w| w.why != "command");
            match saved {
                Some(w) if w.until - now > start => self.arm(&id, &reply, w.until - now, static_why(&w.why)),
                _ => self.arm(&id, &reply, start, "start"),
            }
        }
        self.list_changed();
    }

    /// The end of a turn (`finish`), before a message the person queued goes out: the reply is read now (the stop line
    /// leaves it, a failure counts) and what follows is decided, so a turn of the person's in between never hides it. What
    /// comes back is the reply to go on from, once the queue went out (`keep_going_after`).
    pub(super) fn keep_going_ended(&mut self, conv: &str, turn_id: Option<&str>) -> Option<String> {
        let reply_id = turn_id?;
        let command = self.background.running_in(conv);
        let c = self.convs.get_mut(conv)?;
        let m = c.messages.last_mut().filter(|m| m.id == reply_id && m.role == Role::Assistant)?;
        // The stop line leaves every reply, Keep going on or off: an agent told about it once may write it again later.
        let stripped = {
            let mut end = m.activity_end.unwrap_or(0);
            let had_breaks = m.text_breaks.is_some();
            let mut breaks = m.text_breaks.take().unwrap_or_default();
            // Where each step and each piece of thinking sits among the words moves back with the cut too.
            let mut positions: Vec<&mut usize> = std::iter::once(&mut end)
                .chain(breaks.iter_mut())
                .chain(m.tools.iter_mut().flatten().filter_map(|t| t.at.as_mut()))
                .chain(m.thinking_marks.iter_mut().map(|mark| &mut mark.at))
                .collect();
            let found = strip_stop(&mut m.text, &mut positions);
            if m.activity_end.is_some() {
                m.activity_end = Some(end);
            }
            let len = m.text.encode_utf16().count();
            breaks.retain(|b| *b < len);
            m.text_breaks = had_breaks.then_some(breaks);
            found
        };
        // `finish` saves and sends the reply either way.
        if m.permissions.iter().flatten().any(|p| p.tool == "ExitPlanMode") {
            return None;
        }
        c.keep_going.as_ref()?;
        if c.waiting_on.is_some() {
            return None;
        }
        let last_idx = c.messages.len().saturating_sub(1);
        // The CLI's own turn after a background command ended brings news: what follows it goes out at once.
        let news = last_idx > 0 && c.messages[last_idx - 1].wake.as_ref().is_some_and(|w| w.why == "wake.commandDone");
        let silent_twice = last_idx >= 3 && empty_keep_going_reply(c, last_idx) && empty_keep_going_reply(c, last_idx - 2);
        let halt_id = if silent_twice {
            (0..=last_idx)
                .rev()
                .find(|&i| c.messages[i].role == Role::Assistant && !empty_keep_going_reply(c, i))
                .map(|i| c.messages[i].id.clone())
                .unwrap_or_else(|| reply_id.to_string())
        } else {
            reply_id.to_string()
        };
        let m = c.messages.last_mut()?;
        if silent_twice {
            m.halt = Some("reason.keepGoing.silent".into());
        }
        let ok = m.status == Some(Status::Done);
        let error = m.error.clone().unwrap_or_else(|| "error.turnFailed".into());
        let asked = ok && unanswered_question(m);
        let proof_refused = ok && m.conclusion_error.as_deref().is_some_and(|e| e.starts_with(crate::proof::REFUSED));
        let proof_failed = ok && m.wrap_up.as_ref().and_then(|w| w.proof.as_ref()).is_some_and(|p| p.labelled);
        let done_box = m.wrap_up.as_ref().is_some_and(|w| w.done);
        let boxed = ok && m.wrap_up.as_ref().is_some_and(asks);
        let said_stop = ok && !proof_refused && (stripped || done_box);
        // A quick turn that changed no file only waited or looked ("still compiling"). Any tool call used to count as work,
        // so an agent that checked a build was sent its next turn at once: 880 such turns in four days of the owner's projects.
        let silent = m.tools.iter().flatten().next().is_none();
        let changed = m.tools.iter().flatten().any(|t| !t.declined && t.ok != Some(false) && !crate::nudge::edited(t).is_empty());
        let waited = ok && !news && !changed && !proof_refused && now().saturating_sub(m.at) < QUICK_MS;
        let kg = c.keep_going.as_mut()?;
        // A reply `fail_reply` already failed (and decided on) is not decided on twice.
        if !ok && kg.failed_on.as_deref() == Some(reply_id) {
            return None;
        }
        // A turn ended: whatever wait was set before it is over, and this end decides again.
        kg.wait_until = None;
        kg.waiting = None;
        kg.moves = 0;
        if !ok {
            self.trouble(conv, reply_id, &error);
            return None;
        }
        kg.idle = if waited { kg.idle + 1 } else { 0 };
        // One quick look is work like any other. With no tool at all, a command of its own still running, or for the second
        // time in a row, it is a wait, and a wait does not count toward the cap.
        let idle = waited && (silent || command || kg.idle >= 2);
        if !idle {
            kg.work += 1;
        }
        let before = kg.clone();
        self.note_away(conv, &halt_id);
        let decision = if silent_twice {
            Next::Halt("reason.keepGoing.silent")
        } else if proof_failed {
            Next::Halt("reason.keepGoing.checks")
        } else {
            next(&before, Ended { asked, said_stop, boxed, idle, command }, self.room_next(conv))
        };
        if let Some(kg) = self.convs.get_mut(conv).and_then(|c| c.keep_going.as_mut()) {
            kg.failed = 0;
            kg.last_error = None;
        }
        match decision {
            Next::Continue => Some(reply_id.to_string()),
            Next::Halt(why) => {
                self.wait_for_room(conv, &halt_id, why);
                None
            }
            Next::Wait { secs, why } => {
                self.arm(conv, reply_id, secs * self.keep_pace, why);
                None
            }
        }
    }

    /// After the queue went out. While a turn of the person's runs or is being routed, the end of it decides again. A
    /// message still waiting after a failure is the next turn once Keep going's backoff ends; without Keep going only
    /// wakes drain after Error. With an empty queue Faber sends its own next turn.
    pub(super) fn keep_going_after(&mut self, conv: &str, reply_id: Option<String>) {
        let Some(reply_id) = reply_id else { return };
        let Some(c) = self.convs.get_mut(conv).filter(|c| c.keep_going.is_some() && c.waiting_on.is_none()) else { return };
        let busy = self.live.get(conv).is_some_and(|l| l.turn.is_some())
            || c.messages.last().is_some_and(|m| {
                m.status == Some(Status::Streaming)
                    || m.checks.as_ref().is_some_and(|k| k.state == ChecksState::Running)
                    || m.permissions.iter().flatten().any(|p| p.tool == "ExitPlanMode")
            });
        if busy {
            return;
        }
        if c.queued.is_empty() {
            return self.send_next(conv, &reply_id);
        }
        let Some(next) = c.queued.iter().position(|q| !wait::needs_send(q)) else { return };
        if wait::permission_holds_return(c, &c.queued[next]) {
            return;
        }
        if let Some(kg) = c.keep_going.as_mut() {
            kg.moves = 0;
            kg.failed_on = None;
        }
        let waiting = c.queued.remove(next);
        self.save(conv);
        let sent = self.dispatch_queued(conv, waiting);
        self.emit_queue(conv);
        // A refusal with a reply fails it (`fail_reply`), which decides what follows; one before any reply (the message waits
        // in the queue again) is handled here.
        if let Err(error) = sent
            && !self.reported(conv, &error)
        {
            self.trouble(conv, &reply_id, &error);
            // The halt dropped Faber's own turns; what the person queued behind the one the cap refused goes out now.
            if error == super::goals::CAP {
                self.drain(conv);
            }
        }
    }

    /// A reply that ended without `finish` (`fail_reply`: out of quota, a move that failed, a turn that could not start):
    /// nothing will end it again, so what follows is decided here.
    pub(super) fn keep_going_failed(&mut self, conv: &str, reply_id: &str, error: &str) {
        if self.convs.get(conv).is_some_and(|c| c.keep_going.is_some()) {
            self.trouble(conv, reply_id, error);
        }
    }

    /// Whether the last reply failed with this error already, and `fail_reply` decided what follows.
    fn reported(&self, conv: &str, error: &str) -> bool {
        self.convs
            .get(conv)
            .and_then(|c| c.messages.last())
            .is_some_and(|m| m.role == Role::Assistant && m.status == Some(Status::Error) && m.error.as_deref() == Some(error))
    }

    /// A turn could not be sent or ended in an error. A busy Faber tries again soon; quota or billing is a question of which
    /// AI can answer; anything else waits longer each time and ends after [`MAX_FAILED`] in a row.
    pub(super) fn trouble(&mut self, conv: &str, reply_id: &str, error: &str) {
        match error {
            "error.update.activeOperations" => self.arm(conv, reply_id, BUSY_RETRY * self.keep_pace, "busy"),
            "error.quotaOut" | "error.quotaWait" => self.wait_for_room(conv, reply_id, "reason.keepGoing.quota"),
            "error.billedPerUse" => self.wait_for_room(conv, reply_id, "reason.keepGoing.billed"),
            // A goal's fix with the project's day out of money (`goals.rs`): it stops here, with no retry.
            "reason.goal.cap" => self.halt(conv, reply_id, "reason.goal.cap"),
            _ => self.fail_wait(conv, reply_id, error),
        }
    }

    /// A failure that waits and tries again, or ends it. A reply counts once, however many ways report it.
    fn fail_wait(&mut self, conv: &str, reply_id: &str, error: &str) {
        let Some(kg) = self.convs.get_mut(conv).and_then(|c| c.keep_going.as_mut()) else { return };
        if kg.failed_on.as_deref() == Some(reply_id) {
            return;
        }
        let next = failure(kg, error);
        kg.failed += 1;
        kg.last_error = Some(error.to_string());
        kg.failed_on = Some(reply_id.to_string());
        match next {
            Next::Wait { secs, why } => self.arm(conv, reply_id, secs * self.keep_pace, why),
            _ => self.halt(conv, reply_id, "reason.keepGoing.failed"),
        }
    }

    /// Turned on after a reply that ended (done, failed or stopped), or a wait that ended: only a lack of room can hold it
    /// back, and a message the person left goes first. A rest that has not ended yet holds it.
    pub(super) fn go_on(&mut self, conv: &str, reply_id: &str) {
        let Some(c) = self.convs.get(conv) else { return };
        if !c.queued.is_empty() && c.messages.last().is_some_and(|m| m.error.as_deref() == Some(silence::SHARED_DELIVERY_UNKNOWN)) {
            self.halt(conv, reply_id, silence::KEEP_GOING_DELIVERY_UNKNOWN);
            return;
        }
        if c.waiting_on.is_some()
            || c.keep_going.as_ref().is_some_and(|k| k.waiting.is_some())
            || c.messages.last().is_some_and(|m| m.permissions.iter().flatten().any(|p| p.tool == "ExitPlanMode"))
        {
            return;
        }
        // A closing box that asks the person something gets its ten minutes first, however Faber came here (the end of the
        // turn or Keep going turned on).
        let boxed =
            c.messages.iter().rev().find(|m| m.role == Role::Assistant).filter(|m| m.id == reply_id).and_then(|m| m.wrap_up.as_ref());
        if boxed.is_some_and(asks) && c.keep_going.as_ref().is_some_and(|k| k.asked_on.as_deref() != Some(reply_id)) {
            self.arm(conv, reply_id, QUESTION_WAIT * self.keep_pace, "question");
            return;
        }
        match self.room_next(conv) {
            Ok(()) => {
                if let Some(kg) = self.convs.get_mut(conv).and_then(|c| c.keep_going.as_mut())
                    && kg.wait_until.take().is_some()
                {
                    self.save(conv);
                    self.refresh_running();
                }
                self.keep_going_after(conv, Some(reply_id.into()))
            }
            Err(why) => self.wait_for_room(conv, reply_id, why),
        }
    }

    pub(super) fn send_next(&mut self, conv: &str, reply_id: &str) {
        // A large context is compacted first; its end comes back here (`compact.rs`).
        if self.compact_at_boundary(conv, reply_id) {
            return;
        }
        let proof_repair = self
            .convs
            .get(conv)
            .and_then(|c| c.messages.iter().rev().find(|m| m.role == Role::Assistant && m.id == reply_id))
            .and_then(|m| m.conclusion_error.as_deref())
            .filter(|e| e.starts_with(crate::proof::REFUSED))
            .map(|e| {
                let reason: String = e.chars().take(2000).collect();
                format!(
                    "Faber sends this, not the person: your previous done conclusion was rejected.\n{reason}\n\nRun any missing or failing check separately after your last edit until it exits 0. End with the <|faber-wrap-up|> JSON block."
                )
            });
        let (mut text, warning, wake) = if let Some(repair) = proof_repair {
            (repair, None, Wake::of("wake.conclusion"))
        } else {
            let (warning, wake) = match self.dry_gate(conv) {
                dry_run::Gate::Go => (None, Wake::of("wake.keepGoing")),
                dry_run::Gate::Ask(t) => (Some(t), Wake::of("wake.stuck")),
                dry_run::Gate::Halt => {
                    self.halt(conv, reply_id, "reason.keepGoing.stuck");
                    return;
                }
            };
            (CONTINUE.to_string(), warning, wake)
        };
        let mut chosen = None;
        if let Some(c) = self.convs.get_mut(conv) {
            chosen = c
                .messages
                .iter_mut()
                .rev()
                .find(|m| m.role == Role::Assistant)
                .filter(|m| m.id == reply_id)
                .and_then(|m| m.wrap_up.as_mut())
                .filter(|w| asks(w))
                .and_then(|w| {
                    w.answered = w.actions.first().cloned();
                    w.answered.clone()
                });
            if let Some(kg) = c.keep_going.as_mut() {
                kg.turns += 1;
                kg.moves = 0;
                kg.failed_on = None;
                if let Some(answer) = &chosen {
                    kg.answered += 1;
                    text = format!("{}{text}", answered_for_you(answer));
                }
            }
        }
        self.save(conv);
        if chosen.is_some() {
            // The box says which reply Faber chose, and its buttons go.
            self.push(conv, Some(reply_id), true);
        }
        let asked = warning.is_some();
        if let Some(warning) = warning {
            // A question Faber answered for the person still says so; the ask replaces only the nudge to go on.
            text = match &chosen {
                Some(answer) => format!("{}{warning}", answered_for_you(answer)),
                None => warning,
            };
        }
        if let Err(error) = self.send_by_itself(conv, text, wake) {
            // An ask that never went out has not been made: the next end of a turn asks again.
            if asked {
                self.unask_stuck(conv);
            }
            if !self.reported(conv, &error) {
                // A turn that never became a reply (Faber was busy, nothing connected).
                self.trouble(conv, reply_id, &error);
            }
        }
    }

    /// Whether any AI may take the next turn. One picked by hand counts like the rest: a turn Faber sends that finds it out
    /// of quota or billed per use moves to another AI (`recovery.rs`), so only every AI being out holds it back. Quota out
    /// comes first, as it is the one that comes back by itself.
    pub(super) fn room_next(&self, conv: &str) -> Result<(), &'static str> {
        if !self.convs.contains_key(conv) {
            return Ok(());
        }
        let c = &self.convs[conv];
        let choice = c.choice.clone().unwrap_or(Choice { vendor: "auto".into(), model: None, effort: None });
        let selected = if choice.vendor == "auto" {
            match self.next_route(conv) {
                Some(Some(before)) => Some(before),
                Some(None) => None,
                None => same_as_before(c, self.live.get(conv)),
            }
        } else {
            pick_model(&choice, &self.vendors(), self.codex_recommended.as_deref())
        };
        // An unresolved Auto route may still choose any account.
        let candidates = selected.map_or_else(|| self.vendors(), |pick| vec![pick.vendor]);
        if candidates.into_iter().any(|vendor| self.room(vendor, None) == Err("reason.keepGoing.account")) {
            return Err("reason.keepGoing.account");
        }
        let mut why = None;
        for vendor in self.vendors() {
            match self.room(vendor, None) {
                Ok(()) => return Ok(()),
                Err(w) => {
                    if why.is_none() || w == "reason.keepGoing.quota" {
                        why = Some(w);
                    }
                }
            }
        }
        why.map_or(Ok(()), Err)
    }

    /// Why a turn Faber sends by itself cannot go to any AI, as a reason key. An AI out of quota is a refusal only when "keep
    /// going" is off: with it on, the turn waits for a reset instead.
    pub(super) fn room_refusal(&self, conv: &str) -> Option<&'static str> {
        let on = self.convs.get(conv).is_some_and(|c| c.keep_going.is_some());
        match self.room_next(conv) {
            Ok(()) => None,
            Err("reason.keepGoing.quota") if on => None,
            Err("reason.keepGoing.account") => None,
            Err(UNKNOWN) => Some("reason.keepGoing.billed"),
            Err(why) => Some(why),
        }
    }

    /// Whether unattended work may go on this AI: the same door as the rest of the engine, with nothing picked by hand, so
    /// an AI billed per use is never spent on by itself. How fast the week's quota is spent never holds it back (R212):
    /// whoever started it trusts Faber to keep going, and Auto's pace only picks which AI answers. An account not read yet
    /// is its own reason, since it is read in a moment.
    pub(super) fn room(&self, vendor: Vendor, model: Option<&str>) -> Result<(), &'static str> {
        match self.allows(vendor, model.and_then(family_of), Purpose::UserTurn { by_hand: false }, false) {
            Err(Why::Billing) if self.ledger.of(vendor).billing == Billing::Unknown => Err(UNKNOWN),
            Err(Why::Billing) => Err("reason.keepGoing.billed"),
            Err(_) => Err("reason.keepGoing.quota"),
            Ok(()) => {
                let now = self.secs();
                crate::budget::background_gate(
                    &self.snap(vendor, now),
                    model.and_then(family_of),
                    Purpose::UserTurn { by_hand: false },
                    now,
                )
                .map_err(|_| "reason.keepGoing.account")
            }
        }
    }

    /// When the first AI that is only out of quota (not billed per use) has it again: the ledger's recovery, or else the
    /// reset of the window that is full (a turn cut at the limit leaves the recovery unknown while the window still says
    /// it), if that is within a week and a day.
    fn room_back_at(&self) -> Option<f64> {
        let now = self.secs();
        let vendors: Vec<Vendor> = self.vendors().into_iter().filter(|v| self.room(*v, None) == Err("reason.keepGoing.quota")).collect();
        let at = crate::route::candidates(&vendors, &self.codex_models)
            .iter()
            .filter_map(|p| {
                let snap = self.ledger.of(p.vendor).snap(now);
                snap.recovery_for(family_of(p.model), now).or_else(|| snap.full_until(now))
            })
            .reduce(f64::min)?;
        (at - now <= MAX_WAIT_SECS).then_some(at)
    }

    /// A quota reading came in: a conversation that waits for quota goes on now when an AI has room again.
    pub(super) fn keep_going_recheck(&mut self) {
        let due: Vec<(String, String)> = self
            .convs
            .iter()
            .filter(|(id, c)| {
                c.keep_going.as_ref().is_some_and(|k| k.wait_until.is_some())
                    && !self.live.get(*id).is_some_and(|l| l.turn.is_some())
                    && !c.project_id.as_deref().is_some_and(|pid| self.project_is_paused(pid))
            })
            .filter_map(|(id, c)| {
                let m = c.messages.last().filter(|m| m.role == Role::Assistant && m.status != Some(Status::Streaming))?;
                Some((id.clone(), m.id.clone()))
            })
            .collect();
        for (id, reply) in due {
            if self.room_next(&id).is_ok() {
                self.go_on(&id, &reply);
            }
        }
    }

    /// Every AI out of quota is a wait, never an end: the conversation goes on by itself at the first known reset, or looks
    /// again after a while, as long as keep going is still on and nothing newer happened in it, and the running list shows
    /// until when. An account not read yet rests like a failure. Any other reason stops it.
    pub(super) fn wait_for_room(&mut self, conv: &str, reply_id: &str, why: &'static str) {
        match why {
            UNKNOWN => return self.fail_wait(conv, reply_id, "error.billingUnknown"),
            "reason.keepGoing.account" => return self.arm(conv, reply_id, RETRY_SECS * self.keep_pace, "account"),
            "reason.keepGoing.quota" => {}
            _ => return self.halt(conv, reply_id, why),
        }
        // Another AI has room (the turn hit its limit and was not moved): each such try counts as a failed turn and rests, so a
        // door that says yes while the turn keeps failing never loops.
        if self.room_next(conv).is_ok() {
            return self.fail_wait(conv, reply_id, "error.quotaOut");
        }
        let at = self.room_back_at().unwrap_or_else(|| self.secs() + RETRY_SECS * self.keep_pace);
        // Never sooner than half a minute, so a reset the ledger has not caught up with yet is not asked about in a loop.
        let at = at.max(self.secs() + 30.0 * self.keep_pace);
        let Some(kg) = self.convs.get_mut(conv).and_then(|c| c.keep_going.as_mut()) else { return };
        kg.wait_until = Some(at);
        kg.waiting = None;
        kg.moves = 0;
        self.save(conv);
        self.refresh_running();
        let wait = at - self.secs() + 5.0 * self.keep_pace;
        let (me, conv, reply) = (self.me.clone(), conv.to_string(), reply_id.to_string());
        self.opts.runtime.spawn(async move {
            tokio::time::sleep(Duration::from_secs_f64(wait.max(0.0))).await;
            if let Some(core) = me.upgrade() {
                let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                // Only the latest wait wakes it: turning keep going off and on, or a newer turn, leaves this one behind.
                let waiting = core.convs.get(&conv).is_some_and(|c| {
                    c.keep_going.as_ref().is_some_and(|k| k.wait_until == Some(at))
                        && c.messages.last().is_some_and(|m| m.id == reply && m.status != Some(Status::Streaming))
                });
                if waiting && !core.live.get(&conv).is_some_and(|l| l.turn.is_some()) {
                    if let Some(kg) = core.convs.get_mut(&conv).and_then(|c| c.keep_going.as_mut()) {
                        kg.failed_on = None;
                    }
                    // A limit the CLI reported without a reset is only known to be over by trying: the flag goes, and the next
                    // turn finds out (it sets the flag again when the limit is still there).
                    for vendor in core.vendors() {
                        let v = core.ledger.of_mut(vendor);
                        if v.reach == Reach::Out(None) {
                            v.reach = Reach::Clear;
                        }
                    }
                    // A fresh reading may show room the ledger does not know yet; when it comes, it wakes it again.
                    core.quota_event();
                    core.go_on(&conv, &reply);
                }
            }
        });
    }

    /// Waits to send the next turn for a reason of Faber's own (an error to pass, a rest, a busy Faber, the start): saved on the
    /// conversation, so a restart waits out the rest, and shown on its row. Anything newer (the person's message, "keep going"
    /// off, a later wait) makes this timer do nothing when it comes.
    pub(super) fn arm(&mut self, conv: &str, reply_id: &str, secs: f64, why: &'static str) {
        self.schedule_keep_wait(conv, reply_id, secs, why, None);
    }

    fn schedule_keep_wait(&mut self, conv: &str, reply_id: &str, secs: f64, why: &'static str, command_limit: Option<KeepCommandLimit>) {
        let until = self.secs() + secs;
        let Some(kg) = self.convs.get_mut(conv).and_then(|c| c.keep_going.as_mut()) else { return };
        self.next_wait_timer += 1;
        let timer_id = self.next_wait_timer;
        kg.wait_until = None;
        kg.waiting = Some(KeepWait { why: why.into(), until, timer_id, command_limit });
        self.show_keep_wait(conv, reply_id);
        let (me, conv, reply) = (self.me.clone(), conv.to_string(), reply_id.to_string());
        self.opts.runtime.spawn(async move {
            tokio::time::sleep(Duration::from_secs_f64(secs.max(0.0))).await;
            if let Some(core) = me.upgrade() {
                core.lock().unwrap_or_else(|e| e.into_inner()).wake_keep_going(&conv, &reply, timer_id);
            }
        });
    }

    fn show_keep_wait(&mut self, conv: &str, reply_id: &str) {
        self.save(conv);
        self.emit_queue(conv);
        self.push(conv, Some(reply_id), true);
    }

    pub(super) fn keep_going_command_wait(&self, conv: &str) -> Option<&KeepWait> {
        let c = self.convs.get(conv).filter(|c| !c.stopped && c.archived_at.is_none())?;
        let wait = c.keep_going.as_ref()?.waiting.as_ref()?;
        (wait.why == "command").then_some(wait)
    }

    /// A new running command displaces the fallback, but reuses the timer for the original command limit.
    pub(super) fn command_started(&mut self, conv: &str) {
        if !self.background.running_in(conv) {
            return;
        }
        self.command_wait_started(conv);
        if self.keep_going_command_wait(conv).is_none_or(|w| w.command_limit.is_none()) {
            return;
        }
        let Some(c) = self.convs.get_mut(conv) else { return };
        let Some(reply) = c.messages.last().filter(|m| m.role == Role::Assistant).map(|m| m.id.clone()) else { return };
        let Some(wait) = c.keep_going.as_mut().and_then(|kg| kg.waiting.as_mut()) else { return };
        let Some(limit) = wait.command_limit.take() else { return };
        wait.until = limit.until;
        wait.timer_id = limit.timer_id;
        if limit.elapsed {
            self.wake_keep_going(conv, &reply, limit.timer_id);
        } else {
            self.show_keep_wait(conv, &reply);
        }
    }

    /// The last background command of a conversation ended while it rested to wait for it: the next turn goes out after
    /// a moment, unless the CLI's own turn about it came first (`COMMAND_OWN`).
    pub(super) fn command_ended(&mut self, conv: &str) {
        let own = self.live.get(conv).is_some_and(|l| l.vendor == Vendor::Claude);
        self.command_wait_ended(conv, own);
        if self.background.running_in(conv) {
            return;
        }
        let Some(w) = self.keep_going_command_wait(conv).filter(|w| w.command_limit.is_none()) else { return };
        let limit = KeepCommandLimit { timer_id: w.timer_id, until: w.until, elapsed: false };
        let Some(c) = self.convs.get(conv) else { return };
        let Some(reply) = c.messages.last().filter(|m| m.role == Role::Assistant).map(|m| m.id.clone()) else { return };
        self.schedule_keep_wait(conv, &reply, if own { COMMAND_OWN } else { COMMAND_GRACE } * self.keep_pace, "command", Some(limit));
    }

    /// A wait ended: the conversation goes on if it still waits for exactly this, with nothing newer in it.
    fn wake_keep_going(&mut self, conv: &str, reply_id: &str, timer_id: u64) {
        let Some(c) = self.convs.get_mut(conv) else { return };
        let Some(w) = c.keep_going.as_mut().and_then(|kg| kg.waiting.as_mut()) else { return };
        if let Some(limit) = w.command_limit.as_mut().filter(|limit| limit.timer_id == timer_id) {
            limit.elapsed = true;
            return;
        }
        let current = w.timer_id == timer_id;
        // It waits for conversations it started: their reports wake it, and its row must not go on naming a rest that is over.
        if current && c.waiting_on.is_some() {
            if let Some(kg) = c.keep_going.as_mut() {
                kg.waiting = None;
            }
            self.save(conv);
            self.emit_queue(conv);
            self.list_changed();
            return;
        }
        let at_rest = c.messages.last().is_some_and(|m| m.id == reply_id && m.status != Some(Status::Streaming));
        if c.waiting_on.is_some() || !current || !at_rest || self.live.get(conv).is_some_and(|l| l.turn.is_some()) {
            return;
        }
        if let Some(kg) = c.keep_going.as_mut() {
            if kg.waiting.take().is_some_and(|w| w.why == "question") {
                kg.asked_on = Some(reply_id.into());
            }
            kg.failed_on = None;
        }
        self.go_on(conv, reply_id);
    }

    /// A question the agent asked the person: if nobody answers in a while and "keep going" is on, the first choice is sent for
    /// them (it is the one the agent put first, its recommendation). A permission card (Ask mode) is never answered this way.
    pub(super) fn watch_question(&mut self, conv: &str, turn: &str, request: &str) {
        if self.convs.get(conv).is_none_or(|c| c.keep_going.is_none()) {
            return;
        }
        let wait = Duration::from_secs_f64(QUESTION_WAIT * self.keep_pace);
        let (me, conv, turn, request) = (self.me.clone(), conv.to_string(), turn.to_string(), request.to_string());
        self.opts.runtime.spawn(async move {
            tokio::time::sleep(wait).await;
            if let Some(core) = me.upgrade() {
                core.lock().unwrap_or_else(|e| e.into_inner()).answer_for_away(&conv, &turn, &request);
            }
        });
    }

    fn answer_for_away(&mut self, conv: &str, turn: &str, request: &str) {
        let Some(c) = self.convs.get(conv).filter(|c| c.keep_going.is_some()) else { return };
        if !self.live.get(conv).is_some_and(|l| l.turn.as_deref() == Some(turn)) {
            return;
        }
        let card = c
            .messages
            .iter()
            .find(|m| m.id == turn)
            .and_then(|m| m.permissions.iter().flatten().find(|p| p.request_id == request && p.tool == "AskUserQuestion"));
        let Some((answers, chosen)) = card.and_then(|p| first_choices(&p.input)) else { return };
        self.answer_unattended(conv, turn, request, answers, chosen);
    }

    /// The CLI has the answer Faber gave for the person: it is written on the reply, for the screen to tell them.
    pub(super) fn note_answered_for_person(&mut self, conv: &str, turn: &str, chosen: Vec<AutoAnswer>) {
        let Some(c) = self.convs.get_mut(conv) else { return };
        if let Some(kg) = c.keep_going.as_mut() {
            kg.answered += chosen.len() as u32;
        }
        if let Some(m) = c.messages.iter_mut().find(|m| m.id == turn) {
            m.auto_answers.get_or_insert_default().extend(chosen);
        }
        self.save(conv);
        self.push(conv, Some(turn), true);
    }

    /// It stops by itself: the reply says why, and the shell tells the person.
    pub(super) fn halt(&mut self, conv: &str, reply_id: &str, why: &'static str) {
        let Some(c) = self.convs.get_mut(conv).filter(|c| c.keep_going.is_some()) else { return };
        let away = c.keep_going.as_ref().and_then(away_of);
        c.keep_going = None;
        drop_own_turns(c);
        let cleared = set_away(c, reply_id, away);
        let title = c.title.clone();
        let mut vendor = None;
        if let Some(m) = c.messages.iter_mut().find(|m| m.id == reply_id) {
            m.halt = Some(why.into());
            vendor = m.vendor;
        }
        self.save(conv);
        self.emit_queue(conv);
        self.push(conv, Some(reply_id), true);
        for old in cleared {
            self.push(conv, Some(&old), true);
        }
        self.list_changed();
        (self.emit)(AppEvent::Halted { conversation_id: conv.into(), title, why: why.into(), vendor });
        self.turn_ended(conv);
    }

    /// Another move to an AI with room inside the turn that runs, while the count allows it.
    pub(super) fn another_move(&mut self, conv: &str) -> bool {
        let Some(kg) = self.convs.get_mut(conv).and_then(|c| c.keep_going.as_mut()) else { return false };
        kg.moves += 1;
        kg.moves <= MAX_MOVES
    }
}

/// A saved wait's reason as the engine names it.
/// What the agent reads first when Faber answered its closing box's question for the person: their first button.
fn answered_for_you(answer: &str) -> String {
    format!("The person did not answer your question in time, so Faber chose your recommended reply for them: \"{answer}\". ")
}

fn static_why(why: &str) -> &'static str {
    match why {
        "retry" => "retry",
        "rest" => "rest",
        "command" => "command",
        "busy" => "busy",
        "question" => "question",
        "account" => "account",
        _ => "start",
    }
}

/// The summary of what happened while the person was away goes on this reply and no other. The replies that lost theirs
/// come back, for the screen to be told.
fn set_away(c: &mut Conversation, reply_id: &str, away: Option<Away>) -> Vec<String> {
    let Some(away) = away else { return vec![] };
    let mut cleared = vec![];
    for m in c.messages.iter_mut().filter(|m| m.role == Role::Assistant) {
        if m.id == reply_id {
            m.away = Some(away.clone());
        } else if m.away.take().is_some() {
            cleared.push(m.id.clone());
        }
    }
    cleared
}

/// A continuation Faber queued (behind a turn of the person's) never goes out once keep going is off.
fn drop_own_turns(c: &mut Conversation) {
    c.queued.retain(|q| q.sending || q.wake.as_ref().is_none_or(|w| !matches!(w.why.as_str(), "wake.keepGoing" | "wake.stuck")));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conversation_state::LINE_CHARS;

    fn command_wait_fixture(engine: &Engine) -> String {
        let conv = super::super::command_wait::tests::turn_ends_with_render(engine, Vendor::Claude, "The render is still running.");
        engine.with(|core| {
            core.command_waits.remove(&conv);
            core.convs.get_mut(&conv).unwrap().keep_going = Some(KeepGoing::default());
            core.keep_pace = 1.0;
            core.clock = Some(Arc::new(|| 1000.0));
            core.arm(&conv, "r1", COMMAND_WAIT, "command");
        });
        conv
    }

    fn command_finished(id: &str) -> EngineEvent {
        EngineEvent::Background(crate::background::Update::End { id: id.into(), state: crate::background::State::Done })
    }

    fn late_command() -> EngineEvent {
        EngineEvent::Background(crate::background::Update::Start {
            id: "late".into(),
            command: "render the last scene".into(),
            stoppable: true,
            turn_ended: true,
        })
    }

    #[tokio::test]
    async fn a_late_command_cancels_keep_goings_pending_fallback() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let conv = command_wait_fixture(&engine);
        engine.with(|core| {
            let limit = core.keep_going_command_wait(&conv).unwrap().clone();
            core.clock = Some(Arc::new(|| 1100.0));
            core.handle(&conv, 1, command_finished("render"));
            let first_fallback = core.keep_going_command_wait(&conv).unwrap().clone();
            assert!(first_fallback.until < limit.until);
            core.clock = Some(Arc::new(|| 1110.0));
            core.handle(&conv, 1, late_command());
            assert!(core.background.running_in(&conv));

            core.clock = Some(Arc::new(|| 1220.0));
            core.wake_keep_going(&conv, "r1", first_fallback.timer_id);
            assert_eq!(core.keep_going_command_wait(&conv), Some(&limit));
            assert!(core.convs[&conv].queued.is_empty());
            assert_eq!(core.convs[&conv].messages.last().unwrap().id, "r1");

            core.clock = Some(Arc::new(|| 1230.0));
            core.handle(&conv, 1, command_finished("late"));
            let latest = core.keep_going_command_wait(&conv).unwrap().clone();
            assert_eq!(latest.until, 1350.0);
            core.wake_keep_going(&conv, "r1", first_fallback.timer_id);
            assert_eq!(core.keep_going_command_wait(&conv), Some(&latest));
            core.wake_keep_going(&conv, "r1", latest.timer_id);
            assert!(core.keep_going_command_wait(&conv).is_none());
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn keep_going_does_not_extend_an_expired_limit_when_a_late_command_starts() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let conv = command_wait_fixture(&engine);
        engine.with(|core| {
            let limit = core.keep_going_command_wait(&conv).unwrap().clone();
            core.clock = Some(Arc::new(|| 1780.0));
            core.handle(&conv, 1, command_finished("render"));
            let fallback = core.keep_going_command_wait(&conv).unwrap().clone();
            assert_eq!(fallback.until, limit.until, "a timer can share the original deadline");
            core.clock = Some(Arc::new(|| 1900.0));
            core.wake_keep_going(&conv, "r1", limit.timer_id);
            assert_eq!(core.keep_going_command_wait(&conv).unwrap().timer_id, fallback.timer_id, "the command ended in time");

            core.clock = Some(Arc::new(|| 1910.0));
            core.handle(&conv, 1, late_command());
            assert!(core.background.running_in(&conv), "the cap does not stop the command itself");
            assert!(core.keep_going_command_wait(&conv).is_none());
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn stop_leaves_both_keep_going_command_timers_inert() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let conv = command_wait_fixture(&engine);
        let (limit, fallback) = engine.with(|core| {
            let limit = core.keep_going_command_wait(&conv).unwrap().timer_id;
            core.handle(&conv, 1, command_finished("render"));
            let fallback = core.keep_going_command_wait(&conv).unwrap().timer_id;
            core.handle(&conv, 1, late_command());
            assert_eq!(core.keep_going_command_wait(&conv).unwrap().timer_id, limit);
            (limit, fallback)
        });
        engine.interrupt(&conv);
        engine.with(|core| {
            core.handle(&conv, 1, command_finished("late"));
            core.wake_keep_going(&conv, "r1", fallback);
            core.wake_keep_going(&conv, "r1", limit);
            let c = &core.convs[&conv];
            assert!(c.keep_going.is_none());
            assert!(c.queued.is_empty());
            assert_eq!(c.messages.last().unwrap().id, "r1");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn selected_account_waits_only_for_its_own_outside_use() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.with_saves(false, |core| {
            for vendor in [Vendor::Claude, Vendor::Codex] {
                core.opts.clis.insert(vendor, Cli { command: "unused".into(), prefix: vec![] });
                core.ledger.of_mut(vendor).billing = Billing::Subscription;
            }
            let now = core.secs();
            let ledger = core.ledger.of_mut(Vendor::Claude);
            ledger.record("five_hour", 0.1, now + 10000.0, now - 120.0, 0);
            ledger.record("five_hour", 0.2, now + 10000.0, now - 60.0, 0);
            assert!(ledger.snap(now).jumped);
            let id = core.blank(Area::Chat, None);
            let choice = |vendor: Vendor| Some(Choice { vendor: vendor.name().into(), model: None, effort: None });
            core.convs.get_mut(&id).unwrap().choice = choice(Vendor::Codex);
            assert_eq!(core.room_next(&id), Ok(()));
            core.convs.get_mut(&id).unwrap().choice = choice(Vendor::Claude);
            assert_eq!(core.room_next(&id), Err("reason.keepGoing.account"));
            core.ledger.of_mut(Vendor::Claude).history.clear();
            assert_eq!(core.room_next(&id), Ok(()));
        });
    }

    const DONE: Ended = Ended { asked: false, said_stop: false, boxed: false, idle: false, command: false };

    fn wait(secs: f64, why: &'static str) -> Next {
        Next::Wait { secs, why }
    }

    #[test]
    fn it_goes_on_until_a_question_the_end_the_cap_or_no_ai() {
        let kg = KeepGoing::default();
        assert_eq!(next(&kg, DONE, Ok(())), Next::Continue);
        assert_eq!(next(&kg, Ended { asked: true, ..DONE }, Ok(())), Next::Halt("reason.keepGoing.asked"));
        assert_eq!(
            next(&kg, Ended { asked: true, ..DONE }, Err("reason.keepGoing.quota")),
            Next::Halt("reason.keepGoing.asked"),
            "a question is for the person whatever the quota"
        );
        assert_eq!(next(&kg, Ended { said_stop: true, ..DONE }, Ok(())), Next::Halt("reason.keepGoing.done"));
        assert_eq!(next(&KeepGoing { work: MAX_TURNS, ..kg.clone() }, DONE, Ok(())), Next::Halt("reason.keepGoing.cap"));
        assert_eq!(next(&kg, DONE, Err("reason.keepGoing.billed")), Next::Halt("reason.keepGoing.billed"));
    }

    #[test]
    fn a_failure_waits_one_five_then_fifteen_minutes_and_ends_at_the_sixth() {
        let at = |failed| failure(&KeepGoing { failed, ..Default::default() }, "x");
        assert_eq!(at(0), wait(60.0, "retry"));
        assert_eq!(at(1), wait(300.0, "retry"));
        assert_eq!(at(2), wait(900.0, "retry"));
        assert_eq!(at(4), wait(900.0, "retry"));
        assert_eq!(at(MAX_FAILED - 1), Next::Halt("reason.keepGoing.failed"));
    }

    #[test]
    fn an_error_waiting_cannot_mend_ends_it_when_it_comes_twice() {
        let kg = KeepGoing { failed: 1, last_error: Some("error.noSubscription".into()), ..Default::default() };
        assert_eq!(failure(&kg, "error.noSubscription"), Next::Halt("reason.keepGoing.failed"));
        assert!(matches!(failure(&KeepGoing::default(), "error.noSubscription"), Next::Wait { .. }), "the first time is tried again");
        assert!(matches!(failure(&kg, "Claude Code stopped (exit 1)"), Next::Wait { .. }), "an unknown error is a possible outage");
    }

    #[test]
    fn a_turn_that_only_waited_rests_two_to_five_minutes_and_a_stop_ends_it() {
        let kg = KeepGoing::default();
        let quick = Ended { idle: true, ..DONE };
        assert_eq!(next(&kg, quick, Ok(())), wait(120.0, "rest"));
        assert_eq!(next(&KeepGoing { idle: 3, ..kg.clone() }, quick, Ok(())), wait(300.0, "rest"));
        assert_eq!(next(&KeepGoing { idle: 40, ..kg.clone() }, quick, Ok(())), wait(300.0, "rest"), "five minutes at most");
        assert_eq!(
            next(&kg, Ended { command: true, ..quick }, Ok(())),
            wait(COMMAND_WAIT, "command"),
            "its own background command still runs: the command's end wakes it, a quarter of an hour at most"
        );
        assert_eq!(next(&kg, Ended { command: true, ..DONE }, Ok(())), Next::Continue, "a turn that worked goes on beside its command");
        assert_eq!(
            next(&kg, Ended { said_stop: true, ..quick }, Ok(())),
            Next::Halt("reason.keepGoing.done"),
            "the first stop ends it without another turn"
        );
    }

    #[test]
    fn the_first_choice_of_each_question_answers_it_and_a_question_without_choices_stays() {
        let input = serde_json::json!({ "questions": [
            { "question": "Which database?", "options": [{ "label": "SQLite", "description": "x" }, { "label": "Postgres" }] },
            { "question": "Which port?", "options": ["8080", "9090"] }] });
        let (answers, chosen) = first_choices(&input).unwrap();
        assert_eq!(answers, serde_json::json!({ "Which database?": "SQLite", "Which port?": "8080" }));
        assert_eq!(chosen.len(), 2);
        assert_eq!(chosen[0], AutoAnswer { question: "Which database?".into(), answer: "SQLite".into(), others: vec!["Postgres".into()] });
        assert_eq!(chosen[1].others, vec!["9090".to_string()], "the other choices are kept for a change of mind");
        assert_eq!(first_choices(&serde_json::json!({ "questions": [{ "question": "Name?", "options": [] }] })), None);
        assert_eq!(first_choices(&serde_json::json!({})), None);
    }

    #[test]
    fn the_stop_line_is_found_at_the_end_whatever_the_marks_around_it() {
        for text in ["All done.\n\n[keep going: stop]", "All done.\n`[keep going: stop]`", "All done.\n**[Keep going: STOP]**.\n"] {
            let at = stop_at(text).unwrap_or_else(|| panic!("{text:?}"));
            assert_eq!(text[..at].trim_end(), "All done.", "{text:?}");
        }
        assert_eq!(stop_at("[keep going: stop] was the line, then more work"), None);
        assert_eq!(stop_at("Nothing to see"), None);
        assert_eq!(stop_at(""), None);
        assert_eq!(stop_at("é[keep going: stop]"), Some("é".len()));
        // The answer before the line keeps its own marks; a stop at the end of a line of text is cut there.
        let code = "Changed `a.rs`\n[keep going: stop]";
        assert_eq!(&code[..stop_at(code).unwrap()], "Changed `a.rs`");
        let quoted = "He said \"done\" [keep going: stop]";
        assert_eq!(&quoted[..stop_at(quoted).unwrap()], "He said \"done\"");
    }

    fn stripped(text: &str, at: &[usize]) -> (String, Vec<usize>, bool) {
        let mut text = text.to_string();
        let mut at = at.to_vec();
        let found = strip_stop(&mut text, &mut at.iter_mut().collect::<Vec<_>>());
        (text, at, found)
    }

    #[test]
    fn every_stop_line_leaves_the_reply_and_the_places_in_it_move_back_with_it() {
        let units = |s: &str| s.encode_utf16().count();
        // At the end, inline or on its own line.
        assert_eq!(
            stripped(
                "All done.

[keep going: stop]
",
                &[]
            )
            .0,
            "All done."
        );
        assert_eq!(stripped("All done. [keep going: stop]", &[]).0, "All done.");
        // In the middle, before the answer to a hook, with the marks a model puts around it; what follows moves back.
        let text = "Checked it.
**[Keep going: STOP]**
The hook said ok.";
        let after = units(
            "Checked it.
**[Keep going: STOP]**
",
        );
        let (kept, at, found) = stripped(text, &[3, after, units(text)]);
        assert!(found);
        assert_eq!(
            kept,
            "Checked it.
The hook said ok."
        );
        assert_eq!(
            at,
            vec![
                3,
                units(
                    "Checked it.
"
                ),
                units(&kept)
            ],
            "before stays, after moves back, none passes the end"
        );
        // A place inside the cut line lands where the line was; a UTF-16 count, not bytes.
        let (kept, at, _) = stripped(
            "é
[keep going: stop]
fim",
            &[5],
        );
        assert_eq!(
            (kept.as_str(), at[0]),
            (
                "é
fim", 2
            )
        );
        // A mention inside a sentence is words, and a reply without it is untouched.
        assert_eq!(
            stripped("The line [keep going: stop] is for Faber, then more", &[]),
            ("The line [keep going: stop] is for Faber, then more".into(), vec![], false)
        );
        assert_eq!(
            stripped(
                "Nothing  
",
                &[9]
            ),
            (
                "Nothing  
"
                .into(),
                vec![9],
                false
            )
        );
    }

    fn reply(text: &str) -> Message {
        Message::new("r".into(), Role::Assistant, text.into(), 0)
    }

    #[test]
    fn the_last_progress_line_is_plain_short_and_taken_from_the_latest_reply_with_words() {
        let messages = [reply("Fixed the login page.\n\n- [x] Tests pass\n## Next: the **settings** page\n"), reply("")];
        assert_eq!(
            progress_line(&messages).as_deref(),
            Some("Next: the **settings** page"),
            "markup at the start goes, an empty reply is skipped"
        );
        let long = reply(&"word ".repeat(100));
        let line = progress_line(&[long]).unwrap();
        assert!(line.ends_with('…') && line.chars().count() <= LINE_CHARS + 1, "{line}");
        assert_eq!(progress_line(&[reply("   \n")]), None);
        assert_eq!(progress_line(&[]), None);
        // A view or a piece at the end is code, never the line; a shorter fence inside a longer one does not close it.
        let view = reply("The map is up.\n\n````faber-view map\nroot = Map([p1])\n```\np1 = Part(\"A\", \"B\", now)\n````\n");
        assert_eq!(progress_line(&[view]).as_deref(), Some("The map is up."));
    }

    #[test]
    fn the_person_is_away_after_half_an_hour_and_the_summary_counts_real_work() {
        let kg = |ago_min: u64| KeepGoing { since: now() - ago_min * 60_000, work: 7, switches: 2, answered: 1, ..Default::default() };
        assert_eq!(away_of(&kg(29)), None);
        let away = away_of(&kg(185)).unwrap();
        assert_eq!((away.minutes, away.turns, away.switches, away.answered), (185, 7, 2, 1));
        assert_eq!(away_of(&KeepGoing::default()), None, "a conversation from before it was saved has no start");
    }

    #[test]
    fn the_prompt_never_lets_the_agent_stop_to_wait() {
        assert!(CONTINUE.contains("never a reason to stop"));
        assert!(!CONTINUE.contains("check it again,"), "told to check again, it checked a build 18 times in four minutes");
        assert!(CONTINUE.contains("end your turn without checking it again"));
        assert!(CONTINUE.contains("only the person can decide"));
    }

    #[tokio::test]
    async fn proof_refusal_during_keep_going_sends_structured_repair_and_halts_when_exhausted() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.save_settings(Settings { permissions: Some(Permissions::Ask), ..Default::default() }).unwrap();
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let project = engine.add_project(&folder.path().to_string_lossy()).unwrap();
        let (send, mut receive) = tokio::sync::mpsc::unbounded_channel();
        let id = super::super::answer::tests::seed(
            &engine,
            Session::from_fn(move |command| {
                if let crate::events::SessionCommand::Send(turn) = command {
                    let _ = send.send(turn.text);
                }
            }),
            &[("r1", &[])],
        );
        engine.with(|core| {
            core.opts.clis.insert(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] });
            core.ledger.of_mut(Vendor::Claude).billing = Billing::Subscription;
            let c = core.convs.get_mut(&id).unwrap();
            c.area = Area::Project;
            c.project_id = Some(project.id);
            c.keep_going = Some(KeepGoing { since: now(), ..KeepGoing::default() });
            c.sessions.insert(Vendor::Claude, "synthetic-session".into());
            c.choice = Some(Choice { vendor: "claude".into(), model: None, effort: None });
            let cwd = core.cwd_of(&core.convs[&id]).unwrap();
            let live = core.live.get_mut(&id).unwrap();
            live.turn = None;
            live.cwd = cwd;
            live.cli = core.opts.clis[&Vendor::Claude].clone();
            live.model = Some(crate::router::default_model(Vendor::Claude, None, &[]));
            live.tuning = core.store.settings().tuning();
            let c = core.convs.get_mut(&id).unwrap();
            let reply = c.messages.last_mut().unwrap();
            reply.status = Some(Status::Done);
            // Even a legacy STOP line cannot bypass a proof refusal.
            reply.text = format!("All fixed.\n{STOP}");
            reply.conclusion_error =
                Some(format!("{}: a check after your last edit failed: cargo test (exit 101): expected 401", crate::proof::REFUSED));
            let next_reply = core.keep_going_ended(&id, Some("r1"));
            assert_eq!(next_reply.as_deref(), Some("r1"), "proof refusal must continue into a repair turn");
            core.keep_going_after(&id, next_reply);
        });
        let repair = tokio::time::timeout(Duration::from_secs(10), receive.recv()).await.unwrap().unwrap();
        assert!(repair.contains("cargo test (exit 101): expected 401"), "{repair}");
        assert!(!repair.contains(CONTINUE), "repair turn replaces generic CONTINUE with the exact failure");

        // Once retries are exhausted and proof is labelled (downgraded to needs_you), Keep going halts with checks reason.
        engine.with(|core| {
            let c = core.convs.get_mut(&id).unwrap();
            let mut r2 = Message::new("r2".into(), Role::Assistant, "Still failing.".into(), now());
            r2.status = Some(Status::Done);
            let mut w = crate::progress::wrap_up(&serde_json::json!({
                "outcome": "needs_you", "did": "Tried.", "result": "Failing.", "verified": "Failed."
            }))
            .unwrap();
            w.proof = Some(crate::model::Proof { failed: true, labelled: true, ..Default::default() });
            r2.wrap_up = Some(w);
            c.messages.push(r2);
            let next_reply = core.keep_going_ended(&id, Some("r2"));
            assert!(next_reply.is_none());
            assert!(core.convs[&id].keep_going.is_none());
            assert_eq!(core.convs[&id].messages.last().unwrap().halt.as_deref(), Some("reason.keepGoing.checks"));
        });
        engine.shutdown();
    }
}
