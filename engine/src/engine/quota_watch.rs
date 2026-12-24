//! Keeping the quota readings fresh without asking a model anything. Claude Code answers `/usage` itself; Codex's server
//! answers `account/rateLimits/read`. Antigravity answers a structured local `/usage`. (A Claude Code whose `/usage`
//! prints no percentages is read by one tiny request instead, `account::claude_probe`.) The short-lived hidden processes run on
//! `cadence.rs`: at start, on a timer, after a request ends, on focus and on wake. Readings that arrive during a request
//! (Claude's rate-limit events, Codex's rate-limit updates) go through the same `note_quota`.

use super::*;
use crate::account::{UsageRead, claude_probe, claude_usage};
use crate::ledger::VendorLedger;

/// Whether a vendor's quota is read at its short gap instead of every quarter of an hour (R580): one of its turns runs, or
/// its own work that ended within `FAST_FOR` needs a reading; and a known window expired or was read before the gap.
/// Without the bound an account whose readings keep failing would be read fast for ever.
fn reads_fast(ledger: &VendorLedger, running: bool, gap: f64, now: f64) -> bool {
    let newest = ledger.work.iter().map(|w| w.finished).chain(ledger.folded.iter().map(|f| f.finished)).fold(f64::MIN, f64::max);
    let expired = ledger.readings.values().any(|r| r.resets_at <= now);
    let recent = (expired || ledger.counting(now)) && (0.0..=crate::cadence::FAST_FOR).contains(&(now - newest));
    (running || recent) && (expired || ledger.readings.values().any(|r| now - r.read_at >= gap))
}

const CLAUDE_TIMEOUT: Duration = Duration::from_secs(45);
const CODEX_TIMEOUT: Duration = Duration::from_secs(20);
const ANTIGRAVITY_TIMEOUT: Duration = Duration::from_secs(12);

/// Marks a vendor’s reading as under way for exactly as long as the task that does it lives: whichever way that task ends
/// (an answer, a failure, the engine going away, a panic), the mark is lifted, so a vendor is never left unread for good.
struct InFlight {
    core: std::sync::Weak<super::slow_lock::Timed<Core>>,
    vendor: Vendor,
}

impl Drop for InFlight {
    fn drop(&mut self) {
        if let Some(core) = self.core.upgrade() {
            let mut c = core.lock().unwrap_or_else(|e| e.into_inner());
            c.reading.remove(&self.vendor);
            c.read_quotas(vec![]);
        }
    }
}

/// How old the CLI's word that extra usage is off may be for a probe to rely on it. Every turn and every probe renews it.
const PROBE_FRESH: f64 = 3600.0;

/// Whether a Claude request made only to read the windows can never be charged: not billed by use, not drawing on extra
/// usage, and extra usage said to be off within the last hour and no earlier than the last probe that gave no clean
/// reading (`unfinished_at`), so a request past the limit is refused, not paid. Nothing known is no probe: it then waits for
/// a real turn to say so. Left open: extra usage switched on in that hour while a window is out, at most one probe of under
/// US$0.005, after which its own event stops the next.
fn probe_is_free(v: &VendorLedger, now: f64, unfinished_at: f64) -> bool {
    v.billing != Billing::UsageBilled
        && !v.overage_active
        && v.paid_fallback == Some(false)
        && v.paid_fallback_at.is_some_and(|at| at >= unfinished_at && (0.0..PROBE_FRESH).contains(&(now - at)))
}

