//! What Faber gave the AI for a reply beyond the person's own words: the instructions of its session, the guides, the
//! project's instruction text, the tool servers, the mode and the lines added around the message. A reply keeps their
//! names; each text is one file named by its content, so replies of the same session share it. Keys, tokens, header values,
//! arguments and environment of a server never come here.

use super::*;
use crate::claude::claude_args;
use crate::tools::Delivery;
use sha2::{Digest, Sha256};

/// A longer text is cut: a resent history repeats a conversation the screen already holds.
const MAX_TEXT: usize = 64 * 1024;
const FOLDER: &str = "sent";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Given {
    pub kind: &'static str,
    pub name: Option<String>,
    pub text: Option<String>,
}

pub(super) fn part(kind: &'static str, text: impl Into<String>) -> Given {
    Given { kind, name: None, text: Some(text.into()) }
}

pub(super) fn named(kind: &'static str, name: impl Into<String>) -> Given {
    Given { kind, name: Some(name.into()), text: None }
}

/// Claude Code: read back from the very arguments its process is started with.
pub(super) fn claude(launch: &ClaudeLaunch) -> Vec<Given> {
    let args = claude_args(launch);
    let after = |flag: &str| args.iter().position(|a| a == flag).and_then(|at| args.get(at + 1));
    let mut words = after("--append-system-prompt").cloned().unwrap_or_default();
    let mut parts = Vec::new();
    let group = launch.group_instructions.as_deref();
    for (kind, own) in [("card", launch.tools.start_card.as_deref()), ("group", group)] {
        if let Some(own) = own.filter(|own| !own.is_empty() && words.contains(*own)) {
            words = words.replacen(own, "", 1);
            parts.push(part(kind, own));
        }
    }
    if !words.trim().is_empty() {
        parts.insert(0, part("instructions", words.trim()));
    }
    if let Some(text) = after("--append-system-prompt-file").and_then(|path| std::fs::read_to_string(path).ok()) {
        parts.push(part("projectFile", text));
    }
    // Guides and skills are told by the plugin folders the process is really started with.
    let loaded: Vec<&Path> = args.windows(2).filter(|pair| pair[0] == "--plugin-dir").map(|pair| Path::new(&pair[1])).collect();
    let mut skills = Vec::new();
    if launch.tools.plugin.as_deref().is_some_and(|dir| loaded.contains(&dir)) {
        skills.extend(launch.tools.skill_ids.iter().flatten().cloned());
    }
    if let Some(own) = launch.tools.project_skills.as_ref().filter(|own| own.plugin.as_deref().is_some_and(|dir| loaded.contains(&dir))) {
        skills.extend(own.in_use.iter().cloned());
    }
    if !skills.is_empty() {
        parts.push(named("skills", skills.join(", ")));
    }
    if let crate::guide::Guide::Plugin { dir, .. } = &launch.tools.guide
        && loaded.contains(&dir.as_path())
    {
        parts.push(named("guide", "Faber"));
    }
    parts
}

/// Codex: the developer instructions of its thread, and what the driver appends when it opens it.
pub(super) fn codex(area: Area, thread: &CodexThread, delivery: &Delivery) -> Vec<Given> {
    let mut parts = Vec::new();
    let mut words = crate::codex::thread_params(area, thread).1["developerInstructions"].as_str().unwrap_or_default().to_string();
    if let Some(group) = thread.group_instructions.as_deref().filter(|g| !g.is_empty() && words.contains(*g)) {
        words = words.replacen(group, "", 1);
        parts.push(part("group", group));
    }
    if !words.trim().is_empty() {
        parts.insert(0, part("instructions", words.trim()));
    }
    if area == Area::Project
        && let Some(card) = &delivery.start_card
    {
        parts.push(part("card", card.clone()));
    }
    let skills: Vec<_> =
        [delivery.project_skill_descriptions(Vendor::Codex), delivery.skill_instructions()].into_iter().flatten().collect();
    if !skills.is_empty() {
        parts.push(part("skills", skills.join("\n\n")));
    }
    // Only a new thread takes the guide's line with its instructions; a resumed one hears it in a message.
    if thread.resume.is_none()
        && let Some(guide) = delivery.guide.note()
    {
        parts.push(part("guide", guide));
    }
    if !delivery.own_config
        && let Some(text) = &delivery.codex_instructions
    {
        parts.push(part("projectFile", text.clone()));
    }
    parts
}

