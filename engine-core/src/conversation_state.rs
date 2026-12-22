//! Where a stored conversation stands, read from what is stored alone: the end of its last turn, the state the sidebar, the
//! running list and another agent's read share, and the progress line of a running row. Pure, so the store can build its
//! rows below the engine.

use crate::model::{Area, Conversation, EndKind, Message, Outcome, Plan, Role, Status, StepState, WrapUp};
use serde::{Deserialize, Serialize};

/// The truth about how the last turn ended, whether or not the conversation was archived or queued. A turn whose process
/// exited without an error is not a conclusion: the end is `Done` only when the agent concluded it (a plain answer in a chat
/// is its own conclusion), and `Unconcluded` otherwise. None while the reply still streams, or when no reply is last.
pub fn result_kind(c: &Conversation) -> Option<EndKind> {
    let reply = c.messages.last().filter(|m| m.role == Role::Assistant && m.status != Some(Status::Streaming))?;
    let outcome = reply.wrap_up.as_ref().and_then(WrapUp::outcome);
    Some(if reply.error.is_some() || reply.status == Some(Status::Error) {
        EndKind::Failed
    } else if reply.closed {
        EndKind::Interrupted
    } else if reply.halt.as_deref().is_some_and(|why| !matches!(why, "reason.keepGoing.done" | "reason.keepGoing.silent"))
        || unanswered_question(reply)
        || reply.checks.as_ref().is_some_and(|k| k.state == crate::model::ChecksState::NeedsYou)
        || reply.wrap_up.as_ref().is_some_and(asks)
        || (matches!(outcome, Some(Outcome::Blocked | Outcome::NeedsYou)) && reply.wrap_up.as_ref().is_some_and(|w| w.answered.is_none()))
    {
        EndKind::NeedsYou
    } else if reply.status == Some(Status::Stopped)
        || reply.halt.as_deref() == Some("reason.keepGoing.silent")
        || fresh_plan(c).is_some_and(|p| p.steps.iter().any(|s| s.state != StepState::Done))
        || (needs_conclusion(c) && outcome != Some(Outcome::Done))
        || outcome.is_some_and(|o| o != Outcome::Done)
        || (reply.wrap_up.is_some() && outcome.is_none())
        // A project turn that ended with no words and no conclusion has nothing a person can read as its answer.
        || (c.area == Area::Project && reply.text.trim().is_empty() && outcome.is_none())
    {
        EndKind::Unconcluded
    } else {
        EndKind::Done
    })
}

/// Where the conversation stands now, from what is stored and whether a turn runs (`busy`). The one answer the sidebar, the
/// running list, another agent's read and the command line share.
pub fn run_state(c: &Conversation, busy: bool) -> State {
    run_state_with_activity(c, busy || c.compacting)
}

fn run_state_with_activity(c: &Conversation, active: bool) -> State {
    let last = c.messages.iter().rev().find(|m| m.role == Role::Assistant);
    let asking = last.is_some_and(|m| m.permissions.as_ref().is_some_and(|p| !p.is_empty()));
    let working = active || c.queue_waits() || last.is_some_and(|m| m.status == Some(Status::Streaming));
    match last {
        _ if asking => State::Waiting,
        // Its copy is still being made: the brief follows it.
        _ if c.messages.is_empty() => State::Working,
        _ if working && c.stuck.is_some() => State::Stuck,
        _ if working => State::Working,
        None => State::Unconcluded,
        Some(_) if c.messages.last().is_some_and(|m| m.role == Role::User) => State::Unconcluded,
        Some(m) if m.status == Some(Status::Stopped) && m.closed => State::Interrupted,
        Some(m) if m.status == Some(Status::Stopped) => State::Stopped,
        Some(_) => match result_kind(c) {
            Some(EndKind::Done) => State::Concluded,
            Some(EndKind::NeedsYou) => State::Waiting,
            Some(EndKind::Failed) => State::Failed,
            Some(EndKind::Interrupted) => State::Interrupted,
            Some(EndKind::Unconcluded) | None => State::Unconcluded,
        },
    }
}

/// The plan, when the agent wrote it for the request now under way: a checklist left over from an earlier request says
/// nothing about this one. A request starts at the person's last message that began a turn; what they add while it runs and Faber's own wakes belong to it.
pub fn fresh_plan(c: &Conversation) -> Option<&Plan> {
    let start = crate::proof::start(c).map_or(0, |i| c.messages[i].at);
    c.plan.as_ref().filter(|p| p.at >= start)
}

