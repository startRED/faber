// The shapes of projects, checks, tools, copies and rewind. A value in memory is its JSON: an absent property is a field the file
// leaves out, and reads as empty, false or none. How each is read and written is in codec/projects.ts.
import type { Choice, ContextFill, Message, NativeRewind, OwnServer, Plan, QueuedTurn, RewindCoverage, RewindPoint, SavedValue, Vendor, VisualKind } from './model.ts';

/** The branch open in the project's folder and how many commits of a conversation's copy it lacks. */
export interface WorkHome {
  branch: string;
  commits: number;
}

export interface CommitSaved {
  commit: string;
  files: number;
}

export type RecoveryFileState = 'clean' | 'changed' | 'unknown';

export interface RecoverySnapshot {
  state: RecoveryFileState;
  mergeInProgress: boolean | null;
  rebaseInProgress: boolean | null;
  mailApplyInProgress: boolean | null;
  cherryPickHead: boolean | null;
  revertHead: boolean | null;
  conflicts: string[];
  conflictsIncomplete: boolean;
  scope: string;
}

export interface ChangeList {
  files: FileChange[];
  incomplete: boolean;
  next?: string | null;
}

export interface FileChange {
  path: string;
  added: number;
  removed: number;
  binary: boolean;
  /** False for binary files or a new file that could not be counted within the read budget. */
  countsKnown?: boolean;
  tooLarge?: boolean;
  status: 'modified' | 'added' | 'deleted';
}

export interface ChangePatch {
  text: string;
  tooLarge: boolean;
  binary: boolean;
  error?: string | null;
}

/**
 * What the previous run left when it did not end cleanly: when this start saw it (`at`), when that run started (`started`),
 * and whether `crashes.jsonl` has a panic line from that run (`panic`). The screen shows one calm note and never the panic text.
 */
export interface UncleanExit {
  at: number;
  started?: number;
  panic: boolean;
  panicOnly?: boolean;
}

export interface FileView {
  /** The file inside the folder, with `/` between its parts; empty when the reference was refused. */
  path: string;
  /** The line asked for, and the last one of a range, when they are in the file. */
  line?: number;
  end?: number;
  /** The number of the first line of `text`, from 1. */
  first: number;
  text: string;
  /** How many lines the file has. */
  total: number;
  tooLarge: boolean;
  binary: boolean;
  /** An `error.*` key: outside the folder, missing, or unreadable. */
  error?: string;
}

export interface McpServerRow {
  name: string;
  source: 'catalog' | 'project' | 'user' | 'own';
  status?: string;
  enabled?: boolean;
}

export interface McpServerList {
  vendor: Vendor;
  readAt?: number;
  rows: McpServerRow[];
}

export interface Mention {
  /** Relative to the working folder, with `/` between its parts; a folder ends with `/`. */
  path: string;
  dir: boolean;
}

/** What the Projects screen shows about a project's proof. */
export interface ProofView {
  /** The commands Faber's checks run: the confirmed ones, or the declared ones while nothing is confirmed. */
  commands: string[];
  /** The commands the project declares now (its rules file, or a detected default). */
  declared: string[];
  /** `agents`, `claude`, `detected` or `none`. */
  source: 'agents' | 'claude' | 'detected' | 'none';
  /** The owner confirmed exactly what the project declares now. */
  confirmed: boolean;
  /** A list was confirmed before and the project declares something else now. */
  changed: boolean;
  /** What runs first in the clean copy, found from the project's lock files (shown with the proof; the owner does not edit it). */
  setup?: string[];
  /** True when Faber automatically discovered standard safe checks for the project (R603). */
  autoFound?: boolean;
}

/**
 * Where a goal stands. Checking and being fixed are not stored: the first is a check under way, the second a broken goal
 * whose conversation works.
 */
export type GoalState = 'holding' | 'broke' | 'needsYou' | 'paused';

/** A failure seen once, waiting to be seen again `RECHECK` later. */
export interface GoalFailure {
  sig: string;
  at: number;
}

/** Fields a newer Faber wrote stay on the object as they were read (`unknownField` in rules.ts). */
export interface Goal {
  id: string;
  /** The person's words: "no crashes". */
  words: string;
  /** One of the project's confirmed checks, exactly as confirmed. Never free text. Empty for a crash goal. */
  check: string;
  /** Set for a crash goal: what it has seen of the crash file so far. */
  crashes?: CrashWatch;
  state: GoalState;
  /** When the check last gave an answer, in Unix seconds. */
  lastRun?: number;
  failed?: GoalFailure;
  /** The failure a conversation was started for: the same failure after it ended is not given a second one. */
  woke?: string;
  /** The conversation fixing it (or the last one that did). */
  conversation?: string;
  /** Why it needs the person, as a `reason.goal.*` key. */
  reason?: string;
}

