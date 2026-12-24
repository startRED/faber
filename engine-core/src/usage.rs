//! The cost of one turn, from the figures a CLI reports.
//!
//! Claude Code's `total_cost_usd` is cumulative for the conversation, even across a resume, while `usage` is for the turn.
//! The engine keeps the last total it trusted and a turn costs the difference.

use crate::model::Vendor;
use serde::{Deserialize, Serialize};

/// Pinned by daily mission allocations; pricing continues to use the single table below.
pub const RATE_DATE: &str = "2026-10-12";

/// The last cumulative cost a CLI session reported.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CostBase {
    /// The CLI session id the total belongs to.
    pub session: String,
    pub total: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Settled {
    /// What this turn cost, when it can be known.
    pub cost: Option<f64>,
    /// The base to keep from now on; None leaves the old one alone.
    pub base: Option<CostBase>,
}

/// `total` is None when the result carried no counters (an aborted turn reports 0 and an empty usage): that is "no
/// information", never a reset. `fresh` is true when the CLI session started in this conversation without a resume.
pub fn settle(base: Option<&CostBase>, session: &str, fresh: bool, total: Option<f64>) -> Settled {
    let Some(total) = total.filter(|t| t.is_finite() && *t >= 0.0) else { return Settled { cost: None, base: None } };
    let cost = match base {
        Some(b) if b.session == session => (total >= b.total).then_some(total - b.total),
        // A CLI session of its own starts again from zero.
        Some(_) => Some(total),
        None if fresh => Some(total),
        // A resumed session this engine has no base for (a conversation saved before the base existed): the total is
        // not this turn's, but it is the base from now on.
        None => None,
    };
    Settled { cost, base: Some(CostBase { session: session.to_string(), total }) }
}

/// The part of a turn's prompt that came from the CLI's cache; None when the turn had no prompt.
pub fn cache_share(input: u64, read: u64) -> Option<f64> {
    (input > 0).then_some(read as f64 / input as f64)
}

/// Below this share of the prompt read from cache, something is probably breaking the prefix (Anthropic's guidance: agent
/// loops read a median 84%; under about 80% a change of model, effort or tools mid-session is the usual suspect).
const CACHE_HEALTHY: f64 = 0.8;
/// A smaller prompt is too small for the share to mean anything.
const CACHE_MIN_INPUT: u64 = 2048;

/// True when a turn's cache use is worth a line in the local cache-health log: not the first turn of a fresh process (its
/// cache is empty by definition), a prompt big enough to judge, and a share under the healthy mark.
pub fn worth_logging(input: u64, read: u64, cold: bool) -> bool {
    !cold && input >= CACHE_MIN_INPUT && cache_share(input, read).is_some_and(|share| share < CACHE_HEALTHY)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn near(got: Option<f64>, want: f64) {
        assert!((got.expect("a cost") - want).abs() < 1e-9, "{got:?} is not {want}");
    }

    fn base(session: &str, total: f64) -> CostBase {
        CostBase { session: session.into(), total }
    }

    #[test]
    fn antigravity_turns_and_reads_are_priced() {
        // One million fresh input tokens and a hundred thousand output on Neon high: US$3 + US$1.50.
        near(api_price("gemini-4-neon-high", 1_000_000, 100_000, 0, 0, 0), 4.5);
        near(api_price("gemini-4-hydrogen-low", 1_000_000, 0, 0, 0, 0), 1.5);
        near(api_price("gemini-4-carbon-high", 0, 1_000_000, 0, 0, 0), 20.0);
        let neon = crate::route::PROFILES.iter().find(|p| p.model == "gemini-4-neon").unwrap();
        assert!(crate::route::read_cost(neon, &crate::route::Reading { fresh: 200_000, held: 0, on: None }) > 0.0, "a long read costs");
    }

    #[test]
    fn the_first_turn_of_a_new_session_costs_its_whole_total() {
        let s = settle(None, "s1", true, Some(0.00018326));
        near(s.cost, 0.00018326);
        assert_eq!(s.base, Some(base("s1", 0.00018326)));
    }

    #[test]
    fn a_resumed_turn_costs_the_difference() {
        // claude/resume.jsonl after claude/interrupt.jsonl: 0.00023211 in all, 0.00018326 of it from the earlier process.
        let s = settle(Some(&base("s1", 0.00018326)), "s1", false, Some(0.00023211));
        near(s.cost, 0.00004885);
        assert_eq!(s.base, Some(base("s1", 0.00023211)));
    }

    #[test]
    fn an_aborted_result_changes_nothing() {
        let old = base("s1", 0.5);
        assert_eq!(settle(Some(&old), "s1", false, None), Settled { cost: None, base: None });
    }

    #[test]
    fn a_new_session_id_starts_again_from_zero() {
        let s = settle(Some(&base("s1", 0.5)), "s2", false, Some(0.01));
        near(s.cost, 0.01);
        assert_eq!(s.base, Some(base("s2", 0.01)));
    }

    #[test]
    fn a_total_that_goes_down_inside_one_session_is_not_a_cost() {
        let s = settle(Some(&base("s1", 0.5)), "s1", false, Some(0.2));
        assert_eq!(s.cost, None);
        assert_eq!(s.base, Some(base("s1", 0.2)), "the lower total is the base from now on");
    }

    #[test]
    fn a_resumed_session_without_a_base_costs_nothing_known_but_sets_the_base() {
        let s = settle(None, "s1", false, Some(0.3));
        assert_eq!(s.cost, None);
        assert_eq!(s.base, Some(base("s1", 0.3)));
    }

    #[test]
    fn nonsense_totals_are_ignored() {
        assert_eq!(settle(None, "s", true, Some(f64::NAN)).base, None);
        assert_eq!(settle(None, "s", true, Some(-1.0)).base, None);
    }
}