/// Whether the request did work that wants a conclusion: a file was edited, checks ran or a plan was kept. An answer built from
/// reading, searching or a command that changed nothing is its own conclusion. Wakes belong to the same request: a closing
/// reply cannot erase the work before it. A model on this PC has no closing block to conclude with: its answer to the person is the
/// end, but not to a lead that waits for its report, nor after Faber refused what it called done or the last checks failed.
pub fn needs_conclusion(c: &Conversation) -> bool {
    let last = c.messages.last();
    if c.area != Area::Project {
        return false;
    }
    if last.is_some_and(|m| m.conclusion_error.is_some()) {
        return true;
    }
    if c.started_by.is_none() && last.is_some_and(|m| m.vendor == Some(crate::model::Vendor::Local)) {
        let request = crate::proof::request(c);
        let checks = request.iter().rev().find_map(|m| m.checks.as_ref());
        return request.iter().any(|m| m.conclusion_error.is_some())
            || checks.is_some_and(|checks| checks.state != crate::model::ChecksState::Passed);
    }
    fresh_plan(c).is_some()
        || c.messages.iter().rev().take_while(|m| m.role != Role::User || m.wake.is_some()).any(|m| {
            m.role == Role::Assistant
                && (m.checks.is_some()
                    || m.tools
                        .as_ref()
                        .is_some_and(|t| t.iter().any(|t| !t.declined && t.ok != Some(false) && !crate::nudge::edited(t).is_empty())))
        })
}
/// The longest the last progress line of a running row is.
pub const LINE_CHARS: usize = 160;

/// A closing box still waiting for the person's answer.
pub fn asks(w: &WrapUp) -> bool {
    !w.done && w.ask.is_some() && !w.actions.is_empty() && w.answered.is_none()
}

/// Where the agent's work stands, for the running row and the done card: the first sentence of its newest closing box, else
/// what it said it is doing now (task 017), else the last line it wrote, without the marks of a list, a heading or a quote.
pub fn progress_line(messages: &[crate::messages::Shared]) -> Option<String> {
    let text = messages.iter().rev().filter(|m| m.role == Role::Assistant).take(3).find_map(|m| {
        if let Some(box_) = &m.wrap_up {
            return Some(first_sentence(&box_.recap));
        }
        // Only while the reply works: once it ended, "Fixing the login page" would read as still at it.
        if m.status == Some(Status::Streaming)
            && let Some(now) = &m.now
        {
            return Some(now.clone());
        }
        // The last line outside fenced blocks: a living view or a piece is the AI's code, never its words.
        let (mut open, mut last): (Option<(char, usize)>, Option<&str>) = (None, None);
        for line in m.text.lines() {
            let bare = line.trim_start_matches(' ');
            let mark = bare.chars().next().filter(|ch| matches!(ch, '`' | '~'));
            let count = mark.map_or(0, |mark| bare.chars().take_while(|&ch| ch == mark).count());
            if let Some(mark) = mark.filter(|_| count >= 3) {
                match open {
                    None => open = Some((mark, count)),
                    Some((marker, size)) if marker == mark && count >= size && bare[count..].trim().is_empty() => open = None,
                    _ => {}
                }
                continue;
            }
            let words = line.trim_start_matches(|ch: char| ch.is_whitespace() || "#>*-`".contains(ch)).trim_end();
            if open.is_none() && !words.is_empty() {
                last = Some(words);
            }
        }
        last.map(str::to_string)
    })?;
    Some(match text.char_indices().nth(LINE_CHARS) {
        Some((at, _)) => format!("{}…", text[..at].trim_end()),
        None => text.to_string(),
    })
}

/// A question the agent asked the person that nobody has answered: its card still waits, or its call never got a result.
pub fn unanswered_question(m: &Message) -> bool {
    m.tools.iter().flatten().any(|t| t.parent.is_none() && t.name == "AskUserQuestion" && t.ok != Some(true))
        || m.permissions.iter().flatten().any(|p| p.tool == "AskUserQuestion")
}
/// Where a conversation stands; `busy` is whether its CLI runs a turn now.
pub fn state_of(busy: bool, c: &Conversation) -> State {
    state_for_list(c, busy, c.compacting, c.stopped)
}

/// State from a saved record, even when computing the index before serializing one with live flags.
pub fn saved_state(c: &Conversation) -> State {
    state_for_list(c, false, false, false)
}

