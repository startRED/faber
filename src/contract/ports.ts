// The interfaces between the modules of the engine (src/engine/<module>). A module imports another one's interface from here
// and never its files. Everything in here was called from another module in the first engine; what only a module's own
// commands use stays inside it.
//
// - What answers at once reads memory. Whatever touches a disk, a process or the network answers a Promise.
// - After an `await` the world may have moved: read the record again, and check `turns.current` before changing a reply.
// - A refusal is a thrown `Fail`. A method named `why…` answers the refusal's key instead, or null.
import type { Snap } from '../core/budget.ts';
import type { CommandRecord } from '../core/background.ts';
import type { Asked, Factor, OneRead, Profile } from '../core/route.ts';
import type { Bus } from '../lib/bus.ts';
import type { Clock } from '../lib/clock.ts';
import type { Workers } from '../lib/workers.ts';
import type { DriverProcess } from '../drivers/process.ts';
import type { NativeApi, ProcessTree } from '../native/types.ts';
import type { Executor } from '../projects/project/git.ts';
import type { Verifier } from '../projects/verify.ts';
import type { AccountStatus, LocalChoice, LocalStatus, ModelInfo, SendRequest } from '../shared/engine.ts';
import type { AgentAsk, StorageChoice } from '../shared/host.ts';
import type { AdvertisedCommand, Area, BackgroundList, BackgroundWait, Choice, Conversation, Effort, FollowUpTask, Message, Permission, PermissionMode, Pick as ModelPick, Plan, Project, QuotaReading, RewindPoint, RunState, RunStateName, RunningList, Summary, ToolUse, Vendor, VendorUsage, Wake, WebSearch, WorkCopy, WrapUp, WaitPr } from '../shared/model.ts';
import type { AnswerChangePatch, AnswerChanges, RewindSavedConversation } from '../shared/projects.ts';
import type { TranscriptEntry } from '../shared/store.ts';
import type { AppEvent } from '../shared/screen.ts';
import type { ModuleName } from './commands.ts';
import type { BackgroundUpdate, CallEvent, CallType, Driver, EngineEvent, EventSink, Given, GuardedCopy, Helper, Image, LocalRun, Permissions, Reported, Session, Signals, Subagents, ToolDelivery, Tuning } from './driver.ts';
import type { ScreenEventName, ScreenEvents, ShellCalls } from './events.ts';
import type { HandlersOf } from './handlers.ts';
import type { EngineNews } from './news.ts';
import type { PaneNews } from './pane.ts';
import type { Editable, Owner, Read, TurnRef } from './state.ts';
import type { Store } from './store.ts';

// ---- The world outside the engine ----

/** One call to the desktop's main process. Fails with `error.host.noWindow` under plain Node. */
export type Shell = <N extends keyof ShellCalls>(name: N, args: ShellCalls[N]['args']) => Promise<Awaited<ShellCalls[N]['answer']>>;

export interface Finished {
  readonly code: number;
  readonly stdout: Uint8Array;
  readonly stderr: Uint8Array;
  /** More came than `limit` allows; what is here is its start. */
  readonly cut: boolean;
}
/** Runs one program to its end, in a tree of its own that never outlives the call. Never a shell. */
export interface Programs {
  run(program: {
    /** An absolute path, or a name the launcher resolves as the CLIs are (npm's real executable, never its `.cmd`). */
    readonly file: string;
    readonly args: readonly string[];
    readonly cwd: string;
    /** Added to the inherited environment; null removes one. */
    readonly env?: Readonly<Record<string, string | null>>;
    readonly input?: Uint8Array;
    readonly withinMs: number;
    /** Bytes kept of each stream. */
    readonly limit?: number;
    readonly background?: boolean;
    readonly stop?: AbortSignal;
  }): Promise<Finished>;
}
/** How a CLI is started: a real executable and what goes before the arguments (npm's script). Never a `.cmd`, never a shell. */
export interface Cli {
  readonly command: string;
  readonly prefix: readonly string[];
}
/** Finds the CLIs the person installed, and starts them unmodified in a tree of their own. It never reads their sign-in. */
export interface Launcher {
  cli(vendor: Vendor): Cli | undefined;
  /** Looks again after an install or an update; says `clis` when something differs. */
  refresh(): Promise<void>;
  /** `env` changes what is inherited; null removes a name. Rejects with `error.notConnected` when the program is gone. */
  open(start: { readonly cli: Cli; readonly args: readonly string[]; readonly cwd: string; readonly env: Readonly<Record<string, string | null>>; readonly belowNormal?: boolean }): Promise<{ readonly process: DriverProcess; readonly tree: ProcessTree }>;
}
/** Git over a checked list of arguments (src/projects/project/git.ts builds them; the executor only runs them). */
export interface Git extends Executor {
  run(call: { readonly root: string; readonly args: readonly string[]; readonly withinMs?: number; readonly limit?: number }): Promise<Finished>;
  /** With the person's own identity, hooks and signing: only for a commit they asked for. */
  asPerson(call: { readonly root: string; readonly args: readonly string[]; readonly withinMs?: number }): Promise<Finished>;
  /** Undefined until the first look answers. */
  missing(): boolean | undefined;
  /** Keeps the last answer while looking for a new installation. */
  refresh(): void | Promise<void>;
}
/** A request over HTTPS to an address Faber itself names. No redirect leaves the hosts allowed. */
export interface Net {
  fetch(address: string, options?: { readonly hosts?: readonly string[]; readonly limit?: number; readonly stop?: AbortSignal }): Promise<Uint8Array>;
}

// ---- Conversations: the records and their files ----

export interface Conversations {
  /** The record when it is in memory. */
  get(id: string): Read | undefined;
  /**
   * Brings it to memory first. Throws `error.conversationGone`, and `error.conversationDamaged` for one whose file cannot be read
   * (the command `open` answers null for both). Every command handler starts here.
   */
  open(id: string): Promise<Read>;
  /** Everything in memory. */
  loaded(): Iterable<Read>;
  /** It stays in memory until the answer is called. Work with an end of its own holds; a session is held by `sessions`. */
  hold(id: string): () => void;
  /** Changes the owner's fields at once and saves soon. False when it is not in memory. `updatedAt` is the caller's choice. */
  edit<O extends Owner>(id: string, owner: O, change: (record: Editable<O>) => void): boolean;
  /** Changes one message, or one of its tool calls, and saves soon. False when it is gone. Tell the screen with `turns.show`. */
  message(id: string, message: string, change: (message: Message) => void): boolean;
  /** As `message`, saved within two seconds, or with whatever is saved before that: for what a subagent does. */
  messageLater(id: string, message: string, change: (message: Message) => void): boolean;
  tool(id: string, call: string, change: (tool: ToolUse) => void): boolean;
  append(id: string, messages: readonly Message[]): void;
  /** On the disk when it settles, or not in the record at all: it throws the save's failure. */
  appendSaved(id: string, messages: readonly Message[]): Promise<void>;
  /**
   * Puts back what going back before a message left, or its redo. The AI's own sessions do not go on, except the one `native`
   * names: the next start cuts it. Only `changes` calls this, with the session retired. False when it is not in memory.
   */
  restored(id: string, saved: RewindSavedConversation): boolean;
  /** Saves pending changes. A piece choice is rolled back on failure and reports the storage error inline. */
  saved(id: string, pieces?: Conversation['pieceValues']): Promise<void>;
  /** Save a draft before announcing it when the caller keeps the editor open on failure. */
  saveDraft(id: string, change: (record: Editable<'turns'>) => void): Promise<void>;
  /**
   * Answers what `work` answers, once every conversation it changed is on the disk: only what it changed itself, whoever else
   * writes in the same one, and also a conversation it was never told of. A save that fails is no failure of the work: it is
   * tried again by itself, and the screen hears of the first one. With `atMost` the answer waits no longer than that for the
   * disk, and the save goes on. A draft needs the failure too, to keep the editor open.
   */
  savedBy<T>(work: () => Promise<T>, atMost?: number, draft?: boolean): Promise<T>;
  create(first: { readonly area: Area; readonly projectId?: string; readonly id?: string } & Partial<Conversation>): Read;
  remove(id: string): Promise<void>;
  /** Its deletion is past the last look, so nothing may begin in it that changes files. */
  leaving(id: string): boolean;
  /** Closes the temporary chats but this one. One that cannot be deleted stays, and the screen is told. */
  closeOtherTemporary(keep?: string): Promise<void>;
  archive(id: string, on: boolean): Promise<void>;
  /** The folder a turn works in: the copy's, the project's or the Chat's own. Checked on every call. */
  folder(id: string): Promise<string>;
  /** Titles from the first request, and from the router's one read. */
  title(id: string, title: string, why: 'first' | 'router' | 'newSubject'): void;
  /** The most recent state of its last turn, also for one not in memory. */
  state(id: string): RunState | null;
  /** The rows of the sidebar: the store's, with what is newer in memory laid over them. No temporary or untitled ones. */
  listed(): readonly Summary[];
}