/**
 * What a crash goal has seen of the installed Faber's crash file. Lines are told apart by their time, never by a place in
 * the file: the file drops its oldest half when it is full, so an offset would point at the wrong line afterwards.
 */
export interface CrashWatch {
  /**
   * Lines with a time after this (Unix milliseconds) are new. It starts at the time the goal was added and moves up when a
   * fix is started for the lines that broke it; until then the same lines are seen again, as a failing check is.
   */
  since: number;
  /**
   * The crashes a fix was started for (or that came back after one), with the build each came from: the installed app keeps
   * its bug until it is updated, so the same crash from that build is no news. The newest `HANDLED_MAX`.
   */
  fixed?: Handled[];
}

/** One crash, as `crash_name` calls it, and the build that wrote it. */
export interface Handled {
  sig: string;
  version: string;
  commit: string;
}

/** The day's spending on fixes, by the PC's local day number. */
export interface GoalsDay {
  n: number;
  usd: number;
  /** Conversations started on that day. */
  started: number;
  /** Script-gated checks that passed today with zero AI tokens spent (R602). */
  passed: number;
  /** Broken goals fixed and confirmed holding today. */
  fixed: number;
  /** Expiring-quota off-hours reviews completed today (R605). */
  reviewed: number;
}

/** Calm one-line morning summary of off-hours activity (`meta-harness.md`). */
export interface GoalsAwayNote {
  key: string;
  n: number;
}

/** Fields a newer Faber wrote stay on the object as they were read (`unknownField` in rules.ts). */
export interface Goals {
  /** The person's switch for this project (Settings > Projects). Off until they turn it on. */
  auto: boolean;
  /** The person saw the daily limit when they first turned it on. */
  capSeen: boolean;
  items: Goal[];
  day: GoalsDay;
}

/** What the screen shows of one goal. */
export interface GoalRow {
  id: string;
  words: string;
  check: string;
  /** A crash goal: it watches the installed Faber's crash file, and has no check. */
  crashes?: boolean;
  /** `holding`, `checking`, `fixing`, `needsYou` or `paused`. */
  state: 'holding' | 'checking' | 'fixing' | 'needsYou' | 'paused';
  reason?: string;
  /** Unix seconds. */
  lastRun?: number;
  conversation?: string;
}

/** A project's goals as Settings and the project page show them. */
export interface GoalsView {
  auto: boolean;
  capSeen: boolean;
  capUsd: number;
  /** Spent on fixes today, so far. */
  spentUsd: number;
  /** The project's confirmed checks a goal can use; none while the person has not confirmed the list. */
  checks: string[];
  /** A crash goal can be added: the project is Faber's own repository and the installed Faber's data folder is known. */
  canWatchCrashes: boolean;
  goals: GoalRow[];
  /** Calm one-line summary of off-hours checks, fixes, or expiring-quota passes today (R605). */
  awaySummary?: GoalsAwayNote;
}

/** A pull request as its tab shows it. */
export interface PrView {
  number: number;
  title: string;
  /** `open`, `merged` or `closed`. */
  state: 'open' | 'merged' | 'closed';
  draft: boolean;
  /** The branch and the commit it points at. */
  head: string;
  headOid: string;
  /** The branch it goes into. */
  base: string;
  commits: number;
  files: number;
  additions: number;
  deletions: number;
  checks: PrCheck[];
  /** How many checks failed, counted before the list is cut. */
  failing: number;
  /** Comments and reviews with words, oldest first. */
  comments: PrComment[];
  body: string;
  /** Why the person may not merge now; nothing when they may. */
  blocked?: PrBlocked;
  /** How it will be merged (`merge`, `squash` or `rebase`), read only when nothing else holds it back. */
  method?: 'merge' | 'squash' | 'rebase';
}

export interface PrCheck {
  name: string;
  /** `passing`, `failing` or `pending`. */
  state: 'passing' | 'failing' | 'pending';
  /** How long it ran, once it ended. */
  seconds?: number;
  /** A failed check's own short words and its page. */
  said?: string;
  link?: string;
}

export interface PrComment {
  author: string;
  /** When it was written, in milliseconds. */
  at?: number;
  body: string;
  /** A review's words rather than a comment. */
  review: boolean;
}