fn state_for_list(c: &Conversation, busy: bool, compacting: bool, stopped: bool) -> State {
    let last = c.messages.iter().rev().find(|m| m.role == Role::Assistant);
    if !busy && stopped && c.waiting_on.is_some() {
        return if last.is_some_and(|m| m.closed) { State::Interrupted } else { State::Stopped };
    }
    let failed = last.is_some_and(|m| m.error.is_some());
    if !busy && c.waiting_on.is_some() && !failed {
        return State::Waiting;
    }
    let state = run_state_with_activity(c, busy || compacting);
    if matches!(state, State::Working | State::Stuck)
        && !busy
        && !compacting
        && c.messages.last().is_some_and(|m| {
            m.role == Role::Assistant && (m.status == Some(Status::Stopped) || (stopped && m.status != Some(Status::Streaming)))
        })
    {
        if c.messages.last().is_some_and(|m| m.closed) { State::Interrupted } else { State::Stopped }
    } else {
        state
    }
}
/// The durable projection used by linked conversation rows.
pub fn child_state(c: &Conversation) -> String {
    match state_of(false, c) {
        State::Working | State::Stuck => "working",
        State::Waiting => "waiting",
        State::Concluded => "done",
        State::Failed => "failed",
        State::Stopped | State::Interrupted | State::Unconcluded => "stopped",
    }
    .into()
}

pub fn child_line(c: &Conversation) -> Option<String> {
    progress_line(&c.messages)
}

/// Where a conversation stands: the one set of states the sidebar, the running list, a read by another agent and the command
/// line all use (`ended::run_state`). Stored in the list as `working`, `waiting`, `concluded`, `unconcluded`, `stuck`,
/// `interrupted`, `stopped` and `failed`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Working,
    /// Waiting for the person: a question, a permission, or a conclusion that is blocked or needs them.
    Waiting,
    /// The agent concluded it (a closing call with the outcome done), or answered a plain question.
    Concluded,
    /// The turn ended and the agent never concluded.
    Unconcluded,
    /// It spends time or quota and shows no new result (`Conversation::stuck`).
    Stuck,
    Failed,
    /// The person stopped it.
    Stopped,
    /// Its turn was cut off by Faber closing or crashing (`Message::closed`).
    Interrupted,
}

/// The command line's reply-only ending. A plain answer and an explicit done box have different meanings there.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReplyState {
    New,
    Concluded,
    Ended,
    Interrupted,
    Stopped,
    Failed,
}

impl ReplyState {
    pub fn of(last: Option<&Message>) -> Self {
        match last.filter(|m| m.role == Role::Assistant) {
            Some(m) => Self::from_reply(m.status, m.closed, m.error.is_some(), m.wrap_up.as_ref().is_some_and(|w| w.done)),
            None => Self::New,
        }
    }

    pub fn from_reply(status: Option<Status>, closed: bool, error: bool, done: bool) -> Self {
        if closed || status == Some(Status::Streaming) {
            return Self::Interrupted;
        }
        match status {
            Some(Status::Stopped) => Self::Stopped,
            Some(Status::Error) => Self::Failed,
            _ if error => Self::Failed,
            _ if done => Self::Concluded,
            _ => Self::Ended,
        }
    }

    pub fn word(self) -> &'static str {
        match self {
            Self::New => "new",
            Self::Concluded => "concluded",
            Self::Ended => "ended",
            Self::Interrupted => "interrupted",
            Self::Stopped => "stopped",
            Self::Failed => "failed",
        }
    }
}

/// The first sentence of a recap, for a running row, a done card and the tray: up to its first full stop, question or
/// exclamation mark followed by a space, or the whole recap.
pub fn first_sentence(recap: &str) -> String {
    let text = recap.trim();
    let end = text
        .char_indices()
        .find(|(i, c)| matches!(c, '.' | '!' | '?' | '。') && text[i + c.len_utf8()..].starts_with(char::is_whitespace))
        .map(|(i, c)| i + c.len_utf8())
        .unwrap_or(text.len());
    line(&text[..end], 160)
}

/// `text` on one line, trimmed, cut to `most` characters with an ellipsis.
pub fn line(text: &str, most: usize) -> String {
    let one = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match one.char_indices().nth(most) {
        Some((at, _)) => format!("{}…", one[..at].trim_end()),
        None => one,
    }
}

#[cfg(test)]
mod stop_precedence_tests {
    use super::*;

    #[test]
    fn stop_preserves_finished_results_and_person_questions() {
        let mut c: Conversation = serde_json::from_value(serde_json::json!({
            "id":"child","title":"Work","area":"project","createdAt":0,"updatedAt":0,"messages":[]
        }))
        .unwrap();
        let mut reply = Message::new("reply".into(), Role::Assistant, "Done".into(), 0);
        reply.status = Some(Status::Done);
        c.messages.push(reply);
        c.stopped = true;
        assert_eq!(state_of(false, &c), State::Concluded);
        c.messages[0].status = Some(Status::Error);
        assert_eq!(state_of(false, &c), State::Failed);
        c.messages[0].status = Some(Status::Done);
        c.messages[0].halt = Some("reason.test".into());
        assert_eq!(state_of(false, &c), State::Waiting);
        c.waiting_on = Some(serde_json::from_value(serde_json::json!({"since":1000})).unwrap());
        assert_eq!(state_of(false, &c), State::Stopped);
    }
}
