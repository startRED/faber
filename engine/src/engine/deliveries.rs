use super::*;
use std::time::UNIX_EPOCH;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Delivery {
    path: String,
    message_id: String,
    state: &'static str,
    newer_message_id: Option<String>,
    newer_at: Option<u64>,
    proof: Option<crate::proof::FileReceipt>,
}

impl Engine {
    /// Read the recorded outputs of one user message.
    pub fn request_deliveries(&self, id: &str, request: &str) -> Option<Vec<Delivery>> {
        let (root, records) = self.with(|core| {
            let root = core.conversation_folder(id)?;
            let conversation = core.load(id)?;
            let start = conversation.messages.iter().position(|m| m.id == request)?;
            let user = conversation.messages.get(start)?;
            if user.role != Role::User || user.wake.is_some() {
                return None;
            }
            Some((root.clone(), candidates(&root, &conversation.messages[start + 1..])))
        })?;
        let opened = faber_winproc::rewind::Root::open(&root).ok();
        Some(records.into_iter().map(|record| record.resolve(&root, opened.as_ref())).collect())
    }

    /// The host exposes this only to the person. The first normal send persists the link and the supplied summary together.
    pub fn continue_project_summary(
        &self,
        source_id: &str,
        source_message: &str,
        project_id: String,
        summary: String,
        choice: Choice,
    ) -> Result<String, String> {
        let text = summary.trim();
        if text.is_empty() || text.len() > 4_000 || text.starts_with('/') {
            return Err("error.session.refused".into());
        }
        self.with(|core| {
            let source = core.load(source_id).ok_or("error.conversationGone")?;
            if source.temporary
                || source.area != Area::Project
                || source.project_id.as_deref().is_none_or(|id| id == project_id)
                || !source.messages.iter().any(|m| m.id == source_message && m.status != Some(Status::Streaming))
            {
                return Err("error.session.refused".into());
            }
            core.check_project_folder(Some(&project_id))?;
            if core.project_is_paused(&project_id) {
                return Err("reason.project.paused".into());
            }
            let id = core.blank(Area::Project, Some(project_id.clone()));
            core.convs.get_mut(&id).expect("blank conversation").summary_origin =
                Some(BranchOf { conversation_id: source_id.into(), message_id: source_message.into() });
            let result = core.send(
                SendRequest {
                    conversation_id: Some(id.clone()),
                    area: Area::Project,
                    project_id: Some(project_id),
                    text: text.into(),
                    images: vec![],
                    files: vec![],
                    choice,
                },
                None,
            );
            if result.is_err() {
                core.convs.remove(&id);
            }
            result
        })
    }
}

struct Candidate {
    path: String,
    message_id: String,
    start: u64,
    end: u64,
    size: Option<u64>,
    newer: Option<(String, std::ops::RangeInclusive<u64>)>,
    proof: Option<crate::proof::FileReceipt>,
}

impl Candidate {
    fn resolve(self, root: &Path, opened: Option<&faber_winproc::rewind::Root>) -> Delivery {
        let file = inside_folder(root, &self.path).and_then(|_| opened?.open_file(&self.path).ok());
        let metadata = file.as_ref().and_then(|f| f.metadata().ok());
        let modified = metadata
            .as_ref()
            .and_then(|m| m.modified().ok())
            .zip(file.as_ref().and_then(|f| faber_winproc::rewind::changed_at(f).ok()))
            .map(|(written, changed)| written.max(changed))
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|time| time.as_millis() as u64);
        let newer = self.newer.filter(|(_, version)| modified.is_some_and(|at| version.contains(&at)));
        let newer_at = newer.as_ref().map(|(_, version)| *version.start());
        let newer_message_id = newer.map(|(id, _)| id);
        let current = modified.is_some_and(|at| (self.start..=self.end).contains(&at))
            && self.size.is_none_or(|size| metadata.as_ref().is_some_and(|m| m.len() == size));
        let state = if newer_message_id.is_some() {
            "superseded"
        } else if current {
            "current"
        } else if metadata.is_some() {
            "changed"
        } else {
            "unavailable"
        };
        let proof = self.proof.filter(|proof| matches!(state, "current" | "superseded") && modified.is_some_and(|at| proof.started > at));
        Delivery { path: self.path, message_id: self.message_id, state, newer_message_id, newer_at, proof }
    }
}

