// The shapes of what the engine answers and says. A value in memory is its JSON: an absent property is a field the file
// leaves out, and reads as empty, false or none. How each is read and written is in codec/engine.ts.
import type { Area, BackgroundCommand, BackgroundList, Choice, ContextFill, ContextPart, Effort, FileReceipt, Image, Message, PermissionMode, Plan, Project, QueuedTurn, QuotaReading, RunningItem, RunningList, Settings, Summary, UsagePartRow, UsageRow, UsageTotals, Vendor, VendorUsage } from './model.ts';
import type { Attachment, ChatGroup, Lesson, LessonState, LocalModel, MappedNote } from './store.ts';
import type { UncleanExit } from './projects.ts';

export type AccountStatus = 'signedIn' | 'signedOut' | 'unknown';

/** One hook's safe preview, or the name of a settings file that could not be read. */
export interface HookPreview {
  file: string;
  event: string;
  command: string;
  length: number;
  unreadable: boolean;
}

export interface HookSettings {
  hooks: Record<string, HookGroup[]>;
}

export interface HookGroup {
  hooks: HookCommand[];
}

export interface HookCommand {
  type: string;
  command?: string | null;
}

export interface ModelInfo {
  id: string;
  label: string;
  description?: string;
  isDefault: boolean;
}

/** What the screen needs to draw one app. */
export interface McpAppView {
  html: string;
  /** The origins the resource declares, unchecked: the page server checks each before it enters a policy. */
  connect: string[];
  resource: string[];
  arguments: unknown;
  /** None when the call was cancelled before the server answered. */
  result: unknown | null;
  /** The tool's definition as the server lists it now. */
  tool: unknown;
  /** Where the server comes from: `own`, `catalog`, `project` or `user` (set up in the AI's own tool). */
  source: 'own' | 'catalog' | 'project' | 'user';
  /** Whether pages may reach the network now (Web search): the shell's policy for this page follows it. */
  network: boolean;
  /** Whether this AI runs an app's tool calls under the person's permission rules; without that it runs none. */
  tools: boolean;
}

/** The answer to an app's `tools/call`: either the person is to be asked, or the server's result. */
export interface McpAppCall {
  ask: boolean;
  result: unknown;
}

export interface Aside {
  id: string;
  question: string;
  answer: string;
  vendor: Vendor;
  model?: string | null;
  /** `running`, `done`, `stopped` or `failed`. */
  state: 'running' | 'done' | 'stopped' | 'failed';
  /** A translation key when it failed. */
  error?: string | null;
}

export interface SitePicture {
  call: string;
  at: number;
}

export interface Delivery {
  path: string;
  messageId: string;
  state: 'current' | 'changed' | 'unavailable' | 'superseded';
  newerMessageId: string | null;
  newerAt: number | null;
  proof: FileReceipt | null;
}

/**
 * - `learned`: Kept: the answer now shows the line with Undo.
 * - `asking`: Waiting on its card.
 * - `nothing`: The model found nothing new, or did not answer.
 * - `known`: The same lesson is already known.
 * - `refused`: Never kept; `reason` says why.
 * - `failed`: The question could not be asked or its lesson could not be saved; `reason` is the error's key.
 */
export type LessonResult = 'learned' | 'asking' | 'nothing' | 'known' | 'refused' | 'failed';

/** What "Do it this way next time" came to. */
export interface LessonOutcome {
  result: LessonResult;
  /** A key for the screen (`reason.lesson.*`, or an `error.*` key when the result is `failed`). */
  reason?: string;
}

/** A project's lessons as the Memory screen lists them. */
export interface LessonList {
  /** Kept, waiting and turned off, oldest first. Declined and undone ones are not listed. */
  lessons: Lesson[];
  /** At the cap, the least used lesson: the list offers to remove it. */
  offered?: string;
  cap: number;
  /**
   * Kept lessons no session gets now, with the skill each belongs to: the folder of that name is not in use with the
   * text Faber writes for the record now. It was changed outside Faber, is someone else's skill, or could not be written.
   */
  blocked?: Record<string, string>;
}

/** The person's change to one lesson. A new state, new words, or both. */
export interface LessonChange {
  /** `kept` approves a waiting lesson or turns one back on, `off` turns it off, `gone` declines, undoes or removes it. */
  state?: LessonState | null;
  when?: string | null;
  how?: string[] | null;
  say?: string | null;
}

/** One download as the page shows it. */
export interface LocalDownload {
  id: string;
  name: string;
  /** It is the engine, not a model. */
  engine: boolean;
  state: DownloadState;
  size: number;
  done: number;
  /** Bytes a second. */
  speed: number;
  /** Why it stopped by itself. */
  error?: string;
}

