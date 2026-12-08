//! Engine-side durable whole-project pause and structured guardrails (R615).
//!
//! - `set_project_paused(id, true)` persists `Project::paused = true` to `projects.json` BEFORE interrupting running
//!   conversations, helpers, and PR watchers, so restarts, quota resets, schedules, standing goals and PR events never
//!   wake work while the project is paused.
//! - `admit_project_work` is the single admission gate checked atomically under the engine lock by helpers, child
//!   conversations, schedules, standing goals and autonomous wakes.

use super::*;
use crate::project_guard::{GuardRefusal, ProjectLimits, WorkerKind, admit_worker};

pub(super) const CHILD_PROPOSAL: &str = "faber.project.child";

pub(super) enum ChildAction {
    Start(super::session::NewSession),
    Resume(String, String),
}

pub(super) struct ChildProposal {
    request: String,
    turn: String,
    project: String,
    action: ChildAction,
}

/// A guarded project needs a native policy that sends command approvals to Faber.
pub(super) fn publication_mode(mode: Permissions, required: bool) -> Permissions {
    match mode {
        Permissions::FullAccess | Permissions::Auto | Permissions::AcceptEdits if required => Permissions::Ask,
        _ => mode,
    }
}

pub(super) fn child_kind(approved: bool) -> WorkerKind {
    if approved { WorkerKind::ApprovedChildConversation } else { WorkerKind::ChildConversation }
}

impl Core {
    pub(super) fn clear_older_child_proposal(&mut self, by: &str, turn: &str) {
        if self.child_proposals.get(by).is_some_and(|p| p.turn != turn)
            && let Some(old) = self.child_proposals.remove(by)
            && self.remove_child_card(by, &old.turn, &old.request)
        {
            self.save(by);
            self.push(by, Some(&old.turn), true);
        }
    }

    fn remove_child_card(&mut self, by: &str, turn: &str, request: &str) -> bool {
        let Some(waiting) =
            self.convs.get_mut(by).and_then(|c| c.messages.iter_mut().find(|m| m.id == turn)).and_then(|m| m.permissions.as_mut())
        else {
            return false;
        };
        let before = waiting.len();
        waiting.retain(|p| p.request_id != request || p.tool != CHILD_PROPOSAL);
        before != waiting.len()
    }

    pub(super) fn publication_requires_approval(&self, conv: &str, tool: &str, input: &serde_json::Value) -> bool {
        super::parked::publication(tool, input) && self.project_requires_publish_approval(conv)
    }

    pub(super) fn project_requires_publish_approval(&self, conv: &str) -> bool {
        self.publish_approval_for_project(self.convs.get(conv).and_then(|c| c.project_id.as_deref()))
    }

    pub(super) fn publish_approval_for_project(&self, project: Option<&str>) -> bool {
        project.is_some_and(|id| {
            // An unreadable project record must not silently reopen the unattended mode.
            self.store.projects_checked().map_or(true, |projects| projects.iter().any(|p| p.id == id && p.limits.require_publish_approval))
        })
    }

    pub(super) fn requires_child_proposal(&self, project: Option<&str>) -> bool {
        project.and_then(|id| self.project_record(id)).is_some_and(|p| p.limits.propose_before_start)
    }

    pub(super) fn propose_child(&mut self, by: &str, action: ChildAction) -> String {
        let Some(turn) = self.live.get(by).and_then(|l| l.turn.clone()) else {
            return GuardRefusal::ProposeBeforeStart.message().into();
        };
        let Some(project) = self.convs.get(by).and_then(|c| c.project_id.clone()) else {
            return GuardRefusal::ProposeBeforeStart.message().into();
        };
        if self.child_proposals.get(by).is_some_and(|p| p.turn == turn) {
            return "A child proposal is already waiting for the person.".into();
        }
        if let Some(old) = self.child_proposals.remove(by) {
            self.remove_child_card(by, &old.turn, &old.request);
        }
        let (title, brief) = match &action {
            ChildAction::Start(new) => (new.title.clone(), &new.brief),
            ChildAction::Resume(id, message) => (self.convs[id].title.clone(), message),
        };
        let request = new_id();
        let Some(reply) = self.turn(by) else {
            return GuardRefusal::ProposeBeforeStart.message().into();
        };
        reply.permissions.get_or_insert_default().push(Permission {
            request_id: request.clone(),
            tool: CHILD_PROPOSAL.into(),
            input: serde_json::json!({"title": title, "brief": brief}),
            asked_at: Some(now()),
            epoch: None,
        });
        self.child_proposals.insert(by.into(), ChildProposal { request, turn: turn.clone(), project, action });
        self.weigh(by);
        self.push(by, Some(&turn), true);
        "The proposal is waiting for the person's approval. Do not retry or start this work another way.".into()
    }

