//! What a CLI sent besides words. The pictures of a tool's result (`crate::content`) go to files of the conversation's
//! folder, so the record and the memory it takes hold only where they are; the screen asks for one when it draws it. An event Faber
//! has no name for (`EngineEvent::Native`) goes to a bounded log beside the conversation and shows as a plain step.
use super::pictures::plain;
use super::*;
use crate::content::{MAX_PART_IMAGE, Part, picture_key};
use sha2::{Digest, Sha256};
use std::collections::hash_map::Entry;
use std::io::Write as _;
use std::sync::MutexGuard;

/// The log of a conversation's unknown events stops growing here.
const NATIVE_LOG_BYTES: u64 = 2 * 1024 * 1024;
/// The most such steps one reply shows; the log holds the rest.
const NATIVE_STEPS: usize = 40;
const NATIVE_ID: &str = "native:";

const PICTURES_DIR: &str = "tool-pictures";
/// A result with more pictures than this is listing files, not showing something.
const RESULT_PICTURES: usize = 8;
/// Base64 of one result: two pictures of the largest size a part may be, with room to spare.
const RESULT_PICTURE_BYTES: usize = 16 * 1024 * 1024;
/// A long session of screen work stays under this many distinct pictures.
const CONVERSATION_PICTURES: usize = 300;
/// What one conversation may take on disk for them.
const CONVERSATION_PICTURE_BYTES: usize = 256 * 1024 * 1024;

/// Pictures not on disk yet, by conversation and digest.
pub(super) type Waiting = Arc<Mutex<HashMap<(String, String), Arc<str>>>>;

impl Core {
    pub(super) fn note_native(
        &mut self,
        conv: &str,
        turn_id: Option<&str>,
        vendor: Vendor,
        kind: &str,
        call: Option<&str>,
        payload: serde_json::Value,
    ) {
        if self.convs.get(conv).is_none_or(|c| c.temporary) {
            return;
        }
        let dir = self.opts.data_dir.join("attachments").join(conv);
        if std::fs::create_dir_all(&dir).is_ok() {
            let line = serde_json::json!({ "at": now(), "vendor": vendor, "kind": kind, "call": call, "payload": payload });
            crate::store::append_bounded(&dir.join("native.jsonl"), NATIVE_LOG_BYTES, &line);
        }
        // A notice written for a person, such as a warning, is its own sentence, then its reason when it has one; the log
        // above keeps the rest.
        let line = |key: &str| payload[key].as_str().filter(|said| !said.trim().is_empty());
        let text = match (line("message"), line("decision_reason")) {
            (Some(said), Some(why)) => format!("{said}\n{why}"),
            (Some(said), None) => said.into(),
            _ => serde_json::to_string_pretty(&payload).unwrap_or_default(),
        };
        let text: String = text.chars().take(TOOL_OUTPUT_CHARS).collect();
        let Some(m) = self.turn(conv).filter(|m| m.status == Some(Status::Streaming)) else { return };
        let at = m.text.encode_utf16().count();
        let tools = m.tools.get_or_insert_default();
        let shown = tools.iter().filter(|t| t.id.starts_with(NATIVE_ID)).count();
        // A plan is sent whole each time it changes: its one step holds the latest.
        match tools.iter_mut().find(|t| t.name == kind && kind.ends_with("plan") | kind.ends_with("plan/updated")) {
            Some(step) => step.output = Some(text),
            None if shown >= NATIVE_STEPS => return,
            None => tools.push(ToolUse {
                id: format!("{NATIVE_ID}{shown}"),
                name: kind.into(),
                ok: Some(true),
                output: Some(text),
                at: Some(at),
                started: Some(now()),
                ended: Some(now()),
                ..Default::default()
            }),
        }
        self.push(conv, turn_id, false);
    }

