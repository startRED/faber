//! Engine-enforced project guardrails (R615): durable whole-project pause, real concurrency caps,
//! propose-before-start gates, and human-review queue limits. Pure logic: no disk, no clock, no processes.

use serde::{Deserialize, Serialize};

/// Maximum configurable concurrent workers per project.
pub const MAX_CONCURRENT_CEILING: u32 = 16;
/// Maximum configurable pending human reviews before holding new parallel workers.
pub const MAX_PENDING_REVIEWS_CEILING: u32 = 20;

/// Structured, engine-enforced guardrails for a project (stored in `projects.json`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectLimits {
    /// Hard cap on simultaneous helpers, child conversations, scheduled runs, and standing-goal fixes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_concurrent: Option<u32>,
    /// When true, the engine refuses automatic child spawns until explicitly approved.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub propose_before_start: bool,
    /// When set, holds new parallel child/scheduled work once this many finished deliveries await human review.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_pending_reviews: Option<u32>,
    /// When true, publish/pull-request actions require explicit person confirmation.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub require_publish_approval: bool,
}

impl ProjectLimits {
    pub fn is_default(&self) -> bool {
        self.max_concurrent.is_none() && !self.propose_before_start && self.max_pending_reviews.is_none() && !self.require_publish_approval
    }

    /// Clamp numeric limits into safe non-zero bounds.
    pub fn normalized(self) -> Self {
        Self {
            max_concurrent: self.max_concurrent.map(|n| n.clamp(1, MAX_CONCURRENT_CEILING)),
            propose_before_start: self.propose_before_start,
            max_pending_reviews: self.max_pending_reviews.map(|n| n.clamp(1, MAX_PENDING_REVIEWS_CEILING)),
            require_publish_approval: self.require_publish_approval,
        }
    }

    /// Apply an extracted plain-language restriction patch.
    pub fn apply_patch(&self, patch: &ProjectLimitsPatch) -> Self {
        let mut next = self.clone();
        if let Some(cap) = patch.max_concurrent {
            next.max_concurrent = Some(cap);
        }
        if let Some(propose) = patch.propose_before_start {
            next.propose_before_start = propose;
        }
        if let Some(reviews) = patch.max_pending_reviews {
            next.max_pending_reviews = Some(reviews);
        }
        if let Some(publish) = patch.require_publish_approval {
            next.require_publish_approval = publish;
        }
        next.normalized()
    }
}

/// Partial update extracted from a plain-language restriction request.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProjectLimitsPatch {
    pub max_concurrent: Option<u32>,
    pub propose_before_start: Option<bool>,
    pub max_pending_reviews: Option<u32>,
    pub require_publish_approval: Option<bool>,
}

impl ProjectLimitsPatch {
    pub fn is_empty(&self) -> bool {
        self.max_concurrent.is_none()
            && self.propose_before_start.is_none()
            && self.max_pending_reviews.is_none()
            && self.require_publish_approval.is_none()
    }
}

/// Kind of work seeking admission under a project's guardrails.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorkerKind {
    /// Non-review helper spawned by a conversation.
    Helper,
    /// Independent review helper: blocked only when the whole project is paused.
    ReviewHelper,
    /// Child conversation spawned or resumed by an agent.
    ChildConversation,
    /// One child action approved by the person for this invocation.
    ApprovedChildConversation,
    /// Scheduled task occurrence.
    Schedule,
    /// Standing goal automated fix.
    StandingGoal,
    /// Autonomous wake (PR auto-fix, carry-on, keep-going, expiring-quota pass).
    AutonomousWake,
}

/// Why the engine refused or deferred a project worker launch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GuardRefusal {
    ProjectPaused,
    ProposeBeforeStart,
    ConcurrencyCap { active: u32, limit: u32 },
    ReviewQueueFull { pending: u32, limit: u32 },
}