impl Core {
    /// Queues one reading per named vendor and runs them one at a time.
    pub(super) fn read_quotas(&mut self, vendors: Vec<Vendor>) {
        if self.closing {
            return;
        }
        for vendor in vendors {
            if !self.reading.contains(&vendor) {
                self.ledger.of_mut(vendor).refresh_pending = true;
            }
        }
        if !self.reading.is_empty() {
            return;
        }
        for vendor in Vendor::ALL {
            if !std::mem::take(&mut self.ledger.of_mut(vendor).refresh_pending) {
                continue;
            }
            let Some(cli) = self.opts.clis.get(&vendor).cloned() else { continue };
            // Claude's reset times are printed in the PC's own time: nothing is read until the screen has said what that is.
            if (vendor == Vendor::Claude && (!self.offset_known || self.usage_command_spent)) || !self.reading.insert(vendor) {
                continue;
            }
            let (me, spawn, cwd, windows) = (self.me.clone(), self.opts.spawn.clone(), self.opts.data_dir.clone(), self.opts.windows);
            let (now, offset) = (self.secs(), self.utc_offset);
            let in_flight = InFlight { core: me.clone(), vendor };
            self.opts.runtime.spawn(async move {
                let _in_flight = in_flight;
                match vendor {
                    Vendor::Claude => {
                        let mut read = claude_usage(&cli, &spawn, &cwd, CLAUDE_TIMEOUT, now, offset).await;
                        if read == UsageRead::NoWindows {
                            let events = account::claude_limits(&cli, &spawn, &cwd, CLAUDE_TIMEOUT).await;
                            if !events.is_empty() {
                                let Some(core) = me.upgrade() else { return };
                                let mut c = core.lock().unwrap_or_else(|e| e.into_inner());
                                c.zero_turn_checked(vendor, events);
                                c.reading_done(vendor);
                                return;
                            }
                        }
                        // A Claude Code whose `/usage` prints no percentages is read by its smallest real request instead. That
                        // request is a model turn, so its windows are never zero-turn evidence (R131).
                        let probed = read == UsageRead::NoWindows
                            && me.upgrade().is_some_and(|core| {
                                let c = core.lock().unwrap_or_else(|e| e.into_inner());
                                probe_is_free(c.ledger.of(vendor), c.secs(), c.probe_unfinished_at)
                            });
                        let mut said = None;
                        if probed {
                            let (found, signals) = claude_probe(&cli, &spawn, &cwd, CLAUDE_TIMEOUT).await;
                            read = if found.is_empty() { UsageRead::Failed } else { UsageRead::Windows(found) };
                            said = Some(signals).filter(|s| !s.is_empty());
                        }
                        let Some(core) = me.upgrade() else { return };
                        let mut c = core.lock().unwrap_or_else(|e| e.into_inner());
                        if probed && read == UsageRead::Failed {
                            c.probe_unfinished_at = c.secs();
                        }
                        if let Some(signals) = said {
                            c.note_account_event(vendor, EngineEvent::Signals(signals));
                        }
                        match read {
                            UsageRead::Windows(found) => {
                                let now = c.secs();
                                let events: Vec<_> = found
                                    .into_iter()
                                    .map(|(window, used, resets_at)| EngineEvent::Quota {
                                        window: window.into(),
                                        used,
                                        resets_at: c.ledger.of(vendor).canonical_reset(window, resets_at, now),
                                    })
                                    .collect();
                                if probed {
                                    events.into_iter().for_each(|event| c.note_account_event(vendor, event));
                                } else {
                                    c.zero_turn_checked(vendor, events);
                                }
                                c.reading_done(vendor);
                            }
                            UsageRead::Spent => c.usage_command_spent = true,
                            UsageRead::NoWindows | UsageRead::Failed => {}
                        }
                    }
                    Vendor::Codex => {
                        let events = read_codex_limits(&cli.command, &cwd, windows, spawner(&spawn, &cli), CODEX_TIMEOUT).await;
                        let Some(core) = me.upgrade() else { return };
                        let mut c = core.lock().unwrap_or_else(|e| e.into_inner());
                        // A reading every few minutes must not make three quick failures ask the person which plan they have: a
                        // failed read counts against the plan at most once per plan check interval.
                        let now = c.secs();
                        if !events.is_empty() || !(0.0..PLAN_EVERY).contains(&(now - c.codex_failed_at)) {
                            c.codex_failed_at = now;
                            c.codex_plan_checked(events);
                        }
                        c.emit_usage();
                    }
                    // The model on this PC has no quota.
                    Vendor::Local => {}
                    Vendor::Gemini => {
                        let Some(windows) = account::antigravity_quota(&cli, &spawn, &cwd, ANTIGRAVITY_TIMEOUT).await else { return };
                        let Some(core) = me.upgrade() else { return };
                        let mut c = core.lock().unwrap_or_else(|e| e.into_inner());
                        if c.opts.clis.get(&vendor) != Some(&cli) || c.ledger.of(vendor).plan_seen_at.is_none() {
                            return;
                        }
                        let now = c.secs();
                        let live: BTreeMap<_, _> = windows
                            .into_iter()
                            .filter(|(_, _, reset)| *reset > now)
                            .map(|(window, used, resets_at)| (window, EngineEvent::Quota { window: window.into(), used, resets_at }))
                            .collect();
                        c.quotas.retain(|(v, window), _| *v != vendor || live.contains_key(window.as_str()));
                        let ledger = c.ledger.of_mut(vendor);
                        ledger.readings.retain(|window, _| live.contains_key(window.as_str()));
                        ledger.zero_turn_readings.retain(|window, _| live.contains_key(window.as_str()));
                        if live.is_empty() {
                            c.emit_usage();
                        }
                        c.zero_turn_checked(vendor, live.into_values().collect());
                    }
                }
            });
            break;
        }
    }

