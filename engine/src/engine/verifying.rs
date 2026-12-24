//! Faber's checks in a project conversation (`crate::verify`): the agent calls the `verify` tool, the engine reads the
//! project's checks and the changed files of the conversation's folder (its copy, R201), and answers once they ended.
//! Git runs away from the lock; the checks run on the engine's runtime.
use super::*;
use crate::verify::{self, Local, Outcome, Request, Verifier};

impl Engine {
    /// Gives the engine the verifier; without one the tool is not offered.
    pub fn set_verifier(&self, verifier: Arc<Verifier>) {
        self.with(|c| c.verifier = Some(verifier));
    }
}

/// What a verify of a conversation needs, read under the lock: the request (folder, checks, the PC's environment), how
/// to ask git, the branch its copy came from, and the conversation it is for (only its own stop ends it).
pub(super) struct Prepared {
    verifier: Arc<Verifier>,
    owner: String,
    request: Request,
    git: Option<GitRunner>,
    base: Option<String>,
}

/// A done refused for want of proof: the reply that wrote it, how many calls it had made by then, and the block itself.
pub(super) struct RefusedDone {
    pub(super) reply: String,
    pub(super) tools: usize,
    pub(super) input: serde_json::Value,
}

/// The checks of a finished verify, by how each ended.
fn verdicts(outcome: &Outcome) -> crate::model::VerifyChecks {
    let mut checks = crate::model::VerifyChecks::default();
    for check in &outcome.checks {
        match check.verdict {
            verify::Verdict::Passed | verify::Verdict::Unchanged => checks.passed.push(check.command.clone()),
            verify::Verdict::Failed | verify::Verdict::NotFinished => checks.failed.push(check.command.clone()),
            verify::Verdict::LeftOut => {}
        }
    }
    checks
}

/// The changed files of `folder`, asked of git on a blocking thread.
async fn changed_now(git: Option<GitRunner>, folder: PathBuf, base: Option<String>) -> Option<verify::Changed> {
    tokio::task::spawn_blocking(move || {
        let mut exec = git.and_then(|run| run())?;
        verify::changed(&mut *exec, &folder, base.as_deref())
    })
    .await
    .ok()
    .flatten()
}

impl Prepared {
    /// Starts the verify at once, so a stop that comes while git is asked what changed (away from any lock: it can take a
    /// second) stops it before any check starts. The future returned ends with the outcome.
    pub(super) fn start(self, runtime: &tokio::runtime::Handle) -> impl Future<Output = Outcome> + Send + 'static + use<> {
        let Prepared { verifier, owner, mut request, git, base } = self;
        let (folder, level) = (request.folder.clone(), request.level.unwrap_or(verify::Level::Fast));
        let made = async move {
            request.changed = changed_now(git, request.folder.clone(), base).await;
            request
        };
        verifier.start(runtime, folder, &owner, level, made)
    }
}

impl Core {
    /// The agent of a project conversation in full access gets the tool, where the shell gave a verifier. The checks run
    /// code the agent may have written, so only a mode in which it already runs commands without asking may start them.
    pub(super) fn offers_verify(&self, area: Area, permissions: Permissions) -> bool {
        area == Area::Project && permissions == Permissions::FullAccess && self.verifier.is_some()
    }

