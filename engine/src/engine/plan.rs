//! The agent's plan, its now line and its closing box (`crate::progress`, task 017): each call is written down where the
//! screen reads it (the plan on the conversation, the other two on the reply under way) and answered at once.
use super::*;
use crate::progress;

impl Engine {
    /// Accepts a ready task through the ordinary send path, or dismisses its unchanged file.
    pub fn follow_up(&self, id: &str, file: &str, dismiss: bool) -> Result<(), String> {
        self.with(|c| c.follow_up(id, file, dismiss))
    }
}

impl Core {
    pub(super) fn preflight_plan_batch(
        &self,
        c: &Conversation,
        plan: &Plan,
    ) -> Option<(crate::batch::BatchPreflight, crate::batch::BatchMode)> {
        use crate::batch::{BatchItem, PreflightEnv, choose_execution_mode, preflight_batch};

        let batch = plan.contract.as_ref()?.batch.as_ref()?;
        let project = c.project_id.as_deref().and_then(|id| self.project_record(id));
        let folder_present = project.as_ref().is_some_and(|p| std::path::Path::new(&p.path).is_dir());
        let available_tools = if batch.items.values().any(|item| !item.required_tools.is_empty()) {
            self.catalog_store()
                .installed()
                .into_keys()
                .filter(|id| project.as_ref().is_some_and(|p| !p.disabled_mcp_servers.contains(id)))
                .collect()
        } else {
            Default::default()
        };
        let available_accounts = self
            .vendors()
            .into_iter()
            .filter(|v| self.ledger.of(*v).billing == Billing::Subscription)
            .map(|v| v.name().to_string())
            .collect();
        let items: Vec<_> = plan
            .steps
            .iter()
            .filter_map(|step| {
                let access = batch.items.get(&step.id)?;
                let open = step.state != StepState::Done;
                Some(BatchItem {
                    id: step.id.clone(),
                    title: step.text.clone(),
                    required_tools: if open { access.required_tools.clone() } else { vec![] },
                    required_accounts: if open { access.required_accounts.clone() } else { vec![] },
                    depends_on: step
                        .waits
                        .iter()
                        .filter(|id| !plan.steps.iter().any(|dep| dep.id == **id && dep.state == StepState::Done))
                        .cloned()
                        .collect(),
                    repeated_pattern: access.repeated_pattern,
                    failure_cost_high: access.failure_cost_high,
                })
            })
            .collect();
        let preflight = preflight_batch(&items, &PreflightEnv { folder_present, available_tools, available_accounts });
        let mode = choose_execution_mode(&preflight.ready);
        Some((preflight, mode))
    }