// ---- Turns: sending, the queue, the reply as it streams, and what runs now ----

export interface Turns {
  /** The person sends: a new turn, or a place in the queue while one runs. Answers the conversation. */
  send(request: SendRequest): Promise<string>;
  /** Faber sends by itself (a wake, a report, a scheduled task). `id` makes a repeat of it harmless. `later`: it waits in the queue until `drain`. */
  sendByItself(conversation: string, text: string, wake: Wake, id?: string, later?: boolean): Promise<void>;
  /** Starts this queued message now, whatever the last reply ended as. Throws the key of why it cannot. */
  sendQueued(conversation: string, turn: string): Promise<void>;
  current(conversation: string): TurnRef | undefined;
  /** False once the reply ended or another took its place: late work stops there. */
  stands(turn: TurnRef): boolean;
  /** Work under way of any kind: a turn, checks, helpers, a background command, a compaction. */
  busy(conversation: string): boolean;
  /** Its last reply waits for the person: something of it asks them now, or it ended saying that it needs them. */
  needsYou(conversation: string): boolean;
  interrupt(conversation: string, byPerson: boolean): void;
  /** Puts the reply's current form on the screen, at once or with the stream's next beat. */
  show(conversation: string, message: string, now?: boolean): void;
  showQueue(conversation: string): void;
  /** Starts the next queued turn when nothing holds the conversation. */
  drain(conversation: string): void;
  /** The reply ends with this error and never ran. */
  fail(turn: Pick<TurnRef, 'conversation' | 'reply'>, error: string): void;
  /**
   * What the conversation's own session reports, in order. `sessions` owns the sink: it keeps what is its own, drops what a
   * replaced session still says, and gives a `done` the cost of that turn alone.
   */
  heard(conversation: string, sid: number, event: EngineEvent): void;
  /** The checks that held the end of this turn are over: the end goes on. */
  checked(turn: TurnRef): void;
  /** Starts the CLI on a reply already in the record (after a route, a copy, a move to another vendor). */
  dispatch(work: Dispatch): Promise<void>;
  /** The reply under way holds nothing yet and starts again on a new session. False when it cannot. */
  startAgain(conversation: string): boolean;
  /** A look at what the person may have taken back from its session is over. */
  looked(conversation: string): void;
  /** Has the conversation until the answer is called: a message sent meanwhile waits. */
  moving(conversation: string): () => void;
  isMoving(conversation: string): boolean;
  /** One thing the subagent of `call` said or did, kept as pages. `tool`: the step it is about. A call without pages keeps nothing. */
  keepChild(conversation: string, call: string, kind: TranscriptEntry['kind'], text: string, tool?: string): void;
  /** The long inputs a conversation kept whole before Faber moved them out. Looked at once each time it is read from the disk. */
  shrink(conversation: string): void;
  /** What a compaction needs of the turns. */
  readonly compacting: CompactionTurns;
  /** What runs now, with the number of the list the screen last heard: `state` answers both together. */
  running(): RunningList;
}
export interface CompactionTurns {
  /** A turn runs and no tool of it is open: a note joins it at once. */
  betweenSteps(conversation: string): boolean;
  /** Puts Faber's message behind all that waits, whatever holds the conversation. It starts nothing. */
  queue(conversation: string, text: string, wake: Wake): void;
  /** Starts the next queued turn. `cut`: the last reply was stopped only so that the compaction could begin, and holds nothing. */
  drain(conversation: string, cut: boolean): void;
  /** Sends what the person asked to go out once a stopped conversation is free, if anything. */
  sendAsked(conversation: string): void;
  /** Nothing goes on by itself: says `turnEnded` for the last reply, which its own end could not say. */
  ended(conversation: string): void;
}
export interface Dispatch {
  readonly conversation: string;
  readonly reply: string;
  readonly pick: ModelPick;
  readonly text: string;
  readonly images: readonly Image[];
  /** The person chose this model themselves. */
  readonly byHand: boolean;
  /** The text already carries what was said before, as a turn that moved to another AI does: nothing goes in front of it. */
  readonly whole?: true;
  /** A try after the quota cut the first one. Its session lost, it is shown as lost: a third would repeat what the first did. */
  readonly again?: true;
}

// ---- Sessions: the CLI processes behind conversations ----

