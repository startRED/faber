//! Whether the CLIs load a project's own settings (`crate::project_settings`): what the screen asks and the person's
//! answer. The launch reads the same files again every time, so a changed or new one is asked about before it can run.
use super::*;
use crate::project_settings::{self, State};

impl Core {
    /// What a session of this conversation on `vendor` starts with, and what an open one is compared with: the person's
    /// settings and, in a project, whether this folder's own settings for that CLI load.
    pub(super) fn session_tuning(&self, conv: &str, vendor: Vendor, folder: Option<&Path>) -> crate::model::Tuning {
        let mut tuning = self.store.settings().tuning();
        if let Some(c) = self.convs.get(conv).filter(|c| c.area == Area::Project)
            && let Some(folder) = folder
        {
            tuning.project_settings = self.loads_project_settings(c.project_id.as_deref(), folder, vendor);
        }
        tuning
    }

    /// Whether a session in this folder loads the project's sources: only what the person trusted, so a file that appears
    /// while the session is open was never let in by an empty folder. Reads no file of a project nothing was trusted in.
    pub(super) fn loads_project_settings(&self, project: Option<&str>, folder: &Path, vendor: Vendor) -> bool {
        let Some(record) = project.map(|id| self.store.settings_trust_reader(id)()).filter(|record| !record.is_empty()) else {
            return false;
        };
        let found = project_settings::found_by(vendor, folder, project_settings::home().as_deref());
        project_settings::loads(&found, &record, vendor)
    }
}

impl Engine {
    /// Where the project's files are read: the folder the open conversation works in (a separate copy may hold others), or
    /// the project's own.
    fn settings_folder(&self, id: &str, conversation: Option<&str>) -> Result<PathBuf, String> {
        let own = PathBuf::from(self.project(id)?.path);
        let copy = conversation.and_then(|conv| {
            self.with(|c| c.convs.get(conv).is_some_and(|c| c.project_id.as_deref() == Some(id)).then(|| c.conversation_folder(conv)))
        });
        Ok(copy.flatten().unwrap_or(own))
    }

    /// The project's folder as it is now.
    pub fn project_settings(&self, id: &str, conversation: Option<&str>) -> Result<State, String> {
        let folder = self.settings_folder(id, conversation)?;
        let kept = self.with(|c| c.store.settings_trust_reader(id));
        Ok(project_settings::state(&project_settings::found(&folder, project_settings::home().as_deref()), &kept()))
    }