/// API-equivalent USD from the reported token kinds, at published standard prices checked on 2026-10-12 (GPT-6.2 on 2026-11-17, Gemini 4 on 2026-11-30).
/// Sources: https://developers.openai.com/api/docs/pricing and
/// https://platform.claude.com/docs/en/about-claude/pricing. Input includes both cache categories.
pub fn api_price(model: &str, input: u64, output: u64, read: u64, write: u64, write_1h: u64) -> Option<f64> {
    api_price_for_prompt(model, input, output, read, write, write_1h, input)
}

/// Price a counter delta at its request's context tier; a turn may contain many short requests.
pub fn api_price_for_prompt(model: &str, input: u64, output: u64, read: u64, write: u64, write_1h: u64, prompt: u64) -> Option<f64> {
    let (mut base, mut hit, mut creation, mut hour, mut answer) = match model {
        m if m.starts_with("gpt-6-astra") => (10.0, 1.0, 12.5, 12.5, 50.0),
        m if m.starts_with("gpt-6.3-astra") => (8.0, 0.4, 10.0, 10.0, 40.0),
        m if m.starts_with("gpt-6.2-astra") => (8.0, 0.4, 10.0, 10.0, 40.0),
        m if m.starts_with("gpt-6.2-sol") => (2.0, 0.1, 2.5, 2.5, 10.0),
        m if m.starts_with("gpt-6.1-sol") => (2.0, 0.1, 2.5, 2.5, 10.0),
        m if m.starts_with("gpt-6.1-terra") => (1.0, 0.05, 1.25, 1.25, 5.0),
        m if m.starts_with("gpt-6-luna") => (0.1, 0.01, 0.125, 0.125, 0.5),
        m if m.starts_with("claude-fable-5-2") => (8.0, 0.2, 10.0, 16.0, 40.0),
        m if m.starts_with("claude-opus-5-6") => (4.0, 0.2, 5.0, 8.0, 20.0),
        m if m.starts_with("claude-sonnet-5-6") => (2.0, 0.1, 2.5, 4.0, 10.0),
        m if m.starts_with("claude-opus-5-5") => (4.0, 0.2, 5.0, 8.0, 20.0),
        m if m.starts_with("claude-sonnet-5-5") => (2.0, 0.1, 2.5, 4.0, 10.0),
        m if m.starts_with("claude-haiku-5-5") && prompt > 100_000 => (0.5, 0.05, 0.625, 1.0, 2.5),
        m if m.starts_with("claude-haiku-5-5") => (0.1, 0.01, 0.125, 0.2, 0.5),
        // Antigravity ids carry the effort (`gemini-4-neon-high`). Standard API prices, cache reads as listed on
        // 2026-12-21, and no separate cache-write price.
        m if m.starts_with("gemini-4-carbon") => (4.0, 0.2, 4.0, 4.0, 20.0),
        m if m.starts_with("gemini-4-neon") => (3.0, 0.15, 3.0, 3.0, 15.0),
        m if m.starts_with("gemini-helium") => (1.5, 0.075, 1.5, 1.5, 7.5),
        m if m.starts_with("gemini-4-hydrogen") => (1.5, 0.075, 1.5, 1.5, 7.5),
        _ => return None,
    };
    if model.starts_with("gpt-6") && prompt > 272_000 {
        base *= 2.0;
        hit *= 2.0;
        creation *= 2.0;
        hour *= 2.0;
        answer *= 1.5;
    }
    let fresh = input.checked_sub(read.checked_add(write)?)?;
    let short = write.checked_sub(write_1h)?;
    if input == 0 && output == 0 {
        return None;
    }
    Some((fresh as f64 * base + read as f64 * hit + short as f64 * creation + write_1h as f64 * hour + output as f64 * answer) / 1e6)
}