/** What is known of a live session without asking it. */
export interface LiveSession {
  /** The selection is known even before the CLI returns a native session ID. */
  readonly kit?: { readonly toSave: () => readonly string[] };
  readonly sid: number;
  readonly vendor: Vendor;
  /** What the CLI said it runs, which may be spelled differently from what it was asked for. */
  readonly model?: string;
  /** The CLI said it can publish a private page. */
  readonly pages?: boolean;
  /** Its start is over, the person's own start hooks included. Missing until its CLI says so, and where none does. */
  readonly ready?: boolean;
  /** The model it was started with; null for the CLI's own. */
  readonly asked?: string | null;
  readonly effort?: Effort;
  readonly permissions: Permissions;
  /** The mode the CLI really runs. */
  readonly runs: Permissions;
  readonly folder: string;
  /** What it was started with, the same for each of its replies: the driver's parts, then `faberTools`, the servers and `mode`. */
  readonly given: readonly Given[];
  readonly session: Session;
  /** It serves its present turn and takes no other. */
  readonly retiring: boolean;
  /** It went on from a saved session of its CLI. Missing for one opened apart. */
  readonly resumed?: boolean;
  /** The settings it was started with. Missing for one opened apart. */
  readonly tuning?: Tuning;
  /** The models its CLI's own subagents were given, when Faber chose them. */
  readonly subagents?: Subagents;
}
/** A message on its way to the CLI: the words `ahead` of its own, which the record keeps apart. */
export interface Handed {
  readonly ahead: string;
  readonly body: string;
  readonly images: readonly Image[];
}
export type StartMode = 'turn' | 'prepare' | 'compact';
/** A question to a model outside any conversation: routing, a title, a lesson, a judge. It has no tools and leaves no history. */
export interface SideQuestion {
  readonly vendor: Vendor;
  readonly model: string;
  readonly effort: Effort;
  readonly instructions: string;
  readonly text: string;
  readonly images?: readonly Image[];
  readonly part: UsagePart;
  readonly withinMs: number;
  readonly sent?: () => void;
  /** Hears each thing the reader says or does, such as a picture it made. */
  readonly heard?: (event: EngineEvent) => void;
  /** A creative comparison dispatches both questions only once both sessions are open. */
  readonly dispatch?: (send: () => void, live: () => boolean) => void;
  /** The account and money it is counted on. */
  readonly conversation?: string;
  readonly stop?: AbortSignal;
}
export interface Sessions {
  live(conversation: string): LiveSession | undefined;
  /** What this session needs to answer is gone: it ends as when its own process dies. */
  died(conversation: string, sid: number, why: string): void;
  /** Takes the session away from the conversation; `now` ends its work too, instead of letting it finish. */
  retire(conversation: string, now: boolean): void;
  /** The saved session of this vendor is gone or may not be used again: the next start opens a new one, with the history. */
  forget(conversation: string, vendor: Vendor): void;
  /** The same for every vendor, with the cost each counted from: a chat that changes folder before its first message. */
  forgetAll(conversation: string): void;
  compact(conversation: string): Promise<void>;
  /** Compaction due at this boundary starts and answers true: the caller sends nothing now. */
  compactAtBoundary(conversation: string, reply: string): boolean;
  /** One short answer. Null when it failed, was late, or the quota does not allow it. Never throws. */
  ask(question: SideQuestion): Promise<string | null>;
  /** Waits for room when the PC is short of memory. Throws when `stop` fires first. */
  room(key: string, conversation: string, stop: AbortSignal): Promise<void>;
  /**
   * A session that fits the pick, the mode and today's settings: the one that is open, or a new one in its place. Starts of
   * one conversation run one after another. `fresh`: the CLI knows nothing of the conversation, so its history goes along.
   * `stands`: whoever asked still wants it; once they do not, nothing more starts and the answer is null. `reset`: Faber left
   * the conversation's own session, whose project context or servers changed; its history goes along.
   */
  start(conversation: string, pick: ModelPick, mode: StartMode, stands?: () => boolean): Promise<{ readonly live: LiveSession; readonly fresh: boolean; readonly reset?: true } | null>;
  /** The message as it goes to the open session: what it was not told yet stands ahead. */
  first(conversation: string, text: string, images: readonly Image[]): Handed;
  /** Stop, for the processes others took the place of: what they left running stops as well. */
  stopReplaced(conversation: string): void;
  /** The person pressed Stop: the goal the CLI keeps for its thread may not go on by itself when that is opened again. */
  holdGoal(conversation: string): void;
  /** "Keep going" is on again: the held goal may. */
  rearmGoal(conversation: string): void;
  /** The background commands its processes run. */
  background(conversation: string): BackgroundWork | null;
  /** The commands and tasks the CLIs left running: for the screen, the end of a turn, and the agent that may read a result. */
  readonly commands: BackgroundCommands;
  /** What each AI last said its commands are, in any conversation: a new one offers them before its own session opens. */
  readonly advertised: ReadonlyMap<Vendor, readonly AdvertisedCommand[]>;
  /** The blank conversation started while the person typed, for the message that begins it. It is theirs from then on. */
  takeDraft(area: Area): string | undefined;
  /** Its first message could not be saved: it waits for the next try, with its process. False when it cannot: it is the caller's to remove. */
  returnDraft(id: string): boolean;
  /** The blank conversation goes, and the process started for it. */
  dropDraft(): void;
  /** Work waits for that room: an install nobody asked for would cut it. */
  workWaits(): boolean;
  /** A command, a task or a loose process an AI started still runs, also after its reply. Tool servers at rest do not count. */
  leftRunning(): boolean;
  /** A session someone else opened: its processes count until they end, also once the returned call let it go. */
  owns(session: Pick<Session, 'tree'>): () => void;
  /** A turn it began by itself was wider than the person allows now, and was cut: it closes once that is over. */
  wider(conversation: string): void;
  /**
   * This tool server is off, gone or another one. In every project, without `project`. `replaced`: Faber put another copy in its
   * place and kept the files of this one. The person took nothing back, so a helper at work finishes with the copy it has.
   */
  serverGone(name: string, project?: string, replaced?: 'replaced'): void;
  /** `change` may change what the person said nobody may touch in this project: until its end is known nothing begins by itself. */
  neverTouch<T>(project: string, change: () => Promise<T>): Promise<T>;
  /** How full a conversation is, and the compaction its agent or its person asked for. */
  readonly context: ContextPlans;
}
export interface ContextPlans {
  /** What fills it, in words for its agent. */
  size(conversation: string): ToolAnswer;
  /** Its agent asks for a compaction when the turn ends; `next` comes back to it word for word. */
  plan(conversation: string, next?: string): ToolAnswer;
  /** The same with a fresh context in the place of a summary. */
  planClear(conversation: string, next: string): ToolAnswer;
  /** One was asked for and did not begin yet. */
  planned(conversation: string): boolean;
  /** What was asked for begins now: true when it did, and the caller sends nothing. */
  due(conversation: string): boolean;
  /** The turn was stopped or failed: what it asked for goes with it. */
  drop(conversation: string): void;
  /** The message about to go out, after the person's earlier words when a compaction may have lost them. */
  pinned(conversation: string, text: string): string;
  /** The session took this message: only then are the words said. */
  handed(conversation: string, text: string): void;
  /** That message never left: the words go with the next one. */
  returned(conversation: string): void;
}
/** What an agent hears of a tool call. */
export interface ToolAnswer {
  readonly ok: boolean;
  readonly text: string;
}
/** Work the last reply left running. */
export interface BackgroundWork extends BackgroundWait {
  /** `started`: milliseconds since the epoch. */
  readonly running?: readonly { readonly command: string; readonly started: number }[];
  /** The CLI tracks some of them as tasks of its own. */
  readonly tracked?: boolean;
}
export interface BackgroundCommands {
  /** All of them, for the screen. */
  list(): BackgroundList;
  /** The newest results of a conversation, and what still runs. The caller says who may read them and masks them. */
  results(conversation: string, id: string | null, limit: number): CommandRecord[];
  running(conversation: string, id: string | null, limit: number): CommandRecord[];
  /** Rows that ended stay on the list until the turn does. */
  turnOver(conversation: string, sid: number): void;
  /** The commands of a helper, on the list of the conversation that called it. `hsid`: helpers number their own sessions. */
  readonly helper: {
    /** True when it changed what the list says. */
    heard(conversation: string, hsid: number, vendor: Vendor, session: Session, update: BackgroundUpdate): boolean;
    running(hsid: number): boolean;
    turnOver(conversation: string, hsid: number): void;
    /** Its process is known to be gone. */
    exited(conversation: string, hsid: number): void;
  };
}

// ---- Approvals: the mode, the grants and the cards ----

