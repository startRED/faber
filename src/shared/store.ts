// The shapes of what Faber keeps in its data folder. A value in memory is its JSON: an absent property is a field the file
// leaves out, and reads as empty, false or none. How each is read and written is in codec/store.ts.
import type { Area, Role, RunStateName, Status, Summary, ToolUse, UsageLearned, UsagePartTotals, UsagePoint, UsageSpan, UsageStretch, UsageWeights, Vendor } from './model.ts';

export type AutoLearnedMark = 'redo' | 'kept';

/** What is known about one kind of task. */
export interface AutoLearnedKind {
  marks: AutoLearnedMark[];
  lifted: boolean;
  /** Unix seconds of the last mark. */
  at: number;
}

/** The nudges learned, by task kind (`route::KINDS`). */
export interface AutoLearned {
  kinds: Record<string, AutoLearnedKind>;
}

/** How to start a CLI: the program, plus arguments that go before Faber's own (a script for `node`). */
export interface Cli {
  command: string;
  prefix: readonly string[];
}

export interface ExportWords {
  you: string;
  auto: string;
  attachments: string;
  files: string;
  /** The line that stands for a drawing, its title in place of `{name}`. */
  view: string;
}

export type GlobalMemoryCategory = 'language' | 'taste' | 'stack' | 'lesson';

export interface GlobalPreference {
  id: string;
  category: GlobalMemoryCategory;
  text: string;
  addedAt: number;
  sourceProjects?: string[];
}

export interface GlobalPromotionCandidate {
  id: string;
  category: GlobalMemoryCategory;
  text: string;
  projects: string[];
  firstSeen: number;
}

export interface GlobalMemory {
  version: number;
  items: GlobalPreference[];
  candidates: GlobalPromotionCandidate[];
}

/** View sent to Settings: validated active preferences plus candidates that reached `PROMOTION_PROJECTS`. */
export interface GlobalMemoryView {
  items: GlobalPreference[];
  readyPromotions: GlobalPromotionCandidate[];
}

export interface ReplyIndex {
  position: number;
  count: number;
  id: string;
}

/** A bounded map from a role's message positions to the conversation's global numbers. */
export interface ConversationHeaders {
  id: string;
  total: number;
  matching: number;
  headers: ConversationHeader[];
}

export interface ConversationHeader {
  number: number;
  id: string;
  role: Role;
  at: number;
  status?: Status;
}

export interface MessageHeader {
  id: string;
  role: Role;
  at: number;
  status?: Status;
}

export interface LedgerReading {
  used: number;
  resets_at: number;
  read_at: number;
}

/**
 * A quota reading with the existing own-spend counters at that instant. Their deltas survive local offset changes.
 * Fields a newer Faber wrote stay on the object as they were read (`unknownField` in rules.ts).
 */
export interface LedgerDailySample {
  reading: UsagePoint;
  own_spend: Record<string, number>;
  unmetered: Record<string, number>;
}

/**
 * One request Faber made, with the moment it really ended (a `Span`'s end is the moment of the reading taken during it, which
 * is what the learning needs). Kept until every live window was read after it ended plus the lag: it is what tells
 * whether the vendor's counter has caught up.
 */
export interface LedgerWork {
  start: number;
  finished: number;
  model: string;
  cost: number | null;
  incomplete: boolean;
}

/**
 * Pending requests folded into one conservative record when there are too many to keep. It ends when the last of them ends
 * (it settles last), starts when the first began, carries the points of the part that could be converted, and says whether any
 * part could not.
 */
export interface LedgerFolded {
  start: number;
  finished: number;
  points: number;
  unknown: boolean;
}

/**
 * What is kept for one vendor.
 * Fields a newer Faber wrote stay on the object as they were read (`unknownField` in rules.ts).
 */