    pub(super) fn batch_start_allowed(
        &self,
        c: &Conversation,
        plan: &Plan,
        step: &str,
        preflight: &crate::batch::BatchPreflight,
        mode: &crate::batch::BatchMode,
    ) -> Result<(), &'static str> {
        use crate::batch::BatchMode;
        let Some(batch) = plan.contract.as_ref().and_then(|contract| contract.batch.as_ref()) else { return Ok(()) };
        if !batch.items.contains_key(step) {
            return Ok(());
        }
        if preflight.blocked.iter().any(|id| id == step) {
            return Err("that batch piece has missing prerequisites; the plan lists the shared blockers");
        }
        match mode {
            BatchMode::Serial
                if plan.steps.iter().any(|s| {
                    batch.items.contains_key(&s.id)
                        && s.id != step
                        && s.state != StepState::Done
                        && (s.worker.is_some() || s.conversation.is_some())
                }) =>
            {
                Err("this batch runs one piece at a time")
            }
            BatchMode::PilotFirst { pilot_id, .. } if pilot_id != step => {
                let passed = plan.steps.iter().any(|pilot| {
                    pilot.id == *pilot_id
                        && pilot.state == StepState::Done
                        && pilot.check.as_deref().is_some_and(|check| {
                            let root = self.live.get(&c.id).map(|l| l.cwd.to_string_lossy()).unwrap_or_default();
                            crate::proof::batch_check_passed(c, check, &root, batch.changed_after.get(pilot_id).copied().unwrap_or(plan.at))
                        })
                });
                if passed { Ok(()) } else { Err("join the batch pilot, mark it done and run its check before starting the rest") }
            }
            _ => Ok(()),
        }
    }

    fn boundary_demand(&self, conv: &str, tool: &str, input: &serde_json::Value) -> (crate::model::PlanSize, Option<&'static str>) {
        use crate::model::PlanSize;
        let Some(c) = self.convs.get(conv).filter(|c| c.area == Area::Project) else { return (PlanSize::Small, None) };
        let Ok(cwd) = self.cwd_of(c) else {
            return (PlanSize::Risky, Some("unknown"));
        };
        let Some(cwd) = cwd.to_str() else {
            return (PlanSize::Risky, Some("unknown"));
        };
        let roots = Store::data_roots().iter().map(|p| p.to_string_lossy().into_owned()).collect::<Vec<_>>();
        let credentials =
            crate::permissions::relocated_credentials(&|key| std::env::var(key).ok()).into_iter().map(|(p, _)| p).collect::<Vec<_>>();
        let classify = |tool: &str, input: &serde_json::Value| {
            crate::permissions::plan_boundary(cwd, cwd, &roots, &credentials, c.copy.is_some(), tool, input, false)
        };
        let demand = classify(tool, input);
        if matches!(demand, (PlanSize::Risky, Some("credentials" | "data" | "unknown"))) {
            return demand;
        }
        let probed = crate::permissions::plan_probe(cwd, tool, input, |prefix| {
            let metadata = prefix.symlink_metadata()?;
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if metadata.file_attributes() & 0x400 != 0 {
                    return Ok(PlanSize::Risky);
                }
            }
            Ok(if metadata.file_type().is_symlink() { PlanSize::Risky } else { PlanSize::Small })
        });
        if probed.0 >= demand.0 { probed } else { demand }
    }

    pub(super) fn plan_allows(&self, conv: &str, tool: &str, input: &serde_json::Value) -> bool {
        let demand = self.boundary_demand(conv, tool, input).0;
        demand == crate::model::PlanSize::Small || self.convs.get(conv).and_then(|c| c.plan.as_ref()).is_some_and(|p| p.covers(demand))
    }

    pub(super) fn hold_plan_boundary(&mut self, conv: &str, request: &str, tool: &str, input: &serde_json::Value) -> bool {
        use crate::model::PlanSize;
        if ["AskUserQuestion", "ExitPlanMode"].contains(&tool) {
            return false;
        }
        if self.turn(conv).is_none() {
            if let Some(live) = self.live.get(conv) {
                drop(live.session.answer(request, false));
            }
            return true;
        }
        let (size, reason) = self.boundary_demand(conv, tool, input);
        if size == PlanSize::Small {
            return false;
        }
        let Some(c) = self.convs.get_mut(conv) else { return false };
        let plan = c.plan.get_or_insert_with(|| Plan {
            steps: vec![],
            parts: vec![],
            size: PlanSize::Small,
            raised_because: None,
            contract: None,
            at: now(),
            parts_at: 0,
            earlier: 0,
            estimate: None,
        });
        if size > plan.size {
            plan.size = size;
            plan.raised_because = reason.map(str::to_string);
            self.save(conv);
            (self.emit)(AppEvent::Plan { conversation_id: conv.into(), plan: self.shown_plan(conv) });
        }
        if self.convs.get(conv).and_then(|c| c.plan.as_ref()).is_some_and(|p| p.covers(size)) {
            return false;
        }
        // Full access still holds the action, and returns the missing planning work to the agent by itself once per turn, on every
        // CLI (R549, R564). Claude bench run of 2026-11-29: a held command waited 35 minutes on a card in an unattended Full
        // access run. Per turn, not per message of the person: a carry-on, a follow wake or a scheduled run is nobody's to answer
        // either. Claude reads the reason in its denial within the same turn; the others get it as a wake, sent once per message.
        let current = self.live.get(conv).and_then(|l| l.turn.clone());
        let automatic = self.live.get(conv).is_some_and(|l| l.permissions == Permissions::FullAccess)
            && current.is_some()
            && self.plan_returned.get(conv) != current.as_ref()
            && self.convs.get(conv).is_some_and(|c| {
                let is_plan_wake = |wake: &Wake| wake.why == "wake.planContract";
                !c.queued.iter().any(|q| q.wake.as_ref().is_some_and(is_plan_wake))
                    && !c
                        .messages
                        .iter()
                        .rev()
                        .take_while(|m| m.role != Role::User || m.wake.is_some())
                        .any(|m| m.wake.as_ref().is_some_and(is_plan_wake))
            });
        let card = serde_json::json!({
            "planBoundary": {"tool": tool, "input": input},
            "questions": [{"question": "plan.contractQuestion", "header": "plan.label", "multiSelect": false,
                "options": [{"label": "plan.stateContract", "description": "plan.contractDefault"}]}]
        });
        let first = automatic.then(|| super::keep_going::first_choices(&card)).flatten();
        let turn = if let Some(m) = self.turn(conv) {
            let list = m.permissions.get_or_insert_default();
            list.retain(|p| p.request_id != request);
            list.push(Permission {
                request_id: request.into(),
                tool: "AskUserQuestion".into(),
                input: card,
                asked_at: Some(now()),
                epoch: None,
            });
            Some(m.id.clone())
        } else {
            None
        };
        self.save(conv);
        if let Some(turn) = turn {
            self.weigh(conv);
            self.push(conv, Some(&turn), true);
            // Marked only once the refusal is handed over: a full queue or a stale turn leaves the card, watched as in Ask.
            if first.is_some_and(|(answers, chosen)| self.answer_unattended(conv, &turn, request, answers, chosen)) {
                self.plan_returned.insert(conv.to_string(), turn.clone());
            } else {
                self.watch_question(conv, &turn, request);
            }
        }
        true
    }

    fn resume_plan_permissions(&mut self, conv: &str) {
        if self.convs.get(conv).is_some_and(|c| c.stopped) {
            return;
        }
        let Some(sid) = self.live.get(conv).map(|l| l.sid) else { return };
        let asks = self.turn(conv).and_then(|m| m.permissions.take()).unwrap_or_default();
        for p in asks {
            let boundary = &p.input["planBoundary"];
            let (tool, input) = if let Some(tool) = boundary["tool"].as_str() {
                (tool.to_string(), boundary["input"].clone())
            } else if ["AskUserQuestion", "ExitPlanMode"].contains(&p.tool.as_str()) {
                if let Some(m) = self.turn(conv) {
                    m.permissions.get_or_insert_default().push(p);
                }
                continue;
            } else {
                (p.tool, p.input)
            };
            self.handle(conv, sid, EngineEvent::Permission { request_id: p.request_id, tool, input });
        }
    }

    fn follow_up_project(&self, id: &str) -> Option<crate::model::Project> {
        let c = self.convs.get(id)?;
        if c.area != Area::Project {
            return None;
        }
        self.store.projects().into_iter().find(|p| Some(&p.id) == c.project_id.as_ref())
    }

    pub(super) fn ready_follow_ups(&self, id: &str, tasks: &[crate::model::FollowUpTask]) -> Vec<crate::model::FollowUpTask> {
        if tasks.is_empty() {
            return vec![];
        }
        // Saved rows also project offers after restart, before their conversation has loaded.
        let project_id = self.convs.get(id).and_then(|c| c.project_id.clone()).or_else(|| self.store.get(id).and_then(|c| c.project_id));
        let Some(project) = self.store.projects().into_iter().find(|p| Some(&p.id) == project_id.as_ref()) else { return vec![] };
        let root = Path::new(&project.path);
        // shortcut: adopted task folders remain read-only; add an approved writer before offering new tasks there.
        if !matches!(self.store.read_adopted_tasks(&project.id, root), Ok(None)) {
            return vec![];
        }
        let active = self.live.get(id).is_some_and(|l| l.turn.is_some())
            || self.convs.get(id).is_some_and(|c| c.compacting || c.messages.last().is_some_and(|m| m.status == Some(Status::Streaming)));
        let tasks: Vec<_> = tasks.iter().map(|t| crate::model::FollowUpTask { sent: t.sent && active, ..t.clone() }).collect();
        crate::project::memory::ready_follow_ups(root, &tasks).unwrap_or_default()
    }

    fn follow_up(&mut self, id: &str, file: &str, dismiss: bool) -> Result<(), String> {
        let c = self.load(id).ok_or("error.conversationGone")?;
        let task = c.follow_ups.iter().find(|t| t.file == file).cloned().ok_or("error.memory.changed")?;
        let project = self.follow_up_project(id).ok_or("error.projectGone")?;
        if dismiss {
            crate::project::memory::remove_follow_up(Path::new(&project.path), &task)?;
            self.convs.get_mut(id).unwrap().follow_ups.retain(|t| t.file != file);
            self.try_save(id)?;
        } else {
            let c = &self.convs[id];
            if self.live.get(id).is_some_and(|l| l.turn.is_some())
                || c.compacting
                || c.messages.last().is_some_and(|m| m.status == Some(Status::Streaming))
                || !self.ready_follow_ups(id, &c.follow_ups).iter().any(|t| t.file == file)
            {
                return Err("error.memory.changed".into());
            }
            let request = SendRequest {
                conversation_id: Some(id.into()),
                area: c.area,
                project_id: c.project_id.clone(),
                text: format!("{}\n\n{}", task.title, Path::new(&project.path).join(&task.file).display()),
                images: vec![],
                files: vec![],
                choice: c.choice.clone().ok_or("error.noSubscription")?,
            };
            // The task and its message commit together in send's admission save, before dispatch starts.
            // `follow_up` is the person's own (Person reach), so this send may close the temporary Chat left open.
            if let Err(error) = self.send_task(request, None, Some(file), true) {
                *self.convs.get_mut(id).unwrap().follow_ups.iter_mut().find(|t| t.file == file).unwrap() = task;
                self.try_save(id)?;
                return Err(error);
            }
        }
        (self.emit)(AppEvent::List);
        Ok(())
    }

    fn close_follow_ups(&mut self, conv: &str, input: &serde_json::Value, done: bool) -> Result<(), String> {
        let tasks: Vec<progress::FollowUp> = match input.get("follow_ups") {
            Some(value) => serde_json::from_value(value.clone()).map_err(|_| "Send follow_ups as task objects with title and done.")?,
            None => vec![],
        };
        if tasks.len() > 32 {
            return Err("Send at most 32 follow-ups at once.".into());
        }
        for task in &tasks {
            task.task_file()?;
        }
        let Some(project) = self.follow_up_project(conv) else {
            return if tasks.is_empty() { Ok(()) } else { Err("Follow-ups need a project folder.".into()) };
        };
        let root = Path::new(&project.path);
        if !matches!(self.store.read_adopted_tasks(&project.id, root), Ok(None)) {
            return if tasks.is_empty() {
                Ok(())
            } else {
                Err("This project's task folder is read-only in Faber. No new task was written.".into())
            };
        }
        if self.convs[conv].follow_ups.len() + tasks.len() > 256 {
            return Err("Dismiss existing follow-ups before adding more.".into());
        }
        let question = self.convs[conv].messages.iter().rev().find(|m| m.role == Role::User && m.wake.is_none()).map(|m| m.id.clone());
        for task in tasks {
            let revision = crate::project::memory::revision(task.task_file()?.as_bytes());
            // Tasks this conclusion will remove cannot stand in for a new offer.
            if self.convs[conv].follow_ups.iter().any(|t| t.revision == revision && !(done && t.sent && t.message == question)) {
                continue;
            }
            let saved = crate::project::memory::write_follow_up(root, &task)?;
            self.convs.get_mut(conv).unwrap().follow_ups.push(saved.clone());
            if let Err(error) = self.try_save(conv) {
                crate::project::memory::remove_follow_up(root, &saved)?;
                self.convs.get_mut(conv).unwrap().follow_ups.retain(|t| t.file != saved.file);
                return Err(error);
            }
        }
        Ok(())
    }

    fn finish_follow_ups(&mut self, conv: &str) -> &'static str {
        let Some(project) = self.follow_up_project(conv) else { return "" };
        let root = Path::new(&project.path);
        if !matches!(self.store.read_adopted_tasks(&project.id, root), Ok(None)) {
            return "";
        }
        let question = self.convs[conv].messages.iter().rev().find(|m| m.role == Role::User && m.wake.is_none()).map(|m| &m.id);
        let sent: Vec<_> = self.convs[conv].follow_ups.iter().filter(|t| t.sent && t.message.as_ref() == question).cloned().collect();
        let mut notice = "";
        for task in sent {
            if crate::project::memory::remove_follow_up(root, &task).is_ok() {
                self.convs.get_mut(conv).unwrap().follow_ups.retain(|t| t.file != task.file);
            } else {
                self.convs.get_mut(conv).unwrap().follow_ups.iter_mut().find(|t| t.file == task.file).unwrap().sent = false;
                notice = "The follow-up file was kept because it changed or could not be removed. The work can still conclude.";
            }
        }
        notice
    }
    /// Adds what something cost, in US$, to the job's running total (rule 7): the conversation's, and its parent's when an
    /// agent started it. It is called where each cost is written (a turn, a helper, a quick side question), so the spend is
    /// read in one step and never counted again from the conversations. A cost not known adds nothing, so the warning can
    /// come late; an estimate sent mid-turn counts that whole turn. The parent is saved here; the caller saves the conversation, as it does for its cost.
    pub(super) fn add_spend(&mut self, conv: &str, usd: Option<f64>) {
        let Some(usd) = usd.filter(|usd| usd.is_finite() && *usd > 0.0) else { return };
        let Some(c) = self.convs.get_mut(conv) else { return };
        c.spent_usd += usd;
        let (parent, fix) = (c.started_by.clone(), c.goal_fix.clone());
        if let Some(parent) = parent.clone().filter(|p| self.load(p).map(|p| p.spent_usd += usd).is_some()) {
            self.save(&parent);
        }
        // A fix Faber started for a standing goal counts against the project's day (`goals.rs`), helpers and children included.
        if let Some(project) = fix {
            self.goal_spent(&project, usd);
        }
    }

    /// Whether the conversation's job has passed its estimate by half (rule 7): support work runs cheaper, extras wait. A
    /// conversation an agent started follows the job of the agent that started it.
    pub(super) fn economy(&self, conv: &str) -> bool {
        let on = |id: &str| self.convs.get(id).and_then(|c| c.estimate).is_some_and(|e| e.economy);
        on(conv) || self.convs.get(conv).and_then(|c| c.started_by.as_deref()).is_some_and(on)
    }

    /// At the end of a turn: when the job has spent more than half again its estimate, switch to economy mode once and tell
    /// the screen. It only warns and changes how support work runs; it never stops anything.
    pub(super) fn check_estimate(&mut self, conv: &str) {
        let Some(c) = self.convs.get_mut(conv) else { return };
        let spent = c.spent_cents();
        let Some(e) = c.estimate.as_mut().filter(|e| !e.economy && progress::passed(e, spent)) else { return };
        e.economy = true;
        self.save(conv);
        let plan = self.shown_plan(conv);
        (self.emit)(AppEvent::Plan { conversation_id: conv.to_string(), plan });
        self.refresh_running();
    }

    /// The plan as the screen draws it: the estimate in it, and for each step a conversation this one started does, where that
    /// conversation stands (task 040), including the saved state of a conversation not in memory.
    pub(super) fn shown_plan(&self, conv: &str) -> Option<Plan> {
        let mut plan = self.convs.get(conv)?.shown_plan()?;
        for step in &mut plan.steps {
            if let Some(worker) = &step.worker {
                step.conversation = Some(worker.conversation.clone());
            }
            step.member = step.conversation.as_deref().map(|id| self.plan_member_state(id));
            if step.state == StepState::Done && matches!(step.member, Some(MemberState::Running | MemberState::Waiting)) {
                step.state = StepState::Active;
            }
        }
        Some(plan)
    }

    fn plan_member_state(&self, id: &str) -> MemberState {
        match self.convs.get(id) {
            Some(c) => siblings::member_state(self.live_sibling_state(c)),
            None => self.store.get(id).map_or(MemberState::Stopped, |mut c| {
                for message in &mut c.messages {
                    message.closed |= message.status == Some(Status::Streaming);
                    settle(message);
                }
                siblings::member_state(siblings::state_of(false, &c))
            }),
        }
    }

    /// Work resumed after a step was marked done: the agent must confirm it again after this turn ends.
    pub(super) fn reopen_busy_plan_steps(&mut self, lead: &str, cached_only: bool) {
        let Some(plan) = self.convs.get(lead).and_then(|c| c.plan.as_ref()) else { return };
        let busy: Vec<_> = plan
            .steps
            .iter()
            .enumerate()
            .filter_map(|(i, step)| {
                let id = step.worker.as_ref().map(|w| w.conversation.as_str()).or(step.conversation.as_deref())?;
                (step.state == StepState::Done
                    && (!cached_only || self.convs.contains_key(id))
                    && matches!(self.plan_member_state(id), MemberState::Running | MemberState::Waiting))
                .then_some(i)
            })
            .collect();
        if busy.is_empty() {
            return;
        }
        if let Some(plan) = self.convs.get_mut(lead).and_then(|c| c.plan.as_mut()) {
            for i in busy {
                plan.steps[i].state = StepState::Active;
            }
        }
        self.save(lead);
    }

    /// The plans of conversations whose steps name one of `changed`, sent again: a step's state follows its conversation.
    pub(super) fn plans_naming(&mut self, changed: &HashSet<String>) {
        let leaders: Vec<String> = self
            .convs
            .iter()
            .filter(|(_, c)| {
                c.plan.as_ref().is_some_and(|p| {
                    p.steps.iter().any(|s| {
                        s.worker
                            .as_ref()
                            .map(|w| w.conversation.as_str())
                            .or(s.conversation.as_deref())
                            .is_some_and(|id| changed.contains(id))
                    })
                })
            })
            .map(|(id, _)| id.clone())
            .collect();
        for id in leaders {
            let plan = self.shown_plan(&id);
            (self.emit)(AppEvent::Plan { conversation_id: id, plan });
        }
    }

    pub(super) fn progress_call(&mut self, conv: &str, call: String, tool: &'static str, input: serde_json::Value) {
        let Some(sid) = self.live.get(conv).map(|l| l.sid) else { return };
        let (ok, text) = match self.write_progress(conv, tool, &input) {
            Ok(text) => (true, text),
            Err(why) => (false, why),
        };
        if let Some(l) = self.live.get(conv).filter(|l| l.sid == sid) {
            l.session.helper_reply(&call, ok, text);
        }
    }

    /// Method 2, slice 6: a done closing box is one line in the project's local count (`method_log`), with the seconds since
    /// the person's last message. shortcut: that is the time of one attempt, not of the request to its accepted close; keep the
    /// request's first message if the whole task's time is ever needed.
    fn count_close(&self, conv: &str) {
        let Some((project, c)) = self.method_project(conv) else { return };
        let Some(last) = c.messages.iter().rev().find(|m| m.role == Role::User).map(|m| m.at) else { return };
        let at = now();
        let (dir, secs) = (self.opts.data_dir.clone(), at.saturating_sub(last) / 1000);
        self.opts.runtime.spawn_blocking(move || crate::method_log::note(&dir, &project, at, "closed", secs));
    }

    /// Method 2, slice 6: a message from the person right after a done closing box says the result was not accepted as it
    /// stood. It is read once the message and its reply are in the conversation (`count_correction`, on every path that starts
    /// or steers a turn), so a send that was refused counts nothing; Faber's own messages (`wake`) are not the person's, and
    /// a turn started again shows the same message, whose time the log takes once. shortcut: any next message counts, with
    /// no reading of its words (a thanks counts too); classify it if the number turns out too noisy.
    pub(super) fn count_correction(&self, conv: &str) {
        let Some((project, c)) = self.method_project(conv) else { return };
        let [.., closing, question, reply] = c.messages.as_slice() else { return };
        let done = closing.role == Role::Assistant && closing.wrap_up.as_ref().is_some_and(|w| w.done);
        if !done || question.role != Role::User || question.wake.is_some() || reply.role != Role::Assistant {
            return;
        }
        let (dir, at) = (self.opts.data_dir.clone(), question.at);
        self.opts.runtime.spawn_blocking(move || crate::method_log::note(&dir, &project, at, "corrected", 0));
    }

    /// A project's own conversation and the project, the only place the count is kept.
    fn method_project(&self, conv: &str) -> Option<(String, &Conversation)> {
        let c = self.convs.get(conv).filter(|c| c.area == Area::Project)?;
        Some((c.project_id.clone()?, c))
    }

    /// The screen's living views of a conversation, folded from its stored messages (`views::living`); `always` also sends none.
    pub(super) fn emit_views(&self, conv: &str, always: bool) {
        let Some(c) = self.convs.get(conv) else { return };
        let mut views = crate::views::living(&c.messages);
        self.see_views(conv, &mut views);
        if always || !views.is_empty() {
            (self.emit)(AppEvent::Views { conversation_id: conv.to_string(), views });
        }
    }

    /// After a step that can change what a fact says (a check, an edit, Verify, a helper), the views go again with fresh
    /// facts. A conversation with no views costs one scan of its stored text and sends nothing.
    pub(super) fn step_views(&self, conv: &str, call: &str) {
        let Some(c) = self.convs.get(conv) else { return };
        let step = c.messages.iter().rev().flat_map(|m| m.tools.iter().flatten()).find(|t| t.id == call);
        if step.is_some_and(|t| t.check || t.name == crate::nudge::TOOL || t.name == "Helper" || !crate::nudge::edited(t).is_empty()) {
            self.emit_views(conv, false);
        }
    }

    /// Faber's own facts for the views (`views::see`): the stored steps, and the browser captures kept on disk.
    fn see_views(&self, conv: &str, views: &mut [crate::views::Living]) {
        let Some(c) = self.convs.get(conv).filter(|_| !views.is_empty()) else { return };
        crate::views::see(views, &c.messages, &super::browse::kept_pictures(&self.opts.data_dir, c));
    }

    /// The `view` tool: patches a view by id and answers its problems, or with no source answers its current source. The
    /// call is stored with the reply like any tool call, and the views are folded from there; applying it here as well
    /// changes nothing when it is already stored, since a patch merged twice gives the same view.
    fn view_call(&mut self, conv: &str, input: &serde_json::Value) -> Result<String, String> {
        use crate::views;
        let id = input["id"].as_str().unwrap_or(views::MAIN);
        let mut living = views::living(&self.convs.get(conv).ok_or("The conversation is gone.")?.messages);
        let Some(source) = input["source"].as_str() else {
            return Ok(living
                .iter()
                .find(|view| view.id == id)
                .map_or(format!("There is no view {id} yet."), |view| view.program.to_string()));
        };
        let message = self.turn(conv).map(|m| m.id.clone()).unwrap_or_default();
        let mut issues = views::apply(&mut living, id, source, &message, now());
        let Some(view) = living.iter_mut().find(|view| view.id == id) else {
            return Ok(serde_json::to_string(&issues).unwrap_or_default());
        };
        let (root, more) = views::resolve(&view.program);
        view.root = root;
        issues.extend(more);
        let count = view.program.statements.len();
        self.see_views(conv, &mut living);
        (self.emit)(AppEvent::Views { conversation_id: conv.to_string(), views: living });
        if issues.is_empty() {
            Ok(format!("OK: the person sees view {id}, {count} statements."))
        } else {
            Ok(format!("View {id} shows what it can; fix these: {}", serde_json::to_string(&issues).unwrap_or_default()))
        }
    }

    pub(super) fn write_progress(&mut self, conv: &str, tool: &str, input: &serde_json::Value) -> Result<String, String> {
        match tool {
            progress::PLAN_TOOL => {
                // A conversation of a step that was deleted frees its step before the list is compared with it.
                self.free_dead_workers(conv);
                let c = self.convs.get(conv).ok_or("The conversation is gone.")?;
                let leads = siblings::offers(c.area) && c.started_by.is_none();
                let estimate = progress::estimate(c.estimate, input, c.spent_cents())?;
                let at = now();
                let (mut plan, notes) = progress::plan_noted(c.plan.as_ref(), input, at)?;
                let steps_moved = c.plan.as_ref().map(|p| &p.steps) != plan.as_ref().map(|p| &p.steps);
                if let Some(changes) = input["parts"].as_array() {
                    for before in changes.iter().filter_map(|change| change["before"].as_str()) {
                        if !self.has_part_picture(conv, before) {
                            return Err(format!(
                                "{}: use a browse call id with a saved picture in this conversation",
                                progress::BAD_BEFORE
                            ));
                        }
                    }
                }
                if let Some(had) = &c.plan {
                    progress::keep_workers(had, &mut plan)?;
                }
                if let Some(plan) = &plan {
                    if let Some(batch) = plan.contract.as_ref().and_then(|contract| contract.batch.as_ref()) {
                        if !leads {
                            return Err("Only the project's lead can declare a batch.".into());
                        }
                        if plan.steps.iter().any(|s| batch.items.contains_key(&s.id) && s.conversation.is_some() && s.worker.is_none()) {
                            return Err("Start batch conversations with their step ids before linking them.".into());
                        }
                    }
                    for step in plan.steps.iter().filter(|s| s.state == StepState::Done) {
                        let id = step.worker.as_ref().map(|w| w.conversation.as_str()).or(step.conversation.as_deref());
                        if id.is_some_and(|id| matches!(self.plan_member_state(id), MemberState::Running | MemberState::Waiting)) {
                            return Err(format!("{}: {} still has a conversation working or waiting", progress::RUNNING, step.id));
                        }
                    }
                    progress::check_linked(plan)?;
                }
                // A step may only name a conversation this one started, so the plan never opens someone else's work.
                let started = |id: &str| match self.convs.get(id) {
                    Some(m) => m.started_by.as_deref() == Some(conv),
                    None => self.store.get(id).is_some_and(|m| m.started_by.as_deref() == Some(conv)),
                };
                if let Some(id) = plan.iter().flat_map(|p| &p.steps).filter_map(|s| s.conversation.as_deref()).find(|id| !started(id)) {
                    return Err(format!(
                        "No step was changed: {id} is not a conversation you started. Give a step only the id that start answered."
                    ));
                }
                let mut shown = plan.as_ref().map_or("The plan is cleared.".to_string(), |p| {
                    if p.steps.is_empty() && !p.parts.is_empty() {
                        return format!("The person sees the plan with {} parts.", p.parts.len());
                    }
                    let n = p.count();
                    format!("The person sees the plan: {} of {} steps done.", n.done, n.total)
                });
                if let Some(p) = plan.as_ref().filter(|_| leads) {
                    let batch_status = self.preflight_plan_batch(c, p);
                    let wave = if let Some((preflight, mode)) = &batch_status {
                        let mut serial_piece = false;
                        progress::wave_where(p, |step| {
                            if self.batch_start_allowed(c, p, &step.id, preflight, mode).is_err() {
                                return false;
                            }
                            if matches!(mode, crate::batch::BatchMode::Serial) && preflight.ready.iter().any(|item| item.id == step.id) {
                                return !std::mem::replace(&mut serial_piece, true);
                            }
                            true
                        })
                    } else {
                        progress::wave(p)
                    };
                    let wave: Vec<_> = wave.iter().map(|s| s.id.as_str()).collect();
                    if !wave.is_empty() {
                        shown = format!("{shown} Steps that can start together now: {}.", wave.join(", "));
                    }
                    if let Some((preflight, mode)) = batch_status {
                        shown = format!(
                            "{shown} Batch execution: {}. Shared blockers: {}.",
                            serde_json::json!(mode),
                            serde_json::json!(preflight.shared_blockers)
                        );
                    }
                }
                if estimate.is_some_and(|e| e.economy) {
                    shown = format!("{shown} {}", progress::ECONOMY_LINE);
                }
                for note in notes {
                    shown = format!("{shown} {note}");
                }
                let c = self.convs.get_mut(conv).ok_or("The conversation is gone.")?;
                (c.plan, c.estimate) = (plan, estimate);
                // During a reply the answer says when what the person sees trails the work (`progress::map_behind`).
                if let Some(status_at) = self.turn(conv).map(|m| m.now_at) {
                    if let Some(behind) = self.convs[conv].plan.as_ref().and_then(|p| progress::map_behind(p, steps_moved)) {
                        shown = format!("{shown} {behind}");
                    }
                    if steps_moved && status_at.is_some_and(|t| at.saturating_sub(t) > progress::BEHIND_MS) {
                        shown = format!("{shown} Your status line is over 10 minutes old: send status with what you do now.");
                    }
                }
                self.save(conv);
                self.resume_plan_permissions(conv);
                let plan = self.shown_plan(conv);
                (self.emit)(AppEvent::Plan { conversation_id: conv.to_string(), plan });
                self.refresh_running();
                Ok(shown)
            }
            progress::VIEW_TOOL => self.view_call(conv, input),
            progress::STATUS_TOOL => {
                let now_line = progress::status(input)?;
                let m = self.turn(conv).ok_or("No reply is under way.")?;
                m.now = Some(now_line);
                m.now_at = Some(now());
                let id = m.id.clone();
                self.push(conv, Some(&id), true);
                self.refresh_running();
                Ok("The person sees it.".into())
            }
            progress::WRAP_UP_TOOL => {
                let mut box_ = progress::wrap_up(input)?;
                if self.turn(conv).is_none() {
                    return Err("No reply is under way.".into());
                }
                self.weigh_proof(conv, &mut box_)?;
                self.close_follow_ups(conv, input, box_.done)?;
                let m = self.turn(conv).ok_or("No reply is under way.")?;
                let done = box_.done;
                let concluded = box_.outcome.is_some();
                let previous_wrap_up = m.wrap_up.replace(box_);
                let id = m.id.clone();
                // The job is over only when the agent says so: its estimate, and economy mode with it, go; a later list starts
                // with none. The spend stays, and a new estimate counts from it.
                let estimate = if done { self.convs.get_mut(conv).and_then(|c| c.estimate.take()) } else { None };
                let ended = estimate.is_some();
                // Publish durably before deleting task files, which may live on another filesystem.
                if let Err(error) = self.try_save(conv) {
                    self.turn(conv).unwrap().wrap_up = previous_wrap_up;
                    if done {
                        self.convs.get_mut(conv).unwrap().estimate = estimate;
                    }
                    return Err(error);
                }
                let follow_ups_notice = if done {
                    self.count_close(conv);
                    let notice = self.finish_follow_ups(conv);
                    self.save(conv);
                    notice
                } else {
                    ""
                };
                self.refresh_project_memory(conv);
                if ended {
                    let plan = self.shown_plan(conv);
                    (self.emit)(AppEvent::Plan { conversation_id: conv.to_string(), plan });
                }
                self.push(conv, Some(&id), true);
                let lead = if concluded {
                    "Concluded. Now write your closing message to the person in your own words: what you did, the result, what is not                      done and what you checked. Then end your turn."
                } else {
                    "The person sees the box. End your turn now, without repeating the recap."
                };
                let r = crate::results::tally(self.convs.get(conv).ok_or("The conversation is gone.")?);
                let (d, c) = (r.delivered, r.cost);
                Ok(format!(
                    "{lead}\n{follow_ups_notice}\nResults: {} files, {}/{} checks passed, {} commits, {} pull requests, {} artifacts, {} answers; cost: {}${} API value, {} input and {} output tokens, {} ms work (current turn may be incomplete).",
                    d.files,
                    d.checks_passed,
                    d.checks_run,
                    d.commits,
                    d.prs,
                    d.artifacts,
                    d.answers,
                    if c.unpriced > 0 { "at least " } else { "" },
                    c.usd,
                    c.input_tokens,
                    c.output_tokens,
                    c.work_ms,
                    lead = lead
                ))
            }
            _ => Err("Faber has no such tool.".into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn size_boundary_engine_call_including_existing_parent_probes_is_measured() {
        let dir = crate::workspace::TestRoot::new();
        let (app, _) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let project = app.add_project(&folder.path().to_string_lossy()).unwrap();
        app.with(|core| {
            let conv = core.convs.get_mut(&id).unwrap();
            conv.area = Area::Project;
            conv.project_id = Some(project.id);
            let input = serde_json::json!({"file_path":"src/new.txt"});
            let started = std::time::Instant::now();
            for _ in 0..1_000 {
                assert_eq!(core.boundary_demand(&id, "Read", &input).0, crate::model::PlanSize::Small);
            }
            eprintln!(
                "size_boundary_engine: {:.0} ns/call including existing-parent probes over 1000 approvals (debug)",
                started.elapsed().as_nanos() as f64 / 1_000.0
            );
        });
        app.shutdown();
    }

    #[tokio::test]
    async fn the_plan_answer_says_when_the_map_or_the_status_trails_the_work() {
        let dir = crate::workspace::TestRoot::new();
        let (app, _) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
        app.with(|c| {
            let call = serde_json::json!({"steps":[{"text":"Build","state":"in_progress"}],
                "parts":[{"id":"a","area":"A","name":"One","state":"done","evidence":"ran"}]});
            let answer = c.write_progress(&id, progress::PLAN_TOOL, &call).unwrap();
            assert!(answer.contains("The map is behind the work"), "{answer}");
            c.write_progress(&id, progress::STATUS_TOOL, &serde_json::json!({"text":"Building"})).unwrap();
            c.turn(&id).unwrap().now_at = Some(1);
            let call = serde_json::json!({"steps":[{"text":"Build","state":"done","evidence":"ran"},{"text":"Test","state":"in_progress"}],
                "parts":[{"id":"b","area":"A","name":"Two","state":"now"}]});
            let answer = c.write_progress(&id, progress::PLAN_TOOL, &call).unwrap();
            assert!(!answer.contains("map is behind") && answer.contains("status line is over 10 minutes old"), "{answer}");
        });
        app.shutdown();
    }

    #[tokio::test]
    async fn t515i_conclusion_recreates_the_current_sent_follow_up() {
        let dir = crate::workspace::TestRoot::new();
        let (app, _) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let project = app.add_project(&folder.path().to_string_lossy()).unwrap();
        let brief = serde_json::json!({"title":"Fix export", "done":"Export test passes"});
        let task: progress::FollowUp = serde_json::from_value(brief.clone()).unwrap();
        let mut task = crate::project::memory::write_follow_up(Path::new(&project.path), &task).unwrap();
        task.sent = true;
        task.message = Some("question-0".into());
        let file = Path::new(&project.path).join(&task.file);
        let original = std::fs::read(&file).unwrap();
        app.with_saves(false, |c| {
            let conv = c.convs.get_mut(&id).unwrap();
            conv.area = Area::Project;
            conv.project_id = Some(project.id);
            conv.follow_ups.push(task.clone());
            c.try_save(&id).unwrap();
            let input = serde_json::json!({"outcome":"done", "did":"Fixed export", "result":"Export works", "verified":"Export test",
                "follow_ups":[brief]});
            c.write_progress(&id, progress::WRAP_UP_TOOL, &input).unwrap();
            let saved = c.store.get(&id).unwrap();
            assert_eq!(saved.follow_ups.len(), 1, "concluding must leave one replacement for the repeated task");
            assert_eq!(c.convs[&id].follow_ups, saved.follow_ups);
            let replacement = &saved.follow_ups[0];
            assert!(!replacement.sent && replacement.message.is_none());
            assert_eq!(replacement.title, task.title);
            assert_eq!(replacement.revision, task.revision);
            assert_ne!(replacement.file, task.file);
            assert_eq!(std::fs::read(Path::new(&project.path).join(&replacement.file)).unwrap(), original);
            assert!(!file.exists());
            assert_eq!(std::fs::read_dir(Path::new(&project.path).join(".faber/tasks")).unwrap().count(), 1);
            assert!(saved.messages.last().unwrap().wrap_up.as_ref().unwrap().done);
        });
        app.shutdown();
    }

    #[tokio::test]
    async fn t515i_dedup_keeps_tasks_that_will_not_be_removed() {
        for (outcome, sent, message) in [("blocked", true, "question-0"), ("done", true, "older-question"), ("done", false, "question-0")] {
            let dir = crate::workspace::TestRoot::new();
            let (app, _) = crate::engine::answer::tests::engine(&dir);
            let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
            let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
            let project = app.add_project(&folder.path().to_string_lossy()).unwrap();
            let brief = serde_json::json!({"title":"Fix export", "done":"Export test passes"});
            let task: progress::FollowUp = serde_json::from_value(brief.clone()).unwrap();
            let mut task = crate::project::memory::write_follow_up(Path::new(&project.path), &task).unwrap();
            task.sent = sent;
            task.message = Some(message.into());
            let file = Path::new(&project.path).join(&task.file);
            let original = std::fs::read(&file).unwrap();
            app.with_saves(false, |c| {
                let conv = c.convs.get_mut(&id).unwrap();
                conv.area = Area::Project;
                conv.project_id = Some(project.id);
                conv.follow_ups.push(task.clone());
                c.try_save(&id).unwrap();
                let input = serde_json::json!({"outcome":outcome, "did":"Fixed export", "result":"Export works", "verified":"Export test",
                    "follow_ups":[brief.clone(), brief]});
                c.write_progress(&id, progress::WRAP_UP_TOOL, &input).unwrap();
                assert_eq!(c.convs[&id].follow_ups, vec![task.clone()]);
                assert_eq!(c.store.get(&id).unwrap().follow_ups, vec![task]);
                assert_eq!(std::fs::read(&file).unwrap(), original);
                assert_eq!(std::fs::read_dir(Path::new(&project.path).join(".faber/tasks")).unwrap().count(), 1);
            });
            app.shutdown();
        }
    }

    #[tokio::test]
    async fn t515g_conclusion_syncs_directory_before_deleting_any_task() {
        use crate::store::{Disk, RealDisk, Store};
        use std::sync::atomic::{AtomicBool, Ordering};

        struct RecordingDisk {
            tasks: Vec<PathBuf>,
            events: Mutex<Vec<&'static str>>,
            fail: AtomicBool,
        }
        impl Disk for RecordingDisk {
            fn write(&self, path: &Path, bytes: &[u8]) -> std::io::Result<()> {
                let mut events = self.events.lock().unwrap();
                if self.tasks.iter().all(|task| !task.exists()) && !events.contains(&"task deletion") {
                    events.push("task deletion");
                }
                RealDisk.write(path, bytes)?;
                events.push("temp sync");
                Ok(())
            }
            fn rename(&self, from: &Path, to: &Path) -> std::io::Result<()> {
                RealDisk.rename(from, to)?;
                self.events.lock().unwrap().push("rename");
                Ok(())
            }
            fn flush(&self, path: &Path) -> std::io::Result<()> {
                self.events.lock().unwrap().push("dir sync");
                if self.fail.load(Ordering::Relaxed) {
                    return Err(std::io::Error::other("directory sync failed"));
                }
                RealDisk.flush(path)
            }
        }

        let dir = crate::workspace::TestRoot::new();
        let (app, _) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let project = app.add_project(&folder.path().to_string_lossy()).unwrap();
        let tasks: Vec<_> = ["Fix export", "Fix import"]
            .into_iter()
            .map(|title| {
                let task = serde_json::from_value(serde_json::json!({"title":title, "done":"Check passes"})).unwrap();
                let mut task = crate::project::memory::write_follow_up(Path::new(&project.path), &task).unwrap();
                task.sent = true;
                task.message = Some("question-0".into());
                task
            })
            .collect();
        let disk = Arc::new(RecordingDisk {
            tasks: tasks.iter().map(|task| Path::new(&project.path).join(&task.file)).collect(),
            events: Mutex::default(),
            fail: AtomicBool::new(true),
        });
        let originals: Vec<_> = disk.tasks.iter().map(|task| std::fs::read(task).unwrap()).collect();
        app.with_saves(false, |c| {
            let conv = c.convs.get_mut(&id).unwrap();
            conv.area = Area::Project;
            conv.project_id = Some(project.id);
            conv.follow_ups = tasks;
            c.try_save(&id).unwrap();
            c.store = Arc::new(Store::with_disk(dir.path(), disk.clone()));
            let input = serde_json::json!({"outcome":"done", "did":"Fixed files", "result":"Files work", "verified":"Checks pass"});
            assert_eq!(c.write_progress(&id, progress::WRAP_UP_TOOL, &input), Err("error.chat.saveFailed".into()));
            assert_eq!(*disk.events.lock().unwrap(), ["temp sync", "rename", "dir sync"]);
            for (task, original) in disk.tasks.iter().zip(&originals) {
                assert_eq!(&std::fs::read(task).unwrap(), original, "failed directory sync must retain every task");
            }
            assert!(c.convs[&id].messages.last().unwrap().wrap_up.is_none());
            assert_eq!(c.convs[&id].follow_ups.len(), 2);
            disk.fail.store(false, Ordering::Relaxed);
            disk.events.lock().unwrap().clear();
            c.write_progress(&id, progress::WRAP_UP_TOOL, &input).unwrap();
            assert_eq!(&disk.events.lock().unwrap()[..4], ["temp sync", "rename", "dir sync", "task deletion"]);
            assert!(disk.tasks.iter().all(|task| !task.exists()));
            assert!(c.store.get(&id).unwrap().messages.last().unwrap().wrap_up.as_ref().unwrap().done);
        });
        app.shutdown();
    }

    #[tokio::test]
    async fn t515a_rejected_conclusion_keeps_the_sent_follow_up_file() {
        let dir = crate::workspace::TestRoot::new();
        let (app, _) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let project = app.add_project(&folder.path().to_string_lossy()).unwrap();
        let task: progress::FollowUp =
            serde_json::from_value(serde_json::json!({"title":"Fix export", "done":"Export test passes"})).unwrap();
        let mut task = crate::project::memory::write_follow_up(Path::new(&project.path), &task).unwrap();
        task.sent = true;
        task.message = Some("question-0".into());
        let file = Path::new(&project.path).join(&task.file);
        let original = std::fs::read(&file).unwrap();
        app.with_saves(false, |c| {
            let conv = c.convs.get_mut(&id).unwrap();
            conv.area = Area::Project;
            conv.project_id = Some(project.id);
            conv.follow_ups = (0..256)
                .map(|i| {
                    if i == 0 {
                        task.clone()
                    } else {
                        crate::model::FollowUpTask { file: format!("other-{i}.md"), sent: false, ..task.clone() }
                    }
                })
                .collect();
            c.try_save(&id).unwrap();
            let input = serde_json::json!({"outcome":"done", "did":"Fixed export", "result":"Export works", "verified":"Export test",
                "follow_ups":[{"title":"First replacement", "done":"First check"}, {"title":"Second replacement", "done":"Second check"}]});
            assert_eq!(
                c.write_progress(&id, progress::WRAP_UP_TOOL, &input),
                Err("Dismiss existing follow-ups before adding more.".into())
            );
            assert_eq!(std::fs::read(&file).unwrap(), original, "a rejected conclusion must not delete its input task");
            assert!(c.convs[&id].messages.last().unwrap().wrap_up.is_none());
            assert_eq!(c.convs[&id].follow_ups.len(), 256);
            c.convs.get_mut(&id).unwrap().follow_ups.truncate(1);
            c.try_save(&id).unwrap();
            let saved = dir.path().join("conversations").join(format!("{id}.json"));
            let held = saved.with_extension("held");
            std::fs::rename(&saved, &held).unwrap();
            std::fs::create_dir(&saved).unwrap();
            let mut input = input;
            input.as_object_mut().unwrap().remove("follow_ups");
            assert!(c.write_progress(&id, progress::WRAP_UP_TOOL, &input).is_err(), "a failed conclusion save must be reported");
            assert_eq!(std::fs::read(&file).unwrap(), original);
            assert!(c.convs[&id].messages.last().unwrap().wrap_up.is_none());
            std::fs::remove_dir(&saved).unwrap();
            std::fs::rename(&held, &saved).unwrap();
            c.write_progress(&id, progress::WRAP_UP_TOOL, &input).unwrap();
            assert!(!file.exists());
            assert!(c.store.get(&id).unwrap().messages.last().unwrap().wrap_up.as_ref().unwrap().done);
        });
        app.shutdown();
    }

    #[tokio::test]
    async fn follow_up_refuses_compaction_and_streaming_admission_without_queueing_duplicates() {
        let dir = crate::workspace::TestRoot::new();
        let (app, _) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("finished", &[])]);
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let project = app.add_project(&folder.path().to_string_lossy()).unwrap();
        let task: crate::progress::FollowUp =
            serde_json::from_value(serde_json::json!({"title":"Fix export", "done":"Export test passes"})).unwrap();
        let task = crate::project::memory::write_follow_up(Path::new(&project.path), &task).unwrap();
        app.with(|c| {
            c.live.remove(&id);
            let conv = c.convs.get_mut(&id).unwrap();
            conv.area = Area::Project;
            conv.project_id = Some(project.id);
            conv.follow_ups.push(task.clone());
            conv.messages.last_mut().unwrap().status = Some(Status::Done);
            conv.compacting = true;
        });
        assert_eq!(app.follow_up(&id, &task.file, false), Err("error.memory.changed".into()));
        app.with(|c| {
            let conv = c.convs.get_mut(&id).unwrap();
            assert!(conv.queued.is_empty() && !conv.follow_ups[0].sent);
            conv.compacting = false;
            conv.messages.last_mut().unwrap().status = Some(Status::Streaming);
        });
        assert_eq!(app.follow_up(&id, &task.file, false), Err("error.memory.changed".into()));
        assert!(app.open(&id).unwrap().queued.is_empty());
        app.shutdown();
    }

    #[tokio::test]
    async fn project_memory_stale_paths_are_checked_only_after_a_closing_box() {
        let dir = crate::workspace::TestRoot::new();
        let (app, _) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        std::fs::create_dir(folder.path().join(".faber")).unwrap();
        let note = folder.path().join(".faber/memory.md");
        std::fs::write(&note, "- Use `src/missing.rs`.\n").unwrap();
        let project = app.add_project(&folder.path().to_string_lossy()).unwrap();
        app.with(|core| {
            let conv = core.convs.get_mut(&id).unwrap();
            conv.area = Area::Project;
            conv.project_id = Some(project.id.clone());
        });
        assert!(!app.project_memory(&project.id).unwrap().files.iter().flat_map(|f| &f.entries).any(|e| e.stale));
        app.with(|core| {
            core.write_progress(
                &id,
                progress::WRAP_UP_TOOL,
                &serde_json::json!({
                    "outcome": "blocked", "did": "Checked the project", "result": "Waiting for a file"
                }),
            )
        })
        .unwrap();
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            // The refresh replaces the note in place; on Windows a read can land between the two steps and find no file.
            while !std::fs::read_to_string(&note).unwrap_or_default().contains(" (stale?)") {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("a closing box refreshes stale paths, including a blocked close");
        app.shutdown();
    }

    #[tokio::test]
    async fn the_view_tool_patches_by_id_answers_problems_reads_back_and_reaches_the_screen() {
        use serde_json::json;
        let dir = crate::workspace::TestRoot::new();
        let (app, events) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
        let map = "root = Map([p1, p2])
p1 = Part(\"Site\", \"Login page\", \"now\")
p2 = Part(\"Site\", \"Booking\", \"missing\")";
        app.with(|c| {
            // The driver stores each call with the reply before Faber answers it, as it does every tool call.
            let call = |c: &mut Core, input: serde_json::Value| {
                let stored = json!({ "id": format!("call-{}", input), "name": crate::views::TOOL, "input": input });
                c.turn(&id).unwrap().tools.get_or_insert_default().push(serde_json::from_value(stored).unwrap());
                c.write_progress(&id, progress::VIEW_TOOL, &input).unwrap()
            };
            assert_eq!(call(c, json!({ "id": "map" })), "There is no view map yet.");
            assert_eq!(call(c, json!({ "id": "map", "source": map })), "OK: the person sees view map, 3 statements.");
            let answer = call(c, json!({ "id": "map", "source": "p2 = Part(\"Site\", \"Booking\", \"later\")" }));
            assert!(answer.contains("\"code\":\"type-mismatch\"") && answer.contains("\"statement\":\"p2\""), "{answer}");
            assert!(call(c, json!({ "id": "map" })).contains("p2 = Part(\"Site\", \"Booking\", \"later\")"));
            assert!(call(c, json!({ "id": "bad id", "source": map })).contains("over-limit"));
        });
        let sent = events.lock().unwrap().iter().rev().find_map(|event| match event {
            AppEvent::Views { conversation_id, views } if *conversation_id == id => Some(views.clone()),
            _ => None,
        });
        let views = sent.expect("the screen gets the views");
        assert_eq!((views.len(), views[0].id.as_str(), views[0].message_id.as_str()), (1, "map", "reply"));
        let json = serde_json::to_value(&views[0]).unwrap();
        assert_eq!(json["root"]["parts"].as_array().unwrap().len(), 1, "p2 is dropped, p1 still shows: {json}");
        app.shutdown();
    }

    #[tokio::test]
    async fn a_step_that_changes_a_fact_sends_the_views_again_and_others_do_not() {
        use crate::events::EngineEvent;
        use serde_json::json;
        let dir = crate::workspace::TestRoot::new();
        let (app, events) = crate::engine::answer::tests::engine(&dir);
        let id = crate::engine::answer::tests::seed(&app, crate::events::Session::from_fn(|_| {}), &[("reply", &[])]);
        let sent = || {
            events.lock().unwrap().iter().rev().find_map(|event| match event {
                AppEvent::Views { conversation_id, views } if *conversation_id == id => Some(views.clone()),
                _ => None,
            })
        };
        let step = |c: &mut Core, call: &str, name: &str, input: serde_json::Value| {
            c.handle(&id, 1, EngineEvent::Tool { id: call.into(), name: name.into(), input, parent: None });
            events.lock().unwrap().clear();
            c.handle(&id, 1, EngineEvent::ToolResult { id: call.into(), ok: true, declined: false, exit_code: None, text: String::new() });
        };
        app.with(|c| {
            c.turn(&id).unwrap().text =
                "```faber-view\nroot = Part(\"Site\", \"Login\", now, null, null, null, @files(\"src/*\"))\n```".into();
            step(c, "r1", "Read", json!({ "file_path": "src/a.ts" }));
        });
        assert!(sent().is_none(), "a read changes no fact");
        app.with(|c| step(c, "e1", "Edit", json!({ "file_path": "src/a.ts" })));
        let views = sent().expect("an edit sends the views again");
        assert_eq!(views[0].facts["files:src/*"], crate::views::Seen::Files { changed: 1 });
        app.shutdown();
    }
}