export interface Approvals {
  /** The level the conversation's next turn runs. */
  mode(conversation: string): PermissionMode;
  /** The grant for this tool still stands: same epoch, same level, not one asked every time. */
  granted(conversation: string, tool: string): boolean;
  /** Decides a request of the CLI: answers it, or puts its card on the reply. Never answers on the person's behalf. */
  asked(turn: TurnRef, request: Permission): Promise<void>;
  withdrawn(conversation: string, request: string): void;
  parked(turn: TurnRef, request: { readonly toolUseId: string; readonly tool: string; readonly input: unknown }): void;
  /** Every card and pending change of the turn goes with it. */
  turnOver(conversation: string): void;
  /** Why this action needs the person even in Full access (publishing in a guarded project, a risky step on this PC), or null. */
  whyAsk(conversation: string, tool: string, input: unknown): string | null;
  /** Puts a card of Faber's own on the reply. False when the turn is over or stopped. */
  own(turn: TurnRef, card: OwnCard): boolean;
  /** An "Always" the person gave on a card of Faber's own. */
  remember(conversation: string, tool: string): void;
  /** The plan covers more now: what waits for it is decided again. */
  again(conversation: string): void;
  /** The CLI took the turn: only now a Codex thread is in Plan, or has left it. A start it refused changes nothing. */
  accepted(conversation: string): void;
  /** Asks the person before an agent starts another conversation. Answers what the agent hears now. */
  readonly proposals: { propose(by: string, proposal: ChildProposal): string };
}
/** Another conversation an agent wants. `start` runs after the person's yes, and answers what the agent hears of it. */
export interface ChildProposal {
  readonly title: string;
  readonly brief: string;
  start(): Promise<string>;
}
/** A card no CLI asked for: an install, a setting, another conversation. Nothing about it is written to the CLI's own list. */
export interface OwnCard {
  readonly requestId: string;
  readonly tool: string;
  readonly input: unknown;
  /** It stays when the turn ends, until another one starts. */
  readonly outlives?: boolean;
  /** Called once, when the card is already off the reply. A thrown `Fail` is what the person hears. Never called for a stale one. */
  answered(answer: OwnAnswer): void | Promise<void>;
  /** It went away with no answer: the turn ended, or another one began. */
  dropped?(): void;
}
/** The person's answer to a card of Faber's own. */
export interface OwnAnswer {
  readonly allow: boolean;
  /** "Always" was picked and holds: not in Plan, and the grants are still those of when the card was drawn. */
  readonly always: boolean;
  /** For a question: what was picked. */
  readonly answers?: unknown;
}

// ---- Waits: what goes on by itself after a turn, and what it waits for ----

export interface Waits {
  /** Reads a turn that ended for "Keep going". Answers the reply it would go on from, or null. */
  read(conversation: string, reply: string): string | null;
  /** Goes on from that reading, or halts with the reason on the reply. */
  goOn(conversation: string, from: string | null): void;
  halt(conversation: string, reply: string, why: string): void;
  off(conversation: string): void;
  /** The reply waits for a background command it left. */
  waitForCommand(conversation: string, reply: string): void;
  /** `until`: when Faber stops waiting, in the unit of `KeepWait.until`. */
  waitingCommand(conversation: string): { readonly running: boolean; readonly ceiled: boolean; readonly until: number } | null;
  /** The turn stopped short with nothing for the person to answer: it goes on by itself, or it is asked for a conclusion. */
  carryOn(conversation: string): boolean;
  /** What an agent waited for happened (a report, its pull request): it goes back to work once, with this cause. */
  goBack(conversation: string, cause: string): Promise<void>;
  /** Sends a saved return that waits at the head of the queue. Null when there is none. */
  resumeQueued(conversation: string): Promise<boolean | null>;
  /** Whether the vendor has room for work nobody asked for just now. */
  whyNoRoom(vendor: Vendor, model?: string): string | null;
  /** Why a turn Faber sends by itself can go to no AI, or null. A wait for quota is no refusal while "Keep going" is on. */
  roomRefusal(conversation: string): Promise<string | null>;
  /**
   * Parks the conversation until the others end, the pull request it follows moves or a time comes. The wait is on the disk when
   * it settles, or it is not there at all: it throws the save's failure.
   */
  wait(conversation: string, on: { readonly conversations?: readonly string[]; readonly until?: number }, note?: string): Promise<{ readonly until: number; readonly stopped: boolean }>;
  /** Its background commands or helper agents began or ended. `told`: its CLI tells the agent itself. */
  commandsMoved(conversation: string, told: boolean): void;
  /** The process of session `sid` went with commands it ran. Say it before `commandsMoved`. */
  commandsLost(conversation: string, sid: number): void;
  /** Its reply waited to the ceiling and said so: work that still runs no longer keeps the session from closing. */
  ceiled(conversation: string): boolean;
  /** Work that ends by itself, whose end the agent would never hear once another process takes its turns. */
  workToLose(conversation: string): boolean;
  /** "Keep going" turned on by the agent that started this conversation, with the rules of the person's own switch. */
  keepOn(conversation: string): Promise<void>;
  /** "Keep going" is on and may move to another AI once more inside this turn. */
  anotherMove(conversation: string): boolean;
  /** It moved. */
  switched(conversation: string): void;
  /** Leaders the last close cut off, with the members that owe them nothing: they go on after a while. */
  resumeLeaders(teams: ReadonlyMap<string, readonly string[]>): void;
  /**
   * Once at start, after the update's own: what closing Faber cut is marked, and goes on after a while. It leaves alone what an
   * update brought back, and the leaders `resumeLeaders` has.
   */
  resumeCut(back: { readonly updated: readonly string[]; readonly leaders: ReadonlySet<string> }): Promise<void>;
  /** The text of a message on its way, with what the agent must hear once: a decision the person kept is gone from the notes. */
  withLost(conversation: string, text: string): string;
}

// ---- Routing: Auto, the quota and the ledger ----

