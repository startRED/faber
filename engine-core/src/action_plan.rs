//! The plan of action (R602, R603, R604, R605): one declarative data table mapping a request's situation to the expert
//! techniques Faber activates for it. Pure functions: no clock, no disk, no processes.
//!
//! Principles:
//! - Every technique has a clear trigger. A small, low-risk, non-bug request on a fresh session activates nothing extra
//!   beyond concise replies (`turn_guidance` returns `None`).
//! - When unsure, take the cheaper path and step up after a failed check (`escalate_after_failure`).

use crate::model::Area;
use crate::route::{ClarifyDecision, OneRead, RequestContract, WorkRisk, WorkSize};
use serde::{Deserialize, Serialize};

/// A conversation whose previous reply ended within this window still has a warm prompt cache (5 minutes).
pub const CACHE_WARM_MS: u64 = 5 * 60 * 1000;

/// Resuming a project conversation idle for at least this many hours checks that the problem still exists first.
pub const STALE_WORK_HOURS: u64 = 24;

/// A debugging hypothesis with confidence strictly below this percentage triggers a cross-maker second opinion.
pub const SECOND_OPINION_CONFIDENCE_PCT: u8 = 80;

/// Repeated failed fix attempts on the same bug trigger a cross-maker second opinion.
pub const SECOND_OPINION_FAILED_FIXES: u32 = 2;

/// How much independent review a change gets (R604). Ordered from lightest to strongest so caller-supplied
/// hints can only raise (`max`), never downgrade below the engine's assessed risk depth.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReviewDepth {
    /// Small and low-risk work (or Chat): skip independent review.
    #[default]
    None,
    /// Medium risk or medium/large non-high-risk work: one independent reviewer (other maker if available, else skeptic).
    Single,
    /// High-risk work (auth, payments, stored data, permissions, security): two reviewers (cross-maker + skeptical).
    CrossMaker,
}

impl ReviewDepth {
    pub fn from_risk(risk: WorkRisk, size: WorkSize) -> Self {
        match (risk, size) {
            (WorkRisk::High, _) => Self::CrossMaker,
            (WorkRisk::Medium, _) => Self::Single,
            (WorkRisk::Low, WorkSize::Small) => Self::None,
            (WorkRisk::Low, WorkSize::Medium | WorkSize::Large) => Self::Single,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Single => "single",
            Self::CrossMaker => "crossMaker",
        }
    }
}

/// On-demand coordination strategy for one turn (R615): small and direct requests incur zero coordination overhead,
/// follow-ups matching an active child route back to that child, and open medium/large work delegates independent
/// pieces with a structured 5-part brief.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoordinationMode {
    /// Answer directly in place with zero coordination overhead.
    #[default]
    Direct,
    /// Route the follow-up to an active child conversation already working in that area.
    FollowUpChild,
    /// Coordinate in place and delegate independent pieces with a concise 5-part brief.
    DelegateWithBrief,
}

/// Everything the plan-of-action table inspects for one request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Situation {
    pub area: Area,
    pub work_kind: &'static str,
    pub size: WorkSize,
    pub risk: WorkRisk,
    pub open_scope: bool,
    pub new_subject: bool,
    pub cache_warm: bool,
    /// Work of the earlier subject is still under way (an open plan or map, or a closing box that left something): a small
    /// model's guess that the subject changed is then not enough to drop the session.
    pub work_open: bool,
    pub has_done_when: bool,
    pub ambiguous: bool,
    pub bug_fix: bool,
    pub confidence_pct: Option<u8>,
    pub failed_fixes: u32,
    pub stale_hours: u64,
    pub manual_plan_mode: bool,
    pub second_maker_available: bool,
    /// True when an active unarchived child conversation of this conversation already matches the request's area.
    pub active_child_matches: bool,
    /// True when the unified one-read assessed this request; false when unrouted (e.g. hand-picked model),
    /// in which case review is never automatically skipped.
    pub has_read: bool,
}

impl Default for Situation {
    fn default() -> Self {
        Self {
            area: Area::Chat,
            work_kind: "chat",
            size: WorkSize::Small,
            risk: WorkRisk::Low,
            open_scope: false,
            new_subject: false,
            cache_warm: false,
            work_open: false,
            has_done_when: false,
            ambiguous: false,
            bug_fix: false,
            confidence_pct: None,
            failed_fixes: 0,
            stale_hours: 0,
            manual_plan_mode: false,
            second_maker_available: false,
            active_child_matches: false,
            has_read: true,
        }
    }
}

