//! A conversation's own access level (board F08). `Settings::permissions` is the default for new conversations; a
//! conversation the person set runs its own level, and every reader of the mode asks [`Core::access`]. Only the person sets
//! it (host reach `person`, R499/R585): an agent can never raise it.
use super::*;
use crate::model::Access;

impl Engine {
    /// The level a conversation runs: its own, or the default for new conversations.
    pub fn access(&self, conv: &str) -> Permissions {
        self.with(|c| {
            c.load(conv);
            c.access(conv)
        })
    }

    /// The person picks a conversation's level (board F08). A stricter level revokes this conversation's remembered grants
    /// in the same write and stops its turn under way and its helpers; a looser one reaches its next turn.
    pub fn set_access(&self, conv: &str, level: Permissions) -> Result<Permissions, String> {
        self.with(|c| c.set_access(conv, level))
    }

    /// Takes back one "Always allow" of this conversation: the next request for the tool asks again.
    pub fn forget_grant(&self, conv: &str, tool: &str) -> Result<(), String> {
        self.with(|c| c.forget_grant(conv, tool))
    }

    /// Refuses when `id` may do more than `conv` (board F08): an agent never gets work done through a looser conversation.
    pub fn not_looser(&self, conv: &str, id: &str) -> Result<(), &'static str> {
        self.with(|c| {
            c.load(conv);
            c.load(id);
            c.not_looser(conv, id)
        })
    }

    /// Sends a message; a new conversation takes `access` as its own level before its first turn starts. Only the screen
    /// passes one (`host::reach`).
    pub fn send_with_access(&self, req: SendRequest, access: Option<Permissions>) -> Result<String, String> {
        if access.is_none() {
            return self.send(req);
        }
        if access == Some(Permissions::Isolated) {
            return Err("error.host.badArgs".into());
        }
        self.with(|c| {
            c.new_access = access;
            let kept = c.kept_kind(&req);
            let sent = c.send(req, None);
            c.new_access = None;
            if let (Ok(_), Some(kind)) = (&sent, kept) {
                c.learn_kept(&kind);
            }
            sent
        })
    }
}

impl Core {
    /// The level this conversation runs: its own, else the default for new conversations.
    pub(super) fn access(&self, conv: &str) -> Permissions {
        self.convs.get(conv).and_then(|c| c.access.as_ref()).map_or_else(|| self.store.settings().permissions(), |a| a.level)
    }

    /// The tools always allowed here that still stand.
    pub(super) fn always(&self, conv: &str) -> Vec<String> {
        let tools = self.convs.get(conv).and_then(|c| c.allow_always.clone()).unwrap_or_default();
        tools.into_iter().filter(|tool| self.grant_stands(conv, tool)).collect()
    }

    /// The screen's access chip and its list of what is always allowed.
    pub(super) fn tell_access(&self, conv: &str) {
        let own = self.convs.get(conv).is_some_and(|c| c.access.is_some());
        (self.emit)(AppEvent::Access { conversation_id: conv.into(), level: self.access(conv), own, always: self.always(conv) });
    }

    fn forget_grant(&mut self, conv: &str, tool: &str) -> Result<(), String> {
        let c = self.load(conv).ok_or("error.conversationGone")?;
        let before = (c.allow_always.clone(), c.allow_always_epochs.clone());
        if let Some(list) = c.allow_always.as_mut() {
            list.retain(|t| t != tool);
        }
        c.allow_always = c.allow_always.take().filter(|list| !list.is_empty());
        c.allow_always_epochs.remove(tool);
        if self.try_save(conv).is_err() {
            let c = self.convs.get_mut(conv).expect("loaded above");
            (c.allow_always, c.allow_always_epochs) = before;
            return Err("error.settings.saveFailed".into());
        }
        self.tell_access(conv);
        Ok(())
    }

    /// The grants epoch this conversation's remembered "Always allow" must carry: its own once it has a level of its own, so
    /// a stricter default never voids it (board F08).
    pub(super) fn grants_epoch(&self, conv: &str) -> Option<String> {
        match self.convs.get(conv).and_then(|c| c.access.as_ref()) {
            Some(own) => own.epoch.clone(),
            None => self.store.settings().grants_epoch,
        }
    }

