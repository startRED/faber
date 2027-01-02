// The shapes of conversations, messages, settings and what the engine derives from them. A value in memory is its JSON: an absent property is a field the file
// leaves out, and reads as empty, false or none. How each is read and written is in codec/model.ts.
import type { Appearance } from './host.ts';
import type { KeptDecision } from './kept.ts';
import type { PieceValue } from './pieces.ts';

export interface FaberAct {
  kind: ActKind;
  actor: Actor;
  what: string;
  why?: string;
  params?: Record<string, string>;
  change?: ActChange;
  sent?: string;
}

/**
 * - `commit`: The person saved a local commit from the Changes tab.
 * - `reach`: An agent's `Ask` command ran without the person's yes, because the conversation is in Full Access (R587).
 */
export type ActKind = 'route' | 'kit' | 'wake' | 'recovery' | 'helper' | 'commit' | 'reach';

export type Actor =
  | {
      who: 'faber';
    }
  | {
      who: 'ai';
      vendor: Vendor;
      model?: string;
      role: ActorRole;
    };

export type ActorRole = 'router' | 'helper';

export type ActChange = 'composerModel' | 'keepGoing' | 'toolKit' | 'checks' | 'settings';

export type BackgroundState = 'running' | 'done' | 'stopped' | 'failed';

export interface BackgroundCommand {
  id: string;
  conversationId: string;
  vendor: Vendor;
  command: string;
  started: number;
  output: string;
  state: BackgroundState;
  stoppable: boolean;
}

export interface BackgroundList {
  revision: number;
  items: BackgroundCommand[];
}

export interface BatchAccess {
  requiredTools?: string[];
  requiredAccounts?: string[];
  repeatedPattern?: boolean;
  failureCostHigh?: boolean;
}

export interface PlanBatch {
  integratedCheck: string;
  items: Record<string, BatchAccess>;
  /** When each piece was declared or last changed, for ordering executable receipts. */
  changedAfter: Record<string, number>;
}

export interface BatchItem {
  id: string;
  title: string;
  requiredTools: string[];
  requiredAccounts: string[];
  dependsOn: string[];
  repeatedPattern: boolean;
  failureCostHigh: boolean;
}

export interface PreflightEnv {
  folderPresent: boolean;
  availableTools: string[];
  availableAccounts: string[];
}

export type BlockerKind = 'folder' | 'tool' | 'account' | 'dependency';

export interface SharedBlocker {
  kind: BlockerKind;
  prerequisite: string | null;
  itemIds: string[];
}

export interface BatchPreflight {
  ready: BatchItem[];
  blocked: string[];
  sharedBlockers: SharedBlocker[];
}

export type BatchMode =
  | 'serial'
  | 'parallel'
  | { pilotFirst: {
      pilotId: string;
      restIds: string[];
    } };

export interface BatchProof {
  pieceProofs: Record<string, boolean>;
  integratedPassed: boolean;
  integratedStale: boolean;
  integratedRan: boolean;
}

export type UnblockedBy = 'person' | 'engine' | 'quota' | 'childWork';

export type StallDiagnosisKind = 'pendingApproval' | 'parkedAction' | 'failedChecks' | 'stuckLoop' | 'quotaWait' | 'waitingOnChildren' | 'backgroundCommand' | 'projectPaused';

export interface StallDiagnosis {
  lastProgress: string;
  /**
   * A reason key for the screen, or the conversation's own note for a declared wait without child IDs.
   * The running row already carries the arguments for keys such as the stall duration and child count.
   */
  missingOrBlocker: string;
  unblockedBy: UnblockedBy;
  kind: StallDiagnosisKind;
}

export interface SiteTabs {
  /** In the order the strip shows them. */
  tabs: SiteTab[];
  /** The tab in front, by id. */
  front?: string;
  /** The tab the agent opens its pages in and acts on, by id. */
  agent?: string;
  /** The number the next tab's id takes, so an id is never given twice, even after the highest tab closed. */
  next?: number;
  /** Tabs the person closed, oldest first, for "Reopen closed tab". */
  closed?: SiteTab[];
}

export interface SiteTab {
  /** `t1`, `t2`…: only grows within a conversation, so a tab closed and a new one never share a name. */
  id: string;
  /** Empty for a new tab that has opened nothing yet. */
  url: string;
  title?: string;
}

/** A line an edit step added or removed. */
export interface ChangedLine {
  added: boolean;
  text: string;
}

/** The counts cover every changed line; `lines` keeps only the first [`KEPT`]. */
export interface Change {
  added: number;
  removed: number;
  lines: ChangedLine[];
}

export type Part =
  | {
      type: 'text';
      text: string;
    }
  /** `data` (base64) from the driver to the engine, which puts it on disk and keeps `stored`, the pages to read it back. */
  | {
      type: 'image';
      mime: string;
      data?: string;
      stored?: ToolDetail;
    }
  | {
      type: 'resource';
      uri: string;
      mime?: string;
      text?: string;
    }
  | {
      type: 'json';
      value: unknown;
    }
  /** An interface a tool server offers for its result (`ui://`). */
  | {
      type: 'ui';
      uri: string;
      mime: string;
    };

/**
 * Where a conversation stands: the one set of states the sidebar, the running list, a read by another agent and the command
 * line all use (`ended::run_state`). Stored in the list as `working`, `waiting`, `concluded`, `unconcluded`, `stuck`,
 * `interrupted`, `stopped` and `failed`.
 * - `waiting`: Waiting for the person: a question, a permission, or a conclusion that is blocked or needs them.
 * - `concluded`: The agent concluded it (a closing call with the outcome done), or answered a plain question.
 * - `unconcluded`: The turn ended and the agent never concluded.
 * - `stuck`: It spends time or quota and shows no new result (`Conversation::stuck`).
 * - `stopped`: The person stopped it.
 * - `interrupted`: Its turn was cut off by Faber closing or crashing (`Message::closed`).
 */
export type RunStateName = 'working' | 'waiting' | 'concluded' | 'unconcluded' | 'stuck' | 'failed' | 'stopped' | 'interrupted';

/** The command line's reply-only ending. A plain answer and an explicit done box have different meanings there. */
export type ReplyState = 'new' | 'concluded' | 'ended' | 'interrupted' | 'stopped' | 'failed';

export interface ToolFacts {
  /** Each file it changed, once, in the order it first changed it. */
  edited?: string[];
  /** The checks it ran (tests, lints, builds: `nudge::is_check`), and how many of them failed. */
  checks: number;
  failed: number;
  /**
   * The changed files whose name the brief never mentions. Empty when the CLI gives no brief (Codex names its subagents
   * only), since nothing can be compared.
   */
  unnamed?: string[];
}

/** One thing Faber noticed. `file` is the path as the agent's tool named it, shortened to the project for the screen. */
export type GuardFact =
  /** A test was turned off (a skip or ignore mark) or the others were turned off by focusing one (`only`). */
  | {
      kind: 'skipped';
      file: string;
    }
  /** A test file lost assertions: more removed than added. */
  | {
      kind: 'weakened';
      file: string;
      removed: number;
    }
  /** A test file was deleted. */
  | {
      kind: 'deleted';
      file: string;
    }
  /** Code that still says it is not written (`todo!()`, `NotImplementedError`, "not implemented"). */
  | {
      kind: 'stub';
      file: string;
    }
  /** Files changed that no plan step named and the request did not mention. */
  | {
      kind: 'outside';
      files: string[];
      count: number;
    };

/** One reading of one window. */
export interface UsagePoint {
  /** Unix seconds. */
  at: number;
  /** 0 to 1. */
  used: number;
  resets_at: number;
}

/** A span in which Faber itself was using the vendor: a user turn, a router question, a pulse or a summary. */
export interface UsageSpan {
  start: number;
  end: number;
  model: string;
  /** What the span cost in the vendor's own unit (API-equivalent US dollars on either vendor); None when not known. */
  cost: number | null;
  /** Missing counters exclude a span from calibration, while its known API cost is retained. */
  incomplete: boolean;
}

/** The usage profile as it is learned: where in the week the movement of a window happened. */
export interface UsageLearned {
  /** Points moved in each weekday-hour bin. */
  mass: number[];
  /** Seconds of accepted gaps. */
  covered: number;
}

/** One stretch of Faber's own use that moved a window enough to measure: points of the window per unit of cost. */
export interface UsageStretch {
  model: string;
  ppd: number;
}

/** What the stretches say about a vendor's models. */
export interface UsageWeights {
  /** Unnormalised points per API-equivalent dollar, compared only for shared models. */
  raw: Record<string, number>;
  /**
   * The weight of each model in its vendor's quota: raw points per cost over the vendor's median, 0.5 to 2. A model
   * with too few stretches, or an unreliable estimate, has no entry and counts as 1.
   */
  w: Record<string, number>;
  /**
   * The median raw points per cost over the models: the size of the plan in one number. Kept before normalising, so a
   * plan four times larger shows.
   */
  capacity: number | null;
}

/**
 * The offer under a finished answer. `reason` is a key for the screen: `look.fixed` (red to green) or `look.sameText`
 * (text a change removed is still in other files).
 */
export interface LookOffer {
  reason: string;
  /** Where the text a change removed still is, as `path:line` from the conversation's folder (at most `MOST_PLACES`). */
  places?: string[];
}

/**
 * - `gemini`: Antigravity, through its `agy` CLI; the stored id stays `gemini`.
 * - `local`: A model file on this PC (R622). It has no CLI, account or quota of its own: `driver` runs it. Only the person picks it: Auto, reviews and helpers choose among `ALL`.
 */
export type Vendor = 'claude' | 'codex' | 'gemini' | 'local';

/**
 * A session the person started with a CLI in a terminal, as that CLI lists it, which a project conversation can go on with
 * (parity F5). `updated_at` is in milliseconds.
 */
export interface CliSession {
  vendor: Vendor;
  id: string;
  title: string;
  /** The model the session last used, when the CLI says. */
  model?: string;
  updatedAt: number;
}

/** A command or skill advertised by the running CLI. */
export interface AdvertisedCommand {
  name: string;
  skill: boolean;
  note: string | null;
}

export interface AgentCommand {
  vendor: Vendor;
  name: string;
  skill: boolean;
  note?: string | null;
}

/** Chat uses a chosen folder or a private scratch folder; a project uses the folder the user opened. */
export type Area = 'chat' | 'project';

export type Role = 'user' | 'assistant';

export type Status = 'streaming' | 'done' | 'stopped' | 'error';

export interface Image {
  mediaType: string;
  base64: string;
}

