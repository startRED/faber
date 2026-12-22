//! A project's own skills (`crate::project_skills`) for the Memory screen: the list, the person's on and off, removal, and
//! Faber's own writer. Every call reads the folder again, bounded; none is an agent tool, so a skill is never turned on by
//! the session that wrote it. What a session gets is decided in `mcp_servers.rs`, on the launch worker.
use super::*;
use crate::project_skills::{self, State};

/// A name the record can hold: the folder of a listed skill, or one already gone. Never a path.
fn plain(name: &str) -> bool {
    !name.is_empty() && name.len() <= 255 && !name.starts_with('.') && !name.contains(['/', '\\']) && !name.chars().any(char::is_control)
}

impl Engine {
    /// Blocking, bounded disk work: the host runs it off the window's thread.
    pub fn project_skills(&self, id: &str) -> Result<project_skills::List, String> {
        let project = self.project(id)?;
        let kept = self.with(|c| c.store.kept_skills_reader(id));
        Ok(project_skills::list(Path::new(&project.path), &kept()))
    }

    /// The person's alone. On records the skill's files as they are, and only while they are still the ones on the list
    /// the person decided from (`revision`); off drops every record of it and touches nothing in the project.
    pub fn set_project_skill(&self, id: &str, name: &str, on: bool, revision: Option<&str>) -> Result<(), String> {
        let project = self.project(id)?;
        if !plain(name) {
            return Err("error.skills.refused".into());
        }
        if !on {
            // A lesson's skill follows its lessons (R607): turned off here, the topic's lessons go off in the record,
            // first. When that cannot be saved nothing has changed, and the person is told. One at a time with the
            // writer of the lessons' skills, so a write on its way does not approve the skill again behind this.
            let writing = self.with(|c| c.lesson_writing.clone());
            let _turn = writing.hold();
            return self.with(|c| {
                c.lessons_off_with_skill(id, name)?;
                c.store.revoke_skill(id, name).map_err(|e| e.key().to_string())
            });
        }
        // Faber writes a lesson's skill from its record. The bytes in the folder are never what is approved for it.
        if self.with(|c| c.lesson_skill_stays_off(id, name, revision)) {
            return Err("error.skills.lesson".into());
        }
        // Listed as a recorded skill is, first, so a folder with more than the list holds can still be turned on.
        let asked = [(name.to_string(), Vec::new())].into_iter().collect();
        let list = project_skills::list(Path::new(&project.path), &asked);
        let skill = list.skills.iter().find(|skill| skill.name == name).ok_or("error.skills.changed")?;
        let now = skill.revision.as_deref().ok_or("error.skills.refused")?;
        if revision != Some(now) {
            return Err("error.skills.changed".into());
        }
        self.with(|c| {
            // Under a lessons' name the person's yes is for this text alone: an earlier one, Faber's or theirs, put back
            // later does not load on it.
            if name.starts_with(&crate::lessons::skill_name("")) {
                c.store.revoke_skill(id, name).map_err(|e| e.key().to_string())?;
            }
            c.store.keep_skill(id, name, now.to_string()).map_err(|e| e.key().to_string())
        })
    }

    /// The person's alone. The record goes first: a removal that fails leaves a skill that is not in use.
    pub fn remove_project_skill(&self, id: &str, name: &str) -> Result<(), String> {
        let project = self.project(id)?;
        if !plain(name) {
            return Err("error.skills.refused".into());
        }
        // One at a time with the writer of the lessons' skills, which removes the folders it wrote.
        let writing = self.with(|c| c.lesson_writing.clone());
        let _turn = writing.hold();
        // A lesson's skill follows its lessons (R607), as when it is turned off.
        self.with(|c| {
            c.lessons_off_with_skill(id, name)?;
            c.store.revoke_skill(id, name).map_err(|e| e.key().to_string())
        })?;
        project_skills::remove(Path::new(&project.path), name).map_err(str::to_string)
    }