/// A fresh auxiliary session has only one request: its native API-rated total is that request's own cost.
/// Claude's native total includes sub-model work and its cache lifetimes; Codex is priced from its token deltas.
pub fn fresh_price(event: &crate::events::EngineEvent, model: &str) -> (Option<f64>, bool) {
    use crate::events::EngineEvent;
    let EngineEvent::Done {
        cost_total_usd,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_write_tokens,
        cache_write_1h_tokens,
        incomplete,
        ..
    } = event
    else {
        return (None, true);
    };
    let native = cost_total_usd.filter(|cost| cost.is_finite() && *cost >= 0.0);
    let cost = native.or_else(|| {
        api_price_for_prompt(
            model,
            *input_tokens,
            *output_tokens,
            *cache_read_tokens,
            *cache_write_tokens,
            *cache_write_1h_tokens,
            if model.starts_with("gpt-") { 0 } else { *input_tokens },
        )
    });
    (cost, cost.is_none() || ((native.is_none() || model.starts_with("gpt-")) && *incomplete))
}

#[cfg(test)]
mod price_tests {
    use super::*;
    #[test]
    fn all_cache_kinds_are_priced_without_counting_them_twice() {
        let sol = api_price("gpt-6.1-sol", 1_000_000, 100_000, 600_000, 200_000, 0).unwrap();
        assert!((sol - 3.42).abs() < 1e-9);
        let short = api_price("gpt-6.1-sol", 100_000, 10_000, 60_000, 20_000, 0).unwrap();
        assert!((short - 0.196).abs() < 1e-9);
        let terra = api_price("gpt-6.1-terra", 1_000_000, 100_000, 600_000, 200_000, 0).unwrap();
        assert!((terra - 1.71).abs() < 1e-9);
        let astra = api_price("gpt-6.2-astra", 100_000, 10_000, 60_000, 0, 0).unwrap();
        assert!((astra - 0.744).abs() < 1e-9);
        assert_eq!(api_price("gpt-6.2-sol", 100_000, 10_000, 60_000, 20_000, 0), Some(short));
        let haiku = api_price("claude-haiku-5-5", 3120, 73, 535, 2583, 2583).unwrap();
        assert!((haiku - 0.00055865).abs() < 1e-9);
        assert_eq!(api_price("unknown", 100, 10, 0, 0, 0), None);
        assert_eq!(api_price("gpt-6.1-sol", 100, 10, 101, 0, 0), None);
    }
}

#[cfg(test)]
mod cache_tests {
    use super::*;

    #[test]
    fn the_cache_share_is_the_part_of_the_prompt_read_from_cache() {
        assert_eq!(cache_share(0, 0), None);
        assert_eq!(cache_share(10_000, 8_400), Some(0.84));
        assert_eq!(cache_share(4, 0), Some(0.0));
    }