    /// The revision this conversation's plan card must carry to approve.
    pub(super) fn mode_revision(&self, conv: &str) -> Option<String> {
        match self.convs.get(conv).and_then(|c| c.access.as_ref()) {
            Some(own) => own.revision.clone(),
            None => self.store.settings().permissions_revision,
        }
    }

    /// Writes this conversation's own level. The grants it loses and the new tokens go in the same write, so a failed write
    /// changes nothing.
    pub(super) fn set_access(&mut self, conv: &str, level: Permissions) -> Result<Permissions, String> {
        self.set_level(conv, Some(level))
    }

    /// Sets this conversation's own level, or with `None` lets it follow the default again.
    pub(super) fn set_level(&mut self, conv: &str, own: Option<Permissions>) -> Result<Permissions, String> {
        if own == Some(Permissions::Isolated) {
            return Err("error.host.badArgs".into());
        }
        self.load(conv).ok_or("error.conversationGone")?;
        let was = self.access(conv);
        let level = own.unwrap_or_else(|| self.store.settings().permissions());
        let stricter = level.strictness() > was.strictness();
        // A looser pick keeps the grants: the token they carry, the default's while it followed the default.
        let epoch = self.grants_epoch(conv);
        let c = self.convs.get_mut(conv).ok_or("error.conversationGone")?;
        let before = (c.access.clone(), c.allow_always.clone(), c.allow_always_epochs.clone());
        let to_plan = level == Permissions::Plan && was != Permissions::Plan;
        let was_default = c.access.is_none() || c.access.as_ref().is_some_and(|a| a.was_default && a.level == Permissions::Plan);
        c.access = own.map(|level| Access {
            level,
            epoch: if stricter { None } else { epoch }.or_else(|| Some(crate::model::new_epoch())),
            revision: Some(crate::model::new_epoch()),
            before_plan: to_plan.then_some(was),
            was_default: to_plan && was_default,
        });
        if stricter {
            c.allow_always = None;
            c.allow_always_epochs.clear();
        }
        if self.try_save(conv).is_err() {
            let c = self.convs.get_mut(conv).expect("loaded above");
            (c.access, c.allow_always, c.allow_always_epochs) = before;
            return Err("error.settings.saveFailed".into());
        }
        if stricter {
            if self.streaming().contains(&conv.to_string()) {
                self.stop_turn(conv);
            }
            self.stop_helpers_for_access(self.store.settings().tuning().web);
        }
        // An idle process started under the old level is replaced at the next turn.
        if level != was
            && let Some(l) = self.live.get_mut(conv)
        {
            l.retiring = true;
        }
        self.tell_access(conv);
        if stricter {
            // What it started is never looser than it (board F08): a child now looser takes the new level, which stops its
            // turn under way. Only loaded ones can run; an agent never drives an unloaded looser one (`not_looser`).
            let children: Vec<String> = self
                .convs
                .iter()
                .filter(|(id, c)| c.started_by.as_deref() == Some(conv) && id.as_str() != conv)
                .map(|(id, _)| id.clone())
                .collect();
            for child in children {
                if self.access(&child).strictness() < level.strictness() {
                    drop(self.set_level(&child, Some(level)));
                }
            }
        }
        Ok(level)
    }

    /// The conversations whose turn is under way in a live process.
    pub(super) fn streaming(&self) -> Vec<String> {
        self.live
            .iter()
            .filter(|(id, live)| {
                live.turn.as_ref().is_some_and(|turn| {
                    self.convs
                        .get(*id)
                        .and_then(|c| c.messages.iter().find(|m| &m.id == turn))
                        .is_some_and(|m| m.status == Some(Status::Streaming))
                })
            })
            .map(|(id, _)| id.clone())
            .collect()
    }