    pub(super) fn answer_child_proposal(&mut self, by: &str, turn: &str, request: &str, allow: bool) -> Option<Result<(), String>> {
        if !self.child_proposals.get(by).is_some_and(|p| p.request == request && p.turn == turn) {
            return self.remove_child_card(by, turn, request).then(|| {
                self.save(by);
                self.push(by, Some(turn), true);
                Err(super::answer::STALE.into())
            });
        }
        let proposal = self.child_proposals.remove(by).expect("proposal was present under the engine lock");
        let current = self.convs.get(by).is_some_and(|c| {
            c.archived_at.is_none()
                && !c.stopped
                && c.project_id.as_ref() == Some(&proposal.project)
                && c.messages.last().is_some_and(|m| m.id == turn)
        });
        let held = self.remove_child_card(by, turn, request);
        if !current || !held {
            return Some(Err(super::answer::STALE.into()));
        }
        self.save(by);
        self.weigh(by);
        self.push(by, Some(turn), true);
        let status = if allow {
            match proposal.action {
                ChildAction::Start(new) => {
                    self.session_start_inner(by, new, true).map(|id| format!("Started the approved conversation: {id}."))
                }
                ChildAction::Resume(id, text) => self.session_resume_inner(by, &id, Some(&text), true),
            }
            .unwrap_or_else(|why| format!("The approved conversation could not start: {why}."))
        } else {
            "The person declined the child conversation proposal.".into()
        };
        self.send_by_itself(by, status, Wake::of("wake.asked")).ok();
        Some(Ok(()))
    }

    /// Read the persisted project record if `projects.json` is readable.
    pub(super) fn project_record(&self, project_id: &str) -> Option<Project> {
        self.store.projects_checked().ok()?.into_iter().find(|p| p.id == project_id)
    }

    /// True when the project is durably paused on disk.
    pub(super) fn project_is_paused(&self, project_id: &str) -> bool {
        self.project_record(project_id).is_some_and(|p| p.paused)
    }

    pub(super) fn conversation_project_paused(&self, conv: &str) -> bool {
        self.convs.get(conv).and_then(|c| c.project_id.as_deref()).is_some_and(|id| self.project_is_paused(id))
    }

    /// Count active workers currently occupying a concurrency slot in `project_id`:
    /// non-review helpers, running/preparing child or automated conversations, and explicit slot reservations.
    pub(super) fn project_active_workers(&self, project_id: &str) -> u32 {
        let helpers = self
            .helpers
            .values()
            .filter(|h| !h.reviewer && self.convs.get(&h.conv).and_then(|c| c.project_id.as_deref()) == Some(project_id))
            .count();
        let active_children = self
            .convs
            .iter()
            .filter(|(id, c)| {
                c.project_id.as_deref() == Some(project_id)
                    && c.archived_at.is_none()
                    && (c.started_by.is_some() || c.goal_fix.is_some())
                    && (self.live.get(*id).is_some_and(|l| l.turn.is_some())
                        || self.copying.contains_key(*id)
                        || self.transfers.contains_key(*id))
            })
            .count();
        (helpers + active_children) as u32
    }

    /// Count unarchived finished child deliveries waiting for the person to review or open them.
    pub(super) fn project_pending_reviews(&self, project_id: &str) -> u32 {
        self.convs
            .iter()
            .filter(|(id, c)| {
                c.project_id.as_deref() == Some(project_id)
                    && c.archived_at.is_none()
                    && c.started_by.is_some()
                    && !self.live.get(*id).is_some_and(|l| l.turn.is_some())
                    && c.ended.is_some()
            })
            .count() as u32
    }

    /// Single admission gate enforced across helpers, child conversations, schedules, standing goals and autonomous wakes.
    pub(super) fn admit_project_work(&self, project_id: &str, kind: WorkerKind) -> Result<(), GuardRefusal> {
        let Some(project) = self.project_record(project_id) else {
            return Ok(());
        };
        let active = self.project_active_workers(project_id);
        let pending = self.project_pending_reviews(project_id);
        admit_worker(project.paused, &project.limits, active, pending, kind)
    }