export interface Routing {
  /** Picks for a request in Auto. `only` keeps the vendor. Null when nobody can answer. */
  route(request: { readonly conversation: string; readonly text: string; readonly attached: number; readonly images?: number; readonly fileBytes: number; readonly only?: Vendor; readonly before?: ModelPick }): Promise<ModelPick | null>;
  /**
   * The pick when nobody has to be asked. Throws the key of why nobody answers. `project`: where publishing waits for the
   * person, Auto leaves Antigravity out; without it, work in a project leaves it out when any project asks to publish.
   */
  fallback(choice: Choice, area: Area, project?: string): ModelPick;
  /** What a lead already said about the work of a conversation it starts: nothing is asked for it. */
  given(conversation: string, asked: Asked): void;
  /** Best profile for work already sized (helpers, schedules, goals). */
  pickFor(asked: Asked, options: { readonly only?: Vendor; readonly project: boolean }): ModelPick | null;
  /**
   * Why this vendor may not serve now, or null. `byHand`: the person picked it. `reply`: the turn it is asked for, whose paid
   * credits the person may have approved; without it none are.
   */
  whyNot(vendor: Vendor, model: string | undefined, byHand: boolean, purpose: 'turn' | 'background', reply?: { readonly conversation: string; readonly reply: string }): string | null;
  snap(vendor: Vendor): Snap;
  usage(): readonly VendorUsage[];
  /** Vendors that are installed and signed in. */
  vendors(): readonly Vendor[];
  /**
   * The models the Codex account lists, as last read; empty until then. `candidates` and `resolved` (src/core) take their ids,
   * and `isDefault` marks the recommended one.
   */
  codexModels(): readonly ModelInfo[];
  /** Ends once `codexModels` can be trusted: at once when Codex is not here or has answered, else with the reading under way. Faber waits a few seconds in all, once per run. */
  modelsListed(): Promise<void>;
  quota(vendor: Vendor, reading: { readonly window: string; readonly used: number; readonly resetsAt: number }): void;
  signals(vendor: Vendor, signals: Signals): void;
  /** The CLI said a limit was reached, in its own words. */
  limited(vendor: Vendor, words: string): void;
  /** The turn died with its vendor: moves it, waits for the reset, or answers false. */
  recover(conversation: string, reply: string): Promise<boolean>;
  /**
   * A question on the side or a helper is about to be asked: from here it may cost. What is given back says that `spent` heard
   * of it. If Faber dies in between, the next start counts it as spending of unknown cost.
   */
  paying?(vendor: Vendor): () => void;
  /** Counts work in the ledger. `conversation`: whose turn it was, for the turns of its own session. */
  spent(work: { readonly conversation?: string; readonly part: UsagePart; readonly vendor: Vendor; readonly model: string; readonly startedAt: number; readonly costUsd?: number; readonly incomplete: boolean; /** The price of a call that was counted when it was stopped: only the money is added. */ readonly late?: boolean }): void;
  /** A limit a CLI told with no reset is only known to be over by trying: it counts as clear, so the next turn finds out. */
  retry(): void;
  /** The reply of a plan limit waits in its place until the quota is back. */
  waitForReset(conversation: string, reply: string): Promise<void>;
  /** Stop on a reply no CLI works on: it no longer waits for its quota or moves. True when it had ended for its quota with a way to go on. */
  stopWaiting(conversation: string): boolean;
  /** The turn did not end well. True: it had moved to this AI, and its reply was ended as a move that failed. */
  moveBroke(turn: Pick<TurnRef, 'conversation' | 'reply'>, limit: boolean): boolean;
  /** The turn ended for `why` (`reason.fail.*`). True: it rests and goes on by itself in the same session and reply. */
  overloaded(turn: TurnRef, why: string | undefined): boolean;
  /** Nobody waits for that any more. True while it rested: the caller ends the reply, for no CLI is at work. */
  stopRest(conversation: string): boolean;
  /** An answer was asked again (`again`: the first request, word for word) on this choice. */
  redone(answer: Readonly<Message>, again: boolean, choice: Choice): void;
  /** Counts the end of a handed-out conversation's turn; answers the line its report adds, or null. */
  emptyEnd(conversation: string, state: RunStateName): Promise<string | null>;
  /** The text that goes to the CLI, with what the read of a first request adds after the person's words. */
  noted(conversation: string, reply: string, text: string): string;
  /** The router's one read of the request the last reply answers. Undefined when nothing read it, as for a model picked by hand. */
  lastRead(conversation: string): OneRead | undefined;
  /** What was read of the messages that wait. */
  readonly queued: QueuedReads;
  /** The pick, or another AI's when it is Antigravity and that level is not one it may run at. Throws when there is no other. */
  offAntigravity(level: Permissions, pick: ModelPick): ModelPick;
  /** What a row of the table costs the quota of this moment: a helper's model is priced as Auto prices it. */
  factor(profile: Profile): Factor;
  /** What was spent is known, so work nobody asked for may spend. Never with a damaged ledger, nor while its copy is kept. */
  mayWorkAlone(): boolean;
  /** The latest reading of each quota window. */
  quotas(): QuotaReading[];
  /** Asks the CLI whether it is signed in, and learns its plan on the way. For the setup's own check. */
  account(vendor: Vendor): Promise<AccountStatus>;
  /** Reads the accounts again (after a sign-in). */
  checkPlans(): Promise<void>;
  /** Asks Codex for its models in the background, while there are none or they were read long ago. */
  renewModels(): void;
  /** The models Antigravity listed at its last check. */
  antigravityModels(): readonly ModelInfo[] | undefined;
}
/** What was read ahead of the messages in a queue. */
export interface QueuedReads {
  /** The last message of the queue was just added. A read that ends after this moment says nothing of it. */
  sent(conversation: string): void;
  /** Its ready verdict says that it starts an unrelated subject. */
  newSubject(message: string): boolean;
  /**
   * The waiting messages whose `after` must be the other way round, so that what needs more than the light model that answers
   * keeps a turn of its own, and nothing of the person's overtakes it. `ours`: those whose mark the person did not choose.
   */
  apart(conversation: string, ours: ReadonlySet<string>): readonly string[];
  /** Its words changed: what was read of them says nothing any more. */
  drop(message: string): void;
  /** Forgets the messages that wait no more. */
  tidy(conversation: string): void;
}
export type UsagePart = 'main' | 'router' | 'clarify' | 'title' | 'plan' | 'compact' | 'review' | 'helper' | 'secondOpinion' | 'aside' | 'creativeJudge' | 'recovery' | 'lesson' | 'watcher';

// ---- Helpers and conversations agents start ----

export interface Helpers {
  running(conversation: string): readonly string[];
  /** `why` goes on each call as its result. */
  stop(conversation: string, why?: string): void;
  /** The turn ended well: calls that wait for a report keep their helpers. */
  settle(conversation: string): void;
  /** The web setting or the mode became stricter: what was opened under the old one ends. */
  stopLooser(web: WebSearch): void;
  start(call: { readonly conversation: string; readonly call: string; readonly input: unknown }): void;
  /** Every helper of the conversation ends at once, with this on its call. `stop` with a reason lets one report first. */
  close(conversation: string, why: string): void;
  /** The conversation is about to go: its helpers and its side question end at once, before its folder is judged. */
  leave(conversation: string): void;
  /**
   * The CLI's result of this call is no word of the helper itself: it was a question or "still working", or the helper ended
   * before it. The step keeps what it says; the call is no longer open.
   */
  released(conversation: string, call: string): boolean;
  /** A question on the side of this conversation has a process at work in its folder. */
  asking(conversation: string): boolean;
  /** How many of its helpers count in the project's limit. A review never does. */
  workers(conversation: string): number;
  /** The person took this tool server back: those that have it end. In every project, without `project`. */
  serverGone(name: string, project?: string): void;
  /** What nobody may touch in this project may have changed: those it reaches end. */
  neverTouch(project: string, deadline?: number): Promise<void>;
}
export interface Siblings {
  /** Tells the conversation that started this one how it ended. */
  report(conversation: string): void;
  start(by: string, request: { readonly text: string; readonly title?: string; readonly choice?: Choice; readonly step?: string; readonly skills?: readonly string[] }): Promise<string>;
  stop(by: string, id: string): Promise<void>;
  /** Members of the family that still work. */
  working(conversation: string): readonly string[];
  /** Puts away one that `by` started. Answers what the agent hears; a refusal is thrown in words for it. */
  archive(by: string, id: string): Promise<string>;
  /** The leaders of teams where nobody works any more, with their members, as read at the start. */
  quietTeams(): ReadonlyMap<string, readonly string[]>;
  /** From the looks `turns` makes at a running reply: it says nothing for long, or it was looked at. */
  stalled(turn: TurnRef): void;
  looked(turn: TurnRef): void;
}
export interface Plans {
  shown(conversation: string): Plan | null;
  /** The conversation saves money: smaller models, no second opinions. */
  economy(conversation: string): boolean;
  spend(conversation: string, usd: number | null): void;
  /** Marks steps whose conversations moved. */
  moved(conversations: readonly string[]): void;
  /** The permission is a step boundary of the plan: it waits for the person's answer on the plan's card. */
  holds(conversation: string, request: Permission): boolean;
  followUps(conversation: string): readonly FollowUpTask[];
  /** Asks `change` for the pictures of each part, by the part's id, in one edit. The caller tells the `plan` event itself. */
  pictures(conversation: string, change: (pictures: readonly string[], part: string) => string[]): void;
  /** Whether the conclusion may stand, with the proof it names. Answers what is missing. */
  whyNotConcluded(conversation: string, box: WrapUp): string | null;
  /**
   * The closing block of a reply, taken off its text: `turns` hands it over when the CLI says the turn is done, before anything
   * reads how the reply ended. The box is on the reply when this returns, or why it was refused.
   */
  closed(turn: TurnRef, block: ClosingBlock, signal?: AbortSignal): void | Promise<void>;
  /** Weighs a closing block again, as when it came with the reply. */
  conclude(turn: TurnRef, input: unknown): void;
  /** The done Faber refused on this reply, taken once: what the block said and how many calls the reply had by then. */
  refusedDone(conversation: string): RefusedDone | null;
  /** The part under way, with a mark that changes when its tries start again: a check from before it counts on none. */
  partUnderWay(conversation: string): PartMark | null;
  /** Counts a run of the checks on that part, saves and tells `plan` when something changed. */
  tried(conversation: string, part: PartMark, failed: boolean): void;
  /** The person sends a task a conclusion left, or dismisses it. */
  followUp(conversation: string, file: string, dismiss: boolean): Promise<void>;
}
export type ClosingBlock = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };
export interface PartMark {
  readonly id: string;
  readonly epoch: number;
}
export interface RefusedDone {
  readonly reply: string;
  readonly tools: number;
  readonly input: unknown;
}