/**
 * - `waiting`: Another one goes first.
 * - `checking`: Reading what is on the disk against what the source announced.
 * - `installing`: Taking its place, for seconds: it can no longer be stopped.
 * - `done`: It is here, and off the list.
 * - `gone`: The person gave it up.
 */
export type DownloadState = 'waiting' | 'running' | 'checking' | 'installing' | 'paused' | 'done' | 'gone';

export type DownloadAction = 'pause' | 'resume' | 'cancel';

/** What a test ended with. */
export interface LocalTested {
  /** The model with what was measured. It is what is saved, unless the person changed it meanwhile. */
  model: LocalModel;
  /** The other way of placing it was clearly faster, so it is the one saved. */
  faster: boolean;
  /** It only fit with a smaller context, so that is the one saved. */
  smaller: boolean;
  /** It did not load while guessing ahead, so that is off. */
  plain: boolean;
}

/** The model's own use, beside what the whole PC has. */
export interface LocalUse {
  /** The model it is about: another may take its place while the screen waits for the answer. */
  id: string;
  /** Share of the whole processor, from 0 to 100. */
  processor: number;
  /** Bytes. */
  memory: number;
  memoryTotal: number;
  /** The graphics card; none when the system does not count it or the model does not use it. */
  card?: LocalCardUse;
}

export interface LocalCardUse {
  /** From 0 to 100. */
  percent: number;
  /** Bytes of the card's own memory. */
  memory: number;
  memoryTotal: number;
}

/** What the model on this PC is doing, for the line under a reply that waits for it and for Settings. */
export interface LocalStatus {
  id: string;
  state: LocalState;
  /** How much of the conversation it has read, from 0 to 1, while it reads. */
  progress?: number;
  /** Tokens a second the last time it read, and the last time it wrote, since it was loaded. */
  read?: number;
  write?: number;
  /** The end of the engine's log, when it stopped by itself. */
  detail?: string;
}

export type LocalState = 'loading' | 'ready' | 'reading' | 'writing' | 'off' | 'failed';

/** What the screen shows in Settings: the models, the ones the person took off, the engine in use and what is coming. */
export interface LocalModelsView {
  models: LocalModel[];
  /** What each model's own file says, by the model's id. A model whose file left has none. */
  about: Record<string, LocalAbout>;
  /** Model files on this PC that are not on the list: the person took them off, or it is full. */
  found: string[];
  /** The engine the person chose, when they chose one. */
  chosen?: string | null;
  /** The engine that would run now; none when this PC has none. */
  engine?: string | null;
  /** The program the person chose for `.basalt` files, while it is there. */
  basalt?: string | null;
  /** The engine Faber can bring here; none on systems it brings none to. */
  ownEngine?: OwnEngine | null;
  /** Whether the program that gives the model its tools is installed. */
  driver: boolean;
  status?: LocalStatus | null;
  /** The model being tested now. */
  testing?: string | null;
  /** Where a downloaded model goes. */
  folder: string;
  downloads: LocalDownload[];
}

/** What a model's file says about it. */
export interface LocalAbout {
  /** Bytes on the disk, all its parts together. */
  size: number;
  /** The longest conversation it was made for, in tokens. */
  context: number | null;
  experts: boolean;
}

/** The engine Faber brings from llama.cpp's releases when the person asks. */
export interface OwnEngine {
  /** Bytes to download. */
  size: number;
  here: boolean;
  /** The one here is older than the one this Faber was made with. */
  old: boolean;
  /** It is the one that runs. */
  used: boolean;
}

/** A model of this PC as the picker shows it. */
export interface LocalChoice {
  id: string;
  name: string;
  /** The most tokens its conversation holds. */
  context?: number;
  /** How hard it can be asked to think, least first; none while its engine tells no levels apart. */
  efforts?: Effort[];
  /** The one a new conversation starts with. */
  effort?: Effort;
}

/** A text the person brought from a file, for a new instruction or in place of one's text. */
export interface InstructionFile {
  name: string;
  text: string;
}

/** A model just added, and whether LM Studio's settings for it came along. */
export interface LocalAdded {
  model: LocalModel;
  imported: boolean;
}

/**
 * In `attachments/<conversation>/answer-pictures/pictures-<answer-message-id>.json`, positions match the one-based
 * page numbers in `before-<answer-message-id>-<n>.jpg` and `after-<answer-message-id>-<n>.jpg`. Each entry has
 * nullable `before` and `after` filenames, and a URL digest so a retry cannot pair pictures of different pages.
 * Missing captures are null. No URLs or page text are stored here.
 */