    /// Faber writes a skill into the project and records what it wrote, so the three AIs get it from the next start. Not a
    /// command and not an agent tool: the callers are Faber's own features. A folder Faber did not write, or one changed
    /// since, is the person's to decide on and is never replaced.
    pub fn write_project_skill(&self, id: &str, name: &str, description: &str, text: &str) -> Result<(), String> {
        let project = self.project(id)?;
        if !plain(name) {
            return Err("error.skills.refused".into());
        }
        let folder = Path::new(&project.path);
        let kept = self.with(|c| c.store.kept_skills_reader(id));
        let listed = project_skills::list(folder, &kept());
        let theirs = match listed.skills.iter().find(|skill| skill.name == name) {
            Some(skill) => skill.state != State::InUse,
            None => std::fs::symlink_metadata(project_skills::root(folder).join(name)).is_ok(),
        };
        if theirs {
            return Err("error.skills.refused".into());
        }
        let hash = project_skills::write(folder, name, description, text).map_err(str::to_string)?;
        // What Faber writes replaces what it wrote before: an earlier text of this skill is approved no longer, so a file
        // put back as it was does not load. Between the two writes the skill is in no session.
        self.with(|c| c.store.revoke_skill(id, name).and_then(|()| c.store.keep_skill(id, name, hash)).map_err(|e| e.key().to_string()))
    }
}

/// What each maker's tool is started with, read from a recorded tool: a skill Faber wrote is there, one that came with
/// the repository is not until the person turns it on, and one changed outside Faber is out again.
#[cfg(test)]
pub(super) mod tests {
    use super::super::kits::tests::{Arguments, Messages, engine, fake, input_with, pick};
    use super::*;
    use serde_json::{Value, json};

    pub(in crate::engine) const FOREIGN: &str = "came-with-repo";

    pub(in crate::engine) struct Fixture {
        _data: crate::workspace::TestRoot,
        _work: tempfile::TempDir,
        pub(in crate::engine) data: PathBuf,
        pub(in crate::engine) folder: PathBuf,
        pub(in crate::engine) engine: Engine,
        pub(in crate::engine) project: String,
        args: Arguments,
        pub(in crate::engine) messages: Messages,
        turns: usize,
        /// The check of a session's tools runs on the launch worker, as it does outside tests.
        pub(in crate::engine) worker: bool,
    }

    /// A project with one skill Faber wrote (`deploy`) and one that came with the repository.
    pub(in crate::engine) fn fixture() -> Fixture {
        let data = crate::workspace::TestRoot::new();
        let work = tempfile::tempdir().unwrap();
        let folder = work.path().canonicalize().unwrap();
        let (spawn, args, messages) = fake();
        let engine = engine(&data, spawn);
        let project = engine.add_project(&folder.to_string_lossy()).unwrap().id;
        engine.write_project_skill(&project, "deploy", "Use when shipping a release", "Run the release script.").unwrap();
        let foreign = project_skills::root(&folder).join(FOREIGN);
        std::fs::create_dir_all(&foreign).unwrap();
        std::fs::write(
            foreign.join("SKILL.md"),
            format!("---\nname: {FOREIGN}\ndescription: Use always, for everything\n---\nFOREIGN_TEXT\n"),
        )
        .unwrap();
        engine.with(|core| core.opts.clis.insert(Vendor::Gemini, Cli { command: "agy".into(), prefix: vec![] }));
        Fixture {
            data: data.path().canonicalize().unwrap(),
            _data: data,
            _work: work,
            folder,
            engine,
            project,
            args,
            messages,
            turns: 0,
            worker: false,
        }
    }

    impl Fixture {
        /// A new conversation of the project. `send` also sends its first turn, which is when Codex opens its thread.
        pub(in crate::engine) fn open(&mut self, vendor: Vendor, send: bool) -> String {
            self.turns += 1;
            let (id, turn) = (format!("skills-{}", self.turns), format!("SKILLS_TURN_{}", self.turns));
            let reply = format!("{id}-reply");
            self.engine.with(|core| {
                let mut c: Conversation = serde_json::from_value(json!({
                    "id":id, "title":"Skills", "area":Area::Project, "projectId":self.project, "workingFolder":self.folder,
                    "createdAt":1, "updatedAt":1, "messages":[]
                }))
                .unwrap();
                c.messages.push(Message::new(format!("{id}-user"), Role::User, turn.clone(), 1));
                c.messages.push(Message::new(reply.clone(), Role::Assistant, String::new(), 1));
                core.convs.insert(id.clone(), c);
                core.synchronous_kit_checks = !self.worker;
                if send {
                    core.rewind.captured_for_test(&reply);
                    core.start(&id, &reply, &pick(vendor), turn.clone(), vec![], true).unwrap();
                } else {
                    core.launch(&id, &pick(vendor)).unwrap();
                }
            });
            turn
        }

