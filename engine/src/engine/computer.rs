//! Which sessions may hold computer control, when its server answers, and when a session loses it
//! (`docs/design/computer-control.md`).

use super::*;
use crate::tools::runtime::COMPUTER;

/// The name the CLIs list the server under.
pub(super) const SERVER: &str = "faber-computer-control";

/// The person's own message that the turn `reply_id` answers. What Faber queues by itself carries a `wake` (the person's
/// approval of a plan aside), and a conversation an agent started begins with the agent's brief.
fn persons_message<'a>(
    messages: impl Iterator<Item = &'a crate::model::Message>,
    agent_started: bool,
    reply_id: &str,
) -> Option<&'a crate::model::Message> {
    let (mut asked, mut last, mut replied) = (0, None, false);
    for message in messages {
        if message.id == reply_id {
            replied = true;
            break;
        }
        if message.role == Role::User {
            asked += 1;
            last = Some(message);
        }
    }
    last.filter(|last| replied && last.wake.as_ref().is_none_or(|wake| wake.why == "wake.approvedPlan") && !(agent_started && asked == 1))
}

impl Core {
    /// What a session may not have: the project's switched-off servers, and computer control where it may never be. Codex
    /// is one such place: its servers are not yet shown to end when a reply is stopped.
    pub(super) fn session_disabled_servers(&self, project_id: Option<&str>, vendor: Vendor) -> Vec<String> {
        let mut disabled = self.project_disabled_servers(project_id);
        if (vendor == Vendor::Codex || !self.store.settings().see_other_windows())
            && self.catalog_store().installed().contains_key(COMPUTER)
        {
            disabled.push(SERVER.into());
        }
        disabled
    }

    /// Switched on by the person, in a Project with Full access, with "Let the AI see other windows" on.
    pub(super) fn computer_allowed(&self, conv: &str, vendor: Vendor, permissions: Permissions) -> bool {
        let Some(c) = self.convs.get(conv).filter(|c| c.area == Area::Project) else { return false };
        permissions == Permissions::FullAccess
            && !self.session_disabled_servers(c.project_id.as_deref(), vendor).iter().any(|name| name == SERVER)
            && {
                let store = self.catalog_store();
                store.installed().contains_key(COMPUTER) && store.enabled(COMPUTER)
            }
    }