/** Dispatch intent for a quota error that still offers explicit recovery after restart. Consent is never stored here. */
export interface Recovery {
  pick: Pick;
  text: string;
  by_hand: boolean;
  retried: boolean;
  /** The router's `check` for the request; files from before it was kept read as `glance`. */
  check: string;
  scope: string;
  confidence: number;
}

export interface TranscriptPages {
  pages: number;
  failed: boolean;
}

export interface ToolDetail {
  pages: number;
  bytes: number;
  hash: string;
}

/**
 * A piece of a reply's thinking: it starts at `from` in the thinking (UTF-16 units) and came when the reply's text was
 * `at` units long and the agent had started `steps` calls of its own.
 */
export interface ThinkingMark {
  from: number;
  at: number;
  steps: number;
}

/** Verifier-owned command identities, independent of the shortened transcript that the driver returns. */
export interface VerifyChecks {
  passed: string[];
  failed: string[];
}

export interface ToolUse {
  id: string;
  name: string;
  input: unknown;
  ok?: boolean;
  /** Exit code reported for a command. Older records and tools without a process have no code. */
  exitCode?: number;
  /** No running CLI owns this unfinished agent call after restore or copy; no result or end time was observed. */
  interrupted?: boolean;
  output?: string;
  /** Pictures, resources and structured data the result held besides `output`. */
  parts?: Part[];
  /** Command verdicts taken from the verifier before the CLI shortens its report. */
  verify_checks?: VerifyChecks;
  /** Masked end of an oversized failure, kept for a selected-step read. */
  failure_tail?: string;
  /** The user (or the CLI's own approval) refused the tool, so it never ran; `ok` is false but nothing failed. */
  declined?: boolean;
  /** The subagent that ran this tool: the id of the agent tool call that started it. None for the agent's own tools. */
  parent?: string;
  /**
   * On a subagent's call while the reply runs: waiting for the person, or seeming stuck (`stuck.rs`). Never read back
   * from disk, so a sign can outlive neither its reply nor Faber.
   */
  sign?: StuckSign;
  /** On a subagent's call once it ended: what it changed and checked (`facts.rs`). */
  facts?: ToolFacts;
  /**
   * A command that runs the project's tests, lint or build (`nudge.rs`), marked when the call starts so the screen counts
   * the checks a reply ran without a second list of what a check is (R161 step 9).
   */
  check?: boolean;
  /**
   * When the engine saw the call start, in Unix milliseconds, so the screen can say how long a long step has run without
   * a clock of its own (R161 step 9). Absent on calls recorded before it existed.
   */
  started?: number;
  /**
   * When the engine saw the call end, in Unix milliseconds, so a subagent's row can say how long it took. Absent while it
   * runs and on calls recorded before it existed.
   */
  ended?: number;
  /**
   * When the picture this call opened was made, or the source its command wrote last changed, in Unix milliseconds, so a
   * picture older than the last edit is no look at it (`proof::made`).
   */
  made?: number;
  /** On a helper's call: what the person wrote to the helper while it worked (R161 step 5), oldest first. */
  told?: Told[];
  /** Bounded team exchanges, preserved by screen updates, saves and branching. */
  team?: HelperTeam;
  /**
   * On a call that starts one of the CLI's own subagents: the model and effort Faber set for it (`helper::Subagents`), so
   * its team row names them as a helper's does.
   */
  runsOn?: RunsOn;
  /**
   * On a subagent's call: what the subagent itself wrote between its steps, oldest first (R161 step 3). Each entry sits after
   * the first `at` steps it ran under this call, so the side chat draws it in order with them.
   */
  words?: ChildWords[];
  /** Set once a word was left out because `WORDS_LIMIT` was reached, so the side chat can say later words are not kept. */
  wordsCut?: boolean;
  /**
   * Only on the copy the screen gets (`Message::for_screen` takes `words` out): how many characters of words the call holds,
   * so the side chat loads them while it is open and again when this changes.
   */
  wordsChars?: number;
  /** Visible child-session pages, kept outside the conversation and read one at a time. */
  transcript?: TranscriptPages;
  detail?: ToolDetail;
  /**
   * Where the reply's words stood when the agent's own call started, in UTF-16 units of its text, so the thread draws
   * the words and the steps in the order they happened (W1, 2026-10-31). None for a subagent's call (it sits in its
   * subagent's row) and for calls recorded before it existed.
   */
  at?: number;
  /**
   * On an edit step: the lines it added and removed and the first of them (`change.rs`), so the screen counts them
   * without the whole input. Absent on other steps and on conversations recorded before it existed.
   */
  change?: Change;
  /** The MCP App of this call's tool (docs/design/mcp-apps.md). */
  app?: AppRef;
}

/** Where a call's app is drawn from. Its page is read from the server each time; the call's arguments are its input. */
export interface AppRef {
  server: string;
  tool: string;
  /** `ui://...` */
  uri: string;
  /**
   * The whole result the server returned, in the conversation's detail pages under `app_key`; none when the call was
   * cancelled before one came.
   */
  result?: ToolDetail;
  /** Tools the app ran that may have changed something, newest last: they belong to no reply. */
  ran?: string[];
  /** A hash of how the server was set up when the call ran, where Faber can read that; never the setup or a secret. */
  config?: string;
}

/** What a subagent wrote after its first `at` steps. */
export interface ChildWords {
  at: number;
  text: string;
}

/** The model, and the effort where Faber set one, a CLI subagent runs on. */
export interface RunsOn {
  model: string;
  effort?: string;
}

export interface HelperTeam {
  name: string;
  job: string;
  title: string;
  files: string[];
  state: TeamState;
  messages: TeamMessage[];
}

export type TeamState = 'running' | 'waitingLead' | 'ended';

export interface TeamMessage {
  id: string;
  from: string;
  to: string;
  fromName: string;
  toName: string;
  kind: TeamKind;
  text: string;
  at: number;
  question?: string;
  state?: QuestionState;
}

export type TeamKind = 'ask' | 'answer' | 'tell' | 'noAnswer';

export type QuestionState = 'waiting' | 'answered' | 'lapsed';

/**
 * A message the person wrote to a helper at work. `taken` is empty while it is on its way, true once the helper took it
 * in, and false when the helper had finished first, so it never read it.
 */
export interface Told {
  id: string;
  text: string;
  taken?: boolean;
}

/**
 * A request the CLI denied because nobody could answer it (full access runs with no prompts): it was not done, and it waits
 * here until the person says what to do. `tool_use_id` names it, with the turn. Only safe metadata is kept, never the request
 * itself: a command line or a header in it could carry a token (see `engine::parked::describe`).
 */
export interface Parked {
  toolUseId: string;
  tool: string;
  /** "command", "file", "page" or "other". */
  kind: 'command' | 'file' | 'page' | 'other';
  /** A file path, or the host of a page; empty for a command and for any other tool. Cut short. */
  label: string;
  /**
   * For a command, what it would have done, as one word of Faber's own ("delete", "history", "publish", "install",
   * "network"); empty when none fits. Read from the command's program names and never a word of the command itself.
   */
  does?: 'delete' | 'history' | 'publish' | 'install' | 'network';
  /** When it was held back, in milliseconds. */
  at: number;
}

/** A permission request waiting for the user. */
export interface Permission {
  requestId: string;
  tool: string;
  input: unknown;
  /** When the person first had this request to answer, in Unix milliseconds. */
  askedAt?: number;
}

export interface FileInfo {
  path: string;
  size: number;
}

/**
 * The line or the card under a finished project answer that says what Faber learned from it. The lesson itself lives in
 * Faber's own records, outside the project; this is only what the person is shown, in their language.
 */
export interface LessonNote {
  /** The lesson's id in the project's records. */
  id: string;
  state: LessonNoteState;
  /** One sentence: what Faber does from now on. */
  say: string;
  /** What happened in this task that shows it. Only the card draws it. */
  example?: string;
  /**
   * What the AI will read, as written: the moment it applies and its steps. The card and the line show them, so a yes
   * is never to a sentence alone.
   */
  when?: string;
  how?: string[];
}

/**
 * - `learned`: Kept: one quiet line with Undo.
 * - `asking`: Waiting for the person's yes: a card with two buttons. In no session until then.
 * - `undone`: The person undid it: one quiet line, no button.
 */
export type LessonNoteState = 'learned' | 'asking' | 'undone';

