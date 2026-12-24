//! Plain JSON files in the app's data folder: readable by people and by any future tool.
//! Writes go to a temp file first, so a crash never leaves a half-written conversation.
//!
//! Every write that can carry authority or spending (projects with their grants, the quota ledger, mission records)
//! returns a [`Fault`] the screen can translate. Their checked readers tell a missing file from a damaged one: only the
//! former is empty, and a damaged safety file is never read as no data.

use crate::ledger::Ledger;
use crate::model::{BranchOf, Conversation, Project, Role, Settings, Summary};
use crate::project_memory::{AdoptedKind, KeptDecision, LearningKind, LearningRecords};
use crate::recents::Recents;
use crate::records;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Weak};

mod settings_trust;
mod usage_history;
use std::time::SystemTime;

/// Keep typed deserialization, including duplicate-field rejection, while reading the removed setting.
#[derive(Default, Deserialize)]
struct SettingsFile {
    #[serde(flatten)]
    settings: Settings,
    verbosity: Option<LegacyVerbosity>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum LegacyVerbosity {
    Default,
    Low,
    Medium,
    High,
}

/// Why a file could not be saved or read, as a key the screen translates. A directory-sync failure may follow replacement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    /// The disk or the user's quota is full.
    DiskFull,
    /// Any other failure to write or replace the file.
    Write,
    /// The file exists but could not be read.
    Read,
    /// The file was read but is not what it should be.
    Corrupt,
}

impl Fault {
    pub fn key(self) -> &'static str {
        match self {
            Fault::DiskFull => "error.store.full",
            Fault::Write => "error.store.write",
            Fault::Read => "error.store.read",
            Fault::Corrupt => "error.store.corrupt",
        }
    }

    /// The fault of a failed write or folder creation.
    pub fn of_write(e: &io::Error) -> Fault {
        match e.kind() {
            io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => Fault::DiskFull,
            _ => Fault::Write,
        }
    }
}

/// The file operations durable publication needs. Tests swap in one that fails like a full disk.
pub trait Disk: Send + Sync {
    /// Creates or truncates `path`, writes all of `bytes` and flushes them to the disk.
    fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()>;
    /// Moves `from` over `to`, replacing it.
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()>;
    /// Flushes directory entries after renames, before another file can depend on them.
    fn flush(&self, path: &Path) -> io::Result<()> {
        #[cfg(unix)]
        fs::File::open(path)?.sync_all()?;
        // Windows cannot open directories for sync; Disk::write syncs each file before its rename.
        #[cfg(not(unix))]
        let _ = path;
        Ok(())
    }
}

/// The computer's own disk.
pub struct RealDisk;

impl Disk for RealDisk {
    fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        let mut file = fs::File::create(path)?;
        file.write_all(bytes)?;
        file.sync_all()
    }

    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        fs::rename(from, to)
    }
}

/// Writes and syncs `bytes` beside `path`, renames the result over it and syncs its parent directory on Unix.
/// On failure the temp file is removed; a directory-sync failure may leave the new file published without durability.
pub fn replace(disk: &dyn Disk, path: &Path, bytes: &[u8]) -> Result<(), Fault> {
    replace_with(disk, path, bytes, true)
}

/// [`replace`], where `patient` false does not wait for a busy rename: the caller already knows this file keeps failing.
pub fn replace_with(disk: &dyn Disk, path: &Path, bytes: &[u8], patient: bool) -> Result<(), Fault> {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".tmp");
    let tmp = path.with_file_name(name);
    // Windows lets an antivirus or indexer hold a file it has just seen for a few ms: a busy rename tries again before it
    // counts as a failed save.
    let rename = || if patient { retry_busy(|| disk.rename(&tmp, path)) } else { disk.rename(&tmp, path) };
    let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or_else(|| Path::new("."));
    disk.write(&tmp, bytes).and_then(|()| rename()).and_then(|()| disk.flush(parent)).map_err(|e| {
        drop(fs::remove_file(&tmp));
        Fault::of_write(&e)
    })
}

/// Reads a JSON file: `None` when it does not exist, a [`Fault`] when it cannot be read or does not parse.
pub fn read_checked<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, Fault> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) if e.kind() == io::ErrorKind::InvalidData => return Err(Fault::Corrupt),
        Err(_) => return Err(Fault::Read),
    };
    serde_json::from_str(&text).map(Some).map_err(|_| Fault::Corrupt)
}

fn read<T: DeserializeOwned>(path: &Path) -> Option<T> {
    read_checked(path).ok().flatten()
}

// Drivers have no Store handle; weak roots protect every live Store without retaining one after it closes.
static DATA_ROOTS: Mutex<Vec<Weak<PathBuf>>> = Mutex::new(Vec::new());
static EXTERNAL_DATA_ROOTS: Mutex<Vec<Weak<PathBuf>>> = Mutex::new(Vec::new());

/// One project's skills that may load: folder name, then the hashes it may load with.
pub type SkillRecords = BTreeMap<String, Vec<String>>;
/// How many versions of one skill stay approved: the current one and the ones older copies of the project still hold.
const SKILL_HASHES: usize = 16;

pub struct Store {
    _data_root: Arc<PathBuf>,
    pub transcripts: crate::transcript::TranscriptStore,
    conversations: PathBuf,
    /// The side chat of each conversation (R250), a file of its own beside it, so the conversation and its search never read it.
    side_chats: PathBuf,
    creative_reviews: PathBuf,
    search: crate::search::Search,
    projects: PathBuf,
    chat_groups: PathBuf,
    settings: PathBuf,
    recents: PathBuf,
    decisions_kept: PathBuf,
    learning_kept: PathBuf,
    skills_kept: PathBuf,
    lessons: PathBuf,
    rules_sources: PathBuf,
    adoptions: PathBuf,
    budget: PathBuf,
    auto_learned: PathBuf,
    tool_checks: PathBuf,
    cache_health: PathBuf,
    disk: Arc<dyn Disk>,
    budget_owner: Mutex<Option<fs::File>>,
    owner_required: bool,
    /// The grants epoch started when the settings could not be read. It lives here, in memory, and is the epoch in force
    /// until a save writes it: a read that works again later never brings the epoch on disk back.
    recovery_epoch: std::sync::Mutex<Option<String>>,
    /// The sidebar row of each conversation file, kept by the file's length and time, so a list reads only the files that
    /// changed. Reading one decodes the whole conversation to take a few fields: 202 MB and 420 ms for 32 real ones
    /// (2026-10-27), twice a turn. Every save writes a new file and renames it into place, so a changed file has a new
    /// time; only a program that rewrites one in place with its old length and time would go unseen until the next save.
    summaries: Mutex<HashMap<PathBuf, (Stamp, IndexedSummary)>>,
    /// The rows above kept on disk (`conversation-list.json`), so a start lists the conversations from one small file and
    /// reads only the conversation files that changed since: with 257 MB of conversations the first list took 1.1 s, and
    /// 7.6 s from a cold disk (2026-11-04).
    kept_list: KeptList,
    /// Failed reads, and whether the person dismissed this exact file for this app run.
    unreadable: Mutex<HashMap<PathBuf, (Stamp, bool)>>,
    /// How many times a conversation record was written, so a test can tell one write from a hundred.
    writes: std::sync::atomic::AtomicU64,
    group_move: Mutex<()>,
    // Entries, including deletion tombstones, stay for the session: their number is bounded by IDs touched in it.
    snapshot_writes: Mutex<HashMap<String, Arc<SnapshotWrites>>>,
    /// The project ids in the sidebar's order (`project_order`), dropped by every `save_projects`.
    project_order: Mutex<Option<Vec<String>>>,
}

/// A conversation as it was at one moment, to write later. Taking it copies no message, so it is taken under the engine's
/// lock; turning it into bytes and writing them happen away from the lock.
pub struct Snapshot(Conversation);

#[derive(Default)]
struct SnapshotWrites {
    next: std::sync::atomic::AtomicU64,
    written: Mutex<Option<u64>>,
    /// The parts of the conversation on disk (`records`). Held for a whole save, and always taken before `group_move`.
    parts: Mutex<Vec<records::Known>>,
    /// The size of the main file this session last wrote: what every save writes again (`Store::saved_bytes`).
    bytes: std::sync::atomic::AtomicU64,
}

/// A file's length and last change: the same pair means the file was not written since.
type Stamp = (u64, Option<SystemTime>);
/// The version of a conversation's file that was read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Version(Stamp);
pub type HistoryVersion = (u64, SystemTime);

/// How often a busy list writes `conversation-list.json` again at most; closing writes it too.
const KEEP_LIST_EVERY: std::time::Duration = std::time::Duration::from_secs(30);

/// `Store::summaries` on disk: read at the first list, written when rows changed.
struct KeptList {
    file: PathBuf,
    /// The rows changed since they were last written.
    dirty: std::sync::atomic::AtomicBool,
    /// Read yet, and when last written; held while writing, so two writes never share the temporary file.
    state: Mutex<(bool, Option<std::time::Instant>)>,
}

/// The file as written. A row counts only for the program that wrote it (`build`): another may make rows differently.
#[derive(Serialize, Deserialize)]
struct ListFile {
    build: String,
    rows: Vec<ListRow>,
}

#[derive(Serialize, Deserialize)]
struct ListRow {
    file: String,
    len: u64,
    /// The file's last change, in seconds and nanoseconds since 1970.
    modified: Option<(u64, u32)>,
    temporary: bool,
    index: IndexedSummary,
}

/// Sidebar fields and the extra facts an authorized agent's list needs from the same saved record.
#[derive(Clone, Serialize, Deserialize)]
struct IndexedSummary {
    row: Summary,
    agent: Option<AgentSummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    child_on_start: Option<ChildOnStart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    message_count: Option<usize>,
}

#[derive(Clone, Serialize, Deserialize)]
struct AgentSummary {
    state: crate::conversation_state::State,
    copy_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pages: Option<Arc<BTreeMap<String, u64>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    latest_reply: Option<Arc<crate::history::ReplyIndex>>,
    #[serde(skip)]
    recovered: Option<Arc<RecoveredState>>,
}

struct RecoveredState {
    journal: crate::transcript::JournalRevision,
    state: crate::conversation_state::State,
}

impl IndexedSummary {
    fn new(c: &Conversation) -> Self {
        Self { row: summary(c), agent: AgentSummary::new(c), child_on_start: ChildOnStart::of(c), message_count: Some(c.messages.len()) }
    }
}

impl AgentSummary {
    fn new(c: &Conversation) -> Option<Self> {
        c.project_id.as_ref()?;
        let pages = crate::transcript::TranscriptStore::page_positions(&c.messages);
        Some(Self {
            state: crate::conversation_state::saved_state(c),
            copy_path: c.copy.as_ref().map(|copy| copy.path.clone()),
            pages: (!pages.is_empty()).then(|| Arc::new(pages)),
            latest_reply: crate::history::ReplyIndex::from_saved(c).map(Arc::new),
            recovered: None,
        })
    }
}

/// This program, by its own file's length and time: rows written by any other build are read again from the files.
fn build_id() -> &'static str {
    static BUILD: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    BUILD.get_or_init(|| {
        std::env::current_exe()
            .and_then(fs::metadata)
            .map(|m| {
                let at = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).unwrap_or_default();
                format!("{}-{}-{}", env!("CARGO_PKG_VERSION"), m.len(), at.as_nanos())
            })
            .unwrap_or_default()
    })
}

fn stamp(path: &Path) -> Option<Stamp> {
    fs::metadata(path).ok().map(|m| (m.len(), m.modified().ok()))
}

/// The sidebar row of a conversation. Its done card is kept whole; whether it still shows is decided when listed.
pub fn summary(c: &Conversation) -> Summary {
    Summary {
        temporary: c.temporary,
        follow_ups: c.follow_ups.clone(),
        reason: None,
        keep_going: c.keep_going.is_some(),
        archived: c.archived_at.is_some(),
        pinned_at: c.pinned_at,
        started_by: c.started_by.clone(),
        waiting_on: c.waiting_on.clone(),
        child_state: c.started_by.as_ref().map(|_| crate::conversation_state::child_state(c)),
        child_choice: c.started_by.as_ref().and(c.choice.clone()),
        child_line: c.started_by.as_ref().and_then(|_| crate::conversation_state::child_line(c)),
        ended: c.ended.clone(),
        state: (!c.messages.is_empty()).then(|| crate::conversation_state::run_state(c, false)),
        reply_state: Some(crate::conversation_state::ReplyState::of(c.messages.last())),
        plan: c.plan.as_ref().map(crate::model::Plan::count),
        results: Some(crate::results::tally(c)).filter(|r| r.cost.turns > 0),
        stuck: c.stuck.is_some(),
        id: c.id.clone(),
        title: c.title.clone(),
        area: c.area,
        project_id: c.project_id.clone(),
        branch: c.copy.as_ref().map(|w| w.branch.clone()),
        updated_at: c.updated_at,
    }
}

/// The conversation replacement commits the move; until then group membership must roll back after a crash.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GroupMove {
    conversation_id: String,
    groups: Vec<ChatGroup>,
}

/// Approving a location never approves its words or permits an adapter to write them.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AdoptedFile {
    version: u8,
    root: PathBuf,
    target: String,
}

type Adoptions = BTreeMap<String, BTreeMap<AdoptedKind, AdoptedFile>>;

impl Drop for Store {
    fn drop(&mut self) {
        self.search.stop();
    }
}

/// What a start found in the conversation files (`Store::start_scan`), by id.
#[derive(Default)]
pub struct StartScan {
    /// Saved with Keep going on.
    pub keep_going: Vec<String>,
    /// Started by another conversation's agent.
    pub started_by: Vec<String>,
    /// Waiting on conversations it started.
    pub waiting_on: Vec<String>,
}

/// What a saved team member may still do after Faber reopens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChildOnStart {
    Quiet,
    Active,
    OwesReport,
}

impl ChildOnStart {
    fn of(c: &Conversation) -> Option<Self> {
        use crate::model::{Role, Status};

        c.started_by.as_ref()?;
        let cut_off = c.messages.iter().rev().find(|m| m.role == Role::Assistant).is_some_and(|m| m.status == Some(Status::Streaming));
        Some(if c.pending_parent_report || cut_off {
            Self::OwesReport
        } else if c.keep_going.is_some() || !c.queued.is_empty() {
            Self::Active
        } else {
            Self::Quiet
        })
    }
}

/// The id of a conversation record marked temporary, or None for an ordinary or unreadable one.
fn temporary_flag(text: &str) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct Flag {
        id: String,
        #[serde(default)]
        temporary: bool,
    }
    serde_json::from_str::<Flag>(text).ok().filter(|flag| flag.temporary).map(|flag| flag.id)
}

pub(crate) const CONVERSATIONS_DIR: &str = "conversations";
pub(crate) const TRANSCRIPTS_DIR: &str = "child-transcripts";

impl Store {
    pub fn data_roots() -> Vec<PathBuf> {
        Self::profile_data_roots().into_iter().chain(Self::external_data_roots()).collect()
    }

    fn live_roots(registry: &Mutex<Vec<Weak<PathBuf>>>) -> Vec<PathBuf> {
        let mut roots = registry.lock().unwrap_or_else(|e| e.into_inner());
        roots.retain(|root| root.strong_count() > 0);
        roots.iter().filter_map(Weak::upgrade).map(|root| (*root).clone()).collect()
    }

    pub(crate) fn profile_data_roots() -> Vec<PathBuf> {
        Self::live_roots(&DATA_ROOTS)
    }

    pub(crate) fn external_data_roots() -> Vec<PathBuf> {
        Self::live_roots(&EXTERNAL_DATA_ROOTS)
    }

    /// Protect the recorded names even while a drive is detached. The engine owns their lifetime.
    pub fn protect_external_storage(path: PathBuf) -> Arc<PathBuf> {
        let path = Arc::new(path);
        EXTERNAL_DATA_ROOTS.lock().unwrap_or_else(|e| e.into_inner()).push(Arc::downgrade(&path));
        path
    }

    pub fn new(data_dir: &Path) -> Self {
        Store::with_disk(data_dir, Arc::new(RealDisk))
    }