impl GuardRefusal {
    pub fn reason_key(self) -> &'static str {
        match self {
            Self::ProjectPaused => "reason.project.paused",
            Self::ProposeBeforeStart => "reason.project.proposeBeforeStart",
            Self::ConcurrencyCap { .. } => "reason.project.concurrencyCap",
            Self::ReviewQueueFull { .. } => "reason.project.reviewQueueFull",
        }
    }

    pub fn message(self) -> &'static str {
        match self {
            Self::ProjectPaused => "the project is paused; resume it before starting new work",
            Self::ProposeBeforeStart => "this project requires proposing new threads for approval before starting them",
            Self::ConcurrencyCap { .. } => "the project reached its limit of simultaneous workers; wait for one to finish",
            Self::ReviewQueueFull { .. } => {
                "too many finished deliveries are awaiting review; review or integrate existing work before starting more"
            }
        }
    }
}

/// Single deterministic admission decision shared across helpers, child conversations, schedules, standing goals
/// and autonomous wakes.
pub fn admit_worker(
    paused: bool,
    limits: &ProjectLimits,
    active_workers: u32,
    pending_reviews: u32,
    kind: WorkerKind,
) -> Result<(), GuardRefusal> {
    if paused {
        return Err(GuardRefusal::ProjectPaused);
    }
    if kind == WorkerKind::ReviewHelper {
        return Ok(());
    }
    if limits.propose_before_start && kind == WorkerKind::ChildConversation {
        return Err(GuardRefusal::ProposeBeforeStart);
    }
    if matches!(
        kind,
        WorkerKind::Helper
            | WorkerKind::ChildConversation
            | WorkerKind::ApprovedChildConversation
            | WorkerKind::Schedule
            | WorkerKind::StandingGoal
    ) && let Some(limit) = limits.max_concurrent
        && active_workers >= limit
    {
        return Err(GuardRefusal::ConcurrencyCap { active: active_workers, limit });
    }
    if matches!(kind, WorkerKind::ChildConversation | WorkerKind::ApprovedChildConversation | WorkerKind::Schedule)
        && let Some(limit) = limits.max_pending_reviews
        && pending_reviews >= limit
    {
        return Err(GuardRefusal::ReviewQueueFull { pending: pending_reviews, limit });
    }
    Ok(())
}

/// Parse plain-language restriction directives (EN/PT/ES/FR/DE) into structured engine limits.
/// Only recognizes explicit narrowing directives; never widens permissions or grants authority.
pub fn parse_plain_limits(text: &str) -> Option<ProjectLimitsPatch> {
    let lower = text.to_lowercase();
    let mut patch = ProjectLimitsPatch::default();

    // Concurrency cap: "at most 2 at a time", "no máximo 2 por vez", "max 3 threads", "máximo 2", "höchstens 2", "au plus 2".
    const CAP_MARKERS: &[&str] = &[
        "at most ",
        "max ",
        "maximum ",
        "no máximo ",
        "no maximo ",
        "máximo ",
        "maximo ",
        "como máximo ",
        "como maximo ",
        "au plus ",
        "höchstens ",
        "maximal ",
    ];
    for marker in CAP_MARKERS {
        if let Some(pos) = lower.find(marker) {
            let after = &lower[pos + marker.len()..];
            let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
            if let Ok(n) = digits.parse::<u32>()
                && (1..=MAX_CONCURRENT_CEILING).contains(&n)
            {
                let rest = &after[digits.len()..];
                let mentions_workers = [
                    "at a time",
                    "concurrent",
                    "parallel",
                    "thread",
                    "worker",
                    "agent",
                    "por vez",
                    "ao mesmo tempo",
                    "paralel",
                    "fio",
                    "a la vez",
                    "à la fois",
                    "gleichzeitig",
                ]
                .iter()
                .any(|w| rest.contains(w) || lower[..pos].contains(w));
                if mentions_workers {
                    patch.max_concurrent = Some(n);
                    break;
                }
            }
        }
    }

    // Propose-before-start gate.
    const PROPOSE_ON: &[&str] = &[
        "propose before starting",
        "propose threads before",
        "ask before starting",
        "wait for my go-ahead",
        "proponha antes",
        "pergunte antes de iniciar",
        "pergunte antes de começar",
        "pergunte antes de comecar",
        "propón antes",
        "propose avant",
        "frag vorher",
    ];
    if PROPOSE_ON.iter().any(|p| lower.contains(p)) {
        patch.propose_before_start = Some(true);
    }

    // Publish / PR gate.
    const PUBLISH_GATE: &[&str] = &[
        "don't open a pull request",
        "do not open a pull request",
        "ask before publishing",
        "não publique sem",
        "nao publique sem",
        "não abra pr sem",
        "nao abra pr sem",
        "no publiques sin",
        "ne publie pas sans",
        "nicht veröffentlichen ohne",
    ];
    if PUBLISH_GATE.iter().any(|p| lower.contains(p)) {
        patch.require_publish_approval = Some(true);
    }

    (!patch.is_empty()).then_some(patch)
}

