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
}