    /// A store that writes through `disk`, so tests can make writes fail.
    pub fn with_disk(data_dir: &Path, disk: Arc<dyn Disk>) -> Self {
        let conversations = data_dir.join(CONVERSATIONS_DIR);
        let _ = fs::create_dir_all(&conversations);
        let data_root =
            Arc::new(data_dir.canonicalize().unwrap_or_else(|_| std::path::absolute(data_dir).unwrap_or_else(|_| data_dir.to_path_buf())));
        {
            let mut roots = DATA_ROOTS.lock().unwrap_or_else(|e| e.into_inner());
            roots.retain(|root| root.strong_count() > 0);
            roots.push(Arc::downgrade(&data_root));
        }
        Store {
            _data_root: data_root,
            transcripts: crate::transcript::TranscriptStore::with_disk(data_dir.join(TRANSCRIPTS_DIR), disk.clone()),
            search: crate::search::Search::new(conversations.clone()),
            conversations,
            side_chats: data_dir.join("side-chats"),
            creative_reviews: data_dir.join("creative-reviews"),
            projects: data_dir.join("projects.json"),
            chat_groups: data_dir.join("chat-groups.json"),
            settings: data_dir.join("settings.json"),
            recents: data_dir.join("recents.json"),
            decisions_kept: data_dir.join("decisions-kept.json"),
            learning_kept: data_dir.join("faber-trust/learning-kept.json"),
            skills_kept: data_dir.join("faber-trust/skills-kept.json"),
            lessons: data_dir.join("faber-trust/lessons.json"),
            rules_sources: data_dir.join("rules-sources.json"),
            adoptions: data_dir.join("faber-trust/adoptions.json"),
            budget: data_dir.join("budget.json"),
            auto_learned: data_dir.join("auto-learned.json"),
            tool_checks: data_dir.join("tool-checks.json"),
            disk,
            budget_owner: Mutex::new(None),
            owner_required: false,
            recovery_epoch: std::sync::Mutex::new(None),
            cache_health: data_dir.join("cache-health.jsonl"),
            summaries: Mutex::default(),
            kept_list: KeptList {
                file: data_dir.join("conversation-list.json"),
                dirty: std::sync::atomic::AtomicBool::new(false),
                state: Mutex::new((false, None)),
            },
            unreadable: Mutex::default(),
            writes: std::sync::atomic::AtomicU64::new(0),
            group_move: Mutex::default(),
            snapshot_writes: Mutex::default(),
            project_order: Mutex::default(),
        }
    }

    /// How many conversation records this store wrote.
    pub fn conversation_writes(&self) -> u64 {
        self.writes.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Own the spending ledger for this engine's lifetime, including builds with a custom data folder.
    pub fn claim_budget(&mut self) -> Result<(), Fault> {
        self.owner_required = true;
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.budget.with_extension("lock"))
            .map_err(|e| Fault::of_write(&e))?;
        file.try_lock().map_err(|_| Fault::Write)?;
        *self.budget_owner.get_mut().unwrap_or_else(|e| e.into_inner()) = Some(file);
        Ok(())
    }

    pub fn release_budget(&self) {
        *self.budget_owner.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn write<T: Serialize>(&self, path: &Path, value: &T) -> Result<(), Fault> {
        self.write_with(path, value, true)
    }

    fn write_with<T: Serialize>(&self, path: &Path, value: &T, patient: bool) -> Result<(), Fault> {
        let bytes = serde_json::to_string_pretty(value).expect("plain data always serializes");
        replace_with(&*self.disk, path, bytes.as_bytes(), patient)
    }

    fn file(&self, id: &str) -> PathBuf {
        self.conversations.join(format!("{id}.json"))
    }

    /// The id is generated here; caller text can never select a filesystem path.
    pub fn save_creative_review(&self, value: &serde_json::Value) -> Result<String, Fault> {
        let id = uuid::Uuid::new_v4().to_string();
        fs::create_dir_all(&self.creative_reviews).map_err(|e| Fault::of_write(&e))?;
        self.write(&self.creative_reviews.join(format!("{id}.json")), value)?;
        Ok(id)
    }

    /// Whether conversation `id`'s file is still the one Faber last listed or wrote: nothing else changed or removed it since.
    pub fn unchanged(&self, id: &str) -> bool {
        let path = self.file(id);
        let known = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(&path).map(|(kept, _)| *kept);
        known.is_some() && stamp(&path) == known
    }

    /// Reads `conversation-list.json` into the rows, once: a row already known in memory is newer and stays.
    fn read_kept_list(&self) {
        let mut state = self.kept_list.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if std::mem::replace(&mut state.0, true) {
            return;
        }
        let Some(kept) = read::<ListFile>(&self.kept_list.file).filter(|kept| !build_id().is_empty() && kept.build == build_id()) else {
            return;
        };
        let mut cache = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        for ListRow { file, len, modified, temporary, mut index } in kept.rows {
            // Only a plain name inside the conversations folder.
            if file.contains(['/', '\\']) || !file.ends_with(".json") {
                continue;
            }
            // A time no file can have (a damaged list) leaves that file to be read.
            let modified = match modified {
                None => None,
                Some((secs, nanos)) if nanos < 1_000_000_000 => {
                    match std::time::UNIX_EPOCH.checked_add(std::time::Duration::new(secs, nanos)) {
                        Some(at) => Some(at),
                        None => continue,
                    }
                }
                Some(_) => continue,
            };
            index.row.temporary = temporary;
            cache.entry(self.conversations.join(file)).or_insert(((len, modified), index));
        }
    }

    /// Writes the rows to `conversation-list.json` when they changed, at most every `KEEP_LIST_EVERY` unless `now`.
    pub fn keep_list(&self, now: bool) {
        let mut state = self.kept_list.state.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if !state.0 || build_id().is_empty() || (!now && state.1.is_some_and(|at| at.elapsed() < KEEP_LIST_EVERY)) {
            return;
        }
        if !self.kept_list.dirty.swap(false, std::sync::atomic::Ordering::AcqRel) {
            return;
        }
        let rows = {
            let cache = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            cache
                .iter()
                .filter_map(|(path, ((len, modified), index))| {
                    let modified =
                        modified.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| (d.as_secs(), d.subsec_nanos()));
                    let file = path.file_name()?.to_str()?.to_string();
                    Some(ListRow { file, len: *len, modified, temporary: index.row.temporary, index: index.clone() })
                })
                .collect()
        };
        state.1 = Some(std::time::Instant::now());
        let Ok(bytes) = serde_json::to_vec(&ListFile { build: build_id().to_string(), rows }) else { return };
        // Only a help for the next start: a write that fails leaves that start to read the files.
        let temporary = self.kept_list.file.with_extension("json.tmp");
        if fs::write(&temporary, bytes).and_then(|()| fs::rename(&temporary, &self.kept_list.file)).is_err() {
            let _ = fs::remove_file(&temporary);
        }
    }

    pub fn list(&self) -> Vec<Summary> {
        self.read_kept_list();
        let list = self.listed();
        self.keep_list(false);
        list
    }

    /// Storage attribution can reuse the in-memory row without loading conversation bodies or writing the list.
    pub fn cached_conversation_project(&self, id: &str) -> Option<String> {
        let rows = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let (_, index) = rows.get(&self.file(id))?;
        (index.row.id == id).then(|| index.row.project_id.clone()).flatten()
    }