    /// Why a session that could have had it does not, when the person switched it on.
    pub(super) fn computer_withheld(&self, vendor: Vendor, area: Area, permissions: Permissions) -> Option<&'static str> {
        let store = self.catalog_store();
        if area != Area::Project || permissions != Permissions::FullAccess || !store.enabled(COMPUTER) {
            return None;
        }
        if !store.installed().contains_key(COMPUTER) {
            return None;
        }
        if !self.store.settings().see_other_windows() {
            return Some("error.computer.windows");
        }
        (vendor == Vendor::Codex).then_some("error.computer.codex")
    }

    fn computer_state(&self, conv: &str) -> PathBuf {
        self.opts.data_dir.join("computer-control").join(format!("{conv}.json"))
    }

    /// Gives a launch's server what it needs from Faber: whose windows are Faber's, and the file that lets it answer.
    pub(super) fn computer_launch(&self, conv: &str, delivery: &mut crate::tools::Delivery, due: bool) -> bool {
        delivery.servers.retain(|server| due || server.name != SERVER);
        let state = self.computer_state(conv).to_string_lossy().into_owned();
        let mut launched = false;
        for server in delivery.servers.iter_mut().filter(|server| server.name == SERVER) {
            server.env.insert("FABER_PID".into(), std::process::id().to_string());
            server.env.insert("FABER_STATE".into(), state.clone());
            launched = true;
        }
        launched
    }

    /// The server answers only while this file stands: written for the person's own turn, with the programs kept out of
    /// reach, and removed for any other turn. A file that cannot be written leaves the server refusing.
    /// `joined`: the message went into a running turn, so what the person allowed in it still holds.
    pub(super) fn computer_turn(&self, conv: &str, reply_id: &str, joined: bool) {
        let person = self
            .convs
            .get(conv)
            .and_then(|c| persons_message(c.messages.iter(), c.started_by.is_some(), reply_id))
            .is_some_and(|message| !self.computer_unattended.contains(&message.id));
        if !person {
            return self.computer_end_turn(conv);
        }
        let state = self.computer_state(conv);
        let body =
            serde_json::json!({ "turn": reply_id, "joined": joined, "private": self.store.settings().programs_out_of_reach() }).to_string();
        let written = std::fs::create_dir_all(self.opts.data_dir.join("computer-control")).and_then(|()| std::fs::write(&state, body));
        if written.is_err() {
            self.computer_end_turn(conv);
        }
    }

    pub(super) fn computer_end_turn(&self, conv: &str) {
        let state = self.computer_state(conv);
        // Windows refuses to remove a file the server is reading at that moment, which it does all the time. Emptied, it
        // lets nothing through either.
        if std::fs::remove_file(&state).is_err() && state.exists() {
            let _ = std::fs::write(&state, "{}");
        }
    }

    /// The person's message this reply answers no longer counts as them being there: the reply waited for the plan's limit
    /// and Faber goes on with it by itself.
    pub(super) fn computer_unattended(&mut self, conv: &str) {
        let message = self.convs.get(conv).and_then(|c| c.messages.iter().rev().find(|m| m.role == Role::User)).map(|m| m.id.clone());
        self.computer_unattended.extend(message);
    }

    /// Ends the session of `conv` if it has the server, so its process and hold on the desktop end with it.
    pub(super) fn computer_end_session(&mut self, conv: &str) {
        let Some(turn) = self.live.get(conv).filter(|l| l.computer).map(|l| l.turn.is_some()) else { return };
        self.computer_end_turn(conv);
        if turn {
            self.stop_turn(conv);
        } else if let Some(live) = self.retire(conv) {
            live.session.close();
        }
    }

    /// After a switch, a removal or a setting changed: every session that may no longer have it loses it now.
    pub(super) fn computer_revoke(&mut self) {
        let revoked: Vec<String> = self
            .live
            .iter()
            .filter(|(id, l)| l.computer && !self.computer_allowed(id, l.vendor, l.permissions))
            .map(|(id, _)| id.clone())
            .collect();
        for id in revoked {
            self.computer_end_session(&id);
        }
        // A running reply takes a changed list of private programs at once.
        for (id, live) in self.live.iter().filter(|(_, l)| l.computer) {
            if let Some(reply) = live.turn.as_deref() {
                self.computer_turn(id, reply, false);
            }
        }
    }
}

impl Engine {
    pub fn computer_revoke(&self) {
        self.with(|core| core.computer_revoke());
    }

    /// Before its files are removed or replaced: every session that has it ends, so Windows lets the folder go.
    pub fn computer_end_all(&self) {
        self.with(|core| {
            let holding: Vec<String> = core.live.iter().filter(|(_, l)| l.computer).map(|(id, _)| id.clone()).collect();
            for id in holding {
                core.computer_end_session(&id);
            }
        });
    }