/** Why "Merge" is off, in the order the person would fix it. */
export type PrBlocked =
  /** Merged or closed already. */
  | {
      why: 'ended';
    }
  | {
      why: 'draft';
    }
  | {
      why: 'failing';
      checks: string[];
    }
  | {
      why: 'pending';
    }
  /** No check has run on it yet (right after a push, before CI registers one): a commit never tested is never merged. */
  | {
      why: 'noChecks';
    }
  | {
      why: 'conflict';
    }
  /** Its branch is behind the base. */
  | {
      why: 'behind';
    }
  /** GitHub's own rules hold it: a review or a branch rule. */
  | {
      why: 'held';
    }
  /** GitHub has not said it can be merged. */
  | {
      why: 'unknown';
    }
  /** The repository allows no way of merging. */
  | {
      why: 'noMethod';
    }
  /** gh could not say how the repository merges. */
  | {
      why: 'methodUnread';
    };

export interface Schedule {
  id: string;
  title: string;
  prompt: string;
  recurrence: Recurrence;
  /** The conversation chosen for repeated prompts. None opens a new conversation per run. */
  target: string | null;
  graceMs: number;
  paused: boolean;
  enabledByPerson: boolean;
}

export type ScheduleState = 'claimed' | 'running' | 'done' | 'stopped' | 'interrupted' | 'unconcluded' | 'failed' | 'skipped';

export interface ScheduleRun {
  id: string;
  due: number | null;
  started: number;
  conversation: string | null;
  state: ScheduleState;
  reason: string | null;
}

export interface ScheduleEntry {
  schedule: Schedule;
  /** Earliest occurrence that has not been decided. Edits cannot rewind delivery. */
  cursor: number;
  runs: ScheduleRun[];
}

export interface ScheduleBook {
  version: number;
  entries: ScheduleEntry[];
}

export type Recurrence =
  | {
      kind: 'once';
      at: number;
    }
  | {
      kind: 'every';
      from: number;
      minutes: number;
    }
  /** Sunday is bit 0. Save the mask so an edit and a resumed run interpret it the same way. */
  | {
      kind: 'localTime';
      hour: number;
      minute: number;
      weekdays: number;
    };

export type WorkflowStep =
  | {
      kind: 'agent';
      title: string;
      prompt: string;
    }
  | {
      kind: 'check';
      title: string;
      confirmed: string;
    }
  | {
      kind: 'approval';
      title: string;
      question: string;
    }
  | {
      kind: 'review';
      title: string;
    };

export interface Workflow {
  id: string;
  title: string;
  revision: number;
  steps: WorkflowStep[];
}

export type WorkflowStatus = 'ready' | 'running' | 'waiting' | 'interrupted' | 'failed' | 'done' | 'stopped';

export interface WorkflowAttempt {
  id: string;
  conversation: string | null;
}

export interface WorkflowReceipt {
  attempt: string;
  detail: string;
  evidence: string[];
}

export interface WorkflowRun {
  id: string;
  workflow: Workflow;
  status: WorkflowStatus;
  attempt: WorkflowAttempt | null;
  finished: WorkflowReceipt[];
}

export interface WorkflowBook {
  version: number;
  workflows: Workflow[];
  runs: WorkflowRun[];
}

/** What the screen shows. */
export interface ProjectSettingsState {
  files: string[];
  /** Nothing waits for the person: there is no such file, or they trusted these contents. */
  trusted: boolean;
  /** What trusting sends back; none when a file cannot be read, which cannot be trusted. */
  revision?: string | null;
}

/**
 * - `inUse`: Faber wrote it or the person turned it on, and its files are the recorded ones.
 * - `off`: It came with the repository, or the person turned it off: nothing is recorded for it.
 * - `changed`: It was in use and its files changed outside Faber since.
 * - `refused`: No tool should get it as it is: a link, a name that is not its folder's, no description, too big.
 */
export type ProjectSkillState = 'inUse' | 'off' | 'changed' | 'refused';

export interface ProjectSkill {
  /** The folder's name, which is the skill's. */
  name: string;
  /** When it loads: the line every session reads to decide whether to open the file. */
  description: string;
  state: ProjectSkillState;
  /** The hash of its files as listed. Turning it on sends this back, and records it only if the files are still these. */
  revision?: string;
}

export interface ProjectSkillList {
  skills: ProjectSkill[];
  /** The characters of names and descriptions the skills in use add to every session of the project. */
  cost: number;
  target: number;
  /** More folders than Faber reads: the rest are not listed and not in use. */
  limited: boolean;
}