impl Situation {
    /// Build a situation from a unified `OneRead` (when present) and conversation context.
    #[allow(clippy::too_many_arguments)]
    pub fn from_read(
        area: Area,
        text: &str,
        read: Option<&OneRead>,
        cache_warm: bool,
        stale_hours: u64,
        failed_fixes: u32,
        confidence_pct: Option<u8>,
        manual_plan_mode: bool,
        second_maker_available: bool,
    ) -> Self {
        Self::from_read_with_child(
            area,
            text,
            read,
            cache_warm,
            stale_hours,
            failed_fixes,
            confidence_pct,
            manual_plan_mode,
            second_maker_available,
            false,
        )
    }

    /// Build a situation including whether an active child conversation already covers this area (R615).
    #[allow(clippy::too_many_arguments)]
    pub fn from_read_with_child(
        area: Area,
        text: &str,
        read: Option<&OneRead>,
        cache_warm: bool,
        stale_hours: u64,
        failed_fixes: u32,
        confidence_pct: Option<u8>,
        manual_plan_mode: bool,
        second_maker_available: bool,
        active_child_matches: bool,
    ) -> Self {
        let work_kind = read.map_or("chat", |r| r.asked.kind);
        let size = read.map_or(WorkSize::Small, |r| r.size);
        let risk = read.map_or(WorkRisk::Low, |r| r.risk);
        let open_scope = read.is_some_and(|r| r.asked.scope.starts_with("open"));
        let new_subject = read.is_some_and(|r| r.new_subject);
        let has_done_when = read.and_then(|r| r.contract.as_ref()).is_some_and(|c| !c.done_when.trim().is_empty());
        let ambiguous = read.is_some_and(|r| r.clarify != ClarifyDecision::Clear);
        let bug_fix = looks_like_bug(text, work_kind);
        Self {
            area,
            work_kind,
            size,
            risk,
            open_scope,
            new_subject,
            cache_warm,
            work_open: false,
            has_done_when,
            ambiguous,
            bug_fix,
            confidence_pct,
            failed_fixes,
            stale_hours,
            manual_plan_mode,
            second_maker_available,
            active_child_matches,
            has_read: read.is_some(),
        }
    }
}

/// The techniques Faber activates for one request, produced by the single table in [`ActionPlan::decide`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionPlan {
    /// Ask one clarifying question before starting (ambiguous intent where guessing would throw work away).
    pub clarify: bool,
    /// Outline a short plan before editing (medium/large project work, or manual Plan mode).
    pub auto_plan: bool,
    /// On-demand coordination strategy (R615): Direct for small/simple work, FollowUpChild when a child owns the area,
    /// DelegateWithBrief for large or open multi-part project work.
    pub coordination: CoordinationMode,
    /// Start a fresh CLI session with a short handoff (new subject while prompt cache is cold).
    pub fresh_session: bool,
    /// Carry on automatically until the request's "done when" is verified (R603; Stop always stays).
    pub carry_on: bool,
    /// Independent review depth sized by risk (R604).
    pub review_depth: ReviewDepth,
    /// Structured debugging: reproduce first and state the cause with a confidence percentage.
    pub debug_protocol: bool,
    /// Consult the other maker's AI (low confidence or repeated failed fixes).
    pub second_opinion: bool,
    /// Automatically discover and use standard project checks (R603).
    pub auto_discover_checks: bool,
    /// Check against base and verify the problem still exists before editing stale work.
    pub verify_stale_problem: bool,
    /// Concise, result-first answer by default (R605).
    pub brevity: bool,
}