export interface VendorLedger {
  readings: Record<string, LedgerReading>;
  history: Record<string, UsagePoint[]>;
  /** Evidence at or just before a reset-relative day boundary; a missing baseline grants no automated work. */
  day_baselines: Record<string, LedgerDailySample>;
  /** Last weekly sample, so a reading just before a boundary is evidence rather than an invented empty day. */
  daily_samples: Record<string, LedgerDailySample>;
  /** Only the engine's no-model account check stamps this evidence; ordinary quota events do not. */
  zero_turn_readings: Record<string, LedgerReading>;
  spans: UsageSpan[];
  work: LedgerWork[];
  folded: LedgerFolded | null;
  /** Own API-equivalent USD per local day, independent of account percentages. */
  own_spend: Record<string, number>;
  unmetered: Record<string, number>;
  /**
   * Per-part API-equivalent USD and call counts per local day (R602: "every part pays its way"), bounded to 31 days.
   * Keyed by `UsagePart::as_str()` so unknown future parts never break older builds reading `budget.json`.
   */
  part_spend: Record<string, Record<string, UsagePartTotals>>;
  learned: UsageLearned;
  weights: UsageWeights;
  stretches: UsageStretch[];
  /** The plan as last detected, and the one the user typed when detection failed. */
  plan: string | null;
  typed_plan: string | null;
  /** Readings and spans before this time are ignored for outside use and weights (a plan change starts them again). */
  since: number;
  /** Comparisons across a sleeping PC's unobserved interval are not evidence of outside use. */
  outside_since: number;
  relearn_until: number;
  stretches_since: number;
  /** None means paid fallback is still possible until the CLI explicitly rules it out. */
  paid_fallback: boolean | null;
  /** Only an explicit paid-fallback field renews this evidence; quota updates do not. */
  paid_fallback_at: number | null;
}

/** Fields a newer Faber wrote stay on the object as they were read (`unknownField` in rules.ts). */
export interface Ledger {
  claude: VendorLedger;
  codex: VendorLedger;
  /** Empty until Antigravity runs; a file written before it existed reads as empty (task 055). */
  gemini: VendorLedger;
}

/** What the proposing model calls its lesson. Only `Taste` matters to the rule, and only to ask. */
export type LessonSort = 'fact' | 'way' | 'taste';

/**
 * Why a lesson's text is never kept, whoever asks.
 * - `shape`: Empty, too long, several lines where one is wanted, hidden characters or Markdown structure.
 * - `secret`: Text that looks like a key or token.
 * - `credential`: It names a password, a key, a token or a place credentials live.
 * - `permission`: It widens what the AI may do.
 * - `skipsCheck`: It skips, silences or fakes a check.
 * - `outside`: A path outside the project.
 */
export type LessonRefusal = 'shape' | 'link' | 'secret' | 'credential' | 'permission' | 'skipsCheck' | 'outside';

/** What a machine checked in the task, or the person's own word. */
export type LessonChecked =
  /** A command that exited clean. */
  | {
      kind: 'command';
      value: string;
    }
  /** A command that failed earlier in the task and passed at its end. */
  | {
      kind: 'fix';
      value: string;
    }
  /** A path that exists in the project. */
  | {
      kind: 'path';
      value: string;
    }
  /** The person pressed "Do it this way next time", approved the card, or wrote the lesson. */
  | {
      kind: 'person';
    };

/**
 * Why a lesson waits for the person.
 * - `taste`: A preference or taste.
 * - `changes`: It changes what the person gets.
 * - `everywhere`: It would hold outside this project.
 * - `earlier`: It goes against an earlier lesson or covers the same ground as one.
 * - `said`: The person spoke about the very thing it names, and code cannot tell whether they agree.
 * - `unchecked`: No machine checked it in this task.
 */
export type LessonWhy = 'taste' | 'changes' | 'everywhere' | 'earlier' | 'said' | 'unchecked';

/**
 * - `asked`: Waiting on its card. Out of every session.
 * - `kept`: In the sessions of its project.
 * - `off`: Turned off by the person or by failures. Out of every session; still listed.
 * - `gone`: Declined, undone or removed. Out of every session and off the list; remembered so it is not proposed again.
 */
export type LessonState = 'asked' | 'kept' | 'off' | 'gone';