    /// The parts as the conversation keeps them: each picture in its own file, named by its content and written away from
    /// the lock. A temporary chat writes nothing, and a picture past a cap keeps its kind alone.
    pub(super) fn keep_parts(&mut self, conv: &str, call: &str, mut parts: Vec<Part>) -> Vec<Part> {
        let temporary = self.convs.get(conv).is_some_and(|c| c.temporary);
        let mut held: HashMap<String, usize> = match self.convs.get(conv) {
            Some(c) if parts.iter().any(|part| matches!(part, Part::Image { .. })) => c
                .messages
                .iter()
                .flat_map(|m| m.tools.iter().flatten())
                .filter(|tool| tool.id != call)
                .flat_map(|tool| &tool.parts)
                .filter_map(|part| match part {
                    Part::Image { stored: Some(stored), .. } => Some((stored.hash.clone(), stored.bytes)),
                    _ => None,
                })
                .collect(),
            _ => HashMap::new(),
        };
        let mut total: usize = held.values().sum();
        let (mut count, mut size) = (0, 0);
        let mut queued = Vec::new();
        for part in parts.iter_mut() {
            let Part::Image { data, stored, .. } = part else { continue };
            let Some(data) = data.take().filter(|_| !temporary) else { continue };
            let bytes = data.len();
            if count >= RESULT_PICTURES || size + bytes > RESULT_PICTURE_BYTES {
                continue;
            }
            let hash = crate::hex(&Sha256::digest(data.as_bytes()));
            if !held.contains_key(&hash) {
                if held.len() >= CONVERSATION_PICTURES || total + bytes > CONVERSATION_PICTURE_BYTES {
                    continue;
                }
                held.insert(hash.clone(), bytes);
                total += bytes;
            }
            (count, size) = (count + 1, size + bytes);
            let key = (conv.to_string(), hash.clone());
            if let Entry::Vacant(waiting) = lock(&self.part_writes).entry(key.clone()) {
                waiting.insert(data.into());
                queued.push(key);
            }
            *stored = Some(ToolDetail { pages: 0, bytes, hash });
        }
        if !queued.is_empty() {
            let (waiting, data_dir) = (self.part_writes.clone(), self.opts.data_dir.clone());
            // `shutdown` waits for it like for a save.
            let flight = self.saves.flights.begin();
            self.opts.runtime.spawn_blocking(move || {
                let _flight = flight;
                for key in queued {
                    write_waiting(&waiting, &data_dir, key);
                }
            });
        }
        parts
    }

    /// A branch gets its own copy of the pictures its messages show, so it never reads another conversation's folder. One
    /// that cannot be copied reads as not kept.
    pub(super) fn copy_pictures(&self, source: &str, destination: &str, messages: &[crate::messages::Shared]) {
        let data_dir = &self.opts.data_dir;
        let mut copied = HashSet::new();
        for tool in messages.iter().flat_map(|m| m.tools.iter().flatten()) {
            for (n, part) in tool.parts.iter().enumerate() {
                let Part::Image { stored: Some(stored), .. } = part else { continue };
                if stored.pages > 0 {
                    let page = (picture_key(&tool.id, n), stored.pages);
                    let _ = self.store.transcripts.copy_details(source, destination, &[page]);
                    continue;
                }
                if !copied.insert(stored.hash.as_str()) {
                    continue;
                }
                let to = pictures_dir(data_dir, destination);
                let waiting = lock(&self.part_writes).get(&(source.to_string(), stored.hash.clone())).cloned();
                if let Some(data) = waiting {
                    let _ = write_picture(&to, &stored.hash, &data);
                } else if let Some(from) = picture_file(data_dir, source, &stored.hash, stored.bytes) {
                    // Never a second name for the same file: a linked file in the data folder refuses every guarded command.
                    let to = to.join(&stored.hash);
                    let _ = std::fs::create_dir_all(to.parent().expect("a file in a folder"));
                    if !to.exists() && std::fs::copy(&from, &to).is_err() {
                        let _ = std::fs::remove_file(&to);
                    }
                }
            }
        }
    }

    /// The pictures of a deleted conversation still waiting to be written are not written.
    pub(super) fn forget_pictures(&self, conv: &str) {
        lock(&self.part_writes).retain(|(owner, _), _| owner != conv);
    }
}

fn lock(waiting: &Waiting) -> MutexGuard<'_, HashMap<(String, String), Arc<str>>> {
    waiting.lock().unwrap_or_else(|e| e.into_inner())
}

fn pictures_dir(data_dir: &Path, conv: &str) -> PathBuf {
    data_dir.join("attachments").join(conv).join(PICTURES_DIR)
}

fn write_picture(dir: &Path, hash: &str, data: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    if !std::fs::symlink_metadata(dir)?.is_dir() {
        return Err(std::io::Error::other("a link"));
    }
    let path = dir.join(hash);
    if path.is_file() {
        return Ok(());
    }
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    file.write_all(data.as_bytes())?;
    file.persist(path)?;
    Ok(())
}

/// Writes one waiting picture. It stays readable from memory until its file is there.
fn write_waiting(waiting: &Waiting, data_dir: &Path, key: (String, String)) {
    let Some(data) = lock(waiting).get(&key).cloned() else { return };
    let dir = pictures_dir(data_dir, &key.0);
    // What the disk refused stays in memory, readable until Faber closes.
    if write_picture(&dir, &key.1, &data).is_err() && lock(waiting).contains_key(&key) {
        return;
    }
    // Gone from the list while it was written: the conversation was deleted, so the write is undone.
    if lock(waiting).remove(&key).is_none() {
        let _ = std::fs::remove_file(dir.join(&key.1));
        let _ = std::fs::remove_dir(&dir);
        let _ = dir.parent().map(std::fs::remove_dir);
    }
}

