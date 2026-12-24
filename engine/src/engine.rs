//! The engine: conversations, live CLI sessions, permissions, branches and attachments.

use crate::account::{self, AccountStatus};
use crate::budget::{Billing, Purpose, Reach, Why, family_of};
use crate::cadence::{Cadence, TICK};
use crate::claude::{ClaudeLaunch, ClaudeOptions, EventSink, start_claude};
use crate::cli::Cli;
use crate::codex::read_codex_limits;
use crate::codex::{CodexOpen, CodexServer, CodexServerOptions, CodexThread, NativeGoalOpen};
use crate::events::{EngineEvent, Session, TOOL_OUTPUT_CHARS, UserTurn};
use crate::learn::Span;
use crate::ledger::{Ledger, Work, plausible};
use crate::model::*;
use crate::nudge;
use crate::proc::Spawner;
use crate::progress;
use crate::project::FolderState;
use crate::recents::RecentsView;
use crate::router::{Choice, Pick, pick_model};
use crate::signals::Signals;
use crate::store::{StartScan, Store};
use crate::usage;
use crate::workspace::{Attachment, inside_folder, new_files, save_files};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

mod access;
mod answer;
pub mod apps;
mod archive;
mod aside;
mod auto;
mod auto_archive;
mod bench_switches;
pub use bench_switches::BenchPart;
mod browse;
mod by_itself;
mod carry_on;
mod changes;
mod clarify;
mod closed;
mod command_wait;
mod commit;
mod compact;
mod computer;
mod copies;
mod creative_judges;
mod dry_run;
mod ended;
mod evict;
mod expiring_quota;
mod faber_tool;
pub mod media;
mod slow_lock;
pub use aside::Aside;

pub use crate::facts;
pub use browse::TabStep;
pub use copies::GitRunner;
pub use session::NewSession;
mod global_memory;
mod goals;
#[path = "groups.rs"]
mod groups;
mod helpers;
mod review;
mod schedules;
mod sent;
pub use crate::store::{ChatGroup, GroupFile};
mod install_gate;
mod keep_going;
mod kits;
mod lessons;
mod local;
pub use lessons::{LessonChange, LessonList, LessonOutcome, LessonResult};
pub use local::{
    DownloadAction, DownloadState, LocalAbout, LocalAdded, LocalChoice, LocalDownload, LocalModelsView, LocalState, LocalStatus,
    LocalTested, LocalUse, OwnEngine,
};
mod look;
mod mcp_servers;
mod memory_search;
mod native_fork;
mod own_servers;
pub use crate::rewind::{NativeFork, NativePoint};
mod agy;
mod deliveries;
mod move_chat;
pub use deliveries::Delivery;
mod overload;
mod parked;
mod parts;
mod pick_up;
mod pictures;
pub use browse::{SitePicture, is_live_picture};
pub use pictures::AnswerPage;
mod rooms;
pub use rooms::{ChangedBy, Room, RoomPicture};
mod plan;
mod pr_view;
mod pr_watch;
mod project_guard;
mod project_settings;
mod project_skills;
mod quiet_child;
mod quota_watch;
mod recovery;
mod reply_language;
mod report_hold;
mod research;
mod resume_cut;
mod rewind;
pub mod run_app;
mod save;
mod session;
mod settings_change;
mod siblings;
mod silence;
mod stage;
mod storage;
mod stronger;
mod stuck_watch;
mod temporary;
pub mod terminals;
mod title;
mod toolbox;
mod toolbox_replace;
mod unbounded;
mod usage_view;
pub use usage_view::UsageHistory;
mod verifying;
mod versions;
mod wait;
pub use crate::usage::{VendorUsage, WindowUsage};
pub use pr_watch::{PrReader, gh_reader};
pub use wait::WaitCheck;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum AppEvent {
    /// What the person's own terminal printed since the last event. For the screen alone: it never reaches a subscriber of
    /// the command line or an AI.
    Terminal {
        conversation_id: String,
        data: String,
    },
    /// The person's own terminal ended, with its exit code when known.
    TerminalExit {
        conversation_id: String,
        code: Option<i32>,
    },
    Background {
        revision: u64,
        items: Vec<crate::background::Command>,
    },
    Commands {
        conversation_id: String,
        vendor: Vendor,
    },
    Message {
        conversation_id: String,
        message: Box<Message>,
    },
    Queue {
        conversation_id: String,
        queued: Vec<QueuedTurn>,
    },
    Quota {
        vendor: Vendor,
        window: String,
        used: f64,
        resets_at: f64,
    },
    Usage {
        vendors: Vec<VendorUsage>,
    },
    Running {
        revision: u64,
        items: Vec<RunningItem>,
    },
    List,
    Catalog,
    /// The agent's plan changed (None: it cleared it), for the checklist under the newest reply.
    Plan {
        conversation_id: String,
        plan: Option<Plan>,
    },
    /// A browse or live capture was kept; the open pane can refresh its picture history.
    SitePictures {
        conversation_id: String,
    },
    /// A conversation's own access level changed (board F08): the composer's chip shows it.
    Access {
        conversation_id: String,
        level: Permissions,
        /// False: it follows the default again, and `level` is the default.
        own: bool,
        /// The tools the person always allows here, as they stand now.
        always: Vec<String>,
    },
    /// What the model on this PC is doing now.
    LocalModel {
        status: LocalStatus,
    },
    /// How far a model, or the engine that runs them, has come from its source.
    LocalDownload {
        download: LocalDownload,
    },
    /// How full a conversation's own agent's context is now (None: not known).
    Settings {
        settings: Settings,
    },
    Context {
        conversation_id: String,
        context: Option<ContextFill>,
    },
    /// What fills a conversation's own agent's context, part by part, answering `Engine::context_parts`.
    ContextParts {
        conversation_id: String,
        parts: Vec<crate::model::ContextPart>,
    },
    /// "Keep going" stopped by itself in a conversation, or a leading agent's job ended on its closing box, and why (a
    /// `reason.keepGoing.*` key): the tray tells the person.
    Halted {
        conversation_id: String,
        title: String,
        why: String,
        vendor: Option<Vendor>,
    },
    /// The quick questions on the side of a conversation (R250), all of them each time one changes.
    Asides {
        conversation_id: String,
        asides: Vec<aside::Aside>,
    },
    /// A conversation could not be written to disk with no command waiting to say so (a turn, a rename, a pin, an archive).
    /// `key` is `error.chat.saveFailed` or `error.chat.saveFull` (a full disk), or `error.store.read` or `error.store.corrupt`
    /// when the record's journal could not be read; the screen shows it in its save-error toast when the first conversation
    /// fails, and again only after every failed one has been saved.
    SaveFailed {
        key: String,
    },
}

pub type Emit = Arc<dyn Fn(AppEvent) + Send + Sync>;

/// The time in Unix seconds. Tests replace it to place quota readings in time.
pub type Clock = Arc<dyn Fn() -> f64 + Send + Sync>;

/// Answers a routing question in place of the CLIs; tests use it so no real model is called.
pub type Ask = Arc<dyn Fn(String) -> Pin<Box<dyn Future<Output = Option<String>> + Send>> + Send + Sync>;

pub struct EngineOptions {
    pub data_dir: PathBuf,
    /// A fixed external private-work root; its parent exists and owns it across engine restarts.
    #[cfg(windows)]
    pub chat_dir: PathBuf,
    pub clis: BTreeMap<Vendor, Cli>,
    pub spawn: Spawner,
    pub windows: bool,
    /// Whether the shell found an environment override that bills Claude requests per use.
    pub claude_env_billed: bool,
    /// At most this many idle Claude processes stay ready; Codex conversations share one process and do not count.
    pub max_warm: usize,
    /// After this long, an eligible idle session can release resources and reopen on its next turn.
    pub idle: Duration,
    /// Where session and timer tasks run, so the engine can be called from any thread.
    pub runtime: tokio::runtime::Handle,
    /// None asks the fastest cheap connected model; see `route`.
    pub ask: Option<Ask>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendRequest {
    #[serde(default)]
    pub conversation_id: Option<String>,
    pub area: Area,
    #[serde(default)]
    pub project_id: Option<String>,
    pub text: String,
    #[serde(default)]
    pub images: Vec<Image>,
    #[serde(default)]
    pub files: Vec<Attachment>,
    pub choice: Choice,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BranchRequest {
    pub conversation_id: String,
    pub message_id: String,
    pub text: String,
    pub choice: Choice,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarmRequest {
    #[serde(default)]
    pub conversation_id: Option<String>,
    pub area: Area,
    #[serde(default)]
    pub project_id: Option<String>,
    pub choice: Choice,
}

#[derive(Debug, Clone, Serialize)]
pub struct AppState {
    #[serde(rename = "gitReason", skip_serializing_if = "Option::is_none")]
    pub git_reason: Option<&'static str>,
    pub background: crate::background::List,
    pub conversations: Vec<Summary>,
    pub projects: Vec<Project>,
    pub groups: Vec<ChatGroup>,
    pub vendors: Vec<Vendor>,
    /// The models on this PC a conversation may pick; none while the program that drives them is missing.
    #[serde(rename = "localModels", default, skip_serializing_if = "Vec::is_empty")]
    pub local_models: Vec<LocalChoice>,
    /// What the one that is loaded does now, for a window that opens after it said so.
    #[serde(rename = "localStatus", default, skip_serializing_if = "Option::is_none")]
    pub local_status: Option<LocalStatus>,
    pub settings: Settings,
    /// The running list as last emitted, with its revision.
    pub running: Running,
    /// The latest reading of each vendor's quota windows, with the time each resets. The screen decides which count as
    /// expired; the engine reports what the CLIs said.
    pub quotas: Vec<QuotaReading>,
    pub usage: Vec<VendorUsage>,
    /// The previous run ended unexpectedly: shown once as a calm home note until dismissed.
    #[serde(rename = "uncleanExit", default, skip_serializing_if = "Option::is_none")]
    pub unclean_exit: Option<crate::crash::UncleanExit>,
}

/// How to continue a conversation in the CLI's own terminal interface.
#[derive(Debug, Clone, PartialEq)]
pub struct TerminalCommand {
    pub command: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
}

struct IdlePeriod {
    generation: u64,
    used: u64,
    timer: tokio::task::AbortHandle,
}

impl Drop for IdlePeriod {
    fn drop(&mut self) {
        self.timer.abort();
    }
}

struct Live {
    start_card: Option<String>,
    /// The never-touch paths this session started with: its helpers keep them, whatever the decision list says by then.
    protected: Vec<PathBuf>,
    tool_kit: crate::tools::kits::Report,
    kit_identity: Option<String>,
    kit_resource_digest: Option<String>,
    /// Digests sent with a turn, awaiting its first reply event before they are saved.
    digests_pending: bool,
    /// What this session knows of Faber's own guide (R18).
    guide: kits::LiveGuide,
    kit_pending: bool,
    prepared: bool,
    kit_resources: Option<String>,
    kit_index_note: Option<String>,
    kit_index_in_input: bool,
    project_stacks: Vec<&'static str>,
    kit_disabled_servers: Vec<String>,
    /// The computer control server was launched in this process.
    computer: bool,
    /// It was allowed when the process started for a turn (`computer.rs`).
    computer_due: bool,
    /// The person's own servers as this process got them: a change starts a new one with the next message.
    own_identity: Option<String>,
    group_files: Option<(Vec<String>, Vec<Image>)>,
    group_context: Option<(String, Vec<String>)>,
    vendor: Vendor,
    /// The model asked for: always a full id (a start resolves a choice that named none).
    model: Option<String>,
    /// The model the CLI says it runs, once it has said so.
    running: Option<String>,
    /// What the CLI said at start-up it can do (Claude Code's `capabilities`); empty until it says, and for a CLI that never does.
    #[allow(dead_code)] // rule 6 asks it be read and kept; the first feature check made from it will read it
    capabilities: crate::events::Capabilities,
    /// How the turn that is ending ended, when the CLI named a reason (a `reason.*` key), until its `Done` takes it.
    ended: Option<&'static str>,
    overload_retries: usize,
    overload_wait: Option<tokio::sync::oneshot::Sender<()>>,
    effort: String,
    /// Tells this process's events apart from those of a replaced one.
    sid: u64,
    session: Session,
    /// The answer being written right now.
    turn: Option<String>,
    /// The reply reported on this session; the parent's saved report id is the receipt across restarts.
    parent_reported: Option<String>,
    break_pending: bool,
    answer_started: bool,
    trailer: progress::Trailer,
    /// The main thread said all it will say (`Settled`) and only helpers in the background may still run: a message written now
    /// waits for no step and goes in at once.
    settled: bool,
    /// The agent's own tool calls of this CLI turn still running, on whichever reply they show (a steer starts a new one):
    /// while any runs, its step has not ended. Helpers in the background are left out.
    open_tools: Vec<String>,
    used: u64,
    /// The CLI this process was started with; a replaced CLI starts a new process on the next turn.
    cli: Cli,
    /// The process continues a session an earlier process began.
    resumed: bool,
    permissions: Permissions,
    /// What the web and Codex settings were when the process started (R140).
    tuning: Tuning,
    research: Option<crate::persona::Research>,
    /// A settings change replaces this session once its scheduled work ends.
    retiring: bool,
    /// This Codex session was opened with a hold for a saved native goal.
    codex_goal_held: bool,
    /// Identifies the current idle period and the last use it was armed for.
    idle_period: Option<IdlePeriod>,
    /// The mode the CLI really runs: not `permissions` when the CLI lacks it (Claude Code without `auto`).
    runs: Permissions,
    /// The folder the process was started in (checked); a turn that finds the folder resolving elsewhere starts a new process.
    cwd: PathBuf,
    visual_root: Option<Arc<faber_winproc::rewind::Root>>,
    by_hand: bool,
    approved: bool,
    started: f64,
    /// A turn has finished on this process, so the next one finds the CLI's cache warm.
    served: bool,
    /// Queued messages handed to the running turn and not yet taken in, oldest first.
    steering: Vec<String>,
    /// What this session was started with beyond any message (`sent.rs`).
    given: Vec<sent::Given>,
    /// A Claude turn ended while a line handed to it was still unread (`finish`): its keep-going reading, kept until that
    /// line's own turn takes over or the line fails.
    held: Option<Option<String>>,
    /// The session id the CLI reported at start, kept out of the conversation until a turn really ran on it: a CLI saves a
    /// session only once it has had a turn, so an id from a warm-up that never ran must not be resumed by a later launch.
    unsaved_session: Option<String>,
}

/// Messages waiting behind a running turn. Each may carry images, which stay in memory and go out with every queue event.
const MAX_QUEUED: usize = 10;

/// A model that joins a conversation midway, or a fresh session that replaces a lost one, reads what was said before as plain
/// text: every message, the names and places of the files attached, a count of the images it cannot see, and each tool's result
/// shortened as `handover::transcript` does. The reply that carries it says so (`note.historyResent`).
/// A message that is one of Claude Code's own commands (`/name ...`, task 060): the CLI runs it only from the very start of
/// the message, so a model joining midway gets it as it is, without the earlier conversation in front of it. Codex finds a
/// `$skill` anywhere in the text, so its messages always get the record.
pub fn is_cli_command(vendor: Vendor, text: &str) -> bool {
    vendor.driver() == Vendor::Claude && text.strip_prefix('/').is_some_and(|rest| rest.starts_with(|c: char| c.is_alphanumeric()))
}

pub fn with_history(history: &[crate::messages::Shared], text: &str, place: &dyn Fn(&str) -> String) -> String {
    with_history_intro(history, text, place, "Earlier in this conversation, with another assistant:")
}

fn with_history_intro(history: &[crate::messages::Shared], text: &str, place: &dyn Fn(&str) -> String, intro: &str) -> String {
    let lines = history
        .iter()
        .map(|m| {
            let mut line = crate::handover::transcript(std::slice::from_ref(m));
            line += &attachment_notes(std::slice::from_ref(m), place);
            line
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    format!("{intro}\n\n{lines}\n\nNow the user says:\n{text}")
}

/// What came with these messages and is not in their text: where each file is, and how many images are left out.
pub(super) fn attachment_notes(history: &[crate::messages::Shared], place: &dyn Fn(&str) -> String) -> String {
    let files: String =
        history.iter().flat_map(|m| m.attachments.iter().flatten()).map(|file| format!("\n[attached file: {}]", place(file))).collect();
    match history.iter().flat_map(|m| m.images.iter().flatten()).count() {
        0 => files,
        n => format!("{files}\n[{n} image(s) sent here are not included]"),
    }
}

/// Where a stored attachment can be opened: the working folder's own `attachments` in Chat, the data folder's in Projects.
pub(crate) fn attachment_place(area: Area, data_dir: &Path, conversation: &str, name: &str) -> String {
    if area == Area::Chat {
        format!("attachments/{name}")
    } else {
        data_dir.join("attachments").join(conversation).join(name).to_string_lossy().into_owned()
    }
}

/// This vendor already answered in the conversation, yet has no session to continue: the session was lost.
/// The queued item `drain` sends next: the head after a finished reply, the oldest wake after a failed one without Keep going.
fn next_queued(c: &Conversation) -> Option<usize> {
    let last = c.messages.last()?;
    match last.status {
        Some(Status::Done) => c.queued.iter().position(|q| !q.held && !wait::needs_send(q)),
        Some(Status::Error) if c.keep_going.is_none() && last.error.as_deref() != Some(silence::SHARED_DELIVERY_UNKNOWN) => {
            c.queued.iter().position(|q| q.wake.is_some() && !wait::needs_send(q))
        }
        _ => None,
    }
}

/// Reports of conversations an agent started that wait one behind the other from `at` become one queued turn (D1): the first
/// takes the others' texts and their ids (`Wake::ids`), so five reports cost the lead one turn instead of five, and each is
/// still found delivered after a restart. A message of the person's between two reports keeps them apart.
fn merge_reports(c: &mut Conversation, at: usize) -> bool {
    let report = |q: &QueuedTurn| !q.sending && q.wake.as_ref().is_some_and(|w| w.why == "wake.childDone");
    if !c.queued.get(at).is_some_and(report) {
        return false;
    }
    let end = c.queued[at..].iter().position(|q| !report(q)).map_or(c.queued.len(), |n| at + n);
    if end - at < 2 {
        return false;
    }
    let rest: Vec<QueuedTurn> = c.queued.drain(at + 1..end).collect();
    let head = &mut c.queued[at];
    let wake = head.wake.as_mut().expect("a report carries its wake");
    let merged = !wake.ids.is_empty();
    let texts: Vec<String> = rest.iter().map(|q| q.text.clone()).collect();
    head.text = crate::sibling::finished_many(&head.text, merged, &texts);
    for q in rest {
        wake.ids.push(q.id);
        wake.ids.extend(q.wake.map(|w| w.ids).unwrap_or_default());
    }
    true
}

fn session_was_lost(c: &Conversation, vendor: Vendor) -> bool {
    c.resumable(vendor).is_none() && c.context_messages().iter().any(|m| m.role == Role::Assistant && m.vendor == Some(vendor))
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

fn unix_secs() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64())
}

/// The lifetime of the cache counts from when the request began, and the stream shows the answer only after its first word:
/// this much is taken off the expiry so the note never promises more warmth than there is.
const WARM_MARGIN_MS: u64 = 5_000;

/// How often the quota ledger is written while readings keep coming.
const LEDGER_EVERY: f64 = 30.0;

/// How long a conversation may hold helper transcript activity the record does not show yet. Each kept page is already on
/// disk, so this only bounds how much a crash can leave out of the record; writing a long conversation whole for every
/// helper step took most of a second under the engine lock (measured 2026-10-29: 102 MB, 280 ms to serialize, 510 ms to write).
const TRANSCRIPT_SAVE_EVERY: Duration = Duration::from_secs(2);

/// The readings the ledger remembers that have not reset yet, so Settings has numbers before the first answer.
fn remembered(ledger: &Ledger, now: f64) -> HashMap<(Vendor, String), QuotaReading> {
    Vendor::ALL
        .into_iter()
        .flat_map(|vendor| {
            ledger.of(vendor).readings.iter().filter(move |(_, r)| r.resets_at > now).map(move |(window, r)| {
                ((vendor, window.clone()), QuotaReading { vendor, window: window.clone(), used: r.used, resets_at: r.resets_at })
            })
        })
        .collect()
}

fn new_id() -> String {
    Uuid::new_v4().to_string()
}

/// A message no running CLI owns: streaming and unfinished agents stop, and native requests go. A completed Codex plan remains a decision.
/// Whether [`settle`] would change this message. A long conversation is thousands of settled ones, and one left alone is
/// neither copied nor written again.
fn unsettled(m: &Message) -> bool {
    use crate::model::{QuestionState, TeamState};
    let open = |tool: &ToolUse| {
        tool.ok.is_none()
            && matches!(tool.name.as_str(), "Agent" | "Task" | "Helper" | "Review")
            && (!tool.interrupted
                || tool.sign.is_some()
                || tool.team.as_ref().is_some_and(|team| {
                    team.state != TeamState::Ended || team.messages.iter().any(|m| m.state == Some(QuestionState::Waiting))
                }))
    };
    m.status == Some(Status::Streaming)
        || match &m.permissions {
            None => false,
            Some(waiting) if m.vendor == Some(Vendor::Codex) && m.status == Some(Status::Done) => {
                waiting.iter().any(|p| p.tool != "ExitPlanMode")
            }
            Some(_) => true,
        }
        || m.tools.iter().flatten().any(open)
}

fn settle(m: &mut Message) {
    for tool in m.tools.iter_mut().flatten() {
        if tool.ok.is_none() && matches!(tool.name.as_str(), "Agent" | "Task" | "Helper" | "Review") {
            tool.interrupted = true;
            tool.sign = None;
            if let Some(team) = &mut tool.team {
                team.state = crate::model::TeamState::Ended;
                let mut lapsed = Vec::new();
                for question in team.messages.iter_mut().filter(|m| m.state == Some(crate::model::QuestionState::Waiting)) {
                    question.state = Some(crate::model::QuestionState::Lapsed);
                    lapsed.push(crate::model::TeamMessage {
                        id: new_id(),
                        from: "engine".into(),
                        to: tool.id.clone(),
                        from_name: "engine".into(),
                        to_name: team.name.clone(),
                        kind: crate::model::TeamKind::NoAnswer,
                        text: crate::helper::NO_ANSWER.into(),
                        at: now(),
                        question: question.question.clone(),
                        state: None,
                    });
                }
                team.messages.extend(lapsed);
            }
        }
    }
    if m.vendor == Some(Vendor::Codex) && m.status == Some(Status::Done) {
        if let Some(waiting) = m.permissions.as_mut() {
            waiting.retain(|p| p.tool == "ExitPlanMode");
        }
    } else {
        m.permissions = None;
    }
    if m.status == Some(Status::Streaming) {
        m.status = Some(Status::Stopped);
    }
}

struct Core {
    media: media::Media,
    catalog_store: Option<crate::tools::Store>,
    new_storage: Option<PathBuf>,
    storage_roots: Vec<Arc<PathBuf>>,
    kit_checks: HashMap<String, mcp_servers::LaunchCheck>,
    kit_check_gate: Arc<tokio::sync::Semaphore>,
    #[cfg(test)]
    synchronous_kit_checks: bool,
    #[cfg(test)]
    kit_check_hook: Option<(std::sync::mpsc::Sender<()>, Arc<std::sync::Barrier>, std::sync::mpsc::Sender<Duration>)>,
    background: crate::background::Commands,
    /// Replies waiting for a command stay at work even after the session that owned it retires.
    command_waits: HashMap<String, command_wait::CommandWait>,
    next_wait_timer: u64,
    background_pending: bool,
    opts: EngineOptions,
    bench: bench_switches::BenchSwitches,
    store: Arc<Store>,
    saves: save::Saves,
    /// Tool pictures on their way to disk (`parts`).
    part_writes: parts::Waiting,
    emit: Emit,
    me: Weak<slow_lock::Timed<Core>>,
    /// Conversations in use, the source of truth while the app runs.
    convs: HashMap<String, Conversation>,
    /// The conversations whose helper transcript activity is not in their record yet. Any successful save of a conversation,
    /// or its leaving memory, takes it out; `transcript_timer` says a save is already waiting for them.
    dirty_transcripts: Mutex<HashMap<String, u64>>,
    /// The conversation `Engine::preload` read, until the entry it was read for takes it.
    preloaded: Option<(Conversation, crate::store::Version)>,
    old_inputs_pending: HashSet<String>,
    old_inputs_active: HashSet<String>,
    old_inputs_checked: HashSet<String>,
    old_inputs_deleted: HashSet<String>,
    transcript_timer: bool,
    /// Only the ids of durable child notices waiting for room, never another queue of report text.
    parent_reports: HashMap<String, HashSet<String>>,
    /// Leads whose owed reports are being gathered into their queue, to go out as one turn (`refill_parent_reports`).
    collecting: HashSet<String>,
    /// Conversations whose files a local commit is saving: nothing new starts on them until it returns (`commit.rs`).
    committing: HashSet<String>,
    /// Routine reports held a few seconds before they wake an idle lead, so the ones that follow join them (`report_hold.rs`).
    holds: HashMap<String, report_hold::Hold>,
    /// Reports that wait together go out together, and an idle lead's wake waits for the ones that follow. Off only to
    /// measure the difference (`Engine::set_batch_reports`).
    batch_reports: bool,
    /// The closing box each leading agent last told the tray about (`stage.rs`), so one box is told once. Never saved: after a
    /// restart only a new run ends.
    stage_told: HashMap<String, String>,
    /// Leaders none of whose members, as saved when Faber opened, will wake them, with those members' ids
    /// (`resume_cut_leaders`, which takes them once).
    quiet_teams: HashMap<String, Vec<String>>,
    /// What each conversation last read of another one in its running turn (`siblings.rs`), so reading it again with nothing new
    /// answers briefly. Never saved.
    sibling_reads: HashMap<(String, String), siblings::SeenRead>,
    // A batch loads saved histories in sequence, with one batch reading from disk at a time.
    sibling_history_gate: Arc<tokio::sync::Semaphore>,
    /// Runs git for the copies of project conversations (R201), given by the shell; without it they work in the folder.
    git: Option<copies::GitRunner>,
    git_missing: bool,
    copy_sweeps: crate::project::maintenance::Sweeps,
    /// Faber's own browser (R161 step 7), given by the shell where it has one; without it the tool is not offered.
    browser: Option<std::sync::Arc<dyn crate::browser::Browser>>,
    /// Faber's own command table (R585), given by the front end that holds it; without it the `faber` tool is not offered.
    table: Option<std::sync::Arc<dyn crate::commands::Commands>>,
    /// Runs a project's checks (`crate::verify`), given by the shell; without it the tool is not offered.
    verifier: Option<std::sync::Arc<crate::verify::Verifier>>,
    /// Where the catalog install of a project's agent downloads from instead of the real hosts (tests; a loopback address only).
    setup_source: Option<String>,
    /// Tests: this computer is taken to have no Node, so a tool that needs it is refused before any card.
    node_missing: bool,
    /// The exact child action each conversation is waiting for the person to approve.
    child_proposals: HashMap<String, project_guard::ChildProposal>,
    /// The install card each conversation waits on: the call it answers and the process that made it (`engine/toolbox.rs`).
    installs: HashMap<String, toolbox::PendingChange>,
    settings_changes: HashMap<String, settings_change::PendingSetting>,
    web_revision: u64,
    #[cfg(test)]
    settings_audit_barrier: Option<(tokio::sync::oneshot::Sender<()>, tokio::sync::oneshot::Receiver<()>)>,
    replacements: HashMap<String, toolbox_replace::PendingReplacement>,
    replacement_runs: HashMap<String, Arc<std::sync::atomic::AtomicBool>>,
    /// The question card of `offer_bigger` each conversation waits on: the call it answers and the process that made it. Its answer
    /// goes back as the tool's result, never to the CLI as a control response (`engine/toolbox.rs`, `engine/answer.rs`).
    bigger: HashMap<String, (String, u64)>,
    /// Per conversation, the turn in which Full access already sent a missing plan contract back to the agent by itself
    /// (`engine/plan.rs`): once per turn, so an agent that retries without a contract meets the card.
    plan_returned: HashMap<String, String>,
    /// Installs the project agent's allowed `catalog` calls are running now (`engine/toolbox.rs`): work the running list does not
    /// show, so an app update waits for them as it does for a CLI install of the setup screen.
    agent_installs: usize,
    /// Tests: catalog items the agent can install in place of the shipped ones (`Engine::set_catalog_items`).
    test_items: Vec<&'static crate::tools::Item>,
    live: HashMap<String, Live>,
    /// When each conversation was last continued after a restart cut its reply (`closed.rs`), the newest few, in memory.
    closed_continues: HashMap<String, Vec<u64>>,
    update_resumes: HashSet<String>,
    worker_memory: worker_memory::State,
    /// The model on this PC, while it runs, and how the last one ended when it stopped by itself.
    local: Option<local::Served>,
    local_failed: Option<LocalStatus>,
    /// The test under way: its number and its model.
    local_trial: Option<(u64, String)>,
    local_fetches: local::Fetches,
    /// Set while an install of Faber closes the engine's admission (`Engine::install_admission`): nothing new starts.
    installing: bool,
    /// Compactions the agents asked for, done once their turn ends (`compact.rs`).
    compacts: HashMap<String, compact::Plan>,
    /// Requests of drawn MCP Apps under way, by conversation (`apps.rs`): its session is at work while there is one.
    app_calls: HashMap<String, usize>,
    /// Tools apps ran without asking, by conversation: since when and how many (`apps.rs`).
    app_reads: HashMap<String, (f64, u32)>,
    /// Compactions the CLI is running, watched for their time (`compact.rs`, task 110).
    compactions: HashMap<String, compact::Timed>,
    /// Conversations compacted since their last message went out: the next one carries the person's own words again
    /// (`compact::Core::goal_pin`). Kept in memory only; a restart forgets it, as it forgets the live session.
    repins: HashSet<String>,
    /// The done each reply under way last had refused for want of proof, until its turn ends (`verifying.rs`).
    refused_dones: HashMap<String, verifying::RefusedDone>,
    /// Notes over their target that an agent was already asked to fold, by the hash of their text (`ended.rs`).
    folds_asked: HashSet<String>,
    /// Which conversation branched from which (`versions.rs`), read at the first look.
    links: Option<Vec<(String, String)>>,
    /// The Keep going turn at which Faber last compacted a conversation by itself, so a compaction that failed is not
    /// asked again before the next turn (`compact::compact_at_boundary`).
    boundary: HashMap<String, u32>,
    /// A new conversation still being typed: its CLI starts before the first message is sent.
    draft: Option<String>,
    /// The level the screen picked for the new conversation being sent, taken by its first turn (`access.rs`).
    new_access: Option<Permissions>,
    /// The message being sent does not come from the screen (`computer.rs`).
    sending_outside: bool,
    /// Messages no one may be there for: computer control does not answer during their turns.
    computer_unattended: HashSet<String>,
    /// The conversation the screen showed last: it stays in memory (`evict.rs`).
    shown: Option<String>,
    /// What a conversation that left memory knew only there, given back when it is read again (`evict.rs`).
    evicted: HashMap<String, evict::Evicted>,
    /// Streaming text goes to the screen at most ~30 times a second; the message waiting per conversation.
    pending: HashMap<String, String>,
    next_sid: u64,
    creative_runs: std::collections::HashSet<String>,
    tick: u64,
    /// The shared Codex processes, one per area, hooks choice and permissions. Faber's internal questions (routing) use an
    /// Isolated process of their own, so nothing the person's setting allows ever reaches them.
    codex: HashMap<(Area, bool, Permissions), CodexServer>,
    codex_prepared: HashMap<String, ((Area, bool, Permissions), u64)>,
    /// The ChatGPT model the account recommends, once the CLI has listed the models.
    codex_recommended: Option<String>,
    /// Every model the account can run on Codex, once listed.
    codex_models: Vec<String>,
    /// The last advertised list per AI, used before a conversation has its own. Never saved.
    commands: BTreeMap<Vendor, Vec<Command>>,
    mcp_servers: HashMap<(String, Vendor), mcp_servers::Reading>,
    /// The latest reading of each quota window, per vendor. Auto prices the models by the share used.
    quotas: HashMap<(Vendor, String), QuotaReading>,
    /// The running list as last emitted.
    running: Running,
    /// Auto's route for the latest first message or draft.
    guess: Option<auto::Guess>,
    next_draft: Option<auto::Draft>,
    queued_routes: HashMap<String, auto::QueuedRoute>,
    /// The waiting messages whose `after` Faber still decides (`set_apart`), each with its conversation: the person pressed neither
    /// button of theirs. Not saved: after a restart a mark stays as it was.
    timed_by_faber: HashMap<String, String>,
    spare: Option<auto::Spare>,
    /// What Auto learned from the answers the person redid or kept (`auto-learned.json`).
    learned: crate::auto_learned::Learned,
    /// What each tool's latest version broke of Faber's, from its start report (`tool-checks.json`, `crate::sentinels`).
    tool_checks: crate::sentinels::ToolChecks,
    /// What Faber remembers about each vendor's quota (`budget.json`).
    ledger: Ledger,
    ledger_saved: f64,
    /// Safety changes cannot admit work after a failed ledger save.
    ledger_failed: bool,
    /// The conversations whose last save failed. The person is told when the first one fails, `shutdown` tries each again,
    /// and a save that works takes its conversation out (`Core::save`).
    save_failed: Mutex<HashSet<String>>,
    /// No ownership or unreadable authority: keep Chat in memory and leave the durable budget intact.
    projects_closed: bool,
    /// When each vendor's quota is read next (cadence.rs), and which readings are under way.
    cadence: Cadence,
    reading: HashSet<Vendor>,
    /// The watcher runs (the shell started it and the screen said the PC's offset): only then do events start readings.
    watching: bool,
    /// The engine is shutting down: no new quota reading starts.
    closing: bool,
    /// `/usage` turned out to ask a model: Claude's quota is then read from its own answers only.
    usage_command_spent: bool,
    /// When a Claude probe (`account::claude_probe`) last gave no clean reading: what it saw about extra usage may be lost, so
    /// only word newer than this lets the next one run.
    probe_unfinished_at: f64,
    /// The newer flags the installed Claude Code takes; none until `detect_claude_flags` has read them.
    claude_flags: crate::claude::ClaudeFlags,
    claude_fork: bool,
    /// The `Cli::stamp` the flags above were read under (or are being read under): a different one means the CLI was updated or
    /// downgraded since, and what it takes is unknown until the help is read again.
    claude_stamp: Option<String>,
    /// When a failed Codex read last counted against the plan check.
    codex_failed_at: f64,
    /// The PC's offset from UTC in seconds, as the screen reports it.
    utc_offset: i64,
    offset_known: bool,
    watch_requested: bool,
    clock: Option<Clock>,
    /// Scales the fixed waits of "keep going" (retries, rests, the question timer); 1 outside tests.
    keep_pace: f64,
    transfers: HashMap<String, recovery::Transfer>,
    /// First messages whose separate copy is still being made, by conversation.
    copying: HashMap<String, copies::Held>,
    /// Helpers at work (R161), by the agent's tool call that started each.
    helpers: HashMap<String, helpers::Run>,
    /// What the person wrote to a helper before its CLI was at work (call id, then message id and words), and the calls that
    /// started or failed to start, so a message after their end is refused rather than kept.
    helper_early: HashMap<String, Vec<(String, String)>>,
    helper_seen: HashSet<String>,
    /// The models a project agent's own subagents run on, with the process (`sid`) they were set for (`helpers::subagent_models`).
    subagents: HashMap<String, (u64, crate::helper::Subagents)>,
    reviews: HashMap<String, review::Run>,
    /// The quick questions on the side (R250), by conversation, and the ones still asking, by question.
    asides: HashMap<String, Vec<aside::Aside>>,
    asking: HashMap<String, aside::Asking>,
    titles: HashMap<String, title::Pending>,
    /// The lesson question under way, by conversation, and the last finished answer each conversation was read for one.
    lessons: HashMap<String, lessons::Pending>,
    lesson_seen: HashMap<String, lessons::Seen>,
    lesson_writing: Arc<lessons::Writing>,
    /// The projects whose lesson skills were checked against the record in this run.
    lesson_reconciled: HashSet<String>,
    /// Answers the lesson question in place of a model; tests only.
    #[cfg(test)]
    lesson_ask: Option<Ask>,
    /// Answers the ask judge in place of a model (`set_judge_ask`); tests only.
    judge_ask: Option<Ask>,
    /// Whether a project's first request gets the ask judge's read; the app turns it on (`enable_ask_judge`).
    judge_on: bool,
    /// Each project's never-touch paths last read well (R575), kept for a start whose decision list cannot be read.
    protected_seen: HashMap<String, Vec<String>>,
    /// The ask judge's note for a conversation's first reply, read once when that turn goes out (`clarify.rs`).
    judge_notes: HashMap<String, (String, String)>,
    /// Latest unified one-read result per conversation (R602), until the turn it judged is dispatched.
    last_reads: HashMap<String, crate::route::OneRead>,
    /// The router's verdict on a first message whose answer could not wait for it, until the next one (`auto.rs`, `by_role`).
    late_routes: HashMap<String, crate::route::Asked>,
    /// The review depth of each conversation's newest request, with the reply it was set on (`review.rs`).
    review_depths: HashMap<String, (String, crate::review::ReviewDepth)>,
    #[cfg(test)]
    title_ask: Option<Ask>,
    /// The subagents of each running reply, followed for signs of being stuck.
    watched: HashMap<String, stuck_watch::Watched>,
    /// Standing goals: what the 30 second loop keeps between looks (`goals.rs`).
    goals: goals::Watch,
    /// Off-hours expiring-quota watcher (R605): rides on the same 30 second loop with zero idle cost.
    expiring_quota: expiring_quota::Watch,
    schedules: schedules::Watch,
    /// When each running reply last heard from its CLI, and the one check that looks for silence (`silence.rs`).
    heard: HashMap<String, silence::Heard>,
    after_pictures: HashMap<String, pictures::PictureTask>,
    apps: Vec<run_app::Run>,
    /// The person's terminals (`terminals.rs`): they die with their conversation and with Faber.
    terminals: Arc<terminals::Terminals>,
    listening: bool,
    /// When the silence check last looked (`silence.rs`).
    looked: f64,
    /// How many times each draft was routed while the person typed it (`route_draft`); sending the message resets it.
    draft_routes: HashMap<String, u8>,
    /// The work a lead stated for a conversation it just started (`siblings.rs`), until that conversation's first message
    /// is routed: the table picks from it at once and no classifier reads the brief.
    given: HashMap<String, crate::route::Asked>,
    /// The pull request each project conversation follows, by conversation (R200), and what reads one.
    follows: HashMap<String, pr_watch::Watch>,
    wait_timers: HashMap<String, wait::WaitTimer>,
    pr_reader: PrReader,
    /// The person's gh for the PR tab, and the views it keeps (`pr_view.rs`).
    pr_gh: pr_view::PrGh,
    rewind: rewind::State,
    unclean_exit: Option<crate::crash::UncleanExit>,
    project_states: Mutex<HashMap<String, crate::project::FolderNow>>,
    project_refresh_generation: u64,
    project_refresh_running: bool,
    chat_dir: PathBuf,
    #[cfg(windows)]
    _chat_directory: faber_winproc::MemoryDirectory,
    _data_directory: crate::workspace::DataDirectory,
}

/// How often Claude's plan is checked again.
const PLAN_EVERY: f64 = 15.0 * 60.0;

/// A handle to the engine; clones share the same engine.
#[derive(Clone)]
pub struct Engine {
    core: Arc<slow_lock::Timed<Core>>,
    runtime: tokio::runtime::Handle,
}

impl Engine {
    /// Opens the engine and settles its start at once ([`Engine::begin`], then [`Engine::settle_start`]).
    pub fn new(opts: EngineOptions, emit: Emit) -> std::io::Result<Engine> {
        let engine = Engine::begin(opts, emit)?;
        let _ = engine.settle();
        Ok(engine)
    }

    /// Builds the engine with only what its first answer needs, so the screen lists the conversations at once. What reads
    /// every conversation file waits for [`Engine::settle_start`], which the shell runs right after, off the screen's path.
    /// The temporary conversations the last run left go here, before any answer, so the screen never reopens one: which
    /// files are temporary comes from the rows the list keeps (`Store::temporary_ids`), and only changed files are read.
    pub fn begin(opts: EngineOptions, emit: Emit) -> std::io::Result<Engine> {
        Self::begin_with_storage(opts, emit, Default::default())
    }

    pub fn begin_with_storage(
        mut opts: EngineOptions,
        emit: Emit,
        (new_storage, storage_roots): (Option<PathBuf>, std::collections::BTreeSet<PathBuf>),
    ) -> std::io::Result<Engine> {
        let data_directory = crate::workspace::DataDirectory::open(&opts.data_dir)?;
        #[cfg(windows)]
        let chat_directory = crate::workspace::relocation::open(&opts.data_dir, &opts.chat_dir)?;
        #[cfg(windows)]
        let chat_dir = crate::permissions::checked_folder(&chat_directory.0)
            .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::PermissionDenied))?;
        #[cfg(not(windows))]
        let chat_dir = crate::workspace::unix_chat::open(&opts.data_dir)?;
        // Snapshot verification and cleanup run outside Core; an unready catalog never delays a session.
        let catalog_store = crate::tools::Store::new(&opts.data_dir).with_new_storage(new_storage.as_deref());
        catalog_store.set_runtime(opts.runtime.clone());
        let catalog_emit = emit.clone();
        catalog_store.set_on_ready(Arc::new(move || catalog_emit(AppEvent::Catalog)));
        crate::startup::mark("catalog");
        let mut store = Store::new(&opts.data_dir);
        crate::startup::mark("store");
        opts.clis = local::with_local(&store, opts.clis);
        // Config files a crash left behind (`own_servers::FOLDER`): each holds keys and no session of this run reads it.
        let _ = std::fs::remove_dir_all(opts.data_dir.join(crate::own_servers::FOLDER).join("launch"));
        // What a crash left would let a server answer: no turn is running yet.
        let _ = std::fs::remove_dir_all(opts.data_dir.join("computer-control"));
        let catalog_prepare = catalog_store.clone();
        let permissions = store.settings().permissions();
        opts.runtime.spawn_blocking(move || {
            if let Err(error) = catalog_prepare.clear_removed() {
                eprintln!("tools: Undo recovery or cleanup failed: {error}");
            }
            for vendor in [Vendor::Claude, Vendor::Codex] {
                for area in [Area::Chat, Area::Project] {
                    catalog_prepare.prepare_kit_for(vendor, "", None, area, permissions, &[]);
                }
            }
        });
        let search = store.search();
        let learned = store.auto_learned();
        let tool_checks = store.tool_checks();
        let owned = store.claim_budget().is_ok();
        let mut ledger = store.ledger();
        let projects_closed = !owned
            || store.ledger_checked().is_err()
            || match crate::project::budget::recover_unbounded(&mut ledger) {
                Ok(true) => store.save_ledger(&ledger).is_err(),
                Ok(false) => false,
                Err(_) => true,
            };
        let quotas = remembered(&ledger, unix_secs());
        crate::startup::mark("ledger");
        let runtime = opts.runtime.clone();
        let pr_gh = pr_view::PrGh::new(&opts.data_dir);
        let pr_reader = gh_reader(&opts.data_dir);
        let rewind = rewind::State::new(&opts.data_dir);
        crate::startup::mark("rewind");
        let unclean_exit = crate::crash::take_unclean(&opts.data_dir);
        let slow_log = opts.data_dir.clone();
        let terminals = {
            let emit = emit.clone();
            Arc::new(terminals::Terminals::new(Arc::new(move |event| {
                emit(match event {
                    terminals::Event::Data { conversation, text } => AppEvent::Terminal { conversation_id: conversation, data: text },
                    terminals::Event::Exit { conversation, code } => AppEvent::TerminalExit { conversation_id: conversation, code },
                })
            })))
        };
        let core = Arc::new_cyclic(|me| {
            slow_lock::Timed::new(
                Core {
                    media: Default::default(),
                    catalog_store: Some(catalog_store),
                    new_storage,
                    storage_roots: storage::protect_roots(storage_roots),
                    kit_checks: HashMap::new(),
                    worker_memory: Default::default(),
                    local: None,
                    local_failed: None,
                    local_trial: None,
                    local_fetches: local::Fetches::default(),
                    kit_check_gate: Arc::new(tokio::sync::Semaphore::new(1)),
                    #[cfg(test)]
                    synchronous_kit_checks: false,
                    #[cfg(test)]
                    kit_check_hook: None,
                    background: Default::default(),
                    command_waits: HashMap::new(),
                    next_wait_timer: 0,
                    background_pending: false,
                    opts,
                    bench: Default::default(),
                    chat_dir,
                    store: Arc::new(store),
                    saves: Default::default(),
                    part_writes: Default::default(),
                    emit,
                    me: me.clone(),
                    convs: HashMap::new(),
                    dirty_transcripts: Mutex::new(HashMap::new()),
                    preloaded: None,
                    old_inputs_pending: HashSet::new(),
                    old_inputs_active: HashSet::new(),
                    old_inputs_checked: HashSet::new(),
                    old_inputs_deleted: HashSet::new(),
                    transcript_timer: false,
                    parent_reports: HashMap::new(),
                    collecting: HashSet::new(),
                    committing: HashSet::new(),
                    holds: HashMap::new(),
                    batch_reports: true,
                    stage_told: HashMap::new(),
                    quiet_teams: HashMap::new(),
                    sibling_reads: HashMap::new(),
                    sibling_history_gate: Arc::new(tokio::sync::Semaphore::new(1)),
                    live: HashMap::new(),
                    closed_continues: HashMap::new(),
                    update_resumes: HashSet::new(),
                    installing: false,
                    compacts: HashMap::new(),
                    app_calls: HashMap::new(),
                    app_reads: HashMap::new(),
                    compactions: HashMap::new(),
                    repins: HashSet::new(),
                    refused_dones: HashMap::new(),
                    links: None,
                    boundary: HashMap::new(),
                    draft: None,
                    new_access: None,
                    sending_outside: false,
                    computer_unattended: HashSet::new(),
                    shown: None,
                    evicted: HashMap::new(),
                    pending: HashMap::new(),
                    next_sid: 0,
                    creative_runs: Default::default(),
                    folds_asked: Default::default(),
                    tick: 0,
                    codex: HashMap::new(),
                    codex_prepared: HashMap::new(),
                    codex_recommended: None,
                    codex_models: vec![],
                    commands: BTreeMap::new(),
                    mcp_servers: HashMap::new(),
                    quotas,
                    running: Running::default(),
                    guess: None,
                    next_draft: None,
                    queued_routes: HashMap::new(),
                    timed_by_faber: HashMap::new(),
                    spare: None,
                    learned,
                    tool_checks,
                    ledger,
                    ledger_saved: 0.0,
                    ledger_failed: false,
                    save_failed: Mutex::new(HashSet::new()),
                    projects_closed,
                    cadence: Cadence::default(),
                    reading: HashSet::new(),
                    watching: false,
                    closing: false,
                    usage_command_spent: false,
                    probe_unfinished_at: f64::MIN,
                    claude_flags: Default::default(),
                    claude_fork: false,
                    claude_stamp: None,
                    codex_failed_at: f64::MIN,
                    utc_offset: 0,
                    offset_known: false,
                    watch_requested: false,
                    clock: None,
                    keep_pace: 1.0,
                    transfers: HashMap::new(),
                    copying: HashMap::new(),
                    helpers: HashMap::new(),
                    helper_early: HashMap::new(),
                    helper_seen: HashSet::new(),
                    subagents: HashMap::new(),
                    reviews: HashMap::new(),
                    asides: HashMap::new(),
                    asking: HashMap::new(),
                    titles: HashMap::new(),
                    lessons: HashMap::new(),
                    lesson_seen: HashMap::new(),
                    lesson_writing: Arc::default(),
                    lesson_reconciled: HashSet::new(),
                    #[cfg(test)]
                    lesson_ask: None,
                    #[cfg(test)]
                    title_ask: None,
                    judge_ask: None,
                    judge_on: false,
                    protected_seen: HashMap::new(),
                    judge_notes: HashMap::new(),
                    last_reads: HashMap::new(),
                    late_routes: HashMap::new(),
                    review_depths: HashMap::new(),
                    watched: HashMap::new(),
                    goals: Default::default(),
                    expiring_quota: Default::default(),
                    schedules: Default::default(),
                    heard: HashMap::new(),
                    after_pictures: HashMap::new(),
                    apps: Vec::new(),
                    terminals: terminals.clone(),
                    listening: false,
                    looked: 0.0,
                    draft_routes: HashMap::new(),
                    given: HashMap::new(),
                    follows: HashMap::new(),
                    wait_timers: HashMap::new(),
                    pr_reader,
                    pr_gh,
                    browser: None,
                    table: None,
                    verifier: None,
                    setup_source: None,
                    node_missing: false,
                    child_proposals: HashMap::new(),
                    installs: HashMap::new(),
                    settings_changes: HashMap::new(),
                    web_revision: 0,
                    #[cfg(test)]
                    settings_audit_barrier: None,
                    replacements: HashMap::new(),
                    replacement_runs: HashMap::new(),
                    bigger: HashMap::new(),
                    plan_returned: HashMap::new(),
                    agent_installs: 0,
                    test_items: Vec::new(),
                    git: None,
                    git_missing: false,
                    copy_sweeps: Default::default(),
                    rewind,
                    unclean_exit,
                    project_states: Mutex::new(HashMap::new()),
                    project_refresh_generation: 0,
                    project_refresh_running: false,
                    _data_directory: data_directory,
                    #[cfg(windows)]
                    _chat_directory: chat_directory.1,
                },
                Some(&slow_log),
            )
        });
        let engine = Engine { core, runtime };
        engine.with(|c| c.sweep_temporary());
        crate::startup::mark("temporary");
        let _ = search.start();
        engine.refresh_project_folders();
        engine.recover_rewind();
        crate::startup::mark("rewind-recovery");
        Ok(engine)
    }

    /// The rest of a start, which finds saved recovery candidates (`Store::start_scan`) with the engine free: the
    /// reports owed to team leaders are queued, and each conversation Keep going was on in goes on (`resume_keep_going`).
    pub fn settle_start(&self) {
        let keep_going = self.settle();
        self.resume_keep_going_from(keep_going);
    }

    /// Settles the start and gives the conversations saved with Keep going on.
    fn settle(&self) -> Vec<String> {
        let store = self.with(|c| c.store.clone());
        let scan = store.start_scan();
        crate::startup::mark("scan");
        let (parent_reports, quiet_teams) = Core::restore_parent_reports(&store, &scan);
        crate::startup::mark("reports");
        self.with(|c| {
            for (parent, children) in parent_reports {
                c.parent_reports.entry(parent).or_default().extend(children);
            }
            c.quiet_teams = quiet_teams;
            for parent in c.parent_reports.keys().cloned().collect::<Vec<_>>() {
                c.refill_parent_reports(&parent);
            }
        });
        crate::startup::mark("refill");
        self.with(|c| {
            for id in &scan.waiting_on {
                c.restore_wait(id);
            }
        });
        scan.keep_going
    }

    /// Clones the index handle under the lock, then does the search outside it, on a blocking worker.
    pub fn search_messages(&self, query: &str, area: Area) -> Result<crate::search::Results, &'static str> {
        self.with(|c| c.store.search()).query(query, area)
    }

    /// The blocking read runs outside the engine lock, as sidebar search does.
    pub fn prompt_history(&self, conversation_id: Option<&str>, area: Area, project_id: Option<&str>) -> Result<Vec<String>, &'static str> {
        self.with(|c| c.store.search()).prompt_history(conversation_id, area, project_id)
    }

    pub fn prompt_history_cancellable(
        &self,
        conversation_id: Option<&str>,
        area: Area,
        project_id: Option<&str>,
        cancelled: &std::sync::atomic::AtomicBool,
    ) -> Result<Vec<String>, &'static str> {
        self.with(|c| c.store.search()).prompt_history_cancellable(conversation_id, area, project_id, cancelled)
    }

    pub fn search_messages_cancellable(
        &self,
        query: &str,
        area: Area,
        cancelled: &std::sync::atomic::AtomicBool,
    ) -> Result<crate::search::Results, &'static str> {
        self.with(|c| c.store.search()).query_cancellable(query, area, cancelled)
    }

    #[track_caller]
    fn with<T>(&self, f: impl FnOnce(&mut Core) -> T) -> T {
        self.with_saves(true, f)
    }

    // Save-before-unload paths must not expose an older file to another entry.
    #[track_caller]
    fn with_saves<T>(&self, deferred: bool, f: impl FnOnce(&mut Core) -> T) -> T {
        let _inside = self.runtime.enter();
        let (answer, batch) = {
            let mut core = self.core.lock().unwrap_or_else(|e| e.into_inner());
            core.finish_saves();
            core.saves.deferred = deferred.then(|| Mutex::new(Vec::new()));
            core.saves.at_once = !deferred;
            let answer = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(&mut core)));
            let batch = core.take_saves();
            core.saves.at_once = false;
            (answer, batch)
        };
        batch.write();
        self.core.lock().unwrap_or_else(|e| e.into_inner()).finish_saves();
        match answer {
            Ok(answer) => answer,
            Err(panic) => std::panic::resume_unwind(panic),
        }
    }

    pub fn vendors(&self) -> Vec<Vendor> {
        self.with(|c| c.vendors())
    }
    /// The PC's offset from UTC in seconds (east is positive). The engine has no time zone database, so the screen says.
    pub fn set_utc_offset(&self, secs: i64) {
        let start_watching = self.with(|c| {
            let start = !c.offset_known && c.watch_requested;
            c.utc_offset = secs.clamp(-14 * 3600, 14 * 3600);
            c.offset_known = true;
            c.wake_waiting();
            c.emit_usage();
            start
        });
        if start_watching {
            self.watch_accounts();
        }
    }
    /// Replaces the clock; the quota arithmetic reads the time through it.
    pub fn set_time_source(&self, clock: Clock) {
        self.with(|c| {
            c.clock = Some(clock);
            // Which remembered readings are still current depends on the clock.
            for (key, reading) in remembered(&c.ledger, c.secs()) {
                c.quotas.entry(key).or_insert(reading);
            }
        })
    }
    /// Asks each connected CLI who is signed in and on which plan, and keeps the answers in the ledger: Claude Code through its
    /// status command, Codex through a short-lived server (which also refreshes its quota readings). A check that fails or
    /// times out refreshes nothing, and three in a row make Settings ask the user which plan they have.
    pub async fn check_plans(&self, timeout: Duration) {
        type Job = (Vendor, Cli, Spawner, PathBuf, bool);
        let jobs: Vec<Job> = self.with(|c| {
            c.opts.clis.iter().map(|(v, cli)| (*v, cli.clone(), c.opts.spawn.clone(), c.opts.data_dir.clone(), c.opts.windows)).collect()
        });
        let mut claude_quota = None;
        for (vendor, cli, spawn, cwd, windows) in jobs {
            match vendor {
                Vendor::Claude => claude_quota = self.check_claude_plan(timeout).await,
                // Antigravity has no quota read. Setup checks its sign-in and tier without prompting a model.
                Vendor::Gemini | Vendor::Local => {}
                Vendor::Codex => {
                    let events = read_codex_limits(&cli.command, &cwd, windows, spawner(&spawn, &cli), timeout).await;
                    self.with(|c| {
                        c.codex_plan_checked(events);
                        c.emit_usage();
                    });
                }
            }
        }
        // Optional quota work cannot hold up either vendor's completed account check.
        if let Some((cli, spawn, cwd)) = claude_quota {
            let events = account::claude_limits(&cli, &spawn, &cwd, timeout).await;
            self.with(|c| {
                c.zero_turn_checked(Vendor::Claude, events);
                c.emit_usage();
            });
        }
    }
    /// Checks the Claude plan; when the account is a subscription, returns what a zero-token quota read needs.
    async fn check_claude_plan(&self, timeout: Duration) -> Option<(Cli, Spawner, PathBuf)> {
        let (cli, spawn, cwd) =
            self.with(|c| c.opts.clis.get(&Vendor::Claude).map(|cli| (cli.clone(), c.opts.spawn.clone(), c.opts.data_dir.clone())))?;
        let found = account::claude_account(&cli, &spawn, &cwd, timeout).await;
        let subscription = found.as_ref().is_some_and(|s| s.billing == Some(Billing::Subscription));
        self.with(|c| {
            c.claude_plan_checked(found);
            c.emit_usage();
        });
        subscription.then_some((cli, spawn, cwd))
    }
    /// The newer flags the installed Claude Code is known to take (none until the help has been read).
    pub fn claude_flags(&self) -> crate::claude::ClaudeFlags {
        self.with(|c| c.claude_flags)
    }

    /// What this tool's latest update stopped from reaching it, one line each for its card in Settings.
    pub fn tool_breaks(&self, vendor: Vendor) -> Vec<crate::sentinels::Broken> {
        self.with(|c| c.tool_checks.broken(vendor))
    }

    /// Reads once which newer flags the installed Claude Code lists in `--help` (`autocompact`, `permission-prompts`). Until it
    /// answers, and if it never does, every Claude process starts as it did before those flags existed. The shell starts it once.
    pub fn detect_claude_flags(&self) {
        self.with(|c| c.probe_claude_flags());
    }

    /// Once the screen supplies its local offset: checks Claude's plan every quarter of an hour, and reads both quotas on the
    /// schedule in `cadence.rs` (at start, every few minutes, after a wake). The shell starts it once.
    pub fn watch_accounts(&self) {
        let Some(me) = self.with(|c| {
            c.watch_requested = true;
            c.watching |= c.offset_known;
            c.offset_known.then(|| c.me.clone())
        }) else {
            return;
        };
        let runtime = self.runtime.clone();
        let handle = runtime.clone();
        runtime.spawn(async move {
            let mut plan_checked = f64::MIN;
            let mut idle_checked = f64::MIN;
            loop {
                let Some(core) = me.upgrade() else { return };
                let engine = Engine { core, runtime: handle.clone() };
                let now = engine.with(|c| {
                    c.quota_tick();
                    c.goals_tick();
                    c.expiring_quota_tick();
                    c.schedules_tick();
                    c.secs()
                });
                if !(0.0..evict::LET_GO_EVERY).contains(&(now - idle_checked)) {
                    idle_checked = now;
                    engine.let_idle_go();
                }
                if !(0.0..PLAN_EVERY).contains(&(now - plan_checked)) {
                    plan_checked = now;
                    engine.check_claude_plan(Duration::from_secs(20)).await;
                }
                drop(engine);
                tokio::time::sleep(Duration::from_secs_f64(TICK)).await;
            }
        });
    }
    /// The plan the user named when it could not be detected. It never overrides how the login is billed, and a later
    /// detection that disagrees removes it.
    pub fn answer_plan(&self, vendor: Vendor, plan: &str) {
        let plan: String = plan.trim().to_ascii_lowercase().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_').take(40).collect();
        self.with(|c| {
            if !plan.is_empty() {
                c.ledger.of_mut(vendor).typed_plan = Some(plan);
                c.save_ledger(true);
                c.emit_usage();
            }
        })
    }
    /// A copy of what the engine remembers about each vendor's quota, for Settings and for tests.
    pub fn ledger(&self) -> Ledger {
        self.with(|c| c.ledger.clone())
    }
    /// Quota readings and account facts that came from outside a conversation, such as a short-lived CLI process asked
    /// for them. Anything else in `events` is ignored.
    pub fn note_account_events(&self, vendor: Vendor, events: Vec<EngineEvent>) {
        self.with(|c| events.into_iter().for_each(|e| c.note_account_event(vendor, e)))
    }
    /// Lets a project's first request get the ask judge's read (R574, `clarify.rs`); the app calls it once at start.
    pub fn enable_ask_judge(&self) {
        self.with(|c| c.judge_on = true)
    }
    /// Answers the ask judge in place of a model, so a test calls none (`clarify.rs`).
    #[doc(hidden)]
    pub fn set_judge_ask(&self, ask: Ask) {
        self.with(|c| c.judge_ask = Some(ask))
    }
    pub fn set_codex_models(&self, models: Vec<String>, recommended: Option<String>) {
        self.with(|c| {
            c.codex_models = models;
            c.codex_recommended = recommended;
        })
    }
    /// The first message of a conversation in Auto, while the user types it.
    pub fn route_draft(&self, req: WarmRequest, text: String) {
        self.with(|c| {
            if c.project_warm_allowed(&req) {
                c.route_draft(req, text);
            }
        })
    }
    pub fn state(&self) -> AppState {
        self.with(|c| c.state())
    }

    pub fn projects(&self) -> Vec<Project> {
        self.with(|c| c.project_catalog())
    }

    pub fn quota_view(&self) -> (Vec<QuotaReading>, Vec<VendorUsage>) {
        self.with(|c| (c.quota_readings(), c.usage()))
    }

    /// The conversation list uses saved summaries and live activity, without assembling the screen's state.
    pub fn conversation_list(&self) -> (Vec<Summary>, Vec<(String, RunState)>) {
        self.with(|core| {
            let mut rows = core.listed_rows();
            for row in &mut rows {
                if let Some(c) = core.convs.get(&row.id) {
                    row.reply_state = Some(crate::conversation_state::ReplyState::of(c.messages.last()));
                    row.waiting_on.clone_from(&c.waiting_on);
                }
            }
            let running = core
                .running
                .items
                .iter()
                .filter_map(|item| core.read_run_state(item).map(|state| (item.conversation_id.clone(), state)))
                .collect();
            (rows, running)
        })
    }

    pub fn background_commands(&self) -> crate::background::List {
        self.with(|c| c.background.list())
    }

    pub async fn stop_background(&self, id: &str) -> Result<(), &'static str> {
        let (session, native) = self.with(|c| c.background.stop(id)).ok_or("error.backgroundGone")?;
        match tokio::time::timeout(Duration::from_secs(5), session.stop_background(&native)).await {
            Ok(Ok(crate::events::Delivery::Delivered)) => Ok(()),
            Ok(Ok(crate::events::Delivery::Unknown)) => Err("error.backgroundGone"),
            _ => Err("error.backgroundStop"),
        }
    }
    pub fn settings(&self) -> Settings {
        self.with(|c| c.store.settings())
    }
    pub fn save_settings(&self, patch: Settings) -> Result<Settings, String> {
        self.with(|c| {
            let settings = c.save_settings(patch)?;
            // Plan approval saves internally and refreshes only after its continuation is queued.
            c.refresh_running();
            Ok(settings)
        })
    }
    /// Keeps the extension folders of Faber's browser's developer mode: only the shell's Extensions panel calls it, after the
    /// person picked each folder, which `save_settings` never changes.
    pub fn set_browser_extensions(&self, list: Vec<crate::model::BrowserExtension>) -> Result<Settings, String> {
        self.with(|c| {
            let settings = Settings { browser_extensions: Some(list), ..c.store.settings() };
            c.store.save_settings(&settings).map_err(|_| "error.settings.saveFailed".to_string())?;
            Ok(settings)
        })
    }
    pub fn open(&self, id: &str) -> Option<Conversation> {
        self.with(|core| core.opened(id))
    }
    /// Project a read-only view without cloning the history or changing the person's selection.
    pub fn view_conversation<T>(&self, id: &str, view: impl FnOnce(&Conversation, Option<RunState>) -> T) -> Option<T> {
        self.with(|core| {
            let running = core.running.items.iter().find(|item| item.conversation_id == id).map(|item| item.state);
            core.load(id).map(|conversation| view(conversation, running))
        })
    }
    /// An already open history is borrowed. Opening a saved page does not retain it or hold the engine lock.
    /// With no starting offset, select the most recent `limit` messages. The view receives the state for reads and
    /// whether the running panel has an item, which also covers a declared wait by itself.
    pub fn view_history<T>(
        &self,
        id: &str,
        start: Option<usize>,
        limit: usize,
        view: impl FnOnce(crate::history::Page, Option<RunState>, bool) -> T,
    ) -> Option<T> {
        let (store, view) = match self.with(|core| {
            let Some(c) = core.convs.get(id) else { return Err((core.store.clone(), view)) };
            let item = core.running.items.iter().find(|item| item.conversation_id == id);
            let start = start.unwrap_or_else(|| c.messages.len().saturating_sub(limit));
            Ok(view(crate::history::Page::borrowed(c, start, limit), item.and_then(|i| core.read_run_state(i)), item.is_some()))
        }) {
            Ok(value) => return Some(value),
            Err(cold) => cold,
        };
        let mut page = match start {
            Some(start) => store.history_page(id, start, limit, None),
            None => store.history_tail(id, limit),
        }?;
        // Same interrupted reply and message status as a cold full read, without restoring any running state.
        if let Some(reply) = page.last_reply.as_mut().filter(|r| r.status == Some(Status::Streaming)) {
            reply.closed = true;
            reply.status = Some(Status::Stopped);
        }
        page.messages.change(unsettled, |m| {
            m.closed |= m.status == Some(Status::Streaming);
            settle(m);
        });
        Some(view(page, None, false))
    }
    /// A role-filtered index of message positions, using the saved record off the engine lock when closed.
    pub fn conversation_headers(&self, id: &str, start: usize, limit: usize, role: Option<Role>) -> Option<crate::history::Headers> {
        match self.with(|c| c.convs.get(id).map(|c| crate::history::Headers::of(c, start, limit, role)).ok_or_else(|| c.store.clone())) {
            Ok(headers) => Some(headers),
            Err(store) => store
                .history_headers(id, start, limit, role, None)
                .filter(|(_, version)| store.history_version_is_current(id, *version))
                .map(|(headers, _)| headers),
        }
    }
    /// A bounded screen-ready read without changing the person's selection or closing temporary chats.
    pub fn read_window(&self, id: &str, newest: usize) -> Option<Conversation> {
        self.with(|core| core.opened_window(id, newest).map(Conversation::for_screen))
    }
    /// The exact card bound to the current native session, only when the screen asks for it.
    pub fn start_card(&self, id: &str) -> Option<String> {
        self.with(|core| {
            let live = core.live.get(id).map(|l| l.vendor);
            let c = core.load(id)?;
            if c.area != Area::Project {
                return None;
            }
            let vendor = live.or_else(|| c.messages.iter().rev().filter(|m| m.role == Role::Assistant).find_map(|m| m.vendor))?;
            let (native, card) = c.session_start_cards.get(&vendor)?;
            (c.resumable(vendor) == Some(native)).then(|| card.clone())
        })
    }
    /// The catalog tools the conversation's agent has now, each with its job group (why it was picked): the kit saved for the
    /// session of the AI at work, else of the newest reply's AI. Read on request from what is in memory; nothing is prepared.
    pub fn tools_in_use(&self, id: &str) -> Vec<(String, String)> {
        self.with(|core| {
            let live = core.live.get(id).map(|l| l.vendor);
            let Some(c) = core.load(id) else { return Vec::new() };
            let vendor = live.or_else(|| c.messages.iter().rev().filter(|m| m.role == Role::Assistant).find_map(|m| m.vendor));
            let ids = vendor.and_then(|v| c.session_kits.get(&v)).map(|(_, ids, _)| ids.as_slice()).unwrap_or_default();
            ids.iter().map(|id| (id.clone(), crate::tools::find(id).map(|item| item.job.clone()).unwrap_or_default())).collect()
        })
    }
    /// What a subagent wrote between its steps, for its open side chat: the screen's copy of a message carries only their length.
    pub fn child_words(&self, id: &str, call_id: &str) -> Vec<crate::model::Words> {
        self.with(|c| {
            let found = c
                .load(id)
                .and_then(|conversation| conversation.messages.iter().flat_map(|m| m.tools.iter().flatten()).find(|t| t.id == call_id));
            found.map(|call| call.words.clone()).unwrap_or_default()
        })
    }
    /// A single bounded page, only from a call belonging to this conversation.
    pub fn child_transcript(&self, id: &str, call_id: &str, page: u64) -> Result<Vec<crate::transcript::TranscriptEntry>, String> {
        self.with(|core| {
            let status = core
                .load(id)
                .and_then(|conversation| {
                    conversation.messages.iter().flat_map(|m| m.tools.iter().flatten()).find(|tool| tool.id == call_id)
                })
                .and_then(|tool| tool.transcript.as_ref())
                .ok_or("error.messageGone")?;
            if page >= status.pages {
                return Err("error.messageGone".into());
            }
            core.store
                .transcripts
                .read_page(id, call_id, page)
                .map_err(|fault| fault.key().to_string())?
                .ok_or_else(|| "error.store.corrupt".into())
        })
    }
    /// Reads a call's complete input, including inputs stored in pages.
    pub fn tool_detail(&self, id: &str, call_id: &str) -> Result<serde_json::Value, String> {
        let (pages, detail) = {
            let mut core = self.core.lock().unwrap_or_else(|e| e.into_inner());
            let tool = core
                .load(id)
                .and_then(|c| c.messages.iter().flat_map(|m| m.tools.iter().flatten()).find(|t| t.id == call_id))
                .ok_or("error.messageGone")?;
            let Some(detail) = tool.detail.clone() else { return Ok(tool.input.clone()) };
            (core.store.transcripts.clone(), detail)
        };
        // The disk is read off the engine's lock: a large view never makes a turn wait.
        let text = pages.read_detail(id, call_id, detail.pages, detail.bytes).map_err(|e| e.key().to_string())?;
        let input = serde_json::from_str(&text).map_err(|_| "error.store.corrupt")?;
        if crate::model::input_hash(&input) != detail.hash {
            return Err("error.store.corrupt".into());
        }
        Ok(input)
    }
    pub fn open_for_screen(&self, id: &str) -> Option<Conversation> {
        self.preload(id);
        // One lock for both: an opening in between must not let this conversation leave memory before it is marked shown.
        let (opened, plan) = self.with(|core| {
            let opened = core.opened(id)?;
            core.close_other_temporary(id);
            core.shown(id);
            Some((opened, core.shown_plan(id)))
        })?;
        Some(Conversation { plan, ..opened.for_screen() })
    }
    /// What a conversation delivered and what it cost, from its stored messages (`crate::results`).
    pub fn results(&self, id: &str) -> Option<crate::results::Results> {
        self.with(|c| c.load(id).map(|conversation| crate::results::tally(conversation)))
    }
    /// The same for every conversation of a project, with its total, most spent first. Read from the stored summaries, which
    /// hold each conversation's numbers, so no conversation is opened for it.
    pub fn project_results(&self, project: &str) -> crate::results::ProjectResults {
        self.with(|c| {
            crate::results::project(
                c.store
                    .list()
                    .into_iter()
                    .filter(|s| s.project_id.as_deref() == Some(project))
                    .filter_map(|s| s.results.map(|r| (s.id, s.title, r))),
            )
        })
    }
    /// Like `open_for_screen`, with only the newest `newest` messages; `earlier` says how many came before them.
    pub fn open_for_screen_window(&self, id: &str, newest: usize) -> Option<Conversation> {
        self.preload(id);
        let opened = self.with(|core| {
            let opened = core.opened_window(id, newest)?;
            core.close_other_temporary(id);
            core.shown(id);
            Some(opened)
        })?;
        Some(opened.for_screen())
    }

    /// Reads a conversation that is not in memory before taking the engine's lock: a long one takes a moment, and nothing
    /// else has to wait for it.
    fn preload(&self, id: &str) {
        let store = {
            let core = self.core.lock().unwrap_or_else(|e| e.into_inner());
            if core.convs.contains_key(id) {
                return;
            }
            core.store.clone()
        };
        if let Some((c, Some(version))) = store.get_as_of(id) {
            self.core.lock().unwrap_or_else(|e| e.into_inner()).preloaded = Some((c, version));
        }
    }
    /// The `n` messages just before `message_id`, oldest first, as the screen gets them. None when the conversation or that
    /// message is gone.
    pub fn messages_before(&self, id: &str, message_id: &str, n: usize) -> Option<Vec<Message>> {
        let before = self.with(|core| {
            let messages = &core.load(id)?.messages;
            let at = messages.iter().position(|m| m.id == message_id)?;
            Some(messages.part(at.saturating_sub(n)..at))
        })?;
        Some(before.into_iter().map(Message::for_screen).collect())
    }
    pub fn visual_answers_for_screen(&self, id: &str, message_id: Option<&str>, block: Option<usize>) -> Vec<crate::visual::VisualAnswer> {
        self.with(|c| c.load(id).map(|conversation| crate::visual::list(&conversation.messages, message_id.zip(block))).unwrap_or_default())
    }
    /// The messages of a conversation that have other versions (parity T7).
    pub fn versions(&self, id: &str) -> Vec<crate::model::Versions> {
        self.with(|c| c.versions(id))
    }
    /// Visual answers and their versions, derived from the messages without another stored history.
    pub fn visual_answers(&self, id: &str) -> Vec<crate::visual::VisualAnswer> {
        self.with(|c| c.load(id).map(|conversation| crate::visual::detect(&conversation.messages)).unwrap_or_default())
    }
    /// Each opened page version snapshots the existing web setting, without a second permission or stored grant.
    pub fn visual_network(&self) -> bool {
        crate::visual::network(self.settings().web_search)
    }
    pub fn visual_pieces(&self, id: &str, message_id: &str) -> Vec<crate::pieces::VisualPiece> {
        self.with(|c| {
            c.load(id)
                .and_then(|conversation| {
                    conversation
                        .messages
                        .iter()
                        .find(|message| message.id == message_id)
                        .map(|message| crate::pieces::detect(message, &conversation.piece_values))
                })
                .unwrap_or_default()
        })
    }
    pub fn save_piece_value(&self, id: &str, message_id: &str, block: usize, value: serde_json::Value) -> Result<(), String> {
        self.with(|c| {
            let conversation = c.load(id).ok_or("error.conversationGone")?;
            let previous = conversation.piece_values.clone();
            crate::pieces::save_value(conversation, message_id, block, value).map_err(str::to_string)?;
            if let Err(fault) = c.save_checked(id, true) {
                if let Some(conversation) = c.convs.get_mut(id) {
                    conversation.piece_values = previous;
                }
                return Err(fault.key().to_string());
            }
            Ok(())
        })
    }
    pub fn export_conversation(&self, id: &str, words: &crate::export::Words) -> Result<(String, String), &'static str> {
        // Export a saved snapshot without retaining another conversation in the engine's live cache.
        // The file is what is exported, so helper activity the record lacks is written first. It is read off the lock.
        let store = self.with(|c| {
            let _ = c.flush_transcript(id);
            c.store.clone()
        });
        let conversation = store.get(id).ok_or("error.export.read")?;
        let folder = self.with(|c| c.folder_of(&conversation)).unwrap_or_default();
        let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")).unwrap_or_default();
        let paths = crate::export::Paths::new(&folder.to_string_lossy(), &home.to_string_lossy(), cfg!(windows));
        let markdown = crate::export::markdown(&conversation, words, &chrono::Local, &paths)?;
        Ok((conversation.title, markdown))
    }
    pub fn remove_queued(&self, id: &str, turn_id: &str) {
        self.with(|c| c.remove_queued(id, turn_id))
    }
    pub fn edit_queued(&self, id: &str, turn_id: &str, text: &str) -> Result<(), String> {
        self.with(|c| c.edit_queued(id, turn_id, text))
    }
    pub fn send_queued(&self, id: &str, turn_id: &str) -> Result<(), String> {
        self.with(|c| c.send_queued(id, turn_id))
    }
    /// When a waiting message goes: after the running reply (`after`), or into it as soon as the AI can take it.
    pub fn time_queued(&self, id: &str, turn_id: &str, after: bool) -> Result<(), String> {
        self.with(|c| c.time_queued(id, turn_id, after))
    }
    /// One place earlier (`up`) or later among the person's waiting messages.
    pub fn move_queued(&self, id: &str, turn_id: &str, up: bool) -> Result<(), String> {
        self.with(|c| c.move_queued(id, turn_id, up))
    }
    /// Writes to a helper at work (R161 step 5): `call_id` is the agent's helper call in conversation `id`.
    pub fn tell_helper(&self, id: &str, call_id: &str, text: &str) -> Result<(), String> {
        self.with(|c| c.tell_helper(id, call_id, text))
    }
    /// Stops one helper at work and leaves the agent and its other helpers going.
    pub fn stop_helper(&self, id: &str, call_id: &str) -> Result<(), String> {
        self.with(|c| c.stop_helper(id, call_id))
    }
    /// A quick question on the side of conversation `id` (R250): the question's id, or why it cannot be asked (a key).
    pub fn ask_aside(&self, id: &str, question: &str, model: Option<String>) -> Result<String, String> {
        self.with(|c| c.ask_aside(id, question, model))
    }
    pub fn stop_aside(&self, aside_id: &str) {
        self.with(|c| c.stop_aside(aside_id))
    }
    pub fn asides(&self, id: &str) -> Vec<aside::Aside> {
        self.with(|c| c.asides_of(id))
    }
    /// Clears the side chat kept with conversation `id`, stopping a question still asking.
    pub fn clear_asides(&self, id: &str) {
        self.with(|c| c.clear_asides(id))
    }
    pub fn warm(&self, req: WarmRequest) {
        self.with(|c| c.warm(req))
    }
    pub fn interrupt(&self, id: &str) {
        // One lock for all of it: no completion can send a turn in between.
        self.with(|core| core.person_stops(id));
    }
    /// "Interrupt and send": the reply stops and this waiting message is the next turn. The others go on waiting as they
    /// were, since the person only put one of them first.
    pub fn cut_in(&self, id: &str, turn_id: &str) -> Result<(), String> {
        self.with(|core| core.cut_in(id, turn_id))
    }
    /// Opens a session started in a terminal as a project conversation (parity F5). Gives the conversation's id.
    pub fn pick_up(&self, project_id: &str, session: crate::model::CliSession) -> Result<String, String> {
        self.with(|c| c.pick_up(project_id, session))
    }
    pub fn rename(&self, id: &str, title: &str) {
        self.with(|c| c.rename(id, title))
    }
    /// A folder is chosen by the person, before any messages or files belong to the conversation.
    pub fn chat_folder(&self, id: Option<&str>, folder: Option<&Path>) -> Result<Conversation, String> {
        self.with(|c| {
            // A conversation that already has history is locked whatever folder is asked for.
            if let Some(id) = id {
                let conv = c.load(id).ok_or("error.conversationGone")?;
                if conv.area != Area::Chat || !conv.messages.is_empty() {
                    return Err("error.chatFolderLocked".into());
                }
            }
            let folder = folder
                .map(|p| {
                    // Any folder can be the working folder in both modes (R121), except the system folders and the ones that hold
                    // sign-ins and keys (R124).
                    if crate::permissions::forbidden_folder(p) {
                        return Err("error.workingFolder");
                    }
                    crate::permissions::working_root(p).filter(|p| p.is_dir()).ok_or("error.chatFolder")
                })
                .transpose()?
                .map(|p| p.to_string_lossy().into_owned());
            let id = match id {
                Some(id) => id.to_string(),
                None => {
                    c.drop_draft();
                    c.blank(Area::Chat, None)
                }
            };
            if let Some(live) = c.retire(&id) {
                live.session.close();
            }
            if let Some(f) = &folder {
                c.note_folder(f);
            }
            let conv = c.convs.get_mut(&id).expect("loaded conversation");
            conv.working_folder = folder;
            conv.sessions.clear();
            conv.tentative.clear();
            conv.cost_base.clear();
            let result = conv.clone();
            c.save(&id);
            c.list_changed();
            Ok(result)
        })
    }
    /// Deletes a conversation, unless its copy holds work found nowhere else (see `remove_with`).
    pub fn remove(&self, id: &str) {
        let _ = self.remove_with(id, false);
    }

    pub fn damaged_conversation(&self, id: &str) -> Result<PathBuf, String> {
        self.with(|c| c.store.damaged_conversation(id).map_err(|f| f.key().into()))
    }

    pub fn remove_damaged_conversation(&self, id: &str) -> Result<(), String> {
        self.with(|c| {
            c.store.remove_damaged_conversation(id).map_err(|f| f.key().to_string())?;
            c.list_changed();
            Ok(())
        })
    }
    /// `@` in the composer (parity T4): the entries of the working folder of conversation `id`, or of a new conversation's
    /// project, that match `query`. A new chat has no folder yet, so it has none. The folder is checked and git runs outside
    /// the engine's lock, since either may wait on a slow disk.
    pub fn mentions(&self, id: Option<&str>, project_id: Option<&str>, query: &str) -> Vec<crate::mention::Mention> {
        let Some((folder, git)) = self.with(|c| {
            let folder = match id.and_then(|id| c.convs.get(id)) {
                Some(conv) => c.folder_of(conv).ok(),
                None => project_id.and_then(|p| c.store.projects().into_iter().find(|x| x.id == p)).map(|p| PathBuf::from(p.path)),
            };
            folder.map(|f| (f, c.git.clone()))
        }) else {
            return vec![];
        };
        let Some(folder) = crate::permissions::checked_folder(&folder) else { return vec![] };
        let mut git = git.and_then(|run| run());
        crate::mention::find(&folder, git.as_deref_mut().map(|g| g as &mut dyn crate::project::git::Executor), query)
    }
    /// "Compact now" in the context meter: the CLI's own compaction, as when the agent asks for it (`compact.rs`).
    pub fn compact_now(&self, id: &str) -> Result<(), String> {
        self.with(|c| c.compact_now(id))
    }
    /// Asks what fills a conversation's context; the parts come as `AppEvent::ContextParts`. False when no CLI can say now.
    pub fn context_parts(&self, id: &str) -> bool {
        self.with(|c| c.ask_context_parts(id))
    }
    /// Reads advertised commands without starting a CLI.
    pub fn commands(&self, id: Option<&str>, vendor: Option<Vendor>) -> Vec<AgentCommand> {
        self.with(|c| {
            let conversation = id.and_then(|id| c.convs.get(id));
            Vendor::ALL
                .into_iter()
                .chain([Vendor::Local])
                .filter(|v| vendor.is_none_or(|vendor| *v == vendor))
                .flat_map(|vendor| {
                    conversation
                        .and_then(|conv| conv.commands.get(&vendor))
                        .or_else(|| c.commands.get(&vendor))
                        .into_iter()
                        .flatten()
                        .cloned()
                        .map(move |command| AgentCommand { vendor, command })
                })
                .collect()
        })
    }
    pub fn terminal(&self, id: &str) -> Option<TerminalCommand> {
        self.with(|c| c.terminal(id))
    }
    /// The registry of the person's terminals: it is read under the engine's lock and used outside it.
    fn terminals(&self) -> Arc<terminals::Terminals> {
        self.with(|c| c.terminals.clone())
    }
    /// Opens the person's own terminal of a project conversation in its copy or the project folder, or attaches to the one it
    /// already has (`terminals.rs`). Only the screen reaches this.
    pub fn terminal_open(&self, id: &str, cols: u16, rows: u16) -> Result<terminals::Opened, String> {
        let (cwd, choice) = self.with(|c| c.terminal_place(id))?;
        let (program, args, label) = terminals::resolve_shell(
            &choice,
            cfg!(windows),
            cfg!(target_os = "macos"),
            &|name| std::env::var(name).ok(),
            &|path| path.is_file(),
            &cwd,
        )
        .ok_or("error.terminal.noShell")?;
        let registry = self.terminals();
        let opened = registry.open(id, terminals::Spawn { program, args, cwd, cols, rows }, &label).map_err(str::to_string)?;
        // The conversation may have been deleted while the shell started: its deletion ended terminals before this one existed.
        if self.with(|c| c.load(id).is_none_or(|conversation| conversation.temporary)) {
            registry.end_where(|conversation| conversation == id);
            return Err("error.conversationGone".into());
        }
        Ok(opened)
    }
    pub fn terminal_write(&self, id: &str, data: &str) -> Result<(), String> {
        self.terminals().write(id, data).map_err(str::to_string)
    }
    pub fn terminal_resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.terminals().resize(id, cols, rows).map_err(str::to_string)
    }
    /// The screen stopped showing the terminal: the shell goes on and its output only fills the replay.
    pub fn terminal_detach(&self, id: &str) {
        self.terminals().detach(id);
    }
    pub fn terminal_is_open(&self, id: &str) -> bool {
        self.terminals().is_open(id)
    }
    /// Ends the terminal's whole process tree and waits until it is gone (up to two seconds).
    pub fn terminal_close(&self, id: &str) -> Result<(), String> {
        self.terminals().close(id).map_err(str::to_string)
    }
    /// Tests: every terminal opened afterwards is this fake, so no test starts a process.
    #[doc(hidden)]
    pub fn set_terminal_backend(&self, backend: Arc<dyn terminals::Backend>) {
        self.terminals().set_backend(backend);
    }
    /// Gives the engine Faber's own browser (R161 step 7). Sessions that start afterwards offer it to a project's agent.
    pub fn set_browser(&self, browser: std::sync::Arc<dyn crate::browser::Browser>) {
        self.with(|c| c.browser = Some(browser));
    }
    /// Gives the engine Faber's own command table (R585). Conversations that start afterwards offer the `faber` tool.
    pub fn set_commands(&self, commands: std::sync::Arc<dyn crate::commands::Commands>) {
        self.with(|c| c.table = Some(commands));
    }
    /// Makes the project agent's catalog install download from this loopback address instead of the real hosts (tests).
    #[doc(hidden)]
    pub fn set_setup_source(&self, source: &str) {
        self.with(|c| c.setup_source = Some(source.trim_end_matches('/').to_string()));
    }
    /// Tests: the catalog is these items alone, so an install can be checked end to end against a loopback server (the shipped items
    /// are pinned to the digest of their real files).
    #[doc(hidden)]
    pub fn set_catalog_items(&self, items: Vec<crate::tools::Item>) {
        self.with(|c| {
            let store = crate::tools::Store::with_catalog(&c.opts.data_dir, items.clone());
            store.set_runtime(c.opts.runtime.clone());
            c.test_items = items.into_iter().map(|item| &*Box::leak(Box::new(item))).collect();
            c.catalog_store = Some(store);
        })
    }
    /// Lets every conversation nothing uses leave memory (`evict.rs`). `watch_accounts` runs it every few minutes.
    pub fn let_idle_go(&self) {
        let _ = self.with(|c| c.evict_idle());
    }
    /// Tests: the ids of the conversations held in memory, sorted (`evict.rs`).
    #[doc(hidden)]
    pub fn in_memory(&self) -> Vec<String> {
        self.with(|c| {
            let mut ids: Vec<String> = c.convs.keys().cloned().collect();
            ids.sort();
            ids
        })
    }
    /// Tests: makes the install of a tool that needs Node answer as if this computer had none.
    #[doc(hidden)]
    pub fn set_node_missing(&self, missing: bool) {
        self.with(|c| c.node_missing = missing);
    }
    /// The picture Faber's browser took for a call, or an answer's before or after picture by its name, when there is one.
    pub fn site_picture(&self, id: &str, call: &str) -> Option<PathBuf> {
        pictures::picture_path(&self.attachments_of(id)?, call)
    }
    /// Each answer of a conversation that kept a before or after picture, with its pages, read outside the engine's lock.
    pub fn answer_pictures(&self, id: &str) -> BTreeMap<String, Vec<pictures::AnswerPage>> {
        self.attachments_of(id).map(|dir| pictures::answers_pages(&dir)).unwrap_or_default()
    }
    /// The attachments folder of a conversation Faber keeps, known in memory or by its file alone: the lock is held for one
    /// look at the disk, and no record is read or transcript recovered. A missing, empty or unsafe id has none.
    fn attachments_of(&self, id: &str) -> Option<PathBuf> {
        if !crate::model::valid_id(id) {
            return None;
        }
        self.with(|c| {
            let known = c.convs.contains_key(id) || c.opts.data_dir.join("conversations").join(format!("{id}.json")).is_file();
            known.then(|| c.opts.data_dir.join("attachments").join(id))
        })
    }
    /// The absolute path of a file in a chat workspace, or None if the path points outside it or is missing.
    pub fn workspace_file(&self, id: &str, path: &str) -> Option<PathBuf> {
        self.with(|c| c.store.get(id).is_some().then(|| inside_folder(&c.workspace_of(id), path)).flatten().filter(|p| p.is_file()))
    }
    /// The folder `workspace_file` resolves inside, so a reader can open the file through it without following links.
    pub fn workspace_root(&self, id: &str) -> Option<PathBuf> {
        self.with(|c| c.store.get(id).is_some().then(|| c.workspace_of(id)))
    }
    /// A file or folder in the folder any conversation works in (a chat's workspace, a project or its copy), only to be shown in the
    /// file manager: nothing reads or copies through this path, which a link swapped in afterwards could redirect.
    pub fn folder_file(&self, id: &str, path: &str) -> Option<PathBuf> {
        self.with(|c| inside_folder(&c.conversation_folder(id)?, path)).filter(|p| p.exists())
    }
    pub fn add_project(&self, path: &str) -> Result<Project, String> {
        self.with(|c| c.add_project(path))
    }
    pub fn project(&self, id: &str) -> Result<Project, String> {
        self.with(|c| {
            c.store
                .projects_checked()
                .map_err(|e| e.key().to_string())?
                .into_iter()
                .find(|p| p.id == id)
                .ok_or_else(|| "error.project.notFound".into())
        })
    }

    pub fn projects_checked(&self) -> Result<Vec<Project>, String> {
        self.with(|c| c.store.projects_checked().map_err(|e| e.key().to_string()))
    }
    /// Person-only location approval; never registered as an agent tool or a review of the source's words.
    pub fn approve_project_source(&self, id: &str, kind: crate::project::memory::AdoptedKind, target: &str) -> Result<(), String> {
        let project = self.project(id)?;
        self.with(|c| c.store.approve_adopted_file(id, Path::new(&project.path), kind, target).map_err(str::to_string))
    }
    pub fn read_project_source(&self, id: &str, kind: crate::project::memory::AdoptedKind) -> Result<Option<String>, String> {
        let project = self.project(id)?;
        self.with(|c| c.store.read_adopted_file(id, Path::new(&project.path), kind).map_err(str::to_string))
    }
    /// Approves only the task folder's location, not the authority of its contents.
    pub fn approve_project_tasks(&self, id: &str, target: &str) -> Result<(), String> {
        let project = self.project(id)?;
        self.with(|c| c.store.approve_adopted_tasks(id, Path::new(&project.path), target).map_err(str::to_string))
    }
    pub fn read_project_tasks(&self, id: &str) -> Result<Option<crate::project::memory::AdoptedTasks>, String> {
        let project = self.project(id)?;
        self.with(|c| c.store.read_adopted_tasks(id, Path::new(&project.path)).map_err(str::to_string))
    }
    pub fn project_memory(&self, id: &str) -> Result<crate::project::memory::MemoryList, String> {
        let project = self.project(id)?;
        let mut list = crate::project::memory::list(Path::new(&project.path)).map_err(str::to_string)?;
        let kept = self.with(|c| c.store.kept_decisions(id));
        let upgraded = crate::project::memory::upgrade_kept(&list, &kept);
        if upgraded != kept {
            self.with(|c| c.store.migrate_kept_decisions(id, &kept, &upgraded).map_err(|e| e.key().to_string()))?;
        }
        crate::project::memory::mark_kept(&mut list, &kept);
        let approved = self.with(|c| c.store.approved_learning_reader(id));
        crate::project::memory::mark_learning(&mut list, &approved());
        Ok(list)
    }
    /// Person-only approval, never exposed as an agent tool. The caller must obtain a separate yes to exceed the target.
    pub fn append_project_learning(
        &self,
        id: &str,
        kind: crate::project::memory::LearningKind,
        line: &str,
        over_target: bool,
    ) -> Result<(), String> {
        self.with(|c| {
            let project = c
                .store
                .projects_checked()
                .map_err(|e| e.key().to_string())?
                .into_iter()
                .find(|p| p.id == id)
                .ok_or("error.project.notFound")?;
            let hash =
                crate::project::memory::append_approved(Path::new(&project.path), kind, line, over_target).map_err(str::to_string)?;
            c.store.keep_learning(id, kind, hash).map_err(|e| e.key().to_string())
        })
    }
    pub fn edit_project_memory(&self, id: &str, edit: &crate::project::memory::Edit) -> Result<(), String> {
        let project = self.project(id)?;
        // Keeping writes nothing to the project: the person's review is stored here, out of an agent's reach (R16). Words an
        // edit takes away lose their review first: a failed revocation keeps the text, and one whose write then fails only
        // leaves the words "not reviewed". Not under the memory write lock, which the engine lock is held around.
        if let Some(gone) = crate::project::memory::removes(Path::new(&project.path), edit).map_err(str::to_string)? {
            self.with(|c| {
                let gone = match gone {
                    crate::project::memory::RemovedReview::Learning { kind, hash } => {
                        return c.store.revoke_learning(id, kind, &hash).map_err(|e| e.key().to_string());
                    }
                    crate::project::memory::RemovedReview::Decision(gone) => gone,
                };
                let kept = c.store.kept_decisions_now(id).map_err(|e| e.key().to_string())?;
                let left: Vec<_> = kept.iter().filter(|older| !older.matches(&gone)).cloned().collect();
                // Legacy records included; nothing is written when none matches.
                if left.len() == kept.len() {
                    return Ok(());
                }
                match c.store.migrate_kept_decisions(id, &kept, &left) {
                    Ok(true) => Ok(()),
                    Ok(false) => Err("error.memory.write".to_string()),
                    Err(e) => Err(e.key().to_string()),
                }
            })?;
        }
        if let Some(hash) = crate::project::memory::apply(Path::new(&project.path), edit).map_err(str::to_string)? {
            self.with(|c| {
                let live: Vec<_> = c.store.projects_checked().map_err(|e| e.key().to_string())?.into_iter().map(|p| p.id).collect();
                c.store.keep_decision(id, hash, &live).map_err(|e| e.key().to_string())
            })?;
        }
        Ok(())
    }
    pub fn update_project(&self, before: &Project, project: &Project) -> Result<(), String> {
        self.with(|c| {
            let mut projects = c.store.projects_checked().map_err(|e| e.key().to_string())?;
            if let Some(pos) = projects.iter().position(|p| p.id == project.id) {
                let mut before = before.clone();
                before.forget_folder_now();
                let mut project = project.clone();
                project.forget_folder_now();
                if projects[pos] != before {
                    return Err("error.project.changed".into());
                }
                if before == project {
                    return Ok(());
                }
                projects[pos] = project;
                if c.store.save_projects(&projects).is_ok() {
                    c.goals.loaded = None;
                    c.list_changed();
                    Ok(())
                } else {
                    Err("error.store.write".into())
                }
            } else {
                Err("error.project.notFound".into())
            }
        })
    }
    /// Points a moved or missing project at its new folder (`Find the folder`), keeping its id and conversations intact.
    pub fn repoint_project(&self, id: &str, path: &str) -> Result<Project, String> {
        self.with(|c| c.repoint_project(id, path))
    }
    /// Dismisses the one-time calm home note shown after an unclean exit.
    pub fn dismiss_unclean_exit(&self) {
        self.with(|c| {
            if c.unclean_exit.take().is_some() {
                c.list_changed();
            }
        });
    }
    /// A folder picked in a dialog or taken from the recents, as a project. A refused or missing folder adds nothing.
    pub fn open_folder(&self, path: &str) -> Result<Project, String> {
        let Some(path) = crate::recents::resolved(path) else { return Err("error.workingFolder".into()) };
        if !Path::new(&path).is_dir() {
            return Err("error.recents.gone".into());
        }
        self.with(|c| c.add_project(&path))
    }
    pub fn recents(&self) -> RecentsView {
        self.with(|c| c.store.recents().view())
    }
    pub fn forget_recent(&self, path: &str) -> Result<(), String> {
        self.change_recents(|r| {
            r.forget(path);
            Ok(())
        })
    }
    pub fn save_environment(&self, name: &str, folders: &[String]) -> Result<(), String> {
        self.change_recents(|r| r.save_environment(new_id(), name, folders).map_err(String::from))
    }
    pub fn forget_environment(&self, id: &str) -> Result<(), String> {
        self.change_recents(|r| {
            r.forget_environment(id);
            Ok(())
        })
    }
    /// Reads the recents, changes them and writes them back; a failed write is an error the screen can say, never a silent success.
    fn change_recents(&self, change: impl FnOnce(&mut crate::recents::Recents) -> Result<(), String>) -> Result<(), String> {
        self.with(|c| {
            let mut recents = c.store.recents();
            change(&mut recents)?;
            c.store.save_recents(&recents).map_err(|_| "error.recents.saveFailed".to_string())
        })
    }
    /// Opens every folder of an environment that can still be opened; fails only when none can.
    pub fn start_environment(&self, id: &str) -> Result<Vec<Project>, String> {
        let folders = self.with(|c| c.store.recents().environment(id).map(|e| e.folders.clone())).ok_or("error.environment.gone")?;
        self.open_folders(&folders)
    }
    /// Opens each folder that can be opened as a project, the first of the list ending up the most recent.
    pub fn open_folders(&self, folders: &[String]) -> Result<Vec<Project>, String> {
        let mut projects = Vec::new();
        let mut failure = String::from("error.environment.folders");
        for folder in folders.iter().rev() {
            match self.open_folder(folder) {
                Ok(p) => projects.push(p),
                Err(e) => failure = e,
            }
        }
        projects.reverse();
        if projects.is_empty() { Err(failure) } else { Ok(projects) }
    }
    /// Takes a project out of the list. A conversation still answering in it stops the removal with `error.project.busy`:
    /// the person stops it first. The person's folder stays as it is, with whatever older versions left in it, and so does
    /// whatever an older version kept in Faber's data folder.
    pub fn remove_project(&self, id: &str) -> Result<(), String> {
        self.with(|c| {
            let mut projects = c.store.projects_checked().map_err(|e| e.key().to_string())?;
            if !projects.iter().any(|p| p.id == id) {
                return Err("error.project.notFound".into());
            }
            if c.convs.values().any(|conv| conv.project_id.as_deref() == Some(id) && c.running_item(conv).is_some()) {
                return Err("error.project.busy".into());
            }
            c.stop_apps(run_app::STOP_HELD, |run| run.project == id)?;
            projects.retain(|p| p.id != id);
            c.store.save_projects(&projects).map_err(|_| "error.store.write".to_string())?;
            // Only once the removal is saved: a failed save leaves the project and its terminals as they were.
            let terminals = c.terminals.clone();
            terminals.end_where(|conversation| {
                let project = c
                    .convs
                    .get(conversation)
                    .map(|conv| conv.project_id.clone())
                    .or_else(|| c.store.get(conversation).map(|conv| conv.project_id));
                project.flatten().as_deref() == Some(id)
            });
            c.goals.loaded = None;
            c.mcp_servers.retain(|(project, _), _| project != id);
            c.list_changed();
            Ok(())
        })
    }
    /// Swaps the CLIs in use, for example after one was installed or signed in to. Idle processes of a changed CLI
    /// close and the shared Codex processes retire, so the next turn starts the new one; a turn in flight finishes
    /// on the old process first.
    pub fn replace_clis(&self, clis: BTreeMap<Vendor, Cli>) {
        self.with(|c| c.replace_clis(clis))
    }
    /// Asks the CLI whether it is signed in. The answer is the verdict only; the CLI's output is not kept.
    pub async fn account_status(&self, vendor: Vendor, timeout: Duration) -> AccountStatus {
        let Some((cli, spawn, cwd)) =
            self.with(|c| Some((c.opts.clis.get(&vendor)?.clone(), c.opts.spawn.clone(), c.opts.data_dir.clone())))
        else {
            return AccountStatus::Unknown;
        };
        account::check(vendor, &cli, &spawn, &cwd, timeout).await
    }
    /// The CLI's own sign-in, to run in a terminal the user sees.
    pub fn login_command(&self, vendor: Vendor) -> Option<TerminalCommand> {
        self.with(|c| {
            let cli = c.opts.clis.get(&vendor)?.clone();
            let args = cli.prefix.into_iter().chain(account::login_args(vendor).iter().map(|a| a.to_string())).collect();
            Some(TerminalCommand { command: cli.command, args, cwd: c.opts.data_dir.clone() })
        })
    }
    /// Whether any answer is streaming or waits for the user (the running list is not empty).
    /// The shell uses it to hold back anything that would end the process (installing an update).
    pub fn is_working(&self) -> bool {
        self.with(|c| {
            !c.running.items.is_empty()
                || c.copy_sweeps.running()
                // An install the agent was allowed to make goes on after Stop, with nothing in the list.
                || c.agent_installs > 0
                // The test of a local model, or a download of many gigabytes the person may have left for the night.
                || c.local_trial.is_some()
                || c.local_fetches.busy()
                // A standing goal's check runs for a while with nothing in the list.
                || !c.goals.running.is_empty()
                // A conversation that goes on by itself works between turns and while it waits too (R199).
                || c.convs.values().any(|conv| conv.keep_going.is_some())
        })
    }
    /// Takes up the conversations "keep going" was on in when Faber last closed, once the shell has its CLIs and accounts: each
    /// goes on after a short wait, or when its saved wait ends. Call it once at start.
    /// Makes new automatic work on macOS and Linux wait for measured memory too, as on Windows: the app calls it once at
    /// start. Without it (tests, other systems) only the worker-count limits apply there.
    pub fn measure_unix_worker_memory(&self) {
        self.with(|c| c.worker_memory.native_unix = cfg!(any(target_os = "macos", target_os = "linux")));
    }

    pub fn resume_keep_going(&self) {
        let ids = self.with(|c| c.store.clone()).keep_going_ids();
        self.resume_keep_going_from(ids);
    }

    fn resume_keep_going_from(&self, ids: Vec<String>) {
        self.with(|c| c.resume_keep_going(ids))
    }
    /// How many conversation records were written since Faber started; only tests count them.
    #[doc(hidden)]
    pub fn conversation_writes(&self) -> u64 {
        self.with(|c| c.store.conversation_writes())
    }
    /// Scales the fixed waits of "keep going" (a retry after an error, a rest, the question timer); only tests change it.
    #[doc(hidden)]
    pub fn set_keep_going_pace(&self, scale: f64) {
        self.with(|c| c.keep_pace = scale)
    }
    pub fn shutdown(&self) {
        let flights = {
            let _inside = self.runtime.enter();
            let mut core = self.core.lock().unwrap_or_else(|e| e.into_inner());
            core.closing = true;
            if let Err(reason) = core.stop_apps(run_app::STOP_HELD, |_| true) {
                eprintln!("faber: shutdown could not confirm app exit ({reason})");
            }
            if !core.terminals.close_all(run_app::STOP_HELD) {
                eprintln!("faber: shutdown could not confirm every terminal's exit");
            }
            core.apps.clear();
            core.after_pictures.clear();
            core.last_reads.clear();
            core.review_depths.clear();
            core.expiring_quota.stop();
            for heard in core.heard.values_mut() {
                heard.pictures = None;
            }
            core.saves.flights.clone()
        };
        flights.wait();
        self.with(|c| {
            c.closing = true;
            let active: Vec<_> = c.live.keys().cloned().collect();
            for id in active {
                c.note_turn(&id, None, true);
            }
            let ids: Vec<_> = c.convs.keys().cloned().collect();
            for id in ids {
                // Cut off by the close, not by the person's Stop: a team member owes its leader that report the next time
                // Faber opens (`restore_parent_reports`), since no turn end will send it. With Keep going on it goes on by
                // itself instead, and reports when its list ends.
                if let Some(conv) = c.convs.get_mut(&id).filter(|conv| !conv.stopped)
                    && let Some(m) = conv.messages.last_mut().filter(|m| m.status == Some(Status::Streaming))
                {
                    m.closed = true;
                    m.overload_retry = None;
                    conv.pending_parent_report |= conv.started_by.is_some() && conv.keep_going.is_none();
                }
                if let Some(conv) = c.convs.get_mut(&id).filter(|conv| wait::has_open_permission(conv)) {
                    wait::hold_queued_returns(conv);
                }
                c.stop_waiting(&id, false);
            }
            c.transfers.clear();
            for (_, l) in c.live.drain() {
                l.session.close();
            }
            c.close_helpers();
            c.close_asides(None);
            c.titles.clear();
            c.lessons.clear();
            for (_, server) in c.codex.drain() {
                server.retire();
            }
            c.close_spare();
            // First the test: it would take the end of its server for a model that does not load, and start another.
            c.local_trial = None;
            c.local_fetches.close();
            c.stop_local();
            c.save_dirty(true);
            // A conversation whose last save failed gets one more try before Faber closes, waiting for a busy file, for about
            // 3 s in all.
            let failed: Vec<String> = c.save_failed.lock().unwrap_or_else(|e| e.into_inner()).iter().cloned().collect();
            let started = std::time::Instant::now();
            for id in failed.into_iter().take_while(|_| started.elapsed() < Duration::from_secs(3)) {
                c.save_with(&id, true);
            }
            c.sweep_temporary();
            c.save_ledger(true);
            c.store.release_budget();
            c.store.keep_list(true);
            c.store.search().stop();
        })
    }
}

impl Core {
    fn refresh_project_memory(&self, conv: &str) {
        let Some(id) = self.convs.get(conv).filter(|c| c.area == Area::Project).and_then(|c| c.project_id.as_deref()) else { return };
        let Some(project) = self.store.projects().into_iter().find(|p| p.id == id) else { return };
        // A damaged approval file must never make the person's recorded words look like an agent's proposal.
        let Ok(kept) = self.store.kept_decisions_now(id) else { return };
        let me = self.me.clone();
        self.opts.runtime.spawn_blocking(move || {
            let mut updated = kept.clone();
            if crate::project::memory::refresh_stale(Path::new(&project.path), &mut updated).is_err() || updated == kept {
                return;
            }
            if let Some(core) = me.upgrade() {
                let core = core.lock().unwrap_or_else(|e| e.into_inner());
                let _ = core.store.migrate_kept_decisions(&project.id, &kept, &updated);
            }
        });
    }

    /// Store visible protocol events, never private reasoning. Only the small preview remains in the conversation.
    ///
    /// The page, and the files that place it again after a crash (`TranscriptStore::recover`), are written at once. The
    /// conversation record is not: it is written at most every `TRANSCRIPT_SAVE_EVERY` and at every point that needs it.
    fn keep_child_event(&mut self, conv: &str, call: &str, kind: crate::transcript::TranscriptKind, tool: Option<&str>, text: &str) {
        let Some((message, at, mut status, root)) = self.convs.get(conv).and_then(|conversation| {
            conversation.messages.iter().rev().find_map(|message| {
                let tools = message.tools.as_ref()?;
                let entry = tools.iter().find(|entry| entry.id == call)?;
                let status = entry.transcript.clone()?;
                let at = tools.iter().filter(|entry| entry.parent.as_deref() == Some(call)).count();
                Some((message.id.clone(), at, status, entry.parent.is_none()))
            })
        }) else {
            return;
        };
        let was_failed = status.failed;
        let find = |id: &str| self.convs.get(conv)?.messages.iter().rev().flat_map(|m| m.tools.iter().flatten()).find(|t| t.id == id);
        // The first page of a call can reach disk before the record holds the call: the call goes beside it. A call a helper
        // started is placed by the page of the helper that started it.
        let mut journal_ok = true;
        if status.pages == 0 && root {
            journal_ok = find(call).is_some_and(|entry| self.store.transcripts.append_call(conv, &message, entry).is_ok());
        }
        if journal_ok && kind == crate::transcript::TranscriptKind::Tool {
            journal_ok =
                tool.and_then(find).is_some_and(|child| self.store.transcripts.append_tool(conv, call, status.pages, child).is_ok());
        }
        if journal_ok {
            for piece in crate::transcript::split_text(text).chain(text.is_empty().then_some("")) {
                let entry = crate::transcript::TranscriptEntry { at, kind, tool: tool.map(str::to_string), text: piece.to_string() };
                match self.store.transcripts.append_page(conv, call, status.pages, &[entry]) {
                    Ok(()) => status.pages += 1,
                    Err(_) => {
                        journal_ok = false;
                        break;
                    }
                }
            }
        }
        status.failed |= !journal_ok;
        let failed = status.failed && !was_failed;
        if let Some(call) = self.tool_of(conv, call) {
            call.transcript = Some(status);
        }
        self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).insert(conv.to_string(), self.store.next_generation(conv));
        if failed {
            // The record must say the history is incomplete; later events of a call that already failed wait like the rest.
            self.save(conv);
        } else {
            self.save_soon();
        }
        self.push(conv, Some(&message), false);
    }

    /// Writes the conversations with helper activity the record lacks, once `TRANSCRIPT_SAVE_EVERY` has passed since the first
    /// of it. One timer at a time, and none while nothing is dirty: it ends after one save and the next event starts another.
    fn save_soon(&mut self) {
        if self.transcript_timer {
            return;
        }
        self.transcript_timer = true;
        let me = self.me.clone();
        self.opts.runtime.spawn(async move {
            tokio::time::sleep(TRANSCRIPT_SAVE_EVERY).await;
            let Some(core) = me.upgrade() else { return };
            let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
            core.finish_saves();
            core.saves.deferred = Some(Mutex::new(Vec::new()));
            // `shutdown` writes what is left itself.
            if !core.closing {
                for id in std::mem::take(&mut core.old_inputs_pending) {
                    if !core.old_inputs_active.insert(id.clone()) {
                        continue;
                    }
                    let me = core.me.clone();
                    core.opts.runtime.spawn_blocking(move || {
                        Self::page_old_inputs(me.clone(), id.clone());
                        if let Some(shared) = me.upgrade() {
                            let mut core = shared.lock().unwrap_or_else(|e| e.into_inner());
                            if !core.convs.contains_key(&id) {
                                core.old_inputs_checked.remove(&id);
                            }
                            if core.old_inputs_deleted.remove(&id) {
                                let _ = core.store.transcripts.remove_conversation(&id);
                            }
                            core.old_inputs_active.remove(&id);
                        }
                    });
                }
                core.save_dirty(false);
            }
            let batch = core.take_saves();
            let me = core.me.clone();
            drop(core);
            tokio::task::spawn_blocking(move || {
                let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| batch.write()));
                if let Some(shared) = me.upgrade() {
                    let mut core = shared.lock().unwrap_or_else(|e| e.into_inner());
                    core.finish_saves();
                    core.transcript_timer = false;
                    // Keep one helper snapshot in flight even when the disk takes longer than the timer interval.
                    if !core.closing
                        && (!core.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).is_empty()
                            || !core.old_inputs_pending.is_empty())
                    {
                        core.save_soon();
                    }
                }
                if let Err(panic) = result {
                    std::panic::resume_unwind(panic);
                }
            });
        });
    }

    fn page_old_inputs(me: Weak<slow_lock::Timed<Core>>, id: String) {
        let Some(shared) = me.upgrade() else { return };
        let (pages, messages) = {
            let core = shared.lock().unwrap_or_else(|e| e.into_inner());
            let Some(conversation) = core.convs.get(&id) else { return };
            (core.store.transcripts.clone(), conversation.messages.clone())
        };
        let tools = messages
            .iter()
            .enumerate()
            .flat_map(|(m, message)| message.tools.iter().flatten().enumerate().map(move |(t, tool)| (m, t, tool)));
        let mut saved = 0usize;
        let mut changed = false;
        for (m, t, tool) in tools.filter(|(_, _, tool)| tool.detail.is_none()) {
            let (call, name, mut preview) = (tool.id.clone(), tool.name.clone(), tool.input.clone());
            let Some(detail) = pages.keep_input(&id, &call, &name, &mut preview) else { continue };
            let reduction =
                detail.bytes.saturating_sub(preview.to_string().len() + serde_json::to_string(&detail).map_or(0, |s| s.len()) + 10);
            let mut core = shared.lock().unwrap_or_else(|e| e.into_inner());
            // Deleted or let go meanwhile: nothing would read the pages still to write.
            if core.closing || !core.convs.contains_key(&id) {
                return;
            }
            let Some(tool) = core
                .convs
                .get_mut(&id)
                // Still the message that was read, or a newer one: the checks below say whether the call is the same.
                .and_then(|c| c.messages.get_mut(m))
                .and_then(|m| m.tools.as_mut())
                .and_then(|tools| tools.get_mut(t))
            else {
                continue;
            };
            if tool.id != call || tool.name != name || tool.detail.is_some() || crate::transcript::input_hash(&tool.input) != detail.hash {
                continue;
            }
            saved += reduction;
            changed = true;
            tool.input = preview;
            tool.detail = Some(detail);
            core.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone(), core.store.next_generation(&id));
        }
        if changed {
            eprintln!("conversation {id}: paged old inputs, reducing the record by {saved} bytes");
            shared.lock().unwrap_or_else(|e| e.into_inner()).save_soon();
        }
    }

    /// Writes every conversation that holds helper activity its record lacks. A write that fails leaves it dirty, told like
    /// any failed save, and the timer tries it again.
    fn save_dirty(&self, patient: bool) {
        let ids: Vec<_> = self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).keys().cloned().collect();
        for id in ids {
            let patient = patient || !self.save_failed.lock().unwrap_or_else(|e| e.into_inner()).contains(&id);
            if !self.defer_save(&id, Some(patient), false) {
                let _ = self.save_result(&id, patient);
            }
        }
    }

    fn child_tool(&self, conv: &str, id: &str) -> Option<(&ToolUse, String)> {
        self.convs.get(conv)?.messages.iter().rev().flat_map(|message| message.tools.iter().flatten()).find(|tool| tool.id == id).and_then(
            |tool| {
                let owner = if tool.transcript.is_some() { &tool.id } else { tool.parent.as_ref()? };
                Some((tool, owner.clone()))
            },
        )
    }
    /// The time in Unix seconds.
    fn secs(&self) -> f64 {
        self.clock.as_ref().map_or_else(unix_secs, |clock| clock())
    }

    /// Writes the ledger, but at most every half minute unless `force`: readings come with every answer. A failed write is
    /// tried again with the next reading.
    fn save_ledger(&mut self, force: bool) {
        if self.projects_closed {
            return;
        }
        let now = self.secs();
        if force || !(0.0..LEDGER_EVERY).contains(&(now - self.ledger_saved)) {
            self.ledger_failed = self.store.save_ledger(&self.ledger).is_err();
            if !self.ledger_failed {
                self.ledger_saved = now;
            }
        }
    }

    /// A reading of one quota window: kept for the screen, remembered by the ledger, and told to the screen.
    fn note_quota(&mut self, vendor: Vendor, window: &str, used: f64, resets_at: f64) {
        // A reading that cannot be real (a CLI that changed its format) is shown nowhere and learned from by no one.
        if !plausible(used, resets_at) {
            return;
        }
        let now = self.secs();
        let reading = QuotaReading { vendor, window: window.to_string(), used, resets_at };
        self.quotas.insert((vendor, window.to_string()), reading);
        self.ledger.of_mut(vendor).record(window, used, resets_at, now, self.utc_offset);
        self.save_ledger(false);
        (self.emit)(AppEvent::Quota { vendor, window: window.to_string(), used, resets_at });
        self.stop_unapproved_paid(vendor, false);
        self.emit_usage();
        self.keep_going_recheck();
        self.recheck_wait_admission();
    }

    /// A whole reading of the account (every window of it noted just now) with room in every vendor-wide window overrules a
    /// limit the CLI reported without a reset, which before only a turn could clear; keep going waiting on it goes on.
    pub(super) fn reading_done(&mut self, vendor: Vendor) {
        let now = self.secs();
        let v = self.ledger.of_mut(vendor);
        if v.reach == Reach::Out(None) && v.snap(now).windows_show_room(now) {
            v.reach = Reach::Clear;
            self.save_ledger(true);
            self.emit_usage();
            self.keep_going_recheck();
            self.recheck_wait_admission();
        }
    }

    /// What a CLI said about the account: merged into what the ledger knows, field by field.
    fn apply_signals(&mut self, vendor: Vendor, s: Signals) {
        let now = self.secs();
        let v = self.ledger.of_mut(vendor);
        let spent = matches!((v.credit_balance, s.credit_balance), (Some(before), Some(after)) if after < before);
        if s.credit_balance.is_some() {
            v.credit_balance = s.credit_balance;
        }
        if let Some(reach) = s.reach {
            v.reach = reach;
        }
        if let Some(on) = s.overage_active {
            v.overage_active = on;
        }
        if let Some(possible) = s.paid_fallback {
            v.paid_fallback = Some(possible);
            v.paid_fallback_at = Some(now);
        }
        if let Some(billing) = s.billing {
            v.billing = billing;
        }
        if s.plan.is_some() {
            v.plan_detected(s.plan, now);
        }
        self.stop_unapproved_paid(vendor, spent);
        self.emit_usage();
        self.keep_going_recheck();
        self.recheck_wait_admission();
    }

    fn stop_unapproved_paid(&mut self, vendor: Vendor, spent: bool) {
        let v = self.ledger.of(vendor);
        let paid = spent || v.overage_active || (v.paid_fallback.unwrap_or(true) && v.snap(self.secs()).exhausted(self.secs()));
        let unknown = v.billing == Billing::Unknown;
        let billed = v.billing == Billing::UsageBilled;
        if unknown || billed || paid {
            self.stop_paid_helpers(vendor);
        }
        self.stop_paid_asides(vendor, paid && !billed);
        let stopped: Vec<String> = self
            .live
            .iter()
            .filter(|(_, l)| {
                l.vendor == vendor
                    && l.turn.is_some()
                    && ((!l.by_hand && (unknown || billed)) || (paid && !l.approved && !(l.by_hand && billed)))
            })
            .map(|(id, _)| id.clone())
            .collect();
        if paid && !stopped.is_empty() {
            self.ledger.of_mut(vendor).reach = Reach::Out(None);
        }
        for id in stopped {
            self.note_turn(&id, None, true);
            self.stop_helpers(&id, true);
            if let Some(l) = self.retire(&id) {
                l.session.close();
            }
            // With "keep going" on, a turn the person picked by hand moves too: nobody is there to click it.
            let unattended = self.convs.get(&id).is_some_and(|c| c.keep_going.is_some());
            if paid && !unknown && !billed && self.transfers.get(&id).is_some_and(|t| !t.by_hand || unattended) {
                if let Err(error) = self.recover(&id, false)
                    && let Some(reply) = self.transfers.get(&id).map(|t| t.reply.clone())
                {
                    self.fail_reply(&id, &reply, error);
                }
                continue;
            }
            if let Some(m) = self.convs.get_mut(&id).and_then(|c| c.messages.last_mut()) {
                m.status = Some(Status::Stopped);
                m.permissions = None;
                m.error = Some(
                    if unknown {
                        "error.billingUnknown"
                    } else if billed {
                        "error.billedPerUse"
                    } else {
                        "error.quotaOut"
                    }
                    .into(),
                );
                let reply_id = m.id.clone();
                self.finish(&id, Some(reply_id));
            }
        }
    }

    /// A request Faber made itself (an answer, a router question, a pulse): the learning has to know when it ran, so that use
    /// it did not cause can be told from use it did.
    fn note_span(&mut self, vendor: Vendor, start: f64, model: &str, cost: Option<f64>, incomplete: bool) {
        self.note_span_part(crate::usage::UsagePart::Main, vendor, start, model, cost, incomplete);
    }

    /// Record one call with its `UsagePart` in the per-part cost ledger (R602: "every part pays its way").
    fn note_span_part(
        &mut self,
        part: crate::usage::UsagePart,
        vendor: Vendor,
        start: f64,
        model: &str,
        cost: Option<f64>,
        incomplete: bool,
    ) {
        let now = self.secs();
        let v = self.ledger.of(vendor);
        let end =
            v.primary(now).and_then(|name| v.readings.get(name)).map(|r| r.read_at).filter(|at| *at >= start && *at <= now).unwrap_or(now);
        self.ledger.of_mut(vendor).spend_part(part, cost, incomplete, now, self.utc_offset);
        self.ledger.of_mut(vendor).span(Span { start, end, model: model.to_string(), cost, incomplete });
        self.ledger.of_mut(vendor).worked(Work { start, finished: now, model: model.to_string(), cost, incomplete }, now);
        self.quota_event();
        self.ledger.of_mut(vendor).learn_weights(now);
        if crate::project::budget::finish_unbounded(&mut self.ledger, vendor).is_err() {
            self.projects_closed = true;
        }
        self.save_ledger(true);
        self.emit_usage();
    }

    fn note_turn(&mut self, conv: &str, cost: Option<f64>, incomplete: bool) {
        let Some(l) = self.live.get(conv).filter(|l| l.started > 0.0) else { return };
        let (vendor, start, model) = (l.vendor, l.started, l.running.clone().or_else(|| l.model.clone()).unwrap_or_default());
        self.note_span(vendor, start, &model, cost, incomplete);
        if let Some(l) = self.live.get_mut(conv) {
            l.started = 0.0;
        }
    }

    fn claude_plan_checked(&mut self, found: Option<Signals>) {
        let Some(mut s) = found else { return self.ledger.claude.plan_failed() };
        if self.opts.claude_env_billed && s.billing == Some(Billing::Subscription) {
            s.billing = Some(Billing::UsageBilled);
        }
        let (named, by_use) = (s.plan.is_some(), s.billing == Some(Billing::UsageBilled));
        self.apply_signals(Vendor::Claude, s);
        if !named && !by_use {
            self.ledger.claude.plan_missing();
        }
    }

    fn codex_plan_checked(&mut self, events: Vec<EngineEvent>) {
        if events.is_empty() {
            return self.ledger.codex.plan_failed();
        }
        self.zero_turn_checked(Vendor::Codex, events);
        if self.ledger.codex.plan.is_none() && self.ledger.codex.billing != Billing::UsageBilled {
            self.ledger.codex.plan_missing();
        }
    }

    fn zero_turn_checked(&mut self, vendor: Vendor, events: Vec<EngineEvent>) {
        for event in events {
            if let EngineEvent::Quota { window, used, resets_at } = &event {
                let now = self.secs();
                if plausible(*used, *resets_at) && *resets_at > now {
                    self.ledger.of_mut(vendor).zero_turn_readings.insert(
                        window.clone(),
                        crate::ledger::Reading {
                            used: (used * 1000.0).round() / 1000.0,
                            resets_at: resets_at.round(),
                            read_at: now.round(),
                        },
                    );
                }
            }
            self.note_account_event(vendor, event);
        }
        self.save_ledger(true);
    }

    fn note_account_event(&mut self, vendor: Vendor, event: EngineEvent) {
        match event {
            EngineEvent::Quota { window, used, resets_at } => self.note_quota(vendor, &window, used, resets_at),
            EngineEvent::Signals(s) => self.apply_signals(vendor, s),
            _ => {}
        }
    }

    /// The accounts Auto, helpers and reviews choose among.
    fn vendors(&self) -> Vec<Vendor> {
        self.choices().into_iter().filter(|v| *v != Vendor::Local).collect()
    }

    /// What the person may pick: the accounts, and the model on this PC when one is saved.
    fn choices(&self) -> Vec<Vendor> {
        self.opts.clis.keys().copied().filter(|v| *v != Vendor::Gemini || self.ledger.gemini.plan_seen_at.is_some()).collect()
    }

    fn replace_clis(&mut self, clis: BTreeMap<Vendor, Cli>) {
        let clis = local::with_local(&self.store, clis);
        let changed = |v: Vendor| self.opts.clis.get(&v) != clis.get(&v);
        let stale: Vec<String> = self
            .live
            .iter()
            .filter(|(id, l)| l.turn.is_none() && !self.compacting(id) && changed(l.vendor))
            .map(|(id, _)| id.clone())
            .collect();
        if changed(Vendor::Codex) {
            for (_, server) in self.codex.drain() {
                server.retire();
            }
        }
        for id in stale {
            // A retired session stays until its commands and helper agents are done: closing it would kill them.
            if let Some(l) = self.retire(&id) {
                l.session.retire();
            }
        }
        self.opts.clis = clis;
        self.retry_reports();
    }

    fn scratch_of(&self, id: &str) -> PathBuf {
        self.chat_dir.join(id)
    }

    fn workspace_of(&self, id: &str) -> PathBuf {
        let folder = match self.convs.get(id) {
            Some(c) => c.working_folder.clone(),
            None => self.store.get(id).and_then(|c| c.working_folder),
        };
        folder.map(PathBuf::from).unwrap_or_else(|| self.scratch_of(id))
    }

    fn cwd_of(&self, c: &Conversation) -> Result<PathBuf, String> {
        let dir = self.folder_of(c)?;
        if c.area == Area::Chat && c.working_folder.is_none() {
            std::fs::create_dir_all(&dir).map_err(|_| "error.projectSandbox")?;
        }
        // The private folder and a chosen one are checked alike on every launch: a link put there since may lead somewhere
        // that is not allowed. The CLI starts in the path that was checked.
        crate::permissions::checked_folder(&dir).ok_or_else(|| "error.workingFolder".to_string())
    }

    /// Where the saved conversation `id` works (`folder_of`), without loading it, checked like a launch checks it (`cwd_of`).
    fn conversation_folder(&self, id: &str) -> Option<PathBuf> {
        let folder = match self.convs.get(id) {
            Some(c) => self.folder_of(c).ok(),
            None => self.folder_of(&self.store.get(id)?).ok(),
        }?;
        crate::permissions::checked_folder(&folder)
    }

    /// A project's `.faber/rules.md` follows its sources: rebuilt in the project folder (where Memory reads) at each turn start
    /// of one of its conversations, and written only when it differs. A project that refuses it (a link, a read-only file)
    /// keeps its turn: the rules are an addition, never a condition.
    fn refresh_rules(&self, id: &str) -> Option<(PathBuf, crate::project::rules::Facts)> {
        let c = self.convs.get(id).filter(|c| c.area == Area::Project)?;
        let project = self.store.projects().into_iter().find(|p| Some(&p.id) == c.project_id.as_ref())?;
        let folder = PathBuf::from(project.path);
        self.store
            .refresh_rules(&project.id, &folder)
            .ok()
            .and_then(|facts| crate::permissions::checked_folder(&folder).map(|folder| (folder, facts)))
    }

    fn folder_of(&self, c: &Conversation) -> Result<PathBuf, String> {
        if c.area == Area::Chat {
            return Ok(self.workspace_of(&c.id));
        }
        let project = self
            .store
            .projects()
            .into_iter()
            .find(|p| Some(&p.id) == c.project_id.as_ref())
            // A conversation with a copy of its own works there; one removed after its work was merged comes back at the
            // next message, before anything runs.
            .ok_or("error.projectGone")?;
        match &c.copy {
            Some(copy) => self.checked_copy_folder(&c.id, copy).ok_or_else(|| "error.copy.failed".into()),
            None => Ok(PathBuf::from(project.path)),
        }
    }

    /// A copy of conversation `id` as the screen reads it, its last reply saying whether it waits for the person.
    fn opened(&mut self, id: &str) -> Option<Conversation> {
        self.opened_window(id, usize::MAX)
    }

    /// A copy of the conversation with only its newest `newest` messages cloned, and how many came before them.
    fn opened_window(&mut self, id: &str, newest: usize) -> Option<Conversation> {
        self.load(id)?;
        if self.old_inputs_checked.insert(id.to_string()) {
            self.old_inputs_pending.insert(id.to_string());
            self.save_soon();
        }
        let needs = self.reply_needs_you(self.convs.get(id)?);
        let conv = self.convs.get_mut(id)?;
        let mut c = conv.clone();
        c.earlier = c.messages.len().saturating_sub(newest);
        c.messages = c.messages.part(c.earlier..);
        if let Some(reply) = c.messages.last_mut().filter(|m| m.role == Role::Assistant) {
            reply.needs_you = needs;
        }
        Some(c)
    }

    /// Whether the person leaves this to Faber (Settings > What Faber does alone).
    fn automatic(&self, automation: crate::automations::Automation) -> bool {
        self.store.settings().automatic(automation)
    }

    fn load(&mut self, id: &str) -> Option<&mut Conversation> {
        // Taken by whoever loads next: it holds a whole conversation, so it never stays behind.
        let read = self.preloaded.take();
        if !self.convs.contains_key(id) {
            // One read just before, away from the lock (`Engine::preload`), counts while its file is still the same.
            let read = read.filter(|(c, version)| c.id == id && self.store.still(id, *version)).map(|(c, _)| c);
            let mut c = read.or_else(|| self.store.get(id))?;
            // Losing a request with its process is not approval to send a saved automatic return on the next start.
            if c.messages.last().is_some_and(|m| m.closed || m.status == Some(Status::Streaming)) && wait::has_open_permission(&c) {
                wait::hold_queued_returns(&mut c);
            }
            if c.messages.last().is_some_and(|m| m.closed || m.status == Some(Status::Streaming)) {
                c.hold_queue();
            }
            // Read from disk, so no CLI runs it: an answer cut off by a crash shows as stopped, not typing forever.
            c.messages.change(unsettled, |m| {
                m.closed |= m.status == Some(Status::Streaming);
                settle(m);
            });
            c.messages.change(|m| m.found_commits() != m.commits, |m| m.commits = m.found_commits());
            c.queued.iter_mut().for_each(|q| q.sending = false);
            self.restore_recovery(&mut c);
            self.restore_evicted(&mut c);
            self.convs.insert(id.to_string(), c);
            self.reopen_busy_plan_steps(id, false);
        }
        let c = self.convs.get_mut(id)?;
        // A Codex session saved before R121 carries the isolated host command tool, which no mode the person can pick uses
        // any more: it restarts once, with visible history, without it.
        if c.command_gate {
            c.forget_session(Vendor::Codex);
            c.cost_base.remove(&Vendor::Codex);
            c.command_gate = false;
        }
        Some(c)
    }

    /// Writes conversation `id` through. A failure never loses it while Faber is open (it stays in memory, the next save writes
    /// it whole and `shutdown` tries once more) and is never silent: the screen's save-error toast says it when the first
    /// conversation starts failing, and again only after every failed one has been saved.
    fn save(&self, id: &str) {
        if !self.defer_save(id, None, true) && !self.save_behind(id) {
            let _ = self.try_save(id);
        }
    }

    /// The record of `id` holds every page it counts, or the conversation is gone from memory: nothing waits for the timer.
    pub(super) fn transcript_saved(&self, id: &str) {
        self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        self.saves.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        self.saves.flights.queue.lock().unwrap_or_else(|e| e.into_inner()).pending.remove(id);
        if let Some(pending) = &self.saves.deferred {
            pending.lock().unwrap_or_else(|e| e.into_inner()).retain(|save| save.id != id);
        }
    }

    /// Writes a conversation at once when helper activity is waiting for the timer: for a path that reads its file, or needs
    /// the person to see a card that survives a crash. Costs nothing when nothing waits.
    fn flush_transcript(&self, id: &str) -> Result<(), String> {
        let dirty = self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner()).contains_key(id);
        let pending = self.saves.pending.lock().unwrap_or_else(|e| e.into_inner()).contains_key(id);
        if dirty || pending { self.try_save(id) } else { Ok(()) }
    }

    fn try_save(&self, id: &str) -> Result<(), String> {
        // A conversation that keeps failing does not make every save wait for a busy file again.
        let patient = !self.save_failed.lock().unwrap_or_else(|e| e.into_inner()).contains(id);
        self.save_result(id, patient)
    }

    fn save_with(&self, id: &str, patient: bool) {
        if !self.defer_save(id, Some(patient), true) {
            let _ = self.save_result(id, patient);
        }
    }

    fn save_result(&self, id: &str, patient: bool) -> Result<(), String> {
        // Nothing is written for a conversation that is not loaded, so that is neither a failure nor a success.
        if !self.convs.contains_key(id) {
            self.transcript_saved(id);
            self.save_failed.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
            return Ok(());
        }
        // The acknowledging save covers queued bytes, including activity that only marked them dirty.
        self.saves.flights.queue.lock().unwrap_or_else(|e| e.into_inner()).pending.remove(id);
        if let Some(pending) = &self.saves.deferred {
            pending.lock().unwrap_or_else(|e| e.into_inner()).retain(|save| save.id != id);
        }
        let generation = self.store.next_generation(id);
        let result = self.save_checked(id, patient);
        self.saved_result(id, generation, result)
    }

    fn saved_result(&self, id: &str, generation: u64, result: Result<(), crate::store::Fault>) -> Result<(), String> {
        let mut completed = self.saves.completed.lock().unwrap_or_else(|e| e.into_inner());
        let loaded = self.convs.contains_key(id);
        let previous = completed.get(id).copied().unwrap_or((0, true));
        let recovered = !loaded || (generation < previous.0 && previous.1);
        if generation < previous.0 && result.is_ok() {
            return Ok(());
        }
        if loaded && generation >= previous.0 {
            completed.insert(id.to_string(), (generation, result.is_ok()));
        }
        if result.is_ok() {
            let mut dirty = self.dirty_transcripts.lock().unwrap_or_else(|e| e.into_inner());
            if dirty.get(id).is_some_and(|changed| *changed <= generation) {
                dirty.remove(id);
            }
            let mut pending = self.saves.pending.lock().unwrap_or_else(|e| e.into_inner());
            if pending.get(id).is_some_and(|changed| *changed <= generation) {
                pending.remove(id);
            }
        }
        let first = {
            let mut failed = self.save_failed.lock().unwrap_or_else(|e| e.into_inner());
            // A conversation deleted, dropped or unloaded since it failed is not waited for: it must not hide the next one.
            failed.retain(|f| self.convs.contains_key(f));
            match &result {
                Ok(()) => {
                    failed.remove(id);
                    false
                }
                // A late error is still told, but a newer durable save has already recovered this conversation.
                Err(_) if recovered => failed.is_empty(),
                Err(_) => failed.insert(id.to_string()) && failed.len() == 1,
            }
        };
        if let Err(fault) = result {
            use crate::store::Fault;
            let key = match fault {
                Fault::DiskFull => "error.chat.saveFull",
                Fault::Write => "error.chat.saveFailed",
                other => other.key(),
            };
            if first {
                (self.emit)(AppEvent::SaveFailed { key: key.to_string() });
            }
            return Err(key.to_string());
        }
        self.wait_storage_saved(id);
        Ok(())
    }

    fn save_checked(&self, id: &str, patient: bool) -> Result<(), crate::store::Fault> {
        self.saved_conversation(id, |c| self.store.save_checked_with(c, patient)).unwrap_or(Ok(()))
    }

    fn saved_conversation<T>(&self, id: &str, f: impl FnOnce(&Conversation) -> T) -> Option<T> {
        if let Some(c) = self.convs.get(id) {
            if c.messages
                .last()
                .is_none_or(|m| !matches!(m.error.as_deref(), Some("error.quotaOut" | "error.quotaWait")) && m.recovery.is_none())
            {
                return Some(f(c));
            }
            let mut saved = c.clone();
            if let Some(m) = saved.messages.last_mut() {
                m.recovery = self
                    .transfers
                    .get(id)
                    .filter(|t| {
                        t.reply == m.id
                            && m.status == Some(Status::Error)
                            && matches!(m.error.as_deref(), Some("error.quotaOut" | "error.quotaWait"))
                    })
                    .map(|t| Recovery {
                        pick: t.pick.clone(),
                        text: t.text.clone(),
                        by_hand: t.by_hand,
                        retried: t.retried,
                        check: t.check.into(),
                        scope: t.scope.into(),
                        confidence: t.confidence,
                    });
            }
            return Some(f(&saved));
        }
        None
    }

    fn quota_readings(&self) -> Vec<QuotaReading> {
        let mut quotas: Vec<QuotaReading> = self.quotas.values().cloned().collect();
        quotas.sort_by(|a, b| (a.vendor, &a.window).cmp(&(b.vendor, &b.window)));
        quotas
    }

    fn project_catalog(&self) -> Vec<Project> {
        let states = self.project_states.lock().unwrap_or_else(|e| e.into_inner());
        let mut projects = self.store.projects();
        for project in &mut projects {
            if let Some(now) = states.get(&project.id) {
                project.set_folder_now(*now);
            }
        }
        projects
    }

    fn state(&self) -> AppState {
        AppState {
            git_reason: self.git_missing.then_some("reason.git_missing"),
            background: self.background.list(),
            conversations: self.listed(),
            projects: self.project_catalog(),
            groups: self.store.chat_groups().unwrap_or_default(),
            vendors: self.vendors(),
            local_models: self.local_choices(),
            local_status: self.local_status(),
            settings: self.store.settings(),
            running: self.running.clone(),
            quotas: self.quota_readings(),
            usage: self.usage(),
            unclean_exit: self.unclean_exit,
        }
    }

    /// The sidebar's conversations. A loaded conversation states itself from memory (a turn running now, or not); one that is
    /// not loaded and was saved with a reply still streaming was cut by Faber closing or crashing mid-turn: interrupted.
    fn listed(&self) -> Vec<Summary> {
        let mut list = self.listed_rows();
        for row in &mut list {
            row.follow_ups = self.ready_follow_ups(&row.id, &row.follow_ups);
            row.state = match self.convs.get(&row.id) {
                // A reply that waits for its own command has not ended: every mark on the screen says so, not only its row.
                Some(c) => (!c.messages.is_empty()).then(|| {
                    let busy = self.live.get(&row.id).is_some_and(|l| l.turn.is_some()) || self.member_waits_for_command(c);
                    ended::run_state(c, busy)
                }),
                None if row.state == Some(crate::sibling::State::Working)
                    && !self.running.items.iter().any(|i| i.conversation_id == row.id) =>
                {
                    Some(crate::sibling::State::Interrupted)
                }
                None => row.state,
            };
        }
        list
    }

    /// List metadata with newer pending records, before any sidebar-only work.
    fn listed_rows(&self) -> Vec<Summary> {
        let mut list: Vec<Summary> = self.store.list().into_iter().filter(|c| !c.title.is_empty()).collect();
        let pending = self.saves.pending.lock().unwrap_or_else(|e| e.into_inner());
        for id in pending.keys() {
            if let Some(c) = self.convs.get(id).filter(|c| !c.temporary) {
                let mut current = crate::store::summary(c);
                current.ended = current.ended.filter(|e| e.current(now()));
                if let Some(row) = list.iter_mut().find(|row| row.id == *id) {
                    *row = current;
                } else if !current.title.is_empty() {
                    list.push(current);
                }
            }
        }
        list.retain(|row| !row.title.is_empty() && !self.convs.get(&row.id).is_some_and(|c| c.temporary));
        list.sort_by_key(|row| std::cmp::Reverse(row.updated_at));
        list
    }

    fn emit_background(&mut self) {
        if std::mem::replace(&mut self.background_pending, true) {
            return;
        }
        let me = self.me.clone();
        self.opts.runtime.spawn(async move {
            tokio::time::sleep(Duration::from_millis(33)).await;
            let Some(core) = me.upgrade() else { return };
            let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
            core.background_pending = false;
            let list = core.background.list();
            (core.emit)(AppEvent::Background { revision: list.revision, items: list.items });
        });
    }

    /// Whether the person's "Always allow" for this tool in this conversation still counts: it must have been made under the
    /// settings' current grants epoch (no epoch on either side matches: an install that never revoked anything).
    fn grant_stands(&self, conv: &str, tool: &str) -> bool {
        let Some(c) = self.convs.get(conv) else { return false };
        if !c.allow_always.as_ref().is_some_and(|a| a.iter().any(|t| t == tool)) {
            return false;
        }
        c.allow_always_epochs.get(tool) == self.grants_epoch(conv).as_ref()
    }

    /// Keeps the merged settings, or fails with `error.settings.saveFailed` before anything live changes.
    fn save_settings(&mut self, patch: Settings) -> Result<Settings, String> {
        self.save_settings_with_receipt(patch, None)
    }

    fn save_settings_with_receipt(&mut self, patch: Settings, receipt: Option<settings_change::SavedReceipt>) -> Result<Settings, String> {
        let before = self.store.settings();
        let before_tuning = before.tuning();
        let mut settings = Settings {
            default_model: patch.default_model.or(before.default_model),
            blocked_hosts: patch
                .blocked_hosts
                .as_ref()
                .map(|hosts| crate::browser::blocked_hosts(hosts))
                .transpose()
                .map_err(str::to_string)?
                .or(before.blocked_hosts),
            appearance: patch.appearance.or(before.appearance),
            user_hooks: patch.user_hooks.or(before.user_hooks),
            permissions: patch.permissions.or(before.permissions),
            web_search: patch.web_search.or(before.web_search),
            reasoning_summary: patch.reasoning_summary.or(before.reasoning_summary),
            reply_style: patch.reply_style.or(before.reply_style),
            reply_style_text: patch.reply_style_text.map(|text| clean_reply_style_text(&text)).or(before.reply_style_text),
            notifications: patch.notifications.or(before.notifications),
            notification_sound: patch.notification_sound.or(before.notification_sound),
            language: patch.language.or(before.language),
            setup: patch.setup.or(before.setup),
            experience: patch.experience.or(before.experience),
            tutorial_done: patch.tutorial_done.or(before.tutorial_done),
            user_name: patch.user_name.map_or(before.user_name.clone(), |name| clean_name(&name)),
            keep_awake: patch.keep_awake.or(before.keep_awake),
            resume_interrupted: patch.resume_interrupted.or(before.resume_interrupted),
            stronger_when_stuck: patch.stronger_when_stuck.or(before.stronger_when_stuck),
            automations_off: patch.automations_off.map(|names| crate::automations::clean(&names)).or(before.automations_off),
            autostart: patch.autostart.or(before.autostart),
            grants_epoch: before.grants_epoch,
            before_plan: before.before_plan,
            permissions_revision: before.permissions_revision,
            previews: patch.previews.or(before.previews),
            faber_trust: patch.faber_trust.or(before.faber_trust),
            see_other_windows: patch.see_other_windows.or(before.see_other_windows),
            programs_out_of_reach: patch
                .programs_out_of_reach
                .map(|list| crate::model::clean_programs(&list))
                .or(before.programs_out_of_reach),
            show_assumptions: patch.show_assumptions.or(before.show_assumptions),
            mcp_apps: patch.mcp_apps.or(before.mcp_apps),
            dictation: patch.dictation.as_ref().map(|d| d.cleaned()).or(before.dictation),
            terminal_shell: patch
                .terminal_shell
                .filter(|shell| crate::model::TERMINAL_SHELLS.contains(&shell.as_str()))
                .or(before.terminal_shell),
            terminal_font_size: patch.terminal_font_size.map(|size| size.clamp(10, 24)).or(before.terminal_font_size),
            terminal_scrollback: patch.terminal_scrollback.map(|lines| lines.clamp(200, 20_000)).or(before.terminal_scrollback),
            extension_dev_mode: patch.extension_dev_mode.or(before.extension_dev_mode),
            extension_reload: patch.extension_reload.or(before.extension_reload),
            browser_extensions: before.browser_extensions,
            profile: patch.profile.or(before.profile),
        };
        // A stricter mode revokes every remembered "Always allow" in the very save that changes the mode, by replacing the grants
        // epoch: a grant made under another one never counts again, even if a conversation file below fails to update.
        // Settings that could not be read already came with a fresh epoch (see `Store::settings`), and this save keeps it.
        let (was, to) = (before.permissions.unwrap_or_default(), settings.permissions());
        if to.strictness() > was.strictness() {
            settings.grants_epoch = Some(crate::model::new_epoch());
        }
        let permissions_picked = patch.permissions.is_some();
        // History belongs to the same Settings mode. A later explicit pick, even the same mode, replaces it.
        if permissions_picked {
            settings.permissions_revision = Some(crate::model::new_epoch());
            settings.before_plan = (to == Permissions::Plan && was != Permissions::Plan).then_some(was);
        }
        self.store.save_settings(&settings).map_err(|_| "error.settings.saveFailed".to_string())?;
        if patch.web_search.is_some() {
            self.web_revision = self.web_revision.wrapping_add(1);
        }
        if let Some(receipt) = receipt {
            self.settle_saved_setting(receipt);
        }
        // A turn keeps the mode it started with until it ends, so moving to a stricter mode stops the turns under way (a turn
        // that began under a stricter mode keeps it; moving to a looser one does not touch it).
        // The default reaches only the conversations without a level of their own (board F08); web search reaches every one.
        let web_stricter = settings.tuning().web.strictness() > before_tuning.web.strictness();
        let stricter = to.strictness() > was.strictness() || web_stricter;
        // A stricter mode never inherits what a looser one was told: every "Always allow" of the conversations that follow the
        // default is forgotten. One with a level of its own keeps its grants, under its own epoch (board F08).
        if to.strictness() > was.strictness() {
            let ids: Vec<String> =
                self.convs.iter().filter(|(_, c)| c.allow_always.is_some() && c.access.is_none()).map(|(id, _)| id.clone()).collect();
            for id in ids {
                if let Some(c) = self.convs.get_mut(&id) {
                    c.allow_always = None;
                    c.allow_always_epochs.clear();
                }
                self.save(&id);
            }
            self.store.clear_grants(&|id| self.convs.contains_key(id));
        }
        if stricter {
            for id in self.streaming() {
                if web_stricter || self.convs.get(&id).is_none_or(|c| c.access.is_none()) {
                    self.stop_turn(&id);
                }
            }
            self.stop_helpers_for_access(settings.tuning().web);
        }
        // The blank conversation being typed was started with the old name; the next one starts with the new one.
        if settings.user_name != before.user_name {
            self.drop_draft();
        }
        // Idle CLIs restart on their next turn when permissions or tuning change; hooks remain a Projects choice.
        let tuned = settings.tuning() != before_tuning;
        if settings.user_hooks != before.user_hooks || settings.permissions != before.permissions || tuned {
            let affected: Vec<String> = self
                .live
                .iter()
                .filter(|(id, _)| {
                    settings.permissions != before.permissions || tuned || self.convs.get(*id).is_some_and(|c| c.area == Area::Project)
                })
                .map(|(id, _)| id.clone())
                .collect();
            for id in affected {
                if let Some(l) = self.live.get_mut(&id) {
                    l.retiring = true;
                }
            }
            let stale: Vec<_> = self
                .codex
                .keys()
                .filter(|(area, _, p)| {
                    *p != Permissions::Isolated && (*area == Area::Project || settings.permissions != before.permissions || tuned)
                })
                .copied()
                .collect();
            for key in stale {
                self.retire_codex_server(key);
            }
        }
        self.computer_revoke();
        (self.emit)(AppEvent::Settings { settings: settings.clone() });
        Ok(settings)
    }

    /// Starts the hidden `--help` read (see `Engine::detect_claude_flags`); its answer replaces the flags known so far.
    fn probe_claude_flags(&mut self) {
        let Some(cli) = self.opts.clis.get(&Vendor::Claude).cloned() else { return };
        // The answer belongs to the CLI as it is now: if it changes again before the read ends, the newer read decides.
        let stamp = cli.stamp();
        // A process that only got ready before the CLI changed is still the old version, and has no work to lose.
        if self.claude_stamp.replace(stamp.clone()).is_some_and(|read| read != stamp) {
            self.live.values_mut().filter(|l| l.prepared && l.vendor.driver() == Vendor::Claude).for_each(|l| l.retiring = true);
        }
        let (me, spawn, cwd) = (self.me.clone(), self.opts.spawn.clone(), self.opts.data_dir.clone());
        self.opts.runtime.spawn(async move {
            let Some((flags, fork)) = account::claude_launch_support(&cli, &spawn, &cwd, Duration::from_secs(20)).await else { return };
            if let Some(core) = me.upgrade() {
                let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                if core.claude_stamp.as_ref() == Some(&stamp) {
                    core.claude_flags = flags;
                    core.claude_fork = fork;
                }
            }
        });
    }

    /// The newer flags to pass to a Claude Code launch. When the CLI is not the one the flags were read from (an update, or a
    /// downgrade to a version that lacks one), none are passed on this launch and the help is read again for the next ones. Before
    /// the first read there is nothing to compare with, and nothing is known either.
    fn claude_flags_for(&mut self, cli: &Cli) -> crate::claude::ClaudeFlags {
        if self.claude_stamp.as_ref().is_some_and(|read| *read != cli.stamp()) {
            self.claude_flags = Default::default();
            self.claude_fork = false;
            self.probe_claude_flags();
        }
        // A part this version's start report said did not arrive is turned off for Claude Code until the next version.
        let mut flags = self.claude_flags;
        let off = |switch| self.tool_checks.off(Vendor::Claude, switch);
        flags.plugin_dir &= !off(crate::sentinels::Switch::ClaudePluginDir);
        flags
    }

    /// One start report for the update sentinels. Only a new version or a first verdict on it changes anything and is saved; a
    /// start of a known version with every part already judged reads nothing more.
    fn note_start(&mut self, seen: &crate::sentinels::Seen) {
        if self.tool_checks.note(seen) && self.store.save_tool_checks(&self.tool_checks).is_err() {
            eprintln!("faber: the tool checks could not be saved");
        }
    }

    /// A tool of the conversation's replies. A message steered into the turn starts a new reply, so a tool that began in one
    /// before still ends there, however many messages came since (a helper in the background outlives several); the current
    /// reply is looked at first, then the others from the newest.
    fn tool_of(&mut self, conv: &str, id: &str) -> Option<&mut ToolUse> {
        let current = self.live.get(conv).and_then(|l| l.turn.clone());
        tool_in(&mut self.convs.get_mut(conv)?.messages, current.as_deref(), id)
    }

    /// A subagent's call that just ended gets the facts of what it did (R161 step 4); any other step is left as it is.
    fn settle_facts(&mut self, conv: &str, id: &str) {
        let Some(c) = self.convs.get_mut(conv) else { return };
        let Some(owner) = c.messages.iter().rposition(|m| m.tools.iter().flatten().any(|t| t.id == id && t.ok.is_some())) else { return };
        // A message steered into the running turn starts a new reply, and the subagent's later steps land there: its facts
        // count the steps of its own reply and of every reply after it.
        let tools: Vec<ToolUse> = c.messages[owner..].iter().flat_map(|m| m.tools.iter().flatten().cloned()).collect();
        let Some(call) = tools.iter().find(|t| t.id == id) else { return };
        let facts = crate::engine::facts::of(&tools, call);
        let m = &mut c.messages[owner];
        if let Some(call) = m.tools.iter_mut().flatten().find(|t| t.id == id) {
            call.facts = facts;
        }
        let (owner, live) = (m.id.clone(), self.live.get(conv).and_then(|l| l.turn.clone()));
        // Sent at once and apart from the live reply's own update, which a pending one would swallow.
        if live.as_ref() != Some(&owner) {
            self.emit_message(conv, &owner);
        }
    }

    fn person_stops(&mut self, id: &str) {
        let current = self.live.get(id).filter(|l| l.vendor == Vendor::Codex).and_then(|l| l.unsaved_session.clone());
        if let Some(c) = self.load(id) {
            c.codex_goal_intent =
                current.or_else(|| c.resumable(Vendor::Codex).cloned()).map(|thread| NativeGoalIntent { thread, hold: true });
        }
        self.interrupt(id, true);
    }

    fn cut_in(&mut self, id: &str, turn_id: &str) -> Result<(), String> {
        let queued = &self.load(id).ok_or("error.conversationGone")?.queued;
        // Already gone out, or taken by the reply: that reply is not the one the person wanted to stop.
        let Some(q) = queued.iter().find(|q| q.id == turn_id) else { return Err("error.messageGone".into()) };
        if q.sending {
            return Ok(());
        }
        let free: Vec<String> = queued.iter().filter(|q| !q.held).map(|q| q.id.clone()).collect();
        self.person_stops(id);
        self.send_queued(id, turn_id)?;
        if let Some(c) = self.convs.get_mut(id) {
            for q in c.queued.iter_mut().filter(|q| free.contains(&q.id)) {
                q.held = false;
            }
        }
        self.save(id);
        self.emit_queue(id);
        Ok(())
    }

    /// The person's Stop (`by_person`), and Faber's own when a reply goes silent (`silence.rs`): the CLI is stopped the same
    /// way, but nobody pressed Stop, so the conversation is not marked stopped, its waiting messages stay, and Keep going sees a
    /// turn that failed.
    fn interrupt(&mut self, id: &str, by_person: bool) {
        if let Some(browser) = &self.browser {
            browser.clear_live_reload(id);
        }
        let waiting = self.live.get_mut(id).is_some_and(|l| l.overload_wait.take().is_some());
        if waiting {
            self.flush_trailer(id, false);
        }
        let retry_line = self.turn(id).is_some_and(|m| m.overload_retry.take().is_some());
        let opening_reply = self.convs.get_mut(id).and_then(|c| c.messages.last_mut()).filter(|m| m.opening_session).map(|m| {
            m.opening_session = false;
            m.id.clone()
        });
        self.cancel_workers(id);
        self.settings_changes.remove(id);
        self.revoke_replacement(id);
        self.kit_checks.retain(|_, check| check.owner != id);
        self.release_codex_preparation(id);
        if !self.live.contains_key(id)
            && let Some(conv) = self.convs.get_mut(id)
        {
            conv.compacting = false;
        }
        if by_person && let Some(conv) = self.convs.get_mut(id) {
            conv.stopped = true;
            conv.hold_queue();
            wait::hold_queued_returns(conv);
            if let Some(wait) = conv.waiting_on.as_mut() {
                wait.problem = Some("reason.wait.stopped".into());
                wait.storage_blocked = false;
            }
            conv.send_after_stop = None;
            conv.queued.retain(|q| q.wake.as_ref().is_none_or(|w| w.why != "wake.approvedPlan"));
        }
        if by_person {
            self.command_waits.remove(id);
            self.cancel_wait_timer(id);
            if self.convs.get(id).is_some_and(|c| c.waiting_on.is_some()) {
                // The list drops the wait's deadline now, even when no turn runs to announce the Stop.
                self.list_changed();
            }
            self.goal_stopped(id);
        }
        self.save(id);
        if retry_line || opening_reply.is_some() {
            let reply = opening_reply.or_else(|| self.live.get(id).and_then(|l| l.turn.clone()));
            self.push(id, reply.as_deref(), true);
        }
        self.emit_queue(id);
        if by_person {
            self.keep_going_off(id);
        }
        self.compacts.remove(id);
        // A card still waiting is spent by Stop: an Allow after it is stale and installs nothing.
        if by_person {
            self.installs.remove(id);
            self.child_proposals.remove(id);
            self.bigger.remove(id);
        }
        let compacting = self.convs.get(id).is_some_and(|c| c.compacting);
        let active = self.live.get(id).is_some_and(|l| l.turn.is_some() || compacting);
        if let Some(l) = self.live.get(id) {
            // Helpers and commands can outlive the main turn; its driver still owns their stop.
            l.session.interrupt();
        }
        self.rewind_stop_retired(id);
        let helper_stop = if self.silenced(id) {
            "the silence watchdog interrupted the calling conversation"
        } else if by_person {
            "an explicit stop request interrupted the calling conversation"
        } else {
            "the engine interrupted the calling conversation"
        };
        self.stop_helpers_because(id, false, helper_stop);
        // Stop ends a CLI session that can operate the computer, reply or not, so the server and the hold it has on the
        // desktop end with it; the next message resumes the conversation in a new process.
        self.computer_end_session(id);
        if waiting {
            let reply = self.live.get(id).and_then(|l| l.turn.clone());
            if let Some(m) = self.turn(id) {
                m.overload_retry = None;
                m.status = Some(Status::Stopped);
                m.error = None;
            }
            self.finish(id, reply);
        } else if !active {
            // Explicit checks stop with their owning conversation.
            self.stop_verify(id);
            self.stop_waiting(id, true);
        }
    }

    fn turn(&mut self, conv: &str) -> Option<&mut Message> {
        let id = self.live.get(conv)?.turn.clone()?;
        self.convs.get_mut(conv)?.messages.find_mut(|m| m.id == id)
    }

    fn append_stream_text(&mut self, conv: &str, delta: &str) {
        let pending = self.live.get(conv).is_some_and(|l| l.break_pending);
        let Some(m) = self.turn(conv) else { return };
        if pending && !delta.is_empty() {
            m.text.push_str("\n\n");
            m.text_breaks.get_or_insert_default().push(m.text.encode_utf16().count());
        }
        m.text.push_str(delta);
        if pending
            && !delta.is_empty()
            && let Some(l) = self.live.get_mut(conv)
        {
            l.break_pending = false;
        }
    }

    /// Flush held text before a message or turn boundary, without exposing a machine block.
    fn flush_trailer(&mut self, conv: &str, record: bool) {
        let Some(start) = self.live.get(conv).filter(|l| !l.trailer.is_empty()).map(|l| l.trailer.message_start()) else { return };
        let prefix = self.turn(conv).and_then(|m| m.text.get(start..)).unwrap_or_default().to_string();
        let (visible, payload) = self.live.get_mut(conv).unwrap().trailer.finish(&prefix);
        self.append_stream_text(conv, &visible);
        if record && let Some(payload) = payload {
            self.conclude(conv, payload);
        }
    }

    /// Takes in the closing block of the reply under way, or keeps why it was refused.
    fn conclude(&mut self, conv: &str, payload: Result<serde_json::Value, String>) {
        self.refused_dones.remove(conv);
        match payload.as_ref().map_err(Clone::clone).and_then(|input| self.write_progress(conv, progress::WRAP_UP_TOOL, input)) {
            Ok(_) => {
                if let Some(m) = self.turn(conv) {
                    m.conclusion_error = None;
                }
            }
            Err(error) => {
                eprintln!("project conclusion rejected: {error}");
                let refused = error.starts_with(crate::proof::REFUSED);
                // Nobody taught a model on this PC the block, so a broken one is only taken off its answer.
                let taught = self.live.get(conv).is_none_or(|l| l.vendor != Vendor::Local);
                let Some(m) = self.turn(conv).filter(|_| taught || refused) else { return };
                m.conclusion_error = Some(error);
                let (reply, tools) = (m.id.clone(), m.tools.as_ref().map_or(0, Vec::len));
                if let Some(input) = payload.ok().filter(|_| refused) {
                    self.refused_dones.insert(conv.to_string(), verifying::RefusedDone { reply, tools, input });
                }
            }
        }
    }

    fn handle(&mut self, conv: &str, sid: u64, event: EngineEvent) {
        self.handle_with_failure_tail(conv, sid, event, None);
    }

    fn handle_with_failure_tail(&mut self, conv: &str, sid: u64, event: EngineEvent, failure_tail: Option<Arc<str>>) {
        // What a tool said it loaded is about the tool, whichever process said it.
        if let EngineEvent::StartReport(seen) = event {
            // On this PC Faber hands the tool its own short list: what is missing from it says nothing about an update.
            if self.live.get(conv).is_none_or(|entry| entry.vendor != Vendor::Local) {
                self.note_start(&seen);
            }
            return;
        }
        let current = self.live.get(conv).is_some_and(|entry| entry.sid == sid);
        if let EngineEvent::Background(update) = event {
            let started = matches!(update, crate::background::Update::Start { .. });
            let ended = matches!(update, crate::background::Update::End { .. });
            let owner = self
                .live
                .get(conv)
                .filter(|l| l.sid == sid)
                .map(|l| (l.vendor, l.session.clone()))
                .or_else(|| self.rewind_retired_session(conv, sid))
                .or_else(|| self.background.session(conv, sid));
            let changed = if let Some((vendor, session)) = owner {
                self.background.update(conv, sid, vendor, &session, update, now())
            } else {
                self.background.late_update(Some(conv), sid, &update);
                false
            };
            if changed {
                self.emit_background();
                self.refresh_running();
                if started {
                    self.command_started(conv);
                } else if ended {
                    self.command_ended(conv);
                }
            }
            return;
        }
        let mut command_wait_on_exit = None;
        if matches!(event, EngineEvent::WriterExit { confirmed: true }) {
            let lost_command = self.background.running_for(sid);
            if self.background.exited(conv, sid, now()) {
                self.emit_background();
                if lost_command && !self.closing {
                    match self.live.get(conv) {
                        None => self.command_ended(conv),
                        // Codex can confirm exit before reporting failure. Wait for retirement before sending the next turn.
                        Some(live) if live.sid == sid && live.turn.is_none() && !self.background.running_in(conv) => {
                            command_wait_on_exit = self.command_wait_key(conv);
                        }
                        // A prepared replacement can serve a reply still waiting for the old session's last command.
                        // A Keep going wait may belong to the replacement and is handled by its own timer.
                        Some(live) if live.sid != sid => self.command_wait_ended(conv, false),
                        _ => {}
                    }
                }
            }
        }
        // A replaced session still owns its writers; no other late event may reach the new reply.
        if matches!(event, EngineEvent::Writers { .. } | EngineEvent::WriterExit { .. })
            && (current || self.rewind_tracks_session(conv, sid))
        {
            self.rewind_event(conv, sid, &event, command_wait_on_exit);
            // The last helper agent of a waiting reply ended: it has no command row, so its end is read from the writers.
            if current
                && matches!(event, EngineEvent::Writers { .. })
                && !self.awaited_work(conv)
                && self.waiting_command(conv).is_some_and(|w| w.running())
            {
                self.command_ended(conv);
            }
            self.refresh_running();
            if !current && matches!(event, EngineEvent::WriterExit { confirmed: true }) {
                self.evict_if_unused(conv);
            }
            return;
        }
        if !current {
            return;
        }
        if matches!(event, EngineEvent::Reason(crate::agy::session::BRIDGE_CLOSED)) {
            if let Some(l) = self.live.get_mut(conv).filter(|l| l.vendor == Vendor::Gemini) {
                l.retiring = true;
                if l.turn.is_none()
                    && let Some(l) = self.retire(conv)
                {
                    l.session.close();
                }
            }
            return;
        }
        if self.native_fork_event(conv, &event) {
            return;
        }
        if self.rewind_event(conv, sid, &event, None) {
            self.refresh_running();
            return;
        }
        // What the CLI said at start-up it can do is kept with its process, also when that process was started for a compaction.
        if let EngineEvent::Capabilities(found) = event {
            if let Some(l) = self.live.get_mut(conv) {
                l.capabilities = found;
            }
            return;
        }
        if matches!(event, EngineEvent::OwnTurn) {
            return self.own_turn(conv);
        }
        if let EngineEvent::NativeGoalHoldCleared { session_id, after_rearm } = event {
            if let Some(c) = self.convs.get_mut(conv).filter(|c| {
                c.codex_goal_intent.as_ref().is_some_and(|intent| intent.thread == session_id && (!after_rearm || !intent.hold))
            }) {
                c.codex_goal_intent = None;
                if let Some(live) = self.live.get_mut(conv) {
                    live.codex_goal_held = false;
                }
                self.save(conv);
            }
            return;
        }
        if let EngineEvent::CompactFinished(outcome) = event {
            if self.convs.get(conv).is_some_and(|c| c.compacting) {
                match outcome {
                    crate::events::CompactOutcome::Unconfirmed => self.compaction_unconfirmed(conv),
                    crate::events::CompactOutcome::Applied => self.compaction_ended(conv, true),
                    crate::events::CompactOutcome::Failed => self.compaction_ended(conv, false),
                }
            }
            return;
        }
        let entry = self.live.get(conv).expect("session checked above");
        let (vendor, resumed) = (entry.vendor, entry.resumed);
        let turn_id = entry.turn.clone();
        // An account-wide notice may reach any thread's sink: it is no word from this answer.
        if !matches!(event, EngineEvent::Quota { .. } | EngineEvent::Signals(_)) {
            self.hear(conv, sid);
        }
        // A turn ran on the session: from here on it is the conversation's session for this vendor.
        if !matches!(
            event,
            EngineEvent::Started { .. }
                | EngineEvent::Commands(_)
                | EngineEvent::McpServers(_)
                | EngineEvent::TurnStarted
                | EngineEvent::Quota { .. }
                | EngineEvent::Signals(_)
                | EngineEvent::Context { .. }
                | EngineEvent::ContextParts { .. }
                | EngineEvent::Error { .. }
        ) && let Some(id) = self.live.get_mut(conv).and_then(|l| l.unsaved_session.take())
            && let Some(c) = self.convs.get_mut(conv)
        {
            kits::record_native_kit(c, id.clone(), self.live.get(conv), self.catalog_store.as_ref());
            c.sessions.insert(vendor, id);
            c.tentative.remove(&vendor);
            if vendor == Vendor::Codex {
                c.command_gate = self.live.get(conv).is_some_and(|l| l.permissions == Permissions::Isolated);
            }
            // a draft is saved only once something is sent
            if !c.messages.is_empty() {
                self.save(conv);
            }
        }
        if (event.moves_reply().is_some() || matches!(event, EngineEvent::Done { .. }))
            && let Some(live) = self.live.get_mut(conv).filter(|live| live.digests_pending)
        {
            live.digests_pending = false;
            if let Some(c) = self.convs.get_mut(conv) {
                kits::record_digests(c, live);
            }
            self.save(conv);
        }
        // While the context is compacted only its end matters (`compact.rs`).
        if self.convs.get(conv).is_some_and(|c| c.compacting)
            && (turn_id.is_none() || matches!(event, EngineEvent::Error { fatal: true, .. }))
            && self.compaction_event(conv, vendor, &event)
        {
            return;
        }
        // A completed turn may still report usage while its process closes; it cannot start more work.
        if self.turn(conv).is_some_and(|m| m.status == Some(Status::Done)) {
            match &event {
                EngineEvent::Permission { request_id, .. } => {
                    if let Some(l) = self.live.get(conv) {
                        drop(l.session.answer(request_id, false));
                    }
                    return;
                }
                EngineEvent::TeamCall { id, .. }
                | EngineEvent::HelperCall { id, .. }
                | EngineEvent::ReviewCall { id, .. }
                | EngineEvent::BrowseCall { id, .. }
                | EngineEvent::ConversationCall { id, .. }
                | EngineEvent::VerifyCall { id, .. }
                | EngineEvent::MapCall { id, .. }
                | EngineEvent::FaberCall { id, .. }
                | EngineEvent::ProgressCall { id, .. }
                | EngineEvent::ToolboxCall { id, .. } => {
                    if let Some(l) = self.live.get(conv) {
                        l.session.helper_reply(id, false, "The turn has ended.".into());
                    }
                    return;
                }
                EngineEvent::Text(_) | EngineEvent::Thinking(_) | EngineEvent::Tool { .. } | EngineEvent::ChildWords { .. } => return,
                _ => {}
            }
        }
        if self.convs.get(conv).is_some_and(|c| c.area == Area::Project) {
            if matches!(&event, EngineEvent::Break { .. } | EngineEvent::Tool { parent: None, .. }) {
                self.flush_trailer(conv, true);
                let at = self.turn(conv).map_or(0, |m| m.text.len());
                if let Some(l) = self.live.get_mut(conv) {
                    l.trailer.begin(at);
                }
            } else if matches!(&event, EngineEvent::Settled | EngineEvent::MainIdle | EngineEvent::Done { .. }) {
                self.flush_trailer(conv, !matches!(&event, EngineEvent::Done { ok: false, .. }));
            }
        }
        // What the reply says or does moves it: its age counts from here, and more words after the agent finished mean it was not done.
        if event.moves_reply().is_some()
            && let Some(m) = self.turn(conv)
        {
            m.overload_retry = None;
        }
        if let Some(main) = event.moves_reply()
            && let Some(m) = self.turn(conv)
        {
            m.moved_at = Some(now());
            if main {
                m.finished_at = None;
            }
        }
        match event {
            EngineEvent::McpServers(servers) => {
                self.note_mcp_servers(conv, sid, servers);
                return;
            }
            EngineEvent::Reason(key) => {
                self.agy_reason(vendor, key);
                if let Some(l) = self.live.get_mut(conv) {
                    l.ended = Some(key);
                }
                return;
            }
            EngineEvent::Background(_) | EngineEvent::Capabilities(_) | EngineEvent::StartReport(_) => {
                unreachable!("handled before reply events")
            }
            EngineEvent::Writers { .. } | EngineEvent::WriterExit { .. } | EngineEvent::Cursor { .. } => return,
            EngineEvent::Commands(commands) => {
                if let Some(c) = self.convs.get_mut(conv) {
                    c.commands.insert(vendor, commands.clone());
                }
                self.commands.insert(vendor, commands);
                (self.emit)(AppEvent::Commands { conversation_id: conv.to_string(), vendor });
                return;
            }
            EngineEvent::Context { used, window } => return self.note_context(conv, vendor, used, window),
            EngineEvent::Compacted { after } => return self.note_compacted(conv, vendor, after),
            EngineEvent::ContextParts { parts } => {
                (self.emit)(AppEvent::ContextParts { conversation_id: conv.to_string(), parts });
                return;
            }
            // Codex accepted the turn: if Faber dies now, the next launch resumes this session instead of starting one that never
            // heard of the turn.
            EngineEvent::TurnStarted => {
                if let Some(l) = self.live.get_mut(conv) {
                    l.settled = false;
                }
                if vendor == Vendor::Codex {
                    let planning = self.live.get(conv).is_some_and(|l| l.permissions == Permissions::Plan);
                    if let Some(c) = self.convs.get_mut(conv)
                        && c.codex_plan != planning
                    {
                        c.codex_plan = planning;
                        self.save(conv);
                    }
                }
                let fresh = self.live.get(conv).and_then(|l| l.unsaved_session.clone());
                if let (Some(id), Some(c)) = (fresh, self.convs.get_mut(conv)) {
                    kits::record_native_kit(c, id.clone(), self.live.get(conv), self.catalog_store.as_ref());
                    if c.sessions.get(&vendor) != Some(&id) {
                        c.tentative.insert(vendor, id);
                    }
                    if !c.messages.is_empty() {
                        self.save(conv);
                    }
                }
                return;
            }
            EngineEvent::Started { session_id, model } => {
                // A CLI started while the user typed reports its model before any answer exists; later answers use it too.
                let asked = self.live.get_mut(conv).and_then(|l| {
                    l.running = Some(model.clone());
                    l.model.clone().filter(|asked| !crate::router::same_model(asked, &model))
                });
                if let Some(m) = self.turn(conv) {
                    m.model = Some(model);
                    m.asked_model = asked;
                    m.opening_session = false;
                }
                // Not saved yet: the id becomes resumable with the first sign that a turn ran on it (above).
                if let Some(l) = self.live.get_mut(conv) {
                    l.unsaved_session = Some(session_id);
                }
                // The turn's reply now names its model: the screen hears it now, not with the first word.
                self.refresh_running();
                return self.push(conv, turn_id.as_deref(), true);
            }
            EngineEvent::Break { final_answer } => {
                if final_answer && self.live.get(conv).is_some_and(|l| !l.answer_started) {
                    if let Some(m) = self.turn(conv) {
                        m.activity_end = Some(m.text.encode_utf16().count());
                    }
                    if let Some(l) = self.live.get_mut(conv) {
                        l.answer_started = true;
                    }
                }
                let has_text = self.turn(conv).is_some_and(|m| !m.text.is_empty());
                if let (true, Some(l)) = (has_text, self.live.get_mut(conv)) {
                    l.break_pending = true;
                }
                return;
            }
            // The main thread said all it will say; a tool call still open (a helper in the background) means it is not done.
            EngineEvent::Settled => {
                if let Some(m) = self.turn(conv)
                    && m.tools.iter().flatten().all(|t| t.ok.is_some() || t.parent.is_some())
                {
                    m.finished_at = Some(now());
                }
                if let Some(l) = self.live.get_mut(conv) {
                    l.settled = true;
                }
                self.hand_over_at_step(conv);
            }
            EngineEvent::MainIdle => {
                if let Some(l) = self.live.get_mut(conv) {
                    l.settled = true;
                }
                self.hand_over_at_step(conv);
            }
            EngineEvent::Text(delta) => {
                if !delta.is_empty()
                    && let Some(l) = self.live.get_mut(conv)
                {
                    l.settled = false;
                }
                let visible = if self.convs.get(conv).is_some_and(|c| c.area == Area::Project) {
                    self.live.get_mut(conv).map(|l| l.trailer.feed(&delta)).unwrap_or_default()
                } else {
                    delta
                };
                self.append_stream_text(conv, &visible);
            }
            EngineEvent::Thinking(delta) => {
                if !delta.is_empty()
                    && let Some(l) = self.live.get_mut(conv)
                {
                    l.settled = false;
                }
                if let Some(m) = self.turn(conv)
                    && !delta.is_empty()
                {
                    // A piece of thinking after new words or a new step of the agent's own starts a new place in the thread.
                    let at = m.text.encode_utf16().count();
                    let steps = m.tools.iter().flatten().filter(|t| t.parent.is_none()).count();
                    let thinking = m.thinking.get_or_insert_default();
                    if m.thinking_marks.last().is_none_or(|mark| (mark.at, mark.steps) != (at, steps)) {
                        m.thinking_marks.push(crate::model::ThinkingMark { from: thinking.encode_utf16().count(), at, steps });
                    }
                    thinking.push_str(&delta);
                }
            }
            EngineEvent::Tool { id, name, input, parent } => {
                if name == crate::helper::TOOL && input.get("to").is_some() {
                    return;
                }
                if parent.is_none()
                    && let Some(l) = self.live.get_mut(conv)
                {
                    l.settled = false;
                }
                let final_answer = self.live.get(conv).is_some_and(|l| l.answer_started);
                let change = crate::change::of(&name, &input);
                // The agent's own subagent starts on the model Faber set for its role, which its team row names.
                let runs_on = self
                    .subagents
                    .get(conv)
                    .filter(|(set_for, _)| {
                        parent.is_none()
                            && matches!(name.as_str(), "Agent" | "Task")
                            && Some(*set_for) == self.live.get(conv).map(|l| l.sid)
                    })
                    .and_then(|(_, team)| team.of_call(&input));
                let mut input = input;
                let detail = self.store.transcripts.keep_input(conv, &id, &name, &mut input);
                let mut step = false;
                if let Some(m) = self.turn(conv) {
                    // A subagent works while the agent waits for it, so its tools never move where the answer begins.
                    if !final_answer && parent.is_none() {
                        m.activity_end = Some(m.text.encode_utf16().count());
                    }
                    let mut tool = ToolUse {
                        id: id.clone(),
                        name,
                        input,
                        parent,
                        told: vec![],
                        runs_on,
                        words: vec![],
                        detail,
                        started: Some(now()),
                        ..Default::default()
                    };
                    if tool.parent.is_none() {
                        tool.at = Some(m.text.encode_utf16().count());
                    }
                    if matches!(tool.name.as_str(), "Agent" | "Task" | "Helper") {
                        tool.transcript = Some(crate::model::Transcript { pages: 0, failed: false });
                    }
                    tool.check = crate::nudge::is_check(&tool);
                    tool.change = change;
                    step = tool.parent.is_none() && !crate::model::runs_in_background(&tool);
                    m.tools.get_or_insert_default().push(tool);
                }
                if let Some(l) = self.live.get_mut(conv).filter(|l| step && !l.open_tools.contains(&id)) {
                    l.open_tools.push(id.clone());
                }
                self.watch_started(conv, &id);
                if let Some(parent) = self
                    .convs
                    .get(conv)
                    .and_then(|c| c.messages.iter().rev().flat_map(|m| m.tools.iter().flatten()).find(|t| t.id == id))
                    .and_then(|t| t.parent.clone())
                {
                    self.keep_child_event(conv, &parent, crate::transcript::TranscriptKind::Tool, Some(&id), "");
                }
            }
            // A subagent's own words go where its steps go (this turn's message, and nothing once the turn is done), onto its call,
            // after the steps it has run so far. A call from an earlier turn keeps none: its later steps are not shown with it either.
            EngineEvent::ChildWords { parent, text } => {
                self.keep_child_event(conv, &parent, crate::transcript::TranscriptKind::Text, None, &text);
                if let Some(tools) = self.turn(conv).and_then(|m| m.tools.as_mut()) {
                    let at = tools.iter().filter(|t| t.parent.as_deref() == Some(parent.as_str())).count();
                    if let Some(call) = tools.iter_mut().find(|t| t.id == parent) {
                        call.add_words(at, &text);
                    }
                }
            }
            EngineEvent::ToolDetached { id } => {
                if let Some(live) = self.live.get_mut(conv) {
                    live.open_tools.retain(|open| *open != id);
                }
                self.start_team_timers(conv);
                self.hand_over_at_step(conv);
            }
            EngineEvent::ToolResult(crate::events::ToolResult { id, ok, declined, exit_code, text, parts }) => {
                if self.helper_call_released(conv, &id) {
                    if let Some(live) = self.live.get_mut(conv) {
                        live.open_tools.retain(|open| *open != id);
                    }
                    self.start_team_timers(conv);
                    return self.hand_over_at_step(conv);
                }
                let (background, private_read) = self.tool_of(conv, &id).map_or((false, false), |tool| {
                    (
                        !declined && crate::model::runs_in_background(tool),
                        tool.name == crate::sibling::TOOL
                            && tool.input["action"].as_str().is_some_and(|action| action.trim() == "command_results"),
                    )
                });
                // The selected output was delivered to the caller. Its echo need not enter the saved work log.
                let text = if private_read && ok { String::new() } else { text };
                let parts = if private_read && ok { Vec::new() } else { parts };
                if let Some((tool, owner)) = self.child_tool(conv, &id) {
                    // Long connector failures reach the masker, but their raw helper journal keeps its previous preview.
                    let end = if !ok && tool.name == "mcpToolCall" {
                        text.char_indices().nth(TOOL_OUTPUT_CHARS).map_or(text.len(), |(at, _)| at)
                    } else {
                        text.len()
                    };
                    self.keep_child_event(conv, &owner, crate::transcript::TranscriptKind::Result, Some(&id), &text[..end]);
                }
                if let Some(l) = self.live.get_mut(conv) {
                    l.open_tools.retain(|open| *open != id);
                }
                self.start_team_timers(conv);
                let current = self.live.get(conv).and_then(|l| l.turn.clone());
                // A helper sent to the background answers its call as soon as it starts; its end comes as `HelperDone`.
                if background {
                    return self.hand_over_at_step(conv);
                }
                let keep_failure_tail = !ok && !declined && self.convs.get(conv).is_some_and(|c| c.area == Area::Project && !c.temporary);
                let parts = self.keep_parts(conv, &id, parts);
                let mut edited = false;
                let root = self.live.get(conv).map(|l| l.cwd.to_string_lossy().into_owned()).unwrap_or_default();
                if let Some(m) = self.convs.get_mut(conv).and_then(|c| message_with_tool(&mut c.messages, current.as_deref(), &id)) {
                    let tool = m.tools.as_mut().unwrap().iter_mut().find(|t| t.id == id).unwrap();
                    edited = ok && !declined && !tool.interrupted && tool.ok.is_none() && browse::is_file_edit(&tool.name);
                    tool.ok = Some(ok);
                    tool.ended = Some(now());
                    tool.declined = declined;
                    tool.made = if declined { None } else { crate::proof::made(tool, &root) };
                    tool.exit_code = if declined { None } else { exit_code.or(tool.exit_code) };
                    tool.failure_tail = failure_tail.filter(|_| keep_failure_tail && !tool.interrupted);
                    tool.output = Some(text.chars().take(TOOL_OUTPUT_CHARS).collect());
                    tool.parts = parts;
                    let committed = ok
                        && !declined
                        && crate::nudge::command(tool).is_some_and(|c| crate::follow::committed(c, tool.output.as_deref().unwrap_or("")));
                    m.commits.retain(|saved| saved != &id);
                    if committed {
                        m.commits.push(id.clone());
                    }
                }
                if edited
                    && let Some(browser) = &self.browser
                    && let Some(copy) = self
                        .convs
                        .get(conv)
                        .filter(|c| c.area == Area::Project && !c.temporary && !c.stopped && c.archived_at.is_none())
                        .and_then(|c| c.copy.as_ref())
                    && let Some(tool) = self
                        .convs
                        .get(conv)
                        .and_then(|c| c.messages.iter().rev().flat_map(|m| m.tools.iter().flatten()).find(|t| t.id == id))
                    && browse::edit_in_copy(copy, tool)
                {
                    browser.project_edited(conv);
                }
                let root = self.live.get(conv).and_then(|live| live.visual_root.clone());
                if let (Some(root), Some(conversation)) = (root, self.convs.get_mut(conv)) {
                    crate::visual::capture(&mut conversation.messages, &root, &id);
                }
                self.settle_facts(conv, &id);
                self.watch_ended(conv, &id);
                self.pr_seen(conv, &id, &text);
                self.hand_over_at_step(conv);
            }
            EngineEvent::App { id, server, tool, uri, result } => {
                self.keep_app(
                    conv,
                    &id,
                    AppRef { server, tool, uri, result: None, ran: Vec::new(), config: None },
                    result.map(|result| *result),
                );
            }
            EngineEvent::HelperDone { id, ok, text } => {
                self.keep_child_event(conv, &id, crate::transcript::TranscriptKind::Result, Some(&id), &text);
                // A helper that ran with its call is already settled by the call's own result, its full report included.
                if let Some(tool) = self.tool_of(conv, &id).filter(|t| t.ok.is_none()) {
                    tool.ok = Some(ok);
                    tool.ended = Some(now());
                    tool.output = Some(text.chars().take(TOOL_OUTPUT_CHARS).collect());
                }
                self.settle_facts(conv, &id);
                self.watch_ended(conv, &id);
            }
            EngineEvent::TeamCall { id, .. } => {
                if let Some(l) = self.live.get(conv) {
                    l.session.helper_reply(&id, false, "Team is available only to helpers.".into());
                }
            }
            EngineEvent::HelperCall { id, input } => return self.start_helper(conv, id, input),
            EngineEvent::ReviewCall { id, input } => return self.start_review(conv, id, input),
            EngineEvent::BrowseCall { id, input } => return self.browse(conv, id, input),
            EngineEvent::ConversationCall { id, input } => return self.conversation_call(conv, id, input),
            EngineEvent::VerifyCall { id, input } => return self.verify_call(conv, id, input),
            EngineEvent::MapCall { id, input } => return self.map_call(conv, id, input),
            EngineEvent::FaberCall { id, input } => return self.faber_call(conv, id, input),
            EngineEvent::ProgressCall { id, tool, input } => return self.progress_call(conv, id, tool, input),
            EngineEvent::ToolboxCall { id, tool, input } => return self.toolbox_call(conv, id, tool, input),
            EngineEvent::Native { vendor, kind, call, payload } => {
                return self.note_native(conv, turn_id.as_deref(), vendor, &kind, call.as_deref(), payload);
            }
            EngineEvent::PermissionWithdrawn { request_id } => {
                // A helper left at work asks on the reply that started it, which may not be the newest.
                let Some(c) = self.convs.get_mut(conv) else { return };
                let asked = |m: &Message| m.permissions.iter().flatten().any(|card| card.request_id == request_id);
                let Some(m) = c.messages.find_mut(asked) else { return };
                let cards = m.permissions.as_mut().expect("the card was just found");
                cards.retain(|card| card.request_id != request_id);
                if cards.is_empty() {
                    m.permissions = None;
                }
                let owner = m.id.clone();
                self.weigh(conv);
                if turn_id.as_ref() == Some(&owner) {
                    return self.push(conv, turn_id.as_deref(), true);
                }
                self.save(conv);
                return self.emit_message(conv, &owner);
            }
            EngineEvent::Permission { request_id, tool, mut input } => {
                // `bigger` marks the card of `offer_bigger`, which only Faber makes: a CLI's request never carries it.
                if let Some(fields) = input.as_object_mut() {
                    fields.remove("bigger");
                    fields.remove("planBoundary");
                    // Only Faber says a plan is already on screen: a CLI's word would hide its own plan from the person.
                    fields.remove("shown");
                }
                // The install card is Faber's own: a CLI's request under its name is never shown, so no CLI can dress a card as ours.
                if crate::toolbox::is_self_change(&tool) {
                    if let Some(l) = self.live.get(conv) {
                        drop(l.session.answer(&request_id, false));
                    }
                    return;
                }
                if self.turn(conv).is_none_or(|m| m.status != Some(Status::Streaming)) {
                    if let Some(l) = self.live.get(conv) {
                        drop(l.session.answer(&request_id, false));
                    }
                    return;
                }
                let plan_card = tool == "ExitPlanMode";
                if plan_card {
                    if !input.is_object() {
                        input = serde_json::json!({});
                    }
                    // A plan's approval is always the person's, even in Full access or with a remembered grant.
                    let mut settings = self.store.settings();
                    let current = self.live.get(conv).map_or_else(|| self.access(conv), |l| l.permissions);
                    // A conversation with its own level keeps its own history; the others keep the default's.
                    let own = self.convs.get(conv).is_some_and(|c| c.access.is_some());
                    let saved = if own {
                        self.convs.get_mut(conv).and_then(|c| c.access.as_mut()?.before_plan.take())
                    } else {
                        settings.before_plan.take()
                    };
                    let before = saved.filter(|m| !matches!(m, Permissions::Plan | Permissions::Isolated));
                    let mode = if current == Permissions::Plan { before.unwrap_or(Permissions::Ask) } else { current };
                    // Consume the saved choice only once; agent-entered Plan always uses the session's current mode.
                    if saved.is_some() {
                        if own {
                            self.save(conv);
                        } else {
                            let _ = self.store.save_settings(&settings);
                        }
                    }
                    input["mode"] = serde_json::to_value(mode).unwrap_or_default();
                    input["modeRevision"] = serde_json::to_value(self.mode_revision(conv)).unwrap_or_default();
                    // A plan the reply already shows stays on the card only for the person to edit.
                    if input["plan"].as_str().is_some_and(|plan| {
                        !plan.is_empty() && self.convs.get(conv).and_then(|c| c.messages.last()).is_some_and(|m| m.text.contains(plan))
                    }) {
                        input["shown"] = true.into();
                    }
                    if vendor == Vendor::Codex {
                        if !self.live.get(conv).is_some_and(|l| l.permissions == Permissions::Plan) {
                            return;
                        }
                        if let Some(c) = self.convs.get_mut(conv) {
                            c.codex_plan = true;
                        }
                    }
                }
                // A request that touches a credential folder is refused in both modes, with no card (best effort for a command
                // line: see `touches_credentials`). Full access never shows a card. The answer is decided here, under the lock
                // that also saves the mode, so a request that was already on its way when the person switched to Ask finds the
                // session gone (and is never accepted).
                // A question the agent asks the person is always a card, in every mode: only the person can answer it.
                let question = tool == "AskUserQuestion" || plan_card;
                let cwd = self.convs.get(conv).and_then(|c| self.cwd_of(c).ok());
                // A Codex card carries its explanation beside the action; only the action decides a refusal.
                let guarded = if matches!(tool.as_str(), "command" | "fileChange") {
                    [&input["command"], &input["changes"]].into_iter().find(|v| !v.is_null()).unwrap_or(&input)
                } else {
                    &input
                };
                // Full access keeps one refusal (R564): the AI tools' own sign-in files and Faber's approval records.
                let full = self.live.get(conv).is_some_and(|l| l.permissions == Permissions::FullAccess);
                let var = |name: &str| std::env::var(name).ok();
                let place = cwd.as_deref().and_then(Path::to_str);
                let refused = if full {
                    // A command that names its own working folder runs there (read from the conversation's when relative).
                    let own = input["cwd"].as_str().map(|own| cwd.as_deref().map_or_else(|| PathBuf::from(own), |base| base.join(own)));
                    crate::permissions::touches_sign_in(guarded, place, &var)
                        || own
                            .as_deref()
                            .and_then(Path::to_str)
                            .is_some_and(|own| crate::permissions::touches_sign_in(guarded, Some(own), &var))
                } else {
                    crate::permissions::touches_credentials(guarded, place, &var)
                };
                if let Some(l) = self.live.get(conv)
                    && !question
                    && refused
                {
                    drop(l.session.answer(&request_id, false));
                    return;
                }
                if !question && self.hold_plan_boundary(conv, &request_id, &tool, &input) {
                    return;
                }
                let publish_approval = self.publication_requires_approval(conv, &tool, &input);
                if publish_approval {
                    input["projectPublishApproval"] = true.into();
                }
                // A server's own yes or no is a question to the person; only Codex's approval of a tool call is not.
                let asks = tool.ends_with(crate::events::FORM_TOOL) && input[crate::events::TOOL_CALL].is_null();
                if !question && !asks && full && !publish_approval {
                    // Full access is full (R564): what bypass mode still holds back (protected paths, a delete it finds risky,
                    // the person's own ask rules) is answered yes at once, on every CLI. Refusing it left the work undone behind
                    // a note with nothing to allow (five times in the owner's projects up to 2026-11-04).
                    return self.auto_answer(conv, vec![Permission { request_id, tool, input, asked_at: None, epoch: None }]);
                }
                // Plan never takes a remembered grant: nothing may change under it without a card.
                let plan = self.live.get(conv).is_some_and(|l| l.permissions == Permissions::Plan);
                // Codex asks again before it repeats, without its sandbox, a command the sandbox stopped: no grant answers that.
                // Nor a grant of more permissions or a server's own question.
                let each = answer::asked_every_time(&tool, &input) || self.risky_on_this_pc(conv, &tool, &input);
                let allowed = !question && !plan && !publish_approval && !each && self.grant_stands(conv, &tool);
                if allowed {
                    return self.auto_answer(conv, vec![Permission { request_id, tool, input, asked_at: None, epoch: None }]);
                }
                let epoch = self.grants_epoch(conv);
                if let Some(m) = self.turn(conv) {
                    m.permissions.get_or_insert_default().push(Permission { request_id, tool, input, asked_at: Some(now()), epoch });
                }
                let _ = self.flush_transcript(conv);
                self.weigh(conv);
                return self.push(conv, turn_id.as_deref(), true);
            }
            EngineEvent::CacheWarm { secs, started_ms } => {
                // The lifetime counts from the start of the request, not from the result: a long answer has used part of it.
                if let (Some(m), Some(started)) = (self.turn(conv), started_ms) {
                    m.cache_warm_until = Some(started.saturating_add(secs.saturating_mul(1000)).saturating_sub(WARM_MARGIN_MS));
                }
            }
            EngineEvent::Parked { tool_use_id, tool, input } => self.park(conv, tool_use_id, tool, input),
            EngineEvent::Injected { tag: Some(ref tag) } | EngineEvent::SteerFailed { ref tag } if tag.starts_with("team:") => {}
            EngineEvent::Injected { tag } => return self.taken_in(conv, tag),
            // Handled before the turn is read (`own_turn`).
            EngineEvent::OwnTurn | EngineEvent::NativeGoalHoldCleared { .. } | EngineEvent::CompactFinished(_) => {}
            EngineEvent::SteerFailed { tag } => return self.steer_failed(conv, &tag),
            EngineEvent::Quota { window, used, resets_at } => return self.note_quota(vendor, &window, used, resets_at),
            EngineEvent::Signals(s) => return self.apply_signals(vendor, s),
            EngineEvent::Done {
                ok,
                cost_total_usd,
                input_tokens,
                output_tokens,
                cache_read_tokens,
                cache_write_tokens,
                cache_write_1h_tokens,
                incomplete,
                reason,
            } => {
                // The CLI prices a model it does not know; the one on this PC charges nothing.
                let cost_total_usd = if vendor == Vendor::Local { Some(0.0) } else { cost_total_usd };
                // A turn explicitly completed before interruption (plan approval) stays Done while its counters arrive.
                let ended = self.turn(conv).is_some_and(|m| m.status == Some(Status::Done));
                let ok = ok || ended;
                // A turn that did not end well says why, in plain words, unless the person stopped it, the plan's limit answers
                // it (recovery), or the CLI only said it was interrupted.
                let why = self.live.get_mut(conv).and_then(|l| l.ended.take());
                let by_person = self.convs.get(conv).is_some_and(|c| c.stopped);
                let why = why.filter(|key| {
                    !ok && !by_person && !recovery::plan_limit(&reason) && !matches!(*key, "reason.interrupted" | "reason.complete")
                });
                // Claude reports a conversation total; Codex has already priced this turn's individual requests.
                let session = self.convs.get(conv).and_then(|c| c.sessions.get(&vendor)).cloned().unwrap_or_default();
                let area = self.convs.get(conv).map_or(Area::Chat, |c| c.area);
                let fresh = self.live.get(conv).is_some_and(|l| !l.resumed);
                let first = self.live.get_mut(conv).is_some_and(|l| !std::mem::replace(&mut l.served, true));
                let before = self.convs.get(conv).and_then(|c| c.cost_base.get(&vendor));
                let settled = if vendor == Vendor::Codex {
                    usage::Settled { cost: cost_total_usd.filter(|cost| cost.is_finite() && *cost >= 0.0), base: None }
                } else {
                    usage::settle(before, &session, fresh, cost_total_usd)
                };
                if let (Some(base), Some(c)) = (settled.base, self.convs.get_mut(conv)) {
                    c.cost_base.insert(vendor, base);
                }
                let model = self.live.get(conv).and_then(|l| l.running.as_deref().or(l.model.as_deref())).unwrap_or_default();
                let native = settled.cost;
                let cost = native.or_else(|| {
                    usage::api_price_for_prompt(
                        model,
                        input_tokens,
                        output_tokens,
                        cache_read_tokens,
                        cache_write_tokens,
                        cache_write_1h_tokens,
                        if vendor == Vendor::Codex { 0 } else { input_tokens },
                    )
                });
                // A first turn after a resume starts from whatever the CLI's cache still holds, which is what an idle close or a
                // change of effort costs; it is logged (resumed) where a fresh process's first turn, always cold, is not.
                let resumed = first && self.live.get(conv).is_some_and(|l| l.resumed);
                if usage::worth_logging(input_tokens, cache_read_tokens, first && !resumed) {
                    let effort = self.live.get(conv).map(|l| l.effort.as_str());
                    self.store.log_cache_health(&serde_json::json!({
                        "at": now(), "conv": conv, "vendor": vendor.name(), "model": model, "effort": effort, "input": input_tokens,
                        "read": cache_read_tokens, "written": cache_write_tokens, "written1h": cache_write_1h_tokens,
                        "share": usage::cache_share(input_tokens, cache_read_tokens).map(|s| (s * 1000.0).round() / 1000.0),
                        "resumed": resumed,
                    }));
                }
                // A reply Faber cut for its silence says so only if it really ended stopped: one that finished in the grace is fine.
                let silent = !ok && self.silenced(conv);
                self.unwatch(conv);
                let missing = cost.is_none() || ((native.is_none() || vendor == Vendor::Codex) && incomplete);
                self.note_turn(conv, cost, missing);
                let can_run = crate::route::candidates(&self.vendors(), &self.codex_models);
                let model_bar_offered = self.convs.get(conv).is_some_and(|c| {
                    c.messages
                        .iter()
                        .any(|m| Some(&m.id) != turn_id.as_ref() && m.nudge.as_ref().is_some_and(|n| n.reason == "nudge.modelBar"))
                });
                // The answer before this one, if it offered the self-check: one still unchecked then offers the stronger rung.
                let check_asked = self.convs.get(conv).is_some_and(|c| {
                    c.messages
                        .iter()
                        .rev()
                        .find(|m| m.role == Role::Assistant && Some(&m.id) != turn_id.as_ref())
                        .is_some_and(|m| m.self_check)
                });
                let before = nudge::Before { self_check: check_asked, model_bar: model_bar_offered };
                let checks = !self.bench.off(BenchPart::Checks);
                let offers = self.automatic(crate::automations::Automation::Offers);
                let mut looked = None;
                let mut offered = None;
                if let Some(m) = self.turn(conv) {
                    m.status = Some(if ok { Status::Done } else { Status::Stopped });
                    // The silence cut says its own key; any other ending says what the CLI reported.
                    if silent {
                        m.error = Some(silence::KEY.into());
                    } else if let Some(key) = why {
                        m.error = Some(key.into());
                    }
                    m.took = ok.then(|| now().saturating_sub(m.at));
                    // Only a turn that ended well is done: a failed one may still be waited on or moved, and works again then.
                    if ok {
                        m.finished_at.get_or_insert_with(now);
                    } else {
                        m.finished_at = None;
                    }
                    m.cost_usd = cost.map(|cost| m.cost_usd.unwrap_or(0.0) + cost).or(m.cost_usd);
                    m.input_tokens = Some(m.input_tokens.unwrap_or(0).saturating_add(input_tokens));
                    m.output_tokens = Some(m.output_tokens.unwrap_or(0).saturating_add(output_tokens));
                    m.cache_read_tokens = Some(m.cache_read_tokens.unwrap_or(0).saturating_add(cache_read_tokens));
                    m.cache_write_tokens = Some(m.cache_write_tokens.unwrap_or(0).saturating_add(cache_write_tokens));
                    m.cache_write_1h_tokens = Some(m.cache_write_1h_tokens.unwrap_or(0).saturating_add(cache_write_1h_tokens));
                    m.incomplete = (incomplete || m.incomplete.unwrap_or(false)).then_some(true);
                    if ok && let Some(waiting) = m.permissions.as_mut() {
                        waiting
                            .retain(|p| p.tool == project_guard::CHILD_PROPOSAL || (vendor == Vendor::Codex && p.tool == "ExitPlanMode"));
                    }
                    if !ok || (vendor != Vendor::Codex && m.permissions.as_ref().is_some_and(Vec::is_empty)) {
                        m.permissions = None;
                    }
                    (m.nudge, m.self_check) = match nudge::of(m, area, &can_run, before).filter(|_| offers) {
                        Some(nudge::Offer::Rung(rung)) => (Some(rung), false),
                        Some(nudge::Offer::SelfCheck) if checks => (None, true),
                        Some(nudge::Offer::SelfCheck) => (None, false),
                        None => (None, false),
                    };
                    m.look = crate::look::of(m).filter(|_| offers);
                    looked = ok.then(|| m.id.clone());
                    offered = m.look.as_ref().map(|l| l.reason.clone());
                }
                // A turn with no known cost adds 0 to the job's spend, so economy mode comes late rather than wrongly.
                self.add_spend(conv, cost);
                // In a goal's fix, a turn that used tokens but has no price (a model missing from the table) is not free: the
                // day's money is unknown after it, so it counts as the whole cap (`goals.rs`).
                if cost.is_none()
                    && input_tokens + output_tokens > 0
                    && let Some(project) = self.convs.get(conv).and_then(|c| c.goal_fix.clone())
                {
                    self.goal_spent(&project, crate::project::goals::DAILY_CAP_USD);
                }
                self.check_estimate(conv);
                if let Some(sign) = offered {
                    self.count_look("offered", &sign, area);
                }
                if !ok && !by_person && self.retry_overload(conv, why) {
                    return;
                }
                // An update leaves a running process on the old version: the next message starts the updated program.
                if why == Some(crate::failure::Failure::CliTooOld.key())
                    && let Some(l) = self.retire(conv)
                {
                    l.session.close();
                }
                if let Some(reply) = looked {
                    self.look_around(conv, &reply);
                }
                // A limit hit again after a move goes to recovery when keep going is on, which moves again (up to `MAX_MOVES`).
                let unattended = self.convs.get(conv).is_some_and(|c| c.keep_going.is_some());
                if !ok && self.transfers.get(conv).is_some_and(|t| t.moving) && !(unattended && recovery::plan_limit(&reason)) {
                    self.stop_helpers(conv, true);
                    if let Some(reply) = turn_id {
                        self.move_failed(conv, &reply);
                    }
                    return;
                }
                if !ok && recovery::plan_limit(&reason) {
                    self.note_limit(vendor, &reason);
                    self.stop_helpers(conv, true);
                    if let Some(l) = self.retire(conv) {
                        l.session.close();
                    }
                    if let Err(e) = self.recover(conv, false)
                        && let Some(reply) = turn_id
                    {
                        self.fail_reply(conv, &reply, e);
                    }
                    return;
                }
                if (ended || vendor == Vendor::Gemini && self.live.get(conv).is_some_and(|l| l.retiring))
                    && let Some(l) = self.retire(conv)
                {
                    l.session.close();
                }
                self.finish(conv, turn_id);
                return;
            }
            EngineEvent::Error { message, fatal } => {
                // A start refusal describes this request only. The server's text is diagnostic, not an account or resume signal.
                let rejected = fatal && vendor == Vendor::Codex && message.starts_with(crate::codex::TURN_START_FAILURE);
                // A message handed to a dead shared service may already be in its history. Keep it for a deliberate send.
                let hold_queue = fatal
                    && message == crate::codex::SHARED_SERVICE_STOPPED
                    && self.convs.get(conv).is_some_and(|c| c.queued.iter().any(|q| q.sending));
                // A completed turn's closing process may fail instead of reporting final counters. Work already queued
                // after that turn still goes through the normal path; missing counters are never presented as zero use.
                if fatal && !hold_queue && self.turn(conv).is_some_and(|m| m.status == Some(Status::Done)) {
                    self.note_turn(conv, None, true);
                    if let Some(m) = self.turn(conv) {
                        m.incomplete = Some(true);
                    }
                    if let Some(l) = self.retire(conv) {
                        l.session.close();
                    }
                    return self.finish(conv, turn_id);
                }
                // The process Faber cut for its silence says why, not that the interrupt timed out (`silence.rs`).
                let mut message = if hold_queue {
                    silence::SHARED_DELIVERY_UNKNOWN.into()
                } else if fatal && self.silenced(conv) {
                    silence::said(&message).to_string()
                } else {
                    message
                };
                if fatal && vendor == Vendor::Codex && message == crate::codex::IDLE_RESUME_UNCONFIRMED {
                    let can_resend = resumed
                        && self.transfers.get(conv).is_some_and(|transfer| Some(transfer.reply.as_str()) == turn_id.as_deref())
                        && !self.reply_has_work(conv, turn_id.as_deref());
                    if can_resend && let Some(c) = self.convs.get_mut(conv).filter(|c| !c.stopped && !c.tentative.contains_key(&vendor)) {
                        // This request was still waiting for admission. The saved transcript can open a fresh thread once.
                        c.forget_session(vendor);
                        if self.rerun_fresh(conv, turn_id.as_deref()) {
                            return;
                        }
                    }
                    message = "reason.codexThreadOpenTimeout".into();
                }
                // The CLI no longer has the session this launch resumed (a warm-up that never ran a turn, or a cleaned-up history).
                if fatal && !rejected && resumed && recovery::session_lost(&message) {
                    // Only a session that never took a turn may be replaced silently: not one whose turn was accepted, and not
                    // a reply that already holds work (partial text, tool actions, a retry after the quota ran out).
                    let silent = !self.convs.get(conv).is_some_and(|c| c.tentative.contains_key(&vendor))
                        && !self.reply_has_work(conv, turn_id.as_deref())
                        && !self.said_on(conv, vendor, turn_id.as_deref());
                    if let Some(c) = self.convs.get_mut(conv) {
                        c.forget_session(vendor);
                    }
                    // A new session with the same settings runs this turn once; a fresh launch is never `resumed`, so it cannot loop.
                    if silent && self.rerun_fresh(conv, turn_id.as_deref()) {
                        return;
                    }
                    // Turns did run there: say so, and let the next message start a session that is given the visible history.
                    message = "error.sessionLost".into();
                }
                // A CLI that refuses a flag Faber passed (it was changed under a running Faber): forget the newer flags at once, so the
                // next launch is the old one, and read the new help.
                if fatal && !rejected && recovery::flag_rejected(&message) && self.claude_flags != Default::default() {
                    self.claude_flags = Default::default();
                    self.claude_fork = false;
                    self.probe_claude_flags();
                }
                let limited = (fatal && !rejected && recovery::plan_limit(&message)).then(|| message.clone());
                // Killed for not answering the person's own Stop: it stopped, as asked.
                let ended = fatal && message == "error.cli.interruptTimeout";
                let stopped = (rejected || ended || agy::interrupted(vendor, &message)) && self.convs.get(conv).is_some_and(|c| c.stopped);
                if let Some(m) = self.turn(conv) {
                    m.error = (!stopped).then_some(message);
                    if fatal {
                        m.status = Some(if stopped { Status::Stopped } else { Status::Error });
                        m.permissions = None;
                    }
                }
                if fatal {
                    if hold_queue && let Some(reply) = &turn_id {
                        self.halt(conv, reply, silence::KEEP_GOING_DELIVERY_UNKNOWN);
                    }
                    self.unwatch(conv);
                    self.note_turn(conv, None, true);
                    self.stop_helpers(conv, true);
                    if let Some(l) = self.retire(conv) {
                        l.session.close();
                    }
                    // What was handed to the turn and never taken in died with the process: it waits in the queue again.
                    if let Some(c) = self.convs.get_mut(conv).filter(|c| c.queued.iter().any(|q| q.sending)) {
                        c.queued.iter_mut().for_each(|q| q.sending = false);
                        self.emit_queue(conv);
                    }
                    let unattended = self.convs.get(conv).is_some_and(|c| c.keep_going.is_some());
                    if self.transfers.get(conv).is_some_and(|t| t.moving) && !(unattended && limited.is_some()) {
                        if let Some(reply) = turn_id {
                            self.move_failed(conv, &reply);
                        }
                        return;
                    }
                    if let Some(words) = limited {
                        self.note_limit(vendor, &words);
                        if let Err(e) = self.recover(conv, false)
                            && let Some(reply) = turn_id
                        {
                            self.fail_reply(conv, &reply, e);
                        }
                        return;
                    }
                    return self.finish(conv, turn_id);
                }
            }
        }
        self.push(conv, turn_id.as_deref(), false);
    }

    fn finish(&mut self, conv: &str, turn_id: Option<String>) {
        self.computer_end_turn(conv);
        if let Some(sid) = self.live.get(conv).map(|l| l.sid)
            && self.background.end_turn(conv, sid)
        {
            self.emit_background();
        }
        self.unwatch(conv);
        let finished = self
            .convs
            .get(conv)
            .and_then(|c| c.messages.iter().find(|m| Some(&m.id) == turn_id.as_ref()))
            .is_some_and(|m| m.status == Some(Status::Done));
        let helper_return = self.convs.get(conv).is_some_and(|c| {
            !c.stopped
                && c.queued.iter().any(|q| q.id.starts_with("helper-report-"))
                && c.messages
                    .iter()
                    .find(|m| Some(&m.id) == turn_id.as_ref())
                    .is_some_and(|m| m.status == Some(Status::Stopped) && m.error.is_none())
        });
        // A completed wrapper or delivery fallback keeps its actual workers until their own reports arrive.
        if (!finished && !helper_return) || self.closing {
            self.stop_helpers(conv, true);
        } else {
            self.finish_helper_calls(conv);
        }
        // Claude Code takes a line handed to its turn at the turn's next step; one still unread when the turn ends is the next
        // turn by itself, after a stop too (fixture `steer-stopped`). The conversation stays busy until that turn takes it in, so
        // nothing starts before it: not the queue or Keep going, and a plan limit there still continues it. The
        // reply is read for keep going now (its stop line leaves it, a stop is said on it); if the line fails after all, the turn
        // ends from that reading (`steer_failed`).
        if self.live.get(conv).is_some_and(|l| l.vendor.driver() == Vendor::Claude && !l.steering.is_empty()) {
            let read = self.keep_going_ended(conv, turn_id.as_deref());
            if let Some(l) = self.live.get_mut(conv) {
                l.held = Some(read);
            }
            if let Some(c) = self.convs.get_mut(conv) {
                c.updated_at = now();
            }
            self.save(conv);
            self.save_ledger(false);
            self.push(conv, turn_id.as_deref(), true);
            self.list_changed();
            return;
        }
        self.end_turn(conv, turn_id, None);
    }

    /// The rest of a turn's end, with the keep-going reading `finish` already made when it held the turn.
    fn end_turn(&mut self, conv: &str, turn_id: Option<String>, read: Option<Option<String>>) {
        if let Some(m) = self.convs.get_mut(conv).and_then(|c| c.messages.find_mut(|m| Some(&m.id) == turn_id.as_ref())) {
            m.overload_retry = None;
        }
        if let Some(l) = self.live.get_mut(conv) {
            l.overload_wait = None;
            l.overload_retries = 0;
        }
        self.transfers.remove(conv);
        self.installs.remove(conv);
        self.settings_changes.remove(conv);
        self.revoke_replacement(conv);
        self.bigger.remove(conv);
        if let Some(l) = self.live.get_mut(conv) {
            l.held = None;
            l.visual_root = None;
            // Whatever was handed to the turn and not taken in stays in the queue, and goes out like the rest of it.
            l.steering.clear();
        }
        // A note about a compaction that the turn never took in is not worth a turn of its own: the next message carries it.
        let dropped = self.convs.get_mut(conv).is_some_and(|c| {
            let before = c.queued.len();
            c.queued.retain(|q| q.wake.as_ref().is_none_or(|w| w.why != "wake.recalled"));
            c.queued.len() != before
        });
        if dropped {
            self.repins.insert(conv.to_string());
        }
        let mut unsent = false;
        if let Some(c) = self.convs.get_mut(conv) {
            unsent = c.queued.iter().any(|q| q.sending);
            c.queued.iter_mut().for_each(|q| q.sending = false);
        }
        let workspace = self.workspace_of(conv);
        if self.convs.get(conv).is_some_and(|c| c.area == Area::Chat && c.working_folder.is_none()) {
            crate::permissions::clean_tmp(&workspace);
        }
        let completed_ok = if let Some(c) = self.convs.get_mut(conv) {
            if let Some(m) = turn_id.as_ref().and_then(|id| c.messages.find_mut(|m| &m.id == id))
                && c.area == Area::Chat
            {
                let files = new_files(&workspace, m.at);
                if !files.is_empty() {
                    m.files = Some(files);
                }
            }
            c.updated_at = now();
            turn_id.as_ref().and_then(|id| c.messages.iter().find(|m| &m.id == id)).is_some_and(|m| m.status == Some(Status::Done))
        } else {
            return;
        };
        // A turn that delivered ends a stuck run, whether or not Keep going sends another.
        self.clear_dry_delivery(conv);
        // A turn that failed or was stopped cancels its own request, but cannot cancel a compaction
        // already started by a previous turn.
        if !completed_ok && !self.convs.get(conv).is_some_and(|c| c.compacting) {
            self.compacts.remove(conv);
        }
        let approving = self
            .convs
            .get(conv)
            .and_then(|c| c.messages.last())
            .is_some_and(|m| m.permissions.iter().flatten().any(|p| p.tool == "ExitPlanMode"));
        let named = !approving && read.is_none() && self.start_named_checks(conv, turn_id.as_deref());
        if named || (!approving && read.is_none() && self.start_done_gate(conv, turn_id.as_deref())) {
            if let Some(l) = self.live.get_mut(conv) {
                l.turn = None;
            }
            self.save(conv);
            self.save_ledger(false);
            self.push(conv, turn_id.as_deref(), true);
            self.title_after_answer(conv, completed_ok);
            self.list_changed();
            self.refresh_running();
            if unsent {
                self.emit_queue(conv);
            }
            // The conclusion is weighed again in this session once its checks ended (`finish_named_checks`).
            if !named
                && self.live.get(conv).is_some_and(|l| self.opts.clis.get(&l.vendor) != Some(&l.cli))
                && let Some(l) = self.retire(conv)
            {
                l.session.retire();
            }
            return;
        }
        let keep_going = match read {
            Some(read) => read,
            None => self.keep_going_ended(conv, turn_id.as_deref()),
        };
        if let Some(l) = self.live.get_mut(conv) {
            l.turn = None;
        }
        // A background command of the turn still runs: the reply waits for it, not for the person.
        self.arm_command_wait(conv, turn_id.as_deref());
        self.save(conv);
        self.save_ledger(false);
        self.push(conv, turn_id.as_deref(), true);
        self.title_after_answer(conv, completed_ok);
        self.list_changed();
        if unsent {
            self.emit_queue(conv);
        }
        if self.live.get(conv).is_some_and(|l| self.opts.clis.get(&l.vendor) != Some(&l.cli))
            && let Some(l) = self.retire(conv)
        {
            l.session.retire();
        }
        // At the closing boundary, a deliberate send after Stop uses the ordinary Send now path; untouched messages stay held.
        let requested = self.convs.get_mut(conv).and_then(|c| c.send_after_stop.take());
        if let Some(requested) = requested {
            let _ = self.send_queued(conv, &requested);
        } else if !approving {
            // A changed CLI was replaced above before the next turn starts, never under it.
            self.drain(conv);
        }
        if !approving {
            self.keep_going_unless_compacting(conv, keep_going);
        }
        // A reply that stopped short of the job with no real question for the person goes on by itself (`carry_on.rs`).
        if !self.carry_on(conv) {
            self.request_conclusion(conv);
        }
        self.turn_ended(conv);
        self.try_seal_rewind(conv);
    }

    /// A scheduled compaction/continuation is work even when no CLI turn runs. An unsent queue can stay
    /// after Stop and needs no live process, regardless of whether the running list already consumed `stopped`.
    fn session_idle(&self, conv: &str) -> bool {
        self.session_work_drained(conv) && (self.wait_ceiled(conv) || !self.rewind_writing(conv))
    }

    fn session_work_drained(&self, conv: &str) -> bool {
        !self.live.get(conv).is_some_and(|l| l.turn.is_some())
            && !self.checks_running(conv)
            && (self.wait_ceiled(conv) || !self.background_work(conv))
            && !self.helpers_in(conv)
            && self.waiting_command(conv).is_none()
            && !self.compacts.contains_key(conv)
            && !self.app_calls.contains_key(conv)
            && self.convs.get(conv).is_none_or(|c| {
                !c.compacting && c.keep_going.is_none() && c.messages.last().is_none_or(|m| m.status != Some(Status::Streaming))
            })
    }

    fn codex_idle_thread(&self, conv: &str, live: &Live) -> Option<&str> {
        let conversation = self.convs.get(conv)?;
        // The native driver also checks its queues and owners, including writers outside the engine's view.
        if live.retiring
            || live.prepared
            || !live.steering.is_empty()
            || conversation.temporary
            || !self.session_work_drained(conv)
            || self.rewind_writing_except_shared_tree(conv, true)
        {
            return None;
        }
        conversation.sessions.get(&Vendor::Codex).map(String::as_str)
    }

    /// Replaced sessions close as soon as their work ends. Otherwise an idle process closes after a
    /// while; the next turn resumes the same session. Any newer use cancels the timer.
    fn close_when_idle(&mut self, conv: &str) {
        self.try_seal_rewind(conv);
        if self.live.get(conv).is_some_and(|l| l.retiring) {
            if self.session_idle(conv)
                && let Some(l) = self.retire(conv)
            {
                l.session.close();
                let _ = self.evict_idle();
            }
            return;
        }
        self.arm_idle_period(conv, self.opts.idle, true);
    }

    fn arm_idle_period(&mut self, conv: &str, delay: Duration, can_retry: bool) {
        let Some(l) = self.live.get_mut(conv) else { return };
        let (sid, used) = (l.sid, l.used);
        self.tick += 1;
        let generation = self.tick;
        let (me, owned_conv) = (self.me.clone(), conv.to_string());
        let timer = self
            .opts
            .runtime
            .spawn(async move {
                let conv = owned_conv;
                tokio::time::sleep(delay).await;
                let Some(core) = me.upgrade() else { return };
                let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                let current = move |l: &&Live| {
                    l.sid == sid && l.used == used && l.idle_period.as_ref().is_some_and(|period| period.generation == generation)
                };
                let Some(l) = core.live.get(&conv).filter(current) else { return };
                if l.vendor == Vendor::Codex {
                    let Some(thread) = core.codex_idle_thread(&conv, l).map(str::to_owned) else { return };
                    l.session.release_idle(thread.clone(), move |ready| {
                        let Some(core) = me.upgrade() else { return false };
                        let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                        let Some(l) = core.live.get(&conv).filter(current) else { return false };
                        if core.codex_idle_thread(&conv, l) != Some(thread.as_str()) {
                            return false;
                        }
                        if !ready {
                            if can_retry {
                                core.arm_idle_period(&conv, Duration::from_secs(10), false);
                            }
                            return false;
                        }
                        // No engine lock spans the goal lookup. A concurrent Send sees either the original session or a successor.
                        core.retire(&conv).is_some()
                    });
                } else if core.session_idle(&conv)
                    && let Some(l) = core.retire(&conv)
                {
                    l.session.close();
                    // The closed session was the last thing using it, unless the screen still shows it.
                    let _ = core.evict_idle();
                }
            })
            .abort_handle();
        l.idle_period = Some(IdlePeriod { generation, used, timer });
    }

    fn push(&mut self, conv: &str, message_id: Option<&str>, immediate: bool) {
        let Some(message_id) = message_id else { return };
        if immediate {
            self.pending.remove(conv);
            self.emit_message(conv, message_id);
            return;
        }
        if self.pending.contains_key(conv) {
            return;
        }
        self.pending.insert(conv.to_string(), message_id.to_string());
        let me = self.me.clone();
        let conv = conv.to_string();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(33)).await;
            if let Some(core) = me.upgrade() {
                let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(id) = core.pending.remove(&conv) {
                    core.emit_message(&conv, &id);
                }
            }
        });
    }

    fn emit_message(&mut self, conv: &str, message_id: &str) {
        if let Some(c) = self.convs.get(conv)
            && let Some(m) = c.messages.iter().find(|m| m.id == message_id)
        {
            let mut message = m.clone();
            message.needs_you = c.messages.last().is_some_and(|m| m.id == message_id) && self.reply_needs_you(c);
            (self.emit)(AppEvent::Message { conversation_id: conv.to_string(), message: Box::new(message.for_screen()) });
        }
        self.refresh_running();
    }

    /// Tells the screen the conversations changed, and the running list with them.
    fn list_changed(&mut self) {
        (self.emit)(AppEvent::List);
        self.refresh_running();
    }

    fn requeue(&mut self, id: &str, mut item: QueuedTurn) {
        if let Some(wake) = item.wake.as_mut().filter(|w| w.wait_restart == Some(crate::model::WaitRestart::Resumed)) {
            wake.wait_restart = None;
        }
        if let Some(c) = self.convs.get_mut(id) {
            c.queued.insert(0, item);
            self.save(id);
            self.emit_queue(id);
        }
    }

    fn emit_queue(&mut self, conv: &str) {
        self.forget_queued_routes(conv);
        if self.set_apart(conv) {
            self.save(conv);
        }
        self.refill_parent_reports(conv);
        if let Some(c) = self.convs.get(conv) {
            (self.emit)(AppEvent::Queue { conversation_id: conv.to_string(), queued: c.queued.clone() });
        }
        // A message waiting keeps a finished reply's row at work (`settled`).
        self.refresh_running();
    }

    /// A message written while a turn runs. It waits here until the agent's step ends, then the running CLI takes it into that
    /// turn (Codex `turn/steer`, Claude Code a line on its input) and it becomes part of the conversation when the CLI says it
    /// has; with no step left it goes out as the next turn. Either way it is saved with the conversation first, so a crash or a
    /// refusal cannot lose it.
    fn enqueue(&mut self, id: &str, req: SendRequest) -> Result<String, String> {
        let c = self.convs.get(id).ok_or("error.conversationGone")?;
        if c.queued.len() >= MAX_QUEUED {
            return Err("error.queueFull".into());
        }
        let root = if c.area == Area::Chat { self.cwd_of(c)? } else { self.opts.data_dir.clone() };
        let attachments_dir = if c.area == Area::Chat { root.join("attachments") } else { root.join("attachments").join(id) };
        let saved = self.save_attachments(id, &root, &attachments_dir, &req.files)?;
        if saved.len() != req.files.len() {
            return Err("error.projectSandbox".into());
        }
        let names: Vec<String> =
            saved.iter().map(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()).collect();
        let at = now();
        let item = QueuedTurn {
            id: new_id(),
            text: req.text,
            images: (!req.images.is_empty()).then_some(req.images),
            attachments: (!names.is_empty()).then_some(names),
            choice: req.choice,
            at,
            sending: false,
            held: false,
            after: false,
            wake: None,
        };
        if self.sending_outside {
            self.computer_unattended.insert(item.id.clone());
        }
        let c = self.convs.get(id).ok_or("error.conversationGone")?;
        let previous = (c.updated_at, c.send_after_stop.clone());
        let turn_id = item.id.clone();
        let c = self.convs.get_mut(id).expect("queued conversation exists");
        let reopened = archive::reopen(c);
        if c.stopped {
            c.send_after_stop.get_or_insert_with(|| item.id.clone());
        }
        c.queued.push(item);
        c.updated_at = at;
        if let Err(error) = self.try_save(id) {
            let c = self.convs.get_mut(id).expect("queued conversation exists");
            c.queued.pop();
            (c.updated_at, c.send_after_stop) = previous;
            archive::restore(c, reopened);
            return Err(error);
        }
        self.remember_queued_route(id);
        self.timed_by_faber.insert(turn_id, id.into());
        self.sent_draft(id);
        if reopened.is_some() {
            self.list_changed();
        }
        self.emit_queue(id);
        // With only helpers left at work, no step will end: it goes in now, as it did before (fixture `background-steer`).
        if self.live.get(id).is_some_and(|l| l.settled) {
            self.hand_over_at_step(id);
        }
        Ok(id.to_string())
    }

    /// The agent's step ended (none of its own tools still runs): the waiting messages at the head of the queue go into its turn
    /// now, so each stayed the person's to edit or remove until then (R439). Once handed over the CLI holds it, and nothing can
    /// take it back. A live capture (Claude Code 2.1.307, Haiku) showed a line written right after a tool's result misses that
    /// step: the CLI reads it at its next step, or as a turn of its own when the answer ends there.
    fn hand_over_at_step(&mut self, conv: &str) {
        self.hand_over_queue(conv, false);
    }

    fn hand_over_queue(&mut self, conv: &str, coordination_only: bool) {
        let Some((live_vendor, running, effort)) = self
            .live
            .get(conv)
            .filter(|l| l.turn.is_some() && l.open_tools.is_empty())
            .map(|l| (l.vendor, l.running.clone().or_else(|| l.model.clone()), l.effort.clone()))
        else {
            return;
        };
        let vendor = live_vendor.name();
        // A message whose model or effort is not the running turn's waits for its own turn, so its reply runs on what was
        // chosen and says so; one in Auto waits too when the running turn ran on a hand-picked model.
        let joins = |c: &Conversation, next: &QueuedTurn| {
            let choice = &next.choice;
            if choice.vendor == "auto" {
                // A message that names another model than the running one waits for its own turn, on that model.
                let named = crate::route::named(&next.text, live_vendor);
                return c.messages.iter().rev().find(|m| m.role == Role::Assistant).and_then(|m| m.reason.as_deref())
                    != Some("reason.chosen")
                    && named.is_none_or(|p| running.as_deref().is_some_and(|r| crate::router::same_model(p.model, r)));
            }
            choice
                .model
                .as_deref()
                .is_none_or(|m| running.as_deref().is_some_and(|r| crate::router::same_model(crate::router::pinned(live_vendor, m), r)))
                && choice.effort.is_none_or(|e| e.name() == effort)
        };
        let mut handed = false;
        while let Some(c) = self.convs.get_mut(conv) {
            // A reply whose agent already finished takes nothing in: the message goes out as the next turn.
            let finished = c.messages.last().is_some_and(|m| m.role == Role::Assistant && m.finished_at.is_some());
            let Some(pos) = c.queued.iter().position(|q| !q.sending && !q.held && !q.after && !wait::needs_send(q)) else { break };
            let next = &c.queued[pos];
            // Agent coordination can join this turn; other continuations still need their own turn.
            if finished
                || c.stopped
                || (coordination_only && next.wake.is_none())
                || next
                    .wake
                    .as_ref()
                    .is_some_and(|w| !matches!(w.why.as_str(), "wake.asked" | "wake.childDone" | "wake.childQuiet" | "wake.recalled"))
                || research::question(&next.text).is_some()
                || ![vendor, "auto"].contains(&next.choice.vendor.as_str())
                || !joins(c, next)
            {
                break;
            }
            if next.wake.is_some()
                && (self.goal_out_of_money(conv)
                    || self.live.get(conv).is_none_or(|l| {
                        self.allows(
                            l.vendor,
                            l.running.as_deref().or(l.model.as_deref()).and_then(family_of),
                            Purpose::UserTurn { by_hand: false },
                            false,
                        )
                        .is_err()
                    }))
            {
                break;
            }
            if self.try_save(conv).is_err() {
                return;
            }
            let mut item = self.convs.get_mut(conv).expect("queued conversation exists").queued.remove(pos);
            self.steer(conv, &mut item);
            let sent = item.sending;
            if let Some(c) = self.convs.get_mut(conv) {
                c.queued.insert(pos, item);
            }
            handed = true;
            if !sent {
                break;
            }
        }
        if handed {
            self.save(conv);
            self.emit_queue(conv);
        }
    }

    /// Hands a message to the running turn; the CLI takes it in at its next step (`taken_in`) or refuses it (`steer_failed`).
    fn steer(&mut self, id: &str, item: &mut QueuedTurn) {
        self.sent_draft(id);
        if self.prepare_rewind_steer(id, item) {
            return;
        }
        item.sending = true;
        let text = reply_language::with_note(self.model_text(id, item), &item.text, Some(self.screen_code()));
        let turn = UserTurn { text, images: item.images.clone().unwrap_or_default() };
        self.rewind.bump(id);
        if let Some(l) = self.live.get_mut(id) {
            l.steering.push(item.id.clone());
            l.session.steer(turn, &item.id);
        }
    }

    /// What the CLI is told for a message: what the person wrote, with the note about the files they attached.
    fn model_text(&self, id: &str, item: &QueuedTurn) -> String {
        let area = self.convs.get(id).map_or(Area::Chat, |c| c.area);
        let shown: Vec<String> = item
            .attachments
            .iter()
            .flatten()
            .map(|name| {
                if area == Area::Chat {
                    format!("attachments/{name}")
                } else {
                    self.opts.data_dir.join("attachments").join(id).join(name).to_string_lossy().into_owned()
                }
            })
            .collect();
        recovery::with_attachments(research::question(&item.text).unwrap_or(&item.text), area, &shown)
    }

    /// The CLI took the oldest message handed to the running turn in (or the one named): it joins the conversation, and the
    /// answer goes on in a new reply under it, because that is what answers it.
    fn taken_in(&mut self, conv: &str, tag: Option<String>) {
        let secs = self.secs();
        let Some(l) = self.live.get_mut(conv) else { return };
        let Some(at) = tag.and_then(|t| l.steering.iter().position(|s| *s == t)).or((!l.steering.is_empty()).then_some(0)) else { return };
        let queued_id = l.steering.remove(at);
        let before = l.turn.clone();
        let (vendor, model) = (l.vendor, l.running.clone().or_else(|| l.model.clone()));
        // A line taken in after its turn ended (`finish` held it) is a turn of the CLI's own: it is counted from now.
        let held = l.held.take().is_some();
        if held && l.started == 0.0 {
            l.started = secs;
        }
        // It joins the request only when it reached a running turn, and the router did not read it as another subject.
        let joins = !held && !self.queued_new_subject(&queued_id);
        self.flush_trailer(conv, true);
        let point = self.take_rewind_steer(&queued_id);
        let Some(c) = self.convs.get_mut(conv) else { return };
        let Some(pos) = c.queued.iter().position(|q| q.id == queued_id) else { return };
        let item = c.queued.remove(pos);
        let unattended = item.wake.as_ref().is_some_and(|w| w.why != "wake.approvedPlan");
        // A reply the person stopped keeps saying so; Claude Code still answers the line it was handed (fixture `steer-stopped`).
        if let Some(m) = before.as_ref().and_then(|b| c.messages.find_mut(|m| &m.id == b && m.status == Some(Status::Streaming))) {
            m.status = Some(Status::Done);
        }
        let now = now();
        let mut question = Message::new(item.id.clone(), Role::User, item.text.clone(), now);
        question.images = item.images.clone();
        question.attachments = item.attachments.clone();
        question.wake = item.wake.clone();
        question.joins = item.wake.is_none() && joins;
        if let Some(wake) = &question.wake {
            question.acts.push(crate::act::FaberAct::wake(wake, &item.text));
        }
        let mut reply =
            Message::new(point.as_ref().map_or_else(new_id, |point| point.turn_id.clone()), Role::Assistant, String::new(), now);
        question.rewind = point;
        reply.vendor = Some(vendor);
        reply.model = model;
        reply.reason = same_as_before(c, self.live.get(conv)).map(|p| p.reason);
        reply.tools = Some(vec![]);
        reply.status = Some(Status::Streaming);
        reply.finished_at = None;
        let (question_id, reply_id) = (question.id.clone(), reply.id.clone());
        c.stopped = false;
        c.waiting_on = None;
        c.messages.push(question);
        c.messages.push(reply);
        c.updated_at = now;
        let text = self.model_text(conv, &item);
        if let Some(given) = self.live.get(conv).map(|l| l.given.clone()) {
            let body = reply_language::with_note(text.clone(), &item.text, Some(self.screen_code()));
            self.record_given(conv, &reply_id, given, &body);
        }
        self.count_correction(conv);
        // The person wrote again. What Faber hands in by itself changes nothing for the turn it joins.
        if item.wake.is_none() && self.live.get(conv).is_some_and(|l| l.computer) {
            self.computer_turn(conv, &reply_id, !held);
        }
        if let Some(l) = self.live.get_mut(conv) {
            l.turn = Some(reply_id.clone());
            l.answer_started = false;
            l.trailer = Default::default();
            l.break_pending = false;
            l.settled = false;
            if unattended {
                l.by_hand = false;
                l.approved = false;
            }
        }
        self.listen(conv);
        // A plan limit now continues this reply, not the one the turn began in.
        if let Some(t) = self.transfers.get_mut(conv) {
            (t.reply, t.request, t.text, t.images) = (reply_id.clone(), text.clone(), text, item.images.unwrap_or_default());
            t.approved = None;
            if unattended {
                t.by_hand = false;
            }
        }
        self.save(conv);
        self.list_changed();
        self.emit_queue(conv);
        self.emit_message(conv, &question_id);
        if let Some(before) = before {
            self.push(conv, Some(&before), true);
        }
        self.push(conv, Some(&reply_id), true);
    }

    /// Codex did not take the message in: it stays in the queue and goes out as the next turn.
    fn steer_failed(&mut self, conv: &str, tag: &str) {
        let _ = self.take_rewind_steer(tag);
        if let Some(q) = self.convs.get_mut(conv).and_then(|c| c.queued.iter_mut().find(|q| q.id == tag)) {
            q.sending = false;
        }
        let mut ended = None;
        if let Some(l) = self.live.get_mut(conv) {
            l.steering.retain(|s| s != tag);
            // The turn was held for this line (`finish`), and the CLI never got it: the turn ends now.
            if l.steering.is_empty()
                && let Some(read) = l.held.take()
            {
                ended = Some((l.turn.clone(), read));
            }
        }
        if let Some((turn, read)) = ended {
            return self.end_turn(conv, turn, Some(read));
        }
        self.save(conv);
        self.emit_queue(conv);
        self.drain(conv);
    }

    /// After success, send the queue head. After Error without Keep going, send the oldest wake and leave human messages
    /// for the person. Each wake is consumed once; Stop and Keep going's failure backoff still hold the queue.
    fn drain(&mut self, conv: &str) {
        self.drain_queued(conv, next_queued);
    }

    fn drain_queued(&mut self, conv: &str, next_queued: fn(&Conversation) -> Option<usize>) {
        if self.conversation_project_paused(conv) {
            return;
        }
        // A compaction the agent asked for comes first; the queue goes out when it ended (`compact.rs`).
        if self.compact_due(conv) {
            return;
        }
        let idle = !self.live.get(conv).is_some_and(|l| l.turn.is_some()) && !self.checks_running(conv);
        // A turn that failed holds what the person queued behind it (Keep going retries by itself, so it holds nothing).
        let failed = |c: &&mut Conversation| c.keep_going.is_none() && c.messages.last().is_some_and(|m| m.status == Some(Status::Error));
        if idle && self.convs.get_mut(conv).filter(failed).is_some_and(Conversation::hold_queue) {
            self.save(conv);
            self.emit_queue(conv);
        }
        let Some(c) = self.convs.get(conv) else { return };
        let Some(next) = next_queued(c) else { return };
        // An unanswered permission can arrive on the older reply after a wait was accepted into the queue.
        if wait::permission_holds_return(c, &c.queued[next]) {
            return;
        }
        if self.preparing_rewind_steer(&c.queued[next].id) {
            return;
        }
        let Some(c) = self.convs.get_mut(conv) else { return };
        if !idle || c.stopped || c.compacting {
            return;
        }
        if self.batch_reports {
            merge_reports(c, next);
        }
        let next = c.queued.remove(next);
        self.save(conv);
        // A message Faber wrote that the day's money for a fix no longer allows is dropped, and the person is told why.
        let capped = self.dispatch_queued(conv, next).is_err_and(|e| e == goals::CAP);
        if capped {
            self.goal_capped(conv);
        }
        self.emit_queue(conv);
        // What the person queued behind the dropped message goes out now; the queue is shorter each time, so this ends.
        if capped {
            self.drain_queued(conv, next_queued);
        }
    }

    /// A child's report a refused start left waiting (no CLI found, an install deciding) goes out once an AI may answer
    /// again. Only a queue whose next item is such a report drains, so nothing the person queued goes out by itself.
    pub(super) fn retry_reports(&mut self) {
        let due: Vec<String> = self
            .convs
            .iter()
            .filter(|(_, c)| next_queued(c).and_then(|i| c.queued[i].wake.as_ref()).is_some_and(|w| w.why == "wake.childDone"))
            .map(|(id, _)| id.clone())
            .collect();
        for id in due {
            self.drain(&id);
        }
    }

    fn edit_queued(&mut self, id: &str, turn_id: &str, text: &str) -> Result<(), String> {
        if text.trim().is_empty() {
            return Err("error.queueEmpty".into());
        }
        self.validate_research(text)?;
        let c = self.convs.get_mut(id).ok_or("error.conversationGone")?;
        let item = c.queued.iter_mut().find(|q| q.id == turn_id && !q.sending).ok_or("error.queueChanged")?;
        item.text = text.into();
        // New words are read again, unless the person told this one to wait.
        if !item.after {
            self.timed_by_faber.insert(turn_id.into(), id.into());
        }
        self.queued_routes.remove(turn_id);
        c.updated_at = now();
        self.save(id);
        self.emit_queue(id);
        Ok(())
    }

    fn remove_queued(&mut self, id: &str, turn_id: &str) {
        if let Some(c) = self.convs.get_mut(id) {
            let before = c.queued.len();
            // One already handed to the running turn cannot be taken back.
            c.queued.retain(|q| q.id != turn_id || q.sending);
            if c.queued.len() != before {
                // It was to go out once the reply stops: with it gone nothing sends the others, so they wait for the person.
                if c.send_after_stop.as_deref() == Some(turn_id) {
                    c.send_after_stop = None;
                    c.hold_queue();
                }
                self.save(id);
                self.emit_queue(id);
            }
        }
    }

    fn time_queued(&mut self, id: &str, turn_id: &str, after: bool) -> Result<(), String> {
        let c = self.convs.get_mut(id).ok_or("error.conversationGone")?;
        let item = c.queued.iter_mut().find(|q| q.id == turn_id && !q.sending && q.wake.is_none()).ok_or("error.queueChanged")?;
        item.after = after;
        self.timed_by_faber.remove(turn_id);
        self.save(id);
        self.emit_queue(id);
        // With only helpers left at work, no step will end: it goes in now, as a new message would.
        if !after && self.live.get(id).is_some_and(|l| l.settled) {
            self.hand_over_at_step(id);
        }
        Ok(())
    }

    /// Faber's own entries and messages already on their way keep their places.
    fn move_queued(&mut self, id: &str, turn_id: &str, up: bool) -> Result<(), String> {
        let c = self.convs.get_mut(id).ok_or("error.conversationGone")?;
        let movable = |q: &QueuedTurn| !q.sending && q.wake.is_none();
        let at = c.queued.iter().position(|q| q.id == turn_id && movable(q)).ok_or("error.queueChanged")?;
        let other =
            if up { c.queued[..at].iter().rposition(movable) } else { c.queued[at + 1..].iter().position(movable).map(|i| at + 1 + i) };
        if let Some(other) = other {
            c.queued.swap(at, other);
            self.save(id);
            self.emit_queue(id);
        }
        Ok(())
    }

    fn send_queued(&mut self, id: &str, turn_id: &str) -> Result<(), String> {
        if self.conversation_project_paused(id) {
            return Err("reason.project.paused".into());
        }
        self.timed_by_faber.remove(turn_id);
        // While an answer runs, the message goes into its turn, ahead of the ones still waiting: the person chose it.
        let running = self.live.get(id).filter(|l| l.turn.is_some()).map(|l| l.vendor.name());
        if let Some(vendor) = running {
            let c = self.convs.get_mut(id).ok_or("error.conversationGone")?;
            let pos = c.queued.iter().position(|q| q.id == turn_id).ok_or("error.messageGone")?;
            if c.queued[pos].sending {
                return Ok(());
            }
            let previous = c.send_after_stop.clone();
            let mut item = c.queued.remove(pos);
            let was_held = std::mem::take(&mut item.held);
            let was_after = std::mem::take(&mut item.after);
            let hold = wait::release_hold(&mut item);
            let at = c.queued.iter().rposition(|q| q.sending).map_or(0, |p| p + 1);
            // A stopped turn accepts no steering, even when its final result has not arrived yet.
            let stopped = c.stopped;
            if stopped {
                c.send_after_stop = Some(item.id.clone());
            }
            // A wait return takes a separate turn. It must not be steered and then started again after an uncertain delivery.
            let steer = !stopped
                && item.wake.as_ref().is_none_or(|w| w.why != "wake.wait")
                && research::question(&item.text).is_none()
                && [vendor, "auto"].contains(&item.choice.vendor.as_str());
            item.sending = steer;
            if let Some(c) = self.convs.get_mut(id) {
                c.queued.insert(at, item);
            }
            if let Err(error) = self.try_save(id) {
                let c = self.convs.get_mut(id).expect("queued conversation exists");
                let mut item = c.queued.remove(at);
                if let (Some(wake), Some(hold)) = (item.wake.as_mut(), hold) {
                    wake.wait_restart = Some(hold);
                }
                item.sending = false;
                item.held = was_held;
                item.after = was_after;
                c.queued.insert(pos, item);
                c.send_after_stop = previous;
                return Err(error);
            }
            if steer {
                let mut item = self.convs.get_mut(id).expect("queued conversation exists").queued.remove(at);
                self.steer(id, &mut item);
                self.convs.get_mut(id).expect("queued conversation exists").queued.insert(at, item);
            }
            self.emit_queue(id);
            return Ok(());
        }
        let busy = self.live.get(id).is_some_and(|l| l.turn.is_some())
            || self.checks_running(id)
            || self.convs.get(id).is_some_and(|c| c.compacting || c.messages.last().is_some_and(|m| m.status == Some(Status::Streaming)));
        let Some(c) = self.convs.get_mut(id) else { return Err("error.conversationGone".into()) };
        let pos = c.queued.iter().position(|q| q.id == turn_id).ok_or("error.messageGone")?;
        let mut item = c.queued.remove(pos);
        let was_held = std::mem::take(&mut item.held);
        let was_after = std::mem::take(&mut item.after);
        // Something with no turn to take it runs (compaction, a wait for quota, the pick of an AI): it goes first.
        if busy {
            let at = c.queued.iter().rposition(|q| q.sending).map_or(0, |p| p + 1);
            let hold = wait::release_hold(&mut item);
            let previous = c.send_after_stop.clone();
            if c.stopped {
                c.send_after_stop = Some(item.id.clone());
            }
            c.queued.insert(at, item);
            if let Err(error) = self.try_save(id) {
                let c = self.convs.get_mut(id).expect("queued conversation exists");
                let mut item = c.queued.remove(at);
                if let (Some(wake), Some(hold)) = (item.wake.as_mut(), hold) {
                    wake.wait_restart = Some(hold);
                }
                item.held = was_held;
                item.after = was_after;
                c.queued.insert(pos, item);
                c.send_after_stop = previous;
                return Err(error);
            }
            self.emit_queue(id);
            return Ok(());
        }
        self.save(id);
        let result = self.dispatch_queued(id, item);
        self.emit_queue(id);
        result
    }

    /// Starts a queued message as a turn. If nothing can answer it, it goes back to the front of the queue, so no message is
    /// lost; once the turn exists, a failure shows on that turn's reply like any other.
    fn dispatch_queued(&mut self, id: &str, mut item: QueuedTurn) -> Result<(), String> {
        self.load(id).ok_or("error.conversationGone")?;
        // A turn Faber queued by itself runs on the conversation's choice as it is now, not as it was when queued (R612). An
        // approved plan takes it too while the chip is Auto or the plan's AI; when the chip moved to another AI, the plan
        // still goes to the AI whose plan was approved, and the chip's choice stays stored.
        let mut keep_stored = false;
        if let Some(wake) = &item.wake
            && let Some(choice) = self.convs.get(id).and_then(|c| c.choice.clone())
        {
            if wake.why != "wake.approvedPlan" || choice.vendor == "auto" || choice.vendor == item.choice.vendor {
                item.choice = choice;
            } else {
                keep_stored = true;
            }
        }
        if let Some((area, project_id)) = self.convs.get(id).map(|c| (c.area, c.project_id.clone()))
            && area == Area::Project
            && let Err(err) = self.check_project_folder(project_id.as_deref())
        {
            self.requeue(id, item);
            return Err(err);
        }
        // A message Faber wrote that waited in the queue is dropped, not kept, once a goal's day is out of money (`goals.rs`).
        if item.wake.as_ref().is_some_and(|w| !matches!(w.why.as_str(), "wake.approvedPlan" | "wake.goalBroke"))
            && self.goal_out_of_money(id)
        {
            return Err("reason.goal.cap".into());
        }
        if self.rewind_blocked(id) {
            self.requeue(id, item);
            return Err("error.rewind.busy".into());
        }
        if self.installing {
            self.requeue(id, item);
            return Err("error.update.activeOperations".into());
        }
        let publish_protected = self.project_requires_publish_approval(id);
        let Some(fallback) = self.fallback_model(&item.choice, publish_protected) else {
            let error = self.nobody_answers(&item.choice, publish_protected);
            self.requeue(id, item);
            return Err(error.into());
        };
        if !self.convs.contains_key(id) {
            return Err("error.conversationGone".into());
        }
        let attached = item.images.as_ref().map_or(0, Vec::len) + item.attachments.as_ref().map_or(0, Vec::len);
        let first = self.convs[id].messages.is_empty().then_some((item.text.as_str(), attached));
        let fallback = self.unjudged(self.convs[id].area, &fallback, first);
        let model_text = self.model_text(id, &item);
        let auto = item.choice.vendor == "auto";
        // A turn Faber sends by itself (`by_itself.rs`) is never one the person picked: an AI billed per use is not spent on.
        let by_hand = !auto && item.wake.as_ref().is_none_or(|w| w.why == "wake.approvedPlan");
        // The level this turn runs (board F08): research moves it to Plan in the write below.
        let level = if research::question(&item.text).is_some() { Permissions::Plan } else { self.access(id) };
        let (fallback, route) = match auto.then(|| self.auto_picks(id, level, fallback.clone())) {
            None => (fallback, None),
            Some(Ok(picks)) => picks,
            Some(Err(error)) => {
                self.requeue(id, item);
                return Err(error);
            }
        };
        let keep_antigravity = auto && !publish_protected && self.antigravity_ready_in(level);
        let point = self.rewind_steer(&item.id);
        let c = self.convs.get_mut(id).expect("checked above");
        let previous = (
            c.messages.len(),
            c.choice.clone(),
            c.updated_at,
            c.stopped,
            c.keep_going.as_ref().and_then(|kg| kg.wait_until),
            c.waiting_on.clone(),
        );
        // A turn that starts ends any wait of keep going: its end decides again, and no timer or reading sends a second one.
        if let Some(kg) = c.keep_going.as_mut() {
            kg.wait_until = None;
        }
        if !keep_stored {
            c.choice = Some(Choice { effort: (!auto).then(|| item.choice.effort.unwrap_or_default()), ..item.choice.clone() });
        }
        let routing = route.is_some();
        let pick = match &route {
            Some(Some(before)) => before.clone(),
            Some(None) => fallback.clone(),
            None if auto => auto_before(c, self.live.get(id))
                .filter(|p| self.opts.clis.contains_key(&p.vendor) && (p.vendor != Vendor::Gemini || keep_antigravity))
                .unwrap_or_else(|| fallback.clone()),
            None => fallback.clone(),
        };
        let data_dir = self.opts.data_dir.clone();
        let joining_late = !c.temporary
            && c.resumable(pick.vendor).is_none()
            && !native_fork::available(c, pick.vendor)
            && !c.context_messages().is_empty();
        let history = if joining_late {
            c.context_messages().to_vec()
        } else if is_cli_command(pick.vendor, &model_text) {
            vec![]
        } else {
            unheard(c, pick.vendor).to_vec()
        };
        let text = if !history.is_empty() {
            with_history(&history, &model_text, &|n| attachment_place(c.area, &data_dir, id, n))
        } else {
            model_text.clone()
        };
        let at = now();
        let resent = joining_late && session_was_lost(c, pick.vendor);
        let mut question = Message::new(item.id.clone(), Role::User, item.text.clone(), at);
        question.images = item.images.clone();
        question.attachments = item.attachments.clone();
        question.wake = item.wake.clone();
        if let Some(wake) = &question.wake {
            question.acts.push(crate::act::FaberAct::wake(wake, &item.text));
        }
        let mut reply = Message::new(point.as_ref().map_or_else(new_id, |point| point.turn_id.clone()), Role::Assistant, String::new(), at);
        if !routing {
            reply.vendor = Some(pick.vendor);
            reply.model = pick.model.clone();
        }
        reply.reason = Some(if routing { "reason.routing".into() } else { pick.reason.clone() });
        if auto
            && !routing
            && matches!(pick.reason.as_str(), "reason.autoDefault" | "reason.autoOnly" | "reason.autoImmediate" | "reason.autoSimple")
        {
            reply.acts.push(crate::act::FaberAct::route(&pick, crate::act::Actor::Faber));
        }
        reply.note = resent.then(|| "note.historyResent".to_string());
        question.rewind = point;
        reply.tools = Some(vec![]);
        reply.status = Some(Status::Streaming);
        reply.finished_at = None;
        let reply_id = reply.id.clone();
        let question_id = question.id.clone();
        c.stopped = false;
        c.waiting_on = None;
        c.messages.push(question);
        c.messages.push(reply);
        c.updated_at = at;
        let research = self.plan_research(id, &item.text);
        let planned = research.is_some();
        if let Err(error) = self.try_save(id) {
            self.undo_research(id, research);
            let c = self.convs.get_mut(id).expect("queued conversation exists");
            c.messages.truncate(previous.0);
            (c.choice, c.updated_at, c.stopped) = (previous.1, previous.2, previous.3);
            c.waiting_on = previous.5;
            if let Some(kg) = c.keep_going.as_mut() {
                kg.wait_until = previous.4;
            }
            self.requeue(id, item);
            return Err(error);
        }
        self.command_waits.remove(id);
        let _ = self.take_rewind_steer(&item.id);
        self.clear_older_plan_cards(id, &reply_id);
        self.list_changed();
        self.emit_message(id, &question_id);
        if let Err(error) = self.prepare_research(id, &item.text, planned) {
            self.halt(id, &reply_id, "reason.keepGoing.failed");
            self.fail_reply(id, &reply_id, error.clone());
            return Err(error);
        }
        let images = item.images.unwrap_or_default();
        self.transfers.insert(
            id.to_string(),
            recovery::Transfer {
                reply: reply_id.clone(),
                pick: pick.clone(),
                request: model_text,
                text: text.clone(),
                images: images.clone(),
                by_hand,
                approved: None,
                retried: false,
                moving: false,
                check: "glance",
                scope: "tight",
                confidence: 0.95,
            },
        );
        if let Some(before) = route {
            let only = before.as_ref().map(|p| p.vendor);
            let reading = self.reading(id, item.text.chars().count(), images.len(), 0, before.as_ref());
            let mut route = self.queued_route(&item.id, only);
            if before.is_some() {
                let verdict = route.try_recv().ok().flatten();
                let failed = verdict.as_ref().is_some_and(|(v, _)| v.is_none());
                let actor = verdict.as_ref().map(|(_, actor)| actor.clone()).unwrap_or(crate::act::Actor::Faber);
                let routed = verdict.and_then(|(v, _)| v).and_then(|v| {
                    let asked = v.asked;
                    self.last_reads.insert(id.to_string(), v);
                    self.table_at(id, &asked, only, before.as_ref(), self.convs.get(id).is_some_and(|c| c.area == Area::Project), &reading)
                });
                self.after_route(id, &reply_id, routed, (pick, actor, failed), text, images);
                return Ok(());
            }
            self.push(id, Some(&reply_id), true);
            let (me, conv, images) = (self.me.clone(), id.to_string(), images);
            tokio::spawn(async move {
                let result = tokio::time::timeout(auto::ROUTE_BUDGET, route).await;
                let failed = !matches!(&result, Ok(Ok(None)) | Ok(Ok(Some((Some(_), _)))));
                let verdict = result.ok().and_then(|r| r.ok()).flatten().and_then(|(v, actor)| v.map(|v| (v, actor)));
                if let Some(core) = me.upgrade() {
                    let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                    let actor = verdict.as_ref().map(|(_, actor)| actor.clone()).unwrap_or(crate::act::Actor::Faber);
                    let routed = verdict.and_then(|(v, _)| {
                        let asked = v.asked;
                        core.last_reads.insert(conv.clone(), v);
                        core.table_at(
                            &conv,
                            &asked,
                            only,
                            before.as_ref(),
                            core.convs.get(&conv).is_some_and(|c| c.area == Area::Project),
                            &reading,
                        )
                    });
                    core.after_route(&conv, &reply_id, routed, (pick, actor, failed), text, images);
                }
            });
            return Ok(());
        }
        if let Err(error) = self.dispatch(id, &reply_id, &pick, text, images, by_hand) {
            self.fail_reply(id, &reply_id, error.clone());
            return Err(error);
        }
        Ok(())
    }

    /// The running panel keeps a declared wait visible. Reads defer to the saved wait when it has no active work or decision.
    fn read_run_state(&self, item: &RunningItem) -> Option<RunState> {
        if item.state != RunState::Working || item.waiting_on.is_none() || item.keep_wait.is_some() || item.wait_until.is_some() {
            return Some(item.state);
        }
        let c = self.convs.get(&item.conversation_id)?;
        let reply = c.messages.last()?;
        (c.compacting
            || reply.checks.as_ref().is_some_and(|checks| checks.state == ChecksState::Running)
            || approved_plan_resuming(c, self.live.get(&c.id), reply))
        .then_some(item.state)
    }

    /// The conversations to show in the running list, in the order the screen draws them: blocks that hold a question
    /// first, then the sidebar's project order with Chat last; inside a block the questions first, oldest first.
    fn running_items(&self) -> Vec<RunningItem> {
        let mut items: Vec<RunningItem> = self.convs.values().filter_map(|c| self.running_item(c)).collect();
        if items.is_empty() {
            return items;
        }
        // Kept in memory: this runs on every update of a streaming reply.
        let order = self.store.project_order();
        let projects = self.store.projects();
        for item in &mut items {
            if projects.iter().any(|p| p.paused && item.project_id.as_deref() == Some(p.id.as_str())) {
                item.stall_diagnosis = crate::batch::diagnose_running(&self.convs[&item.conversation_id], item, true);
            }
        }
        let block = |i: &RunningItem| match (i.area, &i.project_id) {
            (Area::Chat, _) => (usize::MAX, String::new()),
            (Area::Project, Some(id)) => (order.iter().position(|p| p == id).unwrap_or(usize::MAX - 1), id.clone()),
            (Area::Project, None) => (usize::MAX - 1, String::new()),
        };
        let asking: HashSet<(usize, String)> = items.iter().filter(|i| i.state == RunState::NeedsYou).map(block).collect();
        items.sort_by_cached_key(|i| {
            let block = block(i);
            (!asking.contains(&block), block, i.state == RunState::Working, i.since, i.conversation_id.clone())
        });
        items
    }

    /// Recomputes the running list and emits it with the next revision, but only if it differs from the last one emitted.
    /// It runs wherever the engine emits a `Message` or a `List`, so every change of a turn or a permission passes here.
    fn refresh_running(&mut self) {
        // Every end of work reaches this point, even if the visible running list stays the same.
        let changed: Vec<_> = self
            .live
            .iter()
            .filter_map(|(id, l)| {
                let idle = if l.vendor == Vendor::Codex && !l.retiring {
                    self.codex_idle_thread(id, l).is_some()
                } else {
                    (l.vendor.driver() == Vendor::Claude || l.retiring) && self.session_idle(id)
                };
                let use_when_idle = idle.then_some(l.used);
                (use_when_idle != l.idle_period.as_ref().map(|period| period.used) || (idle && l.retiring)).then(|| (id.clone(), idle))
            })
            .collect();
        for (id, idle) in changed {
            if let Some(l) = self.live.get_mut(&id) {
                l.idle_period = None;
            }
            if idle {
                self.close_when_idle(&id);
            }
        }
        let items = self.running_items();
        if items == self.running.items {
            return;
        }
        // Load an evicted leader only when its resumed child reopens a completed step.
        let parents: Vec<_> = items
            .iter()
            .filter(|item| !self.running.items.iter().any(|old| old.conversation_id == item.conversation_id))
            .filter_map(|item| {
                let parent = self.convs.get(&item.conversation_id)?.started_by.as_ref()?;
                if self.convs.contains_key(parent) {
                    return None;
                }
                let has_step = self.store.get(parent).and_then(|c| c.plan).is_some_and(|plan| {
                    plan.steps.iter().any(|step| {
                        step.state == StepState::Done
                            && (step.conversation.as_deref() == Some(item.conversation_id.as_str())
                                || step.worker.as_ref().is_some_and(|worker| worker.conversation == item.conversation_id))
                    })
                });
                has_step.then(|| parent.clone())
            })
            .collect();
        for parent in parents {
            self.load(&parent);
        }
        let leads: Vec<_> = self.convs.iter().filter(|(_, c)| c.plan.is_some()).map(|(id, _)| id.clone()).collect();
        for lead in leads {
            self.reopen_busy_plan_steps(&lead, true);
        }
        let items = self.running_items();
        self.tell_stages(&items);
        self.mark_ended(&items);
        // A conversation that started, ended or now waits for the person moves a step of the plan that names it.
        let moved: HashSet<String> = self.running.items.iter().chain(&items).map(|i| i.conversation_id.clone()).collect();
        self.running = Running { revision: self.running.revision + 1, items: items.clone() };
        (self.emit)(AppEvent::Running { revision: self.running.revision, items });
        self.plans_naming(&moved);
    }

    /// Ends a reply that never got a CLI: it shows the error and leaves the running list.
    pub(super) fn fail_reply(&mut self, id: &str, reply_id: &str, error: String) {
        self.finish_worker_admission(&Self::turn_admission_key(id, reply_id));
        self.computer_end_turn(id);
        if let Some(t) = self.transfers.get_mut(id).filter(|t| t.reply == reply_id) {
            t.approved = None;
        }
        if let Some(m) = self.convs.get_mut(id).and_then(|c| c.messages.find_mut(|m| m.id == reply_id)) {
            m.status = Some(Status::Error);
            m.opening_session = false;
            m.error = Some(error.clone());
        }
        self.save(id);
        self.push(id, Some(reply_id), true);
        self.compacts.remove(id);
        self.keep_going_failed(id, reply_id, &error);
        self.drain(id);
        self.turn_ended(id);
    }

    /// A loaded Codex thread ignores resume overrides: use a fresh server without stopping its active peers.
    fn retire_codex_server(&mut self, key: (Area, bool, Permissions)) {
        if let Some(server) = self.codex.remove(&key) {
            // Its peers keep scheduled work, then close through the settings change's ordinary idle path.
            for (id, live) in &mut self.live {
                if live.vendor == Vendor::Codex && live.permissions == key.2 && self.convs.get(id).is_some_and(|c| c.area == key.0) {
                    live.retiring = true;
                }
            }
            server.retire();
        }
    }

    /// The shared Codex process for an area, hooks choice and permissions, started again if it died.
    fn codex_server(&mut self, area: Area, user_hooks: bool, permissions: Permissions, cli: &Cli) -> &CodexServer {
        let apps = area == Area::Project && permissions == Permissions::FullAccess && self.store.settings().tuning().apps;
        // Codex hears about apps only at `initialize`: a changed setting takes a new process.
        if self.codex.get(&(area, user_hooks, permissions)).is_some_and(|server| server.apps() != apps) {
            self.retire_codex_server((area, user_hooks, permissions));
        }
        let opts = CodexServerOptions {
            permissions,
            cli: cli.clone(),
            cwd: self.opts.data_dir.clone(),
            area,
            user_hooks,
            windows: self.opts.windows,
            spawn: spawner(&self.opts.spawn, cli),
            // Catalog skills belong to threads, never the process-wide extraRoots shared with other conversations.
            tools: crate::tools::Delivery { draws_apps: apps, ..Default::default() },
        };
        let server = self.codex.entry((area, user_hooks, permissions)).or_insert_with(|| CodexServer::start(opts.clone()));
        if !server.is_alive() {
            *server = CodexServer::start(opts);
        } else {
            server.tools(opts.tools);
        }
        self.worker_memory.registry.register(server.owned_tree());
        server
    }

    fn open_codex(&mut self, area: Area, user_hooks: bool, permissions: Permissions, cli: &Cli, open: CodexOpen) -> Session {
        match self.codex_server(area, user_hooks, permissions, cli).try_open(open) {
            Ok(session) => session,
            Err(open) => self.codex_server(area, user_hooks, permissions, cli).open_request(*open),
        }
    }

    /// The gate before a user turn (3.4): the everyday default and the profile of an existing conversation are checked here
    /// too, not only what the table picked. A vendor the user picked by hand is allowed even when it is billed by use.
    fn gate_turn(&self, pick: &Pick, by_hand: bool) -> Result<(), String> {
        self.gate_turn_approved(pick, by_hand, false)
    }
    fn gate_turn_approved(&self, pick: &Pick, by_hand: bool, approved: bool) -> Result<(), String> {
        let family = pick.model.as_deref().and_then(family_of);
        self.allows(pick.vendor, family, Purpose::UserTurn { by_hand }, approved).map_err(|why| {
            match why {
                Why::Billing if self.ledger.of(pick.vendor).billing == Billing::Unknown => "error.billingUnknown",
                Why::Billing => "error.billedPerUse",
                Why::Exhausted | Why::Window | Why::Paid => "error.quotaOut",
            }
            .to_string()
        })
    }

    /// Every turn prepares its separate copy, then its rewind baseline, before starting the CLI.
    fn start(&mut self, id: &str, reply_id: &str, pick: &Pick, text: String, images: Vec<Image>, by_hand: bool) -> Result<(), String> {
        if let Some((area, project_id)) = self.convs.get(id).map(|c| (c.area, c.project_id.clone()))
            && area == Area::Project
        {
            self.check_project_folder(project_id.as_deref())?;
        }
        if self.rewind_blocked(id) {
            return Err("error.rewind.busy".into());
        }
        // A sibling's send is marked unattended before either off-lock preparation can resume it.
        let by_hand = by_hand && self.transfers.get(id).filter(|t| t.reply == reply_id).is_none_or(|t| t.by_hand);
        if let Some(kg) = self.convs.get_mut(id).and_then(|c| c.keep_going.as_mut()) {
            kg.waiting = None;
        }
        self.note_away(id, reply_id);
        let approved = self.transfers.get(id).is_some_and(|t| t.reply == reply_id && t.approved == Some(pick.vendor));
        self.gate_turn_approved(pick, by_hand, approved)?;
        if let Some(m) = self.convs.get_mut(id).and_then(|c| c.messages.find_mut(|m| m.id == reply_id)) {
            m.vendor = Some(pick.vendor);
            m.model = pick.model.clone();
            m.effort = Some(pick.effort.clone());
            m.wait_until = None;
            // A model re-picked by recovery is not the one learning lifted: its note goes, or becomes the quota's.
            if m.pace.as_ref().is_some_and(|p| p.kind == "learned") {
                m.pace = pick.pace.clone();
            }
            if m.reason.as_deref() == Some("reason.waiting") {
                m.reason = Some(pick.reason.clone());
            }
            m.error = None;
            m.status = Some(Status::Streaming);
            m.finished_at = None;
            m.permissions = None;
        }
        if self.defer_unattended(id, reply_id, pick, &text, &images, by_hand) {
            return Ok(());
        }
        // A step's conversation that works again, whoever wrote to it, is no longer waiting to be joined.
        self.edit_worker(id, |w| w.joining = false);
        if let Some(held) = self.copying.get_mut(id) {
            held.reply = reply_id.to_string();
            held.tail = Some(copies::Tail { pick: pick.clone(), text, images, by_hand });
            self.save(id);
            self.push(id, Some(reply_id), true);
            return Ok(());
        }
        let plan = self.copy_plan(id);
        if let Some(plan) = &plan {
            self.name_copy(id, plan);
        }
        if let Some(c) = self.convs.get_mut(id)
            && c.project_start_pending
        {
            c.project_start_pending = false;
            self.save(id);
        }
        if let Some(plan) = plan {
            // Publish the typing reply before git can create even the copy's directory.
            self.save(id);
            self.push(id, Some(reply_id), true);
            self.hold_for_copy(id, reply_id, plan, copies::Tail { pick: pick.clone(), text, images, by_hand });
            return Ok(());
        }
        // The baseline belongs to the final copy folder, not the person's checkout, and startup must wait for it too.
        let text = self.native_fork_start(id, reply_id, pick, text);
        if self.capture_rewind(id, reply_id, pick, text.clone(), images.clone(), by_hand) {
            return Ok(());
        }
        if let Some(c) = self.convs.get_mut(id)
            && c.rewind_native.is_some()
            && pick.vendor != Vendor::Codex
        {
            c.rewind_native = None;
            c.sessions.clear();
            c.tentative.clear();
            c.rewind_notice = Some("note.rewind.savedMessages".into());
        }
        if self.convs.get(id).is_some_and(|c| c.rewind_notice.is_some() || c.rewind_native.is_some())
            && let Some(live) = self.retire(id)
        {
            live.session.close();
        }
        if let Some(m) = self.convs.get_mut(id).and_then(|c| c.messages.find_mut(|m| m.id == reply_id)) {
            m.opening_session = true;
        }
        self.push(id, Some(reply_id), true);
        let kit_reset = match self.launch(id, pick) {
            Err(error) if error == mcp_servers::CHECK_PENDING => {
                let (id, reply, pick) = (id.to_string(), reply_id.to_string(), pick.clone());
                self.after_kit_check(&id.clone(), move |core| {
                    if core.closing
                        || core.installing
                        || core.convs.get(&id).is_none_or(|c| {
                            c.messages.last().is_none_or(|message| message.id != reply || message.status != Some(Status::Streaming))
                        })
                    {
                        core.finish_worker_admission(&Self::turn_admission_key(&id, &reply));
                        core.kit_checks.remove(&id);
                        return;
                    }
                    if let Err(error) = core.dispatch(&id, &reply, &pick, text, images, by_hand) {
                        core.fail_reply(&id, &reply, error);
                    }
                });
                return Ok(());
            }
            result => result?,
        };
        if self.convs.get(id).is_some_and(|c| c.rewind_native.is_some())
            && self.live.get(id).is_some_and(|live| !live.resumed)
            && let Some(c) = self.convs.get_mut(id)
        {
            c.rewind_native = None;
            c.forget_session(Vendor::Codex);
            c.rewind_notice = Some("note.rewind.savedMessages".into());
        }
        if let Some(live) = self.live.get_mut(id) {
            live.visual_root = crate::visual::pin(&live.cwd).map(Arc::new);
        }
        if kit_reset && let Some(c) = self.convs.get_mut(id) {
            c.native_fork = None;
            c.rewind_notice = Some("note.rewind.savedMessages".into());
        }
        let slash = text.starts_with('/').then(|| text.clone());
        let text = if kit_reset {
            let c = self.convs.get(id).ok_or("error.conversationGone")?;
            let history = c.context_messages();
            with_history_intro(
                &history[..history.len().saturating_sub(2)],
                &text,
                &|n| attachment_place(c.area, &self.opts.data_dir, id, n),
                if c.temporary {
                    "Earlier in this temporary conversation:"
                } else {
                    "Earlier in this conversation, before this session's project context or catalog tool servers changed:"
                },
            )
        } else {
            text
        };
        let text = if let Some(summary) = self.convs.get_mut(id).and_then(|c| c.rewind_summary.take()) {
            format!("{summary}\n\n{text}")
        } else {
            text
        };
        // A session that just started with the history above already has the person's words. Either way an ordinary message
        // that goes out clears the mark (below).
        let repinned = slash.is_none();
        let text = if kit_reset { text } else { self.goal_pin(id, text) };
        let text = self.judged_text(id, reply_id, text);
        let text = self.language_kept(id, text);
        let rewind_notice = self.convs.get_mut(id).and_then(|c| c.rewind_notice.take());
        let tool_kit = self.live.get_mut(id).and_then(|l| std::mem::replace(&mut l.kit_pending, false).then(|| l.tool_kit.clone()));
        let tool_kit = tool_kit.and_then(|kit| self.session_tool_report(id, reply_id, kit));
        if let Some(m) = self.convs.get_mut(id).and_then(|c| c.messages.find_mut(|m| m.id == reply_id)) {
            m.mode = self.live.get(id).and_then(|l| {
                let note = l.permissions.fallback_note(l.runs);
                if l.vendor == Vendor::Local { note.map(|_| "mode.fallback.local".into()) } else { note }
            });
            if let Some(kit) = &tool_kit
                && !kit.ids.is_empty()
            {
                m.acts.push(crate::act::FaberAct::kit(kit));
            }
            m.tool_kit = tool_kit;
            if rewind_notice.is_some() {
                m.note = rewind_notice;
            }
        }
        if let Some(running) = self.live.get(id).and_then(|l| l.running.clone())
            && let Some(m) = self.convs.get_mut(id).and_then(|c| c.messages.find_mut(|m| m.id == reply_id))
        {
            m.model = Some(running);
            m.opening_session = false;
        }
        let started = self.secs();
        if !self.live.contains_key(id) {
            return Err("error.conversationGone".into());
        }
        self.begin_unbounded(pick.vendor)?;
        self.bench.primary_started();
        self.flush_trailer(id, true);
        self.count_correction(id);
        if let Some(t) = self.transfers.get_mut(id).filter(|t| t.reply == reply_id) {
            t.approved = None;
        }
        self.rewind.bump(id);
        let text = slash.unwrap_or_else(|| self.fold_notice_input(id, text));
        if self.live.get(id).is_some_and(|l| l.computer) {
            self.computer_turn(id, reply_id, false);
        }
        if let Some(l) = self.live.get_mut(id) {
            l.started = started;
            l.trailer = Default::default();
            l.turn = Some(reply_id.to_string());
            // Same-reply quota continuations must keep an already-visible answer outside activity.
            l.answer_started = self
                .convs
                .get(id)
                .and_then(|c| c.messages.last())
                .is_some_and(|m| m.id == reply_id && m.activity_end.unwrap_or(0) < m.text.encode_utf16().count());
            l.break_pending = false;
            l.settled = false;
            l.open_tools.clear();
            l.by_hand = by_hand;
            l.approved = approved;
            l.break_pending |= self.convs.get(id).and_then(|c| c.messages.last()).is_some_and(|m| !m.text.is_empty());
            let mut given = l.given.clone();
            let words = text.clone();
            let text = kits::first_input(text, &mut l.kit_resources, &mut l.guide);
            let ahead = text.strip_suffix(words.as_str()).unwrap_or_default().to_string();
            if !ahead.trim().is_empty() {
                given.push(sent::part("guide", ahead.trim()));
            }
            l.digests_pending = true;
            let (text, images) = match l.group_files.take() {
                Some((paths, mut group_images)) => {
                    group_images.extend(images);
                    (recovery::with_attachments(&text, Area::Chat, &paths), group_images)
                }
                None => (text, images),
            };
            let body = text[ahead.len()..].to_string();
            l.session.send(UserTurn { text, images });
            self.record_given(id, reply_id, given, &body);
            if repinned {
                self.repins.remove(id);
            }
        }
        self.finish_worker_admission(&Self::turn_admission_key(id, reply_id));
        self.listen(id);
        self.push(id, Some(reply_id), true);
        Ok(())
    }

    /// The session's parts and what this message added around the words that asked for the reply.
    fn record_given(&mut self, conv: &str, reply: &str, mut given: Vec<sent::Given>, body: &str) {
        let asked = self.convs.get(conv).and_then(|c| {
            let at = c.messages.iter().position(|m| m.id == reply)?;
            c.messages[..at].iter().rfind(|m| m.role == Role::User)
        });
        let asked = asked.filter(|m| m.wake.is_none()).map(|m| m.text.clone());
        given.extend(sent::around(asked.as_deref(), body));
        self.record_sent(conv, reply, given);
    }

    fn launch(&mut self, conv: &str, pick: &Pick) -> Result<bool, String> {
        self.launch_session(conv, pick, kits::SessionStart::Turn)
    }

    fn launch_session(&mut self, conv: &str, pick: &Pick, mode: kits::SessionStart) -> Result<bool, String> {
        if self.conversation_project_paused(conv) {
            return Err("reason.project.paused".into());
        }
        if mode == kits::SessionStart::Compact && self.convs.get(conv).is_some_and(|c| c.temporary) {
            // Temporary native sessions cannot be resumed into a new process for compaction.
            return Err("error.compact.busy".into());
        }
        if self.rewind_blocked(conv) {
            return Err("error.rewind.busy".into());
        }
        self.tick += 1;
        // Rule 2 of docs/product/models.md: a CLI never starts on its own default model or effort. A choice with none (Claude
        // without a model, ChatGPT before its models are listed) takes the default the engine would show, so it is also what
        // an open process is compared with below.
        let resolved = pick.resolved(self.codex_recommended.as_deref(), &self.codex_models);
        let pick = &resolved;
        let cli = self.opts.clis.get(&pick.vendor).cloned();
        let settings = self.store.settings();
        let publish_protected = self.project_requires_publish_approval(conv);
        let permissions = project_guard::publication_mode(self.access(conv), publish_protected);
        if pick.vendor == Vendor::Gemini {
            // ACP's default mode does not guarantee a permission request for every command.
            if publish_protected {
                return Err("error.antigravity.publishApproval".into());
            }
            if !permissions.supports_antigravity() {
                return Err("error.antigravity.permissions".into());
            }
        }
        let research = self.convs.get(conv).and_then(|c| research::phase(&c.messages, permissions));
        let mut flags = match &cli {
            Some(cli) if pick.vendor.driver() == Vendor::Claude => self.claude_flags_for(cli),
            _ => Default::default(),
        };
        // In Auto another model of the maker's judges each action. Here the same model would judge itself.
        flags.auto_mode &= pick.vendor != Vendor::Local;
        // Only Claude Code can lack a mode; its flags come from its own help, so a mode that appears later starts a new process.
        let runs = if pick.vendor.driver() == Vendor::Claude { permissions.for_claude(flags) } else { permissions };
        // Every turn checks the working folder again, also when the process of an earlier turn is reused: a link inside the path
        // may have been pointed somewhere else since.
        let cwd = match self.convs.get(conv).ok_or_else(|| "error.conversationGone".to_string()).and_then(|c| self.cwd_of(c)) {
            Ok(cwd) => cwd,
            Err(error) => {
                if let Some(l) = self.retire(conv) {
                    l.session.close();
                }
                return Err(error);
            }
        };
        // Read at every turn: a settings file that appeared or changed since the process started starts a new one.
        let mut tuning = self.session_tuning(conv, pick.vendor, Some(&cwd));
        // Its server first: another address or another size of context is another session, as any other setting is.
        if pick.vendor == Vendor::Local {
            tuning.local = Some(self.serve(conv, pick.model.as_deref())?);
        }
        // The asynchronous check retries launch; keep its original snapshot instead of reading again.
        let facts = if mode == kits::SessionStart::Turn && !self.kit_checks.get(conv).is_some_and(|check| check.rules_refreshed) {
            self.refresh_rules(conv)
        } else {
            None
        };
        let group = if self.convs.get(conv).is_some_and(|c| c.area == Area::Chat) { self.group_for(conv)? } else { None };
        let group_context = group.as_ref().map(|g| (g.instructions.clone(), g.files.iter().map(|f| f.id.clone()).collect::<Vec<_>>()));
        let native_goal = self
            .convs
            .get(conv)
            .filter(|_| pick.vendor == Vendor::Codex)
            .and_then(|c| c.codex_goal_intent.as_ref().filter(|intent| c.resumable(Vendor::Codex) == Some(&intent.thread)))
            .map_or(NativeGoalOpen::Ordinary, |intent| if intent.hold { NativeGoalOpen::CheckStopped } else { NativeGoalOpen::Rearm });
        let codex_goal_held = native_goal == NativeGoalOpen::CheckStopped;
        let own_identity = {
            let c = self.convs.get(conv).ok_or("error.conversationGone")?;
            self.own_identity(c.area, permissions, &self.project_disabled_servers(c.project_id.as_deref()))
        };
        let prepared_tools = if mode == kits::SessionStart::Turn && self.live.get(conv).is_some_and(|l| l.prepared) {
            let (mut delivery, report) = self.choose_session_tools(conv, pick.vendor, permissions, &cwd);
            if pick.vendor.driver() == Vendor::Claude && !flags.plugin_dir {
                delivery.without_plugin();
            }
            Some((delivery, report))
        } else {
            None
        };
        let computer_allowed = self.computer_allowed(conv, pick.vendor, permissions);
        if let Some(l) = self.live.get_mut(conv) {
            if !l.retiring
                && (!l.computer || computer_allowed)
                && (l.computer_due || !computer_allowed || mode != kits::SessionStart::Turn)
                && l.vendor == pick.vendor
                && l.model == pick.model
                && l.effort == pick.effort
                && Some(&l.cli) == cli.as_ref()
                && l.permissions == permissions
                && l.research == research
                && l.codex_goal_held == codex_goal_held
                && l.tuning == tuning
                && l.runs == runs
                && l.cwd == cwd
                && l.group_context == group_context
                && l.own_identity == own_identity
                && prepared_tools.as_ref().is_none_or(|(delivery, _)| {
                    pick.vendor != Vendor::Codex && kits::session_tool_identity(pick.vendor, delivery) == l.kit_identity
                })
            {
                if let Some((delivery, kit)) = &prepared_tools {
                    l.tool_kit = kit.clone();
                    l.project_stacks.clone_from(&delivery.manifest_stacks);
                    l.kit_disabled_servers.clone_from(&delivery.disabled_servers);
                    if l.kit_index_in_input {
                        let c = &self.convs[conv];
                        let resources = kits::resume_resources(
                            kits::text_resources(pick.vendor, c.area, delivery),
                            c.session_kits.get(&pick.vendor),
                            c.resumable(pick.vendor),
                            c.session_resource_digests.get(&pick.vendor),
                        );
                        let digest = kits::resource_digest(resources.as_deref());
                        l.kit_resources = kits::resources_changed(
                            c.session_kits.get(&pick.vendor),
                            c.resumable(pick.vendor),
                            &kit.ids,
                            &l.kit_identity,
                            c.session_resource_digests.get(&pick.vendor),
                            &digest,
                        )
                        .then(|| resources.clone())
                        .flatten();
                        l.kit_index_note = resources;
                        l.kit_resource_digest = Some(digest);
                        l.guide = kits::LiveGuide::start(
                            delivery.guide.note(),
                            mode,
                            true,
                            c.session_kits.get(&pick.vendor),
                            c.resumable(pick.vendor),
                            c.session_guide_digests.get(&pick.vendor),
                        );
                    }
                }
                if mode != kits::SessionStart::Prepare {
                    l.prepared = false;
                }
                l.used = self.tick; // most recently used
                return Ok(false);
            }
            let research_backend = (l.vendor == Vendor::Codex && l.research != research)
                .then_some((settings.user_hooks() && l.permissions.guarded(), l.permissions));
            if let Some(l) = self.retire(conv) {
                l.session.retire();
            }
            if let Some((user_hooks, permissions)) = research_backend {
                let area = self.convs.get(conv).ok_or("error.conversationGone")?.area;
                self.retire_codex_server((area, user_hooks, permissions));
            }
        }
        let (mut project_tools, mut tool_kit) = self.checked_session_tools(conv, pick.vendor, permissions, &cwd, facts)?;
        // A skills folder Faber cannot cover (R606): a tool that reads `.agents/skills` itself is not started in it, since
        // Faber could not tell it everything to skip.
        if pick.vendor.driver() != Vendor::Claude && project_tools.project_skills.as_ref().is_some_and(|skills| skills.uncovered) {
            return Err("error.skills.uncovered".into());
        }
        if pick.vendor.driver() == Vendor::Claude && !flags.plugin_dir {
            project_tools.without_plugin();
        }
        let computer_due = mode == kits::SessionStart::Turn && computer_allowed;
        let computer = self.computer_launch(conv, &mut project_tools, computer_due);
        let c = self.convs.get(conv).ok_or("error.conversationGone")?;
        if let Some(why) = self.computer_withheld(pick.vendor, c.area, permissions) {
            tool_kit.error = Some(why.into());
        }
        let group_instructions = group.as_ref().map(|g| g.instructions.clone()).filter(|s| !s.is_empty());
        let group_files = self.group_files(group.as_ref(), &cwd)?;
        let cwd_used = cwd.clone();
        let cli = cli.ok_or("error.notConnected")?;
        let mut spawn = spawner(&self.opts.spawn, &cli);
        if pick.vendor == Vendor::Local {
            spawn = self.local_spawner(spawn)?;
        }
        self.next_sid += 1;
        let sid = self.next_sid;
        let me = self.me.clone();
        let key = conv.to_string();
        // The last driver callback also ends its run on panic or task cancellation.
        struct DriverEnd {
            me: std::sync::Weak<slow_lock::Timed<Core>>,
            key: String,
            sid: u64,
            runtime: tokio::runtime::Handle,
        }
        impl Drop for DriverEnd {
            fn drop(&mut self) {
                let (me, key, sid) = (self.me.clone(), self.key.clone(), self.sid);
                // A callback can be dropped with Core locked, so cleanup must not wait here.
                self.runtime.spawn(async move {
                    if let Some(core) = me.upgrade() {
                        core.lock().unwrap_or_else(|e| e.into_inner()).handle(
                            &key,
                            sid,
                            EngineEvent::Error { message: "error.driverStopped".into(), fatal: true },
                        );
                    }
                });
            }
        }
        let end = DriverEnd { me, key, sid, runtime: self.opts.runtime.clone() };
        let prepare_failures = c.area == Area::Project && !c.temporary;
        let sink: EventSink = Arc::new(move |e| {
            if let Some(core) = end.me.upgrade() {
                let failure_tail = match &e {
                    EngineEvent::ToolResult(crate::events::ToolResult { ok: false, declined: false, text, .. }) if prepare_failures => {
                        siblings::retained_failure_tail(text)
                    }
                    _ => None,
                };
                core.lock().unwrap_or_else(|e| e.into_inner()).handle_with_failure_tail(&end.key, end.sid, e, failure_tail);
            }
        });
        // The hooks switch matters only while asking; with full access the person's hooks always run, as in the CLI itself.
        let user_hooks = settings.user_hooks() && permissions.guarded() && !publish_protected;
        let pending_fork = c.native_fork.as_ref().filter(|fork| fork.vendor == pick.vendor).map(|fork| fork.point.clone());
        let mut resume = c.resumable(pick.vendor).cloned().or_else(|| pending_fork.as_ref().map(|point| point.session.clone()));
        let previous_kit = match c.session_kits.get(&pick.vendor) {
            Some((id, ids, _)) if Some(id) == resume.as_ref() => {
                Some(crate::tools::kits::Report { ids: ids.clone(), ..Default::default() })
            }
            Some(_) => None,
            None => {
                c.messages.iter().rev().find(|m| m.vendor == Some(pick.vendor) && m.tool_kit.is_some()).and_then(|m| m.tool_kit.clone())
            }
        };
        let area = c.area;
        let guarded_copy = self.guarded_copy(conv, pick.vendor, permissions);
        let leave_plan = c.codex_plan && permissions != Permissions::Plan;
        // The conversation's own name, fixed when it began: a rename in Settings never reaches a conversation under way.
        let user_name = c.user_name.clone();
        let project_id = c.project_id.clone();
        let saved_identity = self
            .convs
            .get(conv)
            .and_then(|c| c.session_kits.get(&pick.vendor))
            .filter(|(id, _, _)| Some(id) == resume.as_ref())
            .map(|(_, _, identity)| identity.clone());
        let previous_identity = saved_identity.clone().flatten();
        let disabled_servers = self.session_disabled_servers(project_id.as_deref(), pick.vendor);
        let saved_ids = previous_kit.as_ref().map(|kit| kit.ids.as_slice()).unwrap_or_default();
        // Retaining a native server also verifies its files and can discover a new revocation.
        let current_servers = crate::own_launch::joined(
            self.catalog_store().server_identity_for(saved_ids, area, permissions, &disabled_servers),
            own_identity.as_deref(),
        );
        if tool_kit.error.is_none() {
            let catalog = self.catalog_store();
            tool_kit.error = catalog.preparation_error().or_else(|| saved_ids.iter().find_map(|id| catalog.item_status(id)));
        }
        let revoked_servers = previous_identity.as_deref().is_some_and(|old| old.starts_with("servers:") && old != current_servers);
        let mut kit_identity = if pick.vendor == Vendor::Codex && !project_tools.catalog_ready && !revoked_servers {
            previous_identity.clone()
        } else if pick.vendor == Vendor::Codex {
            project_tools.server_identity()
        } else {
            kits::session_tool_identity(pick.vendor, &project_tools)
        };
        // Skills can join a resumed turn; only known changes to the native server configuration require a new thread.
        let card = project_tools.start_card.take();
        let (start_card, card_reset) = kits::session_card(
            if pick.vendor == Vendor::Local { card.as_deref().map(crate::project::rules::card_on_this_pc) } else { card },
            c.session_start_cards.get(&pick.vendor),
            resume.as_ref(),
            c.messages.len() > 2,
            mode,
        );
        project_tools.start_card = start_card.clone();
        let protected = match project_id.as_deref() {
            Some(project) if area == Area::Project => never_touch(&self.store, &mut self.protected_seen, project, &cwd),
            _ => vec![],
        };
        let kit_reset = (c.temporary && c.messages.len() > 2)
            || card_reset
            || (mode != kits::SessionStart::Compact
                && pick.vendor == Vendor::Codex
                && (project_tools.catalog_ready || revoked_servers)
                && resume.is_some()
                && saved_identity
                    .as_ref()
                    .is_some_and(|key| key.as_deref().is_some_and(|identity| identity.starts_with("servers:")) && key != &kit_identity));
        if kit_reset {
            resume = None;
        }
        let resumed = resume.is_some();
        let native_point = pending_fork.filter(|point| resume.as_ref() == Some(&point.session));
        let native_goal = if resumed && native_point.is_none() { native_goal } else { NativeGoalOpen::Ordinary };
        let codex_goal_held = native_goal == NativeGoalOpen::CheckStopped;
        if native_point
            .as_ref()
            .is_some_and(|point| !point.valid(pick.vendor) || pick.vendor.driver() == Vendor::Claude && !self.claude_fork)
        {
            return Err("error.sessionLost".into());
        }
        let resources = kits::text_resources(pick.vendor, area, &project_tools);
        let c = &self.convs[conv];
        let kit_index_note = kits::resume_resources(
            resources,
            c.session_kits.get(&pick.vendor),
            resume.as_ref(),
            c.session_resource_digests.get(&pick.vendor),
        );
        let kit_index_in_input = pick.vendor != Vendor::Codex || resumed;
        let project_stacks = project_tools.manifest_stacks.clone();
        let kit_disabled_servers = project_tools.disabled_servers.clone();
        let mut kit_resource_digest = Some(kits::resource_digest(kit_index_note.as_deref()));
        let kit_resources = if mode == kits::SessionStart::Compact
            || !kits::resources_changed(
                self.convs.get(conv).and_then(|c| c.session_kits.get(&pick.vendor)),
                resume.as_ref(),
                &tool_kit.ids,
                &kit_identity,
                self.convs.get(conv).and_then(|c| c.session_resource_digests.get(&pick.vendor)),
                kit_resource_digest.as_deref().expect("current resources have a digest"),
            ) {
            None
        } else if kit_index_in_input {
            kit_index_note.clone()
        } else {
            None
        };
        let guide = kits::LiveGuide::start(
            project_tools.guide.note(),
            mode,
            kit_index_in_input,
            self.convs.get(conv).and_then(|c| c.session_kits.get(&pick.vendor)),
            resume.as_ref(),
            self.convs.get(conv).and_then(|c| c.session_guide_digests.get(&pick.vendor)),
        );
        if mode == kits::SessionStart::Compact {
            tool_kit = previous_kit.unwrap_or_default();
            kit_identity = previous_identity;
            kit_resource_digest = self
                .convs
                .get(conv)
                .filter(|_| saved_identity.is_some())
                .and_then(|c| c.session_resource_digests.get(&pick.vendor))
                .cloned();
        }
        if let Some(project) = project_id.as_deref().and_then(|id| self.store.projects().into_iter().find(|p| p.id == id)) {
            let added = project_tools.launches().map(|s| s.name.clone()).collect();
            self.mcp_servers.insert(
                (project.id, pick.vendor),
                mcp_servers::Reading { sid, conversation: conv.into(), added, servers: vec![], read_at: None, cwd: cwd.clone() },
            );
        }
        let (model, effort) = (pick.model.clone(), Some(pick.effort.clone()));
        let helper = self.offers_helper(area, pick.vendor);
        let subagents = (!publish_protected && pick.vendor != Vendor::Local)
            .then(|| self.subagent_models(conv, helper, pick.vendor, model.as_deref()))
            .flatten();
        // Codex keeps dynamic tools with its thread; register project capabilities once and gate calls by the live mode.
        let tool_mode = if pick.vendor == Vendor::Codex && area == Area::Project { Permissions::FullAccess } else { permissions };
        // Every tool is read at a home PC's speed before the first word: a model on this PC gets the helper and the checks.
        let local = pick.vendor == Vendor::Local;
        let browse = !local && self.offers_browser(area, tool_mode);
        let conversations = !local && siblings::offers(area) && !self.bench.off(BenchPart::Delegation);
        // Only the person's own project conversation leads a team: a team member or a goal's fix never starts one of its own.
        let leads = conversations && self.convs.get(conv).is_some_and(|c| c.started_by.is_none() && c.goal_fix.is_none());
        let verify = self.offers_verify(area, tool_mode);
        let progress = !local && area == Area::Project;
        let faber = !local && self.offers_faber();
        let launch_tuning = self.bench.launch_tuning(Tuning { publish_approval: publish_protected, ..tuning.clone() });
        let identity = crate::proc::ConversationIdentity::new(conv)?;
        self.rewind_session_started(conv, sid, cwd_used.clone());
        let faber_tools: Vec<&str> = [
            ("helpers", helper == crate::helper::Helper::Offers),
            ("browser", browse),
            ("conversations", conversations),
            ("checks", verify && !launch_tuning.bench_checks_off),
            ("plan", progress),
            ("commands", faber),
            ("views", !local && crate::show_view::offered(false, helper)),
        ]
        .into_iter()
        .filter(|(name, on)| *on && (area == Area::Project || matches!(*name, "views" | "commands")))
        .map(|(name, _)| name)
        .collect();
        let servers = project_tools
            .launches()
            .filter(|s| match pick.vendor {
                Vendor::Claude | Vendor::Local => {
                    crate::claude::offers_servers(area, permissions) && !project_tools.disabled_servers.contains(&s.name)
                }
                Vendor::Codex => !project_tools.disabled_servers.contains(&s.name),
                Vendor::Gemini => true,
            })
            .map(sent::server)
            .collect::<Vec<_>>();
        let mode_name = serde_json::to_value(runs).ok().and_then(|mode| mode.as_str().map(String::from)).unwrap_or_default();
        let mut given = vec![];
        let session = match pick.vendor {
            Vendor::Gemini => {
                let options = crate::agy::session::AgyOptions {
                    bin: cli.command.clone(),
                    cwd,
                    data: self.opts.data_dir.clone(),
                    model,
                    effort: pick.effort.clone(),
                    resume,
                    permissions,
                    builtin: std::env::current_exe().ok().map(|command| {
                        (
                            command,
                            if area == Area::Project {
                                crate::helper::Tools {
                                    helper: helper == crate::helper::Helper::Offers,
                                    browse,
                                    conversation: conversations,
                                    verify,
                                    map: verify,
                                    progress,
                                    faber,
                                    views: true,
                                    // The team tool belongs to Faber helpers. Antigravity is not a helper target yet.
                                    ..Default::default()
                                }
                            } else {
                                crate::helper::Tools { views: true, ..Default::default() }
                            },
                        )
                    }),
                    leads,
                    // The same persona and chat-group instructions Claude and Codex get (2026-11-30 audit: Antigravity got none).
                    persona: (!launch_tuning.bench_persona_off).then(|| {
                        let mut words = crate::persona::persona(&crate::persona::PersonaInput {
                            name: user_name.as_deref(),
                            tuning: &launch_tuning,
                            research,
                        });
                        if let Some(instructions) = &group_instructions {
                            words.push_str("\n\nThe person's instructions for this chat group:\n");
                            words.push_str(instructions);
                        }
                        words
                    }),
                    skills_off: project_tools.project_skills.as_ref().map(|skills| skills.off_names.clone()).unwrap_or_default(),
                    own_config: project_tools.own_config,
                    spawn,
                };
                let tools = options.builtin.as_ref().map(|(_, tools)| *tools).unwrap_or_default();
                given = sent::antigravity(options.persona.as_deref(), &tools, options.leads, resumed);
                agy::start_conversation_agy(identity, options, &project_tools.launches().cloned().collect::<Vec<_>>(), sink)?
            }
            Vendor::Claude | Vendor::Local => {
                let launch = ClaudeLaunch {
                    temporary: self.convs.get(conv).is_some_and(|c| c.temporary),
                    helper,
                    browse,
                    conversations,
                    leads,
                    verify,
                    progress,
                    faber,
                    area,
                    model,
                    effort,
                    resume,
                    user_hooks,
                    permissions,
                    instructions: None,
                    research,
                    group_instructions,
                    user_name,
                    flags,
                    // The live session keeps `tuning` without them, so its reuse check reads the settings alone.
                    tuning: Tuning { protected: protected.clone(), ..launch_tuning },
                    tools: project_tools,
                    subagents: subagents.clone(),
                };
                given = sent::claude(&launch);
                start_conversation_claude_native(
                    identity,
                    ClaudeOptions { bin: cli.command.clone(), cwd, launch, spawn, sandbox: self.opts.clis.get(&Vendor::Codex).cloned() },
                    sink,
                    native_point.as_ref(),
                    self.claude_fork,
                    guarded_copy,
                )?
            }
            Vendor::Codex => {
                let command_spawn = self.opts.spawn.clone();
                let title = self.convs.get(conv).map(|c| c.title.clone());
                let temporary = self.convs.get(conv).is_some_and(|c| c.temporary);
                let before_turn = self
                    .convs
                    .get(conv)
                    .and_then(|c| c.rewind_native.as_ref())
                    .filter(|native| resume.as_ref() == Some(&native.thread))
                    .map(|native| native.before_turn.clone());
                let thread = CodexThread {
                    temporary,
                    title,
                    helper,
                    browse,
                    conversations,
                    leads,
                    verify,
                    progress,
                    faber,
                    cwd,
                    model,
                    effort,
                    resume,
                    instructions: None,
                    research,
                    group_instructions,
                    user_name,
                    permissions,
                    leave_plan,
                    tuning: Tuning { protected: protected.clone(), ..launch_tuning },
                    subagents: subagents.clone(),
                };
                given = sent::codex(area, &thread, &project_tools);
                self.open_codex(
                    area,
                    user_hooks,
                    permissions,
                    &cli,
                    CodexOpen {
                        thread,
                        sink,
                        tools: Some(project_tools),
                        identity: Some(crate::codex::ThreadIdentity { identity, spawn: command_spawn, native_goal }),
                        before_turn,
                        native_fork: native_point,
                    },
                )
            }
        };
        if !faber_tools.is_empty() {
            given.push(sent::named("faberTools", faber_tools.join(",")));
        }
        given.extend(servers);
        given.push(sent::named("mode", mode_name));
        self.worker_memory.registry.register(session.owned_tree());
        match subagents {
            Some(team) => self.subagents.insert(conv.to_string(), (sid, team)),
            None => self.subagents.remove(conv),
        };
        let session = if pick.vendor == Vendor::Local { self.until_loaded(session) } else { session };
        self.live.insert(
            conv.to_string(),
            Live {
                start_card,
                protected,
                tool_kit,
                kit_identity,
                kit_resource_digest,
                digests_pending: false,
                guide,
                kit_pending: mode != kits::SessionStart::Compact,
                prepared: mode != kits::SessionStart::Turn,
                kit_resources,
                kit_index_note,
                kit_index_in_input,
                project_stacks,
                kit_disabled_servers,
                computer,
                computer_due,
                own_identity,
                group_files: Some(group_files),
                group_context,
                vendor: pick.vendor,
                model: pick.model.clone(),
                running: None,
                capabilities: Default::default(),
                ended: None,
                overload_retries: 0,
                overload_wait: None,
                effort: pick.effort.clone(),
                sid,
                session,
                turn: None,
                parent_reported: None,
                break_pending: false,
                answer_started: false,
                trailer: Default::default(),
                settled: false,
                open_tools: Vec::new(),
                used: self.tick,
                cli,
                resumed,
                permissions,
                tuning,
                research,
                retiring: false,
                codex_goal_held,
                idle_period: None,
                runs,
                cwd: cwd_used,
                visual_root: None,
                by_hand: false,
                approved: false,
                started: 0.0,
                served: false,
                steering: vec![],
                given,
                held: None,
                unsaved_session: None,
            },
        );
        // Transfer preparation to the live thread before checking whether its shared server is unused.
        self.release_codex_preparation(conv);
        // shortcut: a count bounds warm processes, replace with a measured RAM budget when available.
        while self.live.values().filter(|l| l.vendor.driver() == Vendor::Claude).count() > self.opts.max_warm {
            let Some(oldest) = self
                .live
                .iter()
                .filter(|(id, l)| l.vendor.driver() == Vendor::Claude && l.sid != sid && self.session_idle(id))
                .min_by_key(|(_, l)| l.used)
                .map(|(id, _)| id.clone())
            else {
                break;
            };
            if let Some(l) = self.retire(&oldest) {
                l.session.retire();
            }
        }
        // A process started early (while the user types) closes too if the message never comes.
        self.refresh_running();
        Ok(kit_reset)
    }

    fn blank(&mut self, area: Area, project_id: Option<String>) -> String {
        self.blank_as(new_id(), area, project_id)
    }

    fn blank_as(&mut self, id: String, area: Area, project_id: Option<String>) -> String {
        let at = now();
        let c = Conversation {
            follow_ups: vec![],
            commands: BTreeMap::new(),
            id,
            title: String::new(),
            titled_by_faber: false,
            temporary: false,
            temporary_attachments: vec![],
            choice: None,
            area,
            project_id,
            working_folder: None,
            project_start_pending: area == Area::Project,
            copy: None,
            earlier: 0,
            sessions: BTreeMap::new(),
            session_kits: BTreeMap::new(),
            session_start_cards: BTreeMap::new(),
            session_resource_digests: BTreeMap::new(),
            session_guide_digests: BTreeMap::new(),
            tentative: BTreeMap::new(),
            command_gate: false,
            codex_plan: false,
            codex_goal_intent: None,
            cost_base: BTreeMap::new(),
            allow_always: None,
            allow_always_epochs: BTreeMap::new(),
            access: None,
            branch_of: None,
            summary_origin: None,
            started_by: None,
            delegated_skills: Vec::new(),
            pending_parent_report: false,
            empty_ends: vec![],
            waiting_on: None,
            goal_fix: None,
            spent_usd: 0.0,
            estimate: None,
            user_name: self.store.settings().user_name.and_then(|name| clean_name(&name)),
            persona_version: Some(crate::persona::VERSION),
            created_at: at,
            updated_at: at,
            queued: Vec::new(),
            keep_going: None,
            bigger_offered: false,
            archived_at: None,
            pinned_at: None,
            ended: None,
            plan: None,
            stuck: None,
            context: None,
            fresh_after: None,
            messages: Default::default(),
            piece_values: vec![],
            browser: None,
            rewind_notice: None,
            rewind_summary: None,
            rewind_native: None,
            native_fork: None,
            reported: (None, None),
            compacting: false,
            stopped: false,
            send_after_stop: None,
        };
        let id = c.id.clone();
        self.convs.insert(id.clone(), c);
        id
    }

    /// A send the person made on the screen (or Faber on the screen's behalf): it may close the temporary Chat left open.
    fn send(&mut self, req: SendRequest, wake: Option<Wake>) -> Result<String, String> {
        self.send_task(req, wake, None, true)
    }

    /// `screen` says the person's own action on the screen sends it. Only such a send closes another temporary Chat: an agent
    /// starting a conversation never deletes one the person has open (R585).
    pub(super) fn send_task(&mut self, req: SendRequest, wake: Option<Wake>, task: Option<&str>, screen: bool) -> Result<String, String> {
        if self.installing {
            return Err("error.update.activeOperations".into());
        }
        self.validate_research(&req.text)?;
        let from_person = wake.is_none() && task.is_none();
        let mut req = self.own_cli(req);
        let existing = req.conversation_id.as_deref().and_then(|id| {
            self.load(id).map(|c| {
                // A send queued behind a move may still carry the screen's old area and project.
                req.area = c.area;
                req.project_id = c.project_id.clone();
                c.id.clone()
            })
        });
        if req.area == Area::Project {
            self.check_project_folder(req.project_id.as_deref())?;
        }
        let publish_protected = self.publish_approval_for_project(req.project_id.as_deref());
        let fallback =
            self.fallback_model(&req.choice, publish_protected).ok_or_else(|| self.nobody_answers(&req.choice, publish_protected))?;
        let begun = existing.as_ref().and_then(|id| self.convs.get(id)).is_some_and(|c| !c.messages.is_empty());
        let first = (!begun).then_some((req.text.as_str(), req.images.len() + req.files.len()));
        let fallback = self.unjudged(req.area, &fallback, first);
        if existing.as_ref().is_some_and(|id| self.rewind_blocked(id)) {
            return Err("error.rewind.busy".into());
        }
        if let Some(id) = &existing {
            self.look_used(id, &req.text);
        }
        if let Some(id) = &existing
            && (self.live.get(id).is_some_and(|l| l.turn.is_some())
                || self.checks_running(id)
                || self
                    .convs
                    .get(id)
                    .is_some_and(|c| c.compacting || c.messages.last().is_some_and(|m| m.status == Some(Status::Streaming))))
        {
            return self.enqueue(id, req);
        }
        let first = existing.is_none();
        let draft = self.draft.clone().filter(|d| self.convs.get(d).is_some_and(|c| c.area == req.area && c.project_id == req.project_id));
        let id = match existing {
            Some(id) => id,
            None => match draft {
                Some(d) => {
                    self.draft = None;
                    d
                }
                None => self.blank(req.area, req.project_id.clone()),
            },
        };
        self.load(&id).ok_or("error.conversationGone")?;
        if screen {
            self.close_other_temporary(&id);
        }
        let saved = if req.files.is_empty() {
            vec![]
        } else {
            let root = if req.area == Area::Chat {
                self.cwd_of(self.convs.get(&id).ok_or("error.conversationGone")?)?
            } else {
                self.opts.data_dir.clone()
            };
            let dir = if req.area == Area::Chat { root.join("attachments") } else { root.join("attachments").join(&id) };
            let files = self.save_attachments(&id, &root, &dir, &req.files)?;
            if files.len() != req.files.len() {
                return Err("error.projectSandbox".into());
            }
            files
        };
        let at = now();
        let auto = req.choice.vendor == "auto";
        // The level this turn runs (board F08): a new conversation's own, or research's Plan, both applied in the write below.
        let level = match self.new_access.filter(|_| first) {
            _ if research::question(&req.text).is_some() => Permissions::Plan,
            Some(level) => level,
            None => self.access(&id),
        };
        let (fallback, route) = if auto { self.auto_picks(&id, level, fallback)? } else { (fallback, None) };
        let keep_antigravity = auto && !publish_protected && self.antigravity_ready_in(level);
        let c = self.convs.get_mut(&id).ok_or("error.conversationGone")?;
        let previous = (c.messages.len(), c.title.clone(), c.choice.clone(), c.updated_at, c.stopped, c.copy.clone(), c.waiting_on.clone());
        let reopened = archive::reopen(c);
        c.choice = Some(Choice { effort: (!auto).then(|| req.choice.effort.unwrap_or_default()), ..req.choice.clone() });
        let routing = route.is_some();
        let pick = match &route {
            Some(Some(before)) => before.clone(),
            Some(None) => fallback.clone(),
            None if auto => auto_before(c, self.live.get(&id))
                .filter(|p| self.opts.clis.contains_key(&p.vendor) && (p.vendor != Vendor::Gemini || keep_antigravity))
                .unwrap_or_else(|| fallback.clone()),
            None => fallback.clone(),
        };
        if c.title.is_empty() {
            c.title = title::fallback(&req.text, self.store.settings().language.as_deref().unwrap_or("en"));
            c.titled_by_faber = true;
        }
        let data_dir = self.opts.data_dir.clone();
        let joining_late = !c.temporary
            && c.resumable(pick.vendor).is_none()
            && !native_fork::available(c, pick.vendor)
            && !c.context_messages().is_empty();
        let resent = joining_late && session_was_lost(c, pick.vendor);
        let area = c.area;
        let history = if joining_late { c.context_messages() } else { unheard(c, pick.vendor) }.to_vec();
        // Attached files are saved where the model can open them with its own tools (PDFs, spreadsheets, archives...).
        let name = |p: &Path| p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let shown: Vec<String> = saved
            .iter()
            .map(|p| if c.area == Area::Chat { format!("attachments/{}", name(p)) } else { p.to_string_lossy().into_owned() })
            .collect();
        let text = recovery::with_attachments(research::question(&req.text).unwrap_or(&req.text), c.area, &shown);
        // Prepare the whole turn before recovery, routing or a copy can hold it.
        let request = text.clone();
        let text = if !history.is_empty() && !is_cli_command(pick.vendor, &text) {
            with_history(&history, &text, &|n| attachment_place(area, &data_dir, &id, n))
        } else {
            text
        };
        let mut question = Message::new(new_id(), Role::User, req.text.clone(), at);
        question.wake = wake;
        if let Some(wake) = &question.wake {
            question.acts.push(crate::act::FaberAct::wake(wake, &req.text));
        }
        question.images = (!req.images.is_empty()).then(|| req.images.clone());
        question.attachments = Some(saved.iter().map(|p| name(p)).collect());
        let mut reply = Message::new(new_id(), Role::Assistant, String::new(), at);
        if !routing {
            reply.vendor = Some(pick.vendor);
            reply.model = pick.model.clone();
        }
        reply.reason = Some(if routing { "reason.routing".into() } else { pick.reason.clone() });
        if auto
            && !routing
            && matches!(pick.reason.as_str(), "reason.autoDefault" | "reason.autoOnly" | "reason.autoImmediate" | "reason.autoSimple")
        {
            reply.acts.push(crate::act::FaberAct::route(&pick, crate::act::Actor::Faber));
        }
        reply.note = resent.then(|| "note.historyResent".to_string());
        reply.tools = Some(vec![]);
        reply.status = Some(Status::Streaming);
        reply.finished_at = None;
        let reply_id = reply.id.clone();
        let question_id = question.id.clone();
        if self.sending_outside {
            self.computer_unattended.insert(question_id.clone());
        }
        if let Some(task) = task.and_then(|file| c.follow_ups.iter_mut().find(|t| t.file == file)) {
            task.sent = true;
            task.message = Some(question_id.clone());
        }
        c.stopped = false;
        c.waiting_on = None;
        let had_access = c.access.clone();
        if first && let Some(level) = self.new_access {
            c.access = Some(crate::model::Access::own(level));
        }
        c.messages.push(question);
        c.messages.push(reply);
        c.updated_at = at;
        // Named now, not when Auto's route is back: the screen opens the conversation right after this returns and shows
        // the branch from that snapshot; no event carries the copy later.
        if let Some(plan) = self.copy_plan(&id) {
            self.name_copy(&id, &plan);
        }
        let research = self.plan_research(&id, &req.text);
        let planned = research.is_some();
        if let Err(error) = self.try_save(&id) {
            self.undo_research(&id, research);
            let c = self.convs.get_mut(&id).expect("new turn's conversation exists");
            c.messages.truncate(previous.0);
            (c.title, c.choice, c.updated_at, c.stopped, c.copy) = (previous.1, previous.2, previous.3, previous.4, previous.5);
            c.waiting_on = previous.6;
            c.access = had_access;
            archive::restore(c, reopened);
            if first {
                self.draft = Some(id);
            }
            return Err(error);
        }
        self.command_waits.remove(&id);
        self.sent_draft(&id);
        if previous.0 == 0 && previous.1.is_empty() {
            self.track_title(&id);
        }
        self.clear_older_plan_cards(&id, &reply_id);
        self.list_changed();
        // An open conversation only grows through these events, so the question goes out as well as the answer.
        self.emit_message(&id, &question_id);
        if let Err(error) = self.prepare_research(&id, &req.text, planned) {
            // The intent is already durable: its reply fails, rather than asking the composer to resend it.
            self.given.remove(&id);
            self.halt(&id, &reply_id, "reason.keepGoing.failed");
            self.fail_reply(&id, &reply_id, error);
            return Ok(id);
        }
        self.transfers.insert(
            id.clone(),
            recovery::Transfer {
                reply: reply_id.clone(),
                pick: pick.clone(),
                request,
                text: text.clone(),
                images: req.images.clone(),
                by_hand: !auto,
                approved: None,
                retried: false,
                moving: false,
                check: "glance",
                scope: "tight",
                confidence: 0.95,
            },
        );
        // One read per request (R602): when Auto routes the first request, that single cheap call returns routing, size,
        // risk, clarification and title together, avoiding a second ask-judge call and a third title call. Keep the
        // separate ask_judge only when a test installed `judge_ask` or when Auto's router is disabled/unavailable or has
        // <=1 routable profile (where `route_for` returns None immediately).
        let route_only = route.as_ref().and_then(|before| before.as_ref().map(|p| p.vendor));
        let unified_router = route.is_some()
            && self.judge_ask.is_none()
            && !self.bench.off(BenchPart::Router)
            && !self.given.contains_key(&id)
            && self.turn_route_profiles(&id, route_only).len() > 1;
        let judge = if route.is_some() && !unified_router { self.ask_judge(&id, &req.text, from_person) } else { None };
        let req_text = req.text.clone();
        if let Some(before) = route {
            // A conversation a lead started carries the work it stated: the table picks from that, and nothing is asked.
            let given = self.given.remove(&id).filter(|_| before.is_none());
            let only = before.as_ref().map(|p| p.vendor);
            let file_bytes = req.files.iter().map(|f| f.base64.len() / 4 * 3).sum();
            let reading = self.reading(&id, req.text.chars().count(), req.images.len(), file_bytes, before.as_ref());
            let mut route = match given {
                Some(verdict) => auto::ready(verdict),
                None => self.route_for(&id, &req.text, req.images.len() + req.files.len(), only),
            };
            if before.is_some() {
                let verdict = route.try_recv().ok().flatten();
                let failed = verdict.as_ref().is_some_and(|(v, _)| v.is_none());
                let actor = verdict.as_ref().map(|(_, actor)| actor.clone()).unwrap_or(crate::act::Actor::Faber);
                let routed = verdict.and_then(|(v, _)| v).and_then(|v| {
                    let asked = v.asked;
                    self.last_reads.insert(id.clone(), v);
                    self.table_at(
                        &id,
                        &asked,
                        only,
                        before.as_ref(),
                        self.convs.get(&id).is_some_and(|c| c.area == Area::Project),
                        &reading,
                    )
                });
                self.after_route(&id, &reply_id, routed, (pick, actor, failed), text, req.images);
                return Ok(id);
            }
            self.push(&id, Some(&reply_id), true);
            let (me, conv, images) = (self.me.clone(), id.clone(), req.images);
            tokio::spawn(async move {
                let (result, judged) = tokio::join!(tokio::time::timeout(auto::ROUTE_BUDGET, route), clarify::wait(judge));
                let failed = !matches!(&result, Ok(Ok(None)) | Ok(Ok(Some((Some(_), _)))));
                let verdict = result.ok().and_then(|r| r.ok()).flatten().and_then(|(v, actor)| v.map(|v| (v, actor)));
                if let Some(core) = me.upgrade() {
                    let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                    let still_waiting = core.convs.get(&conv).is_some_and(|c| {
                        !c.stopped && c.messages.last().is_some_and(|m| m.id == reply_id && m.status == Some(Status::Streaming))
                    });
                    if still_waiting {
                        if !unified_router {
                            core.judged(&conv, &reply_id, judged);
                        } else if let Some((read, _)) = &verdict {
                            core.judged_from_one_read(&conv, &reply_id, &req_text, from_person, &read.clarify);
                        }
                        if let Some((read, _)) = &verdict {
                            if let Some(title) = &read.title {
                                core.apply_one_read_title(&conv, title);
                                if read.new_subject {
                                    core.retitle_on_new_subject(&conv, title);
                                }
                            }
                            core.last_reads.insert(conv.clone(), read.clone());
                        }
                    }
                    // The table runs now, on the quota of this moment, not on the quota the user saw while typing. A
                    // conversation under way only moves up.
                    let actor = verdict.as_ref().map(|(_, actor)| actor.clone()).unwrap_or(crate::act::Actor::Faber);
                    let routed = verdict.and_then(|(v, _)| {
                        core.table_at(
                            &conv,
                            &v.asked,
                            only,
                            before.as_ref(),
                            core.convs.get(&conv).is_some_and(|c| c.area == Area::Project),
                            &reading,
                        )
                    });
                    core.after_route(&conv, &reply_id, routed, (pick, actor, failed), text, images);
                }
            });
            return Ok(id);
        }
        if let Err(error) = self.dispatch(&id, &reply_id, &pick, text, req.images, !auto) {
            // The reply never got a CLI: it ends with the error instead of staying in the running list for good.
            self.fail_reply(&id, &reply_id, error.clone());
            return Err(error);
        }
        Ok(id)
    }

    // Edit a message or redo an answer with another model: a new conversation keeps everything before that message,
    // with the chat workspace copied, and sends the new text. The original stays as it was.
    /// A branch keeps the messages before `req.message_id` and sends `req.text` there; `here` keeps that message too and
    /// sends nothing ("Branch from here").
    fn branch(&mut self, req: BranchRequest, copy: Option<(String, crate::project::copy::WorkCopy)>, here: bool) -> Result<String, String> {
        if self.installing {
            return Err("error.update.activeOperations".into());
        }
        let source = self.load(&req.conversation_id).cloned().ok_or("error.messageGone")?;
        if source.temporary {
            return Err("error.messageGone".into());
        }
        let group = if source.area == Area::Chat { self.group_for(&source.id)? } else { None };
        let at = source.messages.iter().position(|m| m.id == req.message_id).ok_or("error.messageGone")?;
        let (id, copy) = copy.map_or_else(|| (new_id(), None), |(id, copy)| (id, Some(copy)));
        let retained = &source.messages[..if here { at + 1 } else { at }];
        let calls: Vec<_> = retained
            .iter()
            .flat_map(|message| message.tools.iter().flatten())
            .filter_map(|tool| tool.transcript.as_ref().map(|status| (tool.id.clone(), status.pages)))
            .collect();
        let details: Vec<_> = retained
            .iter()
            .flat_map(|message| message.tools.iter().flatten())
            .filter_map(|tool| tool.detail.as_ref().map(|detail| (tool.id.clone(), detail.pages)))
            .collect();
        let apps: Vec<_> = retained
            .iter()
            .flat_map(|message| message.tools.iter().flatten())
            .filter_map(|tool| Some((crate::model::app_key(&tool.id), tool.app.as_ref()?.result.as_ref()?.pages)))
            .collect();
        if let Err(fault) = self
            .store
            .transcripts
            .copy_calls(&source.id, &id, &calls)
            .and_then(|()| self.store.transcripts.copy_details(&source.id, &id, &details))
        {
            let _ = self.store.transcripts.remove_conversation(&id);
            return Err(fault.key().into());
        }
        self.copy_pictures(&source.id, &id, retained);
        self.copy_sent(&source.id, &id, retained);
        if source.area == Area::Project
            && let Err(error) = self.copy_project_attachments(&source, &id, &source.messages[..at])
        {
            let _ = std::fs::remove_dir_all(self.opts.data_dir.join("attachments").join(&id));
            let _ = self.store.transcripts.remove_conversation(&id);
            return Err(error);
        }
        let id = self.blank_as(id, source.area, source.project_id.clone());
        let from = self.workspace_of(&source.id);
        if let Some(group) = group {
            self.move_chat_to_group(&id, Some(&group.id))?;
        }
        let to = self.workspace_of(&id);
        let c = self.convs.get_mut(&id).expect("just created");
        c.copy = copy;
        c.title = format!("↳ {}", source.title.trim_start_matches("↳ "));
        c.branch_of = Some(BranchOf { conversation_id: source.id.clone(), message_id: req.message_id.clone() });
        c.working_folder = source.working_folder.clone();
        // The offer was made on the way to these messages; a copy, retry or edit does not get a second one.
        c.bigger_offered = source.bigger_offered;
        // A branch keeps the source's own level, never its grants (board F08).
        c.access = source.access.as_ref().map(|a| crate::model::Access::own(a.level));
        c.messages = source.messages.part(..if here { at + 1 } else { at });
        c.messages.change(unsettled, settle);
        c.messages.change(
            |m| m.closed || m.follow.is_some() || m.lesson.is_some(),
            |m| {
                // A copy never ran, so nothing in it was cut by a close: only the source offers to continue.
                m.closed = false;
                // The pull request stays the source's to follow: two conversations never wake on the same one.
                m.follow = None;
                // The lesson's line and card stay under the answer they came from: its Undo and its buttons act there.
                m.lesson = None;
            },
        );
        let native_vendor = match req.choice.vendor.as_str() {
            "claude" => Some(Vendor::Claude),
            "codex" => Some(Vendor::Codex),
            _ => c.messages.last().and_then(|m| m.vendor),
        };
        if let Some(vendor) = native_vendor {
            native_fork::inherit(&source, c, vendor);
        }
        c.piece_values =
            source.piece_values.iter().filter(|entry| c.messages.iter().any(|message| message.id == entry.message_id)).cloned().collect();
        // A moved project's earlier file cards still belong to its Chat workspace.
        if source.working_folder.is_none() && from.is_dir() {
            copy_dir(&from, &to);
        }
        // A project keeps attached files under its conversation; the messages kept carry their names, so the files come too.
        if source.area == Area::Project {
            let (from, to) = (self.opts.data_dir.join("attachments").join(&source.id), self.opts.data_dir.join("attachments").join(&id));
            let names: Vec<String> = self.convs[&id].messages.iter().flat_map(|m| m.attachments.iter().flatten().cloned()).collect();
            if !names.is_empty() && std::fs::create_dir_all(&to).is_ok() {
                for name in names {
                    let _ = std::fs::copy(from.join(&name), to.join(&name));
                }
            }
        }
        // Apps' results may be large: copied off the lock. No app of the copy is drawn before its own session runs.
        if !apps.is_empty() {
            let (transcripts, from, to, flight) =
                (self.store.transcripts.clone(), source.id.clone(), id.clone(), self.saves.flights.begin());
            self.opts.runtime.spawn_blocking(move || {
                let _flight = flight;
                let _ = transcripts.copy_details(&from, &to, &apps);
            });
        }
        self.note_branch(&id, &source.id);
        if here {
            self.save(&id);
            self.list_changed();
            return Ok(id);
        }
        // The resend carries what the selected message carried: its images and attached files. A chat workspace copy already
        // holds the files, so they are taken out of it and saved again under the same names by the send.
        let picked = &source.messages[at];
        // Counted once the resend is accepted (a retry refused for no subscription or an install running teaches nothing). The
        // route runs later, in a task that needs the lock this call holds, so the retry that completes a habit still gets the
        // stronger pick.
        let lesson = (picked.role == Role::User && source.messages.get(at + 1).is_some_and(|m| m.role == Role::Assistant))
            .then(|| (at == 0 && req.text == picked.text, req.choice.clone()));
        // Retry keeps research approval metadata, without treating edited prompts or ordinary plan retries as research.
        let wake = picked.wake.clone().filter(|_| {
            req.text == picked.text && research::phase(&source.messages[..=at], Permissions::Ask) == Some(crate::persona::Research::Report)
        });
        let images = picked.images.clone().unwrap_or_default();
        let kept =
            if source.area == Area::Chat { from.join("attachments") } else { self.opts.data_dir.join("attachments").join(&source.id) };
        let files: Vec<Attachment> = picked
            .attachments
            .iter()
            .flatten()
            .filter_map(|name| {
                let bytes = std::fs::read(kept.join(name)).ok()?;
                if source.area == Area::Chat {
                    let _ = std::fs::remove_file(to.join("attachments").join(name));
                }
                Some(Attachment { name: name.clone(), base64: base64::engine::general_purpose::STANDARD.encode(bytes) })
            })
            .collect();
        self.save(&id);
        let sent = self.send(
            SendRequest {
                conversation_id: Some(id),
                area: source.area,
                project_id: source.project_id,
                text: req.text,
                images,
                files,
                choice: req.choice,
            },
            wake,
        );
        if sent.is_ok()
            && !source.temporary
            && let Some((again, choice)) = lesson
        {
            self.learn_from_redo(&source.messages[at + 1], again, &choice);
        }
        // The same request asked again says the answer was not the one to learn from.
        if sent.is_ok() && source.messages.get(at + 1).is_some_and(|m| m.lesson.is_some()) {
            self.lesson_retried(&source.id, &source.messages[at + 1].id);
        }
        sent
    }

    // Starts the CLI before the user finishes typing, so the first word arrives sooner.
    fn warm(&mut self, req: WarmRequest) {
        // A fresh temporary session needs its history at dispatch, not an empty warmed session.
        if req.conversation_id.as_deref().is_some_and(|id| self.convs.get(id).is_some_and(|c| c.temporary)) {
            return;
        }
        if self.installing || !self.project_warm_allowed(&req) {
            return;
        }
        let publish_protected = self.publish_approval_for_project(req.project_id.as_deref());
        let Some(fallback) = self.fallback_model(&req.choice, publish_protected) else { return };
        let id = self.draft_for(&req);
        let fallback = if req.choice.vendor == "auto" {
            let Ok(fallback) = self.off_antigravity(self.access(&id), fallback) else { return };
            fallback
        } else {
            fallback
        };
        // A compaction runs without a turn; replacing its process would end it unheard.
        if self.live.get(&id).is_some_and(|l| l.turn.is_some()) || self.compacting(&id) || self.compacts.contains_key(&id) {
            return;
        }
        let pick = match (req.choice.vendor == "auto", self.convs.get(&id)) {
            // The route decides who answers a first message; until then only the router's own process gets ready.
            (true, Some(c)) if c.messages.is_empty() => return self.warm_router(),
            (true, Some(c)) => auto_before(c, self.live.get(&id))
                .filter(|p| {
                    self.opts.clis.contains_key(&p.vendor)
                        && (p.vendor != Vendor::Gemini || (!publish_protected && self.auto_antigravity_ready(Some(&id))))
                })
                .unwrap_or(fallback),
            _ => fallback,
        };
        self.warm_launch(&id, &pick);
    }

    fn warm_launch(&mut self, id: &str, pick: &Pick) {
        // Gigabytes of memory wait for a message, not for a choice in the list.
        if pick.vendor == Vendor::Local {
            return;
        }
        if self.kit_checks.contains_key(id)
            && self
                .convs
                .get(id)
                .is_some_and(|conversation| conversation.messages.last().is_some_and(|message| message.status == Some(Status::Streaming)))
        {
            return;
        }
        // Startup can write project files, so it waits for the sent message's baseline.
        if self.copy_due(id) || self.convs.get(id).is_some_and(|c| c.area == Area::Project || c.working_folder.is_some()) {
            return;
        }
        // Codex can prepare its shared process without freezing a thread's task kit.
        if pick.vendor == Vendor::Codex {
            self.kit_checks.remove(id);
            if let Some(cli) = self.opts.clis.get(&Vendor::Codex).cloned() {
                let settings = self.store.settings();
                let access = self.access(id);
                let key = (Area::Chat, settings.user_hooks() && access.guarded(), access);
                if self.codex_prepared.get(id).is_none_or(|(old, _)| *old != key) {
                    self.release_codex_preparation(id);
                    self.tick += 1;
                    let stamp = self.tick;
                    self.codex_prepared.insert(id.into(), (key, stamp));
                    let (me, id, idle) = (self.me.clone(), id.to_string(), self.opts.idle);
                    self.opts.runtime.spawn(async move {
                        tokio::time::sleep(idle).await;
                        if let Some(core) = me.upgrade() {
                            let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
                            if core.codex_prepared.get(&id) == Some(&(key, stamp)) {
                                core.release_codex_preparation(&id);
                            }
                        }
                    });
                }
                self.codex_server(key.0, key.1, key.2, &cli);
            }
        } else {
            self.release_codex_preparation(id);
            // Claude descriptions are task-independent; only a changed server kit replaces this prepared session at Send.
            if self.launch_session(id, pick, kits::SessionStart::Prepare).is_err_and(|error| error == mcp_servers::CHECK_PENDING) {
                let (key, pick) = (id.to_string(), pick.clone());
                self.after_kit_check(id, move |core| {
                    if !core.closing && !core.installing && core.convs.contains_key(&key) {
                        core.warm_launch(&key, &pick);
                    }
                });
            }
        }
    }

    fn release_codex_preparation(&mut self, id: &str) {
        let Some((key, _)) = self.codex_prepared.remove(id) else { return };
        if !self.codex_prepared.values().any(|(other, _)| *other == key)
            && !self.live.iter().any(|(id, live)| {
                live.vendor == Vendor::Codex && live.permissions == key.2 && self.convs.get(id).is_some_and(|c| c.area == key.0)
            })
        {
            self.retire_codex_server(key);
        }
    }

    /// Throws away the blank conversation being typed, with the CLI that was started for it.
    fn drop_draft(&mut self) {
        if self.draft.as_deref().is_some_and(|id| self.rewind_delete_allowed(id).is_err()) {
            return;
        }
        if let Some(old) = self.draft.take() {
            self.draft_routes.remove(&old);
            self.stop_removed_app(&old);
            self.terminals.end_where(|id| id == old);
            self.kit_checks.retain(|_, check| check.owner != old);
            if let Some(l) = self.retire(&old) {
                l.session.close();
            }
            self.rewind_forget(&old);
            if self.old_inputs_active.contains(&old) {
                self.old_inputs_deleted.insert(old.clone());
            }
            self.convs.remove(&old);
            self.try_seal_rewind(&old);
            let _ = std::fs::remove_dir_all(self.scratch_of(&old));
        }
    }

    /// The conversation a warm-up or a draft route is for: the open one, or the new one being typed.
    fn draft_for(&mut self, req: &WarmRequest) -> String {
        let existing = req.conversation_id.as_deref().and_then(|id| self.load(id).map(|c| c.id.clone()));
        match existing {
            Some(id) => id,
            None => {
                let same = self
                    .draft
                    .as_ref()
                    .and_then(|d| self.convs.get(d))
                    .is_some_and(|c| c.area == req.area && c.project_id == req.project_id);
                if !same {
                    self.drop_draft();
                    self.draft = Some(self.blank(req.area, req.project_id.clone()));
                }
                self.draft.clone().expect("draft set above")
            }
        }
    }

    fn rename(&mut self, id: &str, title: &str) {
        self.titles.remove(id);
        let Some(c) = self.load(id) else { return };
        let title: String = title.chars().filter(|ch| !unseen(*ch)).collect::<String>().trim().chars().take(120).collect();
        if !title.is_empty() {
            c.title = title;
            c.titled_by_faber = false;
        }
        self.save(id);
        self.list_changed();
    }

    fn remove(&mut self, id: &str) -> Result<(), String> {
        // Whatever cannot be written is told with this key. The steps that can fail come first and the ones that forget
        // or rewrite other files come after the record is gone, so a deletion that stops leaves the chat whole.
        const FAILED: &str = "error.chat.deleteFailed";
        self.store.recover_group_move().map_err(|_| FAILED)?;
        self.rewind_delete_allowed(id)?;
        self.stop_conversation_app(id)?;
        let mut groups_before = None;
        if let Ok(mut groups) = self.store.chat_groups() {
            let before = groups.clone();
            for group in &mut groups {
                group.conversation_ids.retain(|chat| chat != id);
            }
            if groups != before {
                self.store.save_chat_groups(&groups).map_err(|_| FAILED)?;
                groups_before = Some(before);
            }
        }
        self.note_turn(id, None, true);
        self.transfers.remove(id);
        self.installs.remove(id);
        self.child_proposals.remove(id);
        self.bigger.remove(id);
        self.plan_returned.remove(id);
        self.stop_helpers(id, true);
        self.close_asides(Some(id));
        self.asides.remove(id);
        self.compacts.remove(id);
        // The live process goes first: a turn still running could write the record again.
        let retired = self.retire(id);
        if let Some(l) = &retired {
            l.session.close();
        }
        // The main file says all of this; a long conversation's earlier messages are not read to delete them.
        let stored = self.store.head(id);
        let temporary = self.convs.get(id).or(stored.as_ref()).is_some_and(|c| c.temporary);
        let existed = stored.is_some() || self.convs.contains_key(id);
        let heir = self.convs.get(id).map_or_else(|| stored.and_then(|c| c.branch_of), |c| c.branch_of.clone());
        let removed = if temporary {
            // An active pager can still write private files outside Core's lock; its recovery record must stay.
            if self.old_inputs_active.contains(id) {
                Err(crate::store::Fault::Write)
            } else {
                self.remove_temporary_attachments(id)
                    .map_err(|_| crate::store::Fault::Write)
                    // Keep the flagged record until every private file is gone, so a failed cleanup can be retried.
                    .and_then(|_| self.store.transcripts.remove_conversation(id))
                    .and_then(|_| self.store.remove_temporary_checked(id))
            }
        } else {
            self.store.remove_checked(id)
        };
        if removed.is_err() {
            // Best effort: the chat stays, so it goes back to its group; if this write fails too the chat stays outside it.
            if let Some(before) = groups_before {
                let _ = self.store.save_chat_groups(&before);
            }
            // The answer that was live was stopped: its reply ends as a stopped one, as when a settings change stops it, so
            // the chat that stays is usable and nothing is left typing.
            if let Some(live) = retired {
                if let Some(message) = live.turn.as_ref().and_then(|turn| self.convs.get_mut(id)?.messages.find_mut(|m| &m.id == turn)) {
                    settle(message);
                }
                self.finish(id, live.turn);
            }
            self.list_changed();
            return Err(FAILED.into());
        }
        self.heard.remove(id);
        self.stop_removed_app(id);
        self.terminals.end_where(|conversation| conversation == id);
        self.after_pictures.remove(id);
        self.titles.remove(id);
        self.last_reads.remove(id);
        self.late_routes.remove(id);
        self.review_depths.remove(id);
        self.lessons.remove(id);
        self.lesson_seen.remove(id);
        self.kit_checks.retain(|_, check| check.owner != id);
        self.saves.completed.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        self.save_failed.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        self.transcript_saved(id);
        self.follows.remove(id);
        self.goals.at.remove(id);
        if existed {
            if let Some(browser) = &self.browser {
                browser.clear_live_reload(id);
            }
            if !temporary {
                self.keep_family(id, heir);
            }
            self.rewind_forget(id);
            self.background.forget_finished(id);
            self.command_waits.remove(id);
            self.draft_routes.remove(id);
            self.given.remove(id);
            if self.old_inputs_active.contains(id) {
                self.old_inputs_deleted.insert(id.to_string());
            }
            self.convs.remove(id);
            self.forget_queued_routes(id);
            self.try_seal_rewind(id);
            // Clearing leftovers is best-effort: the conversation is already gone and nothing reads these folders again.
            if !temporary {
                self.forget_pictures(id);
                self.forget_sent(id);
                let _ = std::fs::remove_dir_all(self.scratch_of(id));
                let _ = std::fs::remove_dir_all(self.opts.data_dir.join("attachments").join(id));
                let _ = self.store.transcripts.remove_conversation(id);
            }
        }
        self.list_changed();
        Ok(())
    }

    /// Where the person's terminal of this conversation opens, and the shell their settings choose.
    fn terminal_place(&mut self, id: &str) -> Result<(PathBuf, String), String> {
        let area = self.load(id).filter(|c| !c.temporary).map(|c| c.area).ok_or("error.conversationGone")?;
        if area != Area::Project {
            return Err("error.terminal.project".into());
        }
        let folder = self.conversation_folder(id).filter(|folder| folder.is_dir()).ok_or("error.workingFolder")?;
        Ok((folder, self.store.settings().terminal_shell()))
    }

    fn terminal(&mut self, id: &str) -> Option<TerminalCommand> {
        let c = self.load(id)?.clone();
        if c.temporary {
            return None;
        }
        let vendor = c.messages.iter().rev().find_map(|m| m.vendor)?;
        let session = c.sessions.get(&vendor)?.clone();
        // Session ids are UUIDs; anything else must never reach a shell.
        if !session.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-') {
            return None;
        }
        // The person's own terminal has neither the server nor its key.
        if vendor == Vendor::Local {
            return None;
        }
        let cli = self.opts.clis.get(&vendor)?.clone();
        let resume = match vendor {
            Vendor::Claude => vec!["--resume".to_string(), session],
            Vendor::Codex => vec!["resume".to_string(), session],
            Vendor::Gemini | Vendor::Local => return None,
        };
        Some(TerminalCommand { command: cli.command, args: cli.prefix.into_iter().chain(resume).collect(), cwd: self.cwd_of(&c).ok()? })
    }

    /// A folder was used: it goes to the top of the recents (a refused one is not kept).
    fn note_folder(&self, path: &str) {
        let mut recents = self.store.recents();
        if recents.used(path).is_some() {
            // Remembering is a courtesy: opening the folder never fails because the list could not be written.
            let _ = self.store.save_recents(&recents);
        }
    }

    /// A damaged list is an error, never an empty one: writing it back would lose every grant and confirmed check.
    fn add_project(&mut self, path: &str) -> Result<Project, String> {
        let mut projects = self.store.projects_checked().map_err(|e| e.key().to_string())?;
        self.note_folder(path);
        if let Some(found) = projects.iter().find(|p| crate::recents::same_place(&p.path, path)) {
            let mut found = found.clone();
            found.set_folder_now(crate::project::folder_now(Path::new(&found.path)));
            return Ok(found);
        }
        let name = Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.to_string());
        let mut project = Project::new(new_id(), name, path.to_string());
        let now = crate::project::folder_now(Path::new(path));
        project.set_folder_now(now);
        projects.push(project.clone());
        self.store.save_projects(&projects).map_err(|e| e.key().to_string())?;
        self.project_states.lock().unwrap_or_else(|e| e.into_inner()).insert(project.id.clone(), now);
        self.list_changed();
        Ok(project)
    }

    /// Points an existing project at a new folder after its folder moved, keeping its id and conversations intact.
    fn repoint_project(&mut self, id: &str, path: &str) -> Result<Project, String> {
        let p = Path::new(path);
        if crate::permissions::forbidden_folder(p) {
            return Err("error.workingFolder".into());
        }
        let now = crate::project::folder_now(p);
        match now.0 {
            FolderState::Present => {}
            FolderState::Disconnected => return Err("error.project.disconnected".into()),
            FolderState::Missing => return Err("error.project.missing".into()),
        }
        let Some(resolved) = crate::recents::resolved(path) else {
            return Err("error.workingFolder".into());
        };
        let mut projects = self.store.projects_checked().map_err(|e| e.key().to_string())?;
        let Some(pos) = projects.iter().position(|p| p.id == id) else {
            return Err("error.project.notFound".into());
        };
        if projects.iter().any(|p| p.id != id && crate::recents::same_place(&p.path, &resolved)) {
            return Err("error.project.changed".into());
        }
        if self.convs.values().any(|conv| conv.project_id.as_deref() == Some(id) && self.running_item(conv).is_some()) {
            return Err("error.project.busy".into());
        }
        let old_path = projects[pos].path.clone();
        let name = Path::new(&resolved).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| resolved.clone());
        projects[pos].path = resolved.clone();
        projects[pos].name = name;
        self.store.save_projects(&projects).map_err(|e| e.key().to_string())?;
        projects[pos].set_folder_now(now);
        let mut recents = self.store.recents();
        if recents.replace_folder(&old_path, &resolved).is_some() {
            let _ = self.store.save_recents(&recents);
        }
        let idle_convs: Vec<String> = self.convs.values().filter(|c| c.project_id.as_deref() == Some(id)).map(|c| c.id.clone()).collect();
        for conv_id in idle_convs {
            if let Some(live) = self.retire(&conv_id) {
                live.session.close();
            }
        }
        self.goals.loaded = None;
        self.mcp_servers.retain(|(project, _), _| project != id);
        self.project_states.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), now);
        self.list_changed();
        Ok(projects.swap_remove(pos))
    }

    pub(super) fn check_project_folder(&mut self, project_id: Option<&str>) -> Result<(), String> {
        let Some(project_id) = project_id else { return Err("error.projectGone".into()) };
        let Some(project) = self.store.projects().into_iter().find(|p| p.id == project_id) else {
            return Err("error.projectGone".into());
        };
        if project.paused {
            return Err("reason.project.paused".into());
        }
        let now = crate::project::folder_now(Path::new(&project.path));
        let changed = {
            let mut map = self.project_states.lock().unwrap_or_else(|e| e.into_inner());
            map.insert(project.id, now) != Some(now)
        };
        if changed {
            self.list_changed();
        }
        match now.0 {
            FolderState::Present => Ok(()),
            FolderState::Disconnected => Err("error.project.disconnected".into()),
            FolderState::Missing => Err("error.project.missing".into()),
        }
    }

    /// Refusal is silent because speculative warm-up has no error channel.
    fn project_warm_allowed(&mut self, req: &WarmRequest) -> bool {
        let (area, project_id) = match req.conversation_id.as_deref().and_then(|id| self.load(id)) {
            Some(c) => (c.area, c.project_id.clone()),
            None => (req.area, req.project_id.clone()),
        };
        if area != Area::Project {
            return true;
        }
        self.check_project_folder(project_id.as_deref()).is_ok()
    }
}

/// Runs the CLI's real executable with its fixed prefix (a script path for npm installs) before the arguments.
fn spawner(base: &Spawner, cli: &Cli) -> Spawner {
    let (base, prefix, command) = (base.clone(), cli.prefix.clone(), cli.command.clone());
    Arc::new(move |_bin, args, cwd| base(&command, &prefix.iter().chain(args).cloned().collect::<Vec<_>>(), cwd))
}

/// Auto keeps a conversation on the model its first message was routed to. A live process keeps the model and the effort it was
/// asked for: the reply shows the model the CLI says it runs, which may be spelled differently, and asking for that spelling
/// would restart the process on a model flag nobody changed (rule 3 of `docs/product/models.md`).
fn same_as_before(c: &Conversation, live: Option<&Live>) -> Option<Pick> {
    ran_before(c, live, |_| true)
}

/// What was said since `vendor` last answered here, for the session it goes back to, when a model on this PC took part
/// (R622): Auto leaves one by itself, so the account must not go on as if those answers were never given. A turn that failed
/// before its first word, and a command of the CLI's own, carried nothing to it.
fn unheard(c: &Conversation, vendor: Vendor) -> &[crate::messages::Shared] {
    let said = c.context_messages();
    let answered = |at: usize| {
        let m = &said[at];
        let asked = said[..at].iter().rfind(|m| m.role == Role::User);
        m.role == Role::Assistant
            && m.vendor == Some(vendor)
            && !(m.status == Some(Status::Error) && m.text.trim().is_empty() && m.tools.as_ref().is_none_or(Vec::is_empty))
            && !asked.is_some_and(|m| is_cli_command(vendor, &m.text))
    };
    let last = (0..said.len()).rev().find(|at| answered(*at));
    let since = last.filter(|_| c.resumable(vendor).is_some()).map_or(&[][..], |at| &said[at + 1..]);
    let others = |m: &crate::messages::Shared| m.role == Role::Assistant && m.vendor.is_some_and(|v| v != vendor);
    let here = vendor == Vendor::Local || since.iter().any(|m| m.vendor == Some(Vendor::Local));
    if here && since.iter().any(others) { since } else { &[] }
}

/// The same for Auto, which never stays on a model of this PC (R622): the account that answered before it goes on.
fn auto_before(c: &Conversation, live: Option<&Live>) -> Option<Pick> {
    ran_before(c, live, |vendor| vendor != Vendor::Local)
}

/// Why the model of an answer was picked. A plan limit writes its wait over that reason; the answer's route act keeps it.
fn picked_for(m: &Message) -> Option<&str> {
    match m.reason.as_deref() {
        Some("reason.waiting") => {
            m.acts.iter().rev().find_map(|a| a.why.as_deref().filter(|w| w.starts_with("reason."))).or(Some("reason.waiting"))
        }
        reason => reason,
    }
}

fn ran_before(c: &Conversation, live: Option<&Live>, counts: impl Fn(Vendor) -> bool) -> Option<Pick> {
    let last = c.messages.iter().rev().find(|m| m.role == Role::Assistant && m.vendor.is_some_and(&counts))?;
    let vendor = last.vendor?;
    let live = live.filter(|l| l.vendor == vendor);
    let effort = live.map_or_else(|| last.effort.clone().unwrap_or_else(|| "medium".into()), |l| l.effort.clone());
    let model = live.map_or_else(|| last.model.clone(), |l| l.model.clone());
    let reason = picked_for(last)
        .map(str::to_string)
        .filter(|r| r != "reason.routing" && !r.starts_with("reason.autoEffort"))
        .or_else(|| last.acts.iter().rev().find_map(|a| a.why.clone().filter(|r| r.starts_with("reason.route."))))
        .unwrap_or_else(|| "reason.autoDefault".into());
    Some(Pick { vendor, model, effort, reason, pace: None })
}

/// A control character or an invisible formatting one (zero-width space, direction marks and overrides, line separators):
/// nothing a person can see, so a title never keeps one. The joiners U+200C and U+200D stay: they decide how Persian, Indic
/// and emoji text is spelled, and removing them changes the word.
fn unseen(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{ad}' | '\u{61c}' | '\u{180e}' | '\u{200b}' | '\u{200e}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}' | '\u{fff9}'..='\u{fffb}'
        )
}

impl Core {
    /// The same needs-you decision as the running row and the done card, scoped to the latest reply even after its card was seen.
    fn reply_needs_you(&self, c: &Conversation) -> bool {
        self.running_item(c).is_some_and(|item| item.state == RunState::NeedsYou)
            || (c.messages.last().is_some_and(|m| m.status != Some(Status::Streaming) || m.finished_at.is_some())
                && ended::end_kind(c) == Some(EndKind::NeedsYou)
                && self.waiting_command(&c.id).is_none())
    }

    fn running_item(&self, c: &Conversation) -> Option<RunningItem> {
        let waiting = self.waiting_command(&c.id);
        let work = (waiting.is_some() || self.keep_going_command_wait(&c.id).is_some()).then(|| self.background_wait(c)).flatten();
        running_item(c, self.live.get(&c.id), waiting, work)
    }
}

fn approved_plan_resuming(c: &Conversation, live: Option<&Live>, reply: &Message) -> bool {
    reply.status == Some(Status::Done)
        && live.is_some_and(|l| l.turn.as_deref() == Some(reply.id.as_str()))
        && c.queued.iter().any(|q| {
            q.wake.as_ref().is_some_and(|w| w.why == "wake.approvedPlan")
                && (!c.stopped || c.send_after_stop.as_deref() == Some(q.id.as_str()))
        })
}

/// The running row includes an active reply and work still pending: permission requests, checks and tracked waits.
fn running_item(
    c: &Conversation,
    live: Option<&Live>,
    command: Option<&command_wait::CommandWait>,
    background: Option<BackgroundWait>,
) -> Option<RunningItem> {
    let reply = c.messages.last().filter(|m| m.role == Role::Assistant)?;
    let permissions = reply.permissions.clone().unwrap_or_default();
    let seen = reply.parked_seen == Some(true);
    let parked = reply.parked.clone().filter(|_| !seen).unwrap_or_default();
    let parked_more = reply.parked_more.filter(|_| !seen).unwrap_or(0);
    // The agent's own sign (a step with no news, a compaction that takes long, the same step again and again) needs the person
    // like a stuck subagent's, but only while its work goes on.
    let stall = reply.stall.filter(|_| reply.status == Some(Status::Streaming) || c.compacting);
    let held = reply.follow.as_ref().filter(|f| f.held && f.state.open()).map(|f| (f.number, f.head.clone().unwrap_or_default()));
    let checks = reply.checks.as_ref().map(|k| k.state);
    let checks_need = checks == Some(ChecksState::NeedsYou);
    // Keep going between two turns (waiting for a reset, an error to pass, a rest) is still at work: the list says until when,
    // and no idle update restarts Faber under it.
    let kg_wait = c.keep_going.as_ref().and_then(|k| k.wait_until).filter(|_| reply.status != Some(Status::Streaming));
    // A reply that ended to wait for its own background command waits like Keep going does (`command_wait.rs`).
    let keep_wait = c
        .keep_going
        .as_ref()
        .and_then(|k| k.waiting.clone())
        .or_else(|| command.map(|w| KeepWait { why: "command".into(), until: w.until, timer_id: 0, command_limit: None }));
    // An agent that waits for the conversations it started is not done: the row stays while it waits.
    let waiting_on = c.waiting_on.clone().filter(|_| reply.status != Some(Status::Streaming) && !c.stopped);
    let approved_work = approved_plan_resuming(c, live, reply);
    if reply.status != Some(Status::Streaming)
        && !c.compacting
        && kg_wait.is_none()
        && keep_wait.is_none()
        && waiting_on.is_none()
        && !approved_work
        && permissions.is_empty()
        && parked.is_empty()
        && parked_more == 0
        && held.is_none()
        && checks != Some(ChecksState::Running)
        && !checks_need
    {
        return None;
    }
    // After the check above, so a loaded conversation that is not at work never has its steps walked on every update.
    let stuck: Vec<String> =
        reply.tools.iter().flatten().filter(|t| t.sign.is_some_and(crate::stuck::Sign::stuck)).map(|t| t.id.clone()).collect();
    let state = if permissions.is_empty()
        && parked.is_empty()
        && parked_more == 0
        && stuck.is_empty()
        && stall.is_none()
        && held.is_none()
        && !checks_need
    {
        RunState::Working
    } else {
        RunState::NeedsYou
    };
    // Only the CLI's turn is still closing: nothing else keeps the conversation at work (not Keep going, its checks, a compaction, a
    // message waiting), so the screen reads it as done.
    let settled = state == RunState::Working
        && reply.status == Some(Status::Streaming)
        && reply.finished_at.is_some()
        && reply.wait_until.is_none()
        && !c.compacting
        && c.keep_going.is_none()
        && c.waiting_on.is_none()
        && !c.queue_waits()
        && checks != Some(ChecksState::Running);
    let mut item = RunningItem {
        conversation_id: c.id.clone(),
        turn_id: reply.id.clone(),
        title: c.title.clone(),
        area: c.area,
        project_id: c.project_id.clone(),
        vendor: reply.vendor,
        model: reply.model.clone(),
        state,
        since: reply.at,
        permissions,
        parked,
        parked_more,
        stuck,
        stall,
        stall_diagnosis: None,
        wait_until: reply.wait_until.filter(|_| reply.status == Some(Status::Streaming)).or(kg_wait),
        held,
        keep_going: c.keep_going.is_some(),
        keep_wait,
        waiting_on,
        background,
        keep_progress: c.keep_going.as_ref().map(|k| crate::model::KeepProgress {
            turns: k.work,
            since: k.since,
            last: keep_going::progress_line(&c.messages),
        }),
        settled,
        plan: c.plan.as_ref().map(Plan::count),
        now: reply.now.clone().filter(|_| reply.status == Some(Status::Streaming)),
    };
    item.stall_diagnosis = crate::batch::diagnose_running(c, &item, false);
    Some(item)
}

fn copy_dir(from: &Path, to: &Path) {
    let _ = std::fs::create_dir_all(to);
    for entry in std::fs::read_dir(from).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".faber"
            || name == ".git"
            || entry.file_type().is_ok_and(|kind| kind.is_symlink())
            || !crate::permissions::allows(from, "Read", &serde_json::json!({ "file_path": name }))
        {
            continue;
        }
        let target = to.join(entry.file_name());
        if entry.path().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            let _ = std::fs::copy(entry.path(), target);
        }
    }
}

/// The tool `id` of the conversation's replies: the current reply first, then the others from the newest.
fn tool_in<'a>(messages: &'a mut crate::messages::Messages, current: Option<&str>, id: &str) -> Option<&'a mut ToolUse> {
    message_with_tool(messages, current, id)?.tools.as_mut()?.iter_mut().find(|t| t.id == id)
}

fn message_with_tool<'a>(messages: &'a mut crate::messages::Messages, current: Option<&str>, id: &str) -> Option<&'a mut Message> {
    let has = |m: &Message| m.role == Role::Assistant && m.tools.iter().flatten().any(|t| t.id == id);
    let at = messages.iter().rposition(|m| Some(m.id.as_str()) == current && has(m)).or_else(|| messages.iter().rposition(has))?;
    Some(&mut messages[at])
}

/// The person's "never touch" rules (R575), read once per session start, a helper's too: Faber's small record of kept decisions
/// and the project's decision list, for a project's conversations only.
fn never_touch(store: &Store, seen: &mut HashMap<String, Vec<String>>, project: &str, cwd: &Path) -> Vec<PathBuf> {
    let names = match crate::project::memory::kept_protected(cwd, &store.kept_decisions(project)) {
        Ok(names) => {
            seen.insert(project.to_string(), names.clone());
            names
        }
        // A decision list that cannot be read (too large, refused) never lifts a rule this run has already seen.
        Err(_) => seen.get(project).cloned().unwrap_or_default(),
    };
    names.into_iter().map(|name| cwd.join(name)).collect()
}

#[cfg(test)]
fn start_conversation_claude(identity: Arc<crate::proc::ConversationIdentity>, opts: ClaudeOptions, sink: EventSink) -> Session {
    start_conversation_claude_native(identity, opts, sink, None, false, None).expect("ordinary launch")
}

fn start_conversation_claude_native(
    identity: Arc<crate::proc::ConversationIdentity>,
    opts: ClaudeOptions,
    sink: EventSink,
    point: Option<&NativePoint>,
    supported: bool,
    copy: Option<crate::claude::GuardedCopy>,
) -> Result<Session, String> {
    let on_exit = identity.clone();
    let sink: EventSink = Arc::new(move |event| {
        if matches!(&event, EngineEvent::WriterExit { confirmed: true }) {
            on_exit.revoke();
        }
        sink(event);
    });
    let sink = identity.token.as_ref().map_or_else(|| sink.clone(), |token| crate::codex::redact_sink(sink.clone(), token.clone()));
    let session = crate::proc::as_conversation(&identity, || match (copy, point) {
        (Some(copy), point) => crate::claude::start_claude_in_copy(opts, sink, point.map(|point| (point, supported)), copy),
        (None, Some(point)) => crate::claude::start_claude_fork(opts, point, supported, sink),
        (None, None) => Ok(start_claude(opts, sink)),
    })?;
    Ok(session.with_identity(identity))
}

#[cfg(test)]
mod tool_in_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn running_item_diagnoses_the_current_reply_from_memory() {
        let mut conversation: Conversation = serde_json::from_value(json!({
            "id": "chat", "title": "", "area": "chat", "createdAt": 1, "updatedAt": 2, "messages": []
        }))
        .unwrap();
        let mut reply = Message::new("reply".into(), Role::Assistant, "Wrote the change.".into(), 2);
        reply.status = Some(Status::Streaming);
        conversation.messages.push(reply);
        assert!(running_item(&conversation, None, None, None).unwrap().stall_diagnosis.is_none());

        conversation.messages[0].checks = Some(crate::model::Checks { state: ChecksState::NeedsYou, passed: 0, failed: vec![] });
        let item = running_item(&conversation, None, None, None).unwrap();
        assert_eq!(item.state, RunState::NeedsYou);
        let diagnosis = item.stall_diagnosis.unwrap();
        assert_eq!(diagnosis.kind, crate::batch::StallKind::FailedChecks);
        assert_eq!(diagnosis.last_progress, "Wrote the change.");
    }

    #[tokio::test]
    async fn proc_conversation_session_starts_its_spawner_with_its_identity() {
        crate::proc::set_token_minter(Arc::new(|id| Some(format!("test-{id}"))));
        let seen = Arc::new(Mutex::new(None));
        let record = seen.clone();
        let spawn: crate::proc::Spawner = Arc::new(move |bin, args, cwd| {
            let command = crate::proc::marked(bin, args, cwd);
            let env = command
                .as_std()
                .get_envs()
                .filter_map(|(k, v)| v.map(|v| (k.to_owned(), v.to_owned())))
                .collect::<std::collections::HashMap<_, _>>();
            *record.lock().unwrap() = Some(env);
            Err(std::io::Error::other("test"))
        });
        let launch = ClaudeLaunch {
            subagents: None,
            temporary: false,
            area: Area::Chat,
            model: None,
            effort: None,
            resume: None,
            user_hooks: false,
            permissions: Permissions::Ask,
            instructions: None,
            research: None,
            group_instructions: None,
            user_name: None,
            flags: Default::default(),
            tuning: Default::default(),
            helper: Default::default(),
            browse: false,
            conversations: false,
            leads: false,
            verify: false,
            progress: false,
            faber: false,
            tools: Default::default(),
        };
        let opts = ClaudeOptions { bin: "test".into(), cwd: PathBuf::new(), launch, spawn, sandbox: None };
        start_conversation_claude(crate::proc::ConversationIdentity::new("session-one").unwrap(), opts, Arc::new(|_| {}));
        let guard = seen.lock().unwrap();
        let env = guard.as_ref().unwrap();
        assert_eq!(env.get(std::ffi::OsStr::new("FABER_AGENT_TOKEN")).unwrap(), "test-session-one");
        assert_eq!(env.get(std::ffi::OsStr::new("FABER_CONVERSATION")).unwrap(), "session-one");
    }

    #[tokio::test]
    async fn streamed_reply_events_and_open_keep_captured_bytes_out_of_the_screen_store() {
        let data = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let work = tempfile::tempdir().unwrap();
        let seen = Arc::new(Mutex::new(0usize));
        let emitted = seen.clone();
        let engine = Engine::new(
            EngineOptions {
                data_dir: data.path().into(),
                #[cfg(windows)]
                chat_dir: work.path().join("private"),
                clis: BTreeMap::new(),
                spawn: Arc::new(|_, _, _| panic!("snapshot projection never starts a CLI")),
                windows: false,
                claude_env_billed: false,
                max_warm: 0,
                idle: Duration::from_secs(120),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(move |event| {
                if let AppEvent::Message { message, .. } = event {
                    let text = serde_json::to_string(&message).unwrap();
                    assert!(!text.contains("SNAPSHOT-BYTES"));
                    assert!(!text.contains("visualFiles"));
                    assert!(text.len() < 8192);
                    assert_eq!(message.visual_file_count, Some(3));
                    *emitted.lock().unwrap() += 1;
                }
            }),
        )
        .unwrap();
        let id = engine.with(|core| {
            let id = core.blank(Area::Chat, None);
            let mut reply = Message::new("reply".into(), Role::Assistant, String::new(), 1);
            for n in 0..3 {
                let source = format!("SNAPSHOT-BYTES{}", "x".repeat(crate::visual::FILE_BYTES - 14));
                reply.visual_files.push(crate::visual::VisualFile {
                    path: format!("{n}.html"),
                    kind: crate::visual::VisualKind::Html,
                    source: source.into(),
                });
            }
            core.convs.get_mut(&id).unwrap().messages.push(reply);
            for _ in 0..300 {
                core.convs.get_mut(&id).unwrap().messages[0].text.push('x');
                core.emit_message(&id, "reply");
            }
            core.save(&id);
            id
        });
        assert_eq!(*seen.lock().unwrap(), 300);
        let screen = engine.open_for_screen(&id).unwrap();
        assert!(screen.messages[0].visual_files.is_empty());
        assert_eq!(screen.messages[0].visual_file_count, Some(3));
        assert!(!serde_json::to_string(&screen).unwrap().contains("SNAPSHOT-BYTES"));
        assert_eq!(engine.open(&id).unwrap().messages[0].visual_files.len(), 3, "screen projection leaves stored versions intact");
        assert!(engine.visual_answers_for_screen(&id, None, None)[0].versions[0].source.is_empty());
        assert!(engine.visual_answers_for_screen(&id, Some("reply"), Some(1))[1].versions[0].source.starts_with("SNAPSHOT-BYTES"));
        let project_folder = tempfile::tempdir().unwrap();
        let project = engine.add_project(&project_folder.path().to_string_lossy()).unwrap();
        let moved = engine.move_to_project(&id, &project.id).unwrap().for_screen();
        let json = serde_json::to_string(&moved).unwrap();
        assert!(!json.contains("SNAPSHOT-BYTES") && !json.contains("visualFiles"));
        assert_eq!(moved.messages[0].visual_file_count, Some(3));
        assert_eq!(engine.open(&id).unwrap().messages[0].visual_files.len(), 3, "move response does not discard stored versions");
        engine.shutdown();
    }

    /// Task 452 in the engine: a start that lacks one part gives exactly that line and turns its feature off for Claude Code only;
    /// the same version again reads and writes nothing; a restart keeps the line; the next version gets the feature back, and
    /// once it passes the line leaves.
    #[tokio::test]
    async fn a_tool_update_that_drops_a_part_says_so_until_a_newer_version_passes() {
        use crate::sentinels::Seen;
        let data = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let work = tempfile::tempdir().unwrap();
        let open = || {
            Engine::new(
                EngineOptions {
                    data_dir: data.path().to_path_buf(),
                    #[cfg(windows)]
                    chat_dir: work.path().join("private"),
                    clis: Default::default(),
                    spawn: Arc::new(|_, _, _| panic!("the test must never spawn a process")),
                    windows: cfg!(windows),
                    claude_env_billed: false,
                    max_warm: 0,
                    idle: Duration::from_secs(60),
                    runtime: tokio::runtime::Handle::current(),
                    ask: None,
                },
                Arc::new(|_| {}),
            )
            .unwrap()
        };
        // Claude Code's start report as 2.1.296 writes it, with Faber's guide and server, or without the guide.
        let init = |version: &str, guide: bool| {
            let plugins = if guide { serde_json::json!([{"name":"faber-guide","path":"C:/data/guide"}]) } else { serde_json::json!([]) };
            serde_json::json!({"type":"system","subtype":"init","claude_code_version":version,"plugins":plugins,"skills":["review"],
                "mcp_servers":[{"name":"faber","status":"connected"}]})
        };
        let report = |version: &str, guide_listed: bool, guide_passed: bool| {
            EngineEvent::StartReport(Box::new(Seen::claude(&init(version, guide_listed), guide_passed, true)))
        };
        let cli = Cli { command: "unused".into(), prefix: vec![] };
        let all = crate::claude::ClaudeFlags { plugin_dir: true, agents: true, ..Default::default() };
        let kinds = |engine: &Engine| engine.tool_breaks(Vendor::Claude).iter().map(|b| b.kind).collect::<Vec<_>>();
        let file = data.path().join("tool-checks.json");

        let engine = open();
        engine.with(|core| core.handle("a", 1, report("2.1.400", true, true)));
        assert!(kinds(&engine).is_empty(), "everything arrived: no line");
        engine.with(|core| core.handle("a", 1, report("2.1.401", false, true)));
        assert_eq!(kinds(&engine), ["guide"], "only the dropped part's line");
        assert!(engine.tool_breaks(Vendor::Codex).is_empty() && engine.tool_breaks(Vendor::Gemini).is_empty());
        let flags = engine.with(|core| {
            core.claude_flags = all;
            core.claude_flags_for(&cli)
        });
        assert!(!flags.plugin_dir && flags.agents, "the guide's switch alone is off, for Claude Code only: {flags:?}");

        // The same version again, from another conversation: nothing is judged and nothing is written.
        let (written, at) = (std::fs::read(&file).unwrap(), std::fs::metadata(&file).unwrap().modified().unwrap());
        engine.with(|core| core.handle("b", 7, report("2.1.401", true, false)));
        assert_eq!((std::fs::read(&file).unwrap(), std::fs::metadata(&file).unwrap().modified().unwrap()), (written, at));
        engine.shutdown();

        // A restart keeps the line and the switch.
        let engine = open();
        assert_eq!(kinds(&engine), ["guide"]);
        let flags = engine.with(|core| {
            core.claude_flags = all;
            core.claude_flags_for(&cli)
        });
        assert!(!flags.plugin_dir);

        // The next version's first start ran without the guide: the feature comes back, the line waits for a verdict.
        engine.with(|core| core.handle("a", 1, report("2.1.402", false, false)));
        assert_eq!(kinds(&engine), ["guide"]);
        assert!(engine.with(|core| core.claude_flags_for(&cli)).plugin_dir);
        // Its next start passes the guide and the tool lists it: the line leaves by itself.
        engine.with(|core| core.handle("a", 1, report("2.1.402", true, true)));
        assert!(kinds(&engine).is_empty());
        engine.shutdown();
    }

    /// A CLI's start-up `capabilities` stay with the process that announced them (rule 6 of docs/product/models.md): another
    /// conversation's process, and a process started later, begin with none.
    #[tokio::test]
    async fn the_capabilities_a_cli_announced_stay_with_its_own_process() {
        let data = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let work = tempfile::tempdir().unwrap();
        let engine = Engine::new(
            EngineOptions {
                data_dir: data.path().to_path_buf(),
                #[cfg(windows)]
                chat_dir: work.path().join("private"),
                clis: Default::default(),
                spawn: Arc::new(|_, _, _| panic!("the test must never spawn a process")),
                windows: cfg!(windows),
                claude_env_billed: false,
                max_warm: 0,
                idle: Duration::from_secs(60),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(|_| {}),
        )
        .unwrap();
        let live = |id: &'static str| Live {
            protected: vec![],
            tool_kit: Default::default(),
            start_card: None,
            kit_identity: None,
            kit_resource_digest: None,
            digests_pending: false,
            guide: Default::default(),
            kit_pending: false,
            prepared: false,
            kit_resources: None,
            kit_index_note: None,
            kit_index_in_input: false,
            project_stacks: Vec::new(),
            kit_disabled_servers: Vec::new(),
            computer: false,
            computer_due: false,
            own_identity: None,
            group_files: None,
            group_context: None,
            vendor: Vendor::Claude,
            model: None,
            running: None,
            capabilities: Default::default(),
            ended: None,
            overload_retries: 0,
            overload_wait: None,
            effort: String::new(),
            sid: 1,
            session: Session::from_fn(move |_| {
                let _ = id;
            }),
            turn: None,
            parent_reported: None,
            break_pending: false,
            answer_started: false,
            trailer: Default::default(),
            settled: false,
            open_tools: Vec::new(),
            used: 0,
            cli: Cli { command: "unused".into(), prefix: vec![] },
            resumed: false,
            permissions: Permissions::Ask,
            tuning: Default::default(),
            research: None,
            retiring: false,
            codex_goal_held: false,
            idle_period: None,
            runs: Permissions::Ask,
            cwd: data.path().to_path_buf(),
            visual_root: None,
            by_hand: true,
            approved: false,
            started: 0.0,
            served: true,
            steering: vec![],
            given: vec![],
            held: None,
            unsaved_session: None,
        };
        engine.with(|core| {
            core.live.insert("a".into(), live("a"));
            core.live.insert("b".into(), live("b"));
            let said = crate::events::Capabilities { names: vec!["interrupt_receipt_v1".into()] };
            core.handle("a", 1, EngineEvent::Capabilities(said.clone()));
            assert_eq!(core.live["a"].capabilities, said);
            assert!(core.live["b"].capabilities.names.is_empty(), "another conversation's process said nothing");
            // A late word from a process that was replaced does not land on its successor.
            core.handle("a", 9, EngineEvent::Capabilities(crate::events::Capabilities { names: vec!["stale".into()] }));
            assert_eq!(core.live["a"].capabilities, said);
            // The reason a turn ended is taken by its `Done`, once.
            core.handle("b", 1, EngineEvent::Reason("reason.failed"));
            assert_eq!(core.live["b"].ended, Some("reason.failed"));
            assert_eq!(core.live.get_mut("b").unwrap().ended.take(), Some("reason.failed"));
        });
        engine.shutdown();
    }

    #[tokio::test]
    async fn rewind_stop_reaches_idle_sessions_without_stopping_other_conversations() {
        let data = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let work = tempfile::tempdir().unwrap();
        let engine = Engine::new(
            EngineOptions {
                data_dir: data.path().to_path_buf(),
                #[cfg(windows)]
                chat_dir: work.path().join("private"),
                clis: Default::default(),
                spawn: Arc::new(|_, _, _| panic!("the stop test must never spawn a process")),
                windows: cfg!(windows),
                claude_env_billed: false,
                max_warm: 0,
                idle: Duration::from_secs(60),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(|_| {}),
        )
        .unwrap();
        let (sent, mut received) = tokio::sync::mpsc::unbounded_channel();
        engine.with(|core| {
            for (id, vendor) in [("a", Vendor::Claude), ("b", Vendor::Codex), ("c", Vendor::Claude), ("d", Vendor::Claude)] {
                let sent = sent.clone();
                core.live.insert(
                    id.into(),
                    Live {
                        protected: vec![],
                        tool_kit: Default::default(),
                        start_card: None,
                        kit_identity: None,
                        kit_resource_digest: None,
                        digests_pending: false,
                        guide: Default::default(),
                        kit_pending: false,
                        prepared: false,
                        kit_resources: None,
                        kit_index_note: None,
                        kit_index_in_input: false,
                        project_stacks: Vec::new(),
                        kit_disabled_servers: Vec::new(),
                        computer: false,
                        computer_due: false,
                        own_identity: None,
                        group_files: None,
                        group_context: None,
                        vendor,
                        model: None,
                        running: None,
                        capabilities: Default::default(),
                        ended: None,
                        overload_retries: 0,
                        overload_wait: None,
                        effort: String::new(),
                        sid: 1,
                        session: Session::from_fn(move |cmd| {
                            let _ = sent.send((id, cmd));
                        }),
                        turn: None,
                        parent_reported: None,
                        break_pending: false,
                        answer_started: false,
                        trailer: Default::default(),
                        settled: false,
                        open_tools: Vec::new(),
                        used: 0,
                        cli: Cli { command: "unused".into(), prefix: vec![] },
                        resumed: false,
                        permissions: Permissions::Ask,
                        tuning: Default::default(),
                        research: None,
                        retiring: false,
                        codex_goal_held: false,
                        idle_period: None,
                        runs: Permissions::Ask,
                        cwd: data.path().to_path_buf(),
                        visual_root: None,
                        by_hand: true,
                        approved: false,
                        started: 0.0,
                        served: true,
                        steering: vec![],
                        given: vec![],
                        held: None,
                        unsaved_session: None,
                    },
                );
            }
        });
        engine.interrupt("a");
        assert!(matches!(received.try_recv(), Ok(("a", crate::events::SessionCommand::Interrupt))));
        assert!(received.try_recv().is_err(), "the other conversation is not stopped");
        engine.interrupt("b");
        assert!(matches!(received.try_recv(), Ok(("b", crate::events::SessionCommand::Interrupt))));
        engine.with(|core| {
            core.rewind_session_started("b", 1, data.path().into());
            let mut replacement = core.retire("b").unwrap();
            replacement.sid = 2;
            replacement.effort = "high".into();
            core.rewind_session_started("b", 2, data.path().into());
            core.live.insert("b".into(), replacement);
            core.handle("b", 2, EngineEvent::Writers { active: vec![], unknown: false });
            assert!(core.rewind_tracks_session("b", 1), "replacement before the first Writers event retains its predecessor");
        });
        engine.interrupt("b");
        assert!(matches!(received.try_recv(), Ok(("b", crate::events::SessionCommand::Interrupt))));
        assert!(matches!(received.try_recv(), Ok(("b", crate::events::SessionCommand::Interrupt))), "Stop also reaches the retired owner");
        assert!(received.try_recv().is_err(), "the other conversation remains untouched");
        engine.with(|core| {
            core.handle("b", 1, EngineEvent::Writers { active: vec![], unknown: false });
            assert!(core.rewind_tracks_session("b", 1), "an idle snapshot cannot confirm a retired process tree exited");
            core.handle("b", 1, EngineEvent::WriterExit { confirmed: true });
            assert!(!core.rewind_tracks_session("b", 1), "late exit confirmation from the old session is accepted");
        });
        engine.interrupt("b");
        assert!(matches!(received.try_recv(), Ok(("b", crate::events::SessionCommand::Interrupt))));
        assert!(received.try_recv().is_err(), "confirmed retired owners are released");
        engine.with(|core| {
            for (id, sid) in [("a", 1), ("b", 2)] {
                core.handle(id, sid, EngineEvent::Started { session_id: id.into(), model: "test".into() });
                core.handle(id, sid, EngineEvent::Writers { active: vec!["native-command".into()], unknown: false });
                core.live.get_mut(id).unwrap().retiring = true;
                core.refresh_running();
                assert!(core.live.contains_key(id), "a retired session still owns its writers");
                core.handle(
                    id,
                    sid,
                    EngineEvent::Background(crate::background::Update::Start {
                        id: "command".into(),
                        command: "long-task".into(),
                        stoppable: false,
                        turn_ended: true,
                    }),
                );
                core.handle(id, sid, EngineEvent::Writers { active: vec![], unknown: true });
                assert!(core.live.contains_key(id), "an uncertain writer is not idle");
                core.handle(id, sid, EngineEvent::Writers { active: vec![], unknown: false });
                assert!(core.live.contains_key(id), "background work still owns its driver after the turn");
                core.handle(
                    id,
                    sid,
                    EngineEvent::Background(crate::background::Update::End { id: "command".into(), state: crate::background::State::Done }),
                );
                assert!(!core.live.contains_key(id), "the last background completion refreshes retirement without another turn");
                assert!(matches!(received.try_recv(), Ok((owner, crate::events::SessionCommand::Close)) if owner == id));
            }
        });
        // Stopping a reply that can operate the computer ends its session, and the server with it.
        engine.with(|core| {
            let live = core.live.get_mut("c").unwrap();
            live.turn = Some("reply".into());
            live.computer = true;
        });
        engine.interrupt("c");
        let sent: Vec<_> = std::iter::from_fn(|| received.try_recv().ok()).collect();
        assert!(sent.iter().any(|(id, command)| *id == "c" && matches!(command, crate::events::SessionCommand::Close)));
        engine.with(|core| assert!(!core.live.contains_key("c")));
        // Switched off (here: not installed at all), every session holding it loses it at once, reply or not.
        engine.with(|core| {
            core.live.get_mut("d").unwrap().computer = true;
            core.computer_revoke();
            assert!(!core.live.contains_key("d"));
        });
    }

    #[tokio::test]
    async fn slash_commands_use_the_conversation_list_or_the_last_vendor_lists_without_starting_a_process() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(windows)]
        let work = tempfile::tempdir().unwrap();
        let engine = Engine::new(
            EngineOptions {
                data_dir: dir.path().into(),
                #[cfg(windows)]
                chat_dir: work.path().join("private"),
                clis: BTreeMap::new(),
                spawn: Arc::new(|_, _, _| panic!("listing commands starts no process")),
                windows: false,
                claude_env_billed: false,
                max_warm: 3,
                idle: Duration::from_secs(120),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(|_| {}),
        )
        .unwrap();
        let command = |name: &str| Command { name: name.into(), skill: true, note: None };
        let id = engine.with(|c| {
            c.commands.insert(Vendor::Claude, vec![command("latest")]);
            c.commands.insert(Vendor::Codex, vec![command("other-ai")]);
            c.blank(Area::Chat, None)
        });
        assert_eq!(engine.commands(None, None).len(), 2);
        assert_eq!(engine.commands(Some(&id), Some(Vendor::Claude))[0].command.name, "latest");
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().commands.insert(Vendor::Claude, vec![command("own")]);
        });
        let own = engine.commands(Some(&id), None);
        assert_eq!(own.len(), 2, "each AI uses its own conversation list or its last advertised list");
        assert_eq!(own[0].command.name, "own");
        assert_eq!(own[0].vendor, Vendor::Claude);
        let codex = engine.commands(Some(&id), Some(Vendor::Codex));
        assert_eq!(codex.len(), 1, "a Claude-only conversation still offers Codex's last list when switching AI");
        assert_eq!(codex[0].vendor, Vendor::Codex);
        assert_eq!(codex[0].command.name, "other-ai");
        assert_eq!(own[1], codex[0]);
        let conv = engine.with(|c| c.convs.get(&id).unwrap().clone());
        let saved = serde_json::to_value(&conv).unwrap();
        assert!(saved.get("commands").is_none());
        let loaded: Conversation = serde_json::from_value(saved).unwrap();
        assert!(loaded.commands.is_empty());
        engine.with(|c| {
            c.convs.get_mut(&id).unwrap().commands.insert(Vendor::Claude, vec![]);
        });
        assert!(engine.commands(Some(&id), Some(Vendor::Claude)).is_empty(), "an advertised empty list overrides that AI's fallback");
        assert_eq!(engine.commands(Some(&id), None), codex, "an empty Claude list cannot hide Codex's fallback");
        engine.with(|c| {
            c.convs.remove(&id);
        });
        assert_eq!(engine.commands(Some(&id), Some(Vendor::Claude))[0].command.name, "latest");
    }

    #[test]
    fn settling_a_reply_interrupts_unfinished_agents_without_inventing_results() {
        for status in [Status::Done, Status::Streaming, Status::Stopped, Status::Error] {
            let mut message = Message::new("restart".into(), Role::Assistant, "Saved answer".into(), 1);
            message.status = Some(status);
            message.tools = serde_json::from_value(json!([
                {"id":"background","name":"Agent","input":{"run_in_background":true,"prompt":"Keep the brief"},"started":10,"words":[{"at":0,"text":"Saved progress"}]},
                {"id":"nested","name":"Task","parent":"background","input":{}},
                {"id":"helper","name":"Helper","input":{"brief":"Keep the helper brief"}},
                {"id":"finished","name":"Agent","input":{},"ok":true,"ended":20},
                {"id":"failed","name":"Agent","input":{},"ok":false,"ended":21},
                {"id":"command","name":"Bash","input":{}}
            ])).unwrap();
            settle(&mut message);
            let saved = serde_json::to_value(&message).unwrap();
            for tool in &saved["tools"].as_array().unwrap()[..3] {
                assert_eq!(tool["interrupted"], true, "a call without its process cannot remain live");
                assert!(tool.get("ok").is_none());
                assert!(tool.get("ended").is_none(), "restart did not observe when the call ended");
            }
            for tool in &saved["tools"].as_array().unwrap()[3..] {
                assert!(tool.get("interrupted").is_none(), "known outcomes and other tools are unchanged");
            }
            assert_eq!(saved["tools"][0]["input"]["prompt"], "Keep the brief");
            assert_eq!(saved["tools"][0]["words"][0]["text"], "Saved progress");
            assert_eq!(message.status, Some(if status == Status::Streaming { Status::Stopped } else { status }));
            let once = serde_json::to_value(&message).unwrap();
            let mut loaded: Message = serde_json::from_value(once.clone()).unwrap();
            settle(&mut loaded);
            assert_eq!(serde_json::to_value(loaded).unwrap(), once, "settling is durable and idempotent");
        }
    }

    fn reply(id: &str, tools: &[&str]) -> Message {
        let tools = tools.iter().map(|t| json!({ "id": t, "name": "Agent", "input": {} })).collect::<Vec<_>>();
        serde_json::from_value(json!({ "id": id, "role": "assistant", "text": "", "at": 0, "tools": tools })).unwrap()
    }

    #[test]
    fn a_helper_that_ends_after_many_messages_ends_on_its_own_call() {
        let mut messages: crate::messages::Messages =
            vec![reply("a1", &["helper"]), reply("a2", &[]), reply("a3", &[]), reply("a4", &[]), reply("a5", &["late"])].into();
        tool_in(&mut messages, Some("a5"), "helper").unwrap().ok = Some(true);
        assert_eq!(messages[0].tools.as_ref().unwrap()[0].ok, Some(true), "four replies later, the call is still found");
        assert!(tool_in(&mut messages, Some("a5"), "nobody").is_none());
        let mut twice: crate::messages::Messages = vec![reply("a1", &["t"]), reply("a2", &["t"])].into();
        tool_in(&mut twice, Some("a1"), "t").unwrap().ok = Some(false);
        assert_eq!(twice[0].tools.as_ref().unwrap()[0].ok, Some(false), "the current reply is looked at first");
    }

    #[tokio::test]
    async fn recovery_320_repoint_project_keeps_conversations_and_dismiss_clears_unclean_exit() {
        let dir = tempfile::Builder::new().tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let data_dir = dir.path().join("data");
        std::fs::create_dir_all(&data_dir).unwrap();
        #[cfg(windows)]
        let chat_dir = crate::permissions::checked_folder(dir.path()).expect("a checked parent").join("work");

        let old_folder = dir.path().join("before-move");
        let new_folder = dir.path().join("after-move");
        std::fs::create_dir(&old_folder).unwrap();

        crate::crash::start_run(&data_dir, "0.1.0", "abc");
        assert!(crate::crash::start_run(&data_dir, "0.1.0", "abc"));

        let e = Engine::new(
            EngineOptions {
                data_dir: data_dir.clone(),
                #[cfg(windows)]
                chat_dir,
                clis: BTreeMap::new(),
                spawn: Arc::new(|_, _, _| Err(std::io::Error::other("no cli"))),
                windows: false,
                claude_env_billed: false,
                max_warm: 1,
                idle: Duration::from_secs(60),
                runtime: tokio::runtime::Handle::current(),
                ask: None,
            },
            Arc::new(|_| {}),
        )
        .unwrap();

        assert!(e.state().unclean_exit.is_some());
        e.dismiss_unclean_exit();
        assert!(e.state().unclean_exit.is_none());

        let project = e.open_folder(&old_folder.to_string_lossy()).unwrap();
        std::fs::rename(&old_folder, &new_folder).unwrap();
        e.refresh_project_folders();
        for _ in 0..100 {
            if e.state().projects[0].state() == FolderState::Missing {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(e.state().projects[0].state(), FolderState::Missing);

        let updated = e.repoint_project(&project.id, &new_folder.to_string_lossy()).unwrap();
        assert_eq!(updated.id, project.id);
        assert_eq!(updated.name, "after-move");
        assert_eq!(updated.state(), FolderState::Present);
        assert_eq!(e.state().projects[0].state(), FolderState::Present);
        assert_eq!(e.recents().folders[0].name, "after-move");
        e.shutdown();
        crate::crash::end_run(&data_dir);
    }
}

#[cfg(test)]
mod send_admission;
mod worker_memory;
