//! Project schedules share the account and standing-goal clock. Claims reach disk before an unattended turn.
use super::*;
use crate::project::schedules::{Book, Entry, State as RunState};

const RECHECK_MS: i64 = 30_000;

#[derive(Default)]
pub(super) struct Watch {
    loaded: bool,
    next: Option<i64>,
}

struct Launch {
    project: String,
    schedule: String,
    conversation: String,
    receipt: String,
    text: String,
    choice: Choice,
}

impl Core {
    pub(super) fn schedules_tick(&mut self) {
        if self.closing || self.installing || self.projects_closed {
            return;
        }
        let now = (self.secs() * 1000.0) as i64;
        if self.schedules.loaded && self.schedules.next.is_none_or(|at| at > now) {
            return;
        }
        self.schedules = Watch { loaded: true, next: None };
        let Ok(mut projects) = self.store.projects_checked() else {
            self.schedules.next = Some(now.saturating_add(RECHECK_MS));
            return;
        };
        let mut changed = false;
        let mut launch = None;
        for project in &mut projects {
            if project.paused {
                continue;
            }
            let Ok(mut book) = Book::read(project) else { continue };
            let before = book.clone();
            let may_launch = self.admit_project_work(&project.id, crate::project_guard::WorkerKind::Schedule).is_ok();
            for entry in &mut book.entries {
                self.settle_schedule(entry);
                if let Some(due) = entry.due(now) {
                    if due.missed {
                        let _ = entry.record(new_id(), Some(due), now, String::new());
                    } else if launch.is_none()
                        && may_launch
                        && let Some(plan) = self.plan_scheduled_turn(project, entry, now)
                    {
                        if entry.record(plan.receipt.clone(), Some(due), now, plan.conversation.clone()).is_some() {
                            launch = Some(plan);
                        } else {
                            let _ = self.remove(&plan.conversation);
                        }
                    }
                }
                let retry = now.saturating_add(RECHECK_MS);
                let next = if entry.busy() { Some(retry) } else { entry.next().map(|at| if at <= now { retry } else { at }) };
                if let Some(next) = next {
                    self.schedules.next = Some(self.schedules.next.map_or(next, |previous| previous.min(next)));
                }
            }
            if before != book {
                if book.store(project).is_ok() {
                    changed = true;
                } else if let Some(plan) = launch.take_if(|plan| plan.project == project.id) {
                    let _ = self.remove(&plan.conversation);
                }
            }
        }
        if changed && self.store.save_projects(&projects).is_err() {
            if let Some(plan) = launch {
                let _ = self.remove(&plan.conversation);
            }
            self.schedules.next = Some(now.saturating_add(RECHECK_MS));
            return;
        }
        if let Some(plan) = launch {
            self.start_scheduled_turn(plan);
        }
    }

    fn settle_schedule(&self, entry: &mut Entry) {
        for run in &mut entry.runs {
            if !run.state.active() {
                continue;
            }
            let Some(id) = &run.conversation else {
                run.state = RunState::Interrupted;
                continue;
            };
            let saved;
            let conversation = if let Some(c) = self.convs.get(id) {
                Some(c)
            } else {
                saved = self.store.get(id);
                saved.as_ref()
            };
            let Some(c) = conversation else {
                run.state = RunState::Interrupted;
                continue;
            };
            if c.queued.iter().any(|item| item.id == run.id) {
                run.state = RunState::Running;
                continue;
            }
            let Some(position) = c.messages.iter().position(|message| message.id == run.id) else {
                run.state = RunState::Interrupted;
                continue;
            };
            let reply = c.messages.get(position + 1).filter(|message| message.role == Role::Assistant);
            run.state = match reply {
                Some(m) if m.closed => RunState::Interrupted,
                Some(m) if m.status == Some(Status::Streaming) => RunState::Running,
                Some(m) if m.status == Some(Status::Stopped) => RunState::Stopped,
                Some(m) if m.error.is_some() || m.status == Some(Status::Error) => RunState::Failed,
                Some(m) if m.wrap_up.as_ref().and_then(WrapUp::outcome) == Some(Outcome::Done) => RunState::Done,
                Some(_) if position + 2 == c.messages.len() && crate::conversation_state::result_kind(c) == Some(EndKind::Done) => {
                    RunState::Done
                }
                Some(_) => RunState::Unconcluded,
                None => RunState::Interrupted,
            };
        }
    }

    fn plan_scheduled_turn(&mut self, project: &Project, entry: &Entry, now: i64) -> Option<Launch> {
        if self.git.is_none()
            || !project.separate_copies
            || entry.schedule.target.is_some()
            || !self.project_quiet(&project.id, now as f64 / 1000.0)
        {
            return None;
        }
        let choice = self.scheduled_choice()?;
        let conversation = self.blank(Area::Project, Some(project.id.clone()));
        self.convs.get_mut(&conversation)?.title.clone_from(&entry.schedule.title);
        Some(Launch {
            project: project.id.clone(),
            schedule: entry.schedule.id.clone(),
            conversation,
            text: entry.schedule.prompt.clone(),
            receipt: new_id(),
            choice,
        })
    }

    fn scheduled_choice(&self) -> Option<Choice> {
        use crate::router::Effort;
        let task = crate::route::Asked { kind: "code", difficulty: "medium", check: "glance", scope: "tight", confidence: 1.0 };
        let routed = self.table_for(&task, None, false, false, true, &crate::route::Reading::default(), |p| {
            self.room(p.vendor, Some(p.model)).is_ok()
        })?;
        Some(Choice {
            vendor: routed.profile.vendor.name().into(),
            model: Some(routed.profile.model.into()),
            effort: [Effort::Low, Effort::Medium, Effort::High, Effort::Xhigh].into_iter().find(|e| e.name() == routed.profile.effort),
        })
    }

    fn start_scheduled_turn(&mut self, plan: Launch) {
        if let Some(c) = self.convs.get_mut(&plan.conversation) {
            c.choice = Some(plan.choice);
        }
        let sent = self.send_by_itself_with_id(&plan.conversation, plan.text, Wake::of("wake.schedule"), plan.receipt.clone());
        if sent.is_ok() {
            return;
        }
        if self.convs.get(&plan.conversation).is_some_and(|c| c.messages.is_empty()) {
            let _ = self.remove(&plan.conversation);
        }
        if let Ok(mut projects) = self.store.projects_checked()
            && let Some(project) = projects.iter_mut().find(|p| p.id == plan.project)
            && let Ok(mut book) = Book::read(project)
            && let Some(entry) = book.entries.iter_mut().find(|e| e.schedule.id == plan.schedule)
            && entry.update(&plan.receipt, RunState::Failed, sent.err())
            && book.store(project).is_ok()
        {
            let _ = self.store.save_projects(&projects);
        }
    }
}

impl Engine {
    pub fn project_schedules(&self, project: &str) -> Result<Book, String> {
        Book::read(&self.project(project)?).map_err(str::to_string)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn scheduled_routing_requires_a_subscription_even_when_the_cli_is_present() {
        let directory = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&directory);
        engine.with(|core| {
            core.opts.clis.insert(Vendor::Claude, Cli { command: "never-spawn".into(), prefix: vec![] });
            for billing in [Billing::Unknown, Billing::UsageBilled] {
                core.ledger.of_mut(Vendor::Claude).billing = billing;
                assert!(core.scheduled_choice().is_none());
            }
            core.ledger.of_mut(Vendor::Claude).billing = Billing::Subscription;
            assert_eq!(core.scheduled_choice().unwrap().vendor, "claude");
        });
        engine.shutdown();
    }
}