impl ActionPlan {
    /// The single declarative decision table mapping a request's [`Situation`] to its [`ActionPlan`].
    pub fn decide(s: &Situation) -> Self {
        let project = s.area == Area::Project;
        // Automatic prompt-level techniques activate only when Faber's unified one-read assessed the request
        // (never mutating hand-picked/unrouted turns or manual Plan mode where the CLI already enforces planning).
        let auto_plan = project && s.has_read && !s.manual_plan_mode && matches!(s.size, WorkSize::Medium | WorkSize::Large);
        let coordination = if !project || !s.has_read || s.manual_plan_mode {
            CoordinationMode::Direct
        } else if s.active_child_matches && !s.new_subject {
            CoordinationMode::FollowUpChild
        } else if matches!(s.size, WorkSize::Large) || (matches!(s.size, WorkSize::Medium) && s.open_scope) {
            CoordinationMode::DelegateWithBrief
        } else {
            CoordinationMode::Direct
        };
        let fresh_session = s.has_read && s.new_subject && !s.cache_warm && !s.work_open;
        let carry_on = project && s.has_read && (s.has_done_when || matches!(s.size, WorkSize::Medium | WorkSize::Large));
        let review_depth = if !project {
            ReviewDepth::None
        } else if !s.has_read {
            ReviewDepth::CrossMaker
        } else {
            ReviewDepth::from_risk(s.risk, s.size)
        };
        let debug_protocol = project && s.has_read && s.bug_fix;
        let second_opinion = debug_protocol
            && s.second_maker_available
            && (s.confidence_pct.is_some_and(|c| c < SECOND_OPINION_CONFIDENCE_PCT) || s.failed_fixes >= SECOND_OPINION_FAILED_FIXES);
        let auto_discover_checks = project;
        let verify_stale_problem = project && s.has_read && s.stale_hours >= STALE_WORK_HOURS;
        Self {
            clarify: s.ambiguous,
            auto_plan,
            coordination,
            fresh_session,
            carry_on,
            review_depth,
            debug_protocol,
            second_opinion,
            auto_discover_checks,
            verify_stale_problem,
            brevity: true,
        }
    }

    /// Step-up rule (R602): when unsure, Faber takes the cheaper path first and escalates after a failed check.
    pub fn escalate_after_failure(self, failed_fixes: u32, second_maker_available: bool) -> Self {
        let review_depth = match self.review_depth {
            ReviewDepth::None => ReviewDepth::Single,
            ReviewDepth::Single if second_maker_available => ReviewDepth::CrossMaker,
            other => other,
        };
        let second_opinion = self.second_opinion || (second_maker_available && failed_fixes >= SECOND_OPINION_FAILED_FIXES);
        Self { review_depth, debug_protocol: true, second_opinion, ..self }
    }

    /// Compact, situation-specific guidance prepended to the turn only when a technique is active.
    /// Returns `None` for small, low-risk, fresh, non-bug requests so they carry zero extra prompt overhead.
    pub fn turn_guidance(&self, contract: Option<&RequestContract>) -> Option<String> {
        self.turn_guidance_with_child(contract, None)
    }

    /// Like [`Self::turn_guidance`], optionally naming the matching active child conversation for `FollowUpChild`.
    pub fn turn_guidance_with_child(&self, contract: Option<&RequestContract>, child: Option<(&str, &str)>) -> Option<String> {
        let mut lines = Vec::new();
        if self.auto_plan {
            lines
                .push("Plan briefly (3-5 lines) before editing, keep it minimal and practical, and build only what was asked.".to_string());
        }
        match self.coordination {
            CoordinationMode::Direct => {}
            CoordinationMode::FollowUpChild => {
                if let Some((id, title)) = child {
                    lines.push(format!(
                        "An active child conversation already owns this area ({title}, id {id}); route follow-ups to it instead of starting a duplicate."
                    ));
                } else {
                    lines.push(
                        "An active child conversation already owns this area; route follow-ups to it instead of starting a duplicate."
                            .to_string(),
                    );
                }
            }
            CoordinationMode::DelegateWithBrief => {
                lines.push(
                    "Coordinate in place: answer quick questions directly, and when delegating independent pieces include a 5-part brief (deliverable, scope and non-goals, proof check, stop on missing access/data, approval boundary)."
                        .to_string(),
                );
            }
        }
        if let Some(c) = contract
            && (!c.goal.is_empty() || !c.done_when.is_empty())
        {
            let mut parts = Vec::new();
            if !c.goal.is_empty() {
                parts.push(format!("Goal: {}", c.goal));
            }
            if !c.limits.is_empty() {
                parts.push(format!("Limits: {}", c.limits.join("; ")));
            }
            if !c.done_when.is_empty() {
                parts.push(format!("Done when: {}", c.done_when));
            }
            if !parts.is_empty() {
                lines.push(parts.join(" | "));
            }
        }
        if self.verify_stale_problem {
            lines.push("Before editing, check the current files against base and confirm the problem still exists.".to_string());
        }
        if self.debug_protocol {
            lines.push("Reproduce the issue first, state the root cause with a confidence percentage (e.g. `Confidence: 85%`), then apply the minimal fix and verify.".to_string());
        }
        if lines.is_empty() {
            return None;
        }
        Some(format!("[Faber action plan]\n{}", lines.join("\n")))
    }
}

