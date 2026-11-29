//! Saved definitions and receipts. The engine persists each successful transition before dispatching work.
use faber_engine_core::model::Project;
use serde::{Deserialize, Serialize};

use super::calendar::{Due, Recurrence};

const KEY: &str = "schedules";
const VERSION: u8 = 1;
const MAX_SCHEDULES: usize = 40;
const MAX_HISTORY: usize = 50;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    pub id: String,
    pub title: String,
    pub prompt: String,
    pub recurrence: Recurrence,
    /// The conversation chosen for repeated prompts. None opens a new conversation per run.
    pub target: Option<String>,
    pub grace_ms: i64,
    pub paused: bool,
    #[serde(default)]
    pub enabled_by_person: bool,
}

impl Schedule {
    fn valid(&self) -> bool {
        !self.id.is_empty()
            && self.id.len() <= 64
            && !self.title.trim().is_empty()
            && self.title.len() <= 240
            && !self.prompt.trim().is_empty()
            && self.prompt.len() <= 32_000
            && (0..=30 * 24 * 60 * 60 * 1000).contains(&self.grace_ms)
            && self.recurrence.valid()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Claimed,
    Running,
    Done,
    Stopped,
    Interrupted,
    Unconcluded,
    Failed,
    Skipped,
}

impl State {
    pub fn active(self) -> bool {
        matches!(self, Self::Claimed | Self::Running)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub due: Option<i64>,
    pub started: i64,
    pub conversation: Option<String>,
    pub state: State,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub schedule: Schedule,
    /// Earliest occurrence that has not been decided. Edits cannot rewind delivery.
    pub cursor: i64,
    pub runs: Vec<Run>,
}

impl Entry {
    pub fn next(&self) -> Option<i64> {
        self.ready().then(|| self.schedule.recurrence.next(self.cursor, &chrono::Local)).flatten()
    }

    pub fn due(&self, now: i64) -> Option<Due> {
        self.ready().then(|| self.schedule.recurrence.due(self.cursor, now, self.schedule.grace_ms, &chrono::Local)).flatten()
    }

    fn ready(&self) -> bool {
        self.schedule.enabled_by_person && !self.schedule.paused && !self.busy()
    }

    pub fn busy(&self) -> bool {
        self.runs.iter().any(|run| run.state.active())
    }

    pub fn record(&mut self, id: String, occurrence: Option<Due>, now: i64, conversation: String) -> Option<Run> {
        if self.busy() || self.runs.iter().any(|stored| stored.id == id) {
            return None;
        }
        if let Some(due) = occurrence {
            if !self.ready() || due.at < self.cursor || due.at > now {
                return None;
            }
            self.cursor = due.at.saturating_add(1);
        }
        let missed = occurrence.is_some_and(|due| due.missed);
        let run = Run {
            id,
            due: occurrence.map(|due| due.at),
            started: now,
            conversation: (!missed).then_some(conversation),
            state: if missed { State::Skipped } else { State::Claimed },
            reason: missed.then(|| "reason.schedule.missed".into()),
        };
        self.runs.push(run.clone());
        if self.runs.len() > MAX_HISTORY {
            self.runs.remove(0);
        }
        Some(run)
    }

    pub fn update(&mut self, id: &str, state: State, reason: Option<String>) -> bool {
        let Some(run) = self.runs.iter_mut().find(|run| run.id == id && run.state.active()) else {
            return false;
        };
        if state == State::Claimed || state == State::Skipped {
            return false;
        }
        run.state = state;
        run.reason = reason;
        true
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    version: u8,
    pub entries: Vec<Entry>,
}

impl Default for Book {
    fn default() -> Self {
        Self { version: VERSION, entries: Vec::new() }
    }
}

impl Book {
    pub fn read(project: &Project) -> Result<Self, &'static str> {
        let Some(value) = project.extra.get(KEY) else {
            return Ok(Self::default());
        };
        let saved: Self = serde_json::from_value(value.clone()).map_err(|_| "error.store.corrupt")?;
        if saved.version != VERSION
            || saved.entries.len() > MAX_SCHEDULES
            || saved.entries.iter().any(|entry| !entry.schedule.valid() || entry.runs.len() > MAX_HISTORY)
        {
            return Err("error.store.corrupt");
        }
        Ok(saved)
    }