// ---- Checks, rewind, copies, projects ----

export interface Checks {
  running(conversation: string): boolean;
  stop(conversation: string): void;
  /** The end of the turn waits for checks: they started, and `turns.checked` is called when they are over. */
  holdsEnd(turn: TurnRef): boolean;
  /** Shows what the turn changed on the screen's side: pictures of the pages it touched. */
  picture(conversation: string, reply: string): void;
  /** The one verifier, so two checks never build at the same time; null in an engine that runs none. */
  readonly verifier: Verifier | null;
}
export interface Changes {
  /** Before the turn's first write: the files as they are. The turn does not start until this answers. */
  capture(turn: TurnRef): Promise<void>;
  /** Closes the point once nothing writes any more. */
  seal(conversation: string): void;
  /** A rewind reads or writes the folder: nothing else may start there. */
  blocked(conversation: string): boolean;
  /** Writers of a session, as its driver reports them. */
  writers(conversation: string, sid: number, active: readonly string[], unknown: boolean, recheck?: () => Promise<void>, folder?: string, onlyServers?: boolean): void;
  writing(conversation: string): boolean;
  /** Text of what the person undid since the last turn, added once to the next one. */
  notice(conversation: string): string | null;
  /** Where the AI's own session was before this turn, and the thread it belongs to: a restore can then cut that one. */
  cursor(turn: TurnRef, cursor: RewindPoint['cursor'], thread: string | undefined): void;
  /**
   * The baseline of a line handed to a turn under way, before the CLI gets it. After it, look again whether the turn still stands
   * and nothing is `blocked`. Null: the conversation keeps no history.
   */
  steer(conversation: string, queued: string): Promise<RewindPoint | null>;
  /** The point of that line, for the question that comes of it, whether the CLI took it in or it goes out as a turn of its own. */
  steered(queued: string): RewindPoint | undefined;
  /** The line was sent, refused or taken back. */
  forgetSteer(queued: string): void;
  /** The person types in a project: the history of changes opens now, not after the message is sent. */
  ready(): void;
  /** Reads a copy no turn worked in yet, so that its first baseline only looks for what changed. Never fails. Answers the name
   * it was read by, for `unprime`. */
  prime(folder: string, wanted: () => boolean): Promise<string | undefined>;
  /** Nobody will work in that copy. */
  unprime(root: string): void;
  /** A point is being closed in this folder, which therefore stays. */
  sealingIn(folder: string): boolean;
  /**
   * Before a deletion. Throws `error.rewind.busy` during a restore, and `error.rewind.deleteRecovery` for a conversation whose
   * restore is not finished.
   */
  mayRemove(conversation: string): Promise<void>;
  /** What one reply changed, read from its rewind point, a page at a time. */
  answerChanges(conversation: string, message: string, offset: number): Promise<AnswerChanges>;
  answerChangePatch(conversation: string, message: string, path: string, offset: number): Promise<AnswerChangePatch>;
}
export interface Projects {
  get(id: string): Project | undefined;
  /** Changes one project's record. Throws `error.project.gone`. */
  edit(id: string, change: (project: Project) => Project): Promise<Project>;
  /** The project of a folder the person picked: the one already there, or a new one. Throws for a refused or missing folder. */
  openFolder(path: string): Promise<Project>;
  /** Sets the folder a chat works in; null gives it back its own. The caller already checked the folder. */
  workIn(conversation: string, folder: string | null): void;
  /** Its folder, checked now: present, and not a link that leads elsewhere. */
  folder(id: string): Promise<string>;
  whyRefused(project: string, work: WorkerKind): string | null;
  paused(project: string): boolean;
  /** Publishing there waits for the person, whatever the mode. */
  asksToPublish(project: string): boolean;
  /** The start card and the rules file, read again when they changed. */
  startCard(conversation: string): Promise<{ readonly text?: string; readonly stacks: readonly string[] }>;
  /** What the person said nobody may touch there. */
  neverTouch(project: string, folder: string, deadline?: number): Promise<readonly string[]>;
  /**
   * Takes the project's rules until the save is over, which the caller says with the answer: reads and other saves wait.
   */
  changing(project: string, deadline?: number): Promise<() => void>;
  /** `.faber/rules.md` made again for a turn that is about to begin. Never throws: the rules are an addition, never a condition. */
  rulesFile(conversation: string): Promise<void>;
  /** The build folders of new copies. Cut when the engine stops. */
  readonly seeds: CopySeeds;
  /** The drive the person chose for copies and tools: null for the data folder, and every folder ever chosen. */
  storage(): { readonly fresh: string | null; readonly roots: readonly string[] };
}
/** Copies the project's build folders into a new copy, so its first build is not a whole one. */
export interface CopySeeds {
  /** From this call until the folders are in place the copy counts as being seeded. */
  begin(data: string, conversation: string, copy: WorkCopy): void;
  /** Whether the copy at `folder` is being seeded or waits its turn, so the sweep leaves it in place. */
  seeding(folder: string): boolean;
  /** Removes what a seeding cut by a crash or a quit left beside the copies. */
  sweepLeftovers(data: string): Promise<void>;
}
export type WorkerKind = 'helper' | 'reviewHelper' | 'childConversation' | 'approvedChildConversation';
export interface Copies {
  /** The conversation's own copy of the project, made when it is due; null when it works in the project's folder. */
  ready(conversation: string, reply: string): Promise<WorkCopy | null>;
  /** The person began to type a new conversation's first message: its copy is made now. Never fails; without room or git, nothing. */
  prepare(project: string): Promise<void>;
  /** The id of the conversation that copy was made for, once: `ready` gives it to the one begun with that id. */
  take(project: string): string | undefined;
  guarded(conversation: string, permissions: Permissions): GuardedCopy | null;
  /** Where its agent works, when it has a copy; null when that folder is not what Faber made. */
  folder(conversation: string, copy?: WorkCopy): Promise<string | null>;
  /** The data folder its copy is in, or the chosen one; null when it has none or that drive is away. */
  storage(conversation: string): string | null;
  /** Throws `error.copy.unsaved` when the copy holds what is found nowhere else, with a few of the files, unless `discard`. */
  release(conversation: string, discard: boolean): Promise<Release>;
  /** A copy for the new conversation `id`, from the branch of the source's copy, given to `create`; null when it works in the
   * project's folder. It goes again when no conversation came of it. A message sent inside `create` would wait for itself. */
  branched<T>(source: string, branch: { readonly id: string; readonly title: string }, create: (copy: WorkCopy | null) => Promise<T>): Promise<T>;
  sweep(): void;
  /** A sweep of the copies is under way: a restart would cut it. */
  sweeping(): boolean;
  /** It will get a copy at its first message: nothing may start in the project's folder before. */
  due(conversation: string): boolean;
  /**
   * Names the copy its first turn will make, before that message is saved: the screen shows the branch from what `send` left,
   * and a restart finds it. Answers how to take the name back, when it gave one.
   */
  name(conversation: string): (() => void) | undefined;
}
/** Whether a conversation may be deleted, from a look at what only its copy has. */
export interface Release {
  /** Asked in the same breath as the deletion: false when something ran or was said there since the look. */
  stands(): boolean;
  /** The conversation is gone: its copy goes too, in the background. */
  drop(): void;
}
/** The pull requests conversations follow. */
export interface Pulls {
  /** The follow is over, or its checks are: `null` when nothing is followed. */
  followed(conversation: string): { readonly pr: number; readonly over: boolean; readonly checks: 'running' | 'passed' | 'failed' | null } | null;
  look(conversation: string): void;
  /** The followed pull request as last read, saved with a wait that starts now. */
  waitPr(conversation: string): WaitPr | undefined;
  /** Right after a wait was recorded: a pull request that already ended answers it at once. */
  waitStarted(conversation: string): void;
  /** For each wait found on the disk at the start. */
  waitRestored(conversation: string): void;
}
export interface Goals {
  /** The goal behind this conversation has no money left today. */
  outOfMoney(conversation: string): boolean;
  spent(project: string, usd: number): void;
  /** A project with a goal on, not paused, with nobody and nothing at work in it, while no goal's check runs; or null. */
  watched(): string | null;
  /** One more review today by quota about to expire. */
  reviewed(project: string): void;
  /** A goal's check runs somewhere: it counts as work, so an update and the copies' sweep wait. */
  goalRunning(): boolean;
  /** The commit a crash fix's copy starts at. */
  startAt(conversation: string): string | undefined;
  /** A turn Faber would have sent was refused for lack of the day's money: the latest reply says so. */
  capped(conversation: string): void;
}