    /// Persist `paused` to disk first; when pausing, interrupt every active conversation, helper and PR timer in the
    /// project while preserving unsaved local work and avoiding replay of uncertain external side effects.
    pub(super) fn set_project_paused(&mut self, project_id: &str, paused: bool) -> Result<Project, String> {
        let mut projects = self.store.projects_checked().map_err(|e| e.key().to_string())?;
        let Some(pos) = projects.iter().position(|p| p.id == project_id) else {
            return Err("error.project.notFound".into());
        };
        projects[pos].paused = paused;
        let updated = projects[pos].clone();
        if self.store.save_projects(&projects).is_err() {
            return Err("error.store.write".into());
        }
        self.goals.loaded = None;
        self.schedules = Default::default();
        if paused {
            let conv_ids: Vec<String> =
                self.convs.iter().filter(|(_, c)| c.project_id.as_deref() == Some(project_id)).map(|(id, _)| id.clone()).collect();
            for id in conv_ids {
                self.follows.remove(&id);
                if self.live.get(&id).is_some_and(|l| l.turn.is_some())
                    || self.convs.get(&id).is_some_and(|c| c.compacting)
                    || self.helpers_in(&id)
                    || self.checks_running(&id)
                {
                    self.interrupt(&id, true);
                }
            }
        }
        self.list_changed();
        Ok(updated)
    }

    /// Persist normalized structured guardrails for `project_id`.
    pub(super) fn set_project_limits(&mut self, project_id: &str, limits: ProjectLimits) -> Result<Project, String> {
        let mut projects = self.store.projects_checked().map_err(|e| e.key().to_string())?;
        let Some(pos) = projects.iter().position(|p| p.id == project_id) else {
            return Err("error.project.notFound".into());
        };
        let was_protected = projects[pos].limits.require_publish_approval;
        projects[pos].limits = limits.normalized();
        let updated = projects[pos].clone();
        if self.store.save_projects(&projects).is_err() {
            return Err("error.store.write".into());
        }
        if was_protected != updated.limits.require_publish_approval {
            let ids: Vec<_> =
                self.convs.iter().filter(|(_, c)| c.project_id.as_deref() == Some(project_id)).map(|(id, _)| id.clone()).collect();
            for id in ids {
                if updated.limits.require_publish_approval {
                    self.stop_for_publish_protection(&id);
                } else if let Some(live) = self.live.get_mut(&id) {
                    live.retiring = true;
                }
            }
        }
        self.list_changed();
        Ok(updated)
    }

    fn stop_for_publish_protection(&mut self, id: &str) {
        // A reply can be waiting on its project copy or preparation without any live session yet.
        let turn = self
            .live
            .get(id)
            .and_then(|live| live.turn.clone())
            .or_else(|| self.convs[id].messages.last().filter(|m| m.status == Some(Status::Streaming)).map(|m| m.id.clone()));
        if turn.is_some() || self.helpers_in(id) || self.background.running_in(id) || self.compacting(id) {
            // Hold queued work as with Stop. Do not replay a turn whose external effect may already have happened.
            self.interrupt(id, true);
            self.stop_helpers_because(id, true, "the person enabled publication approval for this project");
        }
        if let Some(live) = self.retire(id) {
            live.session.close();
        }
        if let Some(turn) = turn
            && let Some(reply) = self.convs.get_mut(id).and_then(|c| c.messages.iter_mut().find(|m| m.id == turn))
            && reply.status == Some(Status::Streaming)
        {
            settle(reply);
            self.finish(id, Some(turn));
        }
    }
}

impl Engine {
    /// Durably pause or resume a whole project (R615).
    pub fn set_project_paused(&self, project_id: &str, paused: bool) -> Result<Project, String> {
        self.with(|c| c.set_project_paused(project_id, paused))
    }

    /// Apply explicit project rules to the latest stored limits, under the same lock as structured edits.
    pub fn apply_project_rules(&self, project_id: &str, rules: &str) -> Result<Project, String> {
        let patch = crate::project_guard::parse_project_rules(rules).ok_or("error.project.rules")?;
        self.with(|c| {
            let project = c.project_record(project_id).ok_or("error.project.notFound")?;
            c.set_project_limits(project_id, project.limits.apply_patch(&patch))
        })
    }