    #[test]
    fn only_a_warm_turn_with_a_big_prompt_and_a_low_share_is_logged() {
        assert!(worth_logging(10_000, 5_000, false));
        assert!(!worth_logging(10_000, 8_000, false), "80% is healthy");
        assert!(worth_logging(10_000, 7_999, false));
        assert!(!worth_logging(10_000, 0, true), "the first turn of a fresh process has no cache to read");
        assert!(!worth_logging(2_047, 0, false), "a small prompt says nothing");
        assert!(worth_logging(2_048, 0, false));
        assert!(!worth_logging(0, 0, false));
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowUsage {
    pub name: String,
    pub used: f64,
    /// The share of the window gone, weighted by when the person usually works: what pacing decisions use.
    pub elapsed: f64,
    /// The share of the window's time gone, plain clock time (R88's daily line): the mark on the screen's bar, so it agrees
    /// with "resets in" beside it.
    pub expected: f64,
    pub resets_at: f64,
    /// When the vendor's counter was read, Unix seconds. `used` is that reading as it was, never adjusted.
    pub read_at: f64,
    /// The share Faber's own recent work adds that the reading does not hold yet; only where a measured conversion exists.
    pub uncounted: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VendorUsage {
    pub vendor: Vendor,
    pub plan: Option<String>,
    pub state: &'static str,
    pub learning: bool,
    pub relearning: bool,
    pub outside_share: Option<f64>,
    pub foreign_use: bool,
    pub overage_on: bool,
    pub billed_per_use: bool,
    pub billing_unknown: bool,
    pub ask_for_plan: bool,
    pub paid_possible: bool,
    pub own_spend_usd: f64,
    pub spend_days: Vec<(i64, f64, u32)>,
    pub unmetered: u32,
    /// Faber's own recent work may not be in the readings yet (or is running now): they may still rise.
    pub counting: bool,
    pub windows: Vec<WindowUsage>,
}

/// Which part of Faber triggered an AI call (meta-harness cost ledger: "every part pays its way", R602).
/// `Main` is the person's own turn; every other variant is overhead Faber added on top.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UsagePart {
    Main,
    Router,
    Clarify,
    Title,
    Plan,
    Compact,
    Review,
    Helper,
    SecondOpinion,
    Aside,
    CreativeJudge,
    Recovery,
    Lesson,
    Watcher,
}

impl UsagePart {
    /// Stable wire/storage key so unknown future parts deserialize cleanly without corrupting `budget.json`.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Main => "main",
            Self::Router => "router",
            Self::Clarify => "clarify",
            Self::Title => "title",
            Self::Plan => "plan",
            Self::Compact => "compact",
            Self::Review => "review",
            Self::Helper => "helper",
            Self::SecondOpinion => "secondOpinion",
            Self::Aside => "aside",
            Self::CreativeJudge => "creativeJudge",
            Self::Recovery => "recovery",
            Self::Lesson => "lesson",
            Self::Watcher => "watcher",
        }
    }

    pub fn from_key(key: &str) -> Option<Self> {
        Some(match key {
            "main" => Self::Main,
            "router" => Self::Router,
            "clarify" => Self::Clarify,
            "title" => Self::Title,
            "plan" => Self::Plan,
            "compact" => Self::Compact,
            "review" => Self::Review,
            "helper" => Self::Helper,
            "secondOpinion" => Self::SecondOpinion,
            "aside" => Self::Aside,
            "creativeJudge" => Self::CreativeJudge,
            "recovery" => Self::Recovery,
            "lesson" => Self::Lesson,
            "watcher" => Self::Watcher,
            _ => return None,
        })
    }

    /// True when Faber added this call on top of the person's own main turn.
    pub fn is_overhead(self) -> bool {
        self != Self::Main
    }
}

/// Aggregated calls and API-equivalent spend for one `UsagePart`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PartTotals {
    pub calls: u64,
    pub api_value_usd: f64,
    pub unmetered: u32,
}

impl PartTotals {
    pub fn add(&mut self, cost: Option<f64>, incomplete: bool) {
        self.calls = self.calls.saturating_add(1);
        if let Some(c) = cost.filter(|c| c.is_finite() && *c >= 0.0) {
            self.api_value_usd = (self.api_value_usd + c).min(f64::MAX);
        }
        if incomplete || cost.is_none() {
            self.unmetered = self.unmetered.saturating_add(1);
        }
    }

    /// Settle late cost for a call already counted as unmetered without incrementing `calls` a second time.
    pub fn settle_late_cost(&mut self, cost: Option<f64>) {
        if let Some(c) = cost.filter(|c| c.is_finite() && *c >= 0.0) {
            self.api_value_usd = (self.api_value_usd + c).min(f64::MAX);
        }
    }

    pub fn merge(&mut self, other: &Self) {
        self.calls = self.calls.saturating_add(other.calls);
        if other.api_value_usd.is_finite() && other.api_value_usd >= 0.0 {
            self.api_value_usd = (self.api_value_usd + other.api_value_usd).min(f64::MAX);
        }
        self.unmetered = self.unmetered.saturating_add(other.unmetered);
    }
}