export interface Message {
  id: string;
  role: Role;
  text: string;
  /** Bounded visual outputs captured when this turn's editing tools completed. */
  visualFiles?: VisualFile[];
  /** Screen-only invalidation signal; snapshots themselves never enter the message store in the screen. */
  visualFileCount?: number;
  /** UTF-16 offsets where a new CLI text block starts. */
  textBreaks?: number[];
  /** Start of an explicit final answer, or end of text preceding the last tool call when the CLI has no phases. */
  activityEnd?: number;
  /**
   * Where each piece of the thinking began and where it falls among the words and the steps, oldest first (W1,
   * 2026-10-31): the thread draws each piece in its place. Empty on replies recorded before it existed.
   */
  thinkingMarks?: ThinkingMark[];
  /** Milliseconds since the Unix epoch. */
  at: number;
  /** On a reply that ended well: how long it took from its start (`at`), in milliseconds. Absent on older replies. */
  took?: number;
  images?: Image[];
  attachments?: string[];
  vendor?: Vendor;
  model?: string;
  /**
   * The model Faber asked the CLI for, kept only when the CLI said it runs another (`model`): a vendor that swaps a
   * model behind its name shows up in the record and the bench instead of as answers that quietly got worse.
   */
  askedModel?: string;
  effort?: Effort;
  reason?: string;
  overloadRetry?: number;
  thinking?: string;
  tools?: ToolUse[];
  review?: ReviewHistory;
  /** Catalog items chosen when this reply's CLI session started; unchanged while that session runs. */
  toolKit?: KitReport;
  /** What Faber added for this reply beyond the person's own words, by name; each text is read on demand (`sent.rs`). */
  sent?: SentPart[];
  /** Successful git commit calls, recognised by the engine's command parser; ids refer to this reply's tools. */
  commits?: string[];
  /** A screen projection of the latest reply's authoritative running/done state; never inferred by the screen. */
  needsYou?: boolean;
  /** Oldest first; a model can ask for several tools at once. */
  permissions?: Permission[];
  /** Chat only: files the answer created or changed in the conversation's workspace. */
  files?: FileInfo[];
  status?: Status;
  error?: string;
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
  /**
   * Prompt tokens of the main response read from the CLI's cache, and written to it (the part with the 1-hour lifetime
   * separately). Codex reports one cache-write kind and no separate one-hour counter.
   */
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cacheWrite1hTokens?: number;
  /** When the prompt cache this turn wrote goes cold, in milliseconds. Claude only: Codex names no lifetime. */
  cacheWarmUntil?: number;
  /** Requests the CLI denied in this turn for want of anyone to answer them (see `Parked`), oldest first. */
  parked?: Parked[];
  /** How many more were denied in the turn beyond the few kept (see `parked::MAX_PARKED`). */
  parkedMore?: number;
  /** True once the person said they read the held-back requests: they stay on the reply and no longer need the person. */
  parkedSeen?: boolean;
  /** True when the token numbers cover only part of the turn (sub-model work, or no usage was seen). */
  incomplete?: boolean;
  /** Why the quota changed the model Auto chose, when it did. */
  pace?: PaceNote;
  /** The permission mode that really ran this turn, as an i18n key, only when it is not the one chosen (`mode.fallback.auto`). */
  mode?: string;
  /** A plain-language note under the reply (an i18n key): `note.historyResent` when the earlier conversation was sent again as text. */
  note?: string;
  /** Coverage of the file baseline immediately before this user message; unavailable history never blocks a turn. */
  rewind?: RewindPoint;
  /** The CLI's exact native boundary for a later branch or retry. */
  nativePoint?: NativePoint;
  waitUntil?: number;
  movedFrom?: Vendor;
  movedFromModel?: string;
  recovery?: Recovery;
  /** The next rung, offered when the turn's own tools show it stopped early (see `nudge`). */
  nudge?: Nudge;
  /**
   * Code changed in this reply and nothing checked it: the screen offers to ask the same model to check its work,
   * before any rung (`nudge::Offer::SelfCheck`).
   */
  selfCheck?: boolean;
  /** A reply that went from red to green, marked for the offer to look for the same mistake elsewhere (see `look`). */
  look?: LookOffer;
  /** What Faber kept, or asks to keep, from this finished project answer (`LessonNote`). */
  lesson?: LessonNote;
  /** The pull request this reply opened or pushed, followed until its checks pass or it closes (`crate::follow`). */
  follow?: Follow;
  /** A message Faber sent into the conversation by itself, and why: drawn as a quiet line, not as the person's words. */
  wake?: Wake;
  acts?: FaberAct[];
  /**
   * Faber was closed while this reply ran, so no CLI finished it (set when Faber closes, or when a conversation loads from
   * disk still streaming after a crash): the screen says so and offers to continue, never the person's own Stop.
   */
  closed?: boolean;
  /**
   * On a person's message: taken in by a running turn (not after the turn ended, and not when the router read it as another
   * subject), so it adds to the request under way instead of starting a new one (`crate::proof::request`).
   */
  joins?: boolean;
  /** The one closing reminder was attempted for this reply, including refused delivery. */
  conclusionRequested?: boolean;
  /** A rejected conclusion, passed to the bounded conclusion reminder. */
  conclusionError?: string;
  /**
   * How many done conclusions of this reply Faber refused for missing proof (`crate::proof`), counted per attempt so
   * a reply that retries its closing call cannot be refused forever.
   */
  proofAsks?: number;
  /** Kept decision hashes present before this reply's closing fold; cleared after a complete comparison. */
  foldKept?: KeptDecision[];
  /** A fold lost a kept decision; the next admitted input consumes this plain notice. */
  foldLost?: boolean;
  /** On a reply: "keep going" stopped after it, and why (a `reason.keepGoing.*` key). */
  halt?: string;
  /** On a reply: questions Faber answered with their first choice because "keep going" was on and nobody answered. */
  autoAnswers?: AutoAnswer[];
  /** On the newest reply of a conversation "keep going" has run in for a while: what it did while the person was away. */
  away?: Away;
  /**
   * On a project reply that changed files: Faber's own run of the fast checks once it ended (R146, "Faber decides done").
   * A run that was going on when Faber closed is not read back: nothing would end it.
   */
  checks?: Checks;
  /** On a reply: when its words, thinking or tools last changed, in milliseconds. The screen's "updated 3 min ago" counts from it. */
  movedAt?: number;
  /**
   * On a reply: when the agent said all it will say (its last message ended with `end_turn` and no tool call was open, or
   * the turn ended), in milliseconds. A reply that still streams with this set is finished for the person while the CLI
   * closes its turn; more words or tools clear it.
   */
  finishedAt?: number;
  /** On a reply: what the agent said it is doing now, in a few words (`crate::progress::status`). */
  now?: string;
  /** When the agent last set `now`, in milliseconds, so the screen and the agent can tell its age. */
  nowAt?: number;
  /** The engine is opening or resuming the native session for this reply. */
  openingSession?: boolean;
  /** On a reply: the closing box of the task it ended (`crate::progress::wrap_up`). */
  wrapUp?: WrapUp;
  /** Distinct commands and their last confirmed result, computed for the screen from full receipts. */
  replyChecks?: [string, boolean][];
  /**
   * On the latest reply while its conversation works: a sign that the agent itself seems stuck (task 110). Never read back
   * from disk, so a sign can outlive neither its work nor Faber.
   */
  stall?: Stall;
}

/**
 * What the person is told when the agent's own work seems stuck: a step that has said nothing for a long while, a
 * compaction that takes too long, or the same step again and again. It never stops anything by itself (task 110).
 */
export interface Stall {
  kind: StallKind;
  /** Whole minutes without news, for `quiet` and `compacting`. */
  minutes?: number;
}

/**
 * - `quiet`: A step of the agent's own has run with no word from the CLI for longer than its kind of work allows.
 * - `compacting`: The compaction of the context runs longer than it should.
 * - `repeat`: The agent started the same step, with the same input, many times with no file changed between.
 * - `failing`: The same step failed three times with no file changed between.
 */
export type StallKind = 'quiet' | 'compacting' | 'repeat' | 'failing';

/** Faber's checks of a reply (`engine/src/engine/verifying.rs`): running, passed, or what failed. */
export interface Checks {
  state: ChecksState;
  /** How many checks passed or were unchanged since they passed. */
  passed: number;
  /** The checks that failed or did not finish, in the order the project declares them. */
  failed?: FailedCheck[];
}

/**
 * - `failed`: Failed, and Faber asked the agent to fix it.
 * - `needsYou`: Still failed after the automatic fixes: the person decides.
 */
export type ChecksState = 'running' | 'passed' | 'failed' | 'needsYou';

export interface FailedCheck {
  command: string;
  /** Its first short failures (R155), for the screen; the agent reads them all. */
  lines?: string[];
}

/** A pull request a project conversation follows (R200): one line under the reply that opened or last pushed it. */
export interface Follow {
  /** `owner/name`. */
  repo: string;
  number: number;
  url: string;
  state: FollowState;
  /** The checks that failed on the commit last read. */
  failed?: string[];
  /** How many checks failed on that commit: `failed` names only the first few. */
  failing?: number;
  /** The commit last read; a new one is the agent's fix. */
  head?: string;
  /** What Faber already woke the agent for (the commit and why), so the same failure never spends a second turn. */
  woke?: string;
  /** The checks failed while the quota was tight: the person is told instead of the agent. */
  held?: boolean;
  /**
   * The person took the conversation back after it was archived, or wrote to it while Faber read the end of the pull
   * request: Faber does not put it away for this pull request (`engine/src/engine/auto_archive.rs`).
   */
  kept?: boolean;
  /** Why following ended early, as an i18n key. */
  problem?: string;
  /** When something last changed, in milliseconds. */
  since: number;
}

/** - `stopped`: Ended by the person, by a problem, or after long quiet. */
export type FollowState = 'pending' | 'failing' | 'conflict' | 'passing' | 'merged' | 'closed' | 'stopped';

/** Why Faber sent a message by itself (`engine/src/engine/by_itself.rs`). */
export interface Wake {
  /**
   * An i18n key (`wake.keepGoing`, `wake.checksFailed`, `wake.conflict`, `wake.asked`, `wake.commandDone`, `wake.compacted`,
   * `wake.cleared`).
   */
  why: string;
  pr?: number;
  checks?: string[];
  /**
   * The other queued items this one stands for: reports of conversations an agent started that Faber merged into one turn
   * (`wake.childDone`), by their report ids, so a restart still finds each report delivered and never sends it twice.
   */
  ids?: string[];
  /** A queued wait can take the place of a restart turn, or require an explicit send after Stop or a lost permission. */
  waitRestart?: WaitRestart;
}

export type WaitRestart =
  | 'resumed'
  | { needsSend: {
      after: string;
    } };

/** "Keep going" is on in a conversation (R199): Faber sends the next turn by itself whenever one ends, until a stop. */
export interface KeepGoing {
  /** Turns Faber sent by itself since it was turned on. */
  turns: number;
  /** Turns that did real work (not a quick answer with no tool); only these count toward the cap. */
  work: number;
  /** Failures in a row (an error, or an AI Faber could not reach); a turn that ends well sets it to zero. */
  failed: number;
  /** Every AI it may use is out of quota: it goes on by itself at this time (Unix seconds), and the screen says so. */
  waitUntil?: number;
  /**
   * Turns in a row that ended in under a minute and changed no file: from the second, Faber lets a rest pass before the
   * next, longer each time.
   */
  idle: number;
  /** The error of the last failure, so one that cannot mend by waiting stops it when it comes again. */
  lastError?: string;
  /** When it was turned on, in milliseconds since the Unix epoch. */
  since: number;
  /** Times Faber moved the work to another AI because the first had no quota left. */
  switches: number;
  /** Questions Faber answered with the first choice because the person was away. */
  answered: number;
  /** Faber waits to send the next turn, and why. Saved, so a restart waits out the rest. */
  waiting?: KeepWait;
  /** The reply whose failure was already counted, so a reply reported twice counts once. */
  failedOn?: string;
}

/** Why "keep going" is waiting to send the next turn, and until when. */
export interface KeepWait {
  /**
   * `retry` (after an error), `rest` (the last turn only waited), `command` (it waits for its own background command to
   * end), `busy` (Faber was busy with an update), `start` (Faber just opened) or `question` (the closing box asks the
   * person, task 017). A wait for quota is `wait_until` instead.
   */
  why: 'retry' | 'rest' | 'command' | 'busy' | 'start' | 'question' | 'account';
  /** Seconds since the Unix epoch. */
  until: number;
}

/** What "keep going" did since it was turned on, told on the newest reply once the person has been away a while. */
export interface Away {
  /** How long it has been on, in whole minutes. */
  minutes: number;
  /** Turns that did real work. */
  turns: number;
  /** Moves of the work to another AI. */
  switches: number;
  /** Questions Faber answered with the first choice. */
  answered: number;
}

