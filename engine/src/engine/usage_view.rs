//! Small account views for the screen: the account's quota and Faber's own money have separate labels and fields.
use super::*;
use crate::account::AccountStatus;
use crate::budget::{Snap, State, elapsed};

impl Core {
    /// Whether a turn of this vendor is running now: the counter is about to rise by what it is spending.
    pub(super) fn turn_running(&self, vendor: Vendor) -> bool {
        self.live.values().any(|l| l.vendor == vendor && l.turn.is_some()) || self.helper_running(vendor) || self.aside_running(vendor)
    }

    /// The vendor’s quota as every decision (and the screen) sees it: the ledger’s snapshot, still counting while a turn of
    /// the vendor runs. A reading taken now is a floor then, so no discount is believed on it.
    pub(super) fn snap(&self, vendor: Vendor, now: f64) -> Snap {
        let mut snap = self.ledger.of(vendor).snap(now);
        snap.counting |= self.turn_running(vendor);
        snap
    }

    pub(super) fn usage(&self) -> Vec<VendorUsage> {
        let now = self.secs();
        let day = ((now + self.utc_offset as f64) / 86_400.0).floor() as i64;
        // The account view can show a confirmed Antigravity tier before a CLI refresh or quota reading.
        let connected = self.ledger.gemini.plan_seen_at.is_some().then_some(Vendor::Gemini);
        self.vendors()
            .into_iter()
            .chain(connected.filter(|g| !self.opts.clis.contains_key(g)))
            .map(|vendor| {
                let v = self.ledger.of(vendor);
                let mut snap = self.snap(vendor, now);
                if vendor == Vendor::Claude && self.opts.claude_env_billed {
                    snap.billing = Billing::UsageBilled;
                }
                let shape = v.shape();
                let outside = v.outside(now);
                let state = if snap.billing == Billing::Unknown {
                    "unknown"
                } else if self.allows(vendor, None, Purpose::UserTurn { by_hand: false }, false).is_err() {
                    "out"
                } else if snap.windows.is_empty() {
                    "unknown"
                } else {
                    match snap.state(&shape, self.utc_offset, now) {
                        State::Spare => "spare",
                        State::Normal => "ok",
                        State::Fast => "fast",
                        State::Tight => "low",
                    }
                };
                let windows = snap
                    .windows
                    .iter()
                    .map(|(name, w)| {
                        let e = elapsed(&shape, w.resets_at - w.length, now, w.resets_at, self.utc_offset);
                        let uncounted = v.uncounted(name, now);
                        WindowUsage {
                            name: name.clone(),
                            used: v.readings.get(name).map_or(w.used, |r| r.used),
                            elapsed: e,
                            expected: if w.length > 0.0 { ((now - (w.resets_at - w.length)) / w.length).clamp(0.0, 1.0) } else { e },
                            resets_at: w.resets_at,
                            read_at: w.read_at,
                            uncounted,
                        }
                    })
                    .collect();
                VendorUsage {
                    vendor,
                    plan: v.typed_plan.clone().or_else(|| v.plan.clone()),
                    state,
                    learning: v.learned.covered < 336.0 * 3600.0,
                    relearning: v.relearning(now),
                    outside_share: outside.share(),
                    foreign_use: outside.foreign,
                    overage_on: v.overage_active || v.paid_fallback == Some(true),
                    paid_possible: v.paid_fallback.unwrap_or(true),
                    billed_per_use: snap.billing == Billing::UsageBilled,
                    billing_unknown: snap.billing == Billing::Unknown,
                    ask_for_plan: snap.billing == Billing::Subscription && v.ask_for_plan(),
                    own_spend_usd: v.own_spend.get(&day).copied().unwrap_or(0.0),
                    spend_days: v.spend_days(day),
                    unmetered: v.unmetered.get(&day).copied().unwrap_or(0),
                    counting: snap.counting,
                    windows,
                }
            })
            .collect()
    }
    pub(super) fn emit_usage(&self) {
        (self.emit)(AppEvent::Usage { vendors: self.usage() });
    }
}

impl Engine {
    /// What Antigravity's account check (or later its driver's own `session/new`) found: signed in, with the plan its tier
    /// names (`signals::antigravity_plan`), makes it connected, with subscription billing only for a tier Faber recognises;
    /// signed out makes it not connected; an unsure check refreshes nothing. No process is started here.
    pub fn note_antigravity_account(&self, status: AccountStatus, plan: Option<Signals>) {
        self.with(|c| c.antigravity_checked(status, plan))
    }
    /// A turn of Antigravity ended with its CLI's out-of-quota error: out until the reset the error names, or for
    /// `AGY_BACKOFF` when it names none or one already past. Model group readings cannot clear a whole-account error.
    pub fn note_antigravity_out(&self, resets_at: Option<f64>) {
        self.with(|c| c.antigravity_out(resets_at))
    }
}

impl Core {
    pub(super) fn antigravity_out(&mut self, resets_at: Option<f64>) {
        let now = self.secs();
        let until = resets_at.filter(|t| t.is_finite() && *t > now).unwrap_or(now + crate::budget::AGY_BACKOFF);
        self.apply_signals(Vendor::Gemini, Signals { reach: Some(Reach::Out(Some(until))), ..Signals::default() });
    }