/// Antigravity: what goes ahead of the first request of its process; a resumed session gets the short note alone.
pub(super) fn antigravity(persona: Option<&str>, tools: &crate::helper::Tools, leads: bool, resumed: bool) -> Vec<Given> {
    let text = crate::agy::session::first_turn_text(persona, Some("faber"), tools, leads, resumed, "");
    let text = text.trim_end().trim_end_matches("User request:").trim();
    if text.is_empty() { vec![] } else { vec![part("instructions", text)] }
}

/// A server by name and, to tell what it is, only the program's file name or the web address's host.
pub(super) fn server(launch: &crate::tools::Launch) -> Given {
    let what = match &launch.remote {
        Some(remote) => {
            let rest = remote.url.split_once("://").map_or(remote.url.as_str(), |(_, rest)| rest);
            let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
            host.rsplit('@').next().unwrap_or_default().to_string()
        }
        None => launch.command.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default(),
    };
    Given { kind: "server", name: Some(launch.name.clone()), text: Some(what) }
}

/// What one message carried besides `asked`, the person's words; `asked` is none for a message Faber wrote itself. Words
/// found twice (a short message that a note of Faber's repeats) cannot be told apart, so the whole message is kept.
pub(super) fn around(asked: Option<&str>, sent: &str) -> Vec<Given> {
    let Some(asked) = asked else { return vec![part("byFaber", sent)] };
    let asked = research::question(asked).unwrap_or(asked).trim();
    let mut found = (!asked.is_empty()).then(|| sent.match_indices(asked)).into_iter().flatten().map(|(at, _)| at);
    match found.next().filter(|_| found.next().is_none()) {
        Some(at) => [("before", &sent[..at]), ("after", &sent[at + asked.len()..])]
            .into_iter()
            .filter(|(_, text)| !text.trim().is_empty())
            .map(|(kind, text)| part(kind, text.trim()))
            .collect(),
        None if sent.trim() == asked => vec![],
        None => vec![part("message", sent)],
    }
}