/** How far a conversation that goes on by itself has come, for its row in the running list. */
export interface KeepProgress {
  /** Turns that did real work. */
  turns: number;
  /** When it was turned on, in milliseconds since the Unix epoch; 0 when not known. */
  since: number;
  /** The last line the agent wrote, without its markup. */
  last?: string;
}

/**
 * A project agent's plan for the request (`crate::progress`): a checklist that belongs to the conversation, so it carries
 * through Keep going's turns and across restarts.
 */
export interface Plan {
  steps: PlanStep[];
  parts?: PlanPart[];
  size?: PlanSize;
  raisedBecause?: 'credentials' | 'data' | 'outside' | 'publish' | 'delete' | 'unknown';
  contract?: PlanContract;
  /** When the agent last sent it, in milliseconds. */
  at: number;
  /** When the agent last sent parts, in milliseconds (`at` moves with every call); 0 on plans saved before it. */
  partsAt?: number;
  /** How many parts were working in the maps a `fresh` call dropped, so the screen can say it in one line. */
  earlier?: number;
  /**
   * The conversation's estimate, copied here for the screen only (`Conversation::shown_plan`): the plan that is stored never
   * holds one, since the estimate belongs to the job and outlives any list.
   */
  estimate?: Estimate;
}

/** What the agent plans to change and how it will check the work. */
export interface PlanContract {
  size?: PlanSize;
  extends?: string;
  newBecause?: string;
  proof?: string;
  target?: string;
  batch?: PlanBatch;
}

export type PlanSize = 'small' | 'normal' | 'risky';

/** A big job's estimate in whole US$ cents at API price (the unit of `Message.cost_usd`), so `Plan` keeps `Eq`. */
export interface Estimate {
  cents: number;
  /**
   * The conversation's running total (`Conversation::spent_usd`) in cents when the first estimate arrived; the job's spend
   * is counted from there.
   */
  base: number;
  /** The estimate was passed by half: support work now runs cheaper and extras wait. */
  economy: boolean;
}

export interface PlanStep {
  /**
   * Short and stable, so other steps can wait on it (`crate::progress::plan` gives `s1`, `s2`… by position when the agent sends
   * none); empty only in a plan stored before ids existed.
   */
  id?: string;
  text: string;
  state: StepState;
  /** The conversation this one started that does the step (task 040), checked when the plan is written. */
  conversation?: string;
  /** For the screen only, like `Plan::estimate`: where that conversation stands now (`Core::shown_plan`). */
  member?: MemberState;
  /** What the agent ran or looked at that shows a done step is done; absent until it marks the step done (and on older plans). */
  evidence?: string;
  /** Optional executable check command (or `verify`/`look`) that must pass after the last source edit before the task can close as done. */
  check?: string;
  /** Paths or folders the step expects to change, relative to the project, written with `/`. */
  files?: string[];
  /** Ids of the steps that must be done before this one starts. */
  waits?: string[];
  /** The step only reads (search, collect, review): it goes to a helper and never gets a copy of its own. */
  read?: boolean;
  /** The conversation Faber started for this step (`crate::progress::wave`), once it has. */
  worker?: StepWorker;
}

export interface PlanPart {
  id: string;
  area: string;
  name: string;
  state: PartState;
  example?: string;
  why?: string;
  evidence?: string;
  since: number;
  removed: boolean;
  pictures: string[];
  before?: string;
  /** Agent verify calls that reported failures while this was the sole part under way. */
  tries?: number;
  /** The latest conclusive verify passed after one or more recorded failures. */
  tries_passed?: boolean;
}

export type PartState = 'missing' | 'now' | 'done' | 'redo';

/** Where a plan step's conversation stands. */
export type MemberState = 'running' | 'waiting' | 'done' | 'failed' | 'stopped';

/** The conversation that works on a plan step, and where its copy started. */
export interface StepWorker {
  conversation: string;
  /** The branch of its copy; empty until the copy is made, and when the project works in its own folder. */
  branch?: string;
  /** The leader's commit the copy started from. */
  base?: string;
  /** The conversation stopped working: the step waits for its work to be joined and is not running any more. */
  joining?: boolean;
}

export type StepState = 'pending' | 'active' | 'done';

/** "3 of 7": a plan's steps done and in all, for the running column and the sidebar. */
export interface PlanCount {
  done: number;
  total: number;
}

/** The closing box an agent puts at the end of a reply when a task ends (`crate::progress::wrap_up`). */
export interface WrapUp {
  /** What is now true, then what is not done or not verified. */
  recap: string;
  /** One question whose answer is the person's to give, with its replies (the recommendation first). */
  ask?: string;
  actions?: string[];
  /** The person's whole request is finished and verified: Keep going stops on it. True only for the outcome `done`. */
  done?: boolean;
  /** The reply Faber gave for the person while Keep going ran and nobody answered. */
  answered?: string;
  /**
   * How the agent concluded: `done`, `blocked` (it cannot go on without the person) or `needsYou` (a decision is theirs).
   * Absent on a box written before conclusions had outcomes; [`WrapUp::outcome`] reads those from `done` and `ask`.
   */
  outcome?: Outcome;
  /** The four parts of a conclusion in the agent's own words (what it did, the result, what is not done, what it checked). */
  summary?: ConclusionSummary;
  /**
   * What Faber itself saw behind a done conclusion that followed edits (`crate::proof`): the requirements its tools'
   * receipts confirm, and what its look at the edits noticed (`crate::guard`). Absent when it had nothing to weigh.
   */
  proof?: Proof;
  /** The format the agent chose for presenting its response. */
  present?: Present;
}

export type Present = 'comparison' | 'media' | 'sites' | 'summary';

/** Faber's own reading of a done conclusion (`crate::proof::assess`), shown under it so the person sees what is confirmed. */
export interface Proof {
  /** Requirements the agent listed, and how many a receipt after the last edit confirms. */
  confirmed: number;
  total: number;
  /** The requirements no receipt confirms, and what the agent could not reach, in its own words. */
  missing?: string[];
  /** No check, command or look ran successfully after the last edit. */
  unchecked?: boolean;
  /** The last check after the last edit failed. */
  failed?: boolean;
  /** What Faber noticed in the edits themselves: a test turned off or weakened, a stub, files outside the plan. */
  facts?: GuardFact[];
  /** The project declares no executable checks and no check command ran after the edits. */
  noCheck?: boolean;
  /** Faber refused done after asking for proof and downgraded the conclusion to needsYou: what is above is not confirmed. */
  labelled?: boolean;
}

/**
 * How an agent ended its task, through the closing call (`crate::progress::wrap_up`).
 * - `done`: The whole request is finished and verified.
 * - `blocked`: It cannot go on until something outside its reach changes.
 * - `needsYou`: A decision or an action is the person's.
 */
export type Outcome = 'done' | 'blocked' | 'needsYou';

/** What a conclusion says, in four short parts. `did` and `result` are always there; the others only when they say something. */
export interface ConclusionSummary {
  did: string;
  result: string;
  notDone?: string;
  verified?: string;
  /** Each thing the person asked, in their words, with what shows it is met (`crate::proof`). */
  requirements?: Requirement[];
  /** What the agent guessed instead of asking. */
  assumed?: string;
  /** What it could not get to (a key, a login, a file); never part of a done result (`building.md`, the missing-item gate). */
  couldNotReach?: string;
  /**
   * What the agent leaves outside the request on purpose: what cannot be checked here (a screen reader, another device)
   * and what nobody asked for (a commit, an extra mode). Unlike `not_done`, it never sends the agent on (`carry_on.rs`).
   */
  leftOut?: string;
}

/**
 * One thing the person asked and the receipt the agent names for it: a command it ran, `verify`, or `look` for a page or
 * screen it opened. `confirmed` is Faber's, never the agent's: a receipt of this request after the last edit matches it.
 */
export interface Requirement {
  asked: string;
  proof?: string;
  confirmed?: boolean;
}

/** A question the agent asked that Faber answered with the first choice while the person was away. */
export interface AutoAnswer {
  question: string;
  answer: string;
  /** The question's other choices, so the person can change the answer later (task 018's "Change"). */
  others?: string[];
}

/** The versions of one message of the open conversation (parity T7): the conversations that took another way at it. */
export interface Versions {
  /** The message in the open conversation. */
  messageId: string;
  /** Which of `list` it is. */
  at: number;
  /** Every version, in the order they were written. */
  list: VersionAt[];
}

/** One version: the conversation that shows it and the message there. */
export interface VersionAt {
  conversationId: string;
  messageId: string;
}

export interface BranchOf {
  conversationId: string;
  messageId: string;
}

/**
 * One thing Faber added to what the AI was given: its `kind`, the name the screen shows it by when the kind is not enough
 * (a tool server, a mode), and the address of its text. Equal texts share one file.
 */
export interface SentPart {
  kind: 'instructions' | 'card' | 'group' | 'projectFile' | 'skills' | 'guide' | 'byFaber' | 'before' | 'after' | 'message' | 'server' | 'faberTools' | 'mode' | 'modelInstructions';
  /** The kept text is only the start of what was sent. */
  cut?: boolean;
  name?: string;
  text?: string;
}

/**
 * A message written while a turn was running. It waits to be sent as the next turn, or, on a CLI that can take a message
 * into a running turn, it is handed to that turn and leaves the queue once the CLI has taken it in. `text` is what the
 * person wrote; the note about attached files is added when it goes to the CLI.
 */
export interface QueuedTurn {
  id: string;
  text: string;
  images?: Image[];
  attachments?: string[];
  choice: Choice;
  at: number;
  /**
   * Handed to the running turn and waiting for the CLI to take it in: it can no longer be taken back. Nothing is on
   * its way after a restart, so loading a conversation clears it.
   */
  sending?: boolean;
  /** The person's own message that Stop, an error or a close left waiting: it goes only when the person sends it. */
  held?: boolean;
  /**
   * It waits for the running reply to end, rather than going into it at the next step: the person chose that, or Auto's light
   * model runs the reply and this message may need more (`Core::set_apart`).
   */
  after?: boolean;
  /** Faber queued it by itself: the message it becomes carries this. */
  wake?: Wake;
}

/** The background work a finished reply waits for (`RunningItem::background`). */
export interface BackgroundWait {
  /** Commands still running. */
  commands: number;
  /** Helper agents and other background tasks still running. */
  agents: number;
  /** The oldest running command's own text, cut short; empty when only agents run. */
  label: string;
  /** When the oldest of them started, in milliseconds. */
  since: number;
}