    /// Something happened that makes a fresh reading worth having (a request ended). The shared debounce decides.
    pub(super) fn quota_event(&mut self) {
        if !self.watching {
            return;
        }
        // Observe a wake before this event can consume the shared reading debounce.
        self.quota_tick();
        let (now, vendors) = (self.secs(), self.vendors());
        let due = self.cadence.event(now, &vendors);
        self.read_quotas(due);
    }

    /// The watcher's look at the clock.
    pub(super) fn quota_tick(&mut self) {
        let (now, vendors) = (self.secs(), self.vendors());
        let fast = |v: &Vendor| reads_fast(self.ledger.of(*v), self.turn_running(*v), crate::cadence::gap(*v), now);
        let counting: Vec<Vendor> = vendors.iter().copied().filter(fast).collect();
        let due = self.cadence.tick_counting(now, &vendors, &counting);
        for (vendor, reason) in &due {
            if *reason == crate::cadence::Reason::Wake {
                let ledger = self.ledger.of_mut(*vendor);
                ledger.outside_since = now.round();
                for reading in ledger.readings.values_mut() {
                    reading.read_at = reading.read_at.min(now - crate::budget::STALE_SECS - 1.0);
                }
                ledger.zero_turn_readings.clear();
            }
        }
        if due.iter().any(|(_, reason)| *reason == crate::cadence::Reason::Wake) {
            self.emit_usage();
        }
        let due = due.into_iter().map(|(v, _)| v).collect();
        self.read_quotas(due);
    }
}

impl Engine {
    pub(super) fn refresh_project_folders(&self) {
        let start = self.with(|c| {
            c.project_refresh_generation = c.project_refresh_generation.wrapping_add(1);
            if c.project_refresh_running {
                return false;
            }
            c.project_refresh_running = true;
            true
        });
        if !start {
            return;
        }
        let weak = std::sync::Arc::downgrade(&self.core);
        self.runtime.spawn_blocking(move || {
            loop {
                let Some(core) = weak.upgrade() else { return };
                let (generation, projects, previous) = {
                    let c = core.lock().unwrap_or_else(|e| e.into_inner());
                    let previous = c.project_states.lock().unwrap_or_else(|e| e.into_inner()).clone();
                    (c.project_refresh_generation, c.store.projects(), previous)
                };
                let checked = crate::project::with_folder_states(projects);
                let mut c = core.lock().unwrap_or_else(|e| e.into_inner());
                if generation != c.project_refresh_generation {
                    continue;
                }
                let current = c.store.projects();
                let mut states = c.project_states.lock().unwrap_or_else(|e| e.into_inner());
                let mut changed = false;
                for project in checked {
                    if current.iter().any(|p| p.id == project.id && p.path == project.path)
                        && states.get(&project.id) == previous.get(&project.id)
                    {
                        changed |= states.insert(project.id.clone(), project.folder_now()) != Some(project.folder_now());
                    }
                }
                states.retain(|id, _| current.iter().any(|p| &p.id == id));
                drop(states);
                c.project_refresh_running = false;
                if changed {
                    c.list_changed();
                }
                return;
            }
        });
    }