// ---- Tools, the browser, local models ----

export interface Tools {
  /** What a start gets: catalog, own servers, project skills, guide. Reads files on a worker; `release` it when unused. */
  delivery(start: { readonly conversation: string; readonly vendor: Vendor; readonly permissions: Permissions; readonly folder: string; readonly request: string; readonly helper: Helper; /** A helper's work and the only skills it may have, instead of the conversation's own. */ readonly job?: string; readonly skills?: readonly string[] }): Promise<ToolDelivery>;
  /** What a start may have at this moment. The person may take something back while it waits: `sessions` compares it. */
  standing(start: { readonly conversation: string; readonly vendor: Vendor; readonly permissions: Permissions; readonly folder: string }): Promise<Standing>;
  /** `Standing.own` alone, for an open session: it reads no file of the project. */
  own(start: { readonly conversation: string; readonly vendor: Vendor; readonly permissions: Permissions }): Promise<Standing['own']>;
  /** The settings part of a start, with the project's own trust and "never touch" rules in it. */
  tuning(conversation: string, vendor: Vendor, folder: string, deadline?: number): Promise<Tuning>;
  /** The servers the CLI listed for a session. */
  servers(conversation: string, sid: number, servers: readonly Reported[]): void;
  /** Something is being installed or replaced: no new session starts. */
  busy(): boolean;
  /** A call carried an MCP App. `turns` sends every such event here, also after its reply ended. */
  app(conversation: string, event: Extract<EngineEvent, { type: 'app' }>): void;
  /** An app of the conversation asks its session something: `turns.busy` counts it, so that the session stays. */
  working(conversation: string): boolean;
  /** Faber runs with no window: there is no browser of its own to offer. */
  readonly windowless: boolean;
  /** The ids of the catalog's installed tools. Missing in an engine with no catalog. */
  installed?(): Promise<readonly string[]>;
  /** Missing in an engine with no catalog, as `installed` is. */
  readonly runtime?: ToolRuntime;
  /** The control of the computer. Missing in an engine with no catalog. */
  readonly computer?: ComputerControl;
}
export interface Standing {
  /** The person's own servers, by name and version. An open session with another value may not go on. */
  readonly own: string | undefined;
  /** All of it: the switches, the own servers, the catalog, the project's skills, and whether its own settings may load. */
  readonly all: string;
}
/** A program the catalog installs, for Faber's own use of it (dictation). */
export interface ToolRuntime {
  /** Its folder and its checked interpreter, when it is installed. */
  place(id: string): Promise<{ readonly folder: string; readonly command: string } | undefined>;
  /** Whether it can be installed on this computer, whether what builds its environment is here, and what it downloads. */
  facts(id: string): Promise<{ readonly available: boolean; readonly uv: boolean; readonly size: number }>;
}
/** Which sessions may operate the computer. Its server answers only in a turn the person asked for with their own message. */
export interface ComputerControl {
  holds(conversation: string): boolean;
  /** Whether a session of this conversation that starts for a turn now would have it. */
  due(conversation: string, session: Pick<LiveSession, 'vendor' | 'permissions'>): Promise<boolean>;
  /** Before the CLI reads the message: a turn is about to go out, or a message joined the running one (`joined`). */
  turn(conversation: string, reply: string, joined: boolean): void;
  endTurn(conversation: string): void;
  /** Nobody may be there for this message: it came from the command line. With none named, the last one. */
  unattended(conversation: string, message?: string): void;
  /** After a Stop: the process goes, and its hold on the desktop with it. The next message resumes in a new one. */
  endSession(conversation: string): void;
}
export interface Browser {
  /** Acts in the agent's own tab. Rules, addresses and blocked hosts are checked inside. */
  act(conversation: string, input: unknown): Promise<{ readonly text: string; readonly pictures: readonly string[]; readonly ok: boolean }>;
  /** A picture of a local page in a hidden view, as JPEG; null without a window. */
  capture(address: string): Promise<Uint8Array | null>;
  /** The agent changed files: the visible local page reloads. */
  edited(conversation: string): void;
  clear(conversation: string): void;
  /** What a view of the pane reports, in the order it happened. */
  heard(news: PaneNews): void;
}
export interface Local {
  /** The server of a model on this PC, started when needed. */
  serve(conversation: string, model: string | undefined, effort?: string | null): Promise<LocalRun>;
  /** The person types to this model: it loads now, unless a game is in front or another one is there. Unused, it goes again. */
  loadAhead(model: string | undefined): Promise<void>;
  whyMissing(model: string | undefined): string | null;
  /** The session of an agent on that run, which waits here until the model has loaded. Refused as `environment` is, and closed. */
  untilLoaded(session: Session, run: LocalRun): Session;
  /**
   * What sends an agent to the server of that run: its address and key, and nothing of the person's sign-in. Refused when that
   * server is not the one that runs now: without it the agent would talk to the maker.
   */
  environment(run: LocalRun): Readonly<Record<string, string | null>>;
  /** What the model does now, or how it ended when it stopped by itself, for `AppState.localStatus`. */
  status(): LocalStatus | undefined;
  /** The models as the picker shows them; none when nothing here can drive one. */
  choices(): LocalChoice[];
  /** A test or a download is under way: nothing should restart Faber by itself. */
  working(): boolean;
  stop(): Promise<void>;
}
export interface Switches {
  /** Automations the person left on. */
  automatic(automation: Automation): boolean;
  /** Test switches of the bench; always false in a normal run. */
  off(part: string): boolean;
}
export type Automation = 'checks' | 'conclude' | 'carryOn' | 'askFirst' | 'readDraft' | 'title' | 'lessons' | 'foldNotes' | (string & {});

