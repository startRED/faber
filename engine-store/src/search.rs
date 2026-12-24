//! A bounded, volatile index of the person's words and final answers. No tool, thinking or attachment text is retained.

use crate::model::{Area, Conversation, Role, Status, Vendor};
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};

// Safety net for pathological vocabularies, independent of message age or length.
const WORD_LIMIT: usize = 20_000;
const HIT_LIMIT: usize = 30;
const PAYLOAD_BUDGET: usize = 16 * 1024 * 1024;

#[derive(Clone)]
pub struct Search {
    directory: PathBuf,
    state: Arc<Mutex<Index>>,
    wake: Arc<Condvar>,
}

#[derive(Default)]
struct Index {
    documents: BTreeMap<String, Arc<Document>>,
    touched: HashSet<String>,
    ready: bool,
    building: bool,
    failed: bool,
    pending: BTreeSet<String>,
    stopped: bool,
    revision: u64,
    payload: usize,
}

#[derive(Clone)]
struct Document {
    area: Area,
    project_id: Option<String>,
    updated: u64,
    words: Box<str>,
    complete: bool,
    revision: u64,
    /// The `source` of the save these words come from, or are about to. `None`: the next save has them read.
    source: Option<u64>,
}

// Search reads saved text and its location without materializing tools, images or other conversation state.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchRecord {
    id: String,
    title: String,
    area: Area,
    project_id: Option<String>,
    #[serde(default)]
    temporary: bool,
    updated_at: u64,
    archived_at: Option<u64>,
    started_by: Option<String>,
    messages: Vec<SearchMessage>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchMessage {
    role: Role,
    #[serde(default)]
    vendor: Option<Vendor>,
    text: String,
    wake: Option<IgnoredAny>,
    status: Option<Status>,
    finished_at: Option<u64>,
    activity_end: Option<usize>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub conversation_id: String,
    pub area: Area,
    pub title: String,
    pub message_index: usize,
    pub snippet: String,
    pub highlights: Vec<Highlight>,
    // What a project's agent is told of a hit (`memory_search`); the screen's payload stays as it was.
    #[serde(skip)]
    pub updated_at: u64,
    #[serde(skip)]
    pub archived: bool,
    #[serde(skip)]
    pub by_person: bool,
}

/// UTF-16 offsets in the snippet, matching the screen's string offsets.
#[derive(Debug, Serialize)]
pub struct Highlight {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Serialize)]
pub struct Results {
    pub ready: bool,
    pub hits: Vec<Hit>,
}

/// Cheap Latin accent folding for the five screen languages; decomposed combining accents are ignored too.
fn fold(c: char) -> Option<char> {
    Some(match c {
        '\u{0300}'..='\u{036f}' => return None,
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => 'a',
        'ç' => 'c',
        'è' | 'é' | 'ê' | 'ë' => 'e',
        'ì' | 'í' | 'î' | 'ï' => 'i',
        'ñ' => 'n',
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' => 'o',
        'ù' | 'ú' | 'û' | 'ü' => 'u',
        'ý' | 'ÿ' => 'y',
        other => other,
    })
}

fn normalize(text: &str) -> String {
    text.chars().flat_map(char::to_lowercase).filter_map(fold).collect()
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    word_spans(text).map(|(_, word)| word)
}

fn word_spans(text: &str) -> impl Iterator<Item = (usize, &str)> {
    text.char_indices()
        .filter(|(_, c)| !c.is_alphanumeric())
        .map(|(byte, c)| (byte, c.len_utf8()))
        .chain(std::iter::once((text.len(), 0)))
        .scan(0, move |start, (end, separator)| {
            let word = (*start, &text[*start..end]);
            *start = end + separator;
            Some(word)
        })
        .filter(|(_, word)| (2..=32).contains(&word.chars().count()))
}

/// Whether every word of `query` begins some word of `text`, folded as the index folds: how a note is matched like a message.
pub fn matches(text: &str, query: &str) -> bool {
    let (query, text) = (normalize(&query.chars().take(256).collect::<String>()), normalize(text));
    let wanted: Vec<_> = words(&query).collect();
    !wanted.is_empty() && wanted.iter().all(|w| words(&text).any(|t| t.starts_with(w)))
}

/// Binary search directly in the newline-delimited words; no per-word pointers or offsets are retained.
fn has_prefix(sorted: &str, prefix: &str) -> bool {
    let (mut low, mut high) = (0, sorted.len());
    while low < high {
        let middle = low + (high - low) / 2;
        let start = sorted.as_bytes()[low..middle].iter().rposition(|b| *b == b'\n').map_or(low, |at| low + at + 1);
        let end = sorted.as_bytes()[middle..high].iter().position(|b| *b == b'\n').map_or(high, |at| middle + at);
        let word = &sorted[start..end];
        if word.starts_with(prefix) {
            return true;
        }
        if word < prefix {
            low = end + 1;
        } else {
            high = start.saturating_sub(1);
        }
    }
    false
}

/// A reply that still runs has no final answer to find yet.
fn running(role: Role, status: Option<Status>, finished_at: Option<u64>) -> bool {
    role == Role::Assistant && status == Some(Status::Streaming) && finished_at.is_none()
}

/// Stands for all the text a conversation is found by (`visible`): while it stays the same, so do the words. A running reply
/// is saved every few seconds, and reading a long conversation again each time cost far more than the save itself.
pub(crate) fn source(c: &Conversation) -> u64 {
    let mut hash = DefaultHasher::new();
    for m in c.messages.iter().filter(|m| m.wake.is_none() && !running(m.role, m.status, m.finished_at)) {
        (m.activity_end, &m.text).hash(&mut hash);
    }
    hash.finish()
}