export interface AnswerChanges {
  files: FileChange[];
  total: number;
  coverage: RewindCoverage;
  sealed: boolean;
  shared: boolean;
}

export interface AnswerChangePatch {
  lines: string[];
  total: number;
  binary: boolean;
  tooLarge: boolean;
  notice?: 'answerChanges.properties' | 'answerChanges.emptyAdded' | 'answerChanges.emptyDeleted';
}

export type RewindMode = 'files' | 'conversation' | 'both';

export interface RewindRequest {
  conversationId: string;
  messageId: string;
  mode: RewindMode;
  /** Each conflicting path needs its own explicit choice. The default is to keep the current file. */
  savedVersions: string[];
}

export interface RewindRedoRequest {
  conversationId: string;
  id: string;
  savedVersions: string[];
}

export interface RewindRedoInfo {
  id: string;
  messageId: string;
  mode: RewindMode;
  expiresAt: number;
  recovery?: boolean;
}

export interface RewindRunning {
  conversationId: string;
  writers: string[];
  unknown: boolean;
}

export interface RewindFile {
  path: string;
  action: 'replace' | 'recreate' | 'remove';
  conflict: boolean;
  unavailable: boolean;
}

export interface RewindPreview {
  files: RewindFile[];
  replacements: number;
  recreations: number;
  removals: number;
  conflicts: number;
  messages: number;
  coverage: RewindCoverage;
  running: RewindRunning[];
  recovery: boolean;
  redoExpiresAt: number | null;
  /** The screen must disclose the known limit of writers outside Faber with an already-open handle. */
  notice: string;
}

export interface RewindResult {
  id: string;
  restored: string[];
  kept: string[];
  failed: string[];
  partial: boolean;
  recovery: boolean;
  notice: string | null;
}

export interface RewindImage {
  oid: string;
  bytes: number;
  protection: number[];
  identity: number[];
  pack?: string;
  offset?: number;
}

export interface RewindSnapshot {
  files: Record<string, RewindImage>;
  absent: string[];
  skipped: string[];
  complete: boolean;
  excluded: string[];
}

/** Only conversation state that can go back. Grants, spend and publication are deliberately absent. */
export interface RewindSavedConversation {
  messages: Message[];
  piece_values: SavedValue[];
  sessions: Partial<Record<Vendor, string>>;
  tentative: Partial<Record<Vendor, string>>;
  choice: Choice | null;
  plan: Plan | null;
  context: ContextFill | null;
  summary: string | null;
  queued: QueuedTurn[];
  native?: NativeRewind;
}

export interface RewindSavedPoint {
  info: RewindPoint;
  folder: string;
  root: string;
  root_identity: number[];
  conversation: string;
  parent: string | null;
  sequence: number;
  before: RewindSnapshot;
  after: RewindSnapshot | null;
  saved: RewindSavedConversation;
  writers: string[];
  unknown_author: boolean;
  review_shared?: boolean;
}

export interface RewindFileOperation {
  path: string;
  before: RewindImage | null;
  after: RewindImage | null;
  applied: boolean;
  after_identity: number[] | null;
  temporary: RewindTemporaryFile | null;
  displaced: RewindTemporaryFile | null;
  installing: boolean;
}

export interface RewindTemporaryFile {
  path: string;
  identity: number[] | null;
}

export interface RewindJournal {
  id: string;
  conversation: string;
  point: string | null;
  message_id: string | null;
  mode: RewindMode | null;
  folder: string;
  root: string;
  root_identity: number[];
  at: number;
  expires: number;
  operations: RewindFileOperation[];
  before: RewindSavedConversation;
  after: RewindSavedConversation;
  files_done: boolean;
  conversation_done: boolean;
  redo: boolean;
  messages_restored?: boolean;
  retained: [string, RewindImage][];
  partial: boolean;
}

/** Catalog controls use the same persisted switches; uninstalling remains a separate operation. */
export interface KitSelection {
  disabled: string[];
  always: string[];
}

export interface KitSnapshotState {
  items: ToolItem[];
  plugins?: PluginDefinition[];
}

export interface StorageMoveLeft {
  id: string;
  reason: 'reason.storage.moveChanged' | 'reason.storage.moveInUse' | 'reason.storage.moveFailed';
}

export interface StorageMoveOutcome {
  moved: string[];
  bytes: number;
  /** Items that stayed where they were, with why. */
  left: StorageMoveLeft[];
  /** Why the move ended before its last item, if it did; the items after it stayed too. */
  stopped: string | null;
}