/// Heuristic bug-report detection in English, Portuguese, Spanish, French and German.
/// Uses phrase and word-boundary matching so feature requests like "add a debug panel", "show an error toast",
/// or "add a prefix" do not trigger debugging mode.
pub fn looks_like_bug(text: &str, work_kind: &str) -> bool {
    if matches!(work_kind, "bug" | "debug" | "fix") {
        return true;
    }
    let lower = text.to_lowercase();
    const PHRASES: &[&str] = &[
        "doesn't work",
        "does not work",
        "not working",
        "double booking",
        "double-booking",
        "não funciona",
        "nao funciona",
        "no funciona",
        "ne fonctionne pas",
        "funktioniert nicht",
    ];
    if PHRASES.iter().any(|p| lower.contains(p)) {
        return true;
    }
    const WORDS: &[&str] = &[
        "bug",
        "bugs",
        "broken",
        "crash",
        "crashes",
        "crashing",
        "crashed",
        "failing",
        "fails",
        "exception",
        "quebrou",
        "quebrado",
        "corrigir",
        "corrige",
    ];
    let tokens: Vec<&str> = lower.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect();
    if tokens.iter().any(|w| WORDS.contains(w)) {
        return true;
    }
    // "fix" at the start of a request or paired with a failure word (not "prefix"/"suffix").
    tokens.first().is_some_and(|w| *w == "fix")
}

/// Extract a debugging confidence percentage (`0..=100`) from an assistant reply, supporting
/// `Confidence: 65%`, `**Confidence:** 65%`, `Confidence (65%)`, `65% confidence`, `Confiança: 70%`, etc.
pub fn parse_confidence_pct(text: &str) -> Option<u8> {
    let lower = text.to_lowercase();
    const LABELS: &[&str] = &["confidence", "confiança", "confianca", "confianza", "confiance", "zuversicht"];
    for label in LABELS {
        let mut rest = lower.as_str();
        while let Some(pos) = rest.find(label) {
            let after = &rest[pos + label.len()..];
            if let Some(pct) = scan_pct_forward(after) {
                return Some(pct);
            }
            if let Some(pct) = scan_pct_backward(&rest[..pos]) {
                return Some(pct);
            }
            rest = after;
        }
    }
    None
}

fn scan_pct_forward(s: &str) -> Option<u8> {
    let trimmed = s.trim_start_matches([':', '=', '~', ' ', '\t', '`', '*', '_', '(']);
    let trimmed = trimmed
        .strip_prefix("is ")
        .or_else(|| trimmed.strip_prefix("about "))
        .or_else(|| trimmed.strip_prefix("around "))
        .or_else(|| trimmed.strip_prefix("de "))
        .unwrap_or(trimmed)
        .trim_start_matches([' ', '\t', '`', '*', '_', '(']);
    let digits: String = trimmed.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let after_digits = &trimmed[digits.len()..];
    if !after_digits.trim_start().starts_with('%') {
        return None;
    }
    let n: u32 = digits.parse().ok()?;
    (n <= 100).then_some(n as u8)
}