    pub(super) fn verify_request(&self, conv: &str, level: verify::Level) -> Result<Prepared, &'static str> {
        if self.rewind_blocked(conv) {
            return Err("error.rewind.busy");
        }
        let verifier = self.verifier.clone().ok_or("Faber's checks are not available here")?;
        let c = self.convs.get(conv).ok_or("the conversation is gone")?;
        let project =
            self.store.projects().into_iter().find(|p| Some(&p.id) == c.project_id.as_ref()).ok_or("this conversation has no project")?;
        let folder = self.cwd_of(c).map_err(|_| "the conversation's folder cannot be used")?;
        // The project's own checks (R137), as declared in this folder and confirmed by the person when they were.
        let view = crate::project::checks::view_in(&project, &folder);
        let request = Request {
            folder,
            level: Some(level),
            commands: view.commands,
            setup: view.setup,
            local: Local::read(Path::new(&project.path)),
            changed: None,
            project: Some(PathBuf::from(&project.path)),
        };
        let base = c.copy.as_ref().and_then(|copy| copy.base.clone());
        Ok(Prepared { verifier, owner: conv.to_string(), request, git: self.git.clone(), base })
    }

    /// The agent called the checks. A call that cannot run is answered at once with why; so is one from a process that no
    /// longer runs in full access.
    pub(super) fn verify_call(&mut self, conv: &str, call: String, input: serde_json::Value) {
        let Some(l) = self.live.get(conv) else { return };
        let (sid, permissions) = (l.sid, l.permissions);
        let part = self.verify_part(conv);
        let area = self.convs.get(conv).map_or(Area::Chat, |c| c.area);
        let prepared = verify::level(&input).and_then(|level| {
            if self.bench.off(BenchPart::Checks) || !self.offers_verify(area, permissions) {
                return Err("Faber's checks run only in full access");
            }
            self.verify_request(conv, level)
        });
        let prepared = match prepared {
            Ok(prepared) => prepared,
            Err(why) => return self.answer_verify(conv, sid, &call, false, format!("No check ran: {why}.")),
        };
        let pending = prepared.start(&self.opts.runtime);
        let (me, conv) = (self.me.clone(), conv.to_string());
        self.opts.runtime.spawn(async move {
            let outcome = pending.await;
            let Some(core) = me.upgrade() else { return };
            let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
            core.record_part_check(&conv, part.as_ref(), &outcome);
            if !outcome.checks.is_empty()
                && core.live.get(&conv).is_some_and(|live| live.sid == sid)
                && let Some(tool) =
                    core.turn(&conv).and_then(|m| m.tools.as_mut()?.iter_mut().find(|t| t.id == call && t.name == crate::nudge::TOOL))
            {
                tool.verify_checks = Some(Arc::new(verdicts(&outcome)));
            }
            core.answer_verify(&conv, sid, &call, outcome.ok(), outcome.text());
            core.rewind_checks_ended(&conv);
        });
    }

    /// The agent asked for the project's map: its folder is read away from the lock, and the answer goes back to the
    /// process that asked. It is offered where the checks are.
    pub(super) fn map_call(&mut self, conv: &str, call: String, input: serde_json::Value) {
        let Some(l) = self.live.get(conv) else { return };
        let (sid, permissions) = (l.sid, l.permissions);
        let Some(c) = self.convs.get(conv) else { return };
        if !self.offers_verify(c.area, permissions) {
            return self.answer_verify(conv, sid, &call, false, "Faber's project map is offered only in full access.".into());
        }
        let Ok(folder) = self.cwd_of(c) else {
            return self.answer_verify(conv, sid, &call, false, "The conversation's folder cannot be read.".into());
        };
        let (me, conv) = (self.me.clone(), conv.to_string());
        let read = self.opts.runtime.spawn_blocking(move || crate::map::answer(&crate::map::scan(&folder), &input));
        self.opts.runtime.spawn(async move {
            let (ok, text) = read.await.unwrap_or_else(|_| (false, "Faber could not read the folder.".into()));
            let Some(core) = me.upgrade() else { return };
            core.lock().unwrap_or_else(|e| e.into_inner()).answer_verify(&conv, sid, &call, ok, text);
        });
    }

    /// The agent's turn stopped or ended: the checks it started stop with it, and their processes end with their jobs.
    /// Another conversation's checks of the same folder (one without a copy of its own) go on.
    pub(super) fn stop_verify(&mut self, conv: &str) {
        let Some(verifier) = self.verifier.as_ref().filter(|v| !v.idle()) else { return };
        if let Some(folder) = self.convs.get(conv).filter(|c| c.area == Area::Project).and_then(|c| self.cwd_of(c).ok())
            && verifier.stop(&folder, conv)
        {
            self.rewind_checks_stopping(conv);
        }
    }

    /// The one part under way (now or redo), none when there is none or more than one: the rule browse pictures follow too.
    fn verify_part(&self, conv: &str) -> Option<(String, u64)> {
        let plan = self.convs.get(conv)?.plan.as_ref()?;
        let mut active = plan.parts.iter().filter(|p| !p.removed && matches!(p.state, PartState::Now | PartState::Redo));
        let first = active.next()?;
        active.next().is_none().then(|| (first.id.clone(), first.tries_epoch))
    }

    /// Record one try for a failed check. A subsequent pass ends the fixing message on the part.
    fn record_part_check(&mut self, conv: &str, part: Option<&(String, u64)>, outcome: &Outcome) {
        let Some((id, epoch)) = part else { return };
        if matches!(outcome.reason.as_deref(), Some("reason.verify.stopped" | "reason.verify.noChecks")) {
            return;
        }
        let failed = outcome.checks.iter().any(|check| check.verdict == verify::Verdict::Failed);
        let passed = !failed
            && outcome.ok()
            && outcome.checks.iter().any(|check| matches!(check.verdict, verify::Verdict::Passed | verify::Verdict::Unchanged));
        if !failed && !passed {
            return;
        }
        let Some(part) = self
            .convs
            .get_mut(conv)
            .and_then(|c| c.plan.as_mut())
            .and_then(|plan| plan.parts.iter_mut().find(|p| p.id == *id && p.tries_epoch == *epoch))
        else {
            return;
        };
        let tries = part.tries.saturating_add(u32::from(failed));
        let tries_passed = passed && tries > 0;
        if (tries, tries_passed) == (part.tries, part.tries_passed) {
            return;
        }
        part.tries = tries;
        part.tries_passed = tries_passed;
        self.save(conv);
        (self.emit)(AppEvent::Plan { conversation_id: conv.to_string(), plan: self.shown_plan(conv) });
    }

    /// The answer goes back only to the process that asked: a conversation that was stopped or moved on drops it.
    fn answer_verify(&self, conv: &str, sid: u64, call: &str, ok: bool, text: String) {
        if let Some(l) = self.live.get(conv).filter(|l| l.sid == sid) {
            l.session.helper_reply(call, ok, text);
        }
    }

    /// Whether Faber is running its own work on this conversation's files, so nothing new starts on them: the code-enforced done
    /// gate's checks on the newest reply, or a local commit being saved.
    pub(super) fn checks_running(&self, conv: &str) -> bool {
        self.committing.contains(conv)
            || self
                .convs
                .get(conv)
                .and_then(|c| c.messages.last())
                .and_then(|m| m.checks.as_ref())
                .is_some_and(|k| k.state == ChecksState::Running)
    }

    /// The project's folder, when Faber may run checks by itself on the reply that just ended: the switch is on, the AI already
    /// runs commands without asking there, and nothing else is happening to the conversation.
    fn may_run_checks(&self, conv: &str, reply_id: &str) -> Option<String> {
        if self.bench.off(BenchPart::Checks)
            || !self.automatic(crate::automations::Automation::Checks)
            || self.waiting_command(conv).is_some()
        {
            return None;
        }
        let permissions = self.live.get(conv).map(|l| l.permissions).unwrap_or_else(|| self.access(conv));
        let c = self.convs.get(conv)?;
        if c.area != Area::Project
            || c.stopped
            || c.archived_at.is_some()
            || c.waiting_on.is_some()
            || c.compacting
            || c.send_after_stop.is_some()
            || !self.offers_verify(c.area, permissions)
        {
            return None;
        }
        c.messages
            .last()
            .filter(|m| m.id == reply_id && m.role == Role::Assistant && m.status == Some(Status::Done) && m.checks.is_none())?;
        let live = self.live.get(conv).map(|l| l.cwd.to_string_lossy().into_owned());
        Some(live.or_else(|| self.cwd_of(c).ok().map(|p| p.to_string_lossy().into_owned())).unwrap_or_default())
    }

    /// Runs the prepared checks on the reply, which says so meanwhile, and hands their outcome to `finish`.
    fn check_reply(
        &mut self,
        conv: &str,
        reply_id: &str,
        prepared: Prepared,
        finish: impl FnOnce(&mut Core, &str, &str, Outcome) + Send + 'static,
    ) {
        if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)) {
            m.checks = Some(Checks { state: ChecksState::Running, passed: 0, failed: vec![] });
        }
        let pending = prepared.start(&self.opts.runtime);
        let (me, conv, reply_id) = (self.me.clone(), conv.to_string(), reply_id.to_string());
        self.opts.runtime.spawn(async move {
            let outcome = pending.await;
            let Some(core) = me.upgrade() else { return };
            finish(&mut core.lock().unwrap_or_else(|e| e.into_inner()), &conv, &reply_id, outcome);
        });
    }

    /// A done refused only because a pipe or a `;` hid the exit of the checks it names (`proof::rerun`): Faber runs those
    /// itself, through the same path as the project's own, instead of sending the AI back for them. Returns whether it did;
    /// the done stays refused until [`Core::finish_named_checks`].
    pub(super) fn start_named_checks(&mut self, conv: &str, turn_id: Option<&str>) -> bool {
        let Some(done) = self.refused_dones.remove(conv).filter(|done| Some(done.reply.as_str()) == turn_id) else { return false };
        let Some(root) = self.may_run_checks(conv, &done.reply) else { return false };
        let c = &self.convs[conv];
        // Work after the block means the agent itself went on from it.
        if c.messages.last().is_none_or(|m| m.tools.as_ref().map_or(0, Vec::len) != done.tools) {
            return false;
        }
        let Some(summary) = crate::progress::wrap_up(&done.input).ok().and_then(|box_| box_.summary) else { return false };
        let known = |line: &str| crate::project::checks::command_tokens(line).is_ok();
        let Some(commands) = crate::proof::rerun(c, &summary, &root, known) else { return false };
        let Ok(mut prepared) = self.verify_request(conv, verify::Level::Full) else { return false };
        prepared.request.commands = commands;
        let (input, started) = (done.input, now());
        self.check_reply(conv, &done.reply, prepared, move |core, conv, reply_id, outcome| {
            core.finish_named_checks(conv, reply_id, input, started, outcome)
        });
        true
    }

    /// Weighs the done again with Faber's own run among the reply's calls, then ends the turn as any other: accepted, it goes
    /// on to the project's own checks; refused, the agent is asked as before, with what failed.
    fn finish_named_checks(&mut self, conv: &str, reply_id: &str, input: serde_json::Value, started: u64, outcome: Outcome) {
        if !self.closes_still(conv, reply_id) {
            return self.finish_done_gate(conv, reply_id, outcome);
        }
        self.rewind_checks_ended(conv);
        let ran = !outcome.checks.is_empty() && outcome.reason.as_deref() != Some("reason.verify.stopped");
        let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)) else { return };
        m.checks = None;
        if ran {
            // Only these commands ran, whatever the level: the report must not read as the project's whole list.
            let report = outcome.text().replacen("the full checks of this folder", "the checks this conclusion names", 1);
            let tools = m.tools.get_or_insert_default();
            // Drawn with the work before the closing message, which stays the reply's last words.
            let at = tools.iter().filter_map(|t| t.at).max();
            tools.push(ToolUse {
                id: format!("{}{}", crate::proof::OWN_RUN, uuid::Uuid::new_v4()),
                name: crate::nudge::TOOL.into(),
                input: serde_json::json!({}),
                ok: Some(outcome.ok()),
                output: Some(report.chars().take(crate::events::TOOL_OUTPUT_CHARS).collect()),
                verify_checks: Some(Arc::new(verdicts(&outcome))),
                started: Some(started),
                ended: Some(now()),
                at,
                ..Default::default()
            });
            // Only a session still there takes the conclusion again; without one the agent is asked, on the refusal it had.
            if let Some(live) = self.live.get_mut(conv) {
                live.turn = Some(reply_id.to_string());
                // The refusal that asked for this run never reached the agent, so it is not one of its tries.
                m.proof_asks = m.proof_asks.saturating_sub(1);
                self.conclude(conv, Ok(input));
                self.refused_dones.remove(conv);
            }
        }
        self.end_turn(conv, Some(reply_id.to_string()), None);
    }

    /// Whether the reply Faber's checks were for is still the end of the conversation, with nothing started since.
    fn closes_still(&self, conv: &str, reply_id: &str) -> bool {
        self.convs.get(conv).is_some_and(|c| {
            !c.stopped
                && c.archived_at.is_none()
                && !self.live.get(conv).is_some_and(|l| l.turn.is_some())
                && c.messages.last().is_some_and(|m| m.id == reply_id && m.role == Role::Assistant)
        })
    }

    /// Code-enforced done gate (R599, amends R571): when a project agent edited source files and attempts to conclude `done`
    /// without a passing `verify` after its last edit, Faber runs the project's fast checks itself before letting `done`
    /// stand. Returns `true` when an async verification run was started (the completion tail runs in [`finish_done_gate`]).
    /// When the project declares no checks and no check command ran after edits, marks `proof.no_check = true` and returns `false`.
    pub(super) fn start_done_gate(&mut self, conv: &str, turn_id: Option<&str>) -> bool {
        let Some(reply_id) = turn_id else { return false };
        let Some(root) = self.may_run_checks(conv, reply_id) else { return false };
        let c = &self.convs[conv];
        if !c.messages.last().and_then(|m| m.wrap_up.as_ref()).is_some_and(|w| w.done)
            || !crate::proof::has_source_edits(c, &root)
            || crate::proof::has_passing_verify_after_last_edit(c, &root)
        {
            return false;
        }
        let Ok(prepared) = self.verify_request(conv, verify::Level::Fast) else {
            return false;
        };
        if prepared.request.commands.is_empty() {
            let ran_check = self.convs.get(conv).is_some_and(|c| crate::proof::has_check_receipt_after_last_edit(c, &root));
            if !ran_check
                && let Some(w) =
                    self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)).and_then(|m| m.wrap_up.as_mut())
            {
                let proof = w.proof.get_or_insert_with(Default::default);
                proof.no_check = true;
            }
            return false;
        }
        self.check_reply(conv, reply_id, prepared, Core::finish_done_gate);
        true
    }

    /// Settles the code-enforced done gate once its verification run finishes.
    fn finish_done_gate(&mut self, conv: &str, reply_id: &str, outcome: Outcome) {
        self.rewind_checks_ended(conv);
        if !self.closes_still(conv, reply_id) {
            if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id))
                && m.checks.as_ref().is_some_and(|k| k.state == ChecksState::Running)
            {
                unverified(m);
                self.save(conv);
                self.push(conv, Some(reply_id), true);
                self.list_changed();
            }
            if self.convs.get(conv).is_some_and(|c| c.archived_at.is_none())
                && let Some(requested) = self.convs.get_mut(conv).and_then(|c| c.send_after_stop.take())
            {
                let _ = self.send_queued(conv, &requested);
            }
            return;
        }
        if outcome.reason.as_deref() == Some("reason.verify.stopped") {
            // Aborted by another run on the same folder or an internal stop: never leave unverified `done` or wedge Keep going.
            if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)) {
                unverified(m);
            }
            if self.convs.get(conv).is_some_and(|c| c.keep_going.is_some()) {
                self.halt(conv, reply_id, "reason.keepGoing.checks");
            } else {
                self.save(conv);
                self.push(conv, Some(reply_id), true);
                self.list_changed();
                self.refresh_running();
            }
            self.turn_ended(conv);
            self.try_seal_rewind(conv);
            return;
        }
        if outcome.reason.as_deref() == Some("reason.verify.noChecks") {
            if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)) {
                m.checks = None;
                if let Some(w) = m.wrap_up.as_mut() {
                    w.proof.get_or_insert_with(Default::default).no_check = true;
                }
            }
            self.finish_done_gate_pass(conv, reply_id);
            return;
        }
        let passed =
            outcome.checks.iter().filter(|c| matches!(c.verdict, verify::Verdict::Passed | verify::Verdict::Unchanged)).count() as u32;
        if outcome.ok() {
            if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)) {
                m.checks = Some(Checks { state: ChecksState::Passed, passed, failed: vec![] });
            }
            self.finish_done_gate_pass(conv, reply_id);
            return;
        }
        let failed: Vec<FailedCheck> = outcome
            .checks
            .iter()
            .filter(|c| matches!(c.verdict, verify::Verdict::Failed | verify::Verdict::NotFinished))
            .map(|c| {
                let mut lines = Vec::new();
                if !c.summary.is_empty() {
                    lines.push(c.summary.clone());
                }
                for f in c.failures.iter().take(6) {
                    lines.push(f.trim_end().to_string());
                }
                FailedCheck { command: c.command.clone(), lines }
            })
            .collect();
        let failed_commands: Vec<String> = failed.iter().map(|f| f.command.clone()).collect();
        let refusals_before = self.convs.get(conv).map_or(crate::proof::MAX_ASKS, crate::proof::refusals);
        let has_queued = self.convs.get(conv).is_some_and(|c| c.queued.iter().any(|q| !q.held && !wait::needs_send(q)));
        let can_repair = refusals_before < crate::proof::MAX_ASKS && !has_queued && self.room_refusal(conv).is_none();
        let repair_text = format!(
            "{}: Faber ran the project's checks and they failed.\n\n{}\n\nFix these failures, re-run the checks until they exit 0, then conclude again with the <|faber-wrap-up|> JSON block. After {} failed attempts, Faber stops the task as needs_you (never done).",
            crate::proof::REFUSED,
            outcome.text(),
            crate::proof::MAX_ASKS,
        );
        if can_repair {
            let saved_wrap_up = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)).and_then(|m| {
                m.proof_asks = m.proof_asks.saturating_add(1);
                m.checks = Some(Checks { state: ChecksState::Failed, passed, failed: failed.clone() });
                m.conclusion_error = Some(repair_text.clone());
                m.wrap_up.take()
            });
            self.save(conv);
            self.push(conv, Some(reply_id), true);
            self.refresh_running();
            let wake = Wake { why: "wake.checksFixing".into(), checks: failed_commands, ..Wake::of("wake.checksFixing") };
            if self.send_by_itself(conv, repair_text, wake).is_ok() {
                return;
            }
            // Repair dispatch failed: restore `reply_id`'s box (never a newly pushed error reply) and downgrade below.
            if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)) {
                m.wrap_up = saved_wrap_up;
            }
        }
        // Repair budget exhausted, user queued a follow-up, or no AI room: downgrade `reply_id` to needs_you, never done.
        if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.rfind_mut(|m| m.id == reply_id)) {
            m.checks = Some(Checks { state: ChecksState::NeedsYou, passed, failed });
            if let Some(w) = m.wrap_up.as_mut() {
                w.done = false;
                w.outcome = Some(crate::model::Outcome::NeedsYou);
                let proof = w.proof.get_or_insert_with(Default::default);
                proof.failed = true;
                proof.labelled = true;
            }
        }
        if self.convs.get(conv).is_some_and(|c| c.keep_going.is_some()) {
            self.halt(conv, reply_id, "reason.keepGoing.checks");
        } else {
            self.save(conv);
            self.push(conv, Some(reply_id), true);
            self.list_changed();
            self.refresh_running();
        }
        self.turn_ended(conv);
        self.try_seal_rewind(conv);
    }

    fn finish_done_gate_pass(&mut self, conv: &str, reply_id: &str) {
        let keep_going = self.keep_going_ended(conv, Some(reply_id));
        self.save(conv);
        self.push(conv, Some(reply_id), true);
        self.list_changed();
        self.refresh_running();
        self.drain(conv);
        self.keep_going_unless_compacting(conv, keep_going);
        if !self.carry_on(conv) {
            self.request_conclusion(conv);
        }
        self.turn_ended(conv);
        self.try_seal_rewind(conv);
    }
}