    pub fn store(&self, project: &mut Project) -> Result<(), &'static str> {
        let value = serde_json::to_value(self).map_err(|_| "error.store.write")?;
        project.extra.insert(KEY.into(), value);
        Ok(())
    }

    pub fn save(&mut self, schedule: Schedule, now: i64) -> Result<(), &'static str> {
        if !schedule.valid() {
            return Err("error.schedule.invalid");
        }
        if let Some(entry) = self.entries.iter_mut().find(|entry| entry.schedule.id == schedule.id) {
            if entry.schedule.recurrence != schedule.recurrence {
                entry.cursor = entry.cursor.max(now);
            }
            entry.schedule = schedule;
            return Ok(());
        }
        if self.entries.len() >= MAX_SCHEDULES {
            return Err("error.schedule.full");
        }
        self.entries.push(Entry { schedule, cursor: now, runs: Vec::new() });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    fn schedule() -> Schedule {
        Schedule {
            id: "s1".into(),
            title: "Daily report".into(),
            prompt: "Write a project report".into(),
            recurrence: Recurrence::Every { from: NOW, minutes: 60 },
            target: None,
            grace_ms: 60_000,
            paused: false,
            enabled_by_person: true,
        }
    }

    #[test]
    fn a_saved_claim_prevents_replay_and_a_manual_run_leaves_the_calendar_alone() {
        let mut book = Book::default();
        book.save(schedule(), NOW).unwrap();
        let occurrence = Due { at: NOW, missed: false };
        assert!(book.entries[0].record("r1".into(), Some(occurrence), NOW, "c1".into()).is_some());
        let mut restored: Book = serde_json::from_value(serde_json::to_value(&book).unwrap()).unwrap();
        let entry = &mut restored.entries[0];
        assert!(entry.record("r2".into(), Some(occurrence), NOW, "c2".into()).is_none());
        assert!(entry.update("r1", State::Interrupted, None));
        assert!(entry.record("r2".into(), Some(occurrence), NOW, "c2".into()).is_none());
        assert!(entry.record("r3".into(), None, NOW, "c3".into()).is_some());
        assert_eq!(entry.cursor, NOW + 1);
    }

    #[test]
    fn an_edit_does_not_discard_active_or_finished_receipts() {
        let mut book = Book::default();
        let mut spec = schedule();
        book.save(spec.clone(), NOW).unwrap();
        book.entries[0].record("r1".into(), None, NOW, "c1".into()).unwrap();
        spec.recurrence = Recurrence::Once { at: NOW + 100 };
        book.save(spec, NOW + 1).unwrap();
        let entry = &book.entries[0];
        assert_eq!(entry.cursor, NOW + 1);
        assert_eq!(entry.runs[0].id, "r1");
        assert!(entry.busy());
    }

    #[test]
    fn saving_a_draft_does_not_arm_the_clock() {
        let mut book = Book::default();
        let mut spec = schedule();
        spec.enabled_by_person = false;
        book.save(spec, NOW).unwrap();
        let entry = &mut book.entries[0];
        assert_eq!(entry.next(), None);
        assert_eq!(entry.due(NOW), None);
        assert!(entry.record("r".into(), Some(Due { at: NOW, missed: false }), NOW, "c".into()).is_none());
    }

    #[test]
    fn a_missed_occurrence_keeps_a_receipt_without_a_conversation() {
        let mut book = Book::default();
        book.save(schedule(), NOW).unwrap();
        let occurrence = Due { at: NOW, missed: true };
        let run = book.entries[0].record("r".into(), Some(occurrence), NOW + 60_001, "c".into()).unwrap();
        assert_eq!(run.state, State::Skipped);
        assert_eq!(run.conversation, None);
        assert!(!book.entries[0].busy());
    }
}