/** One lesson of one project, as Faber stores it outside the project where no agent can write it. */
export interface Lesson {
  id: string;
  topic: string;
  when: string;
  how: string[];
  say: string;
  example?: string;
  state: LessonState;
  /** Its evidence: what was checked, and the conversation it came from. */
  checked: LessonChecked;
  why?: LessonWhy;
  conversation: string;
  /** Unix seconds it was proposed. */
  at: number;
  /** Finished pieces of work whose session carried it, how many of them passed their checks, and failures in a row. */
  uses: number;
  passes: number;
  failures: number;
  /** Turned off by `FAILURES_OFF` failures in a row, so the list offers to remove it. */
  failed?: boolean;
  /**
   * The hashes of the skill texts Faber wrote for this lesson's topic while the lesson was in the record, newest last.
   * A folder in the project is Faber's to replace or remove only when its files hash to one of them: the record is
   * outside the project, so no agent and no repository can claim a folder for Faber.
   */
  wrote?: string[];
}

/**
 * One skill folder in the makers' shared format: a topic's kept lessons, one entry each. The engine writes it into the
 * project's `.agents/skills/` through the project-skills writer (R606), which adds the settings block and records the hash.
 */
export interface LessonSkill {
  /** The folder and the skill's name: `learned-<topic>`. */
  name: string;
  /** The one line every session carries: the moments the lessons apply to. The tools match work against it. */
  description: string;
  /** The text of `SKILL.md` under its settings block. */
  text: string;
}

/** One file to bring: where from, how long and what it must be. */
export interface RemoteFile {
  /** Under the folder it goes to. */
  path: string;
  url: string;
  size: number;
  sha256: string;
}

/** A model a search found. */
export interface LocalOffer {
  /** `owner/name`, as on the site. */
  repo: string;
  downloads: number;
  likes: number;
}

/** One compressed version of a model. */
export interface LocalVersion {
  /** How it was compressed, such as `Q4_K_M`. */
  name: string;
  /** What it downloads. */
  size: number;
  fit: LocalFit;
  /** The one Faber would take on this PC. */
  best: boolean;
}

/** Memory in MB: the PC's own, and its best graphics card's (0 without one). */
export interface LocalPc {
  memory: number;
  graphics: number;
  /** An NVIDIA card whose driver runs the CUDA build. */
  cuda: boolean;
}

/** How well a model fits in a PC. */
export type LocalFit = 'no' | 'tight' | 'good';

/** One model file and how it runs. A number left out is the engine's own choice. */
export interface LocalModel {
  /** What a conversation keeps: it stays when the person renames the model. */
  id: string;
  name: string;
  file: string;
  context: number;
  /** Conversations answered at the same time; they share the context. */
  parallel: number;
  /** The most tokens it thinks before it answers. */
  thinking?: number | null;
  /** How hard it thinks, one of `EFFORTS` in src/store/local_models.ts; a conversation may ask for another of its levels. */
  effort?: string | null;
  /** The levels its `.gguf` engine said the model tells apart, once it was loaded. */
  efforts?: string[];
  /** Minutes without a request before its memory is freed; 0 keeps it loaded. */
  idleMinutes: number;
  gpuLayers?: number | null;
  /** Layers whose experts stay on the processor (mixture-of-experts models). */
  cpuExperts?: number | null;
  /** All the experts stay in normal memory and the card keeps the ones in use, as many as fit. */
  expertCache?: boolean;
  threads?: number | null;
  batch?: number | null;
  cacheK?: string | null;
  cacheV?: string | null;
  checkpoints?: number | null;
  /** Tokens guessed ahead by the model's own draft heads (MTP); 0 or none switches it off. */
  draft?: number | null;
  temperature?: number | null;
  topP?: number | null;
  topK?: number | null;
  minP?: number | null;
  repeatPenalty?: number | null;
  /** Anything else the engine takes, written as on its own command line. */
  extra: string;
  /** What it hands to another AI goes without the person's own messages; the other AI is told so. */
  briefOnly?: boolean;
  /** What the test on this PC measured with these very settings. */
  measured?: LocalMeasured;
}