fn visible(message: &SearchMessage) -> &str {
    if message.wake.is_some() || running(message.role, message.status, message.finished_at) {
        return "";
    }
    let start = if message.role == Role::Assistant { message.activity_end.unwrap_or(0) } else { 0 };
    let mut units = 0;
    let byte = message.text.char_indices().find_map(|(byte, c)| {
        let before = units;
        units += c.len_utf16();
        (before >= start).then_some(byte)
    });
    &message.text[byte.unwrap_or(message.text.len())..]
}

fn document(c: &SearchRecord) -> Document {
    let mut distinct = BTreeSet::new();
    let mut complete = true;
    for message in &c.messages {
        let normalized = normalize(visible(message));
        for word in words(&normalized) {
            if !distinct.contains(word) {
                distinct.insert(Box::<str>::from(word));
                if distinct.len() > WORD_LIMIT {
                    complete = false;
                    distinct.pop_last();
                }
            }
        }
    }
    Document {
        area: c.area,
        project_id: c.project_id.clone(),
        updated: c.updated_at,
        words: distinct.into_iter().collect::<Vec<_>>().join("\n").into_boxed_str(),
        complete,
        revision: 0,
        source: None,
    }
}

impl Index {
    fn insert(&mut self, id: String, doc: Document) {
        self.payload += doc.words.len();
        if let Some(old) = self.documents.insert(id, Arc::new(doc)) {
            self.payload -= old.words.len();
        }
        while self.payload > PAYLOAD_BUDGET {
            let id = self
                .documents
                .iter()
                .filter(|(_, doc)| !doc.words.is_empty())
                .min_by_key(|(_, doc)| doc.updated)
                .map(|(id, _)| id.clone())
                .unwrap();
            let old = &self.documents[&id];
            self.payload -= old.words.len();
            self.documents.insert(
                id,
                Arc::new(Document {
                    words: "".into(),
                    complete: false,
                    area: old.area,
                    project_id: old.project_id.clone(),
                    updated: old.updated,
                    revision: old.revision,
                    source: None,
                }),
            );
        }
    }
}