/** What an agent that called `wait` waits for. */
export interface WaitingOn {
  /** The conversations it waits for, all started by it; the marker goes when one of them reports. */
  ids?: string[];
  /** Its own words for what it waits for, at most 200 characters. */
  note?: string;
  /** When it started waiting, in milliseconds. */
  since?: number;
  /** Finite next check, in Unix milliseconds; never reset on startup. */
  until?: number;
  /** Why an automatic return could not be admitted. No automatic spending retry without a new event. */
  problem?: string;
  /** The engine failed to save this wait before attempting its return. A later good save can clear the blocker. */
  storageBlocked?: boolean;
  /** The followed pull request as last read when the wait began: only a newer reading returns it. */
  pr?: WaitPr;
}

/** A pull request reading a wait started from (`engine/src/engine/pr_watch.rs`). */
export interface WaitPr {
  number: number;
  head?: string;
  state: FollowState;
  /** A push came after that reading: only another commit's result is news. */
  pushed?: boolean;
}

export interface Conversation {
  /** Tasks discovered at close; sent tasks stay on disk until a done conclusion or explicit dismissal. */
  followUps?: FollowUpTask[];
  id: string;
  title: string;
  /** The title is one Faber wrote, not the person's: only such a title follows the conversation when its subject moves. */
  titledByFaber?: boolean;
  /** Marks a conversation as temporary; old records are ordinary conversations. */
  temporary?: boolean;
  /** Files owned by this temporary conversation, recorded before their contents are written. */
  temporaryAttachments?: string[];
  /** The choice for the next message, retained independently in each conversation. */
  choice?: Choice;
  /** Codex's saved thread is still in Plan; its first work turn must explicitly leave that prompt. */
  codexPlan?: boolean;
  /** The person's last explicit request to park or rearm this native thread's goal. */
  codexGoalIntent?: NativeGoalIntent;
  area: Area;
  projectId?: string;
  /** Chat's canonical folder, retained as the source of its file cards after a move. Project sessions use `copy` or the project. */
  workingFolder?: string;
  /** No project turn has started yet: the common session entrance applies the project's current copy rule. */
  projectStartPending?: boolean;
  /** A project conversation's own copy, made at its first message (R201). None works in the project folder. */
  copy?: WorkCopy;
  /** One CLI session per vendor, so switching models keeps each vendor's own history and cache. */
  sessions: Partial<Record<Vendor, string>>;
  /** The catalog ids of each native session, including empty kits that have no visible report. */
  sessionKits?: Partial<Record<Vendor, [string, string[], string | null]>>;
  /** The exact project card sent to each native session; another native id cannot inherit it. */
  sessionStartCards?: Partial<Record<Vendor, [string, string]>>;
  /** Digest of the exact catalog resource prefix accepted by each native kit; old records resend once. */
  sessionResourceDigests?: Partial<Record<Vendor, string>>;
  /** Digest of the line that told each native session of Faber's own guide (R18); kept apart so a kit that changes never resends it. */
  sessionGuideDigests?: Partial<Record<Vendor, string>>;
  /** The person's instructions for the model (R648) that each native session has, by their digest. */
  sessionInstructionDigests?: Partial<Record<Vendor, string>>;
  /**
   * A session id whose first turn was accepted but has not shown any output yet. It is not resumable like `sessions` (the CLI may
   * not have saved it), but a restart after a crash resumes it instead of starting a session that knows nothing of the turn.
   */
  tentative?: Partial<Record<Vendor, string>>;
  /** Older sessions restart once with visible history to receive the host command tool. */
  commandGate?: boolean;
  /** The cumulative cost each CLI session last reported, so a turn costs the difference (`usage::settle`). */
  costBase?: Partial<Record<Vendor, CostBase>>;
  /** Tools the user chose to always allow in this conversation. */
  allowAlways?: string[];
  /**
   * The grants epoch (`Settings::grants_epoch`) that was current when each tool in `allow_always` was allowed. A grant
   * stands only while the settings hold that same epoch.
   */
  allowAlwaysEpochs?: Record<string, string>;
  /**
   * This conversation's own access level, set only by the person (board F08). None runs the default for new
   * conversations, `Settings::permissions`; a record saved before this field has none.
   */
  access?: Access;
  branchOf?: BranchOf;
  /** The source of a person-approved summary, unrelated to history versions or delegated work. */
  summaryOrigin?: BranchOf;
  /**
   * The conversation whose agent started this one with Faber's conversation tool (`crate::sibling`). Such a conversation
   * cannot start conversations of its own.
   */
  startedBy?: string;
  /**
   * The conversation this one sits beside (R654): the person talks here while the other works. It works in that one's folder, has no
   * copy of its own, is shown in its column and never in the lists, and is deleted with it.
   */
  sideOf?: string;
  /** Requested catalog ids, checked against the live catalog and session permissions each time. */
  delegatedSkills?: string[];
  /** Its latest completion still needs a place in its parent's bounded inbox. */
  pendingParentReport?: boolean;
  /**
   * The replies in a row, latest last, that ended this piece without changing a file and without concluding it
   * (`stronger.rs`); a reply that changes a file or concludes empties it.
   */
  emptyEnds?: string[];
  /**
   * The agent declared it waits for the conversations it started (or for a stated reason) instead of being done: its turn
   * ending is then not an ending (`crate::sibling` `wait`). Cleared when a conversation it waits for reports, or at its next turn.
   */
  waitingOn?: WaitingOn;
  /**
   * The project whose standing goal this conversation fixes, or whose goal fix started it: such a conversation is held to the
   * project's day of money (`engine/goals.rs`) for as long as it lives, whatever becomes of the goal's own pointer.
   */
  goalFix?: string;
  /**
   * What this conversation has cost in US$ at API price, counted where each cost is written: its turns, the helpers and
   * quick side questions (`/btw`) of its agent, and those of the conversations that agent started. A running total that no
   * rewind takes back, so the job's spend (rule 7) is never a scan of the conversations.
   */
  spentUsd?: number;
  /**
   * The whole job's estimate (rule 7), kept here and not in the plan: it ends only when the closing box says the work is
   * done, whatever happens to the list of steps or to a rewind.
   */
  estimate?: Estimate;
  /**
   * What the user asked to be called when this conversation started. Kept here so the CLI gets the same instructions every
   * time the conversation resumes, whatever Settings says by then; a conversation saved before this field has none.
   */
  userName?: string;
  /** Stable persona version used when this conversation began; legacy sessions keep None. */
  personaVersion?: number;
  createdAt: number;
  updatedAt: number;
  queued?: QueuedTurn[];
  /** "Keep going" is on (`engine/src/engine/keep_going.rs`). */
  keepGoing?: KeepGoing;
  /** The agent already offered the larger version of a request in this conversation (`offer_bigger`): once is the most. */
  biggerOffered?: boolean;
  /**
   * When it was archived, by the person or by its own agent (`engine/src/engine/archive.rs`): it leaves the sidebar
   * until the person brings it back or writes to it.
   */
  archivedAt?: number;
  /** When the person pinned it to the top of its sidebar list. Archiving removes the pin. */
  pinnedAt?: number;
  /**
   * Its last run ended and the person has not opened it since (`engine/src/engine/ended.rs`): the running column's done card
   * and the sidebar's dot read it.
   */
  ended?: Ended;
  /** How full the context of the conversation's own agent is, as its CLI last said (`engine/src/engine/compact.rs`). */
  context?: ContextFill;
  /**
   * The agent started its context fresh (`clear`, `engine/src/engine/compact.rs`): the id of the last message its old one
   * held. No CLI is ever given what came before it again, also when another AI joins later (`context_messages`).
   */
  freshAfter?: string;
  /** The agent's plan for the request (`crate::progress::plan`). */
  plan?: Plan;
  /** The watchdog found this conversation delivering nothing for a long run of turns (`crate::results::Stuck`). */
  stuck?: Stuck;
  messages: Message[];
  /**
   * Only on a copy for the screen that holds the newest messages (`Engine::open_for_screen_window`): how many came before
   * them, read with `Engine::messages_before`. Never saved with a value: a stored conversation keeps every message.
   */
  earlier?: number;
  /** Changes to typed inline pieces, bound to the original reply block's source digest. */
  pieceValues?: SavedValue[];
  /**
   * Its tabs in Faber's browser (`crate::browser::tabs`): where each one is and which one is in front, so the pane opens
   * them again after it closed, another conversation or a restart. Never exported, and a branch starts with none.
   */
  browser?: SiteTabs;
  /** Saved-message continuation after rewind; consumed by the next reply. */
  rewindNotice?: string;
  rewindSummary?: string;
  rewindNative?: NativeRewind;
  nativeFork?: NativeFork;
}

export interface NativeGoalIntent {
  thread: string;
  hold: boolean;
}

/** The context of a conversation's own agent: `used` tokens of a `window`, the point where its CLI compacts by itself. */
export interface ContextFill {
  used: number;
  window: number;
}

/**
 * One part of what fills a conversation's own agent's context, as its CLI counts it: `key` is a `ctx.part.*` key (the
 * system part, tools, files, the conversation, other).
 */
export interface ContextPart {
  key: string;
  tokens: number;
}

/** Fields a newer Faber wrote stay on the object as they were read (read one with `field` of src/lib/json.ts). */
export interface Project {
  id: string;
  name: string;
  path: string;
  /**
   * Each conversation works in a separate copy of its own (R201): on by default, switched in Settings > Projects. It
   * acts only in a git repository with a commit; elsewhere conversations work in the folder.
   */
  separateCopies?: boolean;
  /** Catalog servers turned off for this project's next CLI launch; never written to a CLI's configuration. */
  disabledMcpServers?: string[];
  /**
   * Durable whole-project pause (R615): persisted before interrupting running work and checked before any wake,
   * schedule, standing goal, PR watch, quota-reset resume, helper, or child conversation starts.
   */
  paused?: boolean;
  /** Structured engine-enforced project limits (R615: concurrency cap, propose-before-start, review queue cap). */
  limits?: ProjectLimits;
  /** What a new conversation of this project starts with instead of the choices in Settings. */
  starts?: ProjectStart;
  /** Sent, never stored: whether the folder is there. Kept among the unknown fields, as the two below. */
  state?: 'present' | 'missing' | 'disconnected';
  /** Whether the folder is in a Git repository with a commit; without one, tasks work in the folder itself. */
  repository?: boolean;
}

/** The model and the access level the person chose for a project's new conversations. */
export interface ProjectStart {
  choice: Choice;
  access: PermissionMode;
}