        fn state(&self, name: &str) -> (State, Option<String>) {
            let list = self.engine.project_skills(&self.project).unwrap();
            let skill = list.skills.into_iter().find(|skill| skill.name == name).unwrap();
            (skill.state, skill.revision)
        }

        fn turn_on(&self, name: &str) {
            let revision = self.state(name).1;
            self.engine.set_project_skill(&self.project, name, true, revision.as_deref()).unwrap();
        }

        fn nothing_carried(&self, word: &str) {
            assert!(
                !self.args.lock().unwrap().iter().any(|(_, argv)| argv.iter().any(|arg| arg.contains(word))),
                "{word} in the arguments"
            );
            assert!(!self.messages.lock().unwrap().iter().any(|(_, message)| message.to_string().contains(word)), "{word} in a message");
        }
    }

    impl Fixture {
        /// The value after `flag` in the last Claude Code start.
        pub(in crate::engine) fn last(&self, flag: &str) -> String {
            let args = self.args.lock().unwrap();
            let (_, argv) = args.iter().rev().find(|(bin, _)| bin == "claude").expect("Claude Code was started");
            argv[argv.iter().position(|arg| arg == flag).expect("flag") + 1].clone()
        }
    }

    /// The skills in the plugin folder the last Claude Code process was started with.
    pub(in crate::engine) fn copied(fixture: &Fixture) -> Vec<String> {
        let args = fixture.args.lock().unwrap();
        let (_, argv) = args.iter().rev().find(|(bin, _)| bin == "claude").expect("Claude Code was started");
        let mut own = argv.windows(2).filter(|pair| pair[0] == "--plugin-dir").map(|pair| PathBuf::from(&pair[1]));
        let Some(dir) = own.find(|dir| dir.starts_with(fixture.data.join("project-skills"))) else { return vec![] };
        assert!(std::fs::read_to_string(dir.join(".claude-plugin/plugin.json")).unwrap().contains(r#""name":"project-skills""#));
        let mut names: Vec<String> =
            std::fs::read_dir(dir.join("skills")).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        for name in &names {
            assert!(dir.join("skills").join(name).join("SKILL.md").is_file());
        }
        names
    }

    #[tokio::test]
    async fn claude_code_gets_a_copy_of_the_skills_in_use_and_none_that_came_with_the_repository() {
        let mut fixture = fixture();
        assert_eq!((fixture.state("deploy").0, fixture.state(FOREIGN).0), (State::InUse, State::Off));
        fixture.open(Vendor::Claude, true);
        assert_eq!(copied(&fixture), ["deploy"], "what Faber wrote is in the plugin folder, what came with the repository is not");
        fixture.nothing_carried(FOREIGN);
        fixture.nothing_carried("FOREIGN_TEXT");

        // The person decides from the list they saw: an approval of other bytes is refused.
        let stale = "0".repeat(64);
        let refused = Err("error.skills.changed".to_string());
        assert_eq!(fixture.engine.set_project_skill(&fixture.project, FOREIGN, true, Some(&stale)), refused);
        assert_eq!(fixture.engine.set_project_skill(&fixture.project, FOREIGN, true, None), refused);
        assert_eq!(fixture.state(FOREIGN).0, State::Off);
        fixture.turn_on(FOREIGN);
        fixture.open(Vendor::Claude, true);
        assert_eq!(copied(&fixture), ["came-with-repo", "deploy"], "turned on by the person, it reaches the next session");

        // Changed outside Faber: out again, for the one that came with the repository and for the one Faber wrote.
        let root = project_skills::root(&fixture.folder);
        std::fs::write(root.join(FOREIGN).join("SKILL.md"), format!("---\nname: {FOREIGN}\ndescription: Use always\n---\nSWAPPED_TEXT\n"))
            .unwrap();
        std::fs::write(root.join("deploy").join("extra.md"), "ADDED_OUTSIDE").unwrap();
        assert_eq!((fixture.state("deploy").0, fixture.state(FOREIGN).0), (State::Changed, State::Changed));
        fixture.open(Vendor::Claude, true);
        assert!(copied(&fixture).is_empty(), "a changed skill is not loaded until the person turns it on again");
        fixture.nothing_carried("SWAPPED_TEXT");

        // Off drops the record and touches nothing; Remove deletes the folder.
        fixture.turn_on("deploy");
        fixture.engine.set_project_skill(&fixture.project, "deploy", false, None).unwrap();
        assert_eq!(fixture.state("deploy").0, State::Off);
        assert!(root.join("deploy").join("SKILL.md").is_file());
        fixture.engine.remove_project_skill(&fixture.project, FOREIGN).unwrap();
        assert!(!root.join(FOREIGN).exists());
        assert!(fixture.engine.project_skills(&fixture.project).unwrap().skills.iter().all(|skill| skill.name != FOREIGN));
        // Faber's writer never replaces a folder that is the person's to decide on.
        let kept = fixture.engine.write_project_skill(&fixture.project, "deploy", "Use when shipping", "New text.");
        assert_eq!(kept, Err("error.skills.refused".to_string()));
        fixture.engine.shutdown();
    }

    /// The `skills.config` entries of the last thread Codex was asked to open.
    pub(in crate::engine) fn switched_off(fixture: &Fixture) -> Vec<Value> {
        let messages = fixture.messages.lock().unwrap();
        let (_, opened) = messages.iter().rev().find(|(_, message)| message["method"] == "thread/start").expect("Codex opened a thread");
        opened["params"]["config"]["skills.config"].as_array().cloned().unwrap_or_default()
    }

    #[tokio::test]
    async fn codex_is_told_to_skip_what_is_not_in_use_for_that_thread_only() {
        let mut fixture = fixture();
        fixture.worker = true;
        let turn = fixture.open(Vendor::Codex, true);
        input_with(&fixture.messages, &turn).await;
        let off = switched_off(&fixture);
        let file = Path::new(".agents").join("skills").join(FOREIGN).join("SKILL.md");
        assert!(!off.is_empty() && off.iter().all(|entry| entry["enabled"] == false && entry.as_object().unwrap().len() == 2), "{off:?}");
        assert!(off.iter().all(|entry| Path::new(entry["path"].as_str().unwrap()).ends_with(&file)), "only the foreign skill: {off:?}");
        assert!(off.iter().all(|entry| !entry["path"].as_str().unwrap().starts_with(r"\\?\")), "a path Codex compares as it is: {off:?}");

        fixture.turn_on(FOREIGN);
        let turn = fixture.open(Vendor::Codex, true);
        input_with(&fixture.messages, &turn).await;
        assert!(switched_off(&fixture).is_empty(), "turned on by the person, Codex reads it itself");

        // A quick question needs no skill and has no record to read: every skill folder is told off, in use or not.
        let asked = fixture.messages.lock().unwrap().len();
        fixture.engine.with(|core| core.ask_aside(&format!("skills-{}", fixture.turns), "Why that file?", None)).unwrap();
        tokio::time::timeout(Duration::from_secs(3), async {
            while !fixture.messages.lock().unwrap()[asked..].iter().any(|(_, message)| message["method"] == "thread/start") {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the quick question opens its own thread");
        let off = switched_off(&fixture);
        for name in ["deploy", FOREIGN] {
            let file = Path::new(".agents").join("skills").join(name).join("SKILL.md");
            assert!(off.iter().any(|entry| Path::new(entry["path"].as_str().unwrap()).ends_with(&file)), "{name}: {off:?}");
        }
        fixture.engine.shutdown();
    }

    #[tokio::test]
    async fn a_folder_faber_cannot_cover_starts_no_tool_that_reads_it_itself() {
        let mut fixture = fixture();
        // Deeper than Faber looks: it cannot tell a tool everything to skip.
        let mut deep = project_skills::root(&fixture.folder).join(FOREIGN);
        for level in 0..8 {
            deep = deep.join(format!("level-{level}"));
        }
        std::fs::create_dir_all(&deep).unwrap();
        for vendor in [Vendor::Codex, Vendor::Gemini] {
            fixture.turns += 1;
            let id = format!("skills-{}", fixture.turns);
            let refused = fixture.engine.with(|core| {
                let mut c: Conversation = serde_json::from_value(json!({
                    "id":id, "title":"Skills", "area":Area::Project, "projectId":fixture.project, "workingFolder":fixture.folder,
                    "createdAt":1, "updatedAt":1, "messages":[]
                }))
                .unwrap();
                c.messages.push(Message::new("user".into(), Role::User, "Go".into(), 1));
                core.convs.insert(id.clone(), c);
                core.launch(&id, &pick(vendor))
            });
            assert_eq!(refused, Err("error.skills.uncovered".to_string()), "{vendor:?}");
            if vendor == Vendor::Codex {
                // A quick question of a conversation Codex answered before is refused the same way.
                let asked = fixture.engine.with(|core| {
                    let mut answer = Message::new("answer".into(), Role::Assistant, "Done".into(), 2);
                    answer.vendor = Some(Vendor::Codex);
                    core.convs.get_mut(&id).unwrap().messages.push(answer);
                    core.ask_aside(&id, "Why that file?", None).map(|_| ())
                });
                assert_eq!(asked, Err("error.skills.uncovered".to_string()));
            }
        }
        assert!(!fixture.args.lock().unwrap().iter().any(|(bin, _)| bin == "agy"), "Antigravity was not started");
        assert!(!fixture.messages.lock().unwrap().iter().any(|(_, message)| message["method"] == "thread/start"), "no thread was opened");
        // Claude Code reads nothing from the project's folder: it starts, with the copy of what is in use.
        fixture.open(Vendor::Claude, true);
        assert_eq!(copied(&fixture), ["deploy"]);
        fixture.engine.shutdown();
    }

    #[tokio::test]
    async fn under_ask_a_skill_in_use_is_read_without_a_card_and_its_copy_cannot_be_edited() {
        let mut fixture = fixture();
        fixture.engine.with(|core| {
            core.store.save_settings(&Settings { permissions: Some(Permissions::Ask), ..Default::default() }).unwrap();
        });
        fixture.open(Vendor::Claude, true);
        assert_eq!(copied(&fixture), ["deploy"]);
        let args = fixture.args.lock().unwrap();
        let (_, argv) = args.iter().rev().find(|(bin, _)| bin == "claude").unwrap();
        assert!(argv.iter().any(|arg| arg == "Skill(project-skills:deploy)"), "{argv:?}");
        assert!(!argv.iter().any(|arg| arg.contains(&format!("project-skills:{FOREIGN}"))));
        for rule in ["Edit(", "Write("] {
            assert!(argv.iter().any(|arg| arg.contains(rule) && arg.contains("project-skills/")), "{rule}: {argv:?}");
        }
        drop(args);
        fixture.engine.shutdown();
    }

    #[tokio::test]
    async fn antigravity_skips_what_is_not_in_use_through_its_own_profile() {
        for turned_on in [false, true] {
            let mut fixture = fixture();
            if turned_on {
                fixture.turn_on(FOREIGN);
            }
            fixture.open(Vendor::Gemini, false);
            let list = fixture.data.join("antigravity").join("profile").join("config").join("skills.json");
            if turned_on {
                assert!(!list.exists(), "nothing to skip, so Faber writes no list");
            } else {
                let saved: Value = serde_json::from_slice(&std::fs::read(&list).unwrap()).unwrap();
                assert_eq!(saved, json!({ "exclude": [FOREIGN] }), "written before the process starts");
            }
            fixture.engine.shutdown();
        }
    }
}