/// Faber's check run did not finish: the reply says it is not verified, never a plain done.
fn unverified(m: &mut Message) {
    m.checks = None;
    if let Some(w) = m.wrap_up.as_mut() {
        w.done = false;
        w.outcome = Some(crate::model::Outcome::NeedsYou);
        w.proof.get_or_insert_with(Default::default).labelled = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn plan_parts_a_real_failure_counts_one_try_on_the_part_under_way_when_the_call_started() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("turn", &[])]);
        let run = |verdict, reason: Option<&str>| Outcome {
            level: verify::Level::Fast,
            checks: vec![verify::CheckResult { command: "npm test".into(), verdict, millis: 1, failures: vec![], summary: String::new() }],
            millis: 1,
            log: None,
            reason: reason.map(str::to_string),
        };
        let tries = |core: &Core| core.convs[&id].plan.as_ref().unwrap().parts.iter().map(|p| p.tries).collect::<Vec<_>>();
        engine.with(|core| {
            let parts = serde_json::json!({"parts":[
                {"id":"a","area":"Cart","name":"Total","state":"now"},
                {"id":"b","area":"Cart","name":"Shipping","state":"missing"}
            ]});
            core.write_progress(&id, crate::progress::PLAN_TOOL, &parts).unwrap();
            let started = core.verify_part(&id);
            assert_eq!(started.as_ref().map(|(id, _)| id.as_str()), Some("a"));
            // The plan moves on during the run: the failure still counts on the part the call started on.
            let moved = serde_json::json!({"parts":[{"id":"a","state":"done","evidence":"ran it"},{"id":"b","state":"now"}]});
            core.write_progress(&id, crate::progress::PLAN_TOOL, &moved).unwrap();
            let mut failed = run(verify::Verdict::Failed, None);
            failed.checks.push(failed.checks[0].clone());
            core.record_part_check(&id, started.as_ref(), &failed);
            let mut unfinished = run(verify::Verdict::NotFinished, None);
            core.record_part_check(&id, started.as_ref(), &unfinished);
            assert_eq!(tries(core), [1, 0], "an unfinished call does not count");
            unfinished.checks.extend(run(verify::Verdict::Passed, None).checks);
            core.record_part_check(&id, started.as_ref(), &unfinished);
            assert_eq!(tries(core), [1, 0], "a partly finished call does not count");
            assert!(!core.convs[&id].plan.as_ref().unwrap().parts[0].tries_passed);
            core.record_part_check(&id, started.as_ref(), &run(verify::Verdict::Passed, None));
            assert!(core.convs[&id].plan.as_ref().unwrap().parts[0].tries_passed);
            core.record_part_check(&id, started.as_ref(), &run(verify::Verdict::Failed, Some("reason.verify.stopped")));
            let none = Outcome { checks: vec![], ..run(verify::Verdict::Passed, Some("reason.verify.noChecks")) };
            core.record_part_check(&id, started.as_ref(), &none);
            core.record_part_check(&id, None, &run(verify::Verdict::Failed, None));
            assert_eq!(tries(core), [1, 0], "only real failures count, never a stop, a pass or no checks");
            assert!(core.convs[&id].plan.as_ref().unwrap().parts[0].tries_passed, "ignored results do not undo a pass");
            let both = serde_json::json!({"parts":[{"id":"a","state":"redo","why":"Total wrong"}]});
            core.write_progress(&id, crate::progress::PLAN_TOOL, &both).unwrap();
            assert_eq!(core.verify_part(&id), None, "two parts under way: no part is counted");

            let missing = |id: &str| serde_json::json!({"parts":[{"id":id,"state":"missing"}]});
            core.write_progress(&id, crate::progress::PLAN_TOOL, &missing("b")).unwrap();
            let old = core.verify_part(&id);
            core.write_progress(&id, crate::progress::PLAN_TOOL, &missing("a")).unwrap();
            core.record_part_check(&id, old.as_ref(), &failed);
            assert_eq!(tries(core), [0, 0], "a check from before the reset cannot count on a missing part");

            let again = serde_json::json!({"parts":[{"id":"a","state":"now"}]});
            core.write_progress(&id, crate::progress::PLAN_TOOL, &again).unwrap();
            core.record_part_check(&id, old.as_ref(), &failed);
            assert_eq!(tries(core), [0, 0], "starting the part again does not revive an old check");
            let restarted = core.verify_part(&id);
            core.record_part_check(&id, restarted.as_ref(), &failed);
            assert_eq!(tries(core), [1, 0], "a new check counts after the reset");
            assert!(!core.convs[&id].plan.as_ref().unwrap().parts[0].tries_passed, "reset clears the previous pass");

            core.record_part_check(&id, restarted.as_ref(), &run(verify::Verdict::Unchanged, None));
            assert!(core.convs[&id].plan.as_ref().unwrap().parts[0].tries_passed, "a remembered pass ends fixing too");
            core.record_part_check(&id, restarted.as_ref(), &failed);
            assert_eq!(tries(core), [2, 0], "a later failure counts again");
            assert!(!core.convs[&id].plan.as_ref().unwrap().parts[0].tries_passed, "a later failure resumes fixing");

            let part = &mut core.convs.get_mut(&id).unwrap().plan.as_mut().unwrap().parts[0];
            part.tries = u32::MAX - 1;
            core.record_part_check(&id, restarted.as_ref(), &failed);
            core.record_part_check(&id, restarted.as_ref(), &failed);
            assert_eq!(tries(core), [u32::MAX, 0]);
        });
    }

    #[tokio::test]
    async fn turn_end_reports_once_with_or_without_legacy_checks_and_after_reloading() {
        for checks in [false, true] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = super::super::answer::tests::engine(&dir);
            let parent = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("parent", &[])]);
            let child = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("child", &[])]);
            engine.with(|core| {
                core.opts.clis.insert(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] });
                let c = core.convs.get_mut(&child).unwrap();
                c.area = Area::Project;
                c.started_by = Some(parent.clone());
                let reply = c.messages.last_mut().unwrap();
                reply.status = Some(Status::Done);
                reply.text = "The requested answer.".into();
                reply.wrap_up = Some(
                    crate::progress::wrap_up(&serde_json::json!({
                        "outcome": "done", "did": "Answered the request.", "result": "Answer ready.", "verified": "Read the source."
                    }))
                    .unwrap(),
                );
                if checks {
                    reply.checks = Some(Checks { state: ChecksState::Running, passed: 0, failed: vec![] });
                }
                core.end_turn(&child, Some("child".into()), None);
                core.turn_ended(&child);
                core.tell_parent(&child);
                let report_id = format!("report-{child}-child");
                let saved = core.store.get(&parent).unwrap();
                assert_eq!(saved.queued.iter().filter(|q| q.id == report_id).count(), 1);
                assert!(saved.queued.last().unwrap().text.contains("concluded"), "{}", saved.queued.last().unwrap().text);
                assert_eq!(core.live[&child].parent_reported.as_deref(), Some("child"));
                let mut next = Message::new("next-child".into(), Role::Assistant, "Another answer.".into(), now());
                next.status = Some(Status::Done);
                next.wrap_up = core.convs[&child].messages.last().unwrap().wrap_up.clone();
                core.convs.get_mut(&child).unwrap().messages.push(next);
                core.save(&child);
                core.turn_ended(&child);
                core.turn_ended(&child);
                assert_eq!(core.store.get(&parent).unwrap().queued.len(), 2, "a distinct reply gets its own receipt on the same session");
                core.live.remove(&child);
                core.convs.remove(&child);
                core.load(&child);
                core.turn_ended(&child);
                assert_eq!(core.store.get(&parent).unwrap().queued.len(), 2, "saved receipt survives retiring or restarting");
            });
            engine.shutdown();
        }
    }

    struct ScriptedRunner(Mutex<std::collections::VecDeque<(i32, &'static str)>>);

    impl verify::Runner for ScriptedRunner {
        fn start(&self, _spec: &verify::Spec) -> std::io::Result<verify::Started> {
            let (code, out) = self.0.lock().unwrap().pop_front().unwrap_or((0, ""));
            Ok(verify::Started {
                confirmed: None,
                throttle: None,
                peak: None,
                stdout: Box::new(std::io::Cursor::new(out.as_bytes().to_vec())),
                stderr: Box::new(tokio::io::empty()),
                exit: Box::pin(async move { Some(code) }),
            })
        }
    }

    #[tokio::test]
    async fn done_gate_blocks_done_on_failing_check_sends_error_then_accepts_on_exit_zero() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.save_settings(Settings { permissions: Some(Permissions::FullAccess), ..Default::default() }).unwrap();
        let runner = Arc::new(ScriptedRunner(Mutex::new(std::collections::VecDeque::from([
            (1, "src/lib.rs(12,5): error TS2322: expected number\n"),
            (0, "all tests passed\n"),
        ]))));
        engine.set_verifier(Arc::new(Verifier::new(runner)));
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        std::fs::write(folder.path().join("AGENTS.md"), "# Rules\n\n## Proof commands\n\n```bash\nnpm test\n```\n").unwrap();
        let project = engine.add_project(&folder.path().to_string_lossy()).unwrap();
        let (send, mut receive) = tokio::sync::mpsc::unbounded_channel();
        let id = super::super::answer::tests::seed(
            &engine,
            Session::from_fn(move |command| {
                if let crate::events::SessionCommand::Send(turn) = command {
                    let _ = send.send(turn.text);
                }
            }),
            &[("r1", &[])],
        );
        let done_box = || {
            crate::progress::wrap_up(&serde_json::json!({
                "outcome": "done", "did": "Edited code.", "result": "Fixed.", "verified": "Checked.",
                "requirements": [{"asked": "fix bug", "proof": "npm test"}]
            }))
            .unwrap()
        };
        let edit = || {
            serde_json::from_value(serde_json::json!({
                "id": "e1", "name": "Edit",
                "input": {"file_path": "src/lib.rs", "old_string": "a", "new_string": "b"},
                "ok": true
            }))
            .unwrap()
        };
        engine.with(|core| {
            core.opts.clis.insert(Vendor::Claude, Cli { command: "claude".into(), prefix: vec![] });
            core.ledger.of_mut(Vendor::Claude).billing = Billing::Subscription;
            let c = core.convs.get_mut(&id).unwrap();
            c.area = Area::Project;
            c.project_id = Some(project.id.clone());
            c.sessions.insert(Vendor::Claude, "synthetic-session".into());
            c.choice = Some(Choice { vendor: "claude".into(), model: None, effort: None });
            let cwd = core.cwd_of(&core.convs[&id]).unwrap();
            let live = core.live.get_mut(&id).unwrap();
            live.permissions = Permissions::FullAccess;
            live.runs = Permissions::FullAccess;
            live.cwd = cwd;
            live.cli = core.opts.clis[&Vendor::Claude].clone();
            live.model = Some(crate::router::default_model(Vendor::Claude, None, &[]));
            let (vendor, cwd) = (live.vendor, live.cwd.clone());
            let tuning = core.session_tuning(&id, vendor, Some(&cwd));
            core.live.get_mut(&id).unwrap().tuning = tuning;
            let c = core.convs.get_mut(&id).unwrap();
            let reply = c.messages.last_mut().unwrap();
            reply.status = Some(Status::Done);
            reply.tools = Some(vec![edit()]);
            reply.wrap_up = Some(done_box());
            core.end_turn(&id, Some("r1".into()), None);
            assert!(core.checks_running(&id));
        });
        let repair = tokio::time::timeout(Duration::from_secs(10), receive.recv()).await.unwrap().unwrap();
        assert!(repair.contains("Faber did not accept done"), "{repair}");
        assert!(repair.contains("npm test"), "{repair}");
        assert!(repair.contains("expected number"), "{repair}");
        engine.with(|core| {
            let c = &core.convs[&id];
            let first = c.messages.iter().find(|m| m.id == "r1").unwrap();
            assert!(first.wrap_up.is_none(), "done must be revoked when Faber's checks fail");
            assert_eq!(first.checks.as_ref().map(|k| k.state), Some(ChecksState::Failed));
            assert_eq!(first.proof_asks, 1);
            assert!(c.messages.iter().any(|m| m.wake.as_ref().is_some_and(|w| w.why == "wake.checksFixing")));
        });
        // Second turn fixes the code and passes exit 0.
        engine.with(|core| {
            let c = core.convs.get_mut(&id).unwrap();
            let reply = c.messages.last_mut().unwrap();
            let r2 = reply.id.clone();
            reply.status = Some(Status::Done);
            reply.tools = Some(vec![edit()]);
            reply.wrap_up = Some(done_box());
            core.end_turn(&id, Some(r2), None);
        });
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let passed = engine.with(|core| {
                    core.convs[&id].messages.last().and_then(|m| m.checks.as_ref()).is_some_and(|k| k.state == ChecksState::Passed)
                });
                if passed {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("passing check must settle as Passed");
        engine.with(|core| {
            let last = core.convs[&id].messages.last().unwrap();
            assert!(last.wrap_up.as_ref().is_some_and(|w| w.done));
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn done_gate_downgrades_to_needs_you_and_halts_keep_going_after_max_asks() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.save_settings(Settings { permissions: Some(Permissions::FullAccess), ..Default::default() }).unwrap();
        let runner = Arc::new(ScriptedRunner(Mutex::new(std::collections::VecDeque::from([(1, "test failed\n")]))));
        engine.set_verifier(Arc::new(Verifier::new(runner)));
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        std::fs::write(folder.path().join("AGENTS.md"), "# Rules\n\n## Proof commands\n\n```bash\nnpm test\n```\n").unwrap();
        let project = engine.add_project(&folder.path().to_string_lossy()).unwrap();
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("r4", &[])]);
        engine.with(|core| {
            let c = core.convs.get_mut(&id).unwrap();
            c.area = Area::Project;
            c.project_id = Some(project.id.clone());
            c.keep_going = Some(KeepGoing { since: now(), ..KeepGoing::default() });
            let cwd = core.cwd_of(&core.convs[&id]).unwrap();
            let live = core.live.get_mut(&id).unwrap();
            live.permissions = Permissions::FullAccess;
            live.runs = Permissions::FullAccess;
            live.cwd = cwd;
            let c = core.convs.get_mut(&id).unwrap();
            let reply = c.messages.last_mut().unwrap();
            reply.status = Some(Status::Done);
            reply.proof_asks = crate::proof::MAX_ASKS as u8;
            reply.tools = Some(vec![
                serde_json::from_value(serde_json::json!({
                    "id": "e1", "name": "Edit",
                    "input": {"file_path": "src/lib.rs", "old_string": "a", "new_string": "b"},
                    "ok": true
                }))
                .unwrap(),
            ]);
            reply.wrap_up = Some(
                crate::progress::wrap_up(&serde_json::json!({
                    "outcome": "done", "did": "Edited code.", "result": "Fixed.", "verified": "Checked."
                }))
                .unwrap(),
            );
            core.end_turn(&id, Some("r4".into()), None);
        });
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                let settled = engine.with(|core| {
                    core.convs[&id].messages.last().and_then(|m| m.checks.as_ref()).is_some_and(|k| k.state == ChecksState::NeedsYou)
                });
                if settled {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("exhausted gate must settle as NeedsYou");
        engine.with(|core| {
            let c = &core.convs[&id];
            let last = c.messages.last().unwrap();
            let w = last.wrap_up.as_ref().unwrap();
            assert!(!w.done && w.outcome() == Some(crate::model::Outcome::NeedsYou));
            assert!(w.proof.as_ref().is_some_and(|p| p.failed && p.labelled));
            assert_eq!(crate::proof::refusals(c), crate::proof::MAX_ASKS);
            assert!(c.keep_going.is_none(), "Keep going must halt");
            assert_eq!(last.halt.as_deref(), Some("reason.keepGoing.checks"));
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn done_gate_stopped_by_another_verify_downgrades_and_halts_keep_going() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("r1", &[])]);
        engine.with(|core| {
            let c = core.convs.get_mut(&id).unwrap();
            c.area = Area::Project;
            c.keep_going = Some(KeepGoing { since: now(), ..KeepGoing::default() });
            let reply = c.messages.last_mut().unwrap();
            reply.status = Some(Status::Done);
            reply.checks = Some(Checks { state: ChecksState::Running, passed: 0, failed: vec![] });
            reply.wrap_up = Some(
                crate::progress::wrap_up(&serde_json::json!({
                    "outcome": "done", "did": "Edited code.", "result": "Fixed.", "verified": "Checked."
                }))
                .unwrap(),
            );
            core.live.get_mut(&id).unwrap().turn = None;
            core.finish_done_gate(
                &id,
                "r1",
                Outcome { level: verify::Level::Fast, checks: vec![], millis: 0, log: None, reason: Some("reason.verify.stopped".into()) },
            );
            let c = &core.convs[&id];
            let last = c.messages.last().unwrap();
            let w = last.wrap_up.as_ref().unwrap();
            assert!(!w.done && w.outcome() == Some(crate::model::Outcome::NeedsYou));
            assert!(w.proof.as_ref().is_some_and(|p| p.labelled));
            assert!(c.keep_going.is_none(), "Keep going must not stay wedged after an aborted check");
            assert_eq!(last.halt.as_deref(), Some("reason.keepGoing.checks"));
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn stop_during_fabers_own_check_leaves_the_reply_marked_as_not_verified() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("r1", &[])]);
        engine.with(|core| {
            let c = core.convs.get_mut(&id).unwrap();
            c.area = Area::Project;
            c.stopped = true;
            let reply = c.messages.last_mut().unwrap();
            reply.status = Some(Status::Done);
            reply.checks = Some(Checks { state: ChecksState::Running, passed: 0, failed: vec![] });
            reply.wrap_up = Some(
                crate::progress::wrap_up(&serde_json::json!({
                    "outcome": "done", "did": "Edited code.", "result": "Fixed.", "verified": "Checked."
                }))
                .unwrap(),
            );
            core.live.get_mut(&id).unwrap().turn = None;
            core.finish_done_gate(&id, "r1", Outcome { level: verify::Level::Fast, checks: vec![], millis: 0, log: None, reason: None });
            let last = core.convs[&id].messages.last().unwrap();
            let w = last.wrap_up.as_ref().unwrap();
            assert!(last.checks.is_none() && !w.done && w.outcome() == Some(crate::model::Outcome::NeedsYou));
            assert!(w.proof.as_ref().is_some_and(|p| p.labelled), "never a plain done");
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn done_gate_marks_no_check_when_project_declares_no_executable_checks() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        engine.save_settings(Settings { permissions: Some(Permissions::FullAccess), ..Default::default() }).unwrap();
        let runner = Arc::new(ScriptedRunner(Mutex::new(std::collections::VecDeque::new())));
        engine.set_verifier(Arc::new(Verifier::new(runner)));
        let folder = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let project = engine.add_project(&folder.path().to_string_lossy()).unwrap();
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("r1", &[])]);
        engine.with(|core| {
            let c = core.convs.get_mut(&id).unwrap();
            c.area = Area::Project;
            c.project_id = Some(project.id.clone());
            let cwd = core.cwd_of(&core.convs[&id]).unwrap();
            let live = core.live.get_mut(&id).unwrap();
            live.permissions = Permissions::FullAccess;
            live.runs = Permissions::FullAccess;
            live.cwd = cwd;
            let c = core.convs.get_mut(&id).unwrap();
            let reply = c.messages.last_mut().unwrap();
            reply.status = Some(Status::Done);
            reply.tools = Some(vec![
                serde_json::from_value(serde_json::json!({
                    "id": "e1", "name": "Edit",
                    "input": {"file_path": "src/lib.rs", "old_string": "a", "new_string": "b"},
                    "ok": true
                }))
                .unwrap(),
            ]);
            reply.wrap_up = Some(
                crate::progress::wrap_up(&serde_json::json!({
                    "outcome": "done", "did": "Edited code.", "result": "Fixed.", "verified": "Looked."
                }))
                .unwrap(),
            );
            let settings = |off: Vec<String>| Settings { automations_off: Some(off), ..Default::default() };
            core.save_settings(settings(vec!["checks".into()])).unwrap();
            assert!(!core.start_done_gate(&id, Some("r1")));
            let untouched = core.convs[&id].messages.last().unwrap().wrap_up.as_ref().unwrap().proof.is_none();
            assert!(untouched, "turned off, Faber neither runs checks nor marks the conclusion");
            core.save_settings(settings(vec![])).unwrap();
            assert!(!core.start_done_gate(&id, Some("r1")));
            let proof = core.convs[&id].messages.last().unwrap().wrap_up.as_ref().unwrap().proof.as_ref().unwrap();
            assert!(proof.no_check, "projects with no executable checks must be marked explicitly");
        });
        engine.shutdown();
    }
}
