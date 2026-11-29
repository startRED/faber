//! Timing shared by the two browser shells. Each conversation keeps its latest pending edit.
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::Instant;

pub const DEBOUNCE: Duration = Duration::from_millis(1500);
pub const RELOAD_INTERVAL: Duration = Duration::from_secs(3);
pub const CAPTURE_INTERVAL: Duration = Duration::from_secs(10);

pub type ReloadClock = Arc<Mutex<Clock<()>>>;
pub type ReloadClocks = HashMap<String, ReloadClock>;

pub fn local(url: &str) -> bool {
    super::local_app_url(url).is_some_and(|url| matches!(url.host_str(), Some("localhost" | "127.0.0.1")))
}

pub struct Clock<T> {
    pending: Option<(Instant, T)>,
    waiting: bool,
    reloaded: Option<Instant>,
    captured: Option<Instant>,
}

impl<T> Default for Clock<T> {
    fn default() -> Self {
        Self { pending: None, waiting: false, reloaded: None, captured: None }
    }
}

impl<T> Clock<T> {
    pub fn edited(&mut self, now: Instant, tab: T) {
        self.pending = Some((now + DEBOUNCE, tab));
    }

    pub fn start(&mut self, live: bool) -> bool {
        if !live || self.waiting || self.pending.is_none() {
            return false;
        }
        self.waiting = true;
        true
    }

    pub fn deadline(&self) -> Option<Instant> {
        let (debounced, _) = self.pending.as_ref()?;
        Some(self.reloaded.map_or(*debounced, |last| (*debounced).max(last + RELOAD_INTERVAL)))
    }

    pub fn pause(&mut self) {
        self.waiting = false;
    }

    pub fn take_ready(&mut self, now: Instant) -> Option<T> {
        if now < self.deadline()? {
            return None;
        }
        self.waiting = false;
        self.pending.take().map(|(_, tab)| tab)
    }

    pub fn newer_edit(&self) -> bool {
        self.pending.is_some()
    }

    pub fn reloaded(&mut self, now: Instant) {
        self.reloaded = Some(now);
    }

    pub fn capture_at(&self, settled: Instant) -> Instant {
        self.captured.map_or(settled, |last| settled.max(last + CAPTURE_INTERVAL))
    }

    pub fn captured(&mut self, now: Instant) {
        self.captured = Some(now);
    }
}