/** How a model did in the test: tokens a second, and whether it used a tool the way an agent has to. */
export interface LocalMeasured {
  read: number;
  write: number;
  tools: boolean;
}

/**
 * What the person wants the models they picked to follow, in every conversation those answer (`model-instructions.json`, R648).
 */
export interface ModelInstruction {
  id: string;
  name: string;
  text: string;
  /** Short lines that go with every message too. */
  rules: string;
  /** The models that follow it, each as `vendor:model`. */
  models: string[];
  on: boolean;
}

/** Everything saved: the models and, when the person chose one, the engine that runs them. */
export interface LocalModels {
  engine?: string;
  /** The program that runs `.basalt` files, which the other one cannot read. */
  basalt?: string;
  models: LocalModel[];
  /** Files the person took off the list: found again, they stay off. */
  hidden?: string[];
  /** The ids those files had: one that comes back is the same model to what names it (a conversation, an instruction). */
  hiddenIds?: Record<string, string>;
  /** Where the models the person downloads go, when they chose a folder. */
  folder?: string;
  /** What is still coming, in the order it was asked for. */
  downloads?: SavedDownload[];
  /** Files found here that lead no conversation, as they were then: a start does not read them again. 2.0 ignores it. */
  passed?: LocalPassed[];
}
export interface LocalPassed {
  file: string;
  size: number;
  /** When the file was last written. */
  at: number;
}

/** One download: a model, or the engine itself. */
export interface SavedDownload {
  id: string;
  name: string;
  engine: boolean;
  /** Where its files go. */
  folder: string;
  files: RemoteFile[];
}

/** Fields a newer Faber wrote stay on the object as they were read (`unknownField` in rules.ts). */
export interface ProjectBudget {
  schema: number;
  /** Active Chat/auxiliary requests per vendor. */
  unbounded: Partial<Record<Vendor, number>>;
  unboundedAt: Partial<Record<Vendor, number>>;
  lastAt: number;
}

/** Read-only sources approved by location; task folders use their bounded directory reader. */
export type AdoptedKind = 'decisions' | 'taste' | 'tasks';

/** Only these two engine-owned notes accept an approved line, never an arbitrary path. */
export type LearningKind = 'taste' | 'lessons';

export interface MemoryFile {
  path: string;
  source: 'claude' | 'codex' | 'faber';
  revision: string;
  tooLarge: boolean;
  overLimit?: [number, number] | null;
  entries: MemoryEntry[];
}

export interface MemoryList {
  files: MemoryFile[];
  incomplete: boolean;
}

/** One note of `.faber/notes`, with what its own words connect it to. */
export interface MappedNote {
  path: string;
  /** The notes it links to, by path. */
  links: string[];
  /** Links that lead to no note, as written. */
  missing: string[];
  /** The files of the project it names. */
  files: string[];
  /** It names a file that is gone. */
  stale: boolean;
}

export interface MemoryEntry {
  start: number;
  end: number;
  line: number;
  text: string;
  /**
   * Decision lists only (R16), from the trailing mark of `mark`: the text without it and its author ("ai" or "person").
   * An entry with no mark has neither: its author is unknown, never the AI's. `reviewed` is never read from the file
   * (an agent could write it): `mark_kept` and `mark_learning` use Faber's records outside the project.
   */
  body?: string;
  author?: 'ai' | 'person';
  reviewed?: boolean;
  stale?: boolean;
}

export interface MemoryEdit {
  path: string;
  revision: string;
  start: number;
  end: number;
  /** None deletes the entry; Some replaces its text. */
  text?: string | null;
  /** Keeps an AI decision: nothing is written to the project, `apply` returns its identity and content hash to store. */
  keep?: boolean;
  /** Separate person consent to exceed a taste or lesson file's target, as for appending. */
  overTarget?: boolean;
}

/** Derived bookkeeping only; never an approval or a source of start-card text. */
export interface RulesRecord {
  version: number;
  sources: Record<string, string>;
  hash: string;
}