    /// Save engine-enforced concurrency, proposal and review-queue limits for a project (R615).
    pub fn set_project_limits(&self, project_id: &str, limits: ProjectLimits) -> Result<Project, String> {
        self.with(|c| c.set_project_limits(project_id, limits))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::{Delivery, SessionCommand};
    use crate::model::{EndKind, Ended};

    fn seed_project_turn(engine: &Engine, project_id: &str, parent: Option<&str>, session: Session, turn: &str) -> String {
        let id = super::super::answer::tests::seed(engine, session, &[(turn, &[])]);
        engine.with(|core| {
            let c = core.convs.get_mut(&id).unwrap();
            c.area = Area::Project;
            c.project_id = Some(project_id.to_string());
            c.started_by = parent.map(str::to_string);
        });
        id
    }

    #[test]
    fn publication_mode_requires_native_requests_and_preserves_read_only_modes() {
        for mode in [Permissions::FullAccess, Permissions::Auto, Permissions::AcceptEdits] {
            assert_eq!(publication_mode(mode, false), mode);
            let ask = publication_mode(mode, true);
            assert_eq!(ask, Permissions::Ask);
            let codex = crate::codex::codex_thread(Area::Project, None, ask);
            assert_eq!(codex["approvalPolicy"], "untrusted");
            assert_eq!(codex["approvalsReviewer"], "user");
            assert_eq!(codex["sandbox"], "workspace-write");
        }
        for mode in [Permissions::Ask, Permissions::Plan, Permissions::Isolated] {
            assert_eq!(publication_mode(mode, true), mode);
        }
    }

    #[tokio::test]
    async fn publishing_rule_refuses_antigravity_before_opening_an_unattended_session() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let project = engine.add_project(&dir.path().to_string_lossy()).unwrap();
        let id = engine.with(|c| c.blank(Area::Project, Some(project.id.clone())));
        engine.apply_project_rules(&project.id, "Ask before publishing").unwrap();
        let pick = Pick { vendor: Vendor::Gemini, model: None, effort: "low".into(), reason: String::new(), pace: None };
        engine.with(|c| {
            assert_eq!(c.launch(&id, &pick), Err("error.antigravity.publishApproval".into()));
            assert!(!c.live.contains_key(&id));
        });
        assert!(crate::helper::may_help(Vendor::Gemini, Permissions::Plan));
        assert!(!crate::helper::may_help(Vendor::Gemini, Permissions::Ask));
        engine.shutdown();
    }