export interface StorageMoveJournal {
  attempt: string;
  /** The destination's `tools` folder. */
  target: string;
  /** Items this attempt may have published or set aside, the last one possibly unfinished. */
  items: StorageMoving[];
}

export interface StorageMoving {
  id: string;
  folder: string;
  /** The copy was renamed into its place: from then on, and only then, a copy there is this move's own to delete. */
  published: boolean;
  /** The rename into place was about to happen: with the staging copy gone, what stands there is this move's own. */
  publishing?: boolean;
}

/** An unswitched copy under `target` (a `tools` folder) that could not be deleted when its move ended. */
export interface StorageLeftover {
  id: string;
  target: string;
  folder: string;
}

export interface NpmPackage {
  path: string;
  package: string;
  version: string;
  integrity: string;
  url: string;
}

export interface PluginDefinition {
  /** The skill's folder name in Faber's store. */
  id: string;
  /** The pinned SKILL.md name when it differs from the catalog id. */
  cliName?: string;
  /** What it is for, as a key of the screen's words (`tools.job.<job>`). */
  job: string;
  /** Browsing recommendation only; it never installs or enables a tool. */
  tier: ToolTier;
  /** The SPDX licence of its repository, shown before it installs. */
  license: string;
  /** `owner/name` on GitHub. */
  repo: string;
  /** The pinned commit; a newer one enters only with a new catalog (R50: tools never update themselves). */
  commit: string;
  /** The skill's folder inside the repository. */
  path: string;
  /** `digest` of that folder at that commit. */
  digest: string;
  /** Set for a tool server rather than a skill: what installs is the npm package, and `commit` is its release's. */
  server?: ToolServer;
  /** Only reviewed servers that touch no PC files and need no setup may opt into Chat. */
  chatSafe: boolean;
  runtime?: ToolRuntime;
  parts: PluginPart[];
}

export interface PluginPart {
  id: string;
  kind: PluginPartKind;
  cliName?: string;
  path: string;
  /** Folder digests use the skill algorithm; a prompt file uses SHA-256 of its bytes. */
  digest: string;
  server?: ToolItem;
}

export type PluginPartKind = 'skill' | 'command' | 'agent' | 'server';

export interface PluginDeliveryConfig {
  developer_instructions: string;
}

export interface ReplacementPlan {
  item: ToolItem;
  plugin: PluginDefinition | null;
  old_commit: string;
  enabled: boolean;
  disabled_location: boolean;
  old_digest: string;
  selection: number[] | null;
  previous_receipt: string | null;
}

export interface ReplacementJournal {
  plan: ReplacementPlan;
  finished: boolean;
  rolled_back: boolean;
}

export interface ToolRuntime {
  kind: ToolRuntimeKind;
  source: string;
  sha256: string;
  size: number;
  /** Empty for a runtime without model weights. */
  weights_license: string;
  capability: string;
  /** The exact Python version uv downloads and manages for it; otherwise the computer's Python 3.12. */
  python?: string;
  min_vram_mb?: number;
  command: string;
}

export type ToolRuntimeKind = 'python' | 'file';

export interface RuntimeInterpreterPins {
  id: string;
  commit: string;
  source: string;
  files: Record<string, string>;
}

/** One skill of the catalog. */
export interface ToolItem {
  /** The skill's folder name in Faber's store. */
  id: string;
  /** The pinned SKILL.md name when it differs from the catalog id. */
  cliName?: string;
  /** What it is for, as a key of the screen's words (`tools.job.<job>`). */
  job: string;
  /** Browsing recommendation only; it never installs or enables a tool. */
  tier: ToolTier;
  /** The SPDX licence of its repository, shown before it installs. */
  license: string;
  /** `owner/name` on GitHub. */
  repo: string;
  /** The pinned commit; a newer one enters only with a new catalog (R50: tools never update themselves). */
  commit: string;
  /** The skill's folder inside the repository. */
  path: string;
  /** `digest` of that folder at that commit. */
  digest: string;
  /** A skill's pins before this one, which Faber checked too: a copy of one stays in use until the person updates it. Whoever
   * moves a pin adds the one it leaves; without it every installed copy is lost to the sessions the day Faber updates. */
  earlier?: { commit: string; digest: string }[];
  /** Set for a tool server rather than a skill: what installs is the npm package, and `commit` is its release's. */
  server?: ToolServer;
  /** Only reviewed servers that touch no PC files and need no setup may opt into Chat. */
  chatSafe: boolean;
  runtime?: ToolRuntime;
  /** For a skill the person wrote or changed: when to use it, in their words. */
  own?: string;
}