    /// The registered work copy and state for a same-project row just found by `list`.
    pub fn listed_project_detail(&self, row: &Summary, project: &str) -> Option<(crate::conversation_state::State, Option<String>)> {
        let id = &row.id;
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return None;
        }
        let path = self.file(id);
        let version = stamp(&path)?;
        let detail = {
            let cache = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            let (kept, index) = cache.get(&path)?;
            let saved = &index.row;
            if *kept != version
                || saved.id != *id
                || saved.project_id.as_deref() != Some(project)
                || saved.temporary
                || saved.archived
                || saved.title != row.title
                || saved.updated_at != row.updated_at
            {
                return None;
            }
            index.agent.clone()?
        };
        if self.transcripts.has_more(id, detail.pages.as_deref()) {
            // Journal pages may have landed after the record, including edits that require a real conclusion.
            let journal = self.transcripts.recovery_revision(id);
            if let Some(recovered) = &detail.recovered
                && journal.as_ref() == Some(&recovered.journal)
            {
                return (stamp(&path) == Some(version)).then_some((recovered.state, detail.copy_path));
            }
            let Some(c) = self.get(id) else {
                return (stamp(&path) == Some(version)).then_some((crate::conversation_state::State::Unconcluded, detail.copy_path));
            };
            if c.id != *id
                || c.project_id.as_deref() != Some(project)
                || c.temporary
                || c.archived_at.is_some()
                || c.title != row.title
                || c.updated_at != row.updated_at
                || stamp(&path) != Some(version)
            {
                return None;
            }
            let state = crate::conversation_state::saved_state(&c);
            if let Some(journal) = journal.filter(|before| self.transcripts.recovery_revision(id).as_ref() == Some(before)) {
                let mut cache = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                if let Some((kept, index)) = cache.get_mut(&path)
                    && *kept == version
                    && let Some(agent) = &mut index.agent
                {
                    agent.recovered = Some(Arc::new(RecoveredState { journal, state }));
                }
            }
            return Some((state, c.copy.map(|copy| copy.path)));
        }
        Some((detail.state, detail.copy_path))
    }

    fn listed(&self) -> Vec<Summary> {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
        let paths: Vec<PathBuf> = fs::read_dir(&self.conversations)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "json"))
            .collect();
        let mut cache = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut unreadable = self.unreadable.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let known = cache.len();
        cache.retain(|path, _| paths.contains(path));
        if cache.len() != known {
            self.kept_list.dirty.store(true, std::sync::atomic::Ordering::Release);
        }
        unreadable.retain(|path, _| paths.contains(path));
        let mut list: Vec<Summary> = paths
            .into_iter()
            .filter_map(|path| {
                let now_stamp = stamp(&path)?;
                match cache.get(&path) {
                    // Faber is writing it: its row comes with the end of that save. Reading it here meanwhile decoded a long
                    // conversation whole, with every click waiting for it.
                    Some((kept, index)) if *kept == now_stamp || self.being_saved(&path) => {
                        unreadable.remove(&path);
                        Some(index.row.clone())
                    }
                    // A file that cannot be read now (locked by a scanner, half copied) is tried again at the next list.
                    _ => {
                        let read = path.file_stem().and_then(|id| id.to_str()).and_then(|id| self.whole(id));
                        if let Some(index) = read.as_ref().map(IndexedSummary::new) {
                            unreadable.remove(&path);
                            let row = index.row.clone();
                            cache.insert(path, (now_stamp, index));
                            self.kept_list.dirty.store(true, std::sync::atomic::Ordering::Release);
                            return Some(row);
                        }
                        let previous = unreadable.insert(path.clone(), (now_stamp, false));
                        let (failed_stamp, dismissed) = previous?;
                        if dismissed && failed_stamp == now_stamp {
                            unreadable.insert(path, (now_stamp, true));
                            return None;
                        }
                        let id = path.file_stem()?.to_str()?;
                        let copy = self.damaged_file(id)?;
                        // Create exclusively: later failures never overwrite the first preserved bytes.
                        if let Ok(mut source) = fs::File::open(&path)
                            && let Ok(mut target) = fs::OpenOptions::new().write(true).create_new(true).open(&copy)
                            && io::copy(&mut source, &mut target).and_then(|_| target.sync_all()).is_err()
                        {
                            drop(target);
                            drop(fs::remove_file(&copy));
                        }
                        Some(Summary {
                            temporary: false,
                            follow_ups: vec![],
                            id: id.into(),
                            reason: Some("reason.conversation_damaged".into()),
                            title: id.into(),
                            area: crate::model::Area::Chat,
                            project_id: None,
                            branch: None,
                            updated_at: now_stamp
                                .1
                                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                .map_or(0, |d| d.as_millis() as u64),
                            keep_going: false,
                            archived: false,
                            pinned_at: None,
                            started_by: None,
                            waiting_on: None,
                            child_state: None,
                            child_choice: None,
                            child_line: None,
                            ended: None,
                            state: None,
                            reply_state: None,
                            plan: None,
                            results: None,
                            stuck: false,
                        })
                    }
                }
            })
            .filter(|row| !row.temporary)
            .map(|mut row| {
                row.ended = row.ended.filter(|e| e.current(now));
                row
            })
            .collect();
        list.sort_by_key(|c| std::cmp::Reverse(c.updated_at));
        list
    }

    fn damaged_file(&self, id: &str) -> Option<PathBuf> {
        (!id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then(|| self.file(id).with_extension("json.damaged"))
    }

    /// Only the preserved copy can be selected; callers never supply a path.
    pub fn damaged_conversation(&self, id: &str) -> Result<PathBuf, Fault> {
        let path = self.damaged_file(id).ok_or(Fault::Read)?;
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && !m.file_type().is_symlink()) {
            return Err(Fault::Read);
        }
        Ok(path)
    }

    /// The original stays untouched. Dismissal lasts until this file changes or Faber restarts.
    pub fn remove_damaged_conversation(&self, id: &str) -> Result<(), Fault> {
        let copy = self.damaged_file(id).ok_or(Fault::Write)?;
        match retry_busy(|| fs::remove_file(&copy)) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(Fault::of_write(&e)),
        }
        let path = self.file(id);
        if let Some(stamp) = stamp(&path) {
            self.unreadable.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(path, (stamp, true));
        }
        Ok(())
    }

    /// Which conversation branched from which (child, parent). Only the files that mention a branch are parsed, and only for
    /// that.
    pub fn branch_links(&self) -> Vec<(String, String)> {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Link {
            id: String,
            branch_of: Option<BranchOf>,
        }
        fs::read_dir(&self.conversations)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| fs::read_to_string(e.path()).ok().filter(|text| text.contains("\"branchOf\"")))
            .filter_map(|text| serde_json::from_str::<Link>(&text).ok())
            .filter_map(|l| Some((l.id, l.branch_of?.conversation_id)))
            .collect()
    }

    /// The ids of conversations saved with "keep going" on. A file that does not mention it is not parsed, so looking at every
    /// conversation once at start stays a read of the files and nothing more.
    pub fn keep_going_ids(&self) -> Vec<String> {
        fs::read_dir(&self.conversations)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter(|e| fs::read_to_string(e.path()).is_ok_and(|text| text.contains("\"keepGoing\"")))
            .filter_map(|e| e.path().file_stem().map(|id| id.to_string_lossy().into_owned()))
            .collect()
    }

    /// Finds candidates for startup recovery. Only files without a current row need a text scan.
    pub fn start_scan(&self) -> StartScan {
        self.read_kept_list();
        let mut scan = StartScan::default();
        for entry in fs::read_dir(&self.conversations).into_iter().flatten().flatten() {
            let path = entry.path();
            let Some(id) = path.file_stem().map(|id| id.to_string_lossy().into_owned()) else { continue };
            if path.extension().is_some_and(|x| x == "parts") {
                // A save writes its parts first and holds this lock until it ends.
                let lock = self.snapshot_lock(&id);
                let _parts = lock.parts.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                records::sweep(&self.conversations, &id);
            }
            if path.extension().is_none_or(|x| x != "json") {
                continue;
            }
            let indexed = self.with_current_start_index(&path, &id, |index| {
                let row = &index.row;
                Some((row.keep_going, row.started_by.is_some(), row.waiting_on.is_some()))
            });
            let Some((keep_going, started_by, waiting_on)) = indexed.or_else(|| {
                let text = fs::read_to_string(&path).ok()?;
                Some((text.contains("\"keepGoing\""), text.contains("\"startedBy\""), text.contains("\"waitingOn\"")))
            }) else {
                continue;
            };
            if keep_going {
                scan.keep_going.push(id.clone());
            }
            if started_by {
                scan.started_by.push(id.clone());
            }
            if waiting_on {
                scan.waiting_on.push(id);
            }
        }
        scan
    }

    fn with_current_start_index<T>(&self, path: &Path, id: &str, select: impl FnOnce(&IndexedSummary) -> Option<T>) -> Option<T> {
        let current = stamp(path)?;
        current.1?;
        let cache = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let (kept, index) = cache.get(path)?;
        if *kept != current || index.row.id != id {
            return None;
        }
        select(index)
    }

    /// The startup scan has already loaded the kept list. Open legacy or changed members to recover their current state.
    pub fn child_on_start(&self, id: &str) -> Option<(String, ChildOnStart)> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return None;
        }
        let indexed =
            self.with_current_start_index(&self.file(id), id, |index| Some((index.row.started_by.clone()?, index.child_on_start?)));
        if indexed.is_some() {
            return indexed;
        }
        let c = self.get(id)?;
        if c.id != id {
            return None;
        }
        let state = ChildOnStart::of(&c)?;
        Some((c.started_by?, state))
    }

    /// The ids of conversations whose file mentions `text`, read without parsing.
    pub fn mentioning(&self, text: &str) -> Vec<String> {
        fs::read_dir(&self.conversations)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .filter_map(|e| e.path().file_stem().map(|id| id.to_string_lossy().into_owned()))
            .filter(|id| records::text(&self.conversations, id).is_ok_and(|t| t.is_some_and(|t| t.contains(text))))
            .collect()
    }

    pub fn get(&self, id: &str) -> Option<Conversation> {
        self.get_as_of(id).map(|(c, _)| c)
    }

    /// Whether conversation `id`'s file is still the one `version` was read from.
    pub fn still(&self, id: &str, version: Version) -> bool {
        stamp(&self.file(id)) == Some(version.0)
    }

    /// A conversation and the version of its file, which is missing when the file changed while it was read.
    pub fn get_as_of(&self, id: &str) -> Option<(Conversation, Option<Version>)> {
        // Ids are UUIDs; anything else could point outside the folder.
        if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return None;
        }
        let path = self.file(id);
        let before = stamp(&path);
        let (mut c, parts) = records::load(&self.conversations, id).ok()??;
        self.unreadable.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&path);
        let agent = AgentSummary::new(&c);
        // Pages and helper steps reach disk before the record counts them: see `TranscriptStore::recover`.
        self.transcripts.recover(id, &mut c.messages);
        // Known as read, unless it changed while it was being read: `unchanged` then says so.
        let version = before.filter(|b| stamp(&path).as_ref() == Some(b));
        if let Some(read_stamp) = version {
            self.remember_parts(id, parts, &path, read_stamp);
            let index =
                IndexedSummary { row: summary(&c), agent, child_on_start: ChildOnStart::of(&c), message_count: Some(c.messages.len()) };
            self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(path, (read_stamp, index));
            self.kept_list.dirty.store(true, std::sync::atomic::Ordering::Release);
        }
        Some((c, version.map(Version)))
    }

    /// A saved conversation with every field but, when it is long, its earlier messages.
    pub fn head(&self, id: &str) -> Option<Conversation> {
        records::main(&self.conversations, id).ok().flatten()
    }

    /// A saved conversation as its files say, without what the transcripts add.
    fn whole(&self, id: &str) -> Option<Conversation> {
        records::load(&self.conversations, id).ok().flatten().map(|(c, _)| c)
    }

    /// The next save writes only the parts that changed since this read. Parts whose messages are still in use belong to
    /// the conversation the engine has open, which is the one that will be saved.
    fn remember_parts(&self, id: &str, parts: Vec<records::Known>, path: &Path, read: Stamp) {
        if parts.is_empty() {
            return;
        }
        let lock = self.snapshot_lock(id);
        // A save in progress knows them better.
        if let Ok(mut known) = lock.parts.try_lock()
            && stamp(path) == Some(read)
            && !known.iter().any(records::Known::in_use)
        {
            *known = parts;
        }
    }

    /// The conversation left memory, and with it what is known of its parts. Opening it reads that again; a save that comes
    /// before writes the parts anew.
    pub fn forget_parts(&self, id: &str) {
        if let Ok(mut known) = self.snapshot_lock(id).parts.try_lock() {
            known.clear();
        }
    }

    fn history_file(&self, id: &str) -> Option<(records::Record, HistoryVersion)> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return None;
        }
        let directory = crate::project_memory::Directory::open(&self._data_root, Path::new("conversations")).ok()?;
        let version = std::cell::Cell::new(None);
        let record = records::open(id, None, |path| {
            let file = directory.beside(path)?;
            if path.parent().is_none_or(|parent| parent.as_os_str().is_empty()) {
                let metadata = file.metadata()?;
                version.set(Some((metadata.len(), metadata.modified()?)));
            }
            Ok(file)
        });
        Some((record.ok()?, version.get()?))
    }

    /// A saved project reply needs the latest answer and the original state rules, without opening the conversation
    /// in the engine. Recover journaled tools only for the requested project's own record.
    pub fn project_history_record(&self, id: &str, project: &str) -> Option<(crate::history::ProjectHistory, HistoryVersion)> {
        use crate::history::ProjectHistory;

        let (mut file, version) = self.history_file(id)?;
        let mut text = String::new();
        file.read_to_string(&mut text).ok()?;
        if let Some(reply) = self.indexed_project_reply(id, project, version, &text) {
            return Some((ProjectHistory::Latest(reply), version));
        }
        let mut c: Conversation = serde_json::from_str(&text).ok()?;
        drop(text);
        if c.id != id || c.temporary || c.project_id.as_deref() != Some(project) {
            return None;
        }
        self.transcripts.recover(id, &mut c.messages);
        Some((ProjectHistory::Complete(Box::new(c)), version))
    }

    fn indexed_project_reply(
        &self,
        id: &str,
        project: &str,
        (len, modified): HistoryVersion,
        text: &str,
    ) -> Option<crate::history::LatestReply> {
        let (state, latest, pages) = {
            let entries = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            let (version, index) = entries.get(&self.file(id))?;
            if *version != (len, Some(modified))
                || index.row.id != id
                || index.row.temporary
                || index.row.project_id.as_deref() != Some(project)
            {
                return None;
            }
            let agent = index.agent.as_ref()?;
            (agent.state, agent.latest_reply.clone()?, agent.pages.clone())
        };
        if self.transcripts.has_more(id, pages.as_deref()) {
            return None;
        }
        latest.read(text, id, project, state)
    }

    /// Reads a saved selection without touching the conversation cache or its summary. Agent-to-agent reads must
    /// establish scope from the saved record before bringing in any additional tool steps from its transcript.
    pub fn history_page(&self, id: &str, start: usize, limit: usize, project: Option<&str>) -> Option<crate::history::Page> {
        let (file, version) = self.history_file(id)?;
        let page = crate::history::read(io::BufReader::new(file), start, limit).ok()?;
        self.finish_history_page(id, page, version, project)
    }

    /// Reads message positions and roles without loading bodies or recovering the tool journal.
    pub fn history_headers(
        &self,
        id: &str,
        start: usize,
        limit: usize,
        role: Option<Role>,
        project: Option<&str>,
    ) -> Option<(crate::history::Headers, HistoryVersion)> {
        let (file, version) = self.history_file(id)?;
        let page = crate::history::read_headers(io::BufReader::new(file), start, limit, role).ok()?;
        (page.id == id && project.is_none_or(|project| page.in_project(project))).then(|| (page.into_headers(), version))
    }

    /// The most recent messages from the same saved record, without opening the conversation in the engine.
    pub fn history_tail(&self, id: &str, last: usize) -> Option<crate::history::Page> {
        if last == 0 {
            return self.history_page(id, 0, 0, None);
        }
        let (file, version) = self.history_file(id)?;
        let indexed_start = self.history_message_count(id, version).map(|n| n.saturating_sub(last));
        let mut page =
            crate::history::read(io::BufReader::new(file), indexed_start.unwrap_or(0), indexed_start.map_or(0, |_| last)).ok()?;
        let start = page.count.saturating_sub(last);
        if page.count > 0 && indexed_start != Some(start) {
            let (file, again) = self.history_file(id)?;
            page = crate::history::read(io::BufReader::new(file), start, last).ok()?;
            if again != version || page.count.saturating_sub(last) != start {
                return None;
            }
        }
        self.finish_history_page(id, page, version, None)
    }

    fn history_message_count(&self, id: &str, (len, modified): HistoryVersion) -> Option<usize> {
        self.read_kept_list();
        let cache = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let (version, index) = cache.get(&self.file(id))?;
        (*version == (len, Some(modified)) && index.row.id == id).then_some(index.message_count).flatten()
    }

    fn finish_history_page(
        &self,
        id: &str,
        mut page: crate::history::Page,
        version: HistoryVersion,
        project: Option<&str>,
    ) -> Option<crate::history::Page> {
        if page.id != id || project.is_some_and(|p| !page.in_project(p)) {
            return None;
        }
        if !page.messages.is_empty() {
            self.transcripts.recover(id, &mut page.messages);
        }
        page.saved_version = Some(version);
        Some(page)
    }

    /// Refuses to deliver a saved-only snapshot if the record was replaced or removed while the reader was away.
    pub fn history_is_current(&self, page: &crate::history::Page) -> bool {
        page.saved_version.is_some_and(|version| self.history_version_is_current(&page.id, version))
    }

    pub fn history_version_is_current(&self, id: &str, (len, modified): HistoryVersion) -> bool {
        stamp(&self.file(id)) == Some((len, Some(modified)))
    }

    pub fn save(&self, conversation: &Conversation) {
        let _ = self.save_checked(conversation);
    }

    /// Replaces the record durably before publishing it to search or acknowledging a rewind cursor.
    pub fn save_checked(&self, conversation: &Conversation) -> Result<(), Fault> {
        self.save_checked_with(conversation, true)
    }

    /// Serialize a conversation for a later call to `save_snapshot`.
    pub fn snapshot(conversation: &Conversation) -> Vec<u8> {
        serde_json::to_vec(conversation).expect("plain data always serializes")
    }

    pub fn prepare_snapshot(conversation: &Conversation) -> Snapshot {
        Snapshot(conversation.clone())
    }

    pub fn save_prepared(&self, id: &str, snapshot: &Snapshot, generation: u64, patient: bool) -> Result<(), Fault> {
        if snapshot.0.id != id || id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(Fault::Corrupt);
        }
        self.save_record(&snapshot.0, generation, patient)
    }

    fn snapshot_lock(&self, id: &str) -> Arc<SnapshotWrites> {
        self.snapshot_writes.lock().unwrap_or_else(std::sync::PoisonError::into_inner).entry(id.to_owned()).or_default().clone()
    }

    /// Whether a save of the conversation in this file is under way. It never waits for it.
    fn being_saved(&self, path: &Path) -> bool {
        let Some(id) = path.file_stem().and_then(|id| id.to_str()) else { return false };
        let writes = self.snapshot_writes.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(id).cloned();
        writes.is_some_and(|writes| matches!(writes.parts.try_lock(), Err(std::sync::TryLockError::WouldBlock)))
    }

    /// Reserve a generation before taking a snapshot, using the same sequence as synchronous saves.
    pub fn next_generation(&self, id: &str) -> u64 {
        self.snapshot_lock(id)
            .next
            .try_update(std::sync::atomic::Ordering::Relaxed, std::sync::atomic::Ordering::Relaxed, |n| n.checked_add(1))
            .expect("conversation generation exhausted")
            + 1
    }

    /// About how many bytes the next save of this conversation writes: the size of the main file the last one wrote, 0 before
    /// the first. A long conversation's older messages are in parts and are not written again.
    pub fn saved_bytes(&self, id: &str) -> u64 {
        self.snapshot_lock(id).bytes.load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Writes a snapshot only if no equal or newer generation has been written for this conversation.
    /// All callers must share one increasing generation sequence per conversation.
    pub fn save_snapshot(&self, id: &str, generation: u64, bytes: Vec<u8>) -> Result<(), Fault> {
        let conversation: Conversation = serde_json::from_slice(&bytes).map_err(|_| Fault::Corrupt)?;
        if conversation.id != id || id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(Fault::Corrupt);
        }
        self.save_record(&conversation, generation, true)
    }

    /// [`Store::save_checked`], where `patient` false does not wait for a busy rename (see [`replace_with`]).
    pub fn save_checked_with(&self, conversation: &Conversation, patient: bool) -> Result<(), Fault> {
        self.save_record(conversation, self.next_generation(&conversation.id), patient)
    }

    fn save_record(&self, conversation: &Conversation, generation: u64, patient: bool) -> Result<(), Fault> {
        let lock = self.snapshot_lock(&conversation.id);
        lock.next.fetch_max(generation, std::sync::atomic::Ordering::Relaxed);
        let mut parts = lock.parts.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let superseded = |written: &Option<u64>| written.is_some_and(|last| last >= generation);
        if superseded(&lock.written.lock().unwrap_or_else(std::sync::PoisonError::into_inner)) {
            return Ok(());
        }
        // Everything slow happens before the locks that other conversations also take.
        let (index, words) = (IndexedSummary::new(conversation), crate::search::source(conversation));
        let record = records::prepare(&*self.disk, &self.conversations, conversation, &parts)?;
        let row = &index.row;
        let _move = self.group_move.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut written = lock.written.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if superseded(&written) {
            return Ok(());
        }
        if let Some((pending, area)) = self.read_group_move()?
            && pending.conversation_id == row.id
            && area != row.area
        {
            self.recover_group_move_locked(&row.id)?;
        }
        let bytes = record.main.len() as u64;
        self.publish(&row.id, record, &mut parts, patient)?;
        lock.bytes.store(bytes, std::sync::atomic::Ordering::Relaxed);
        *written = Some(generation);
        self.writes.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.search.saved_metadata(&row.id, row.area, row.project_id.clone(), row.updated_at, row.temporary, words);
        self.written_summary(self.file(&conversation.id), index);
        // After the row is known: a list asked for meanwhile would read the whole conversation for it.
        records::tidy(&self.conversations, &conversation.id, &parts);
        Ok(())
    }

    /// Replaces the main file, which is the moment a save counts. The parts it no longer names are the caller's to tidy.
    fn publish(&self, id: &str, record: records::Prepared, known: &mut Vec<records::Known>, patient: bool) -> Result<(), Fault> {
        replace_with(&*self.disk, &self.file(id), &record.main, patient)?;
        *known = record.done();
        Ok(())
    }

    /// The file just written is the conversation in hand, so the next list need not read it back, and `unchanged` knows it.
    fn written(&self, path: PathBuf, conversation: &Conversation) {
        self.written_summary(path, IndexedSummary::new(conversation));
    }

    fn written_summary(&self, path: PathBuf, index: IndexedSummary) {
        self.unreadable.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&path);
        if let Some(now_stamp) = stamp(&path) {
            self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(path, (now_stamp, index));
            self.kept_list.dirty.store(true, std::sync::atomic::Ordering::Release);
        }
    }

    /// Enumerate records directly: temporary conversations are deliberately absent from list().
    /// A file whose row the list keeps for its current length and time is not read again: its row says whether it is
    /// temporary. Every other file is read, and parsed only when it mentions `temporary`.
    pub fn temporary_ids(&self) -> Vec<String> {
        self.read_kept_list();
        fs::read_dir(&self.conversations)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|path| path.extension().is_some_and(|x| x == "json"))
            .filter_map(|path| {
                let known = {
                    let cache = self.summaries.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
                    cache.get(&path).filter(|(kept, _)| stamp(&path).as_ref() == Some(kept)).map(|(_, index)| index.row.temporary)
                };
                if known == Some(false) {
                    return None;
                }
                let text = fs::read_to_string(&path).ok()?;
                let id = text.contains("\"temporary\"").then(|| temporary_flag(&text)).flatten()?;
                path.file_stem().is_some_and(|s| s == id.as_str()).then_some(id)
            })
            .collect()
    }

    pub fn remove(&self, id: &str) {
        let _ = self.remove_checked(id);
    }

    /// Deletes the record, or says why it stayed. Only a record that is not there is already removed: one that cannot be
    /// read (locked, damaged) is still a file that stays until it is deleted.
    pub fn remove_checked(&self, id: &str) -> Result<(), Fault> {
        self.remove_record(id, false)
    }

    pub fn remove_temporary_checked(&self, id: &str) -> Result<(), Fault> {
        self.remove_record(id, true)
    }

    fn remove_record(&self, id: &str, temporary_only: bool) -> Result<(), Fault> {
        // Ids are UUIDs; anything else could point outside the folder.
        if !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Ok(());
        }
        let lock = self.snapshot_lock(id);
        let mut parts = lock.parts.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let _move = self.group_move.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut written = lock.written.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if self.read_group_move()?.is_some_and(|(pending, _)| pending.conversation_id == id) {
            self.recover_group_move_locked(id)?;
        }
        if temporary_only {
            if records::main(&self.conversations, id)?.is_some_and(|c| c.id != id || !c.temporary) {
                return Err(Fault::Corrupt);
            }
            self.save_side_chat::<()>(id, &[])?;
        }
        match retry_busy(|| fs::remove_file(self.file(id))) {
            Ok(()) => self.search.removed(id),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(Fault::of_write(&e)),
        }
        parts.clear();
        records::tidy(&self.conversations, id, &parts);
        *written = Some(u64::MAX);
        if !temporary_only {
            // An ordinary side chat goes with its record; best effort, the conversation is gone already.
            let _ = self.save_side_chat::<()>(id, &[]);
        }
        Ok(())
    }

    fn side_file(&self, id: &str) -> Option<PathBuf> {
        // Ids are UUIDs; anything else could point outside the folder.
        id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-').then(|| self.side_chats.join(format!("{id}.json")))
    }

    /// The side chat kept with conversation `id`: its newest turns, or none when it has no file or a damaged one.
    pub fn side_chat<T: DeserializeOwned>(&self, id: &str) -> Vec<T> {
        self.side_file(id).and_then(|path| read(&path)).unwrap_or_default()
    }

    /// Keeps the side chat of conversation `id`; an empty one removes its file.
    pub fn save_side_chat<T: Serialize>(&self, id: &str, turns: &[T]) -> Result<(), Fault> {
        let Some(path) = self.side_file(id) else { return Ok(()) };
        if turns.is_empty() {
            return match retry_busy(|| fs::remove_file(&path)) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => Err(Fault::of_write(&e)),
                _ => Ok(()),
            };
        }
        fs::create_dir_all(&self.side_chats).map_err(|e| Fault::of_write(&e))?;
        self.write(&path, &turns)
    }

    pub fn search(&self) -> crate::search::Search {
        self.search.clone()
    }

    /// The project list for the sidebar: a damaged file shows no projects.
    pub fn projects(&self) -> Vec<Project> {
        read(&self.projects).unwrap_or_default()
    }

    /// The project ids in the sidebar's order, read once and kept until `save_projects` writes the list: the running list
    /// sorts by it on every update of a streaming reply, up to 30 a second for each one.
    /// shortcut: a program other than Faber that edits projects.json is seen at Faber's next save of it; key it by the file's
    /// stamp (as `summaries` does) if that ever matters.
    pub fn project_order(&self) -> Vec<String> {
        let mut kept = self.project_order.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        kept.get_or_insert_with(|| self.projects().into_iter().map(|p| p.id).collect()).clone()
    }

    /// The project list with the grants it carries. A missing file is no project; a damaged one is an error, so a lost
    /// grant is never mistaken for a list that never had one.
    pub fn projects_checked(&self) -> Result<Vec<Project>, Fault> {
        read_checked(&self.projects).map(Option::unwrap_or_default)
    }

    pub fn save_projects(&self, projects: &[Project]) -> Result<(), Fault> {
        let mut stored = projects.to_vec();
        stored.iter_mut().for_each(Project::forget_folder_now);
        let written = self.write(&self.projects, &stored);
        // Dropped after the write, so a read that raced it cannot keep the old order.
        *self.project_order.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = None;
        written?;
        // A project that left the list takes its local method count with it (`method_log`).
        if let Some(dir) = self.projects.parent() {
            crate::method_log::forget(dir, &projects.iter().map(|p| p.id.as_str()).collect::<Vec<_>>());
        }
        Ok(())
    }

    pub fn chat_groups(&self) -> Result<Vec<ChatGroup>, Fault> {
        let _move = self.group_move.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        self.chat_groups_locked()
    }

    fn chat_groups_locked(&self) -> Result<Vec<ChatGroup>, Fault> {
        let pending = self.read_group_move()?;
        let groups: Vec<ChatGroup> = match &pending {
            Some((pending, crate::model::Area::Chat)) => pending.groups.clone(),
            _ => read_checked(&self.chat_groups)?.unwrap_or_default(),
        };
        if pending.is_some() {
            // A blocked rollback still reads the old membership; mutations must finish recovery first.
            let _ = self.recover_group_move_transaction();
        }
        if groups.iter().any(|g| {
            uuid::Uuid::parse_str(&g.id).is_err()
                || g.files.len() > 10
                || g.instructions.chars().count() > 8000
                || g.files.iter().try_fold(0usize, |size, f| size.checked_add(f.size)).is_none_or(|size| size > 5_000_000)
                || g.files.iter().any(|f| uuid::Uuid::parse_str(&f.id).is_err())
        }) {
            return Err(Fault::Corrupt);
        }
        // A crash between staging a deletion and saving metadata keeps the old record: restore its bytes before use.
        for group in &groups {
            let dir = self.chat_groups_dir().join(&group.id);
            restore_removal(&dir)?;
            for file in &group.files {
                restore_removal(&dir.join(&file.id))?;
            }
        }
        Ok(groups)
    }

    pub fn chat_groups_dir(&self) -> PathBuf {
        self.chat_groups.with_extension("")
    }

    pub fn save_chat_groups(&self, groups: &[ChatGroup]) -> Result<(), Fault> {
        let _move = self.group_move.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        self.recover_group_move_transaction()?;
        self.write(&self.chat_groups, &groups)
    }

    /// Remove membership and replace the area under one commit point, without touching the group's knowledge files.
    pub fn move_chat_to_project(
        &self,
        conversation: &Conversation,
        generation: u64,
        prepare: impl FnOnce(&Conversation) -> Result<(), String>,
    ) -> Result<bool, String> {
        let lock = self.snapshot_lock(&conversation.id);
        let mut parts = lock.parts.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let _move = self.group_move.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        self.recover_group_move_transaction().map_err(|e| e.key())?;
        let groups = self.chat_groups_locked().map_err(|e| e.key())?;
        lock.next.fetch_max(generation, std::sync::atomic::Ordering::Relaxed);
        let mut written = lock.written.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if *written == Some(u64::MAX) || !self.file(&conversation.id).try_exists().map_err(|_| Fault::Read.key())? {
            return Err(Fault::Corrupt.key().into());
        }
        if written.is_some_and(|last| last >= generation) {
            return Ok(false);
        }
        prepare(conversation)?;
        if !groups.iter().any(|group| group.conversation_ids.contains(&conversation.id)) {
            let record = records::prepare(&*self.disk, &self.conversations, conversation, &parts).map_err(|e| e.key())?;
            self.publish(&conversation.id, record, &mut parts, true).map_err(|e| e.key())?;
            *written = Some(generation);
            self.writes.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            self.written(self.file(&conversation.id), conversation);
            records::tidy(&self.conversations, &conversation.id, &parts);
            self.search.saved(conversation);
            return Ok(true);
        }
        let record = records::prepare(&*self.disk, &self.conversations, conversation, &parts).map_err(|e| e.key())?;
        let journal = self.chat_groups.with_file_name("chat-group-move.json");
        self.write(&journal, &GroupMove { conversation_id: conversation.id.clone(), groups: groups.clone() }).map_err(|e| e.key())?;
        let mut after = groups;
        for group in &mut after {
            group.conversation_ids.retain(|id| id != &conversation.id);
        }
        if let Err(error) = self.write(&self.chat_groups, &after) {
            // Atomic replacement failed: both original files are untouched.
            let _ = fs::remove_file(journal);
            return Err(error.key().into());
        }
        if let Err(error) = self.publish(&conversation.id, record, &mut parts, true) {
            // Keep the journal if rollback also fails, so the next reader retries before using membership.
            let _ = self.recover_group_move_locked(&conversation.id);
            return Err(error.key().into());
        }
        *written = Some(generation);
        self.writes.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.written(self.file(&conversation.id), conversation);
        records::tidy(&self.conversations, &conversation.id, &parts);
        // Area is now committed; recovery can only finish cleanup, never put this conversation back in its group.
        let _ = fs::remove_file(journal);
        self.search.saved(conversation);
        Ok(true)
    }

    fn read_group_move(&self) -> Result<Option<(GroupMove, crate::model::Area)>, Fault> {
        let journal = self.chat_groups.with_file_name("chat-group-move.json");
        let Some(pending) = read_checked::<GroupMove>(&journal)? else {
            return Ok(None);
        };
        if uuid::Uuid::parse_str(&pending.conversation_id).is_err() {
            return Err(Fault::Corrupt);
        }
        let conversation = records::main(&self.conversations, &pending.conversation_id)?.ok_or(Fault::Corrupt)?;
        Ok(Some((pending, conversation.area)))
    }

    pub fn recover_group_move(&self) -> Result<(), Fault> {
        let _move = self.group_move.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        self.recover_group_move_transaction()
    }

    fn recover_group_move_transaction(&self) -> Result<(), Fault> {
        loop {
            let Some(pending) = read_checked::<GroupMove>(&self.chat_groups.with_file_name("chat-group-move.json"))? else {
                return Ok(());
            };
            if uuid::Uuid::parse_str(&pending.conversation_id).is_err() {
                return Err(Fault::Corrupt);
            }
            let lock = self.snapshot_lock(&pending.conversation_id);
            let _write = lock.written.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if self.recover_group_move_locked(&pending.conversation_id)? {
                return Ok(());
            }
        }
    }

    fn recover_group_move_locked(&self, id: &str) -> Result<bool, Fault> {
        let Some((pending, area)) = self.read_group_move()? else { return Ok(true) };
        if pending.conversation_id != id {
            return Ok(false);
        }
        if area == crate::model::Area::Chat {
            self.write(&self.chat_groups, &pending.groups)?;
        }
        fs::remove_file(self.chat_groups.with_file_name("chat-group-move.json")).map_err(|e| Fault::of_write(&e))?;
        Ok(true)
    }

    /// A missing file is the defaults (full access). A file that cannot be read or understood (a hand edit, or values a newer
    /// build wrote) is never read as that: it asks before every change.
    pub fn settings(&self) -> Settings {
        let mut recovery = self.recovery_epoch.lock().unwrap_or_else(|e| e.into_inner());
        let read = read_checked::<SettingsFile>(&self.settings).map(|found| {
            let SettingsFile { mut settings, verbosity } = found.unwrap_or_default();
            let migrated = verbosity.is_some();
            if let Some(old) = verbosity {
                use crate::model::ReplyStyle;
                settings.reply_style.get_or_insert(match old {
                    LegacyVerbosity::Low => ReplyStyle::Short,
                    LegacyVerbosity::High => ReplyStyle::Explained,
                    LegacyVerbosity::Default | LegacyVerbosity::Medium => ReplyStyle::Default,
                });
            }
            settings.reply_style_text = settings.reply_style_text.as_deref().map(crate::model::clean_reply_style_text);
            // A list restored or edited on disk is read as the screen would have saved it.
            settings.programs_out_of_reach = settings.programs_out_of_reach.as_deref().map(crate::model::clean_programs);
            if let Some(epoch) = recovery.clone() {
                settings.grants_epoch = Some(epoch.clone());
                settings.permissions_revision = Some(epoch);
            }
            if migrated {
                // A read-only disk may defer the rewrite until the person's next successful save.
                let _ = self.write(&self.settings, &settings);
            }
            settings
        });
        match read {
            Ok(settings) => settings,
            // No earlier grant counts either: a new epoch, kept in memory and written by the next save.
            Err(_) => Settings {
                permissions: Some(crate::model::Permissions::Ask),
                grants_epoch: Some(recovery.get_or_insert_with(crate::model::new_epoch).clone()),
                permissions_revision: recovery.clone(),
                ..Settings::default()
            },
        }
    }

    /// Forgets the "Always allow" of every conversation on disk except the `loaded` ones, which the engine clears itself.
    pub fn clear_grants(&self, loaded: &dyn Fn(&str) -> bool) {
        let files = fs::read_dir(&self.conversations).into_iter().flatten().flatten();
        for entry in files.filter(|e| e.path().extension().is_some_and(|x| x == "json")) {
            // The main file has every field but the earlier messages.
            let id = entry.path().file_stem().map(|id| id.to_string_lossy().into_owned()).unwrap_or_default();
            let granted = records::main(&self.conversations, &id).ok().flatten().filter(|c| c.id == id && c.allow_always.is_some());
            if let Some(mut c) = granted.and_then(|_| self.whole(&id))
                && c.access.is_none()
                && !loaded(&c.id)
            {
                c.allow_always = None;
                c.allow_always_epochs.clear();
                // Silent on purpose: the epoch replaced in `save_settings` already voids these grants, so a file that stays
                // stale costs nothing and the person's mode change is not undone by it.
                self.save(&c);
            }
        }
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<(), Fault> {
        let mut recovery = self.recovery_epoch.lock().unwrap_or_else(|e| e.into_inner());
        self.write(&self.settings, settings)?;
        // The epoch in force is on disk now.
        *recovery = None;
        Ok(())
    }

    /// The person's own MCP servers (`own_servers`): a file of their own, so no read of the settings carries their values.
    pub fn own_servers(&self) -> Result<Vec<crate::own_servers::OwnServer>, Fault> {
        read_checked(&self.own_servers_file()).map(Option::unwrap_or_default)
    }

    pub fn save_own_servers(&self, servers: &[crate::own_servers::OwnServer]) -> Result<(), Fault> {
        let file = self.own_servers_file();
        if let Some(folder) = file.parent() {
            fs::create_dir_all(folder).map_err(|e| Fault::of_write(&e))?;
        }
        self.write(&file, &servers)
    }

    /// The models on this PC the person added (`local_models`), and the engine they chose for them.
    pub fn local_models(&self) -> Result<crate::local_models::LocalModels, Fault> {
        read_checked(&self.settings.with_file_name(crate::local_models::FILE)).map(Option::unwrap_or_default)
    }

    pub fn save_local_models(&self, models: &crate::local_models::LocalModels) -> Result<(), Fault> {
        self.write(&self.settings.with_file_name(crate::local_models::FILE), models)
    }

    fn own_servers_file(&self) -> PathBuf {
        self.settings.with_file_name(crate::own_servers::FOLDER).join("servers.json")
    }

    fn quarantine(&self) -> PathBuf {
        self.budget.with_file_name("budget.json.quarantine")
    }

    /// Reads `budget.json`; a damaged file is copied aside once, as evidence, before the error is returned.
    fn read_ledger(&self) -> Result<Ledger, Fault> {
        let checked = read_checked::<Ledger>(&self.budget).and_then(|found| {
            let ledger = found.unwrap_or_default();
            if crate::project_budget::Budget::load(&ledger).is_err()
                || crate::model::Vendor::ALL.iter().any(|v| ledger.of(*v).own_spend.values().any(|cost| !cost.is_finite() || *cost < 0.0))
            {
                return Err(Fault::Corrupt);
            }
            Ok(ledger)
        });
        match checked {
            Ok(mut ledger) => {
                ledger.sanitize();
                Ok(ledger)
            }
            Err(Fault::Corrupt) => {
                if !self.quarantine().exists() {
                    drop(fs::copy(&self.budget, self.quarantine()));
                }
                Err(Fault::Corrupt)
            }
            Err(e) => Err(e),
        }
    }

    pub fn recents(&self) -> Recents {
        read::<Recents>(&self.recents).unwrap_or_default().bounded()
    }

    pub fn save_recents(&self, recents: &Recents) -> Result<(), Fault> {
        self.write(&self.recents, recents)
    }

    /// Called under the engine lock. Damaged derived records rebuild without touching approval records.
    pub fn refresh_rules(&self, project: &str, folder: &Path) -> Result<crate::project_rules::Facts, &'static str> {
        let mut all: BTreeMap<String, crate::project_rules::Record> = read(&self.rules_sources).unwrap_or_default();
        let (record, facts) = crate::project_rules::refresh_cached(folder, all.get(project))?;
        if all.get(project) != Some(&record) {
            all.insert(project.into(), record);
            self.write(&self.rules_sources, &all).map_err(|e| e.key())?;
        }
        Ok(facts)
    }

    fn adoptions_checked(&self) -> Result<Adoptions, Fault> {
        let all: Adoptions = read_checked(&self.adoptions)?.unwrap_or_default();
        if all.iter().any(|(id, kinds)| {
            !crate::model::valid_id(id) || kinds.values().any(|record| record.version != 1 || !record.root.is_absolute())
        }) {
            return Err(Fault::Corrupt);
        }
        Ok(all)
    }

    /// Person-only approval, called under the engine lock; never exposed as an agent tool. No project file is written.
    pub fn approve_adopted_file(&self, project: &str, root: &Path, kind: AdoptedKind, target: &str) -> Result<(), &'static str> {
        if kind == AdoptedKind::Tasks || !crate::model::valid_id(project) || !root.is_absolute() {
            return Err("error.memory.refused");
        }
        crate::project_memory::read_adopted_source(root, target)?;
        self.save_adoption(project, root, kind, target)
    }

    /// Person-only location approval; repository content grants no authority over the folder's words.
    pub fn approve_adopted_tasks(&self, project: &str, root: &Path, target: &str) -> Result<(), &'static str> {
        if !crate::model::valid_id(project) || !root.is_absolute() {
            return Err("error.memory.refused");
        }
        crate::project_memory::read_adopted_tasks(root, target)?;
        self.save_adoption(project, root, AdoptedKind::Tasks, target)
    }

    fn save_adoption(&self, project: &str, root: &Path, kind: AdoptedKind, target: &str) -> Result<(), &'static str> {
        let mut all = self.adoptions_checked().map_err(Fault::key)?;
        all.entry(project.into()).or_default().insert(kind, AdoptedFile { version: 1, root: root.into(), target: target.into() });
        fs::create_dir_all(self.adoptions.parent().expect("fixed record parent")).map_err(|e| Fault::of_write(&e).key())?;
        self.write(&self.adoptions, &all).map_err(Fault::key)
    }

    /// Reopen the approved location on every read; neither repository text nor another project can redirect it.
    pub fn read_adopted_file(&self, project: &str, root: &Path, kind: AdoptedKind) -> Result<Option<String>, &'static str> {
        if kind == AdoptedKind::Tasks {
            return Err("error.memory.refused");
        }
        let all = self.adoptions_checked().map_err(Fault::key)?;
        let Some(record) = all.get(project).and_then(|kinds| kinds.get(&kind)) else { return Ok(None) };
        if record.root != root {
            return Err("error.memory.refused");
        }
        crate::project_memory::read_adopted_source(root, &record.target).map(Some)
    }

    /// Revalidate the approved task folder and every opened file on each read.
    pub fn read_adopted_tasks(&self, project: &str, root: &Path) -> Result<Option<crate::project_memory::AdoptedTasks>, &'static str> {
        let all = self.adoptions_checked().map_err(Fault::key)?;
        let Some(record) = all.get(project).and_then(|kinds| kinds.get(&AdoptedKind::Tasks)) else { return Ok(None) };
        if record.root != root {
            return Err("error.memory.refused");
        }
        crate::project_memory::read_adopted_tasks(root, &record.target).map(Some)
    }

    /// The decisions the person kept (R16), as item identities and content hashes, or legacy body-only hashes. They live here and
    /// not in the project, so no agent can write a review. A missing or damaged file keeps nothing: decisions read "not
    /// reviewed" again.
    pub fn kept_decisions(&self, project: &str) -> Vec<KeptDecision> {
        self.kept_decisions_reader(project)()
    }

    /// Damaged provenance approves nothing. Read on the worker, with no retained cache or watcher.
    pub fn approved_learning_reader(&self, project: &str) -> impl FnOnce() -> LearningRecords + Send + 'static + use<> {
        let (path, project) = (self.learning_kept.clone(), project.to_string());
        move || read::<BTreeMap<String, LearningRecords>>(&path).unwrap_or_default().remove(&project).unwrap_or_default()
    }

    /// Called under the engine lock; a failed write never reports an approval as saved.
    pub fn keep_learning(&self, project: &str, kind: LearningKind, hash: String) -> Result<(), Fault> {
        let mut all: BTreeMap<String, LearningRecords> = read_checked(&self.learning_kept)?.unwrap_or_default();
        let hashes = all.entry(project.into()).or_default().entry(kind).or_default();
        if !hashes.contains(&hash) {
            hashes.push(hash);
        }
        fs::create_dir_all(self.learning_kept.parent().expect("record has a parent")).map_err(|e| Fault::of_write(&e))?;
        self.write(&self.learning_kept, &all)
    }

    /// Revoke before editing the project; an unreadable record must never let an old approval survive a deletion.
    pub fn revoke_learning(&self, project: &str, kind: LearningKind, hash: &str) -> Result<(), Fault> {
        let mut all: BTreeMap<String, LearningRecords> = read_checked(&self.learning_kept)?.unwrap_or_default();
        let Some(hashes) = all.get_mut(project).and_then(|records| records.get_mut(&kind)) else { return Ok(()) };
        let before = hashes.len();
        hashes.retain(|kept| kept != hash);
        if hashes.len() == before {
            return Ok(());
        }
        self.write(&self.learning_kept, &all)
    }

    /// The project skills that may load (R606): each skill's folder name and the hashes of the files Faber wrote or the
    /// person turned on. Kept here and not in the project, so no agent and no repository can write an approval. Read on a
    /// worker; a missing or damaged file approves nothing.
    pub fn kept_skills_reader(&self, project: &str) -> impl FnOnce() -> SkillRecords + Send + 'static + use<> {
        let (path, project) = (self.skills_kept.clone(), project.to_string());
        move || read::<BTreeMap<String, SkillRecords>>(&path).unwrap_or_default().remove(&project).unwrap_or_default()
    }

    /// Called under the engine lock; a failed write never reports an approval as saved. The newest hashes are kept, so a
    /// copy of the project made a few versions ago still finds its own.
    pub fn keep_skill(&self, project: &str, name: &str, hash: String) -> Result<(), Fault> {
        let mut all: BTreeMap<String, SkillRecords> = read_checked(&self.skills_kept)?.unwrap_or_default();
        let hashes = all.entry(project.into()).or_default().entry(name.into()).or_default();
        hashes.retain(|kept| *kept != hash);
        hashes.push(hash);
        let extra = hashes.len().saturating_sub(SKILL_HASHES);
        hashes.drain(..extra);
        fs::create_dir_all(self.skills_kept.parent().expect("record has a parent")).map_err(|e| Fault::of_write(&e))?;
        self.write(&self.skills_kept, &all)
    }

    /// Turning a skill off or removing it: every hash goes, before the project is touched. An unreadable record is an
    /// error, never a skill left in use.
    pub fn revoke_skill(&self, project: &str, name: &str) -> Result<(), Fault> {
        let mut all: BTreeMap<String, SkillRecords> = read_checked(&self.skills_kept)?.unwrap_or_default();
        if all.get_mut(project).and_then(|skills| skills.remove(name)).is_none() {
            return Ok(());
        }
        self.write(&self.skills_kept, &all)
    }

    /// A project's lessons for a session or a list, read when the closure is called. A missing or damaged record gives none:
    /// nothing unapproved can come out of a file Faber cannot read.
    pub fn lessons_reader(&self, project: &str) -> impl FnOnce() -> Vec<crate::lessons::Lesson> + Send + 'static + use<> {
        let (path, project) = (self.lessons.clone(), project.to_string());
        move || read::<BTreeMap<String, Vec<crate::lessons::Lesson>>>(&path).unwrap_or_default().remove(&project).unwrap_or_default()
    }

    /// A project's lessons before a change. A record that cannot be read is an error, never an empty list a save would
    /// then write over the lessons the person has.
    pub fn lessons(&self, project: &str) -> Result<Vec<crate::lessons::Lesson>, Fault> {
        let mut all: BTreeMap<String, Vec<crate::lessons::Lesson>> = read_checked(&self.lessons)?.unwrap_or_default();
        Ok(all.remove(project).unwrap_or_default())
    }

    /// Called under the engine lock with the list `lessons` gave; a failed write never reports a lesson as kept.
    pub fn save_lessons(&self, project: &str, mut lessons: Vec<crate::lessons::Lesson>) -> Result<(), Fault> {
        let mut all: BTreeMap<String, Vec<crate::lessons::Lesson>> = read_checked(&self.lessons)?.unwrap_or_default();
        crate::lessons::trim(&mut lessons);
        if lessons.is_empty() {
            all.remove(project);
        } else {
            all.insert(project.into(), lessons);
        }
        fs::create_dir_all(self.lessons.parent().expect("record has a parent")).map_err(|e| Fault::of_write(&e))?;
        self.write(&self.lessons, &all)
    }

    /// `kept_decisions` for a worker: the file is read when the closure is called, away from the engine lock.
    pub fn kept_decisions_reader(&self, project: &str) -> impl FnOnce() -> Vec<KeptDecision> + Send + 'static {
        let (path, project) = (self.decisions_kept.clone(), project.to_string());
        move || read::<BTreeMap<String, Vec<KeptDecision>>>(&path).unwrap_or_default().remove(&project).unwrap_or_default()
    }

    /// `kept_decisions` for taking a review back, where a file that cannot be read is an error, as for Keep: one unreadable now,
    /// or damaged for this version (a newer one may read it), may still hold the review.
    pub fn kept_decisions_now(&self, project: &str) -> Result<Vec<KeptDecision>, Fault> {
        Ok(read_checked::<BTreeMap<String, Vec<KeptDecision>>>(&self.decisions_kept)?
            .unwrap_or_default()
            .remove(project)
            .unwrap_or_default())
    }

    /// Called under the engine lock: a stale listing must never overwrite a newer Keep.
    pub fn migrate_kept_decisions(&self, project: &str, expected: &[KeptDecision], upgraded: &[KeptDecision]) -> Result<bool, Fault> {
        let mut all: BTreeMap<String, Vec<KeptDecision>> = read_checked(&self.decisions_kept)?.unwrap_or_default();
        let Some(current) = all.get_mut(project).filter(|current| current.as_slice() == expected) else { return Ok(false) };
        *current = upgraded.to_vec();
        self.write(&self.decisions_kept, &all)?;
        Ok(true)
    }

    /// Adds one kept decision without discarding older approvals. Projects that are gone (not in `live`) are dropped.
    pub fn keep_decision(&self, project: &str, record: KeptDecision, live: &[String]) -> Result<(), Fault> {
        let mut all = read_checked::<BTreeMap<String, Vec<KeptDecision>>>(&self.decisions_kept)?.unwrap_or_default();
        all.retain(|id, _| live.contains(id));
        let kept = all.entry(project.into()).or_default();
        kept.retain(|older| !older.matches(&record));
        kept.push(record);
        self.write(&self.decisions_kept, &all)
    }

    /// What Faber remembers about each vendor's quota, for Chat and Auto. A missing, damaged or unreadable file is an empty
    /// ledger: it only holds what was learned, and learning starts again.
    pub fn ledger(&self) -> Ledger {
        self.read_ledger().unwrap_or_default()
    }

    /// The same ledger for decisions that admit spending. A damaged file is an error, and stays one while its quarantined
    /// copy exists, even after Chat has saved a fresh ledger over it: damaged safety data never becomes an empty budget.
    pub fn ledger_checked(&self) -> Result<Ledger, Fault> {
        let ledger = self.read_ledger()?;
        if self.quarantine().exists() {
            return Err(Fault::Corrupt);
        }
        Ok(ledger)
    }

    /// What Auto learned from the person's redone and kept answers. A missing, damaged or unreadable file is nothing learned: it
    /// only holds a nudge, and learning starts again.
    pub fn auto_learned(&self) -> crate::auto_learned::Learned {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
        read::<crate::auto_learned::Learned>(&self.auto_learned).unwrap_or_default().sanitized(now)
    }

    pub fn save_auto_learned(&self, learned: &crate::auto_learned::Learned) -> Result<(), Fault> {
        self.write(&self.auto_learned, learned)
    }

    /// What each tool's last version broke of Faber's (`sentinels`); a missing or unreadable file knows nothing yet.
    pub fn tool_checks(&self) -> crate::sentinels::ToolChecks {
        read::<crate::sentinels::ToolChecks>(&self.tool_checks).unwrap_or_default().sanitized()
    }

    pub fn save_tool_checks(&self, checks: &crate::sentinels::ToolChecks) -> Result<(), Fault> {
        self.write(&self.tool_checks, checks)
    }

    /// Compact on purpose: it is rewritten often and a person never has to read it.
    pub fn save_ledger(&self, ledger: &Ledger) -> Result<(), Fault> {
        if self.owner_required && self.budget_owner.lock().unwrap_or_else(|e| e.into_inner()).is_none() {
            return Err(Fault::Write);
        }
        replace(&*self.disk, &self.budget, serde_json::to_string(ledger).expect("plain data always serializes").as_bytes())
    }
}