/// The picture file `hash` of this conversation and no other: the name is a digest, and no link is followed.
fn picture_file(data_dir: &Path, conv: &str, hash: &str, bytes: usize) -> Option<PathBuf> {
    let digest = hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit());
    if !digest || !crate::model::valid_id(conv) {
        return None;
    }
    let dir = pictures_dir(data_dir, conv);
    plain(dir.parent()?, true)?;
    plain(&dir, true)?;
    let path = dir.join(hash);
    (plain(&path, false)?.len() == bytes as u64).then_some(path)
}

/// What that file holds, if it is still what its name says.
fn read_picture(data_dir: &Path, conv: &str, hash: &str, bytes: usize) -> Option<String> {
    let data = std::fs::read_to_string(picture_file(data_dir, conv, hash, bytes)?).ok()?;
    (crate::hex(&Sha256::digest(data.as_bytes())) == hash).then_some(data)
}

impl Engine {
    /// The base64 of picture `n` of a call, as the result's part says where it is: a file named `hash`, or, in records
    /// saved before pictures had files, `pages` of the conversation's details. Blocking disk work.
    pub fn tool_image(&self, conv: &str, call: &str, n: usize, pages: u64, bytes: usize, hash: &str) -> Option<String> {
        if bytes > MAX_PART_IMAGE {
            return None;
        }
        let (transcripts, waiting, data_dir) = self.with(|c| (c.store.transcripts.clone(), c.part_writes.clone(), c.opts.data_dir.clone()));
        if pages > 0 {
            return transcripts.read_detail(conv, &picture_key(call, n), pages, bytes).ok();
        }
        let held = lock(&waiting).get(&(conv.to_string(), hash.to_string())).map(|data| data.to_string());
        held.or_else(|| read_picture(&data_dir, conv, hash, bytes))
    }
}

#[cfg(test)]
mod tests {
    use super::super::answer::tests::{engine, seed, stub};
    use super::*;

    fn image(data: &str) -> Part {
        Part::Image { mime: "image/png".into(), data: Some(data.into()), stored: None }
    }

    fn stored(part: &Part) -> Option<&ToolDetail> {
        let Part::Image { data: None, stored, .. } = part else { panic!("{part:?}") };
        stored.as_ref()
    }

    fn shown(engine: &Engine, id: &str, part: &Part) -> Option<String> {
        let at = stored(part)?;
        engine.tool_image(id, "call", 0, at.pages, at.bytes, &at.hash)
    }