fn cut(text: &str) -> &str {
    let mut end = text.len().min(MAX_TEXT);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn plain(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

impl Engine {
    pub fn sent_text(&self, id: &str, text: &str) -> Result<String, String> {
        let dir = self.with(|c| c.opts.data_dir.join(FOLDER));
        if !plain(id) || !plain(text) {
            return Err("error.sent.gone".into());
        }
        std::fs::read_to_string(dir.join(id).join(format!("{text}.txt"))).map_err(|_| "error.sent.gone".into())
    }
}

impl Core {
    /// Keeps the parts on the reply. A temporary conversation writes nothing, and a text that cannot be written keeps its
    /// name alone: neither stops the turn.
    pub(super) fn record_sent(&mut self, conv: &str, reply: &str, parts: Vec<Given>) {
        if self.convs.get(conv).is_none_or(|c| c.temporary) || !plain(conv) {
            return;
        }
        let dir = self.opts.data_dir.join(FOLDER).join(conv);
        let sent: Vec<SentPart> = parts
            .into_iter()
            .map(|given| {
                let partial = given.text.as_ref().is_some_and(|text| text.len() > MAX_TEXT);
                let text = given.text.and_then(|text| {
                    let text = cut(&text);
                    let id: String = Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect();
                    let file = dir.join(format!("{id}.txt"));
                    (file.is_file() || std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(&file, text)).is_ok()).then_some(id)
                });
                SentPart { kind: given.kind.into(), name: given.name, text, cut: partial }
            })
            .collect();
        if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.find_mut(|m| m.id == reply)) {
            m.sent = sent;
        }
    }

    /// A branch keeps the earlier replies, so it keeps what they were given.
    pub(super) fn copy_sent(&self, from: &str, to: &str, retained: &[crate::messages::Shared]) {
        let folder = self.opts.data_dir.join(FOLDER);
        // Replies of one session share their texts: each file is copied once.
        let texts: std::collections::BTreeSet<&String> =
            retained.iter().flat_map(|m| m.sent.iter().filter_map(|part| part.text.as_ref())).collect();
        let target = folder.join(to);
        if texts.is_empty() || std::fs::create_dir_all(&target).is_err() {
            return;
        }
        for text in texts {
            let _ = std::fs::copy(folder.join(from).join(format!("{text}.txt")), target.join(format!("{text}.txt")));
        }
    }

    pub(super) fn forget_sent(&self, conv: &str) {
        if plain(conv) {
            let _ = std::fs::remove_dir_all(self.opts.data_dir.join(FOLDER).join(conv));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_faber_added_around_the_words_is_kept() {
        let kinds = |parts: Vec<Given>| parts.into_iter().map(|p| (p.kind, p.text.unwrap())).collect::<Vec<_>>();
        let added = kinds(around(Some("fix the bug"), "[Faber action plan]\n\nfix the bug\n\nAttached files: - a.pdf"));
        assert_eq!(added, [("before", "[Faber action plan]".to_string()), ("after", "Attached files: - a.pdf".to_string())]);
        assert!(around(Some("fix the bug"), "fix the bug").is_empty());
        assert_eq!(kinds(around(None, "Go ahead with the plan.")), [("byFaber", "Go ahead with the plan.".to_string())]);
    }

    #[test]
    fn words_a_note_repeats_leave_the_whole_message() {
        let sent = "ok\n\nAnswer in the person's language: ok";
        let kept = around(Some("ok"), sent);
        assert_eq!(kept, [part("message", sent)]);
    }

    #[test]
    fn a_resumed_session_lists_only_what_it_is_sent_again() {
        let tools = crate::helper::Tools { views: true, ..Default::default() };
        let words = |resumed| antigravity(Some("Persona words."), &tools, true, resumed)[0].text.clone().unwrap();
        assert!(words(false).contains("Persona words."));
        assert!(!words(true).contains("Persona words.") && words(true).contains("still apply"));
        let thread = |resume: Option<&str>| CodexThread {
            temporary: false,
            cwd: PathBuf::new(),
            model: None,
            effort: None,
            resume: resume.map(String::from),
            title: None,
            instructions: None,
            user_name: None,
            research: None,
            group_instructions: None,
            permissions: Permissions::Ask,
            leave_plan: false,
            tuning: Tuning::default(),
            helper: crate::helper::Helper::default(),
            browse: false,
            conversations: false,
            leads: false,
            verify: false,
            progress: false,
            faber: false,
            subagents: None,
        };
        let delivery = Delivery { guide: crate::guide::Guide::Text(crate::guide::Language::default()), ..Default::default() };
        let guided = |resume| codex(Area::Chat, &thread(resume), &delivery).iter().any(|p| p.kind == "guide");
        assert!(guided(None));
        assert!(!guided(Some("thread")));
    }

    #[test]
    fn a_server_is_told_by_name_and_program_or_host_alone() {
        let mut launch = crate::tools::Launch {
            name: "own-docs".into(),
            command: "C:/tools/node.exe".into(),
            args: vec!["--token=s3cret".into()],
            env: [("KEY".to_string(), "s3cret".to_string())].into(),
            remote: None,
        };
        assert_eq!(server(&launch).text.as_deref(), Some("node.exe"));
        launch.remote = Some(crate::tools::Remote {
            url: "https://user:s3cret@example.test/mcp/s3cret?key=s3cret".into(),
            headers: [("Authorization".to_string(), "s3cret".to_string())].into(),
        });
        let shown = server(&launch);
        assert_eq!(shown.text.as_deref(), Some("example.test"));
        assert!(!format!("{shown:?}").contains("s3cret"));
    }
}