fn scan_pct_backward(before: &str) -> Option<u8> {
    let trimmed = before.trim_end_matches([' ', '\t', '`', '*', '_', ')']);
    let trimmed = trimmed
        .strip_suffix(" de")
        .or_else(|| trimmed.strip_suffix(" of"))
        .unwrap_or(trimmed)
        .trim_end_matches([' ', '\t', '`', '*', '_', ')']);
    let without_pct = trimmed.strip_suffix('%')?.trim_end();
    let digit_start = without_pct.char_indices().rev().take_while(|(_, c)| c.is_ascii_digit()).last().map(|(i, _)| i)?;
    if without_pct[..digit_start].ends_with('-') {
        return None;
    }
    let n: u32 = without_pct[digit_start..].parse().ok()?;
    (n <= 100).then_some(n as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn small_low_risk_fresh_request_has_zero_extra_overhead() {
        let s = Situation { area: Area::Project, size: WorkSize::Small, risk: WorkRisk::Low, ..Default::default() };
        let plan = ActionPlan::decide(&s);
        assert!(!plan.clarify);
        assert!(!plan.auto_plan);
        assert_eq!(plan.coordination, CoordinationMode::Direct);
        assert!(!plan.fresh_session);
        assert!(!plan.carry_on);
        assert_eq!(plan.review_depth, ReviewDepth::None);
        assert!(!plan.debug_protocol);
        assert!(!plan.second_opinion);
        assert!(plan.auto_discover_checks);
        assert!(!plan.verify_stale_problem);
        assert!(plan.brevity);
        assert_eq!(plan.turn_guidance(None), None, "zero prompt overhead on small low-risk non-bug request");
    }

    #[test]
    fn coordination_routes_followups_to_matching_child_and_delegates_open_large_work_with_five_part_brief() {
        let followup = Situation { area: Area::Project, size: WorkSize::Small, active_child_matches: true, ..Default::default() };
        let fp = ActionPlan::decide(&followup);
        assert_eq!(fp.coordination, CoordinationMode::FollowUpChild);
        let note = fp.turn_guidance_with_child(None, Some(("c-7", "Payments API"))).unwrap();
        assert!(note.contains("Payments API") && note.contains("c-7"));

        // A new subject ignores the old matching child.
        let switch = Situation { new_subject: true, ..followup };
        assert_eq!(ActionPlan::decide(&switch).coordination, CoordinationMode::Direct);

        // Large or open medium work uses the 5-part delegation brief.
        let open_med = Situation { area: Area::Project, size: WorkSize::Medium, open_scope: true, ..Default::default() };
        let mp = ActionPlan::decide(&open_med);
        assert_eq!(mp.coordination, CoordinationMode::DelegateWithBrief);
        assert!(mp.turn_guidance(None).unwrap().contains("5-part brief"));
    }

    #[test]
    fn medium_and_large_project_work_plans_carries_on_and_sizes_review_by_risk() {
        let med = Situation { area: Area::Project, size: WorkSize::Medium, risk: WorkRisk::Low, has_done_when: true, ..Default::default() };
        let plan = ActionPlan::decide(&med);
        assert!(plan.auto_plan);
        assert!(plan.carry_on);
        assert_eq!(plan.review_depth, ReviewDepth::Single);

        let high = Situation { area: Area::Project, size: WorkSize::Small, risk: WorkRisk::High, ..Default::default() };
        let high_plan = ActionPlan::decide(&high);
        assert!(!high_plan.auto_plan, "small high-risk still skips full plan");
        assert_eq!(high_plan.review_depth, ReviewDepth::CrossMaker, "high risk always gets cross-maker review");
    }

    #[test]
    fn new_subject_rotates_only_when_cache_is_cold() {
        let cold = Situation { area: Area::Project, new_subject: true, cache_warm: false, ..Default::default() };
        assert!(ActionPlan::decide(&cold).fresh_session);
        let warm = Situation { area: Area::Project, new_subject: true, cache_warm: true, ..Default::default() };
        assert!(!ActionPlan::decide(&warm).fresh_session, "warm cache stays alive");
        let open = Situation { work_open: true, ..cold };
        assert!(!ActionPlan::decide(&open).fresh_session, "work under way is never dropped on a guess");
    }

    #[test]
    fn debugging_activates_second_opinion_on_low_confidence_or_repeated_failures() {
        let ok_conf = Situation {
            area: Area::Project,
            bug_fix: true,
            confidence_pct: Some(85),
            failed_fixes: 0,
            second_maker_available: true,
            ..Default::default()
        };
        let p = ActionPlan::decide(&ok_conf);
        assert!(p.debug_protocol);
        assert!(!p.second_opinion);

        let low_conf = Situation { confidence_pct: Some(65), ..ok_conf.clone() };
        assert!(ActionPlan::decide(&low_conf).second_opinion);

        let two_fails = Situation { confidence_pct: Some(90), failed_fixes: 2, ..ok_conf.clone() };
        assert!(ActionPlan::decide(&two_fails).second_opinion);

        let no_second = Situation { second_maker_available: false, ..low_conf };
        assert!(!ActionPlan::decide(&no_second).second_opinion);
    }

    #[test]
    fn stale_project_work_verifies_problem_still_exists() {
        let stale = Situation { area: Area::Project, stale_hours: 72, ..Default::default() };
        let plan = ActionPlan::decide(&stale);
        assert!(plan.verify_stale_problem);
        let note = plan.turn_guidance(None).unwrap();
        assert!(note.contains("confirm the problem still exists"));
    }

    #[test]
    fn escalation_steps_up_after_failed_check() {
        let base = ActionPlan::decide(&Situation { area: Area::Project, ..Default::default() });
        assert_eq!(base.review_depth, ReviewDepth::None);
        let step1 = base.escalate_after_failure(1, true);
        assert_eq!(step1.review_depth, ReviewDepth::Single);
        assert!(step1.debug_protocol);
        assert!(!step1.second_opinion);
        let step2 = step1.escalate_after_failure(2, true);
        assert_eq!(step2.review_depth, ReviewDepth::CrossMaker);
        assert!(step2.second_opinion);
    }

    #[test]
    fn parses_confidence_percentage_across_languages() {
        assert_eq!(parse_confidence_pct("Root cause: race condition. Confidence: 65%."), Some(65));
        assert_eq!(parse_confidence_pct("**Confidence:** **72%**"), Some(72));
        assert_eq!(parse_confidence_pct("Confidence (80%)"), Some(80));
        assert_eq!(parse_confidence_pct("I have **75%** confidence this fixes the layout."), Some(75));
        assert_eq!(parse_confidence_pct("Confiança: 50% na causa raiz."), Some(50));
        assert_eq!(parse_confidence_pct("Estou com 90% de confiança."), Some(90));
        assert_eq!(parse_confidence_pct("Confidence: -10%"), None);
        assert_eq!(parse_confidence_pct("Confidence: 150%"), None);
        assert_eq!(parse_confidence_pct("No percentage here."), None);
    }

    #[test]
    fn detects_bug_reports_across_languages() {
        assert!(looks_like_bug("não funciona no celular", "code"));
        assert!(looks_like_bug("clients are double booking the same slot", "code"));
        assert!(looks_like_bug("fix the login screen", "code"));
        assert!(looks_like_bug("anything", "bug"));
        assert!(!looks_like_bug("change the button color to green", "code"));
        assert!(!looks_like_bug("add a debug panel and an error toast with a prefix", "code"));
    }

    #[test]
    fn unrouted_and_manual_plan_turns_never_inject_guidance_or_skip_review() {
        let unrouted = Situation::from_read(Area::Project, "fix the bug", None, false, 48, 0, None, false, true);
        let p = ActionPlan::decide(&unrouted);
        assert_eq!(p.review_depth, ReviewDepth::CrossMaker);
        assert_eq!(p.turn_guidance(None), None, "unrouted turns keep prompt verbatim");

        let manual_plan = Situation { area: Area::Project, size: WorkSize::Large, manual_plan_mode: true, ..Default::default() };
        let mp = ActionPlan::decide(&manual_plan);
        assert!(!mp.auto_plan, "manual Plan mode already uses the CLI's native plan mode");
        assert_eq!(mp.turn_guidance(None), None);
    }

    #[test]
    fn turn_guidance_includes_contract_when_present() {
        let plan =
            ActionPlan::decide(&Situation { area: Area::Project, size: WorkSize::Medium, has_done_when: true, ..Default::default() });
        let contract = RequestContract {
            goal: "Add barber booking".into(),
            limits: vec!["No payments yet".into()],
            done_when: "Booking form saves and tests pass".into(),
        };
        let note = plan.turn_guidance(Some(&contract)).unwrap();
        assert!(note.contains("Plan briefly"));
        assert!(note.contains("Goal: Add barber booking"));
        assert!(note.contains("Done when: Booking form saves and tests pass"));
    }
}