fn restore_removal(path: &Path) -> Result<(), Fault> {
    let staged = path.with_extension("removing");
    if !path.exists() && staged.exists() {
        fs::rename(staged, path).map_err(|e| Fault::of_write(&e))?;
    }
    Ok(())
}

// ponytail: size cap, rotate if it ever matters.
const CACHE_HEALTH_MAX: u64 = 1_000_000;

/// Adds one line to a local log that nothing reads back for sending: it stops growing at `max` bytes and a failed write is
/// ignored, so it can never break a turn.
pub fn append_bounded(path: &Path, max: u64, line: &serde_json::Value) {
    use std::io::Write;
    if fs::metadata(path).is_ok_and(|m| m.len() >= max) {
        return;
    }
    let _ = fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut f| f.write_all(format!("{line}\n").as_bytes()));
}

impl Store {
    /// Adds one line to the local cache-health log. Nothing reads it back and nothing sends it anywhere.
    pub fn log_cache_health(&self, line: &serde_json::Value) {
        append_bounded(&self.cache_health, CACHE_HEALTH_MAX, line);
    }
}

/// Windows lets an antivirus or indexer hold a file it has just seen for a few milliseconds, and a rename or delete of its
/// folder then fails with access denied or a sharing violation. Waits for the next try: `None` for any other error, system or
/// attempt past the bound (about 0.9 s in all).
fn busy_delay(windows: bool, error: &io::Error, attempt: u32) -> Option<std::time::Duration> {
    let busy = error.kind() == io::ErrorKind::PermissionDenied || matches!(error.raw_os_error(), Some(5 | 32));
    (windows && busy && attempt < 8).then(|| std::time::Duration::from_millis(25 * u64::from(attempt + 1)))
}