    /// The window was shown, hidden or focused (the screen says). Gaining focus reads at once; while hidden, readings slow down.
    pub fn set_attention(&self, visible: bool, focused: bool) {
        if focused {
            self.refresh_git();
            self.refresh_project_folders();
        }
        self.with(|c| {
            if !c.watching {
                return;
            }
            c.quota_tick();
            let (now, vendors) = (c.secs(), c.vendors());
            let due = c.cadence.attention(now, &vendors, visible, focused);
            c.read_quotas(due);
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: f64 = 1_791_620_000.0;

    fn said_off(at: f64) -> VendorLedger {
        VendorLedger { billing: Billing::Subscription, paid_fallback: Some(false), paid_fallback_at: Some(at), ..Default::default() }
    }

    #[test]
    fn a_probe_runs_only_where_it_cannot_be_charged() {
        assert!(!probe_is_free(&VendorLedger::default(), NOW, f64::MIN), "nothing known");
        assert!(probe_is_free(&said_off(NOW - 600.0), NOW, f64::MIN), "extra usage said to be off lately");
        assert!(!probe_is_free(&said_off(NOW - 2.0 * PROBE_FRESH), NOW, f64::MIN), "said too long ago, before a restart say");
        assert!(!probe_is_free(&said_off(NOW + 600.0), NOW, f64::MIN), "said in the future: a clock set back");
        let mut on = said_off(NOW - 600.0);
        on.paid_fallback = Some(true);
        assert!(!probe_is_free(&on, NOW, f64::MIN), "extra usage may answer");
        on.paid_fallback = None;
        assert!(!probe_is_free(&on, NOW, f64::MIN), "extra usage not ruled out");
        let mut extra = said_off(NOW - 600.0);
        extra.overage_active = true;
        assert!(!probe_is_free(&extra, NOW, f64::MIN), "extra usage is running");
        let mut billed = said_off(NOW - 600.0);
        billed.billing = Billing::UsageBilled;
        assert!(!probe_is_free(&billed, NOW, f64::MIN), "every request is paid");
        assert!(!probe_is_free(&said_off(NOW - 600.0), NOW, NOW - 300.0), "a probe gave no clean reading since: what it saw is lost");
        assert!(probe_is_free(&said_off(NOW - 600.0), NOW, NOW - 600.0), "word from that same probe counts");
    }

    #[test]
    fn a_vendor_is_read_fast_only_while_recent_work_is_uncounted_on_a_reading_older_than_the_gap() {
        let read = |at: f64| {
            let mut v = VendorLedger { lag: 600.0, ..Default::default() };
            v.record("five_hour", 0.10, NOW + 10_000.0, at, 0);
            v
        };
        let worked = |mut v: VendorLedger, finished: f64| {
            v.worked(crate::ledger::Work { start: finished - 60.0, finished, model: "m".into(), cost: None, incomplete: false }, finished);
            v
        };
        assert!(!reads_fast(&read(NOW - 600.0), false, 300.0, NOW), "nothing uncounted, no turn: the quarter of an hour");
        assert!(reads_fast(&worked(read(NOW - 300.0), NOW - 100.0), false, 300.0, NOW), "work just ended on a reading five minutes old");
        assert!(!reads_fast(&worked(read(NOW - 299.0), NOW - 100.0), false, 300.0, NOW), "the reading is newer than the gap");
        assert!(reads_fast(&read(NOW - 300.0), true, 300.0, NOW), "a turn runs and its stream has not refreshed the reading");
        assert!(!reads_fast(&read(NOW - 10.0), true, 300.0, NOW), "a turn runs and its stream keeps the reading fresh");
        // Readings that keep failing never settle the work: the fast readings stop half an hour after it ended.
        let stuck = worked(read(NOW - 4000.0), NOW - 1800.0);
        assert!(stuck.counting(NOW + 1.0) && reads_fast(&stuck, false, 300.0, NOW));
        assert!(!reads_fast(&stuck, false, 300.0, NOW + 1.0));
        assert!(
            !reads_fast(&worked(VendorLedger { lag: 600.0, ..Default::default() }, NOW - 100.0), true, 300.0, NOW),
            "never read: the timer's turn"
        );
    }

    #[test]
    fn a_vendor_with_work_keeps_the_short_gap_when_a_known_window_expires() {
        for gap in [crate::cadence::CLAUDE_GAP, crate::cadence::CODEX_GAP] {
            let mut ledger = VendorLedger::default();
            ledger.record("five_hour", 0.86, NOW, NOW - gap - 1.0, 0);
            ledger.record("seven_day", 0.12, NOW + 3600.0, NOW - 11.0, 0);
            assert!(!reads_fast(&ledger, false, gap, NOW), "an idle account still waits");
            ledger.worked(
                crate::ledger::Work { start: NOW - 60.0, finished: NOW - 10.0, model: "m".into(), cost: None, incomplete: false },
                NOW,
            );
            assert!(reads_fast(&ledger, false, gap, NOW), "recent work needs the new window");
            assert!(!reads_fast(&ledger, false, gap, NOW + crate::cadence::FAST_FOR), "the retry window stays bounded");
        }
    }
}