fn candidates(root: &Path, messages: &[crate::messages::Shared]) -> Vec<Candidate> {
    let mut records: Vec<Candidate> = vec![];
    let mut selected = true;
    let mut check_tools = vec![];
    for m in messages {
        if m.role == Role::User && m.wake.is_none() {
            selected = false;
        }
        if m.role != Role::Assistant || m.status == Some(Status::Streaming) {
            continue;
        }
        let tools = m.tools.as_deref().unwrap_or_default();
        let end = m
            .finished_at
            .or_else(|| m.took.map(|took| m.at.saturating_add(took)))
            .or_else(|| tools.iter().filter_map(|tool| tool.ended).max())
            .unwrap_or(m.at);
        let writes = tools.iter().filter(|t| t.ok == Some(true) && !t.declined && !t.interrupted).flat_map(crate::nudge::edited);
        let visuals = m.visual_files.iter().map(|f| f.path.as_str());
        let mut paths = BTreeMap::new();
        for file in writes.chain(visuals).filter_map(|path| crate::fileview::literal(root, path)) {
            paths.insert(file.path, (None, true));
        }
        if selected {
            for card in m.files.iter().flatten() {
                if let Some(file) = crate::fileview::literal(root, &card.path) {
                    paths.entry(file.path).or_insert((None, false)).0 = Some(card.size);
                }
            }
            if m.status == Some(Status::Done) {
                for file in crate::results::local_output_links(&m.text).iter().filter_map(|link| crate::fileview::parse(root, link)) {
                    paths.entry(file.path).or_insert((None, false));
                }
            }
        }
        for (path, (size, written)) in paths {
            if written {
                for old in records.iter_mut().filter(|old| old.path == path && old.end < m.at) {
                    old.newer = Some((m.id.clone(), m.at..=end));
                }
            }
            if selected {
                records.push(Candidate { path, message_id: m.id.clone(), start: m.at, end, size, newer: None, proof: None });
            }
        }
        for tool in tools.iter().filter(|t| !t.interrupted && !t.declined) {
            check_tools.push(tool);
            for record in &mut records {
                if let Some(proof) = crate::proof::file_receipt(tool, root, &record.path) {
                    record.proof = Some(proof);
                }
            }
        }
    }
    if crate::proof::has_unsettled_checks(&check_tools, &root.to_string_lossy()) {
        for record in &mut records {
            record.proof = None;
        }
    }
    records
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::Duration;

    fn output(id: &str, links: &str, at: u64) -> Message {
        let mut message = Message::new(id.into(), Role::Assistant, links.into(), at);
        message.status = Some(Status::Done);
        message.finished_at = Some(at + 1_000);
        message
    }

    fn touch(root: &Path, path: &str, ms: u64) {
        std::fs::File::create(root.join(path)).unwrap().set_modified(UNIX_EPOCH + Duration::from_millis(ms)).unwrap();
    }

    #[test]
    fn plain_folder_deliveries_are_scoped_and_proof_expires_when_the_file_changes() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let at = now() + 10_000;
        let opened = faber_winproc::rewind::Root::open(root).unwrap();
        touch(root, "report.pdf", at + 200);
        touch(root, "sources.md", at + 300);
        touch(root, "clip.mp4", at + 400);
        touch(root, "unrelated.txt", at + 500);
        let mut first = output("first", "[Report](report.pdf) [Sources](sources.md) [Clip](clip.mp4) [Outside](../secret)", at);
        first.tools = Some(vec![
            serde_json::from_value(json!({
                "id": "inspect", "name": "Read", "input": {"file_path":"report.pdf"},
                "ok":true, "started":at+700, "ended":at+800
            }))
            .unwrap(),
        ]);
        let question = Message::new("later".into(), Role::User, "Another request".into(), at + 2_000);
        let other = output("other", "[Unrelated](unrelated.txt)", at + 3_000);
        let messages: crate::messages::Messages = vec![first, question, other].into();
        let read = || candidates(root, &messages).into_iter().map(|entry| entry.resolve(root, Some(&opened))).collect::<Vec<_>>();
        let rows = read();
        assert_eq!(rows.iter().map(|row| row.path.as_str()).collect::<Vec<_>>(), ["clip.mp4", "report.pdf", "sources.md"]);
        assert!(rows.iter().all(|row| row.state == "current"));
        assert_eq!(rows[1].proof.as_ref().unwrap().tool_id, "inspect");
        assert!(rows[0].proof.is_none());

        touch(root, "report.pdf", at + 900);
        let rows = read();
        assert!(rows[1].proof.is_none(), "the read preceded the latest write");

        touch(root, "report.pdf", at + 4_000);
        assert_eq!(read()[1].state, "changed");

        touch(root, "report.pdf", at + 3_500);
        let mut messages = messages;
        messages[2].text = "[Revised](report.pdf)".into();
        let claimed = candidates(root, &messages);
        assert_eq!(claimed[1].newer, None, "merely linking to an older file does not prove replacement");
        messages[2].tools = Some(vec![
            serde_json::from_value(json!({
                "id":"rewrite", "name":"Write", "input":{"file_path":"report.pdf"}, "ok":true, "ended":at+3_600
            }))
            .unwrap(),
        ]);
        let rows = candidates(root, &messages).into_iter().map(|entry| entry.resolve(root, Some(&opened))).collect::<Vec<_>>();
        assert_eq!(rows[1].state, "superseded");
        assert_eq!(rows[1].newer_message_id.as_deref(), Some("other"));
        assert!(rows[1].proof.is_none());
    }

    #[tokio::test]
    async fn continuation_persists_only_the_persons_summary_and_origin() {
        let root = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&root);
        let from = root.path().join("from");
        let to = root.path().join("to");
        std::fs::create_dir(&from).unwrap();
        std::fs::create_dir(&to).unwrap();
        let source = engine.add_project(&from.to_string_lossy()).unwrap();
        let target = engine.add_project(&to.to_string_lossy()).unwrap();
        let source_id = engine.with(|core| {
            core.opts.clis.insert(Vendor::Claude, Cli { command: "fake".into(), prefix: vec![] });
            let id = core.blank(Area::Project, Some(source.id.clone()));
            let conversation = core.convs.get_mut(&id).unwrap();
            let mut private = Message::new("original".into(), Role::User, "Private source text".into(), now());
            private.attachments = Some(vec!["source.pdf".into()]);
            conversation.messages.push(private);
            core.try_save(&id).unwrap();
            id
        });
        let choice = Choice { vendor: "claude".into(), model: None, effort: None };
        engine.set_project_paused(&target.id, true).unwrap();
        assert_eq!(
            engine.continue_project_summary(&source_id, "original", target.id.clone(), "Approved".into(), choice.clone()),
            Err("reason.project.paused".into())
        );
        engine.set_project_paused(&target.id, false).unwrap();
        let id = engine.continue_project_summary(&source_id, "original", target.id.clone(), "Approved".into(), choice).unwrap();
        let saved = Store::new(root.path()).get(&id).unwrap();
        assert_eq!(saved.project_id.as_deref(), Some(target.id.as_str()));
        assert!(saved.branch_of.is_none());
        assert_eq!(saved.summary_origin, Some(BranchOf { conversation_id: source_id, message_id: "original".into() }));
        assert_eq!(saved.messages[0].text, "Approved");
        assert!(saved.messages[0].attachments.iter().flatten().next().is_none());
        assert!(saved.messages.iter().all(|message| !message.text.contains("Private source text")));
        engine.shutdown();
    }
}