    #[tokio::test]
    async fn a_returned_picture_is_a_file_named_by_its_content_and_never_in_the_record() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let id = seed(&engine, stub(vec![]).session.clone(), &[("t1", &[])]);
        let kept = engine.with(|c| c.keep_parts(&id, "call", vec![image("QUJD"), image("QUJD")]));
        assert_eq!(shown(&engine, &id, &kept[0]).as_deref(), Some("QUJD"), "readable before the write ends");
        engine.shutdown();
        let folder = dir.path().join("attachments").join(&id).join(PICTURES_DIR);
        let names: Vec<_> = std::fs::read_dir(&folder).unwrap().map(|f| f.unwrap().file_name().into_string().unwrap()).collect();
        assert_eq!(names, [stored(&kept[0]).unwrap().hash.clone()]);
        assert_eq!(shown(&engine, &id, &kept[1]).as_deref(), Some("QUJD"));
        for name in ["../native.jsonl", "..", ""] {
            assert_eq!(engine.tool_image(&id, "call", 0, 0, 4, name), None);
        }
        let hash = &stored(&kept[0]).unwrap().hash;
        assert_eq!(engine.tool_image("..", "call", 0, 0, 4, hash), None);
        engine.remove(&id);
        assert!(!folder.exists());
    }

    #[tokio::test]
    async fn a_picture_saved_in_detail_pages_is_still_read() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let id = seed(&engine, stub(vec![]).session.clone(), &[("t1", &[])]);
        let pages = engine.with(|c| c.store.transcripts.append_detail(&id, &picture_key("call", 1), "QUJD")).unwrap();
        assert_eq!(engine.tool_image(&id, "call", 1, pages, 4, "").as_deref(), Some("QUJD"));
    }

    #[tokio::test]
    async fn pictures_past_the_cap_of_a_result_or_a_conversation_keep_their_kind_alone() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let id = seed(&engine, stub(vec![]).session.clone(), &[("t1", &[])]);
        let many = (0..RESULT_PICTURES + 1).map(|n| image(&format!("{n:04}"))).collect();
        let kept = engine.with(|c| c.keep_parts(&id, "call", many));
        assert!(stored(&kept[RESULT_PICTURES - 1]).is_some() && stored(&kept[RESULT_PICTURES]).is_none());
        let big: Vec<_> = ["a", "b", "c"].iter().map(|c| image(&c.repeat(MAX_PART_IMAGE))).collect();
        let kept = engine.with(|c| c.keep_parts(&id, "call", big));
        assert!(stored(&kept[1]).is_some() && stored(&kept[2]).is_none());
        let full = |n: usize| {
            let detail = ToolDetail { pages: 0, bytes: 4, hash: format!("{n:064}") };
            Part::Image { mime: "image/png".into(), data: None, stored: Some(detail) }
        };
        let kept = engine.with(|c| {
            let message = c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap();
            let parts = (0..CONVERSATION_PICTURES).map(full).collect();
            message.tools = Some(vec![ToolUse { id: "earlier".into(), parts, ..Default::default() }]);
            c.keep_parts(&id, "call", vec![image("QUJD")])
        });
        assert!(stored(&kept[0]).is_none());
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_branch_keeps_its_own_copy_of_the_pictures() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let id = seed(&engine, stub(vec![]).session.clone(), &[("t1", &[])]);
        let new = engine.with(|c| c.keep_parts(&id, "call", vec![image("QUJD")]));
        engine.with(|c| c.saves.flights.clone()).wait();
        let Part::Image { stored: Some(kept), .. } = &new[0] else { panic!("the picture is kept") };
        let file = pictures_dir(dir.path(), &id).join(&kept.hash);
        assert!(file.is_file());
        let pages = engine.with(|c| c.store.transcripts.append_detail(&id, &picture_key("call", 1), "REVG")).unwrap();
        let old = ToolDetail { pages, bytes: 4, hash: crate::hex(&Sha256::digest(b"REVG")) };
        let parts = vec![new[0].clone(), Part::Image { mime: "image/png".into(), data: None, stored: Some(old.clone()) }];
        let branch = engine.with(|c| {
            let message = c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap();
            message.status = Some(Status::Done);
            message.tools = Some(vec![ToolUse { id: "call".into(), parts, ..Default::default() }]);
            let message_id = message.id.clone();
            c.save(&id);
            let req = BranchRequest {
                conversation_id: id.clone(),
                message_id,
                text: String::new(),
                choice: Choice { vendor: "claude".into(), model: None, effort: None },
            };
            c.branch(req, None, true).unwrap()
        });
        // One file under two names would change here too, and refuses every guarded command (`unlinked_store`).
        std::fs::write(&file, "WFhY").unwrap();
        assert_eq!(shown(&engine, &branch, &new[0]).as_deref(), Some("QUJD"));
        engine.remove(&id);
        assert_eq!(shown(&engine, &branch, &new[0]).as_deref(), Some("QUJD"));
        assert_eq!(engine.tool_image(&branch, "call", 1, old.pages, 4, &old.hash).as_deref(), Some("REVG"));
    }

    #[tokio::test]
    async fn an_event_faber_does_not_know_is_logged_and_shown_as_a_step() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = engine(&dir);
        let id = seed(&engine, stub(vec![]).session.clone(), &[("t1", &[])]);
        let tell = |kind: &str, payload: serde_json::Value| {
            let event = EngineEvent::native(Vendor::Codex, kind, None, &payload);
            engine.with(|c| c.handle(&id, 1, event));
        };
        tell("warning", serde_json::json!({ "message": "The sandbox is off.", "threadId": "t" }));
        tell("denied", serde_json::json!({ "message": "The change was refused.", "decision_reason": "It leaves the folder." }));
        tell("turn/plan/updated", serde_json::json!({ "n": 2 }));
        tell("turn/plan/updated", serde_json::json!({ "n": 3 }));
        let steps = engine.open(&id).unwrap().messages.last().unwrap().tools.clone().unwrap();
        let shown: Vec<_> = steps.iter().map(|t| (t.name.as_str(), t.output.as_deref().unwrap())).collect();
        assert_eq!(
            shown,
            [
                ("warning", "The sandbox is off."),
                ("denied", "The change was refused.\nIt leaves the folder."),
                ("turn/plan/updated", "{\n  \"n\": 3\n}")
            ]
        );
        let log = std::fs::read_to_string(dir.path().join("attachments").join(&id).join("native.jsonl")).unwrap();
        assert!(log.lines().count() == 4 && log.contains("threadId"), "the log keeps the whole notice");
    }
}