/// Text entered in the project rules editor. Accept whole directive lines only.
pub fn parse_project_rules(text: &str) -> Option<ProjectLimitsPatch> {
    let mut result = ProjectLimitsPatch::default();
    for line in text.lines().map(str::trim).filter(|line| !line.is_empty()) {
        let line = line.to_lowercase();
        let line = line.trim_end_matches('.');
        match line {
            "propose before starting"
            | "proponha antes de começar"
            | "propón antes de empezar"
            | "propose avant de commencer"
            | "frag vorher" => result.propose_before_start = parse_plain_limits(line)?.propose_before_start,
            "ask before publishing"
            | "não publique sem aprovação"
            | "no publiques sin aprobación"
            | "ne publie pas sans accord"
            | "nicht veröffentlichen ohne zustimmung" => {
                result.require_publish_approval = parse_plain_limits(line)?.require_publish_approval;
            }
            _ => {
                let review = [
                    ("hold at ", " pending reviews"),
                    ("segure com ", " revisões pendentes"),
                    ("pausa con ", " revisiones pendientes"),
                    ("attends à ", " validations en attente"),
                    ("warte bei ", " offenen prüfungen"),
                ]
                .into_iter()
                .find_map(|(prefix, suffix)| line.strip_prefix(prefix)?.strip_suffix(suffix));
                if let Some(value) = review {
                    let count = value.parse::<u32>().ok().filter(|n| (1..=MAX_PENDING_REVIEWS_CEILING).contains(n))?;
                    result.max_pending_reviews = Some(count);
                    continue;
                }
                let (prefix, suffix) = [
                    ("run at most ", " threads at a time"),
                    ("rode no máximo ", " fios por vez"),
                    ("ejecuta como máximo ", " hilos a la vez"),
                    ("lance au plus ", " fils à la fois"),
                    ("starte höchstens ", " stränge gleichzeitig"),
                ]
                .into_iter()
                .find(|(prefix, suffix)| line.starts_with(prefix) && line.ends_with(suffix))?;
                let value = line.strip_prefix(prefix)?.strip_suffix(suffix)?;
                if value.is_empty() || !value.bytes().all(|c| c.is_ascii_digit()) {
                    return None;
                }
                result.max_concurrent = parse_plain_limits(line)?.max_concurrent;
            }
        }
    }
    (!result.is_empty()).then_some(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paused_project_blocks_every_worker_kind() {
        let limits = ProjectLimits::default();
        for kind in [
            WorkerKind::Helper,
            WorkerKind::ReviewHelper,
            WorkerKind::ChildConversation,
            WorkerKind::ApprovedChildConversation,
            WorkerKind::Schedule,
            WorkerKind::StandingGoal,
            WorkerKind::AutonomousWake,
        ] {
            assert_eq!(admit_worker(true, &limits, 0, 0, kind), Err(GuardRefusal::ProjectPaused));
        }
    }

    #[test]
    fn concurrency_cap_and_review_queue_hold_extra_work_while_allowing_reviews() {
        let limits = ProjectLimits {
            max_concurrent: Some(2),
            propose_before_start: false,
            max_pending_reviews: Some(2),
            require_publish_approval: false,
        };
        assert_eq!(admit_worker(false, &limits, 1, 0, WorkerKind::ChildConversation), Ok(()));
        assert_eq!(
            admit_worker(false, &limits, 2, 0, WorkerKind::ChildConversation),
            Err(GuardRefusal::ConcurrencyCap { active: 2, limit: 2 })
        );
        assert_eq!(admit_worker(false, &limits, 2, 0, WorkerKind::Schedule), Err(GuardRefusal::ConcurrencyCap { active: 2, limit: 2 }));
        // Review helpers stay admitted so pending reviews can actually close.
        assert_eq!(admit_worker(false, &limits, 2, 2, WorkerKind::ReviewHelper), Ok(()));
        // Pending review queue full blocks new child/scheduled work even when active workers == 0.
        assert_eq!(
            admit_worker(false, &limits, 0, 2, WorkerKind::ChildConversation),
            Err(GuardRefusal::ReviewQueueFull { pending: 2, limit: 2 })
        );
    }

    #[test]
    fn propose_before_start_blocks_automatic_child_spawns() {
        let limits = ProjectLimits { propose_before_start: true, ..Default::default() };
        assert_eq!(admit_worker(false, &limits, 0, 0, WorkerKind::ChildConversation), Err(GuardRefusal::ProposeBeforeStart));
        assert_eq!(admit_worker(false, &limits, 0, 0, WorkerKind::Helper), Ok(()));
    }

    #[test]
    fn project_rules_accept_whole_directives_and_reject_pasted_examples() {
        let saved = parse_project_rules(
            "Rode no máximo 2 fios por vez.\nProponha antes de começar\nNão publique sem aprovação\nSegure com 3 revisões pendentes",
        )
        .unwrap();
        assert_eq!(
            ProjectLimits::default().apply_patch(&saved),
            ProjectLimits {
                max_concurrent: Some(2),
                propose_before_start: true,
                max_pending_reviews: Some(3),
                require_publish_approval: true,
            }
        );
        for text in [
            "Example: run at most 2 threads at a time",
            "> Ask before publishing",
            "\"Proponha antes de começar\"",
            "Ask before publishing\nExplain this example",
            "Rode no máximo 17 fios por vez",
            "hold at 0 pending reviews",
        ] {
            assert_eq!(parse_project_rules(text), None, "{text}");
        }
        assert!(parse_project_rules("Lance au plus 2 fils à la fois").is_some());
        assert!(parse_project_rules("Ejecuta como máximo 2 hilos a la vez").is_some());
        assert!(parse_project_rules("Starte höchstens 2 Stränge gleichzeitig").is_some());
    }

    #[test]
    fn approved_child_still_obeys_pause_and_caps() {
        let limits =
            ProjectLimits { max_concurrent: Some(2), propose_before_start: true, max_pending_reviews: Some(1), ..Default::default() };
        let kind = WorkerKind::ApprovedChildConversation;
        assert_eq!(admit_worker(false, &limits, 0, 0, kind), Ok(()));
        assert_eq!(admit_worker(true, &limits, 0, 0, kind), Err(GuardRefusal::ProjectPaused));
        assert_eq!(admit_worker(false, &limits, 2, 0, kind), Err(GuardRefusal::ConcurrencyCap { active: 2, limit: 2 }));
        assert_eq!(admit_worker(false, &limits, 0, 1, kind), Err(GuardRefusal::ReviewQueueFull { pending: 1, limit: 1 }));
    }

    #[test]
    fn parses_multilingual_plain_language_limits_without_false_positives() {
        let pt = parse_plain_limits("rode no máximo 2 fios por vez e proponha antes de começar").unwrap();
        assert_eq!(pt.max_concurrent, Some(2));
        assert_eq!(pt.propose_before_start, Some(true));
        assert_eq!(pt.require_publish_approval, None);

        let en = parse_plain_limits("Run at most 3 threads at a time and don't open a pull request until I see the plan").unwrap();
        assert_eq!(en.max_concurrent, Some(3));
        assert_eq!(en.require_publish_approval, Some(true));

        assert_eq!(parse_plain_limits("at most 500 bytes for the cache"), None);
    }
}