impl Search {
    /// Uses sidebar metadata, without building or retaining an index of prompts.
    pub fn prompt_history(&self, conversation_id: Option<&str>, area: Area, project_id: Option<&str>) -> Result<Vec<String>, &'static str> {
        self.prompt_history_cancellable(conversation_id, area, project_id, &AtomicBool::new(false))
    }

    pub fn prompt_history_cancellable(
        &self,
        conversation_id: Option<&str>,
        area: Area,
        project_id: Option<&str>,
        cancelled: &AtomicBool,
    ) -> Result<Vec<String>, &'static str> {
        let index = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !index.ready {
            drop(index);
            let candidates = crate::prompt_history::recent_files(&self.directory, conversation_id, cancelled)?;
            return crate::prompt_history::read(&self.directory, candidates, area, project_id, cancelled);
        }
        if index.failed {
            return Err("error.store.read");
        }
        let mut documents: Vec<_> = index
            .documents
            .iter()
            .filter(|(_, doc)| doc.area == area && (area != Area::Project || doc.project_id.as_deref() == project_id))
            .map(|(id, doc)| (id.clone(), doc.updated))
            .collect();
        drop(index);
        documents.sort_unstable_by(|(a, left), (b, right)| {
            (Some(a.as_str()) != conversation_id)
                .cmp(&(Some(b.as_str()) != conversation_id))
                .then_with(|| right.cmp(left))
                .then_with(|| a.cmp(b))
        });
        crate::prompt_history::read(&self.directory, documents.into_iter().map(|(id, _)| id), area, project_id, cancelled)
    }

    pub fn new(directory: PathBuf) -> Self {
        Self { directory, state: Arc::default(), wake: Arc::default() }
    }

    /// One engine-lifetime worker outside the engine lock, at the platform's background priority.
    pub fn start(&self) -> std::io::Result<std::sync::mpsc::Receiver<()>> {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).building = true;
        let search = self.clone();
        let (ready, built) = std::sync::mpsc::channel();
        let spawned = std::thread::Builder::new().name("conversation-index".into()).spawn(move || {
            #[cfg(any(windows, target_os = "macos"))]
            let priority = faber_winproc::background_thread();
            // Linux nice values belong to the calling thread, unlike the process-wide POSIX interpretation elsewhere.
            #[cfg(target_os = "linux")]
            let priority = rustix::process::nice(19);
            #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
            if priority.is_err() {
                search.state.lock().unwrap_or_else(|e| e.into_inner()).failed = true;
                return;
            }
            search.build();
            let _ = ready.send(());
            loop {
                let mut index = search.state.lock().unwrap_or_else(|e| e.into_inner());
                while index.pending.is_empty() && !index.stopped {
                    index = search.wake.wait(index).unwrap_or_else(|e| e.into_inner());
                }
                if index.stopped {
                    return;
                }
                let id = index.pending.pop_first().unwrap();
                let revision = index.documents[&id].revision;
                drop(index);
                let doc = crate::records::parse::<SearchRecord>(&search.directory, &id)
                    .ok()
                    .flatten()
                    .filter(|c| c.id == id && !c.temporary)
                    .map(|c| document(&c));
                let mut index = search.state.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(saved) = index.documents.get_mut(&id).filter(|d| d.revision == revision) {
                    match doc {
                        // Only the words come from the file: a newer save with the same ones may have told the rest meanwhile.
                        Some(Document { words, complete, .. }) => {
                            let doc = Document { words, complete, ..Document::clone(saved) };
                            index.insert(id, doc);
                        }
                        None => Arc::make_mut(saved).source = None,
                    }
                }
                search.wake.notify_all();
            }
        });
        if spawned.is_err() {
            self.state.lock().unwrap_or_else(|e| e.into_inner()).failed = true;
        }
        spawned.map(|_| built)
    }

    fn build(&self) {
        let Ok(files) = std::fs::read_dir(&self.directory) else {
            self.state.lock().unwrap_or_else(|e| e.into_inner()).failed = true;
            return;
        };
        for file in files.flatten().filter(|f| f.path().extension().is_some_and(|e| e == "json")) {
            if self.state.lock().unwrap_or_else(|e| e.into_inner()).stopped {
                return;
            }
            let path = file.path();
            let Some(id) = path.file_stem().and_then(|id| id.to_str()) else { continue };
            let Some(c) = crate::records::parse::<SearchRecord>(&self.directory, id).ok().flatten() else { continue };
            if c.temporary {
                continue;
            }
            let doc = document(&c);
            let mut index = self.state.lock().unwrap_or_else(|e| e.into_inner());
            // A save or removal during the scan always wins over the older record read from disk.
            if !index.touched.contains(&c.id) {
                index.insert(c.id, doc);
            }
        }
        let mut index = self.state.lock().unwrap_or_else(|e| e.into_inner());
        index.touched = HashSet::new();
        index.ready = true;
        index.building = false;
        self.wake.notify_all();
    }

    pub fn saved(&self, c: &Conversation) {
        self.saved_metadata(&c.id, c.area, c.project_id.clone(), c.updated_at, c.temporary, source(c));
    }

    /// The words are read again, by the worker, only when `source` changed.
    pub(crate) fn saved_metadata(&self, id: &str, area: Area, project_id: Option<String>, updated: u64, temporary: bool, source: u64) {
        if temporary {
            self.removed(id);
            return;
        }
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return;
        }
        let mut index = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !index.ready {
            index.touched.insert(id.to_string());
        }
        if let Some(known) = index.documents.get_mut(id).filter(|d| d.source == Some(source)) {
            let known = Arc::make_mut(known);
            (known.area, known.project_id, known.updated) = (area, project_id, updated);
            return;
        }
        index.revision += 1;
        let revision = index.revision;
        // Only metadata crosses the save path. Pending records remain searchable through the file fallback.
        let waiting = Document { area, project_id, updated, words: "".into(), complete: false, revision, source: Some(source) };
        if let Some(old) = index.documents.insert(id.to_string(), Arc::new(waiting)) {
            index.payload -= old.words.len();
        }
        index.pending.insert(id.to_string());
        self.wake.notify_one();
    }

    pub fn removed(&self, id: &str) {
        let mut index = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if !index.ready {
            index.touched.insert(id.to_string());
        }
        index.pending.remove(id);
        if let Some(old) = index.documents.remove(id) {
            index.payload -= old.words.len();
        }
    }

    pub fn stop(&self) {
        self.state.lock().unwrap_or_else(|e| e.into_inner()).stopped = true;
        self.wake.notify_all();
    }

    /// Called on a blocking worker, never on an async worker or under the engine lock. Only matching files are read,
    /// one at a time, for original spelling in snippets; that text is not held in the index.
    pub fn query(&self, query: &str, area: Area) -> Result<Results, &'static str> {
        self.query_cancellable(query, area, &AtomicBool::new(false))
    }

    pub fn query_cancellable(&self, query: &str, area: Area, cancelled: &AtomicBool) -> Result<Results, &'static str> {
        self.query_until(query, area, None, None, HIT_LIMIT, || cancelled.load(Ordering::Relaxed))
    }

    /// The conversations of one project (never Chat, never another project's) except `asking`, newest first, at most `limit`.
    /// Blocking, like `query`: it runs on a worker, never under the engine lock.
    pub fn query_project(&self, query: &str, project: &str, asking: &str, limit: usize) -> Result<Results, &'static str> {
        self.query_until(query, Area::Project, Some(project), Some(asking), limit, || false)
    }

    fn query_until(
        &self,
        query: &str,
        area: Area,
        project: Option<&str>,
        exclude: Option<&str>,
        limit: usize,
        mut cancelled: impl FnMut() -> bool,
    ) -> Result<Results, &'static str> {
        let normalized = normalize(&query.chars().take(256).collect::<String>());
        let words: Vec<String> = words(&normalized).map(str::to_string).collect();
        let index = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if index.failed {
            return Err("error.store.read");
        }
        let ready = index.ready;
        if words.is_empty() || limit == 0 {
            return Ok(Results { ready, hits: vec![] });
        }
        let mut docs: Vec<_> = index
            .documents
            .iter()
            .filter(|(id, doc)| {
                Some(id.as_str()) != exclude && doc.area == area && project.is_none_or(|p| doc.project_id.as_deref() == Some(p))
            })
            .map(|(id, doc)| (id.clone(), doc.clone()))
            .collect();
        drop(index);
        // Share immutable documents while scanning, so saving a reply never waits for a search.
        docs.sort_by(|(a, left), (b, right)| right.updated.cmp(&left.updated).then_with(|| a.cmp(b)));
        let mut hits = Vec::new();
        for (id, doc) in docs {
            if cancelled() {
                break;
            }
            if doc.complete && !words.iter().all(|word| has_prefix(&doc.words, word)) {
                continue;
            }
            // Use the same id validation as the store before forming a file path.
            if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                continue;
            }
            let Some(c) = crate::records::parse::<SearchRecord>(&self.directory, &id).ok().flatten() else {
                continue;
            };
            if c.temporary || c.id != id || c.area != area || project.is_some_and(|p| c.project_id.as_deref() != Some(p)) {
                continue;
            }
            // An agent's own search never carries what a model on this PC answers to a subscription; the person's does.
            if project.is_some() && c.messages.iter().rev().find_map(|m| m.vendor) == Some(Vendor::Local) {
                continue;
            }
            // A conversation another agent started opens with that agent's brief, which is not the person's own words.
            let brief = c.started_by.as_ref().and_then(|_| c.messages.iter().position(|m| m.role == Role::User));
            for (message_index, message) in c.messages.iter().enumerate() {
                let Some((snippet, highlights)) = snippet(visible(message), &words) else { continue };
                let (updated_at, archived) = (c.updated_at, c.archived_at.is_some());
                let by_person = message.role == Role::User && Some(message_index) != brief;
                hits.push(Hit {
                    conversation_id: id,
                    area,
                    title: c.title,
                    message_index,
                    snippet,
                    highlights,
                    updated_at,
                    archived,
                    by_person,
                });
                break;
            }
            if hits.len() == limit {
                break;
            }
        }
        Ok(Results { ready, hits })
    }
}