    #[tokio::test]
    async fn publishing_rule_retires_existing_project_sessions() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let project = engine.add_project(&dir.path().to_string_lossy()).unwrap();
        let active = seed_project_turn(&engine, &project.id, None, Session::from_fn(|_| {}), "active");
        let idle = seed_project_turn(&engine, &project.id, None, Session::from_fn(|_| {}), "idle");
        let chat = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("chat", &[])]);
        engine.with(|c| {
            c.live.get_mut(&active).unwrap().permissions = Permissions::FullAccess;
            let warm = c.live.get_mut(&idle).unwrap();
            warm.permissions = Permissions::Auto;
            warm.turn = None;
            c.convs.get_mut(&idle).unwrap().messages.last_mut().unwrap().status = Some(Status::Done);
        });
        engine.apply_project_rules(&project.id, "Ask before publishing").unwrap();
        engine.with(|c| {
            assert!(!c.live.contains_key(&active), "the former full-access writer must retire");
            assert!(c.convs[&active].stopped, "the interrupted turn is held for the person");
            assert!(!c.live.contains_key(&idle), "an idle auto-approval session cannot be reused");
            assert!(!c.convs[&idle].stopped, "an idle conversation can resume normally");
            assert!(c.live.contains_key(&chat), "the rule applies only to this project");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn rules_save_a_patch_and_invalid_text_leaves_it_alone() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let project = engine.add_project(&dir.path().to_string_lossy()).unwrap();
        let saved = engine.apply_project_rules(&project.id, "Run at most 2 threads at a time").unwrap();
        assert_eq!(saved.limits.max_concurrent, Some(2));
        assert!(engine.apply_project_rules(&project.id, "> Ask before publishing").is_err());
        let saved = engine.apply_project_rules(&project.id, "Ask before publishing").unwrap();
        assert_eq!(saved.limits.max_concurrent, Some(2));
        assert!(saved.limits.require_publish_approval);
        engine.with(|c| assert_eq!(c.project_record(&project.id).unwrap().limits, saved.limits));
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_proposal_can_be_declined_only_for_its_own_request() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let project = engine.add_project(&dir.path().to_string_lossy()).unwrap();
        let by = seed_project_turn(&engine, &project.id, None, Session::from_fn(|_| {}), "turn");
        let request = engine.with(|c| {
            c.propose_child(
                &by,
                ChildAction::Start(super::super::session::NewSession {
                    title: "One child".into(),
                    brief: "One piece".into(),
                    ai: crate::sibling::Ai::Same,
                    model: None,
                    effort: None,
                    work: None,
                    keep_going: false,
                    step: None,
                    skills: vec![],
                }),
            );
            let p = &c.child_proposals[&by];
            (p.turn.clone(), p.request.clone())
        });
        assert!(engine.answer(&by, &request.0, "different", true, false).await.is_err());
        assert_eq!(engine.answer(&by, &request.0, &request.1, false, true).await, Ok(()));
        assert!(engine.answer(&by, &request.0, &request.1, true, false).await.is_err());
        engine.with(|c| assert_eq!(c.project_active_workers(&project.id), 0));
        engine.shutdown();
    }

    #[tokio::test]
    async fn concurrency_cap_allows_two_and_refuses_third_worker() {
        let dir = crate::workspace::TestRoot::new();
        let proj_dir = dir.path().join("cap-proj");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let project = engine.add_project(&proj_dir.to_string_lossy()).unwrap();
        engine.set_project_limits(&project.id, ProjectLimits { max_concurrent: Some(2), ..Default::default() }).unwrap();

        let parent = engine.with(|core| core.blank(Area::Project, Some(project.id.clone())));
        seed_project_turn(&engine, &project.id, Some(&parent), Session::from_fn(|_| {}), "turn-1");
        seed_project_turn(&engine, &project.id, Some(&parent), Session::from_fn(|_| {}), "turn-2");

        engine.with(|core| {
            assert_eq!(core.project_active_workers(&project.id), 2);
            assert_eq!(
                core.admit_project_work(&project.id, WorkerKind::ChildConversation),
                Err(GuardRefusal::ConcurrencyCap { active: 2, limit: 2 })
            );
            assert_eq!(
                core.admit_project_work(&project.id, WorkerKind::Schedule),
                Err(GuardRefusal::ConcurrencyCap { active: 2, limit: 2 })
            );
            // Independent review helper stays admitted so pending work can finish.
            assert_eq!(core.admit_project_work(&project.id, WorkerKind::ReviewHelper), Ok(()));
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn whole_project_pause_persists_across_restart_and_blocks_all_wakes() {
        let dir = crate::workspace::TestRoot::new();
        let proj_dir = dir.path().join("pause-proj");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let project = engine.add_project(&proj_dir.to_string_lossy()).unwrap();

        let interrupted = Arc::new(Mutex::new(false));
        let flag = interrupted.clone();
        let conv_id = seed_project_turn(
            &engine,
            &project.id,
            None,
            Session::from_fn(move |cmd| {
                if matches!(cmd, SessionCommand::Interrupt) {
                    *flag.lock().unwrap() = true;
                }
            }),
            "t1",
        );

        let paused = engine.set_project_paused(&project.id, true).unwrap();
        assert!(paused.paused);
        assert!(*interrupted.lock().unwrap(), "running conversation was interrupted after pause reached disk");
        engine.with(|core| {
            assert_eq!(core.autonomous_spend_blocker(&conv_id), Some("reason.project.paused"));
            assert_eq!(core.admit_project_work(&project.id, WorkerKind::Schedule), Err(GuardRefusal::ProjectPaused));
            assert_eq!(core.admit_project_work(&project.id, WorkerKind::StandingGoal), Err(GuardRefusal::ProjectPaused));
            assert_eq!(core.admit_project_work(&project.id, WorkerKind::ChildConversation), Err(GuardRefusal::ProjectPaused));
        });
        engine.shutdown();

        // Simulate restart: reload fresh engine on the same data dir and confirm pause persists.
        let (restarted, _) = super::super::answer::tests::engine(&dir);
        restarted.with(|core| {
            assert!(core.project_is_paused(&project.id), "pause survives restart");
            assert_eq!(core.admit_project_work(&project.id, WorkerKind::Schedule), Err(GuardRefusal::ProjectPaused));
        });
        let resumed = restarted.set_project_paused(&project.id, false).unwrap();
        assert!(!resumed.paused);
        restarted.with(|core| {
            assert_eq!(core.admit_project_work(&project.id, WorkerKind::Schedule), Ok(()));
        });
        restarted.shutdown();
    }

    #[tokio::test]
    async fn paused_project_preserves_queued_messages_and_refuses_new_sends() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let folder = dir.path().join("paused-queue");
        std::fs::create_dir_all(&folder).unwrap();
        let project = engine.add_project(&folder.to_string_lossy()).unwrap();
        let conv = engine.with(|core| core.blank(Area::Project, Some(project.id.clone())));
        let req = SendRequest {
            conversation_id: Some(conv.clone()),
            area: Area::Project,
            project_id: Some(project.id.clone()),
            text: "Work waiting for resume".into(),
            images: vec![],
            files: vec![],
            choice: Choice { vendor: "auto".into(), model: None, effort: None },
        };
        engine.with(|core| {
            core.enqueue(&conv, req.clone()).unwrap();
            core.convs.get_mut(&conv).unwrap().queued[0].wake = Some(Wake::of("wake.childDone"));
            core.save(&conv);
        });
        engine.set_project_paused(&project.id, true).unwrap();
        engine.with(|core| {
            let queued = core.convs[&conv].queued.clone();
            let id = &queued[0].id;
            assert_eq!(core.send_task(req, None, None, true), Err("reason.project.paused".into()));
            assert_eq!(core.send_queued(&conv, id), Err("reason.project.paused".into()));
            core.retry_reports();
            assert_eq!(core.convs[&conv].queued, queued);
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn review_queue_cap_holds_new_children_until_pending_reviews_clear() {
        let dir = crate::workspace::TestRoot::new();
        let proj_dir = dir.path().join("review-cap-proj");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let project = engine.add_project(&proj_dir.to_string_lossy()).unwrap();
        engine.set_project_limits(&project.id, ProjectLimits { max_pending_reviews: Some(2), ..Default::default() }).unwrap();

        engine.with(|core| {
            let parent = core.blank(Area::Project, Some(project.id.clone()));
            for n in 1..=2 {
                let child = core.blank(Area::Project, Some(project.id.clone()));
                let c = core.convs.get_mut(&child).unwrap();
                c.started_by = Some(parent.clone());
                c.ended = Some(Ended { at: n * 1000, kind: EndKind::Done, work_ms: 1000, line: Some("Finished".into()) });
            }
            assert_eq!(core.project_pending_reviews(&project.id), 2);
            assert_eq!(
                core.admit_project_work(&project.id, WorkerKind::ChildConversation),
                Err(GuardRefusal::ReviewQueueFull { pending: 2, limit: 2 })
            );
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn answering_one_permission_resolves_only_that_request_and_rejects_replay() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let answered = Arc::new(Mutex::new(Vec::<String>::new()));
        let log = answered.clone();
        let conv = super::super::answer::tests::seed(
            &engine,
            Session::from_fn(move |cmd| {
                if let SessionCommand::Answer { request_id, ack, .. } = cmd {
                    log.lock().unwrap().push(request_id);
                    let _ = ack.send(Delivery::Delivered);
                }
            }),
            &[("turn", &[("req-1", "Bash"), ("req-2", "Bash")])],
        );
        let turn_id = engine.open(&conv).unwrap().messages.last().unwrap().id.clone();

        assert_eq!(engine.answer(&conv, &turn_id, "req-1", true, false).await, Ok(()));
        // Only req-1 was answered; req-2 remains pending on the message.
        assert_eq!(*answered.lock().unwrap(), vec!["req-1".to_string()]);
        let remaining: Vec<String> = engine
            .open(&conv)
            .unwrap()
            .messages
            .last()
            .unwrap()
            .permissions
            .clone()
            .unwrap_or_default()
            .into_iter()
            .map(|p| p.request_id)
            .collect();
        assert_eq!(remaining, vec!["req-2".to_string()]);
        // Replaying req-1 is rejected as stale and never triggers req-2.
        assert_eq!(engine.answer(&conv, &turn_id, "req-1", true, false).await, Err("error.permission.stale".into()));
        assert_eq!(*answered.lock().unwrap(), vec!["req-1".to_string()]);
        engine.shutdown();
    }
}