export interface Summary {
  followUps?: FollowUpTask[];
  id: string;
  reason?: 'reason.conversation_damaged' | 'reason.conversation_unreadable';
  title: string;
  area: Area;
  projectId?: string;
  /** The branch of the conversation's own working copy (`faber/login-google`): the project home names it on the task. */
  branch?: string;
  updatedAt: number;
  /** "Keep going" is on. */
  keepGoing?: boolean;
  archived?: boolean;
  pinnedAt?: number;
  /** The conversation whose agent started this one: the sidebar shows it under that one. */
  startedBy?: string;
  /** The conversation it sits beside: the lists leave it out, and that one's column shows it. */
  sideOf?: string;
  waitingOn?: WaitingOn;
  /** Details for a conversation started by an agent. */
  childState?: 'working' | 'waiting' | 'stopped' | 'done' | 'failed';
  childChoice?: Choice;
  childLine?: string;
  /** Its last run ended and nobody has opened it since, while that is recent (`Ended::current`). */
  ended?: Ended;
  /**
   * Where the conversation stands now, whether or not anyone has opened it (`ended::run_state`): the sidebar and the
   * running list read it, so they agree. Absent in a list from before it existed.
   */
  state?: RunStateName;
  /** The last reply's own ending, before any live activity overrides it in the command line. */
  replyState?: ReplyState;
  /** How far the agent's plan has come. */
  plan?: PlanCount;
  /** What the conversation delivered and cost, derived from its messages (`crate::results`); none before its first reply. */
  results?: Results;
  /** The watchdog found it delivering nothing for a long run of turns. */
  stuck?: boolean;
}

export interface FollowUpTask {
  title: string;
  file: string;
  revision?: string;
  sent: boolean;
  message?: string;
  ready: boolean;
}

/**
 * How a run ended that nobody saw end (task 016): a done card in the running column and a dot on the sidebar row until the
 * person opens the conversation.
 */
export interface Ended {
  /** When, in milliseconds. */
  at: number;
  kind: EndKind;
  /** How long the run worked, from its first turn to its end, in milliseconds. */
  workMs: number;
  /** The last line the agent wrote, as the running row showed it. */
  line?: string;
}

/**
 * - `unconcluded`: The turn ended and the agent never concluded: a tool turn with no closing call, unfinished plan steps, or a closing call that says the work is not done.
 * - `interrupted`: Faber closed or crashed mid-turn.
 * - `needsYou`: It stopped on something only the person can settle: a question, Keep going's cap, an AI billed per use.
 */
export type EndKind = 'done' | 'unconcluded' | 'interrupted' | 'needsYou' | 'failed';

/** Where a running conversation stands: answering, or waiting for the user. */
export type RunState = 'working' | 'needsYou';

/** One conversation that is answering now or waits for the user: a row of the running list. */
export interface RunningItem {
  conversationId: string;
  /** The id of the turn's reply message. With the request id it names a question, because request ids repeat. */
  turnId: string;
  /** Empty while the conversation has none. */
  title: string;
  area: Area;
  projectId?: string;
  /** None while Auto is still choosing the model. */
  vendor?: Vendor;
  model?: string;
  state: RunState;
  /** The `at` of the turn's reply message. */
  since: number;
  /** The questions the user has not answered yet. */
  permissions: Permission[];
  /** Requests the CLI denied in the latest reply that wait for the person (empty when none). */
  parked?: Parked[];
  parkedMore?: number;
  /** The subagent calls of the reply that seem stuck: each needs the person like a question does. */
  stuck?: string[];
  /** The agent itself seems stuck (`Message::stall`): it needs the person like a stuck subagent does. */
  stall?: Stall;
  stallDiagnosis?: StallDiagnosis;
  waitUntil?: number;
  /** A followed pull request whose checks failed while the quota was tight: its number, and the commit, so each is told once. */
  held?: [number, string];
  /** "Keep going" is on: the conversation runs on its own. */
  keepGoing?: boolean;
  /** "Keep going" waits to send the next turn: the row stays between turns, and says until when. */
  keepWait?: KeepWait;
  /**
   * The agent declared it waits for the conversations it started, or for a reason of its own (`Conversation::waiting_on`):
   * its turn ended, yet the work is not over, so the row stays and says what it waits for.
   */
  waitingOn?: WaitingOn;
  /**
   * The agent ended its turn to wait for its own background work (commands, helper agents): the screen says what and since
   * when, in one line, and the row stays at work.
   */
  background?: BackgroundWait;
  /** "Keep going" is on: how far it has come. */
  keepProgress?: KeepProgress;
  /**
   * The agent said all it will say and only the CLI's turn is still closing (its Stop hooks, say), with nothing else running
   * for the conversation: the screen reads it as done and leaves it out of what it shows as running. Updates, the tray and
   * the awake lock still count it, since a process is still at work.
   */
  settled?: boolean;
  /** How far the agent's plan has come. */
  plan?: PlanCount;
  /** What the agent said it is doing now, on the reply under way (`Message::now`). */
  now?: string;
}

/**
 * The running list as the engine last sent it. The revision grows by one with every list the engine emits, so a
 * snapshot and an event can be told apart by age.
 */
export interface RunningList {
  revision: number;
  items: RunningItem[];
}

/** The latest reading of one quota window of one vendor. */
export interface QuotaReading {
  vendor: Vendor;
  window: string;
  used: number;
  /** Seconds since the Unix epoch, as the CLI reports it; 0 when it did not say. */
  resetsAt: number;
}

/** Why something other than the table alone changed the pick of Auto, shown under the model name. */
export interface PaceNote {
  /**
   * `step` (one rung up, bought with quota that would expire), `fast` (moved away from a vendor that is being used faster than
   * its daily line), `low` (moved away from a vendor that is really near its limit) or `learned` (one rung up because the person
   * often redoes this kind of task, `auto_learned`).
   */
  kind: 'step' | 'fast' | 'low' | 'learned' | 'limit';
  vendor: Vendor;
}

/** The user's choices, in one plain file. Appearance belongs to the screen, so the engine only keeps it. */
export interface Settings {
  /** Model choice for a new Chat or Projects draft; missing means Auto. */
  defaultModel?: Choice;
  /** Sites the browser must not open, in canonical host form. */
  blockedHosts?: string[];
  appearance?: Appearance;
  /** Projects run the user's own CLI hooks too (off by default: a hook can block or slow every turn). */
  userHooks?: boolean;
  /** Missing in older settings means commands run without asking in Chat and Projects. */
  permissions?: PermissionMode;
  /** Missing means live (R140). */
  webSearch?: WebSearch;
  /** Codex only; missing means the model's own. */
  reasoningSummary?: ReasoningSummary;
  /** Shared reply style; missing leaves the AI's own way. */
  replyStyle?: ReplyStyle;
  /** The person's own words, kept when another style is selected. */
  replyStyleText?: string;
  /** Attention notifications and their chime are both on unless explicitly disabled. */
  notifications?: boolean;
  notificationSound?: boolean;
  /** The language of the screen ("en", "pt-BR"...); none follows the system. */
  language?: string;
  /** What the user did with the first-run guide; none means it has not run yet. */
  setup?: Setup;
  /** The answer to "Do you already use AI?"; none means no answer, which counts as a beginner. */
  experience?: Experience;
  /** False once the first run asked for the tutorial, true once it ended or was skipped; none before the first run. */
  tutorialDone?: boolean;
  /** How the user wants to be called, asked (optionally) at the first run. A patch with an empty text clears it. */
  userName?: string;
  /** Keep the computer awake while Faber works (on by default: SetThreadExecutionState with ES_CONTINUOUS | ES_SYSTEM_REQUIRED). */
  keepAwake?: boolean;
  /** Resume work cut short by Faber closing (on by default). */
  resumeInterrupted?: boolean;
  /** Start Faber when signing in to Windows (off by default: registered in HKCU Run). */
  autostart?: boolean;
  /**
   * A piece an agent handed out that ended twice without changing anything moves by itself to the stronger model of the
   * same AI, with a narrower instruction (off by default: the lead is told the step up and its quota cost, and decides).
   */
  strongerWhenStuck?: boolean;
  /** What Faber no longer does by itself, by name (`automations.rs`). Absent: everything it can do is on. */
  automationsOff?: string[];
  /**
   * A random token that every stricter mode replaces, in the same save that changes the mode. A remembered "Always allow"
   * stands only if it was made under the current token, wherever it is still stored, so a conversation file that failed to
   * update cannot bring it back, and no clock is involved. A grant with no token stands only while the settings have never
   * held one. Only the engine sets it.
   */
  grantsEpoch?: string;
  /** A plan card may approve only under the revision it was shown with. Only the engine changes this token. */
  permissionsRevision?: string;
  /** The mode before the person chose Plan, consumed by the next plan card. Any later mode pick clears it. */
  beforePlan?: PermissionMode;
  /**
   * Receive previews: update checks read the preview channel (the newest build) instead of the weekly stable one (off by
   * default). Turning it off never installs an older version: a running preview takes only the next stable line, never
   * the stable of its own `X.Y.Z`, which may be built from an older preview (`src-tauri/src/update.rs`).
   */
  previews?: boolean;
  /**
   * Full trust for Faber's own setup (guardrail 3; off by default): the project agent installs from the catalog without a
   * card. It never covers sending, publishing, paying or deleting. Only the Settings screen writes it: no card button and no
   * tool of the agent does (in Full access the agent could still edit the file itself, so this is no wall against it).
   */
  faberTrust?: boolean;
  /**
   * The key (task 303): with it on, the AI may later see other windows, so what is on screen goes to the AI of the person's
   * own subscription. Off by default; only the person changes it, on the screen (`PERSON_SETTINGS`). Once on, the
   * conversation's permission mode still decides: an ask mode asks before each new window, Full access does not.
   */
  seeOtherWindows?: boolean;
  /**
   * Programs the AI never sees, by executable name, edited by the person beside the key; none means
   * [`DEFAULT_OUT_OF_REACH`]. Only the person changes it, on the screen.
   */
  programsOutOfReach?: string[];
  /**
   * A project's agent lists the guesses it made without asking before it works (`persona::ASSUMPTIONS`, E6 of the
   * 2026-11-13 harness study). Off by default until the owner chooses it.
   */
  showAssumptions?: boolean;
  /** Interactive apps of MCP tool servers are drawn in replies (docs/design/mcp-apps.md). On unless turned off. */
  mcpApps?: boolean;
  /**
   * Voice input in the message field (docs/design/voice.md): language, speech model and the person's own words. None means
   * the app's language, the model Faber picks for this PC and no words.
   */
  dictation?: Dictation;
  /**
   * The shell Settings > Terminal opens in a project's Terminal tab: one of [`TERMINAL_SHELLS`], never a path. Only the
   * person changes it, on the screen (`PERSON_SETTINGS`): it decides which program Faber starts.
   */
  terminalShell?: string;
  /** The terminal's text size in points, 10 to 24 (13). */
  terminalFontSize?: number;
  /** How many lines the terminal keeps to scroll back, 200 to 20,000 (5,000). Each costs memory in the screen. */
  terminalScrollback?: number;
  /**
   * Extension developer mode in Faber's browser (R577, R616): off by default. While on, the pane opens in a separate on-disk
   * profile with browser extensions on; off, it is the usual in-memory one. Only the person changes it (`PERSON_SETTINGS`).
   */
  extensionDevMode?: boolean;
  /** While developer mode is on, a saved file in a loaded extension's folder reloads that extension (true). */
  extensionReload?: boolean;
  /**
   * The extension folders the person picked in the browser's Extensions panel, in order. Only that panel writes them
   * (`Engine::set_browser_extensions`): `save_settings` keeps them as they are, so no patch adds a folder nobody picked.
   */
  browserExtensions?: BrowserExtension[];
  /**
   * What opens by itself beside the chat (the first run's question, board F01): only the chat (none: an install from before
   * the question), the preview when an app the agent started announces its address, or that and the terminal when a
   * project's agent starts a command.
   */
  profile?: Profile;
}