    fn antigravity_checked(&mut self, status: AccountStatus, plan: Option<Signals>) {
        let now = self.secs();
        let v = self.ledger.of_mut(Vendor::Gemini);
        match (status, plan) {
            (AccountStatus::SignedIn, Some(s)) => {
                // Marks it connected (`plan_seen_at`) even when the tier names no plan, which then reads "plan unknown": a name
                // kept from an earlier tier would show a plan this account may not have.
                v.plan_detected(s.plan.clone(), now);
                if s.plan.is_none() {
                    v.plan = None;
                    v.plan_missing();
                }
                self.apply_signals(Vendor::Gemini, Signals { plan: None, ..s });
            }
            (AccountStatus::SignedOut, _) => {
                v.plan_seen_at = None;
                v.readings.clear();
                v.zero_turn_readings.clear();
                self.quotas.retain(|(vendor, _), _| *vendor != Vendor::Gemini);
                self.apply_signals(Vendor::Gemini, Signals { billing: Some(Billing::Unknown), ..Signals::default() });
            }
            _ => v.plan_failed(),
        }
        self.save_ledger(true);
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageHistory {
    #[serde(flatten)]
    pub report: faber_engine_core::usage_history::Report,
    pub limits: Vec<VendorUsage>,
}

impl Engine {
    /// Gather saved counters off the engine lock and use live rows for conversations with newer counters in memory.
    pub async fn usage_history(
        &self,
        window: faber_engine_core::usage_history::Window,
        vendor: Option<Vendor>,
        project: Option<String>,
    ) -> Result<UsageHistory, String> {
        use faber_engine_core::usage_history::{Meter, ReplyUsage, SavedUsage, part_rows};
        let (now, input, live, limits, part_totals) = self.with(|c| {
            let now_secs = c.secs();
            let now = (now_secs * 1000.0) as u64;
            let since = window.start(now);
            let start_day = ((since as f64 / 1000.0 + c.utc_offset as f64) / 86_400.0).floor() as i64;
            let end_day = ((now_secs + c.utc_offset as f64) / 86_400.0).floor() as i64;
            let mut totals: std::collections::BTreeMap<crate::usage::UsagePart, crate::usage::PartTotals> =
                std::collections::BTreeMap::new();
            // The vendor ledger is account-wide, so per-part totals apply only to unfiltered (all-projects) views.
            if project.is_none() {
                let vendors_to_sum: Vec<Vendor> = match vendor {
                    Some(v) => vec![v],
                    None => vec![Vendor::Claude, Vendor::Codex, Vendor::Gemini],
                };
                for v in vendors_to_sum {
                    for (part, t) in c.ledger.of(v).part_totals(start_day, end_day) {
                        totals.entry(part).or_default().merge(&t);
                    }
                }
            }
            let input = c.store.usage_input(since, project.as_deref());
            let live = c
                .convs
                .values()
                .filter(|thread| !thread.temporary && thread.updated_at >= since)
                .filter(|thread| project.as_deref().is_none_or(|id| thread.project_id.as_deref() == Some(id)))
                .map(|thread| SavedUsage {
                    id: thread.id.clone(),
                    project_id: thread.project_id.clone(),
                    messages: thread.messages.iter().filter(|message| message.at >= since).map(ReplyUsage::from_message).collect(),
                })
                .collect();
            (now, input, live, c.usage(), totals)
        });
        self.runtime
            .spawn_blocking(move || {
                let mut meter = Meter::new(window, now, vendor);
                input.collect(&mut meter, live);
                let mut report = meter.finish();
                let (parts, overhead_usd) = part_rows(part_totals);
                report.parts = parts;
                report.overhead_usd = overhead_usd;
                UsageHistory { report, limits }
            })
            .await
            .map_err(|_| "error.store.corrupt".into())
    }
}

#[cfg(test)]
mod usage_history_tests {
    use super::*;
    use faber_engine_core::usage_history::Window;

    #[tokio::test]
    async fn the_live_conversation_replaces_its_saved_usage_once() {
        let directory = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&directory);
        engine.with(|core| {
            let at = (core.secs() * 1000.0) as u64;
            let id = core.blank(Area::Chat, None);
            let thread = core.convs.get_mut(&id).unwrap();
            let mut reply = Message::new("reply".into(), Role::Assistant, "Answer".into(), at);
            reply.vendor = Some(Vendor::Claude);
            reply.input_tokens = Some(50);
            reply.output_tokens = Some(10);
            reply.cache_read_tokens = Some(25);
            thread.messages.push(reply);
            thread.updated_at = at;
            core.store.save_checked(thread).unwrap();
            thread.messages[0].input_tokens = Some(100);
        });
        let usage = engine.usage_history(Window::Hours24, Some(Vendor::Claude), None).await.unwrap();
        assert_eq!(usage.report.total.replies, 1);
        assert_eq!(usage.report.total.input_tokens, 100);
        assert_eq!(usage.report.total.cache_hit_share, Some(0.25));
        engine.shutdown();
    }
}