export interface PicturePair {
  page: string | null;
  before: string | null;
  after: string | null;
}

/**
 * One page of an answer's before and after pictures, as the screen shows it: the one-based page number and the names of the
 * pictures kept in the answer's folder (`site_picture` reads them). A picture that was not taken, or is gone, is none.
 */
export interface AnswerPage {
  page: number;
  before: string | null;
  after: string | null;
}

/** One room of the project, as the map panel shows it. */
export interface Room {
  /** The screen's or part's name, from its file or folder. Empty for the home screen, which the screen names itself. */
  name: string;
  /** `screen` or `part`. */
  kind: 'screen' | 'part';
  /** The file (a screen) or folder (a part) it covers, relative to the project's folder, with `/`. */
  at: string;
  /** The files in it recent answers changed, newest first, at most `RECENT_FILES`. */
  recent: string[];
  /** The newest answer that changed it: the person's message, the answer's own id and its place in the conversation. */
  changedBy?: ChangedBy;
  /** The newest before and after picture of an answer that changed it. */
  picture?: RoomPicture;
  /** The newest answer of the conversation changed it. */
  touched: boolean;
}

/** A file of the project's map. `uses` are places in the list of `ProjectAtlas`. */
export interface AtlasFile {
  path: string;
  bytes: number;
  /** When it was last worked on, in milliseconds; 0 when it only came with a copy of the project. */
  at: number;
  uses: number[];
}
/** A folder of the project that holds what others wrote: libraries, or a program that is there ready-made. */
export interface AtlasForeign {
  at: string;
  files: number;
}
/** What one of the last conversations did in the project. */
export interface AtlasWork {
  id: string;
  title: string;
  at: number;
  files: string[];
  /** Its own closing words. */
  recap?: string;
  /** It works in a copy of the project of its own, which the map can show too. */
  copy?: boolean;
}
export interface AtlasNote extends MappedNote {
  /** The start of its words. */
  text: string;
}
/** The whole project for one picture. */
export interface ProjectAtlas {
  files: AtlasFile[];
  foreign: AtlasForeign[];
  /** The folder is bigger than what one read looks at. */
  cut: boolean;
  /** Folders left out of it: copies, backups and logs. */
  left: string[];
  notes: AtlasNote[];
  work: AtlasWork[];
  /** The page that opens the documentation the project keeps in its own way. */
  own?: string;
}

export interface ChangedBy {
  message: string;
  answer: string;
  index: number;
}

export interface RoomPicture {
  answer: string;
  page: AnswerPage;
}

export type RunAppView =
  | {
      phase: 'idle';
    }
  | {
      phase: 'confirm';
      command: string;
      scripts: [string, string][];
      seen: string;
    }
  | {
      phase: 'starting';
    }
  | {
      phase: 'running';
      url: string;
    }
  | {
      phase: 'stopping';
    }
  | {
      phase: 'notice';
      reason: string;
      output: string;
    }
  | {
      phase: 'stopFailed';
      output: string;
    };

/** What a running (or just ended) dev server printed, for the Terminal tab, and since when it runs. */
export interface RunAppOutput {
  text: string;
  /** Unix milliseconds the run started; 0 when there is none. */
  since: number;
  /** The command the person confirmed, as shown, for the list's name of the run. */
  command: string;
}

/** What opening answers: where, with what, and what the terminal printed before (for a repaint). */
export interface TerminalOpened {
  shell: string;
  cwd: string;
  replay: string;
  /** False when the terminal was already open and the screen attached to it again. */
  fresh: boolean;
}

export interface UsageHistory {
  start: number;
  end: number;
  total: UsageTotals;
  rows: UsageRow[];
  unreadableConversations: number;
  /** Per-part cost ledger breakdown (R602: "every part pays its way"), sorted costliest first. */
  parts?: UsagePartRow[];
  /** API-equivalent USD added by Faber's own auxiliary parts (everything except `Main`). */
  overheadUsd: number;
  limits: VendorUsage[];
}

export type WaitCheck =
  | {
      state: 'obsolete';
    }
  | {
      state: 'closing';
    }
  | {
      state: 'tooSoon';
      until: number;
    }
  | {
      state: 'deferred';
      until: number;
    }
  | {
      state: 'decisionPending';
    }
  | {
      state: 'alreadyHandled';
    }
  | {
      state: 'admitted';
    }
  | {
      state: 'blocked';
      reason: string;
    };