fn retry_with<T>(windows: bool, sleep: impl Fn(std::time::Duration), mut op: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut attempt = 0;
    loop {
        match op() {
            Err(error) if let Some(wait) = busy_delay(windows, &error, attempt) => {
                sleep(wait);
                attempt += 1;
            }
            done => return done,
        }
    }
}

/// Runs a file operation of the store again while Windows reports the file busy; the last error is never hidden. Blocks the
/// thread for up to about 0.9 s, and only while Windows reports the file busy: on a blocking worker, or for a conversation's
/// save and removal on the engine thread under its lock (`store::replace`).
pub fn retry_busy<T>(op: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    retry_with(cfg!(windows), std::thread::sleep, op)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stable_saved_reply_uses_the_index_and_keeps_the_same_words_and_state() {
        use crate::history::ProjectHistory;

        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut saved: Conversation = serde_json::from_value(serde_json::json!({
            "id":"saved", "title":"Saved", "area":"project", "projectId":"local", "createdAt":1, "updatedAt":4, "archivedAt":5,
            "messages":[{"id":"one","role":"assistant","text":"Earlier","at":1},
                {"id":"two","role":"assistant","text":"Latest","at":2,
                    "wrapUp":{"recap":"Recap","done":false,"ask":"Resume?","actions":["Resume"]}},
                {"id":"three","role":"user","text":"Later request","at":3}]
        }))
        .unwrap();
        saved.compacting = true;
        saved.stopped = true;
        store.save_checked(&saved).unwrap();
        let (read, version) = store.project_history_record(&saved.id, "local").unwrap();
        let ProjectHistory::Latest(read) = read else { panic!("the saved latest reply did not use the index") };
        assert!(store.history_version_is_current(&saved.id, version));
        assert_eq!(read.id, "two");
        assert_eq!(read.title, "Saved");
        assert_eq!(read.words, saved.messages[1].said());
        assert_eq!(read.state, crate::conversation_state::saved_state(&saved));
        assert!(store.project_history_record(&saved.id, "another").is_none());
        assert!(matches!(Store::new(dir.path()).project_history_record(&saved.id, "local"), Some((ProjectHistory::Complete(_), _))));

        let tool = serde_json::from_value(serde_json::json!({"id":"uncounted","name":"Helper","input":null})).unwrap();
        store.transcripts.append_call(&saved.id, "two", &tool).unwrap();
        let ProjectHistory::Complete(recovered) = store.project_history_record(&saved.id, "local").unwrap().0 else {
            panic!("a new journaled call must use recovery")
        };
        assert_eq!(recovered.messages[1].tools.as_ref().unwrap()[0].id, "uncounted");
    }

    #[test]
    fn a_saved_reply_with_a_pending_plan_decision_uses_the_complete_record() {
        use crate::history::ProjectHistory;

        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let saved: Conversation = serde_json::from_value(serde_json::json!({
            "id":"plan", "title":"Plan", "area":"project", "projectId":"local", "createdAt":1, "updatedAt":2,
            "messages":[{"id":"reply","role":"assistant","text":"A pending plan","at":2,"vendor":"codex","status":"done",
                "permissions":[{"requestId":"decision","tool":"ExitPlanMode","input":{}}]}]
        }))
        .unwrap();
        store.save_checked(&saved).unwrap();
        let ProjectHistory::Complete(read) = store.project_history_record(&saved.id, "local").unwrap().0 else {
            panic!("a pending decision must use the full state rules")
        };
        assert_eq!(read.messages[0].permissions.as_ref().unwrap()[0].tool, "ExitPlanMode");
    }

    #[test]
    fn saved_history_pages_recover_only_the_selected_transcript_steps() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut saved: Conversation = serde_json::from_value(serde_json::json!({
            "id":"saved", "title":"Saved", "area":"project", "projectId":"local", "createdAt":1, "updatedAt":2,
            "messages":[{"id":"one","role":"assistant","text":"Earlier","at":1}, {"id":"two","role":"assistant","text":"Selected","at":2}]
        }))
        .unwrap();
        store.save_checked(&saved).unwrap();
        for (message, call) in [("one", "helper-one"), ("two", "helper-two")] {
            let tool = serde_json::from_value(serde_json::json!({"id":call,"name":"Helper","input":null})).unwrap();
            store.transcripts.append_call(&saved.id, message, &tool).unwrap();
        }
        let page = store.history_page(&saved.id, 1, 1, Some("local")).unwrap();
        assert_eq!(page.count, 2);
        assert_eq!(page.messages.len(), 1);
        let tools = page.messages[0].tools.as_ref().unwrap();
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].id, "helper-two");
        assert!(store.history_is_current(&page));
        for count in [Some(2), None, Some(1)] {
            store.summaries.lock().unwrap().get_mut(&store.file(&saved.id)).unwrap().1.message_count = count;
            let tail = store.history_tail(&saved.id, 1).unwrap();
            assert_eq!(tail.count, 2);
            assert_eq!(tail.messages.len(), 1);
            assert_eq!(tail.messages[0].id, "two");
            assert_eq!(tail.messages[0].tools.as_ref().unwrap()[0].id, "helper-two");
        }
        saved.project_id = Some("different".into());
        store.save_checked(&saved).unwrap();
        assert!(!store.history_is_current(&page));
        assert!(store.history_page(&saved.id, 1, 1, Some("foreign")).is_none());
        assert!(store.history_page("../saved", 0, 1, None).is_none());
    }

    #[test]
    fn a_project_listing_rechecks_scope_and_accounts_for_recovered_edits() {
        use crate::conversation_state::State;
        use crate::transcript::{TranscriptEntry, TranscriptKind};

        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut saved: Conversation = serde_json::from_value(serde_json::json!({
            "id":"saved", "title":"Saved", "area":"project", "projectId":"local", "createdAt":1, "updatedAt":2,
            "messages":[{"id":"reply","role":"assistant","text":"Answer","at":2,"tools":[
                {"id":"helper","name":"Helper","input":null,"transcript":{"pages":0,"failed":false}}
            ]}]
        }))
        .unwrap();
        saved.compacting = true;
        assert_eq!(crate::conversation_state::state_of(false, &saved), State::Working);
        store.save_checked(&saved).unwrap();
        let row = store.list().pop().unwrap();
        assert_eq!(store.listed_project_detail(&row, "local"), Some((State::Concluded, None)));
        assert!(store.listed_project_detail(&row, "outside").is_none());
        let wrong_title = Summary { title: "Old title".into(), ..row.clone() };
        let wrong_date = Summary { updated_at: 1, ..row.clone() };
        assert!(store.listed_project_detail(&wrong_title, "local").is_none());
        assert!(store.listed_project_detail(&wrong_date, "local").is_none());

        let edit = serde_json::from_value(serde_json::json!({
            "id":"edit","name":"Write","input":{"file_path":"result.md"},"parent":"helper","ok":true
        }))
        .unwrap();
        store.transcripts.append_tool("saved", "helper", 0, &edit).unwrap();
        store
            .transcripts
            .append_page(
                "saved",
                "helper",
                0,
                &[TranscriptEntry { at: 0, kind: TranscriptKind::Tool, tool: Some("edit".into()), text: String::new() }],
            )
            .unwrap();
        assert_eq!(store.listed_project_detail(&row, "local"), Some((State::Unconcluded, None)));
        let recovered = store.get("saved").unwrap();
        let positions = crate::transcript::TranscriptStore::page_positions(&recovered.messages);
        assert!(!store.transcripts.has_more("saved", Some(&positions)));
        let late = serde_json::from_value(serde_json::json!({
            "id":"late-helper","name":"Helper","input":null,"transcript":{"pages":0,"failed":false}
        }))
        .unwrap();
        store.transcripts.append_call("saved", "reply", &late).unwrap();
        assert!(store.transcripts.has_more("saved", Some(&positions)));

        saved.archived_at = Some(3);
        store.save_checked(&saved).unwrap();
        let archived = store.list().pop().unwrap();
        assert!(store.listed_project_detail(&archived, "local").is_none());
        saved.archived_at = None;
        saved.temporary = true;
        store.save_checked(&saved).unwrap();
        assert!(store.list().is_empty());
        assert!(store.listed_project_detail(&row, "local").is_none());

        saved.temporary = false;
        saved.project_id = Some("outside".into());
        Store::new(dir.path()).save_checked(&saved).unwrap();
        assert!(store.listed_project_detail(&row, "local").is_none());
        let moved = store.list().pop().unwrap();
        assert!(store.listed_project_detail(&moved, "local").is_none());

        saved.id = "not-the-file-name".into();
        fs::write(store.file("saved"), Store::snapshot(&saved)).unwrap();
        let mismatched = store.list().pop().unwrap();
        assert!(store.listed_project_detail(&mismatched, "outside").is_none());
        assert!(store.listed_project_detail(&moved, "outside").is_none());
    }

    #[test]
    fn temporary_chat_delete_guard_preserves_ordinary_and_mismatched_records() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut chat: Conversation = serde_json::from_value(serde_json::json!({
            "id": "ordinary", "title": "keep", "area": "chat", "createdAt": 0, "updatedAt": 0, "messages": []
        }))
        .unwrap();
        store.save_checked(&chat).unwrap();
        let before = fs::read(store.file("ordinary")).unwrap();
        assert_eq!(store.remove_temporary_checked("ordinary"), Err(Fault::Corrupt));
        assert_eq!(fs::read(store.file("ordinary")).unwrap(), before);
        chat.id = "temporary".into();
        chat.temporary = true;
        store.save_checked(&chat).unwrap();
        fs::copy(store.file("temporary"), store.file("mismatch")).unwrap();
        assert_eq!(store.remove_temporary_checked("mismatch"), Err(Fault::Corrupt));
        assert!(store.file("mismatch").exists());
        store.remove_temporary_checked("temporary").unwrap();
        assert!(!store.file("temporary").exists());
        assert_eq!(fs::read(store.file("ordinary")).unwrap(), before);
    }

    #[test]
    fn temporary_conversations_are_not_listed() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut chat: Conversation = serde_json::from_value(serde_json::json!({
            "id": "private", "title": "private", "area": "chat", "createdAt": 0, "updatedAt": 0, "messages": []
        }))
        .unwrap();
        chat.temporary = true;
        store.save_checked(&chat).unwrap();
        chat.id = "ordinary".into();
        chat.temporary = false;
        store.save_checked(&chat).unwrap();
        let ordinary_file = dir.path().join("conversations/ordinary.json");
        let ordinary_bytes = fs::read(&ordinary_file).unwrap();
        assert_eq!(store.list().iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["ordinary"]);
        let reopened = Store::new(dir.path());
        assert_eq!(reopened.list().iter().map(|row| row.id.as_str()).collect::<Vec<_>>(), ["ordinary"]);
        assert_eq!(reopened.get("ordinary").unwrap(), chat);
        assert_eq!(fs::read(ordinary_file).unwrap(), ordinary_bytes, "listing and reopening never rewrite ordinary conversations");
        assert!(reopened.get("private").unwrap().temporary, "this slice filters without deleting any conversation");
    }

    #[test]
    fn a_list_during_a_save_never_reads_the_conversation_being_written() {
        use std::sync::mpsc::{Receiver, Sender, channel};
        /// Stops the second save once its file is in place and its row is not known yet.
        struct Held(std::sync::atomic::AtomicUsize, Sender<()>, Mutex<Receiver<()>>);
        impl Disk for Held {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                RealDisk.write(path, bytes)
            }
            fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
                RealDisk.rename(from, to)?;
                if self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 1 {
                    self.1.send(()).unwrap();
                    self.2.lock().unwrap().recv_timeout(std::time::Duration::from_secs(20)).unwrap();
                }
                Ok(())
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let ((entered, seen), (release, wait)) = (channel(), channel());
        let store = Store::with_disk(dir.path(), Arc::new(Held(0.into(), entered, Mutex::new(wait))));
        let chat = |title: &str| -> Conversation {
            serde_json::from_value(
                serde_json::json!({ "id": "chat", "title": title, "area": "chat", "createdAt": 0, "updatedAt": 1, "messages": [] }),
            )
            .unwrap()
        };
        let title = || store.list().into_iter().map(|row| row.title).collect::<Vec<_>>();
        store.save_checked(&chat("Before")).unwrap();
        std::thread::scope(|scope| {
            let save = scope.spawn(|| store.save_checked(&chat("After, and longer")));
            seen.recv_timeout(std::time::Duration::from_secs(20)).unwrap();
            let during = title();
            release.send(()).unwrap();
            save.join().unwrap().unwrap();
            assert_eq!(during, ["Before"], "the row it knew, without opening the new file");
        });
        assert_eq!(title(), ["After, and longer"]);
    }

    #[test]
    fn a_reopened_store_lists_from_the_kept_list_and_reads_only_changed_files() {
        let dir = tempfile::tempdir().unwrap();
        let chat = |id: &str, title: &str, temporary: bool| -> Conversation {
            serde_json::from_value(serde_json::json!({
                "id": id, "title": title, "area": "chat", "createdAt": 0, "updatedAt": 1, "messages": [], "temporary": temporary
            }))
            .unwrap()
        };
        let store = Store::new(dir.path());
        for conversation in [chat("kept", "Kept", false), chat("changed", "Before", false), chat("private", "Private", true)] {
            store.save_checked(&conversation).unwrap();
        }
        let titles = |store: &Store| store.list().into_iter().map(|row| (row.id, row.title)).collect::<BTreeMap<_, _>>();
        assert_eq!(titles(&store).len(), 2);
        store.keep_list(true);
        drop(store);
        // The same length and time as before, with nothing readable in it: only a row kept on disk can still name it.
        let kept = dir.path().join("conversations/kept.json");
        let (len, modified) = (fs::metadata(&kept).unwrap().len(), fs::metadata(&kept).unwrap().modified().unwrap());
        fs::write(&kept, vec![b' '; len as usize]).unwrap();
        fs::OpenOptions::new().write(true).open(&kept).unwrap().set_modified(modified).unwrap();
        // A file changed since is read again.
        Store::new(dir.path()).save_checked(&chat("changed", "After", false)).unwrap();
        let reopened = Store::new(dir.path());
        assert_eq!(
            titles(&reopened),
            BTreeMap::from([("changed".to_string(), "After".to_string()), ("kept".to_string(), "Kept".to_string())]),
            "the temporary conversation stays out of the list after a restart too"
        );
        // A list file written by another build is not trusted: every file is read.
        let file = dir.path().join("conversation-list.json");
        let mut written: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        written["build"] = "another".into();
        fs::write(&file, serde_json::to_vec(&written).unwrap()).unwrap();
        let rows = Store::new(dir.path()).list();
        assert!(rows.iter().all(|row| row.title != "Kept"), "the unreadable file is never listed from the old rows");
        // A time no file can have is not trusted either, and never stops the list.
        written["build"] = build_id().into();
        for row in written["rows"].as_array_mut().unwrap() {
            row["modified"] = serde_json::json!([u64::MAX, 999_999_999]);
        }
        fs::write(&file, serde_json::to_vec(&written).unwrap()).unwrap();
        assert!(Store::new(dir.path()).list().iter().all(|row| row.title != "Kept"));
    }

    #[test]
    fn startup_reuses_the_kept_list_and_scans_changed_conversations() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let passive = serde_json::json!({
            "id": "passive", "title": "Passive", "area": "chat", "createdAt": 0, "updatedAt": 1, "messages": [],
            "extra": {"keepGoing": {}, "startedBy": "another", "waitingOn": {}}
        });
        let active = serde_json::json!({
            "id": "active", "title": "Active", "area": "project", "createdAt": 0, "updatedAt": 1, "messages": [],
            "keepGoing": {"turns": 0, "failed": 0}, "startedBy": "parent", "waitingOn": {"since": 1, "until": 2}
        });
        // Listing sees the top-level fields only, even when the same names occur in nested data.
        fs::write(store.file("passive"), serde_json::to_vec(&passive).unwrap()).unwrap();
        fs::write(store.file("active"), serde_json::to_vec(&active).unwrap()).unwrap();
        assert_eq!(store.list().len(), 2);
        store.keep_list(true);
        assert!(store.kept_list.file.is_file());
        let scan = Store::new(dir.path()).start_scan();
        assert_eq!(scan.keep_going, ["active"]);
        assert_eq!(scan.started_by, ["active"]);
        assert_eq!(scan.waiting_on, ["active"]);
        let mut changed = passive;
        changed.as_object_mut().unwrap().remove("extra");
        changed["waitingOn"] = serde_json::json!({"since": 1, "until": 2, "note": "Check again after the conversation changes"});
        let bytes = serde_json::to_vec(&changed).unwrap();
        assert_ne!(fs::metadata(store.file("passive")).unwrap().len(), bytes.len() as u64);
        fs::write(store.file("passive"), bytes).unwrap();
        let mut scan = Store::new(dir.path()).start_scan();
        scan.waiting_on.sort();
        assert_eq!(scan.keep_going, ["active"]);
        assert_eq!(scan.started_by, ["active"]);
        assert_eq!(scan.waiting_on, ["active", "passive"]);
    }

    #[test]
    fn startup_child_state_rechecks_a_changed_record() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let mut record = serde_json::json!({
            "id": "member", "title": "Worker", "area": "project", "createdAt": 0, "updatedAt": 1, "messages": [],
            "startedBy": "lead", "keepGoing": {"turns": 0, "failed": 0}
        });
        let path = store.file("member");
        fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
        assert_eq!(store.list().len(), 1);
        store.keep_list(true);
        drop(store);

        let store = Store::new(dir.path());
        assert_eq!(store.start_scan().started_by, ["member"]);
        assert_eq!(store.child_on_start("member"), Some(("lead".into(), ChildOnStart::Active)));
        record["startedBy"] = serde_json::json!("another-lead");
        record["pendingParentReport"] = serde_json::json!(true);
        fs::write(&path, serde_json::to_vec(&record).unwrap()).unwrap();
        assert_eq!(store.child_on_start("member"), Some(("another-lead".into(), ChildOnStart::OwesReport)));
    }

    #[test]
    fn store_snapshot_and_recovery_hold_the_move_lock_during_writes() {
        struct CheckingDisk(Mutex<Option<std::sync::Weak<Store>>>, std::sync::atomic::AtomicUsize);
        impl Disk for CheckingDisk {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                let store = self.0.lock().unwrap().as_ref().unwrap().upgrade().unwrap();
                assert!(store.group_move.try_lock().is_err());
                self.1.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                RealDisk.write(path, bytes)
            }
            fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
                RealDisk.rename(from, to)
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let disk = Arc::new(CheckingDisk(Mutex::new(None), Default::default()));
        let store = Arc::new(Store::with_disk(dir.path(), disk.clone()));
        *disk.0.lock().unwrap() = Some(Arc::downgrade(&store));
        let id = uuid::Uuid::new_v4().to_string();
        let conversation: Conversation = serde_json::from_value(serde_json::json!({
            "id": id, "title": "chat", "area": "chat", "createdAt": 0, "updatedAt": 0, "messages": []
        }))
        .unwrap();
        store.save_checked(&conversation).unwrap();
        fs::write(dir.path().join("chat-group-move.json"), serde_json::json!({"conversationId": id, "groups": []}).to_string()).unwrap();
        store.chat_groups().unwrap();
        assert_eq!(disk.1.load(std::sync::atomic::Ordering::SeqCst), 2);
    }

    #[test]
    fn move_rejects_a_newer_snapshot_and_accepts_a_fresh_retry() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let id = uuid::Uuid::new_v4().to_string();
        let mut conversation: Conversation = serde_json::from_value(serde_json::json!({
            "id": id, "title": "old", "area": "chat", "createdAt": 0, "updatedAt": 0, "messages": []
        }))
        .unwrap();
        store.save_checked(&conversation).unwrap();
        let stale_generation = store.next_generation(&id);
        conversation.title = "new".into();
        store.save_checked(&conversation).unwrap();
        let mut moved = conversation.clone();
        moved.title = "old".into();
        moved.area = crate::model::Area::Project;
        assert!(!store.move_chat_to_project(&moved, stale_generation, |_| Ok(())).unwrap());
        assert_eq!(store.get(&id).unwrap().title, "new");
        let generation = store.next_generation(&id);
        moved.title = conversation.title;
        let writes = store.conversation_writes();
        assert!(store.move_chat_to_project(&moved, generation, |_| Ok(())).unwrap());
        assert_eq!(store.conversation_writes(), writes + 1);
        assert_eq!(store.get(&id).unwrap().title, "new");
        moved.title = "later".into();
        store.save_checked(&moved).unwrap();
        assert_eq!(store.get(&id).unwrap().title, "later");
    }

    #[test]
    fn move_serializes_different_conversations() {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::new(dir.path()));
        let conversation = |id: &str| -> Conversation {
            serde_json::from_value(serde_json::json!({
                "id": id, "title": id, "area": "chat", "createdAt": 0, "updatedAt": 0, "messages": []
            }))
            .unwrap()
        };
        let first_id = uuid::Uuid::new_v4().to_string();
        let second_id = uuid::Uuid::new_v4().to_string();
        let first = conversation(&first_id);
        let second = conversation(&second_id);
        store.save_checked(&first).unwrap();
        store.save_checked(&second).unwrap();
        let group = ChatGroup {
            id: uuid::Uuid::new_v4().to_string(),
            name: "group".into(),
            instructions: String::new(),
            files: vec![],
            conversation_ids: vec![first.id.clone(), second.id.clone()],
        };
        store.save_chat_groups(&[group]).unwrap();
        let mut first_move = first;
        first_move.area = crate::model::Area::Project;
        let mut second_move = second;
        second_move.area = crate::model::Area::Project;
        let (entered_tx, entered_rx) = std::sync::mpsc::sync_channel(0);
        let (release_tx, release_rx) = std::sync::mpsc::sync_channel(0);
        let moving = store.clone();
        let first_thread = std::thread::spawn(move || {
            moving.move_chat_to_project(&first_move, 2, |_| {
                entered_tx.send(()).unwrap();
                release_rx.recv().unwrap();
                Ok(())
            })
        });
        entered_rx.recv().unwrap();
        assert!(store.group_move.try_lock().is_err());
        let moving = store.clone();
        let second_thread = std::thread::spawn(move || moving.move_chat_to_project(&second_move, 2, |_| Ok(())));
        release_tx.send(()).unwrap();
        first_thread.join().unwrap().unwrap();
        second_thread.join().unwrap().unwrap();
        assert!(store.chat_groups().unwrap()[0].conversation_ids.is_empty());
        assert_eq!(store.get(&first_id).unwrap().area, crate::model::Area::Project);
        assert_eq!(store.get(&second_id).unwrap().area, crate::model::Area::Project);
    }

    #[test]
    fn rules_registry_preserves_other_projects_approvals_and_refuses_unsafe_output() {
        let data = tempfile::tempdir().unwrap();
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        fs::write(&store.decisions_kept, b"approval bytes must stay untouched").unwrap();
        store.refresh_rules("first", first.path()).unwrap();
        store.refresh_rules("second", second.path()).unwrap();
        let before: serde_json::Value = read(&store.rules_sources).unwrap();
        fs::remove_file(first.path().join(".faber/rules.md")).unwrap();
        store.refresh_rules("first", first.path()).unwrap();
        assert_eq!(read::<serde_json::Value>(&store.rules_sources).unwrap(), before);
        fs::write(first.path().join("package.json"), r#"{"scripts":{"test":"vitest"}}"#).unwrap();
        store.refresh_rules("first", first.path()).unwrap();
        let current: serde_json::Value = read(&store.rules_sources).unwrap();
        assert_eq!(current["second"], before["second"]);
        let registered = fs::read(&store.rules_sources).unwrap();
        fs::write(first.path().join(".faber/rules.md"), vec![b'x'; 256 * 1024 + 1]).unwrap();
        assert!(store.refresh_rules("first", first.path()).is_err());
        assert_eq!(fs::read(&store.rules_sources).unwrap(), registered);
        fs::remove_file(first.path().join(".faber/rules.md")).unwrap();
        store.refresh_rules("first", first.path()).unwrap();
        let generated = fs::read(first.path().join(".faber/rules.md")).unwrap();
        fs::write(other.path().join("rules.md"), &generated).unwrap();
        fs::remove_file(first.path().join(".faber/rules.md")).unwrap();
        fs::hard_link(other.path().join("rules.md"), first.path().join(".faber/rules.md")).unwrap();
        assert!(store.refresh_rules("first", first.path()).is_err());
        assert_eq!(fs::read(&store.rules_sources).unwrap(), registered);
        assert_eq!(fs::read(other.path().join("rules.md")).unwrap(), generated);
        fs::remove_file(first.path().join(".faber/rules.md")).unwrap();
        store.refresh_rules("first", first.path()).unwrap();
        fs::rename(first.path().join(".faber"), first.path().join("original")).unwrap();
        #[cfg(windows)]
        junction::create(other.path(), first.path().join(".faber")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(other.path(), first.path().join(".faber")).unwrap();
        assert!(store.refresh_rules("first", first.path()).is_err());
        assert_eq!(fs::read(&store.rules_sources).unwrap(), registered);
        assert_eq!(fs::read(other.path().join("rules.md")).unwrap(), generated);
        assert_eq!(fs::read(&store.decisions_kept).unwrap(), b"approval bytes must stay untouched");
    }

    #[test]
    fn rules_registry_failed_save_keeps_previous_record_and_approvals() {
        struct NoReplace;
        impl Disk for NoReplace {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                RealDisk.write(path, bytes)
            }
            fn rename(&self, _: &Path, _: &Path) -> io::Result<()> {
                Err(io::ErrorKind::StorageFull.into())
            }
        }
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        store.refresh_rules("project", project.path()).unwrap();
        let before = fs::read(&store.rules_sources).unwrap();
        fs::write(&store.decisions_kept, b"existing decisions").unwrap();
        fs::write(project.path().join("package.json"), r#"{"scripts":{"test":"vitest"}}"#).unwrap();
        let failing = Store::with_disk(data.path(), Arc::new(NoReplace));
        assert_eq!(failing.refresh_rules("project", project.path()), Err("error.store.full"));
        assert_eq!(fs::read(&store.rules_sources).unwrap(), before);
        assert_eq!(fs::read(&store.decisions_kept).unwrap(), b"existing decisions");
        store.refresh_rules("project", project.path()).unwrap();
        assert_ne!(fs::read(&store.rules_sources).unwrap(), before);
    }

    #[test]
    fn rules_registry_tracks_sources_repairs_planted_output_and_recovers_derived_records() {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        let manifest = project.path().join("package.json");
        let rules = project.path().join(".faber/rules.md");
        fs::write(&manifest, r#"{"scripts":{"test":"vitest"}}"#).unwrap();
        store.refresh_rules("project", project.path()).unwrap();
        let generated = fs::read(&rules).unwrap();
        let registered = fs::read(&store.rules_sources).unwrap();
        let rules_time = fs::metadata(&rules).unwrap().modified().unwrap();
        let record_time = fs::metadata(&store.rules_sources).unwrap().modified().unwrap();
        store.refresh_rules("project", project.path()).unwrap();
        assert_eq!(fs::metadata(&rules).unwrap().modified().unwrap(), rules_time);
        assert_eq!(fs::metadata(&store.rules_sources).unwrap().modified().unwrap(), record_time);

        // Unchanged sources do not make a planted output trustworthy.
        fs::write(&rules, "PLANTED_SYSTEM_AUTHORITY").unwrap();
        store.refresh_rules("project", project.path()).unwrap();
        assert_eq!(fs::read(&rules).unwrap(), generated);
        assert_eq!(fs::read(&store.rules_sources).unwrap(), registered);

        fs::write(&manifest, r#"{"scripts":{"lint":"eslint"}}"#).unwrap();
        store.refresh_rules("project", project.path()).unwrap();
        assert!(fs::read_to_string(&rules).unwrap().contains("npm run lint"));
        assert_ne!(fs::read(&store.rules_sources).unwrap(), registered);
        fs::write(project.path().join("tsconfig.json"), "{}").unwrap();
        store.refresh_rules("project", project.path()).unwrap();
        assert!(fs::read_to_string(&rules).unwrap().contains("TypeScript"));
        fs::remove_file(&manifest).unwrap();
        store.refresh_rules("project", project.path()).unwrap();
        let current: serde_json::Value = read(&store.rules_sources).unwrap();
        assert!(current["project"]["sources"].get("package.json").is_none());
        assert!(!fs::read_to_string(&rules).unwrap().contains("npm run lint"));

        let mut obsolete = current.clone();
        obsolete["project"]["version"] = 0.into();
        fs::write(&store.rules_sources, serde_json::to_vec(&obsolete).unwrap()).unwrap();
        store.refresh_rules("project", project.path()).unwrap();
        assert_eq!(read::<serde_json::Value>(&store.rules_sources).unwrap(), current);

        for damaged in ["{", "{}", r#"{"project":{"version":0,"sources":{},"hash":"old"}}"#] {
            fs::write(&store.rules_sources, damaged).unwrap();
            fs::write(&rules, "PLANTED_AGAIN").unwrap();
            store.refresh_rules("project", project.path()).unwrap();
            assert_eq!(read::<serde_json::Value>(&store.rules_sources).unwrap(), current);
            assert!(!fs::read_to_string(&rules).unwrap().contains("PLANTED"));
        }
        fs::remove_file(&store.rules_sources).unwrap();
        store.refresh_rules("project", project.path()).unwrap();
        assert_eq!(read::<serde_json::Value>(&store.rules_sources).unwrap(), current);
    }

    #[test]
    fn adopted_task_approvals_survive_reopen_without_trusting_repository_records() {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        fs::create_dir(project.path().join("tasks")).unwrap();
        fs::write(project.path().join("tasks/b.md"), "second").unwrap();
        fs::write(project.path().join("tasks/a.md"), "first [by person]").unwrap();
        fs::write(project.path().join("decisions.md"), "existing decisions").unwrap();
        fs::write(project.path().join("taste.md"), "existing taste").unwrap();
        fs::write(project.path().join("adoptions.json"), r#"{"project":{"tasks":{"target":"tasks"}}}"#).unwrap();
        assert!(store.read_adopted_tasks("project", project.path()).unwrap().is_none());
        store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "decisions.md").unwrap();
        store.approve_adopted_file("other", project.path(), AdoptedKind::Taste, "taste.md").unwrap();
        store.approve_adopted_tasks("project", project.path(), "tasks").unwrap();
        let reopened = Store::new(data.path());
        let tasks = reopened.read_adopted_tasks("project", project.path()).unwrap().unwrap();
        assert_eq!(tasks.files, [("a.md".into(), "first [by person]".into()), ("b.md".into(), "second".into())]);
        assert!(!tasks.incomplete);
        assert!(reopened.read_adopted_tasks("other", other.path()).unwrap().is_none());
        assert!(reopened.read_adopted_tasks("project", other.path()).is_err());
        assert_eq!(
            reopened.read_adopted_file("project", project.path(), AdoptedKind::Decisions).unwrap().as_deref(),
            Some("existing decisions")
        );
        assert_eq!(reopened.read_adopted_file("other", project.path(), AdoptedKind::Taste).unwrap().as_deref(), Some("existing taste"));
        assert_eq!(fs::read_to_string(project.path().join("tasks/a.md")).unwrap(), "first [by person]");
        assert!(!project.path().join(".faber").exists());
        assert!(!data.path().join("decisions-kept.json").exists());
    }

    #[test]
    fn adopted_task_approvals_refuse_file_kind_confusion_and_preserve_damaged_records() {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        fs::create_dir(project.path().join("tasks")).unwrap();
        fs::write(project.path().join("tasks/a.md"), "original").unwrap();
        fs::write(project.path().join("ordinary.md"), "not a folder").unwrap();
        store.approve_adopted_tasks("project", project.path(), "tasks").unwrap();
        let before = fs::read(&store.adoptions).unwrap();
        assert!(store.approve_adopted_file("project", project.path(), AdoptedKind::Tasks, "ordinary.md").is_err());
        assert!(store.read_adopted_file("project", project.path(), AdoptedKind::Tasks).is_err());
        assert!(store.approve_adopted_tasks("project", project.path(), "ordinary.md").is_err());
        assert!(store.approve_adopted_tasks("project", project.path(), "../tasks").is_err());
        assert_eq!(fs::read(&store.adoptions).unwrap(), before);
        for damaged in [
            b"{broken".as_slice(),
            br#"{"project":{"unknown":{}}}"#,
            br#"{"project":{"tasks":{"version":99,"root":"/","target":"tasks"}}}"#,
        ] {
            fs::write(&store.adoptions, damaged).unwrap();
            assert!(store.read_adopted_tasks("project", project.path()).is_err());
            assert!(store.approve_adopted_tasks("project", project.path(), "tasks").is_err());
            assert_eq!(fs::read(&store.adoptions).unwrap(), damaged);
        }
    }

    #[test]
    fn adopted_task_approvals_recheck_replaced_folders_without_overwriting_the_record() {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        fs::create_dir(project.path().join("tasks")).unwrap();
        fs::write(project.path().join("tasks/a.md"), "inside").unwrap();
        fs::write(outside.path().join("a.md"), "outside").unwrap();
        store.approve_adopted_tasks("project", project.path(), "tasks").unwrap();
        let before = fs::read(&store.adoptions).unwrap();
        fs::rename(project.path().join("tasks"), project.path().join("original-tasks")).unwrap();
        #[cfg(windows)]
        junction::create(outside.path(), project.path().join("tasks")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), project.path().join("tasks")).unwrap();
        assert!(store.read_adopted_tasks("project", project.path()).is_err());
        assert!(store.approve_adopted_tasks("project", project.path(), "tasks").is_err());
        assert_eq!(fs::read(&store.adoptions).unwrap(), before);
        assert_eq!(fs::read_to_string(outside.path().join("a.md")).unwrap(), "outside");
        #[cfg(windows)]
        junction::delete(project.path().join("tasks")).unwrap();
        #[cfg(unix)]
        fs::remove_file(project.path().join("tasks")).unwrap();
        assert_eq!(fs::read_to_string(project.path().join("original-tasks/a.md")).unwrap(), "inside");
    }

    #[test]
    fn adopted_task_approvals_failed_save_preserves_the_previous_folder() {
        struct NoReplace;
        impl Disk for NoReplace {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                RealDisk.write(path, bytes)
            }
            fn rename(&self, _: &Path, _: &Path) -> io::Result<()> {
                Err(io::ErrorKind::StorageFull.into())
            }
        }
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        for folder in ["tasks", "replacement"] {
            fs::create_dir(project.path().join(folder)).unwrap();
            fs::write(project.path().join(folder).join("a.md"), folder).unwrap();
        }
        let store = Store::new(data.path());
        store.approve_adopted_tasks("project", project.path(), "tasks").unwrap();
        let before = fs::read(&store.adoptions).unwrap();
        let failing = Store::with_disk(data.path(), Arc::new(NoReplace));
        assert_eq!(failing.approve_adopted_tasks("project", project.path(), "replacement"), Err("error.store.full"));
        assert_eq!(fs::read(&store.adoptions).unwrap(), before);
        assert_eq!(store.read_adopted_tasks("project", project.path()).unwrap().unwrap().files, [("a.md".into(), "tasks".into())]);
        assert!(!store.adoptions.with_file_name("adoptions.json.tmp").exists());
    }

    #[test]
    fn adopted_private_files_cannot_replace_an_approved_source() {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        fs::write(project.path().join("decisions.md"), "approved decisions").unwrap();
        store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "decisions.md").unwrap();
        let saved = fs::read(&store.adoptions).unwrap();
        for name in [".npmrc", "auth.json", "credentials.json", ".env", "private.pem", "private.key", "private.p12", "private.pfx"] {
            fs::write(project.path().join(name), "synthetic private record, never a real credential").unwrap();
            assert!(store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, name).is_err(), "{name}");
            assert_eq!(fs::read(&store.adoptions).unwrap(), saved);
        }
    }

    #[test]
    fn adopted_files_need_external_approval_and_recheck_the_selected_project() {
        use crate::project_memory::AdoptedKind;
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        fs::write(project.path().join("decisions.md"), "original decisions").unwrap();
        fs::write(other.path().join("decisions.md"), "other project").unwrap();
        fs::write(project.path().join("adoptions.json"), r#"{"project":{"decisions":{"target":"decisions.md"}}}"#).unwrap();
        assert_eq!(store.read_adopted_file("project", project.path(), AdoptedKind::Decisions).unwrap(), None);
        store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "decisions.md").unwrap();
        let reopened = Store::new(data.path());
        assert_eq!(
            reopened.read_adopted_file("project", project.path(), AdoptedKind::Decisions).unwrap().as_deref(),
            Some("original decisions")
        );
        assert!(reopened.read_adopted_file("project", other.path(), AdoptedKind::Decisions).is_err());
        assert_eq!(reopened.read_adopted_file("other", other.path(), AdoptedKind::Decisions).unwrap(), None);
        let saved = fs::read(data.path().join("faber-trust/adoptions.json")).unwrap();
        fs::remove_file(project.path().join("decisions.md")).unwrap();
        assert!(reopened.read_adopted_file("project", project.path(), AdoptedKind::Decisions).is_err());
        assert!(reopened.approve_adopted_file("project", project.path(), AdoptedKind::Taste, "../outside.md").is_err());
        assert_eq!(fs::read(data.path().join("faber-trust/adoptions.json")).unwrap(), saved);
        assert_eq!(fs::read_to_string(other.path().join("decisions.md")).unwrap(), "other project");
    }

    #[test]
    fn adopted_files_preserve_other_approvals_and_refuse_damaged_records() {
        use crate::project_memory::AdoptedKind;
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        fs::write(project.path().join("decisions.md"), "decisions").unwrap();
        fs::write(project.path().join("taste.md"), "taste").unwrap();
        store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "decisions.md").unwrap();
        store.approve_adopted_file("other", project.path(), AdoptedKind::Taste, "taste.md").unwrap();
        assert_eq!(store.read_adopted_file("project", project.path(), AdoptedKind::Decisions).unwrap().as_deref(), Some("decisions"));
        assert_eq!(store.read_adopted_file("other", project.path(), AdoptedKind::Taste).unwrap().as_deref(), Some("taste"));
        let path = data.path().join("faber-trust/adoptions.json");
        for damaged in [b"{broken".as_slice(), br#"{"project":{"decisions":{"version":99,"root":"/","target":"decisions.md"}}}"#] {
            fs::write(&path, damaged).unwrap();
            assert!(store.read_adopted_file("project", project.path(), AdoptedKind::Decisions).is_err());
            assert!(store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "decisions.md").is_err());
            assert_eq!(fs::read(&path).unwrap(), damaged);
        }
    }

    #[test]
    fn adopted_files_recheck_approved_targets_after_a_directory_is_replaced() {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        fs::create_dir(project.path().join("docs")).unwrap();
        fs::write(project.path().join("docs/decisions.md"), "inside").unwrap();
        fs::write(outside.path().join("decisions.md"), "outside").unwrap();
        store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "docs/decisions.md").unwrap();
        let approval = fs::read(&store.adoptions).unwrap();
        fs::rename(project.path().join("docs"), project.path().join("original-docs")).unwrap();
        #[cfg(windows)]
        junction::create(outside.path(), project.path().join("docs")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.path(), project.path().join("docs")).unwrap();
        assert!(store.read_adopted_file("project", project.path(), AdoptedKind::Decisions).is_err());
        assert!(store.approve_adopted_file("project", project.path(), AdoptedKind::Taste, "docs/decisions.md").is_err());
        assert_eq!(fs::read(&store.adoptions).unwrap(), approval);
        assert_eq!(fs::read_to_string(outside.path().join("decisions.md")).unwrap(), "outside");
        #[cfg(windows)]
        junction::delete(project.path().join("docs")).unwrap();
        #[cfg(unix)]
        fs::remove_file(project.path().join("docs")).unwrap();
    }

    #[test]
    fn adopted_files_failed_replacement_keeps_the_previous_approval() {
        struct NoReplace;
        impl Disk for NoReplace {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                RealDisk.write(path, bytes)
            }
            fn rename(&self, _: &Path, _: &Path) -> io::Result<()> {
                Err(io::ErrorKind::StorageFull.into())
            }
        }
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        fs::write(project.path().join("original.md"), "original").unwrap();
        fs::write(project.path().join("replacement.md"), "replacement").unwrap();
        let store = Store::new(data.path());
        store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "original.md").unwrap();
        let before = fs::read(&store.adoptions).unwrap();
        let failing = Store::with_disk(data.path(), Arc::new(NoReplace));
        assert_eq!(
            failing.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "replacement.md"),
            Err("error.store.full")
        );
        assert_eq!(fs::read(&store.adoptions).unwrap(), before);
        assert_eq!(store.read_adopted_file("project", project.path(), AdoptedKind::Decisions).unwrap().as_deref(), Some("original"));
        assert!(!store.adoptions.with_file_name("adoptions.json.tmp").exists());
    }

    #[test]
    fn adopted_files_support_the_reference_decision_log_without_removing_the_size_bound() {
        let data = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let store = Store::new(data.path());
        // The approved benchmark uses Faber's decision log, now larger than Memory's 256 KiB file cap.
        let reference = "x".repeat(270_492);
        fs::write(project.path().join("decisions.md"), &reference).unwrap();
        store.approve_adopted_file("project", project.path(), AdoptedKind::Decisions, "decisions.md").unwrap();
        assert_eq!(
            store.read_adopted_file("project", project.path(), AdoptedKind::Decisions).unwrap().as_deref(),
            Some(reference.as_str())
        );
        let saved = fs::read(&store.adoptions).unwrap();
        fs::write(project.path().join("oversize.md"), vec![b'x'; 512 * 1024 + 1]).unwrap();
        assert!(store.approve_adopted_file("project", project.path(), AdoptedKind::Taste, "oversize.md").is_err());
        assert_eq!(fs::read(&store.adoptions).unwrap(), saved);
    }

    #[test]
    fn creative_receipts_use_generated_paths_and_report_failed_writes() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let value = serde_json::json!({"first":"../outside", "reason":"Full reason"});
        let one = store.save_creative_review(&value).unwrap();
        let two = store.save_creative_review(&value).unwrap();
        assert_ne!(one, two);
        assert!(uuid::Uuid::parse_str(&one).is_ok());
        assert_eq!(read::<serde_json::Value>(&dir.path().join("creative-reviews").join(format!("{one}.json"))), Some(value));
        let blocked = tempfile::tempdir().unwrap();
        fs::write(blocked.path().join("creative-reviews"), "a file, not a folder").unwrap();
        assert_eq!(Store::new(blocked.path()).save_creative_review(&serde_json::json!({})), Err(Fault::Write));
    }

    #[test]
    fn kept_item_records_upgrade_without_losing_concurrent_or_other_project_approvals() {
        use crate::project_memory::{self as memory, KeptDecision};
        let dir = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        fs::create_dir(project.path().join(".faber")).unwrap();
        fs::write(project.path().join(".faber/decisions.md"), "- Keep exports. [by AI]\n").unwrap();
        let store = Store::new(dir.path());
        let item = KeptDecision::of("- Keep exports.");
        let encoded = serde_json::to_value(&item).unwrap();
        let old = encoded["hash"].as_str().unwrap()[..32].to_string();
        let initial = serde_json::json!({"project": [old, "unmatched legacy"], "other": ["other approval"]});
        store.write(&store.decisions_kept, &initial).unwrap();
        let expected = store.kept_decisions("project");
        let list = memory::list(project.path()).unwrap();
        let upgraded = memory::upgrade_kept(&list, &expected);
        assert_eq!(upgraded, vec![item.clone(), KeptDecision::Legacy("unmatched legacy".into())]);
        assert!(store.migrate_kept_decisions("project", &expected, &upgraded).unwrap());
        assert_eq!(Store::new(dir.path()).kept_decisions("project"), upgraded);
        assert_eq!(store.kept_decisions("other"), vec![KeptDecision::Legacy("other approval".into())]);
        let before = fs::read(&store.decisions_kept).unwrap();
        assert!(!store.migrate_kept_decisions("project", &expected, &upgraded).unwrap());
        assert_eq!(fs::read(&store.decisions_kept).unwrap(), before);
        let second = KeptDecision::of("- Keep exports.\n  Also keep older formats.");
        store.keep_decision("project", second.clone(), &["project".into(), "other".into()]).unwrap();
        assert!(!store.migrate_kept_decisions("project", &upgraded, &expected).unwrap());
        let after = store.kept_decisions("project");
        assert!(after.contains(&item) && after.contains(&second), "same heading cannot delete a distinct approval");
        assert_eq!(store.kept_decisions("other"), vec![KeptDecision::Legacy("other approval".into())]);
    }

    #[test]
    fn kept_file_reference_records_preserve_mixed_approvals_and_metadata_cas() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let old = KeptDecision::of("- Keep exports.");
        let mut value = serde_json::to_value(&old).unwrap();
        value["files"] = serde_json::json!(["src/lib.rs"]);
        let enriched: KeptDecision = serde_json::from_value(value.clone()).unwrap();
        let live = vec!["project".into(), "other".into()];
        store.keep_decision("other", KeptDecision::Legacy("other approval".into()), &live).unwrap();
        store.keep_decision("project", KeptDecision::Legacy("unmatched legacy".into()), &live).unwrap();
        store.keep_decision("project", old, &live).unwrap();
        let expected = store.kept_decisions("project");
        store.keep_decision("project", enriched.clone(), &live).unwrap();
        let before = fs::read(&store.decisions_kept).unwrap();
        assert!(!store.migrate_kept_decisions("project", &expected, &expected).unwrap());
        assert_eq!(fs::read(&store.decisions_kept).unwrap(), before);
        assert_eq!(Store::new(dir.path()).kept_decisions("project"), [KeptDecision::Legacy("unmatched legacy".into()), enriched]);
        assert_eq!(store.kept_decisions("other"), [KeptDecision::Legacy("other approval".into())]);
        value["files"] = serde_json::json!("not an array");
        let corrupt = serde_json::to_vec(&serde_json::json!({"project": [value]})).unwrap();
        fs::write(&store.decisions_kept, &corrupt).unwrap();
        assert!(store.keep_decision("project", KeptDecision::of("- Another."), &live).is_err());
        assert_eq!(fs::read(&store.decisions_kept).unwrap(), corrupt);
    }

    #[test]
    fn kept_item_records_refuse_unknown_records_and_preserve_failed_migrations() {
        use crate::project_memory::KeptDecision;
        struct NoReplace;
        impl Disk for NoReplace {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                RealDisk.write(path, bytes)
            }
            fn rename(&self, _: &Path, _: &Path) -> io::Result<()> {
                Err(io::ErrorKind::StorageFull.into())
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let item = KeptDecision::of("- Keep exports.");
        for corrupt in [r#"{"project":[{"id":"id","hash":"hash","authority":true}]}"#, r#"{"project":[null]}"#] {
            fs::write(&store.decisions_kept, corrupt).unwrap();
            assert!(store.kept_decisions("project").is_empty());
            assert_eq!(store.keep_decision("project", item.clone(), &["project".into()]), Err(Fault::Corrupt));
            assert_eq!(store.migrate_kept_decisions("project", &[], &[]), Err(Fault::Corrupt));
            assert_eq!(fs::read_to_string(&store.decisions_kept).unwrap(), corrupt);
        }
        let old = KeptDecision::Legacy("old".into());
        store.write(&store.decisions_kept, &BTreeMap::from([("project", vec![old.clone()])])).unwrap();
        let before = fs::read(&store.decisions_kept).unwrap();
        let failed = Store::with_disk(dir.path(), Arc::new(NoReplace));
        assert!(failed.migrate_kept_decisions("project", &[old], &[item]).is_err());
        assert_eq!(fs::read(&store.decisions_kept).unwrap(), before);
    }

    #[test]
    fn keeping_a_decision_refuses_corrupt_approvals_without_overwriting_them() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let corrupt = b"{\"project\":[\"existing approval\"],";
        fs::write(&store.decisions_kept, corrupt).unwrap();
        assert_eq!(store.keep_decision("project", KeptDecision::Legacy("new approval".into()), &["project".into()]), Err(Fault::Corrupt));
        assert_eq!(fs::read(&store.decisions_kept).unwrap(), corrupt);
    }

    #[test]
    fn keeping_a_decision_preserves_more_than_500_existing_approvals() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        let records: Vec<_> = (0..501).map(|i| format!("{i:032x}")).collect();
        store.write(&store.decisions_kept, &BTreeMap::from([("project", &records)])).unwrap();
        store.keep_decision("project", KeptDecision::Legacy("new approval".into()), &["project".into()]).unwrap();
        let kept = Store::new(dir.path()).kept_decisions("project");
        assert_eq!(kept.len(), 502, "a new approval must not discard older approvals");
        assert_eq!(&kept[..501], records.into_iter().map(KeptDecision::Legacy).collect::<Vec<_>>());
        assert_eq!(kept.last(), Some(&KeptDecision::Legacy("new approval".into())));
    }

    #[test]
    fn a_failed_rename_returns_the_error_and_removes_the_temp_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("settings.json");
        fs::create_dir_all(target.join("inside")).unwrap();
        assert_eq!(replace(&RealDisk, &target, b"{}"), Err(Fault::Write));
        assert!(!dir.path().join("settings.json.tmp").exists());
        assert!(target.join("inside").is_dir(), "the destination was left alone");
    }
}