/** An extension folder loaded in the developer profile, and whether the person left it on. */
export interface BrowserExtension {
  folder: string;
  enabled: boolean;
}

/** What the person set for dictation. Every field is optional: none follows the app's language and the PC. */
export interface Dictation {
  /** `auto` detects the language of each piece; a language code fixes it; none follows the app's language. */
  language?: string;
  /** A speech model id (`tiny`, `base`, `small`); none lets Faber choose from the models on this PC. */
  model?: string;
  /** The microphone, by the id the web view gave it; none is the system's. */
  device?: string;
  /** The person's own words (names, terms) that the recogniser is told about, most important first. */
  words?: string[];
}

/** A conversation's own access level (board F08) and the tokens that work like the settings' own for it alone. */
export interface Access {
  level: PermissionMode;
  /**
   * Its own grants token, replaced when this conversation becomes stricter: its grants stand only under this one, never
   * the settings' (board F08). Always set: a level without one would accept a grant that carries none.
   */
  epoch?: string;
  /** Replaced on every pick for this conversation: its plan card approves only under the revision it was shown with. */
  revision?: string;
  /** The level before the person chose Plan here, consumed by the next plan card. */
  beforePlan?: PermissionMode;
  /** It followed the default before it moved to Plan: a plan approved at the default follows the default again. */
  wasDefault?: boolean;
}

export type Experience = 'beginner' | 'experienced';

/**
 * How a CLI session may act. `Ask`, `AcceptEdits`, `Plan`, `Auto` and `FullAccess` are the choices on screen (R121, R140);
 * `Isolated` exists only inside Faber.
 * - `ask`: Commands and file changes wait for a card the person answers.
 * - `acceptEdits`: File edits run, commands ask (R140).
 * - `plan`: Read and plan, no changes (R140).
 * - `auto`: The CLI's own reviewer approves the safe actions and the rest asks (R140).
 * - `dontAsk`: "Do not ask": no cards, no sandbox around commands, network and the person's own integrations on. Only the CLI credential folders stay blocked, where the CLI can enforce it. Stored as `dontAsk`.
 */
export type PermissionMode = 'ask' | 'acceptEdits' | 'plan' | 'auto' | 'dontAsk';

/**
 * Web search for Chat and the person's own project sessions (R140). Live is the default: the most capable agent.
 * - `off`: What a launch gets when nobody chose: only the person's saved settings turn the web on (`Settings::tuning`).
 * - `cached`: Codex only; Claude Code has no cache, so it keeps searching and does not fetch pages.
 */
export type WebSearch = 'off' | 'cached' | 'live';

/** Codex's reasoning summary. `Default` leaves the model's own. */
export type ReasoningSummary = 'default' | 'auto' | 'concise' | 'detailed' | 'none';

/** How the person wants replies in Chat and Projects. */
export type ReplyStyle = 'default' | 'short' | 'explained' | 'own';

/**
 * The first run's answer to "How do you want to start?"; none is [`Profile::Chat`], which opens nothing by itself, as every
 * install did before the question. The first run's screen starts on Browser, so a new install gets that unless changed.
 */
export type Profile = 'chat' | 'browser' | 'tools';

export type Setup = 'done' | 'skipped';

/** The catalog items a CLI session started with (`tools::kits` builds it; a reply keeps it). */
export interface KitReport {
  ids: string[];
  jobs: string[];
  suggested?: string | null;
  method: string;
  error?: string;
}

export type VisualKind = 'html' | 'svg' | 'mermaid';

/** Saved only after a successful editing tool, never reconstructed from the project on opening history. */
export interface VisualFile {
  path: string;
  kind: VisualKind;
  source: string;
}

/** A process by its id and the moment it started: the start time tells a reused id from the original. */
export interface ProcessId {
  pid: number;
  startedAt: number;
}

/** Where a conversation's copy lives and which branch it is on. */
export interface WorkCopy {
  /** The copy's folder: `<data>/copies/<conversation id>`. */
  path: string;
  /** Its branch, `faber/<slug>`, never the person's. */
  branch: string;
  /** The repository's main checkout, where git is asked about the copy. */
  root?: string;
  /**
   * Where the project folder sits inside the repository (`app/` or empty at its top): the agent starts in the same
   * place of the copy.
   */
  sub?: string;
  /**
   * The person's branch when the copy was made (`refs/heads/main`), which "merged" is measured against. None when the
   * checkout was on no branch.
   */
  base?: string;
}

export type FolderState = 'present' | 'missing' | 'disconnected';

/** The retry offered under a finished answer: why, and the rung to run it on. `reason` is a key for the screen. */
export interface Nudge {
  reason: string;
  vendor: Vendor;
  model: string;
  effort: Effort;
}

/** One saved server: `command` with `args` and `env`, or `url` with `headers`. */
export interface OwnServer {
  name: string;
  /** Changes on every save, so a running session knows to start again without a digest of any value. */
  revision: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  /** When the AI should open it, in one line: the person's, or the one Faber proposed. */
  use?: string;
}

/** What the screen reads: everything but the values of `env` and `headers`. */
export interface OwnServerView {
  name: string;
  command: string;
  args: string[];
  url: string;
  env: string[];
  headers: string[];
  /** Switched off for the project the screen asked about. */
  off: boolean;
  use?: string;
  /** How the AI uses it in every project, and what differs in some. */
  mode?: 'auto' | 'always' | 'off';
  modes?: Record<string, 'auto' | 'always' | 'off'>;
}

export interface NumberItem {
  label: string;
  value: string;
}

export interface ChartItem {
  label: string;
  value: number;
}

export interface TextItem {
  label: string;
  text: string;
}

export type PieceData =
  | {
      type: 'number';
      title: string;
      items: NumberItem[];
    }
  | {
      type: 'table';
      title: string;
      columns: string[];
      rows: string[][];
    }
  | {
      type: 'chart';
      title: string;
      items: ChartItem[];
    }
  | {
      type: 'calculation';
      title: string;
      label: string;
      min: number;
      max: number;
      step: number;
      value: number;
      expression: string;
    }
  | {
      type: 'checklist';
      title: string;
      items: string[];
    }
  | {
      type: 'tabs';
      title: string;
      items: TextItem[];
    }
  | {
      type: 'steps';
      title: string;
      items: string[];
    }
  | {
      type: 'form';
      title: string;
      options: string[];
    }
  | {
      type: 'notice';
      title: string;
      text: string;
    }
  | {
      type: 'timeline';
      title: string;
      items: TextItem[];
    };

export interface VisualPiece {
  messageId: string;
  /** Ordinal among this message's faber-piece fences, including invalid ones. */
  block: number;
  /** UTF-16 offsets spanning the complete Markdown fence. */
  start: number;
  end: number;
  data: PieceData;
  value: PieceValue;
}

export interface SavedValue {
  messageId: string;
  block: number;
  /** Digest of the exact bounded JSON source: changed pieces cannot inherit an old choice. */
  source: string;
  value: unknown;
}

export interface RewindCoverage {
  saved: number;
  skipped: number;
  unavailable: boolean;
  incomplete: boolean;
}

export interface RewindCursor {
  entry: string | null;
  turn: string | null;
}

export interface RewindPoint {
  id: string;
  messageId: string;
  turnId: string;
  at: number;
  coverage: RewindCoverage;
  sealed: boolean;
  cursor: RewindCursor;
}

/** A qualified native cut; an incomplete point never gets one. */
export interface NativeRewind {
  thread: string;
  before_turn: string;
}

/** Where a vendor's own session can fork from: the reply's native turn or entry. */
export interface NativePoint {
  session: string;
  cursor: RewindCursor;
}

export interface NativeFork {
  vendor: Vendor;
  point: NativePoint;
}

/** Structured, engine-enforced guardrails for a project (stored in `projects.json`). */
export interface ProjectLimits {
  /** Hard cap on simultaneous helpers, child conversations, scheduled runs, and standing-goal fixes. */
  maxConcurrent?: number;
  /** When true, the engine refuses automatic child spawns until explicitly approved. */
  proposeBeforeStart?: boolean;
  /** When set, holds new parallel child/scheduled work once this many finished deliveries await human review. */
  maxPendingReviews?: number;
  /** When true, publish/pull-request actions require explicit person confirmation. */
  requirePublishApproval?: boolean;
}

/** One recorded inspection or check that names the file it opened. The caller still checks file freshness. */
export interface FileReceipt {
  toolId: string;
  started: number;
  ended: number;
  kind: 'check' | 'inspection';
}

/** What was delivered. */
export interface Delivered {
  /**
   * Distinct files an editing tool changed in this conversation (a refused or failed edit changed nothing). A project's total
   * adds its conversations' numbers, so a file two of them changed counts twice there.
   */
  files: number;
  edits: number;
  /** Commands that run the project's tests, lint or build, and how they ended. */
  checksRun: number;
  checksPassed: number;
  checksFailed: number;
  commits: number;
  /** Distinct pull requests a reply opened or pushed (summed over a project's conversations, like files). */
  prs: number;
  /** Files made for the person (Chat's file cards, visual answers), summed over a project like files. */
  artifacts: number;
  /** Replies to something the person wrote (the latest person-side message before the reply is not one Faber sent by itself). */
  answers: number;
  /** The last reply's closing box says the work is done. */
  concluded: boolean;
}