/**
 * A pinned npm server and its curated runtime tree that Node runs and the CLIs speak to over
 * stdio (MCP). Faber writes its arguments and environment itself, so its data collection and update checks stay off.
 */
export interface ToolServer {
  tree?: NpmPackage[];
  package: string;
  version: string;
  /** The script Node runs, relative to the package. */
  entry: string;
  args: string[];
  env: Record<string, string>;
}

/** `retired`: it left the catalog. It is only shown where a copy is still installed, and no session gets it unasked. */
export type ToolTier = 'recommended' | 'more' | 'retired';

export interface ToolRemoved {
  agent: boolean;
  commit: string;
  enabled: boolean;
  restoring: boolean;
  restored: boolean;
}

export interface ToolInventoryRow {
  name: string;
  kind: 'skill' | 'plugin' | 'server';
  source: 'catalog' | 'user' | 'project';
  location: string;
  enabled?: boolean;
  catalogId?: string;
  status?: string;
}

/** One thing installed in a CLI itself and not in Faber: no session gets it. */
export interface OutsideTool {
  id: string;
  name: string;
  kind: 'skill' | 'command' | 'server' | 'plugin' | 'hooks';
  /** The CLIs that have it. */
  vendors: Vendor[];
  /** The plugin it is a part of. */
  from?: string;
  /** What it says of itself. */
  note?: string;
  /** It brings or starts a program. */
  programs: boolean;
  /** The names of what the person writes again, as a key: its value was never read out. */
  needs: string[];
  /** Faber has one of the same name: its id in the Catalog, or `own-` and the saved server's name. */
  here?: string;
}
/** What became of bringing one: the new skill or server, what Faber already has, or the server with the blanks to fill. */
export interface OutsideBrought {
  skill?: string;
  server?: string;
  here?: string;
  form?: OwnServer;
}

export interface ToolInventoryIssue {
  source: 'user' | 'project';
  kind: 'skill' | 'plugin';
  reason: 'unavailable' | 'unreadable' | 'limited' | 'unsupported';
}

export interface ToolInventoryList {
  vendor: Vendor;
  rows: ToolInventoryRow[];
  issues: ToolInventoryIssue[];
}

/** One result of one check. */
export interface VerifyJournalEntry {
  /** The project folder the check belongs to (a copy's results count for its project). */
  project: string;
  command: string;
  /** The content it read (`verify::input_key`); none when it could not be told. */
  key?: string;
  ok: boolean;
  millis: number;
  at: number;
  /** The most memory it held at once, in bytes, when the runner could tell. */
  peak?: number;
}

/**
 * How much a verify checks.
 * - `fast`: The checks the changed files can affect.
 * - `full`: Every check.
 */
export type VerifyLevel = 'fast' | 'full';

/**
 * How one check came out.
 * - `notFinished`: It ran out of time, or could not start.
 * - `unchanged`: It passed before on exactly the same content.
 * - `leftOut`: No changed file is one it reads.
 */
export type VerifyVerdict = 'passed' | 'failed' | 'notFinished' | 'unchanged' | 'leftOut';

/** One check of a run. */
export interface VerifyCheck {
  command: string;
  verdict: VerifyVerdict;
  millis: number;
  /** The short failures (R155: at most 20, of 8 lines each). */
  failures?: string[];
  /** The tool's one-line tally ("failed (exit 1): 2 errors"). */
  summary?: string;
}

/** A whole run. */
export interface VerifyOutcome {
  level: VerifyLevel;
  checks: VerifyCheck[];
  millis: number;
  /** The log, relative to the folder. */
  log?: string;
  /** Why nothing ran, as a key: `reason.verify.noChecks`, `reason.verify.nothingChanged`, `reason.verify.stopped`. */
  reason?: string;
}

export interface VisualVersion {
  messageId: string;
  /** Zero-based index among the message's fenced code blocks, including nonvisual ones. */
  block: number;
  /** UTF-16 offsets spanning the complete fenced block in the message's text. */
  start: number;
  end: number;
  kind: VisualKind;
  source: string;
  file?: string;
}

export interface VisualAnswer {
  id: string;
  /** None lets the screen name an untitled answer in its own language. */
  name?: string;
  kind: VisualKind;
  versions: VisualVersion[];
}