export interface Recents {
  /** Newest first. */
  folders: string[];
  environments: SavedEnvironment[];
}

export interface SavedEnvironment {
  id: string;
  name: string;
  folders: string[];
}

/** A stored folder as the screen shows it. `reason` is a key (`reason.recents.*`) when the folder cannot be picked. */
export interface FolderView {
  path: string;
  name: string;
  parent: string;
  reason?: string | null;
}

export interface EnvironmentView {
  id: string;
  name: string;
  folders: FolderView[];
}

export interface RecentsView {
  folders: FolderView[];
  environments: EnvironmentView[];
}

export interface RecordPart {
  file: string;
  count: number;
  bytes: number;
}

export interface RecordEarlier {
  /** The size of the messages in the main file: they are the last thing in it, before `]}`. */
  newest: number;
  parts: RecordPart[];
}

export interface MessageHit {
  conversationId: string;
  area: Area;
  title: string;
  messageIndex: number;
  snippet: string;
  highlights: MessageHighlight[];
}

/** UTF-16 offsets in the snippet, matching the screen's string offsets. */
export interface MessageHighlight {
  start: number;
  end: number;
}

export interface MessageSearch {
  ready: boolean;
  hits: MessageHit[];
}

export interface StorageUsage {
  totalBytes: number | null;
  freeBytes: number | null;
  byKind: StorageKinds;
  copiesByProject: Record<string, (number | null)>;
  unassignedCopyBytes: number | null;
  partial: boolean;
}

export interface StorageKinds {
  copies: number | null;
  reports: number | null;
  tools: number | null;
  rewind: number | null;
  helperTranscripts: number | null;
  conversations: number | null;
  rest: number | null;
}

/** Older engines check their executable's identity here. New ones name the row rules. */
export interface ListFile {
  build: string;
  rows: ListRow[];
}

export interface ListRow {
  file: string;
  len: number;
  /** The file's last change, in seconds and nanoseconds since 1970. */
  modified: [number, number] | null;
  temporary: boolean;
  index: IndexedSummary;
}

/** Sidebar fields and the extra facts an authorized agent's list needs from the same saved record. */
export interface IndexedSummary {
  row: Summary;
  agent: AgentSummary | null;
  child_on_start?: ChildOnStart;
  message_count?: number;
  /** Whether it follows a pull request that is still read. Missing in a row an older Faber wrote. */
  follows_pr?: boolean;
}

export interface AgentSummary {
  state: RunStateName;
  copy_path: string | null;
  pages?: Record<string, number>;
  latest_reply?: ReplyIndex;
}

/** The conversation replacement commits the move; until then group membership must roll back after a crash. */
export interface GroupMove {
  conversationId: string;
  groups: ChatGroup[];
}

/** Approving a location never approves its words or permits an adapter to write them. */
export interface AdoptedFile {
  version: number;
  root: string;
  target: string;
}

/** What a saved team member may still do after Faber reopens. */
export type ChildOnStart = 'quiet' | 'active' | 'owesReport';

/** A folder of chats with its own instructions and knowledge files (`engine::groups` keeps them). */
export interface ChatGroup {
  id: string;
  name: string;
  instructions: string;
  files: GroupFile[];
  conversationIds: string[];
}

export interface GroupFile {
  id: string;
  name: string;
  size: number;
  mime?: string;
}

export type TranscriptKind = 'text' | 'tool' | 'result';

export interface TranscriptEntry {
  at: number;
  kind: TranscriptKind;
  tool?: string;
  text: string;
}

export interface TranscriptPage {
  version: number;
  entries: TranscriptEntry[];
}

/** A helper call written beside its pages: what is needed to place it again if the saved record never got that far. */
export interface TranscriptCallRecord {
  message: string;
  tool: ToolUse;
}

export interface RelocationRecord {
  version: number;
  data_parent: string;
  workspace_parent: string;
  workspace_leaf: string;
  root: string;
}

export interface UnixChatRecord {
  root: [number, number];
}

/** A file the user attached, as it comes from the screen. */
export interface Attachment {
  name: string;
  base64: string;
}