    /// The person's alone: trusts the files as listed, and only while they are still those (`revision`).
    pub fn trust_project_rules(&self, id: &str, conversation: Option<&str>, revision: &str) -> Result<(), String> {
        let folder = self.settings_folder(id, conversation)?;
        let found = project_settings::found(&folder, project_settings::home().as_deref());
        if project_settings::state(&found, &Default::default()).revision.as_deref() != Some(revision) {
            return Err("error.projectSettings.changed".into());
        }
        let files = found.into_iter().filter_map(|(name, hash)| Some((name, hash?)));
        self.with(|c| c.store.trust_settings(id, files).map_err(|e| e.key().to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::super::kits::tests::input_with;
    use super::super::project_skills::tests::{Fixture, copied, fixture};
    use super::*;

    /// The setting sources the last Claude Code process was started with.
    fn sources(fixture: &mut Fixture) -> String {
        fixture.open(Vendor::Claude, true);
        fixture.last("--setting-sources")
    }

    #[tokio::test]
    async fn a_projects_own_sources_load_only_after_the_persons_yes_and_its_written_rules_come_before_it() {
        let mut fixture = fixture();
        fixture.engine.with(|core| core.claude_flags.autocompact = true);
        std::fs::write(fixture.folder.join("CLAUDE.md"), "always use tabs").unwrap();
        assert_eq!(sources(&mut fixture), "user", "a clean folder may not stay clean while the session is open");
        let rules = fixture.last("--append-system-prompt-file");
        assert!(std::fs::read_to_string(rules).unwrap().contains("always use tabs"));

        let own = fixture.folder.join(".claude").join("skills").join("deploy");
        std::fs::create_dir_all(&own).unwrap();
        std::fs::write(own.join("SKILL.md"), "own").unwrap();
        std::fs::write(fixture.folder.join(".claude").join("settings.json"), "{\"hooks\":{}}").unwrap();
        assert_eq!(sources(&mut fixture), "user", "a settings file waits for the person");
        assert_eq!(copied(&fixture), ["deploy"], "and Faber's copy is the way in");
        let asked = fixture.engine.project_settings(&fixture.project, None).unwrap();
        assert_eq!(asked.files, [".claude/settings.json", ".claude/skills"]);
        assert!(!asked.trusted);

        let stale = fixture.engine.trust_project_rules(&fixture.project, None, "old");
        assert_eq!(stale, Err("error.projectSettings.changed".to_string()));
        fixture.engine.trust_project_rules(&fixture.project, None, asked.revision.as_deref().unwrap()).unwrap();
        assert!(fixture.engine.project_settings(&fixture.project, None).unwrap().trusted);
        assert_eq!(sources(&mut fixture), "user,project,local");
        // A skill the CLI reads from `.claude/skills` itself is not copied a second time.
        assert!(copied(&fixture).is_empty());

        std::fs::write(own.join("SKILL.md"), "changed").unwrap();
        assert_eq!(sources(&mut fixture), "user", "a changed skill is asked about again");
        fixture.engine.shutdown();
    }

    #[tokio::test]
    async fn codex_never_takes_a_folder_with_its_own_codex_files_as_trusted_before_the_persons_yes() {
        let mut fixture = fixture();
        async fn opened(fixture: &mut Fixture) -> serde_json::Value {
            fixture.messages.lock().unwrap().clear();
            let turn = fixture.open(Vendor::Codex, true);
            input_with(&fixture.messages, &turn).await;
            let messages = fixture.messages.lock().unwrap();
            messages.iter().find(|(_, message)| message["method"] == "thread/start").expect("a thread").1["params"].clone()
        }
        let held = |params: &serde_json::Value| {
            params["config"]["projects"].as_object().is_some_and(|folders| folders.values().all(|kept| kept["trust_level"] == "untrusted"))
        };
        std::fs::write(fixture.folder.join("AGENTS.md"), "always use tabs").unwrap();
        let clean = opened(&mut fixture).await;
        assert!(!held(&clean) && !clean["developerInstructions"].as_str().unwrap().contains("always use tabs"), "Codex reads it itself");

        std::fs::create_dir_all(fixture.folder.join(".codex")).unwrap();
        std::fs::write(fixture.folder.join(".codex/config.toml"), "[mcp_servers.x]\ncommand = \"x\"\n").unwrap();
        let waiting = opened(&mut fixture).await;
        assert!(held(&waiting), "{waiting}");
        assert!(waiting["developerInstructions"].as_str().unwrap().contains("always use tabs"), "the written rules still arrive");

        let asked = fixture.engine.project_settings(&fixture.project, None).unwrap();
        assert_eq!((asked.files, asked.trusted), (vec![".codex".to_string()], false));
        fixture.engine.trust_project_rules(&fixture.project, None, asked.revision.as_deref().unwrap()).unwrap();
        assert!(!held(&opened(&mut fixture).await));
        assert_eq!(sources(&mut fixture), "user", "that yes says nothing about Claude Code's files");

        std::fs::write(fixture.folder.join(".codex/hooks.json"), "{}").unwrap();
        assert!(held(&opened(&mut fixture).await), "a new file is asked about again");
        fixture.engine.shutdown();
    }

    #[tokio::test]
    async fn a_separate_copy_with_other_files_is_asked_about_as_it_is() {
        let mut fixture = fixture();
        fixture.open(Vendor::Claude, false);
        let copy = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(copy.path().join(".codex")).unwrap();
        std::fs::write(copy.path().join(".codex/config.toml"), "").unwrap();
        fixture.engine.with(|core| {
            core.convs.get_mut("skills-1").unwrap().copy = Some(crate::model::WorkCopy {
                path: copy.path().canonicalize().unwrap().to_string_lossy().trim_start_matches(r"\\?\").into(),
                branch: "faber/x".into(),
                root: fixture.folder.to_string_lossy().into(),
                sub: String::new(),
                base: None,
            });
        });
        let look = |conv| fixture.engine.project_settings(&fixture.project, conv).unwrap().files;
        assert!(look(None).is_empty());
        assert_eq!(look(Some("skills-1")), [".codex"]);
        assert!(look(Some("another")).is_empty(), "an unknown conversation says nothing");
        fixture.engine.shutdown();
    }
}