/// A folder of chats with its own instructions and knowledge files (`engine::groups` keeps them).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatGroup {
    pub id: String,
    pub name: String,
    pub instructions: String,
    pub files: Vec<GroupFile>,
    pub conversation_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GroupFile {
    pub id: String,
    pub name: String,
    pub size: usize,
    pub mime: String,
}

#[cfg(test)]
mod busy_retry {
    use super::*;

    #[test]
    fn a_busy_file_is_retried_a_bounded_number_of_times_and_only_on_windows() {
        let denied = || io::Error::from(io::ErrorKind::PermissionDenied);
        let (calls, waited) = (std::cell::Cell::new(0), std::cell::Cell::new(std::time::Duration::ZERO));
        let sleep = |wait| waited.set(waited.get() + wait);
        let flaky = retry_with(true, sleep, || {
            calls.set(calls.get() + 1);
            if calls.get() < 3 { Err(denied()) } else { Ok(calls.get()) }
        });
        assert_eq!(flaky.unwrap(), 3, "two denials, then the operation goes through");
        calls.set(0);
        let stuck = retry_with(true, sleep, || -> io::Result<()> {
            calls.set(calls.get() + 1);
            Err(denied())
        });
        assert_eq!(stuck.unwrap_err().kind(), io::ErrorKind::PermissionDenied, "the last error is returned, never hidden");
        assert_eq!(calls.get(), 9, "one try plus eight retries");
        assert!(waited.get() < std::time::Duration::from_millis(1100), "the wait stays about a second");
        for (windows, error, retried) in [
            (true, io::Error::from_raw_os_error(5), true),
            (true, io::Error::from_raw_os_error(32), true),
            (true, io::Error::from(io::ErrorKind::NotFound), false),
            (true, io::Error::other("digest mismatch"), false),
            (false, denied(), false),
        ] {
            assert_eq!(busy_delay(windows, &error, 0).is_some(), retried, "{error:?} on windows={windows}");
        }
        assert!(busy_delay(true, &denied(), 8).is_none());
    }