/** What it cost. */
export interface ResultsCost {
  turns: number;
  /** Time the agent worked, summed over its replies, in milliseconds. */
  workMs: number;
  /** From the first reply to the last, in milliseconds: what the person waited, idle time included. */
  spanMs: number;
  /** What the tokens would cost at the API's price, in US$. */
  usd: number;
  inputTokens: number;
  outputTokens: number;
  /** Turns that reported no price and no tokens: when above zero, `usd` is "at least" (of 3,652 stored replies, 1,037 had none). */
  unpriced: number;
  byVendor: Partial<Record<Vendor, VendorCost>>;
}

export interface VendorCost {
  turns: number;
  workMs: number;
  usd: number;
  outputTokens: number;
}

/** The unbroken end of a conversation that delivered nothing. */
export interface Dry {
  /** Finished replies since the last one that delivered. */
  turns: number;
  /** Of those, the turns Faber sent by itself (Keep going, a check, a wake). */
  byItself: number;
  /** When the first of them started, in milliseconds. */
  since?: number | null;
  workMs: number;
  usd: number;
}

export interface Results {
  delivered: Delivered;
  cost: ResultsCost;
  /** When a reply last delivered something, in milliseconds. */
  lastDelivery?: number | null;
  dry: Dry;
}

/**
 * A conversation the watchdog found delivering nothing (`engine/src/engine/dry_run.rs`): kept with the conversation so it
 * survives a restart, and cleared the moment a reply delivers.
 */
export interface Stuck {
  /** When Faber noticed, in milliseconds. */
  noticedAt: number;
  /** When the first turn with nothing delivered started. */
  since: number;
  turns: number;
  wallMs: number;
  usd: number;
  /** When Faber asked the AI to change approach or stop; asked once per window. */
  askedAt?: number;
  /** How many dry turns there were when it asked: the next window counts from here. */
  askTurns: number;
}

/** What a project's conversations delivered and cost together, and each one's own numbers, most spent first. */
export interface ProjectResultsView {
  total: Results;
  conversations: ConversationResults[];
}

export interface ConversationResults {
  id: string;
  title: string;
  results: Results;
}

/**
 * How much independent review a change gets (R604). Ordered from lightest to strongest so caller-supplied
 * hints can only raise (`max`), never downgrade below the engine's assessed risk depth.
 * - `none`: Small and low-risk work (or Chat): skip independent review.
 * - `single`: Medium risk or medium/large non-high-risk work: one independent reviewer (other maker if available, else skeptic).
 * - `crossMaker`: High-risk work (auth, payments, stored data, permissions, security): two reviewers (cross-maker + skeptical).
 */
export type ReviewDepth = 'none' | 'single' | 'crossMaker';

export interface ReviewHistory {
  rounds: ReviewRound[];
  stop?: string;
}

export interface ReviewRow {
  line: number;
  file: string;
  at: number | null;
  what: string;
  should: string;
  /**
   * What shows the problem is real: the code as it stands, the sentence of the request it breaks, or a failing run. A
   * finding without it is kept as a note and never sends the agent back to fix.
   */
  evidence?: string;
  /** P0 (breaks or loses data) to P3 (polish), as the reviewer judged it. Absent on rows written before it existed. */
  severity?: 'P0' | 'P1' | 'P2' | 'P3';
  /** A person using the result would notice it on a first pass. */
  visible?: boolean;
}

export interface ReviewVerdict {
  lines: [number, number, number, number, number];
  rows: ReviewRow[];
}

export interface ReviewFinding {
  line: number;
  file: string;
  at?: number | null;
  what: string;
  should: string;
  /**
   * What shows the problem is real: the code as it stands, the sentence of the request it breaks, or a failing run. A
   * finding without it is kept as a note and never sends the agent back to fix.
   */
  evidence?: string;
  /** P0 (breaks or loses data) to P3 (polish), as the reviewer judged it. Absent on rows written before it existed. */
  severity?: 'P0' | 'P1' | 'P2' | 'P3';
  /** A person using the result would notice it on a first pass. */
  visible?: boolean;
  reviewers: string[];
}

export interface ReviewRound {
  /** The agent's review call that asked for this round. */
  call?: string;
  lines: [number, number, number, number, number];
  total: number;
  reviewers: string[];
  scores?: [string, [number, number, number, number, number]][];
  omitted?: string[];
  jesters: string[];
  agreed: ReviewFinding[];
  notes: ReviewFinding[];
}

/**
 * One way to run a model, from Artificial Analysis Intelligence Index v5.1 (read 2026-12-21), one scale for every vendor:
 * `iq` is the index, `agent` the mean of its two coding tests (Terminal-Bench 4.1 and FrontierCode 2.0) in percent, both
 * rounded; `secs` is seconds per task and `cost` US$ per task at API prices. No `max`: its extra quota and time are outside
 * Auto's ladder. Fable starts at medium; Luna high is the maker's starting effort when only Luna is available.
 * Estimates, because v5.1 does not list them: the seconds of Opus 5.6 and Sonnet 5.6 (their Claude Code run time on the
 * Coding Agent Index, times the 0.57 Fable shows between the two pages), and all of GPT-6.1 Sol and GPT-6.2 Astra (moved
 * from the older scale by what GPT-6.2 Sol, GPT-6.1 Terra and GPT-6.3 Astra moved, coding checked on the Coding Agent
 * Index), kept for accounts that do not list the newer ones. GPT-6.1 Sol stays first: the model a start names before the account lists any.
 */
export interface ModelProfile {
  vendor: Vendor;
  model: string;
  effort: Effort;
  iq: number;
  agent: number;
  secs: number;
  cost: number;
}

export type WorkSize = 'small' | 'medium' | 'large';

export type WorkRisk = 'low' | 'medium' | 'high';

export type ClarifyDecision =
  | 'clear'
  | { ask: string }
  | 'directions';

/**
 * The default is the screen's too (`DEFAULT_EFFORT` in `ui/api.ts`, which shows it before the engine sees the choice);
 * a test below keeps the two the same.
 */
export type Effort = 'low' | 'medium' | 'high' | 'xhigh';

export interface Choice {
  /** A vendor, or "auto". */
  vendor: Vendor | 'auto';
  model?: string;
  effort?: Effort;
}

export interface Pick {
  vendor: Vendor;
  model: string | null;
  effort: Effort;
  reason: string;
  /** Why the quota changed the pick, when it did (Auto only). */
  pace: PaceNote | null;
}

/** What Faber knows about one tool. */
export interface SentinelTool {
  /** The version last seen. */
  version: string;
  /** Kinds that passed on `version`. */
  pass: string[];
  /** Kinds that failed, with the version they failed on and what they saw; a failure stays until its row passes. */
  fail: Record<string, SentinelFailed>;
  /** Auto's ids the tool listed at its last judged start. */
  models: string[];
}

export interface SentinelFailed {
  version: string;
  saw: string;
}

/** One line on a tool's card: what stopped working since which version, and what the row saw. */
export interface ToolBreak {
  vendor: Vendor;
  kind: 'guide' | 'tools' | 'skills' | 'models';
  version: string;
  saw: string;
}

/** Every tool's verdicts (`tool-checks.json`). */
export interface SentinelChecks {
  tools: Partial<Record<Vendor, SentinelTool>>;
}

/**
 * What a subagent's row says beside "working".
 * - `waiting`: It asked the person something and waits for the answer.
 * - `repeat`: It started the same step, with the same input, this many times in a row.
 * - `failing`: The same step failed, was run again with no file changed, and failed again.
 * - `silent`: No step started or ended for longer than its work allows.
 */
export type StuckSign = 'waiting' | 'repeat' | 'failing' | 'silent';

/** The last cumulative cost a CLI session reported. */
export interface CostBase {
  /** The CLI session id the total belongs to. */
  session: string;
  total: number;
}

export interface WindowUsage {
  name: string;
  used: number;
  /** The share of the window gone, weighted by when the person usually works: what pacing decisions use. */
  elapsed: number;
  /**
   * The share of the window's time gone, plain clock time (R88's daily line): the mark on the screen's bar, so it agrees
   * with "resets in" beside it.
   */
  expected: number;
  resetsAt: number;
  /** When the vendor's counter was read, Unix seconds. `used` is that reading as it was, never adjusted. */
  readAt: number;
  /** The share Faber's own recent work adds that the reading does not hold yet; only where a measured conversion exists. */
  uncounted?: number | null;
}

export interface VendorUsage {
  vendor: Vendor;
  plan?: string | null;
  state: 'ok' | 'spare' | 'fast' | 'low' | 'out' | 'unknown';
  learning: boolean;
  relearning: boolean;
  outsideShare?: number | null;
  foreignUse: boolean;
  overageOn: boolean;
  billedPerUse: boolean;
  billingUnknown: boolean;
  askForPlan: boolean;
  paidPossible: boolean;
  ownSpendUsd: number;
  spendDays?: [number, number, number][];
  unmetered: number;
  /** Faber's own recent work may not be in the readings yet (or is running now): they may still rise. */
  counting: boolean;
  windows: WindowUsage[];
}

/**
 * Which part of Faber triggered an AI call (meta-harness cost ledger: "every part pays its way", R602).
 * `Main` is the person's own turn; every other variant is overhead Faber added on top.
 */
export type UsagePart = 'main' | 'router' | 'clarify' | 'title' | 'plan' | 'compact' | 'review' | 'helper' | 'secondOpinion' | 'aside' | 'creativeJudge' | 'recovery' | 'lesson' | 'watcher';

/** Aggregated calls and API-equivalent spend for one `UsagePart`. */
export interface UsagePartTotals {
  calls: number;
  apiValueUsd: number;
  unmetered: number;
}

export type UsageWindow = '24h' | '7d' | '30d' | '90d';

export interface UsageTotals {
  replies: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  apiValueUsd: number;
  unpricedReplies: number;
  partialReplies: number;
  mixedReplies: number;
  cacheHitShare: number | null;
}

export interface UsageRow {
  /** None is unattributed usage, including older replies with blended providers. */
  vendor: Vendor | null;
  /** None is a conversation in Chat. */
  projectId: string | null;
  usage: UsageTotals;
}

export interface UsagePartRow {
  part: UsagePart;
  calls: number;
  apiValueUsd: number;
  unmetered: number;
  overhead: boolean;
}

export interface UsageReport {
  start: number;
  end: number;
  total: UsageTotals;
  rows: UsageRow[];
  unreadableConversations: number;
  /** Per-part cost ledger breakdown (R602: "every part pays its way"), sorted costliest first. */
  parts?: UsagePartRow[];
  /** API-equivalent USD added by Faber's own auxiliary parts (everything except `Main`). */
  overheadUsd: number;
}