fn snippet(text: &str, words: &[String]) -> Option<(String, Vec<Highlight>)> {
    let normalized = normalize(text);
    let mut first = usize::MAX;
    for word in words {
        first = first.min(word_spans(&normalized).find(|(_, token)| token.starts_with(word))?.0);
    }
    let mut normalized_byte = 0;
    let first_byte = text.char_indices().find_map(|(byte, c)| {
        normalized_byte += c.to_lowercase().filter_map(fold).map(char::len_utf8).sum::<usize>();
        (normalized_byte > first).then_some(byte)
    })?;
    let byte_start = text[..first_byte].char_indices().rev().nth(35).map_or(0, |(byte, _)| byte);
    let byte_end = text[byte_start..].char_indices().nth(80).map_or(text.len(), |(byte, _)| byte_start + byte);
    // Only the snippet's small window needs an offset map, even for an enormous answer.
    let mut offsets = Vec::new();
    let mut normalized_byte = text[..byte_start].chars().flat_map(char::to_lowercase).filter_map(fold).map(char::len_utf8).sum::<usize>();
    for (byte, c) in text[byte_start..byte_end].char_indices() {
        for folded in c.to_lowercase().filter_map(fold) {
            offsets.push((normalized_byte, byte_start + byte));
            normalized_byte += folded.len_utf8();
        }
    }
    offsets.push((normalized_byte, byte_end));
    let prefix = if byte_start > 0 { "…" } else { "" };
    let prefix_units = usize::from(byte_start > 0);
    let suffix = if byte_end < text.len() { "…" } else { "" };
    let snippet = format!("{prefix}{}{suffix}", &text[byte_start..byte_end]);
    let mut ranges = Vec::new();
    for word in words {
        for (a, _) in word_spans(&normalized).filter(|(_, token)| token.starts_with(word)) {
            let b = a + word.len();
            let Some(from) = offsets.binary_search_by_key(&a, |(n, _)| *n).ok().map(|i| offsets[i].1) else { continue };
            let to = offsets.binary_search_by_key(&b, |(n, _)| *n).ok().map_or(byte_end, |i| offsets[i].1);
            if from >= byte_start && from < byte_end {
                ranges.push((
                    prefix_units + text[byte_start..from].encode_utf16().count(),
                    prefix_units + text[byte_start..to.min(byte_end)].encode_utf16().count(),
                ));
            }
        }
    }
    ranges.sort_unstable();
    let mut highlights: Vec<Highlight> = Vec::new();
    for (start, end) in ranges {
        if let Some(last) = highlights.last_mut().filter(|last| last.end >= start) {
            last.end = last.end.max(end);
        } else {
            highlights.push(Highlight { start, end });
        }
    }
    Some((snippet, highlights))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Message, Wake};
    use crate::store::Store;
    use serde_json::json;

    fn conversation(id: &str, texts: &[&str]) -> Conversation {
        serde_json::from_value(json!({
            "id": id, "title": "A title", "area": "chat", "createdAt": 1, "updatedAt": 1,
            "messages": texts.iter().enumerate().map(|(i, text)| Message::new(i.to_string(), Role::User, (*text).into(), 1)).collect::<Vec<_>>()
        })).unwrap()
    }

    fn indexed(c: &Conversation) -> Document {
        document(&serde_json::from_value(serde_json::to_value(c).unwrap()).unwrap())
    }

    #[test]
    fn temporary_conversations_do_not_enter_search_or_history() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut private = conversation("private", &["secretword"]);
        private.temporary = true;
        store.save_checked(&private).unwrap();
        store.save_checked(&conversation("ordinary", &["publicword"])).unwrap();
        assert!(store.search().query("secretword", Area::Chat).unwrap().hits.is_empty());
        assert_eq!(store.search().query("publicword", Area::Chat).unwrap().hits.len(), 1);
        assert_eq!(store.search().prompt_history(Some("private"), Area::Chat, None).unwrap(), ["publicword"]);
        let rebuilt = Search::new(dir.path().join("conversations"));
        rebuilt.build();
        assert!(rebuilt.query("secretword", Area::Chat).unwrap().hits.is_empty());
        assert_eq!(rebuilt.query("publicword", Area::Chat).unwrap().hits.len(), 1);
        assert_eq!(rebuilt.prompt_history(Some("private"), Area::Chat, None).unwrap(), ["publicword"]);
        assert!(!rebuilt.state.lock().unwrap().documents.contains_key("private"));
        // A record that used to be ordinary must also lose its already indexed words.
        private.temporary = false;
        store.save_checked(&private).unwrap();
        rebuilt.saved(&private);
        assert_eq!(rebuilt.query("secretword", Area::Chat).unwrap().hits.len(), 1);
        private.temporary = true;
        store.save_checked(&private).unwrap();
        assert!(rebuilt.query("secretword", Area::Chat).unwrap().hits.is_empty(), "stale candidates cannot expose temporary text");
        rebuilt.saved(&private);
        assert!(!rebuilt.state.lock().unwrap().documents.contains_key("private"));
        assert_eq!(rebuilt.query("publicword", Area::Chat).unwrap().hits.len(), 1);
    }

    #[test]
    fn prompt_history_cold_read_never_waits_for_the_sidebar_index() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.save(&conversation("saved", &["available before indexing"]));
        let search = Search::new(dir.path().join("conversations"));
        // Freeze initialization: no worker can ever make this index ready.
        search.state.lock().unwrap().building = true;
        let cancelled = Arc::new(AtomicBool::new(false));
        let timeout = cancelled.clone();
        let (finished, receive) = std::sync::mpsc::channel();
        let watchdog = std::thread::spawn(move || {
            if receive.recv_timeout(std::time::Duration::from_secs(2)).is_err() {
                timeout.store(true, Ordering::Relaxed);
            }
        });
        let history = search.prompt_history_cancellable(None, Area::Chat, None, &cancelled).unwrap();
        let _ = finished.send(());
        watchdog.join().unwrap();
        assert_eq!(history, ["available before indexing"], "first Up cannot depend on the sidebar worker finishing");
        assert!(!search.query("", Area::Chat).unwrap().ready);
    }

    #[test]
    fn search_only_indexes_the_person_and_final_answer_and_folds_accents() {
        let mut message = Message::new("answer".into(), Role::Assistant, "🦀 narration. CAFÉ com açúcar".into(), 1);
        message.status = Some(Status::Done);
        message.activity_end = Some("🦀 narration. ".encode_utf16().count());
        let decode = |message: &Message| -> SearchMessage { serde_json::from_value(serde_json::to_value(message).unwrap()).unwrap() };
        let saved = decode(&message);
        assert_eq!(normalize(visible(&saved)), "cafe com acucar");
        let (snippet, highlights) = snippet(visible(&saved), &["cafe".into(), "acucar".into()]).unwrap();
        assert_eq!(snippet, "CAFÉ com açúcar");
        assert_eq!(highlights.iter().map(|h| (h.start, h.end)).collect::<Vec<_>>(), [(0, 4), (9, 15)]);
        message.status = Some(Status::Streaming);
        assert_eq!(visible(&decode(&message)), "");
        message.finished_at = Some(2);
        assert!(!visible(&decode(&message)).is_empty());
        message.wake = Some(Wake::of("wake.keepGoing"));
        assert_eq!(visible(&decode(&message)), "");
        assert_eq!(normalize("AÇÃO ÜBER déjà"), "acao uber deja");
    }

    #[test]
    fn search_snippets_are_bounded_unicode_safe_and_mark_the_first_word_anywhere() {
        let text = format!("{}🦀 Café cafe\u{301} CAFÉ {}", "before ".repeat(20), "after ".repeat(20));
        let (snippet, highlights) = snippet(&text, &["cafe".into()]).unwrap();
        assert!(snippet.chars().count() <= 82);
        let units: Vec<_> = snippet.encode_utf16().collect();
        assert_eq!(highlights.len(), 3);
        for h in highlights {
            assert_eq!(normalize(&String::from_utf16(&units[h.start..h.end]).unwrap()).trim(), "cafe");
        }
        assert!(snippet.starts_with('…') && snippet.ends_with('…'));
        assert!(super::snippet("one word", &["one".into(), "absent".into()]).is_none());
    }

    #[test]
    fn search_requires_all_prefixes_in_one_message_and_returns_thirty_conversations_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.save(&conversation("split", &["café", "words"]));
        assert!(store.search().query("cafe words", Area::Chat).unwrap().hits.is_empty());
        store.save(&conversation("prefix", &["decafewords", "CAFÉ, wordsmith", "café words"]));
        let result = store.search().query("CAFE,word", Area::Chat).unwrap();
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].message_index, 1);
        assert_eq!(result.hits[0].snippet, "CAFÉ, wordsmith");
        assert!(store.search().query("afe", Area::Chat).unwrap().hits.is_empty());
        assert!(store.search().query("cafe", Area::Project).unwrap().hits.is_empty());
        for i in 0..60 {
            let mut c = conversation(&format!("many-{i}"), &["needle"; 2]);
            c.updated_at = i;
            store.save(&c);
            if i >= 50 {
                // Stale candidates must not use up the hit budget.
                std::fs::write(
                    dir.path().join(format!("conversations/{}.json", c.id)),
                    serde_json::to_vec(&conversation(&c.id, &["edited"])).unwrap(),
                )
                .unwrap();
            }
        }
        let result = store.search().query("needle", Area::Chat).unwrap();
        assert_eq!(result.hits.len(), HIT_LIMIT);
        assert_eq!(result.hits[0].conversation_id, "many-49");
        assert_eq!(result.hits[29].conversation_id, "many-20");
        assert!(result.hits.iter().all(|h| h.message_index == 0));
        assert!(store.search().query("  ", Area::Chat).unwrap().hits.is_empty());
    }

    #[test]
    fn search_words_are_sorted_unique_bounded_and_binary_prefixes_match_a_linear_scan() {
        let text = format!("Café café,99 a {} {} end", "b".repeat(32), "c".repeat(33));
        let doc = indexed(&conversation("words", &[&text]));
        assert_eq!(&*doc.words, format!("99\n{}\ncafe\nend", "b".repeat(32)));
        let vocabulary = ["12", "abc", "abcd", "az", "cafe", "café", "end", "über", "世界", "世界中", "中文"];
        let sorted = vocabulary.join("\n");
        for token in vocabulary.into_iter().chain(["", "00", "bb", "z", "é", "文", "𐀀"]) {
            for end in token.char_indices().map(|(at, _)| at).chain(std::iter::once(token.len())) {
                let prefix = &token[..end];
                assert_eq!(has_prefix(&sorted, prefix), vocabulary.iter().any(|word| word.starts_with(prefix)), "{prefix}");
            }
        }
        assert!(!has_prefix("", "abc"));
        let all: Vec<_> = (0..WORD_LIMIT + 10).map(|i| format!("word{i:05}")).collect();
        let forward = indexed(&conversation("limit", &[&all.join(" ")]));
        let backward = indexed(&conversation("limit", &[&all.into_iter().rev().collect::<Vec<_>>().join(" ")]));
        assert_eq!(forward.words, backward.words, "the safety net never depends on recency");
        assert_eq!(words(&forward.words).count(), WORD_LIMIT);
    }

    #[test]
    fn search_saves_and_removals_during_startup_win_over_the_scan() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.save(&conversation("updated", &["old"]));
        store.save(&conversation("removed", &["old"]));
        let search = Search::new(dir.path().join("conversations"));
        store.save(&conversation("updated", &["new"]));
        search.saved(&conversation("updated", &["new"]));
        search.removed("removed");
        search.build();
        let index = search.state.lock().unwrap();
        assert!(index.ready && index.touched.is_empty());
        assert!(!index.documents.contains_key("removed"));
        assert!(!index.documents["updated"].complete);
        drop(index);
        assert_eq!(search.query("new", Area::Chat).unwrap().hits.len(), 1);
        assert!(search.query("old", Area::Chat).unwrap().hits.is_empty());
    }

    #[test]
    fn search_save_only_queues_metadata_and_coalesces_without_scanning_under_the_engine_lock() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let search = store.search();
        let c = conversation("large", &[&"many words ".repeat(100_000)]);
        for _ in 0..10 {
            search.saved(&c);
        }
        let index = search.state.lock().unwrap();
        assert_eq!(index.pending.len(), 1);
        assert_eq!(index.payload, 0);
        assert!(index.documents["large"].words.is_empty(), "saving must never fold message text");
        drop(index);
        store.save(&conversation("large", &["latest"]));
        search.start().unwrap().recv().unwrap();
        let mut index = search.state.lock().unwrap();
        while !index.documents["large"].complete {
            let (next, timeout) = search.wake.wait_timeout(index, std::time::Duration::from_secs(10)).unwrap();
            assert!(!timeout.timed_out(), "background worker did not update the saved conversation");
            index = next;
        }
        assert_eq!(&*index.documents["large"].words, "latest");
        drop(index);
        store.save(&conversation("large", &["afterstartup"]));
        let mut index = search.state.lock().unwrap();
        while !index.documents["large"].complete {
            let (next, timeout) = search.wake.wait_timeout(index, std::time::Duration::from_secs(10)).unwrap();
            assert!(!timeout.timed_out(), "the worker must continue accepting saves after startup");
            index = next;
        }
        assert_eq!(&*index.documents["large"].words, "afterstartup");
        drop(index);
        drop(store);
        assert!(search.state.lock().unwrap().stopped, "the worker must stop with its store");
    }

    /// The index once `done` says the worker did what the test waits for.
    fn index_when(search: &Search, done: impl Fn(&Index) -> bool) -> std::sync::MutexGuard<'_, Index> {
        let index = search.state.lock().unwrap();
        let (index, timeout) = search.wake.wait_timeout_while(index, std::time::Duration::from_secs(10), |index| !done(index)).unwrap();
        assert!(!timeout.timed_out(), "the worker did not get there");
        index
    }

    #[test]
    fn a_running_reply_is_saved_without_reading_the_conversation_again_and_its_end_is_found() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let search = store.search();
        let read = |index: &Index| index.documents["work"].complete;
        let mut c = conversation("work", &["the question"]);
        let mut reply = Message::new("reply".into(), Role::Assistant, "starting".into(), 1);
        reply.status = Some(Status::Streaming);
        c.messages.push(reply);
        search.start().unwrap().recv().unwrap();
        store.save(&c);
        let first = index_when(&search, read).documents["work"].revision;
        for n in 2..6 {
            c.messages[1].text.push_str(" halfway");
            c.updated_at = n;
            store.save(&c);
            let index = index_when(&search, read);
            let doc = &index.documents["work"];
            assert_eq!((doc.revision, doc.updated), (first, n), "a save of a running reply made the worker read it all again");
        }
        let found = |word: &str| search.query(word, Area::Chat).unwrap().hits.len();
        assert_eq!((found("question"), found("halfway")), (1, 0));
        // What the person says meanwhile is found, and so is the reply once it ends.
        c.messages.push(Message::new("2".into(), Role::User, "an interruption".into(), 1));
        store.save(&c);
        assert!(index_when(&search, read).documents["work"].words.contains("interruption"));
        c.messages[1].status = Some(Status::Done);
        store.save(&c);
        assert!(index_when(&search, read).documents["work"].words.contains("halfway"));
        assert_eq!((found("interruption"), found("halfway")), (1, 1));
    }

    #[test]
    fn a_conversation_the_worker_could_not_read_is_read_at_the_next_save_though_it_says_the_same() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let search = store.search();
        let c = conversation("busy", &["needle"]);
        search.start().unwrap().recv().unwrap();
        search.saved(&c);
        drop(index_when(&search, |index| index.documents["busy"].source.is_none()));
        store.save(&c);
        assert_eq!(&*index_when(&search, |index| index.documents["busy"].complete).documents["busy"].words, "needle");
    }

    #[test]
    fn search_total_budget_evicts_oldest_words_without_losing_coverage() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        for i in 0..28 {
            let text = (0..WORD_LIMIT).map(|word| format!("word{i:08}{word:020}")).collect::<Vec<_>>().join(" ");
            let mut c = conversation(&format!("diverse-{i}"), &[&text]);
            c.updated_at = i;
            std::fs::write(dir.path().join(format!("conversations/{}.json", c.id)), serde_json::to_vec(&c).unwrap()).unwrap();
        }
        let search = store.search();
        search.build();
        let index = search.state.lock().unwrap();
        assert!(index.payload <= PAYLOAD_BUDGET);
        assert!(!index.documents["diverse-0"].complete);
        assert!(index.documents["diverse-27"].complete);
        println!(
            "SEARCH BUDGET: {} B retained from {} B diverse word payload; oldest fallback searchable",
            index.payload,
            28 * (WORD_LIMIT * 33 - 1)
        );
        drop(index);
        assert_eq!(search.query("word00000000", Area::Chat).unwrap().hits[0].conversation_id, "diverse-0");
        let overflow = (0..WORD_LIMIT + 10).map(|i| format!("token{i:05}")).collect::<Vec<_>>().join(" ");
        store.save(&conversation("overflow", &[&overflow]));
        search.build();
        assert_eq!(search.query("token20009", Area::Chat).unwrap().hits[0].conversation_id, "overflow");
    }

    fn in_project(id: &str, project: Option<&str>, area: Area, text: &str, updated: u64) -> Conversation {
        let mut c = conversation(id, &[text]);
        (c.area, c.project_id, c.updated_at) = (area, project.map(String::from), updated);
        c
    }

    #[test]
    fn a_project_search_sees_only_that_projects_other_conversations_newest_first_up_to_its_limit() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.save(&in_project("asking", Some("a"), Area::Project, "zebra now", 9));
        for i in 0..4 {
            store.save(&in_project(&format!("mine-{i}"), Some("a"), Area::Project, "A zebra here", 1 + i));
        }
        let mut gone = in_project("archived", Some("a"), Area::Project, "zebra long ago", 0);
        gone.archived_at = Some(5);
        store.save(&gone);
        store.save(&in_project("theirs", Some("b"), Area::Project, "zebra elsewhere", 7));
        store.save(&in_project("chat", None, Area::Chat, "zebra chatter", 8));
        store.save(&in_project("loose", None, Area::Project, "zebra without a project", 8));
        let mut here = in_project("here", Some("a"), Area::Project, "zebra on this PC", 9);
        here.messages.push(Message { vendor: Some(Vendor::Local), ..Message::new("reply".into(), Role::Assistant, "Done".into(), 2) });
        store.save(&here);

        let ids = |found: Results| found.hits.into_iter().map(|h| h.conversation_id).collect::<Vec<_>>();
        let search = store.search();
        assert_eq!(ids(search.query_project("zebra", "a", "asking", 10).unwrap()), ["mine-3", "mine-2", "mine-1", "mine-0", "archived"]);
        assert_eq!(ids(search.query_project("zebra", "a", "asking", 2).unwrap()), ["mine-3", "mine-2"], "the limit counts the answer");
        assert!(ids(search.query_project("zebra", "a", "asking", 0).unwrap()).is_empty());
        assert_eq!(ids(search.query_project("zebra", "b", "asking", 10).unwrap()), ["theirs"]);
        assert!(ids(search.query_project("zebra", "none", "asking", 10).unwrap()).is_empty());
        let found = search.query_project("zebra", "a", "asking", 10).unwrap();
        let last = found.hits.last().unwrap();
        assert_eq!((last.archived, last.by_person, last.updated_at), (true, true, 0));
        assert!(!found.hits[0].archived);
        // The sidebar's own search still sees every project's conversations of its area, and its payload has no new field.
        assert_eq!(search.query("zebra", Area::Project).unwrap().hits.len(), 9);
        let keys: BTreeSet<_> = serde_json::to_value(&found.hits[0]).unwrap().as_object().unwrap().keys().cloned().collect();
        assert_eq!(
            keys.iter().map(String::as_str).collect::<Vec<_>>(),
            ["area", "conversationId", "highlights", "messageIndex", "snippet", "title"]
        );
    }

    #[test]
    fn a_hit_says_whether_the_matching_message_is_the_persons_or_the_answer() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut c = in_project("talk", Some("a"), Area::Project, "a question", 1);
        let mut answer = Message::new("1".into(), Role::Assistant, "the zebra answer".into(), 1);
        answer.status = Some(Status::Done);
        answer.tools = Some(
            serde_json::from_value(json!([{
                "id":"tool", "name":"command", "input":{}, "output":"zebra with toolonly"
            }]))
            .unwrap(),
        );
        c.messages.push(answer);
        store.save(&c);
        let search = store.search();
        assert!(search.query_project("toolonly", "a", "", 5).unwrap().hits.is_empty());
        let hit = search.query_project("zebra", "a", "", 5).unwrap().hits.remove(0);
        assert_eq!((hit.message_index, hit.by_person), (1, false));
    }

    #[test]
    fn the_brief_that_opens_a_conversation_another_agent_started_is_not_the_persons_own_words() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut started = in_project("started", Some("a"), Area::Project, "zebra brief", 2);
        started.started_by = Some("parent".into());
        store.save(&started);
        let mut own = in_project("own", Some("a"), Area::Project, "zebra question", 1);
        own.messages.push(Message::new("1".into(), Role::User, "a later zebra".into(), 1));
        store.save(&own);
        let mut later = in_project("later", Some("a"), Area::Project, "the brief", 3);
        later.started_by = Some("parent".into());
        later.messages.push(Message::new("1".into(), Role::User, "then a zebra".into(), 1));
        store.save(&later);
        let hits = store.search().query_project("zebra", "a", "", 5).unwrap().hits;
        let by = |id: &str| hits.iter().find(|h| h.conversation_id == id).unwrap().by_person;
        assert_eq!((by("started"), by("own")), (false, true));
        assert!(by("later"), "only the first user message of such a conversation is the brief");
    }

    #[test]
    fn a_tools_output_and_the_thinking_are_never_searched_or_returned() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut c = in_project("work", Some("a"), Area::Project, "a question", 1);
        let mut answer = Message::new("1".into(), Role::Assistant, "The visible answer.".into(), 1);
        answer.status = Some(Status::Done);
        answer.thinking = Some("secret quokka reasoning".into());
        answer.tools = serde_json::from_value(
            json!([{ "id": "t", "name": "Bash", "input": { "command": "echo quokka" }, "output": "quokka output" }]),
        )
        .unwrap();
        c.messages.push(answer);
        store.save(&c);
        assert!(store.search().query_project("quokka", "a", "", 5).unwrap().hits.is_empty());
        assert_eq!(store.search().query_project("visible", "a", "", 5).unwrap().hits[0].message_index, 1);
    }

    #[test]
    fn notes_match_the_way_messages_do() {
        assert!(matches("Ação: usar o Postgres", "acao POSTG"));
        assert!(!matches("Ação: usar o Postgres", "acao mysql") && !matches("Postgres", "stgres") && !matches("Postgres", " "));
    }

    #[test]
    fn search_cancelled_scan_stops_before_opening_the_next_file() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        store.save(&conversation("cancelled", &["needle"]));
        let cancelled = AtomicBool::new(true);
        assert!(store.search().query_cancellable("needle", Area::Chat, &cancelled).unwrap().hits.is_empty());
        cancelled.store(false, Ordering::Relaxed);
        assert_eq!(store.search().query_cancellable("needle", Area::Chat, &cancelled).unwrap().hits.len(), 1);
        store.save(&conversation("next", &["needle"]));
        let mut files = 0;
        let result = store
            .search()
            .query_until("needle", Area::Chat, None, None, HIT_LIMIT, || {
                files += 1;
                files > 1
            })
            .unwrap();
        assert_eq!(files, 2, "cancellation is checked again before the next file");
        assert_eq!(result.hits.len(), 1, "a superseded scan must stop after its current file");
    }

    #[test]
    #[ignore = "isolated startup memory and processor measurement; run with --ignored --nocapture --test-threads=1"]
    fn search_index_startup_cost_for_one_thousand_messages() {
        measure(100, 10, false);
    }

    #[test]
    #[ignore = "isolated long-conversation measurement"]
    fn search_index_startup_cost_for_long_conversations() {
        measure(20, 200, false);
    }

    #[test]
    #[ignore = "isolated 1000-conversation search measurement"]
    fn search_index_startup_cost_for_one_thousand_conversations() {
        measure(1000, 1, false);
    }

    #[test]
    #[ignore = "isolated diverse-vocabulary budget measurement"]
    fn search_index_startup_cost_for_diverse_vocabularies() {
        measure(1000, 1, true);
    }

    fn measure(conversations: usize, messages: usize, diverse: bool) {
        use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let text = "Searchable final answer with café and words. ".repeat(96);
        for i in 0..conversations {
            let diverse_text =
                if diverse { (0..1000).map(|word| format!("word{i:08}{word:020}")).collect::<Vec<_>>().join(" ") } else { text.clone() };
            let mut c = conversation(&format!("conversation-{i}"), &vec![diverse_text.as_str(); messages]);
            c.updated_at = i as u64;
            // Write fixtures directly, so the measurement starts with an empty index.
            std::fs::write(dir.path().join(format!("conversations/{}.json", c.id)), serde_json::to_vec(&c).unwrap()).unwrap();
        }
        let pid = Pid::from_u32(std::process::id());
        let mut system = System::new();
        let refresh = ProcessRefreshKind::nothing().with_memory().with_cpu();
        system.refresh_processes_specifics(ProcessesToUpdate::Some(&[pid]), true, refresh);
        let before = system.process(pid).unwrap();
        let (memory_before, cpu_before) = (before.memory(), before.accumulated_cpu_time());
        let started = std::time::Instant::now();
        store.search().start().unwrap().recv().unwrap();
        let elapsed = started.elapsed();
        system.refresh_processes_specifics(ProcessesToUpdate::Some(&[pid]), true, refresh);
        let after = system.process(pid).unwrap();
        let search = store.search();
        let index = search.state.lock().unwrap();
        let text_bytes: usize = index.documents.values().map(|d| d.words.len()).sum();
        let containers = index.documents.len() * std::mem::size_of::<Box<str>>();
        let vector_bytes: usize = index
            .documents
            .values()
            .map(|d| {
                std::mem::size_of::<Vec<Box<str>>>()
                    + words(&d.words).map(|word| word.len() + std::mem::size_of::<Box<str>>()).sum::<usize>()
            })
            .sum();
        let document_bytes = index.documents.len() * std::mem::size_of::<Document>();
        assert!(index.ready && !index.failed);
        assert_eq!(index.documents.len(), conversations);
        assert!(text_bytes + containers < vector_bytes);
        assert!(text_bytes <= PAYLOAD_BUDGET);
        if !diverse {
            assert!(text_bytes + document_bytes <= 1_500_000);
        }
        println!(
            "SEARCH COST: {} messages / {conversations} conversations; joined word payload {text_bytes} B; Box<str> storage {} B vs Vec<Box<str>> {vector_bytes} B; document structs {document_bytes} B; resident before {memory_before} B, after {} B, delta {} B; startup wall {:.2} ms, process CPU {} ms",
            conversations * messages,
            text_bytes + containers,
            after.memory(),
            after.memory().saturating_sub(memory_before),
            elapsed.as_secs_f64() * 1000.0,
            after.accumulated_cpu_time().saturating_sub(cpu_before)
        );
        drop(index);
        let query_started = std::time::Instant::now();
        let results = search.query(if diverse { "word" } else { "cafe words" }, Area::Chat).unwrap();
        println!("SEARCH QUERY: {} hits; {:.2} ms", results.hits.len(), query_started.elapsed().as_secs_f64() * 1000.0);
        assert!(!results.hits.is_empty());
        if diverse {
            assert!(!search.state.lock().unwrap().documents["conversation-0"].complete);
            let started = std::time::Instant::now();
            let fallback = search.query("word00000000", Area::Chat).unwrap();
            assert_eq!(fallback.hits[0].conversation_id, "conversation-0");
            println!("SEARCH FALLBACK: oldest evicted conversation found; {:.2} ms", started.elapsed().as_secs_f64() * 1000.0);
        }
        assert!(after.memory() < 400 * 1024 * 1024, "the index measurement alone exceeds R125");
    }
}