// ---- Putting it together ----

/** Everything a module may use. Built once by src/engine/build.ts; no module reaches for a global. */
export interface Services extends LatePorts {
  readonly dataDir: string;
  readonly chatDir: string;
  readonly test: boolean;
  /**
   * The installed Faber's data folder: the person's real data, which may not be this run's own. READ ONLY, and only one file of
   * it, `crashes.jsonl`, by a standing goal of Faber's own repository (`faberRepo`). Nothing else there is opened or listed,
   * nothing is ever written, and the path goes to no agent, log or screen. Null in every test, where nobody may look at it: a
   * test that needs one gives a throwaway folder.
   */
  readonly installedDataDir: string | null;
  /** Faber's own version, and the commit it was built from. */
  readonly version: string;
  readonly commit: string;
  /** What agents asked of Faber's own commands, for the person to allow. The host records, `app` shows and answers. */
  readonly asks: AgentRequests;
  /** The drive of new copies and tools. The host opens it before it writes anything in the data folder. */
  readonly storageChoice: StoragePlace;
  readonly clock: Clock;
  readonly newId: () => string;
  readonly native: NativeApi;
  readonly programs: Programs;
  readonly launcher: Launcher;
  readonly git: Git;
  readonly net: Net;
  readonly shell: Shell;
  readonly workers: Workers;
  folderWorker?: Workers | null;
  /** To the screen. Everything on it is already allowed to be there. */
  readonly tell: (event: AppEvent) => void;
  /** Any other event the screen listens to (the browser pane's `faber:site…`). The engine's own go through `tell`. */
  readonly show: <N extends ScreenEventName>(name: N, payload: ScreenEvents[N]) => void;
  readonly news: Bus<EngineNews>;
  /** One line in the log, never with a person's words, paths of theirs or a key. */
  readonly log: (line: string) => void;
  readonly store: Store;
  /** One for each CLI Faber knows, installed or not (`launcher.cli` says). */
  readonly drivers: Readonly<Record<Vendor, Driver>>;
  readonly switches: Switches;
  /**
   * Hands an agent's call to the module that answers it (`Built.calls` and `Built.tools`). It never throws, `answer` is called
   * at most once, and a call nobody answers is refused in words the agent reads.
   */
  readonly answer: CallAnswerer;

  readonly conversations: Conversations;
  readonly turns: Turns;
  readonly sessions: Sessions;
  readonly approvals: Approvals;
  readonly waits: Waits;
  readonly routing: Routing;
  readonly helpers: Helpers;
  readonly siblings: Siblings;
  readonly plans: Plans;
  readonly checks: Checks;
  readonly changes: Changes;
  readonly projects: Projects;
  readonly copies: Copies;
  readonly goals: Goals;
  readonly pulls: Pulls;
  readonly tools: Tools;
  readonly browser: Browser;
  readonly local: Local;
}
/** Each request waits a while for the person's answer, and a yes is used up by exactly the command and arguments asked. */
export interface AgentRequests {
  /** Keeps a request and answers its id. */
  record(conversation: string, command: string, args: unknown): string;
  /** The person's answer; false when the request is no longer pending. */
  answer(id: string, allow: boolean): boolean;
  /** Uses up the yes for exactly this command with exactly these arguments. */
  spend(conversation: string, command: string, args: unknown): boolean;
  pending(): AgentAsk[];
  /** For the person alone: with the command and its arguments. */
  pendingDetails(): (AgentAsk & { command: string; args: unknown })[];
  forConversation(conversation: string): AgentAsk[];
}
export interface StoragePlace {
  status(): StorageChoice;
  /** Where new copies and tools go (null: the data folder), and every place that was ever chosen. */
  configuration(): { fresh: string | null; roots: readonly string[] };
  /** The folder the person picked, as picked; null for none. */
  picked(): string | null;
  /** Throws why the choice cannot be changed, and falls back to the data folder when the file became unreadable. */
  writable(): Promise<void>;
  /** Saves `folder` (null: the data folder). Answers the status, or throws. */
  save(folder: string | null): Promise<StorageChoice>;
}
/** The ports, by module: the key is the folder's name in src/engine. */
export type PortName = 'conversations' | 'turns' | 'sessions' | 'approvals' | 'waits' | 'routing' | 'helpers' | 'siblings' | 'plans' | 'checks' | 'changes' | 'projects' | 'copies' | 'goals' | 'pulls' | 'tools' | 'browser' | 'local';

/** An agent's call to one of Faber's tools. `answer` may be called once; a call whose turn ended is dropped by the session. */
export type CallAnswerer = (turn: TurnRef, call: CallEvent, answer: (ok: boolean, text: string, pictures?: readonly string[]) => void) => void | Promise<void>;

/**
 * What a module gives when it is built. While it builds it may keep `services` but use only what stands above the ports
 * there; the other modules are ready from `start` on.
 */
/** The apps projects run. In an engine built without them none runs. */
export interface Apps {
  /** An app of this conversation, or one inside `copy`, may still run. */
  active(conversation: string, copy?: string): boolean;
  /** One of any conversation may still run. */
  running(): boolean;
  /** Ends the apps of a conversation, its copy or a project before its folder goes. Throws `reason.runApp.stopFailed`. */
  end(of: { readonly conversation: string; readonly copy?: string } | { readonly project: string } | 'all'): Promise<void>;
}
/** The terminals the person opened. In an engine built without them none is open. */
export interface Terminals {
  /** One is open in the folder of this conversation. */
  holds(conversation: string): boolean;
  /** A program runs in one of them, or one is starting: closing Faber would cut it. One that only stands open does not count. */
  working(): boolean;
  /** Ends the ones of a project's conversations. */
  endOf(project: string): void;
}
/** Ports that a module built after the others gives. */
export interface LatePorts {
  readonly apps: Apps;
  readonly terminals: Terminals;
}

export interface Built<N extends PortName | ModuleName> {
  readonly port: N extends PortName ? Services[N] : never;
  /** The commands it answers, of the rows that name its module (src/contract/commands.ts). */
  readonly handlers?: N extends ModuleName ? HandlersOf<N> : never;
  /** The agent's tools it answers. For `toolboxCall` and `progressCall`, by the tool's own name in `tools`. */
  readonly calls?: Partial<Record<CallType, CallAnswerer>>;
  readonly tools?: Readonly<Record<string, CallAnswerer>>;
  /** After every module was built, in the order of `PortName`: read the disk, set timers, go on with interrupted work. */
  start?(): Promise<void>;
  /** The engine closes: end what runs, save. At most a few seconds. */
  stop?(): Promise<void>;
  /** The other modules have stopped: what they still changed here meanwhile is saved. */
  last?(): Promise<void>;
}
export type ModuleFactory<N extends PortName> = (services: Services) => Built<N>;
/** The same for a module that only answers commands, or `gives` a port that nobody asks while the engine is built (app, apps, commits, dictation, library, memory, shell, storage, terminals, testing). */
export type LeafFactory<M extends ModuleName> = (services: Services) => Omit<Built<M>, 'port'> & (M extends keyof LatePorts ? { readonly gives: Pick<LatePorts, M> } : object);