    #[test]
    fn a_skill_loads_only_with_a_recorded_hash_and_a_damaged_record_approves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::new(dir.path());
        assert!(store.kept_skills_reader("project")().is_empty());
        store.revoke_skill("project", "deploy").unwrap();
        assert!(!store.skills_kept.exists(), "revoking nothing writes nothing");
        for version in 0..SKILL_HASHES + 3 {
            store.keep_skill("project", "deploy", format!("hash-{version}")).unwrap();
        }
        store.keep_skill("project", "deploy", "hash-5".into()).unwrap();
        store.keep_skill("other", "deploy", "theirs".into()).unwrap();
        let kept = store.kept_skills_reader("project")();
        assert_eq!(kept["deploy"].len(), SKILL_HASHES, "only the newest versions stay approved");
        assert_eq!(kept["deploy"].last().map(String::as_str), Some("hash-5"), "a hash kept again is the newest, never twice");
        assert!(!kept["deploy"].contains(&"hash-0".to_string()) && !kept["deploy"].contains(&"theirs".to_string()));
        store.revoke_skill("project", "deploy").unwrap();
        assert!(store.kept_skills_reader("project")().is_empty());
        assert_eq!(store.kept_skills_reader("other")()["deploy"], ["theirs"], "another project keeps its own");
        // A record nobody can read approves nothing and is never replaced by a guess.
        fs::write(&store.skills_kept, "{ damaged").unwrap();
        assert!(store.kept_skills_reader("other")().is_empty());
        assert!(matches!(store.keep_skill("other", "deploy", "again".into()), Err(Fault::Corrupt)));
        assert!(matches!(store.revoke_skill("other", "deploy"), Err(Fault::Corrupt)));
        assert_eq!(fs::read_to_string(&store.skills_kept).unwrap(), "{ damaged");
    }
}