    /// A turn keeps the mode it started with until it ends, so a stricter mode stops it.
    pub(super) fn stop_turn(&mut self, id: &str) {
        if let Some(live) = self.retire(id) {
            live.session.interrupt();
            live.session.close();
            if let Some(message) = live.turn.as_ref().and_then(|turn| self.convs.get_mut(id)?.messages.find_mut(|m| &m.id == turn)) {
                settle(message);
            }
            self.finish(id, live.turn);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::answer::tests::{engine, seed};
    use super::*;

    fn grant(engine: &Engine, id: &str, tool: &str) {
        engine.with(|c| {
            let epoch = c.grants_epoch(id);
            let conv = c.convs.get_mut(id).unwrap();
            conv.allow_always.get_or_insert_default().push(tool.into());
            if let Some(epoch) = epoch {
                conv.allow_always_epochs.insert(tool.into(), epoch);
            }
        });
    }

    #[tokio::test]
    async fn one_always_allow_is_taken_back_and_the_others_stay() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let id = seed(&engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        grant(&engine, &id, "Bash");
        grant(&engine, &id, "Edit");
        engine.forget_grant(&id, "Bash").unwrap();
        assert!(!stands(&engine, &id, "Bash") && stands(&engine, &id, "Edit"));
        assert_eq!(engine.with(|c| c.store.get(&id)).unwrap().allow_always, Some(vec!["Edit".to_string()]), "the file says it too");
        engine.forget_grant(&id, "Edit").unwrap();
        assert_eq!(engine.with(|c| c.always(&id)), Vec::<String>::new());
    }

    fn stands(engine: &Engine, id: &str, tool: &str) -> bool {
        engine.with(|c| c.grant_stands(id, tool))
    }

    fn status(engine: &Engine, id: &str) -> Option<Status> {
        engine.open(id).unwrap().messages.last().unwrap().status
    }

    /// Board F08: a stricter level in one conversation stops that conversation's turn and revokes that conversation's grants,
    /// in the same write; the other conversation, on the default, keeps both. A looser level stops nothing and keeps grants.
    #[tokio::test]
    async fn a_stricter_level_in_one_conversation_stops_and_revokes_only_that_one() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        engine.save_settings(Settings { permissions: Some(Permissions::Auto), ..Settings::default() }).unwrap();
        let one = seed(&engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        let other = seed(&engine, Session::from_fn(|_| {}), &[("t2", &[])]);
        for id in [&one, &other] {
            grant(&engine, id, "Bash");
            assert!(stands(&engine, id, "Bash"));
        }
        assert_eq!(engine.set_access(&one, Permissions::FullAccess), Ok(Permissions::FullAccess));
        assert_eq!(status(&engine, &one), Some(Status::Streaming), "a looser level reaches the next turn");
        assert!(stands(&engine, &one, "Bash"), "a looser level keeps the grants");
        assert_eq!(engine.set_access(&one, Permissions::Ask), Ok(Permissions::Ask));
        assert_eq!(status(&engine, &one), Some(Status::Stopped));
        assert!(!stands(&engine, &one, "Bash"));
        let saved = engine.with(|c| c.store.get(&one)).unwrap();
        assert_eq!(saved.allow_always, None, "revoked in the same write as the level");
        assert_eq!(saved.access.map(|a| a.level), Some(Permissions::Ask));
        assert_eq!(status(&engine, &other), Some(Status::Streaming), "the other conversation is untouched");
        assert!(stands(&engine, &other, "Bash"));
        assert_eq!((engine.access(&one), engine.access(&other)), (Permissions::Ask, Permissions::Auto));
        // A grant written back under the conversation's old epoch never counts again.
        engine.with(|c| {
            let conv = c.convs.get_mut(&one).unwrap();
            conv.allow_always = Some(vec!["Bash".into()]);
            conv.allow_always_epochs.insert("Bash".into(), c.store.settings().grants_epoch.unwrap_or_default());
        });
        assert!(!stands(&engine, &one, "Bash"));
        // The default no longer reaches a conversation with its own level: a stricter default stops only the other one.
        let third = seed(&engine, Session::from_fn(|_| {}), &[("t3", &[])]);
        engine.set_access(&third, Permissions::FullAccess).unwrap();
        engine.save_settings(Settings { permissions: Some(Permissions::Plan), ..Settings::default() }).unwrap();
        assert_eq!(status(&engine, &other), Some(Status::Stopped));
        assert_eq!(status(&engine, &third), Some(Status::Streaming));
        assert_eq!(engine.access(&third), Permissions::FullAccess);
        assert_eq!(engine.set_access(&third, Permissions::Isolated), Err("error.host.badArgs".into()), "never Faber's own mode");
    }

    /// A conversation saved before board F08 has no level of its own and runs the default, whatever the default becomes;
    /// a stored Accept edits, global or per conversation, still reads as Accept edits.
    #[tokio::test]
    async fn an_old_conversation_file_runs_the_default_and_a_stored_accept_edits_stays() {
        let dir = crate::workspace::TestRoot::new();
        let (first, _) = engine(&dir);
        let id = first.with(|c| {
            let id = c.blank(Area::Chat, None);
            c.convs.get_mut(&id).unwrap().title = "Old".into();
            c.save(&id);
            id
        });
        let own = first.with(|c| {
            let id = c.blank(Area::Chat, None);
            c.convs.get_mut(&id).unwrap().title = "Own".into();
            c.save(&id);
            id
        });
        first.shutdown();
        let path = |id: &str| dir.path().join("conversations").join(format!("{id}.json"));
        let old = std::fs::read_to_string(path(&id)).unwrap();
        assert!(!old.contains("\"access\""), "the record keeps no field while it follows the default");
        let mut stored: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path(&own)).unwrap()).unwrap();
        stored["access"] = serde_json::json!({"level": "acceptEdits"});
        std::fs::write(path(&own), stored.to_string()).unwrap();
        std::fs::write(dir.path().join("settings.json"), r#"{"permissions":"acceptEdits"}"#).unwrap();
        let (engine, _) = engine(&dir);
        assert_eq!(engine.access(&id), Permissions::AcceptEdits, "a stored global Accept edits is kept");
        assert_eq!(engine.access(&own), Permissions::AcceptEdits, "a stored conversation Accept edits is kept");
        engine.save_settings(Settings { permissions: Some(Permissions::Ask), ..Settings::default() }).unwrap();
        assert_eq!(engine.access(&id), Permissions::Ask, "the old file follows the default");
        assert_eq!(engine.access(&own), Permissions::AcceptEdits);
        assert_eq!(Permissions::AcceptEdits.for_claude(Default::default()), Permissions::AcceptEdits);
    }

    /// Board F08: an agent never gets work done through a conversation with more access than its own, by a message or by
    /// resuming it; one as strict or stricter passes.
    #[tokio::test]
    async fn an_agent_cannot_send_work_to_a_looser_conversation() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        engine.save_settings(Settings { permissions: Some(Permissions::Ask), ..Settings::default() }).unwrap();
        let asker = seed(&engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        let target = seed(&engine, Session::from_fn(|_| {}), &[("t2", &[])]);
        engine.with(|c| {
            for id in [&asker, &target] {
                c.convs.get_mut(id).unwrap().project_id = Some("p".into());
            }
            c.convs.get_mut(&target).unwrap().started_by = Some(asker.clone());
        });
        engine.set_access(&target, Permissions::FullAccess).unwrap();
        for refused in [engine.session_message(&asker, &target, "Delete the build."), engine.session_resume(&asker, &target, None)] {
            assert!(refused.unwrap_err().contains("more access than this one"));
        }
        engine.set_access(&target, Permissions::Plan).unwrap();
        engine.with(|c| assert_eq!(c.not_looser(&asker, &target), Ok(())));
        engine.set_access(&asker, Permissions::Auto).unwrap();
        engine.with(|c| assert!(c.not_looser(&target, &asker).is_err(), "Plan never sends work to Auto"));
        engine.with(|c| assert!(c.not_looser(&asker, &target).is_ok()));
        engine.set_access(&target, Permissions::FullAccess).unwrap();
        engine.with(|c| assert!(c.not_looser(&asker, &target).is_err()));
    }

    /// A stricter default stops and revokes only the conversations that follow it: one with a level of its own keeps its
    /// grants, its epoch and its plan card's revision.
    #[tokio::test]
    async fn a_stricter_default_leaves_a_conversation_with_its_own_level_alone() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        engine.save_settings(Settings { permissions: Some(Permissions::FullAccess), ..Settings::default() }).unwrap();
        let own = seed(&engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        let follows = seed(&engine, Session::from_fn(|_| {}), &[("t2", &[])]);
        engine.set_access(&own, Permissions::FullAccess).unwrap();
        for id in [&own, &follows] {
            grant(&engine, id, "Bash");
        }
        let tokens = engine.with(|c| (c.grants_epoch(&own), c.mode_revision(&own)));
        engine.save_settings(Settings { permissions: Some(Permissions::Ask), ..Settings::default() }).unwrap();
        assert!(stands(&engine, &own, "Bash"), "its own level keeps its grants");
        assert_eq!(engine.with(|c| (c.grants_epoch(&own), c.mode_revision(&own))), tokens);
        assert_eq!(status(&engine, &own), Some(Status::Streaming));
        assert!(!stands(&engine, &follows, "Bash"));
        assert_eq!(engine.with(|c| c.store.get(&follows)).unwrap().allow_always, None);
        assert_eq!(status(&engine, &follows), Some(Status::Stopped));
    }

    /// Board F08: research's Plan, or Plan picked on a conversation that followed the default, returns to following the
    /// default when the plan is approved at the default; approved at another level, or after a level of its own, it keeps one.
    #[tokio::test]
    async fn a_plan_approved_at_the_default_follows_the_default_again() {
        for (own, research, approved, kept) in [
            (None, true, Permissions::Ask, None),
            (None, false, Permissions::Ask, None),
            (None, true, Permissions::FullAccess, Some(Permissions::FullAccess)),
            (Some(Permissions::Auto), false, Permissions::Ask, Some(Permissions::Ask)),
        ] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, _) = engine(&dir);
            engine.save_settings(Settings { permissions: Some(Permissions::Ask), ..Settings::default() }).unwrap();
            let id = seed(&engine, Session::from_fn(|_| {}), &[("t1", &[("plan", "ExitPlanMode")])]);
            if let Some(level) = own {
                engine.set_access(&id, level).unwrap();
            }
            engine.with(|c| {
                c.opts.clis.insert(Vendor::Claude, crate::cli::Cli { command: "unused".into(), prefix: vec![] });
                c.convs.get_mut(&id).unwrap().choice = Some(Choice { vendor: "auto".into(), model: None, effort: None });
                if research {
                    assert!(c.plan_research(&id, "/research Which batteries last longer?").is_some());
                } else {
                    // Picked while idle, so the card below is still the turn's own.
                    let last = |c: &mut Core| c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().status = Some(Status::Done);
                    last(c);
                    c.set_access(&id, Permissions::Plan).unwrap();
                    c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().status = Some(Status::Streaming);
                }
                let revision = c.mode_revision(&id);
                c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().permissions.as_mut().unwrap()[0].input =
                    serde_json::json!({ "modeRevision": revision });
            });
            assert_eq!(engine.access(&id), Permissions::Plan);
            engine.approve_plan(&id, "t1", "plan", Some(approved)).await.unwrap_or_else(|e| panic!("{e} {own:?} {research} {approved:?}"));
            let kept_level = engine.with(|c| c.store.get(&id)).unwrap().access.map(|a| a.level);
            assert_eq!(kept_level, kept, "{own:?} {research} {approved:?}");
            engine.save_settings(Settings { permissions: Some(Permissions::Plan), ..Settings::default() }).unwrap();
            assert_eq!(engine.access(&id), kept.unwrap_or(Permissions::Plan), "a later default reaches only one that follows it");
            engine.shutdown();
        }
    }
}