export type EngineEvent =
  /**
   * What the person's own terminal printed since the last event. For the screen alone: it never reaches a subscriber of
   * the command line or an AI.
   */
  | {
      type: 'terminal';
      conversationId: string;
      data: string;
    }
  /** The person's own terminal ended, with its exit code when known. */
  | {
      type: 'terminalExit';
      conversationId: string;
      code: number | null;
    }
  | {
      type: 'background';
      revision: number;
      items: BackgroundCommand[];
    }
  | {
      type: 'commands';
      conversationId: string;
      vendor: Vendor;
    }
  | {
      type: 'message';
      conversationId: string;
      message: Message;
    }
  | {
      type: 'queue';
      conversationId: string;
      queued: QueuedTurn[];
    }
  | {
      type: 'quota';
      vendor: Vendor;
      window: string;
      used: number;
      resetsAt: number;
    }
  | {
      type: 'usage';
      vendors: VendorUsage[];
    }
  | {
      type: 'running';
      revision: number;
      items: RunningItem[];
    }
  | {
      type: 'list';
    }
  | {
      type: 'catalog';
    }
  /** The agent's plan changed (None: it cleared it), for the checklist under the newest reply. */
  | {
      type: 'plan';
      conversationId: string;
      plan: Plan | null;
    }
  /** A browse or live capture was kept; the open pane can refresh its picture history. */
  | {
      type: 'sitePictures';
      conversationId: string;
    }
  /** A conversation's own access level changed (board F08): the composer's chip shows it. */
  | {
      type: 'access';
      conversationId: string;
      level: PermissionMode;
      /** False: it follows the default again, and `level` is the default. */
      own: boolean;
      /** The tools the person always allows here, as they stand now. */
      always: string[];
    }
  /** What the model on this PC is doing now. */
  | {
      type: 'localModel';
      status: LocalStatus;
    }
  /** How far a model, or the engine that runs them, has come from its source. */
  | {
      type: 'localDownload';
      download: LocalDownload;
    }
  /** How full a conversation's own agent's context is now (None: not known). */
  | {
      type: 'settings';
      settings: Settings;
    }
  | {
      type: 'context';
      conversationId: string;
      context: ContextFill | null;
    }
  /** What fills a conversation's own agent's context, part by part, answering `Engine::context_parts`. */
  | {
      type: 'contextParts';
      conversationId: string;
      parts: ContextPart[];
    }
  /**
   * "Keep going" stopped by itself in a conversation, or a leading agent's job ended on its closing box, and why (a
   * `reason.keepGoing.*` key): the tray tells the person.
   */
  | {
      type: 'halted';
      conversationId: string;
      title: string;
      why: string;
      vendor: Vendor | null;
    }
  /** The quick questions on the side of a conversation (R250), all of them each time one changes. */
  | {
      type: 'asides';
      conversationId: string;
      asides: Aside[];
    }
  /**
   * A conversation could not be written to disk with no command waiting to say so (a turn, a rename, a pin, an archive).
   * `key` is `error.chat.saveFailed` or `error.chat.saveFull` (a full disk), or `error.store.read` or `error.store.corrupt`
   * when the record's journal could not be read, or `error.memory.approvalsDamaged` when the record of the decisions the person
   * keeps was damaged and is set aside; the screen shows it in its save-error toast when the first conversation
   * fails, and again only after every failed one has been saved.
   */
  | {
      type: 'saveFailed';
      key: string;
    };

export interface SendRequest {
  conversationId?: string | null;
  area: Area;
  projectId?: string | null;
  text: string;
  images: Image[];
  files: Attachment[];
  choice: Choice;
}

export interface BranchRequest {
  conversationId: string;
  messageId: string;
  text: string;
  choice: Choice;
}

export interface WarmRequest {
  conversationId?: string | null;
  area: Area;
  projectId?: string | null;
  choice: Choice;
}

export interface EngineState {
  gitReason?: 'reason.git_missing';
  background: BackgroundList;
  conversations: Summary[];
  projects: Project[];
  groups: ChatGroup[];
  vendors: Vendor[];
  /** The models on this PC a conversation may pick; none while the program that drives them is missing. */
  localModels?: LocalChoice[];
  /** What the one that is loaded does now, for a window that opens after it said so. */
  localStatus?: LocalStatus;
  settings: Settings;
  /** The running list as last emitted, with its revision. */
  running: RunningList;
  /**
   * The latest reading of each vendor's quota windows, with the time each resets. The screen decides which count as
   * expired; the engine reports what the CLIs said.
   */
  quotas: QuotaReading[];
  usage: VendorUsage[];
  /** The previous run ended unexpectedly: shown once as a calm home note until dismissed. */
  uncleanExit?: UncleanExit;
}