    /// A message from outside the screen (the command line): no one may be there, so computer control does not answer to it.
    pub fn send_outside(&self, req: SendRequest) -> Result<String, String> {
        self.with(|c| {
            c.sending_outside = true;
            let kept = c.kept_kind(&req);
            let sent = c.send(req, None);
            c.sending_outside = false;
            if let (Ok(_), Some(kind)) = (&sent, kept) {
                c.learn_kept(&kind);
            }
            sent
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::answer::tests::{engine, seed};
    use super::*;

    #[test]
    fn only_the_persons_own_message_lets_computer_control_answer() {
        let message = |id: &str, role: &str, wake: Option<&str>| -> crate::model::Message {
            let mut value = serde_json::json!({ "id": id, "role": role, "text": "", "at": 0 });
            if let Some(why) = wake {
                value["wake"] = serde_json::json!({ "why": why });
            }
            serde_json::from_value(value).unwrap()
        };
        let persons_turn =
            |messages: std::slice::Iter<crate::model::Message>, agent, reply| persons_message(messages, agent, reply).is_some();
        let turns = |wake| {
            vec![
                message("u1", "user", None),
                message("a1", "assistant", None),
                message("u2", "user", wake),
                message("a2", "assistant", None),
            ]
        };
        assert!(persons_turn(turns(None).iter(), false, "a2"));
        assert!(persons_turn(turns(Some("wake.approvedPlan")).iter(), false, "a2"));
        for wake in ["wake.keepGoing", "wake.schedule", "wake.childDone", "wake.asked", "wake.resumed"] {
            assert!(!persons_turn(turns(Some(wake)).iter(), false, "a2"), "{wake}");
        }
        assert!(!persons_turn(turns(None).iter(), true, "a1"), "an agent's brief");
        assert!(persons_turn(turns(None).iter(), true, "a2"), "the person wrote to it later");
        assert!(!persons_turn(turns(None).iter(), false, "gone"));
    }

    /// A project conversation in Full access whose session holds the server, with the item installed and switched on.
    fn holding(engine: &Engine, dir: &std::path::Path) -> String {
        let tools = dir.join("tools");
        std::fs::create_dir_all(tools.join("runtimes").join(COMPUTER).join("instructions")).unwrap();
        std::fs::write(tools.join("runtimes").join(COMPUTER).join("instructions/SKILL.md"), "x").unwrap();
        std::fs::write(tools.join("installed.json"), serde_json::json!({ COMPUTER: "commit" }).to_string()).unwrap();
        let id = seed(engine, Session::from_fn(|_| {}), &[("t1", &[])]);
        engine.save_settings(serde_json::from_value(serde_json::json!({ "seeOtherWindows": true })).unwrap()).unwrap();
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().area = Area::Project;
            c.set_access(&id, Permissions::FullAccess).unwrap();
            let live = c.live.get_mut(&id).unwrap();
            (live.computer, live.permissions) = (true, Permissions::FullAccess);
        });
        id
    }

    #[tokio::test]
    async fn only_a_full_access_project_with_every_switch_on_may_hold_it_and_never_codex() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let id = holding(&engine, dir.path());
        let allowed = |vendor, permissions| engine.with(|c| c.computer_allowed(&id, vendor, permissions));
        assert!(allowed(Vendor::Claude, Permissions::FullAccess) && allowed(Vendor::Gemini, Permissions::FullAccess));
        assert!(!allowed(Vendor::Codex, Permissions::FullAccess));
        assert!(!allowed(Vendor::Claude, Permissions::Ask));
        engine
            .with(|c| assert_eq!(c.computer_withheld(Vendor::Codex, Area::Project, Permissions::FullAccess), Some("error.computer.codex")));
        engine.with(|c| c.convs.get_mut(&id).unwrap().area = Area::Chat);
        assert!(!allowed(Vendor::Claude, Permissions::FullAccess), "never in Chat");
        engine.with(|c| c.convs.get_mut(&id).unwrap().area = Area::Project);
        assert!(engine.with(|c| c.live.contains_key(&id)));
        engine.save_settings(serde_json::from_value(serde_json::json!({ "seeOtherWindows": false })).unwrap()).unwrap();
        assert!(!allowed(Vendor::Claude, Permissions::FullAccess));
        assert!(!engine.with(|c| c.live.contains_key(&id)), "the session that held it ends with the switch");
    }

    #[tokio::test]
    async fn the_server_is_let_answer_during_the_persons_turn_alone() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let id = holding(&engine, dir.path());
        let state = dir.path().join("computer-control").join(format!("{id}.json"));
        let message = |id: &str, role: &str| -> crate::model::Message {
            serde_json::from_value(serde_json::json!({ "id": id, "role": role, "text": "", "at": 0 })).unwrap()
        };
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().messages.extend([message("mine", "user"), message("answer", "assistant")]);
            c.computer_turn(&id, "answer", false);
            let said: serde_json::Value = serde_json::from_slice(&std::fs::read(&state).unwrap()).unwrap();
            assert_eq!(said["turn"], "answer");
            assert!(said["private"].as_array().unwrap().iter().any(|name| name == "keepassxc.exe"));
            c.computer_end_turn(&id);
            assert!(!state.exists());
            c.computer_turn(&id, "answer", false);
            // The reply waited for the plan's limit, and Faber goes on by itself.
            c.computer_unattended(&id);
            c.computer_turn(&id, "answer", false);
            assert!(!state.exists());
        });
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_state_file_the_server_is_reading_is_emptied_when_it_cannot_be_removed() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        engine.with(|c| {
            let state = c.computer_state("c");
            std::fs::create_dir_all(state.parent().unwrap()).unwrap();
            std::fs::write(&state, r#"{"turn":"a","private":[]}"#).unwrap();
            // As Python opens it: read and write are shared, removal is not.
            let _reading = std::fs::OpenOptions::new().read(true).share_mode(3).open(&state).unwrap();
            c.computer_end_turn("c");
            assert_eq!(std::fs::read_to_string(&state).unwrap(), "{}");
        });
    }
}
