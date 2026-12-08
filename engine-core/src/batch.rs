//! Batch admission, combined proof, and running diagnostics derived from existing state.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::conversation_state::progress_line;
use crate::model::{ChecksState, Conversation, RunningItem, StallKind as ReplyStall, Status};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchAccess {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub required_tools: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub required_accounts: Vec<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub repeated_pattern: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub failure_cost_high: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanBatch {
    pub integrated_check: String,
    pub items: BTreeMap<String, BatchAccess>,
    /// When each piece was declared or last changed, for ordering executable receipts.
    #[serde(default)]
    pub changed_after: BTreeMap<String, u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchItem {
    pub id: String,
    pub title: String,
    pub required_tools: Vec<String>,
    pub required_accounts: Vec<String>,
    pub depends_on: Vec<String>,
    pub repeated_pattern: bool,
    pub failure_cost_high: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreflightEnv {
    pub folder_present: bool,
    pub available_tools: BTreeSet<String>,
    pub available_accounts: BTreeSet<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BlockerKind {
    Folder,
    Tool,
    Account,
    Dependency,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedBlocker {
    pub kind: BlockerKind,
    pub prerequisite: Option<String>,
    pub item_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchPreflight {
    pub ready: Vec<BatchItem>,
    pub blocked: Vec<String>,
    pub shared_blockers: Vec<SharedBlocker>,
}

pub fn preflight_batch(items: &[BatchItem], env: &PreflightEnv) -> BatchPreflight {
    let mut blockers = BTreeMap::<_, BTreeSet<_>>::new();
    let mut candidates = Vec::new();
    for item in items {
        let mut missing = (!env.folder_present)
            .then_some((BlockerKind::Folder, None))
            .into_iter()
            .chain(
                item.required_tools
                    .iter()
                    .filter(|tool| !env.available_tools.contains(*tool))
                    .map(|tool| (BlockerKind::Tool, Some(tool.as_str()))),
            )
            .chain(
                item.required_accounts
                    .iter()
                    .filter(|account| !env.available_accounts.contains(*account))
                    .map(|account| (BlockerKind::Account, Some(account.as_str()))),
            )
            .peekable();
        if missing.peek().is_none() {
            candidates.push(item);
        }
        for key in missing {
            blockers.entry(key).or_default().insert(item.id.as_str());
        }
    }

    // Starting from the roots leaves unknown dependencies and cycles blocked, even in an unordered batch.
    let mut ready = BTreeSet::new();
    let mut ready_items = Vec::new();
    loop {
        let remaining = candidates.len();
        candidates.retain(|item| {
            if item.depends_on.iter().all(|id| ready.contains(id.as_str())) {
                ready.insert(item.id.as_str());
                ready_items.push((*item).clone());
                false
            } else {
                true
            }
        });
        if candidates.len() == remaining {
            break;
        }
    }

    let mut blocked = Vec::new();
    for item in items.iter().filter(|item| !ready.contains(item.id.as_str())) {
        blocked.push(item.id.clone());
        for dep in item.depends_on.iter().filter(|id| !ready.contains(id.as_str())) {
            blockers.entry((BlockerKind::Dependency, Some(dep.as_str()))).or_default().insert(item.id.as_str());
        }
    }
    BatchPreflight {
        ready: ready_items,
        blocked,
        shared_blockers: blockers
            .into_iter()
            .map(|((kind, prerequisite), ids)| SharedBlocker {
                kind,
                prerequisite: prerequisite.map(str::to_owned),
                item_ids: ids.into_iter().map(str::to_owned).collect(),
            })
            .collect(),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum BatchMode {
    Serial,
    Parallel,
    PilotFirst { pilot_id: String, rest_ids: Vec<String> },
}

pub fn choose_execution_mode(ready: &[BatchItem]) -> BatchMode {
    if ready.len() <= 1 || ready.iter().any(|item| !item.depends_on.is_empty()) {
        return BatchMode::Serial;
    }
    let mut repeated = ready.iter().filter(|item| item.repeated_pattern);
    if repeated.clone().count() >= 3
        && let Some(pilot) = repeated.find(|item| item.failure_cost_high)
    {
        return BatchMode::PilotFirst {
            pilot_id: pilot.id.clone(),
            rest_ids: ready.iter().filter(|item| item.id != pilot.id).map(|item| item.id.clone()).collect(),
        };
    }
    BatchMode::Parallel
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProof {
    piece_proofs: BTreeMap<String, bool>,
    integrated_passed: bool,
    integrated_stale: bool,
    integrated_ran: bool,
}

impl BatchProof {
    pub fn new(piece_ids: impl IntoIterator<Item = String>) -> Self {
        Self {
            piece_proofs: piece_ids.into_iter().map(|id| (id, false)).collect(),
            integrated_passed: false,
            integrated_stale: false,
            integrated_ran: false,
        }
    }

    pub fn record_piece_proof(&mut self, piece: &str, passed: bool) {
        if let Some(proof) = self.piece_proofs.get_mut(piece) {
            *proof = passed;
        }
    }

    pub fn piece_changed(&mut self, piece: &str) {
        if let Some(proof) = self.piece_proofs.get_mut(piece) {
            *proof = false;
            self.integrated_stale = self.integrated_ran;
        }
    }

    pub fn record_integrated_proof(&mut self, passed: bool) {
        self.integrated_passed = passed;
        self.integrated_stale = false;
        self.integrated_ran = true;
    }

    pub fn is_complete(&self) -> bool {
        self.integrated_passed && !self.integrated_stale && self.piece_proofs.values().all(|&passed| passed)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UnblockedBy {
    Person,
    Engine,
    Quota,
    ChildWork,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StallKind {
    PendingApproval,
    ParkedAction,
    FailedChecks,
    StuckLoop,
    QuotaWait,
    WaitingOnChildren,
    BackgroundCommand,
    ProjectPaused,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StallDiagnosis {
    pub last_progress: String,
    /// A reason key for the screen, or the conversation's own note for a declared wait without child IDs.
    /// The running row already carries the arguments for keys such as the stall duration and child count.
    pub missing_or_blocker: String,
    pub unblocked_by: UnblockedBy,
    pub kind: StallKind,
}

pub fn diagnose_running(c: &Conversation, item: &RunningItem, project_paused: bool) -> Option<StallDiagnosis> {
    use StallKind::*;
    use UnblockedBy::*;

    let reply = c.messages.last()?;
    let wait_problem = item.waiting_on.as_ref().and_then(|wait| wait.problem.as_deref());
    let checks = reply.checks.as_ref().map(|checks| checks.state);
    let keep_wait = item.keep_wait.as_ref().map(|wait| wait.why.as_str());
    let (kind, unblocked_by, reason) = if project_paused || wait_problem == Some("reason.project.paused") {
        (ProjectPaused, Person, "reason.project.paused")
    } else if !item.permissions.is_empty() {
        (PendingApproval, Person, "run.needsYou")
    } else if !item.parked.is_empty() || item.parked_more > 0 {
        (ParkedAction, Person, "ask.parked")
    } else if checks == Some(ChecksState::NeedsYou) {
        (FailedChecks, Person, "checks.needsYou")
    } else if item.held.is_some() {
        (FailedChecks, Person, "run.held")
    } else if checks == Some(ChecksState::Failed) && reply.status != Some(Status::Streaming) {
        (FailedChecks, Engine, "checks.failed")
    } else if let Some(stall) = item.stall {
        match stall.kind {
            ReplyStall::Quiet => (StuckLoop, Engine, "stall.quiet"),
            ReplyStall::Compacting => (StuckLoop, Engine, "stall.compacting"),
            ReplyStall::Repeat => (StuckLoop, Person, "stall.repeat"),
            ReplyStall::Failing => (StuckLoop, Person, "stall.failing"),
        }
    } else if !item.stuck.is_empty() {
        (StuckLoop, Person, "run.stuck")
    } else if item.wait_until.is_some() {
        (QuotaWait, Quota, "run.waiting")
    } else if keep_wait == Some("account") {
        (QuotaWait, Quota, "run.kg.wait.account")
    } else if keep_wait == Some("question") {
        (PendingApproval, Person, "run.kg.wait.question")
    } else if let Some(wait) = &item.waiting_on {
        if wait.ids.is_empty() {
            (WaitingOnChildren, Engine, wait_problem.unwrap_or(&wait.note))
        } else {
            (WaitingOnChildren, ChildWork, wait_problem.unwrap_or("run.waitingOn"))
        }
    } else if keep_wait == Some("command") {
        (BackgroundCommand, Engine, "run.kg.wait.command")
    } else if c.stuck.is_some() {
        (StuckLoop, Engine, "run.stuckNoResult")
    } else {
        return None;
    };

    let last_progress = match &item.keep_progress {
        Some(progress) => progress.last.clone(),
        None => progress_line(&c.messages),
    }
    .unwrap_or_default();
    Some(StallDiagnosis { last_progress, missing_or_blocker: reason.into(), unblocked_by, kind })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Area, Checks, KeepWait, Message, Permission, Role, RunState, Stall, WaitingOn};
    use serde_json::json;

    fn item(id: &str) -> BatchItem {
        BatchItem {
            id: id.into(),
            title: id.into(),
            required_tools: vec![],
            required_accounts: vec![],
            depends_on: vec![],
            repeated_pattern: false,
            failure_cost_high: false,
        }
    }

    fn env() -> PreflightEnv {
        PreflightEnv { folder_present: true, available_tools: BTreeSet::new(), available_accounts: BTreeSet::new() }
    }

    #[test]
    fn preflight_groups_one_missing_account_and_releases_independent_work() {
        let first = BatchItem { required_accounts: vec!["design".into()], ..item("first") };
        let second = BatchItem { required_accounts: vec!["design".into()], ..item("second") };
        let dependent = BatchItem { depends_on: vec!["second".into()], ..item("dependent") };
        let items = [dependent, second, first, item("independent")];
        let result = preflight_batch(&items, &env());
        assert_eq!(result.ready, [item("independent")]);
        assert_eq!(result.blocked, ["dependent", "second", "first"]);
        assert_eq!(
            result.shared_blockers,
            [
                SharedBlocker {
                    kind: BlockerKind::Account,
                    prerequisite: Some("design".into()),
                    item_ids: vec!["first".into(), "second".into()]
                },
                SharedBlocker { kind: BlockerKind::Dependency, prerequisite: Some("second".into()), item_ids: vec!["dependent".into()] },
            ]
        );

        let granted = PreflightEnv { available_accounts: BTreeSet::from(["design".into()]), ..env() };
        let admitted = preflight_batch(&items, &granted);
        assert!(admitted.blocked.is_empty() && admitted.shared_blockers.is_empty());
        assert_eq!(admitted.ready.iter().map(|item| item.id.as_str()).collect::<Vec<_>>(), ["second", "first", "independent", "dependent"]);
    }

    #[test]
    fn preflight_blocks_missing_tools_folders_and_unresolvable_dependencies() {
        let first = BatchItem { required_tools: vec!["edit".into()], depends_on: vec!["second".into()], ..item("first") };
        let second = BatchItem { required_tools: vec!["edit".into()], depends_on: vec!["first".into()], ..item("second") };
        let third = BatchItem { depends_on: vec!["unknown".into()], ..item("third") };
        let items = [first, second, third, item("independent")];
        let missing = preflight_batch(&items, &PreflightEnv { folder_present: false, ..env() });
        assert!(missing.ready.is_empty());
        assert_eq!(
            missing.shared_blockers[0],
            SharedBlocker {
                kind: BlockerKind::Folder,
                prerequisite: None,
                item_ids: ["first", "independent", "second", "third"].map(str::to_owned).to_vec(),
            }
        );
        assert_eq!(
            missing.shared_blockers[1],
            SharedBlocker { kind: BlockerKind::Tool, prerequisite: Some("edit".into()), item_ids: vec!["first".into(), "second".into()] }
        );
        let cyclic = preflight_batch(&items, &PreflightEnv { available_tools: BTreeSet::from(["edit".into()]), ..env() });
        assert_eq!(cyclic.ready, [item("independent")]);
        assert_eq!(cyclic.blocked, ["first", "second", "third"]);
        assert_eq!(
            cyclic.shared_blockers.iter().map(|b| b.prerequisite.as_deref().unwrap()).collect::<Vec<_>>(),
            ["first", "second", "unknown"]
        );
    }

    #[test]
    fn execution_pilots_only_independent_costly_repeated_work() {
        let mut ready = ["one", "two", "three", "four"].map(|id| BatchItem { repeated_pattern: true, ..item(id) });
        assert_eq!(choose_execution_mode(&ready), BatchMode::Parallel);
        ready[1].failure_cost_high = true;
        ready[3].repeated_pattern = false;
        let pilot = choose_execution_mode(&ready);
        assert_eq!(pilot, BatchMode::PilotFirst { pilot_id: "two".into(), rest_ids: vec!["one".into(), "three".into(), "four".into()] });
        assert_eq!(
            serde_json::to_value(pilot).unwrap(),
            json!({ "pilotFirst": { "pilotId": "two", "restIds": ["one", "three", "four"] } })
        );
        assert_eq!(choose_execution_mode(&ready[..2]), BatchMode::Parallel);
        assert_eq!(choose_execution_mode(&ready[..1]), BatchMode::Serial);
        ready[2].depends_on.push("one".into());
        assert_eq!(choose_execution_mode(&ready), BatchMode::Serial);
    }

    #[test]
    fn proof_requires_individual_passes_and_fresh_integrated_pass() {
        let mut proof = BatchProof::new(["a".into(), "b".into()]);
        proof.piece_changed("a");
        assert!(!proof.integrated_stale);
        proof.record_piece_proof("a", true);
        proof.record_piece_proof("b", true);
        assert!(!proof.is_complete());
        proof.record_integrated_proof(false);
        assert!(!proof.is_complete());
        proof.piece_changed("a");
        assert!(proof.integrated_stale);
        proof.record_integrated_proof(true);
        assert!(!proof.is_complete());
        proof.record_piece_proof("a", true);
        assert!(proof.is_complete());
        proof.piece_changed("b");
        proof.record_piece_proof("b", true);
        assert!(!proof.is_complete());
        proof.record_integrated_proof(true);
        assert!(proof.is_complete());
    }

    fn running() -> (Conversation, RunningItem) {
        let mut c: Conversation = serde_json::from_value(json!({
            "id": "session", "title": "", "area": "project", "createdAt": 1, "updatedAt": 2, "messages": []
        }))
        .unwrap();
        let mut reply = Message::new("reply".into(), Role::Assistant, "Preflight finished.".into(), 2);
        reply.status = Some(Status::Streaming);
        c.messages.push(reply);
        let item = RunningItem {
            conversation_id: c.id.clone(),
            turn_id: "reply".into(),
            title: String::new(),
            area: Area::Project,
            project_id: None,
            vendor: None,
            model: None,
            state: RunState::Working,
            since: 2,
            permissions: vec![],
            parked: vec![],
            parked_more: 0,
            stuck: vec![],
            stall: None,
            stall_diagnosis: None,
            background: None,
            wait_until: None,
            held: None,
            keep_going: false,
            keep_wait: None,
            waiting_on: None,
            keep_progress: None,
            settled: false,
            plan: None,
            now: None,
        };
        (c, item)
    }

    #[test]
    fn diagnosis_leaves_healthy_streaming_empty_and_prioritizes_person() {
        let (mut c, mut item) = running();
        assert_eq!(diagnose_running(&c, &item, false), None);
        assert!(serde_json::to_value(&item).unwrap().get("stallDiagnosis").is_none());

        item.wait_until = Some(1.0);
        item.permissions.push(Permission { request_id: "ask".into(), tool: "tool".into(), input: json!({}), asked_at: None, epoch: None });
        let diagnosis = diagnose_running(&c, &item, false).unwrap();
        assert_eq!(diagnosis.kind, StallKind::PendingApproval);
        item.stall_diagnosis = Some(diagnosis);
        assert_eq!(
            serde_json::to_value(&item).unwrap()["stallDiagnosis"],
            json!({
                "lastProgress": "Preflight finished.", "missingOrBlocker": "run.needsYou", "unblockedBy": "person", "kind": "pendingApproval"
            })
        );

        item.permissions.clear();
        item.parked_more = 1;
        assert_eq!(diagnose_running(&c, &item, false).unwrap().kind, StallKind::ParkedAction);
        item.parked_more = 0;
        c.messages[0].checks = Some(Checks { state: ChecksState::NeedsYou, passed: 1, failed: vec![] });
        let checks = diagnose_running(&c, &item, false).unwrap();
        assert_eq!((checks.kind, checks.unblocked_by), (StallKind::FailedChecks, UnblockedBy::Person));
        c.messages[0].checks = None;
        let quota = diagnose_running(&c, &item, false).unwrap();
        assert_eq!((quota.kind, quota.unblocked_by), (StallKind::QuotaWait, UnblockedBy::Quota));
    }

    #[test]
    fn diagnosis_distinguishes_children_commands_loops_and_project_pause() {
        let (mut c, mut item) = running();
        c.messages[0].status = Some(Status::Done);
        item.waiting_on = Some(serde_json::from_value::<WaitingOn>(json!({ "ids": ["child"], "since": 1, "until": 2 })).unwrap());
        let child = diagnose_running(&c, &item, false).unwrap();
        assert_eq!((child.kind, child.unblocked_by), (StallKind::WaitingOnChildren, UnblockedBy::ChildWork));
        let pause = diagnose_running(&c, &item, true).unwrap();
        assert_eq!((pause.kind, pause.unblocked_by), (StallKind::ProjectPaused, UnblockedBy::Person));

        item.waiting_on = None;
        item.keep_wait = Some(KeepWait { why: "command".into(), until: 3.0, timer_id: 0, command_limit: None });
        let command = diagnose_running(&c, &item, false).unwrap();
        assert_eq!((command.kind, command.unblocked_by), (StallKind::BackgroundCommand, UnblockedBy::Engine));

        item.keep_wait = None;
        item.stall = Some(Stall { kind: ReplyStall::Repeat, minutes: None });
        let stuck = diagnose_running(&c, &item, false).unwrap();
        assert_eq!((stuck.kind, stuck.missing_or_blocker.as_str()), (StallKind::StuckLoop, "stall.repeat"));
    }

    #[test]
    fn diagnosis_leaves_slow_compaction_to_the_engine_and_keeps_its_duration() {
        let (c, mut item) = running();
        item.stall = Some(Stall { kind: ReplyStall::Compacting, minutes: Some(8) });
        let diagnosis = diagnose_running(&c, &item, false).unwrap();
        assert_eq!((diagnosis.unblocked_by, diagnosis.missing_or_blocker.as_str()), (UnblockedBy::Engine, "stall.compacting"));
        item.stall_diagnosis = Some(diagnosis);
        assert_eq!(serde_json::to_value(item).unwrap()["stall"]["minutes"], 8);
    }
}
