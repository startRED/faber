// The CLI processes behind the conversations: one for each at most, started for a turn or a little before it, kept while
// it is useful, and replaced when what it was started with no longer holds.
//
// A session's events come here first. Those of a session that was replaced are dropped, except the ones about processes it
// still owns; what is about the turn goes on to `turns.heard`.
import { isDeepStrictEqual } from 'node:util';
import { contextMessages, resumable, vendorDriver } from '../core/model.ts';
import { settle as settleCost } from '../core/usage.ts';
import { keyedMutex } from '../lib/mutex.ts';
import type { HandlersOf } from '../contract/handlers.ts';
import { type BackgroundUpdate, type EngineEvent, type Given, type Permissions, type Session, type SessionOpen, type Tuning } from '../contract/driver.ts';
import type { LiveSession, ModuleFactory, Sessions, StartMode } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { AdvertisedCommand, Area, Conversation, Image, Pick, Vendor } from '../shared/model.ts';
import type { ChatGroup } from '../shared/store.ts';
import { stamp } from '../store/cli.ts';
import { groupFiles } from './groups.ts';
import { isCliCommand, withAttachments } from './turns/history.ts';
import { offersHelper, subagentModels, type WithSubagents } from './helpers/subagents.ts';
import { notPorted, unlessMissing } from './not_ported.ts';
import { computerOf, SERVER } from './computer.ts';
import { BRIDGE_CLOSED } from '../drivers/agy/driver.ts';
import { offersServers } from '../drivers/claude/launch.ts';
import { researchPhase } from './research.ts';
import { compaction, type CompactHooks, type WithContext, type WithHooks } from './compact.ts';
import type { KitDelivery } from './mcp_servers.ts';
import { supported } from './native_fork.ts';
import { serverPart } from './sent.ts';
import type { WithWindow } from './tools.ts';
import { heardStart } from './tools/start_reports.ts';
import { beforeFirst, firstOf, kitCompacted, type Planned, saveDigests, saveKit, type SessionKit, sessionKit } from './sessions/kit.ts';
import { asker } from './sessions/ask.ts';
import type { WithTakenBackFromHelpers } from './helpers.ts';
import type { WithFreshRules } from './projects/card.ts';
import { type Level, levelOf, looking } from './sessions/level.ts';
import { Patience, Takings } from './sessions/taken_back.ts';
import { available } from './turns/pick.ts';
import { EVERY_SERVER, serversIn, staleAreas } from './sessions/shared.ts';
import { warming, type WithDraft } from './sessions/warm.ts';
import type { WaitsPlus } from './waits.ts';
import { type MemoryParts, type WithWorkWaits, workerMemory } from './worker_memory.ts';
import { type BackgroundWork, backgroundWork } from './waits/background.ts';

/** How many idle processes stay warm, and how long one waits for the next message. */
const MAX_WARM = 3;
const IDLE = 120_000;
/** An idle Codex thread is asked about once more after this when Codex did not say whether it may go. */
const IDLE_AGAIN = 10_000;
/** What a Codex thread says writes while only the process it shares with its peers still runs something. */
const SHARED_TREE = 'process-tree';
/** Starts begun again because what they were made from changed on the way, before the reply says so. */
const MAX_AGAIN = 5;

/** A start waits so long for notes that are being saved, and for one of them. After it the rules from before the save hold too, until it is over. */
const SAVING = 10_000;

type GroupFiles = Awaited<ReturnType<typeof groupFiles>>;
interface Held extends LiveSession, WithSubagents {
  readonly asked: string | null;
  model?: string;
  retiring: boolean;
  /** The person took back something it still has: no turn begins in it by itself. */
  narrowed?: boolean;
  /** So many looks at what nobody may touch are under way: until each ends it counts as narrowed. */
  looks?: number;
  readonly tuning: Tuning;
  /** The CLI it was started with: an updated one replaces it at the next turn. */
  readonly cli: string;
  /** What the chat's group says and the files it has: another file is another session, which is told of it. */
  readonly group: string;
  /** The files of the chat's group, until the first message took them along. */
  files?: GroupFiles;
  readonly research: ReturnType<typeof researchPhase>;
  readonly userHooks: boolean;
  /** The person's own servers it was started with, by name and version. */
  readonly own: string | undefined;
  kit: SessionKit;
  given: readonly Given[];
  /** It has the control of the computer, or was started for a turn that should have it. */
  readonly computer: boolean;
  /** Started while the person typed: what it should have is chosen again once the words are known. */
  prepared: boolean;
  /** The native session it goes on from without being it. */
  readonly fork?: string;
  /** It opens by cutting its own saved session back to before the turns that were undone. */
  readonly cuts?: boolean;
  readonly resumed: boolean;
  /** The CLI named its session, and no turn ran on it yet: only one that shows output can be gone back to. */
  unsaved?: string;
  /** The CLI has heard nothing of this conversation yet: the first turn brings the history along. */
  untold: boolean;
  /** Faber left the conversation's session for this one, whose context or servers are not the same any more. */
  readonly reset?: boolean;
  /** Puts back what the message on its way took along: it never left the driver. */
  giveBack?: () => void;
  /** That happened, and no message went out since: the end of its turn shows nothing of the session. */
  unsent?: boolean;
  /** Something it started may still write: a background command, or a worker of its own. */
  writing: boolean;
  /** All of that is the process Codex's threads share, which outlives any one of them. */
  peers: boolean;
  /** Its thread was opened so that the goal a Stop held does not go on by itself. */
  goalHeld: boolean;
  used: number;
  readonly process: Process;
  /** Where its driver says what happens. */
  readonly sink: (event: EngineEvent) => void;
  cancelIdle?: () => void;
  readonly letGo: () => void;
}

/** One process of a CLI, as its events know it: also after another took its place. */
interface Process {
  readonly sid: number;
  readonly vendor: Vendor;
  session?: Session;
  gone: boolean;
}

/** Nothing in these shows that a turn ran on the session. */
const BEFORE_WORK: ReadonlySet<EngineEvent['type']> = new Set(['started', 'commands', 'mcpServers', 'turnStarted', 'quota', 'signals', 'context', 'contextParts', 'error', 'startReport', 'capabilities', 'reason']);
const read = (c: Read): Conversation => c as Conversation;
/** These show that the session read the message it was sent. */
const READ_IT: ReadonlySet<EngineEvent['type']> = new Set(['text', 'thinking', 'tool', 'childWords', 'toolDetached', 'toolResult', 'helperDone', 'done']);
/** A message on its way to the CLI: the words `ahead` of its own, which the record keeps apart. */
export interface Handed {
  readonly ahead: string;
  readonly body: string;
  readonly images: readonly Image[];
}
// contract-request: `Sessions.first`.
export interface WithFirst {
  /** The message as it goes to the open session: what it was not told yet stands ahead. */
  first(conversation: string, text: string, images: readonly Image[]): Handed;
}

// contract-request: `Sessions.commands`.
export interface WithCommands {
  /** The commands and tasks the CLIs left running: for the screen, the end of a turn, and the agent that may read a result. */
  readonly commands: { readonly [N in 'list' | 'results' | 'running' | 'turnOver' | 'helper']: BackgroundWork[N] };
}

// contract-request: `Sessions.advertised`.
export interface WithAdvertised {
  /** What each AI last said its commands are, in any conversation: a new one offers them before its own session opens. */
  readonly advertised: ReadonlyMap<Vendor, readonly AdvertisedCommand[]>;
}

// contract-request: `Sessions.holdGoal` and `rearmGoal`.
export interface WithGoal {
  /** The person pressed Stop: the goal the CLI keeps for its thread may not go on by itself when that is opened again. */
  holdGoal(conversation: string): void;
  /** "Keep going" is on again: the held goal may. */
  rearmGoal(conversation: string): void;
}

// contract-request: `reset` on what `Sessions.start` answers.
export interface WithReset {
  /** `reset`: Faber left the conversation's own session, whose project context or servers changed; its history goes along. */
  start(...asked: Parameters<Sessions['start']>): Promise<(NonNullable<Awaited<ReturnType<Sessions['start']>>> & { readonly reset?: true }) | null>;
}

// contract-request: `Turns.startAgain` and `looked`.
export interface WithAgain {
  /** The reply under way holds nothing yet and starts again on a new session. False when it cannot. */
  startAgain(conversation: string): boolean;
  /** A look at what the person may have taken back from its session is over. */
  looked(conversation: string): void;
}

// contract-request: `Sessions.stopReplaced`.
export interface WithReplaced {
  /** Stop, for the processes others took the place of: what they left running stops as well. */
  stopReplaced(conversation: string): void;
}

// contract-request: these on `Sessions`. What an open session was given and the person takes back by a command, which says so here:
// `ownTurn` cannot wait for the disk.
export interface WithTakenBack {
  /** A turn it began by itself was wider than the person allows now, and was cut: it closes once that is over. */
  wider(conversation: string): void;
  /**
   * This tool server is off, gone or another one. In every project, without `project`. `replaced`: Faber put another copy in its
   * place and kept the files of this one. The person took nothing back, so a helper at work finishes with the copy it has.
   */
  serverGone(name: string, project?: string, replaced?: 'replaced'): void;
  /** `change` may change what the person said nobody may touch in this project: until its end is known nothing begins by itself. */
  neverTouch<T>(project: string, change: () => Promise<T>): Promise<T>;
}

/** `parts`: a test brings its own reading of the memory. Without one it measures nothing: how full this PC is must not decide it. */
export const sessionsWith = (parts: Partial<MemoryParts> = {}): ModuleFactory<'sessions'> => (s) => {
  const memory = workerMemory(s, { measured: !s.test, ...parts });
  const open = new Map<string, Held>();
  /** Processes let go of that may still run something, by number, until each is known to be gone. */
  const replaced = new Map<number, { readonly conversation: string; readonly session: Session }>();
  /** The two halves of how full a context is, as each was last reported. */
  const reported = new Map<string, { readonly used?: number; readonly window?: number }>();
  const starts = keyedMutex();
  let lastSid = 0;
  let closing = false;
  /** What each CLI can do, with the stamp of the program it was read from: one updated in its place is read again. */
  const probed = new Map<Vendor, { readonly from: string; readonly read: Promise<void> }>();
  const known = (vendor: Vendor): Promise<void> => {
    const cli = s.launcher.cli(vendor);
    const from = cli ? stamp(cli) : '';
    const last = probed.get(vendor);
    if (last?.from === from) return last.read;
    if (last) outdated(vendor);
    const read = s.drivers[vendor].probe();
    probed.set(vendor, { from, read });
    return read;
  };

  const background = backgroundWork(s);
  const advertised = new Map<Vendor, readonly AdvertisedCommand[]>();
  /** What it started still runs and nobody gave up on it: closing its process would cut that. */
  const leftAtWork = (id: string, held: Held): boolean =>
    (held.writing || background.work(id) !== null) && !unlessMissing(() => (s.waits as Partial<WaitsPlus>).ceiled?.(id) ?? false, false);

  const part = (conversation: string, end: (session: Session) => void): void => {
    const held = open.get(conversation);
    if (!held) return;
    open.delete(conversation);
    held.cancelIdle?.();
    held.letGo();
    if (!held.process.gone) replaced.set(held.sid, { conversation, session: held.session });
    end(held.session);
    s.news.say('sessionEnded', { conversation, sid: held.sid, vendor: held.vendor });
    s.news.say('work', { conversation });
  };
  const retire = (conversation: string, now: boolean): void => part(conversation, (session) => (now ? session.close() : session.retire()));
  /** Nothing of the conversation needs its process now. Closing it earlier would cut a background command. */
  const atRest = (id: string, held: Held): boolean => !leftAtWork(id, held) && quiet(id);
  const quiet = (id: string): boolean =>
    // On Keep going it rests only until its next turn.
    s.conversations.get(id)?.keepGoing === undefined && !s.turns.busy(id) && !unlessMissing(() => s.checks.running(id), false) && unlessMissing(() => s.helpers.running(id), []).length === 0 && s.waits.waitingCommand(id) === null;
  /** The saved thread of a Codex session that nothing here needs. One that is not saved could not be taken up again. */
  const idleThread = (id: string, held: Held): string | undefined => {
    const record = s.conversations.get(id);
    if (held.prepared || !record || record.temporary || (held.writing && !held.peers) || background.work(id) !== null || !quiet(id)) return undefined;
    return record.sessions.codex;
  };
  /** Nothing of a Codex thread that is to go runs in its process, a click in a drawn app included. Helpers and a rest of Keep going need the conversation, not that
   * process, and a goal would begin again and be cut each time meanwhile. */
  const doneThere = (id: string, held: Held): boolean => {
    const c = s.conversations.get(id);
    const answers = s.turns.current(id) !== undefined || c?.compacting === true || c?.messages.at(-1)?.status === 'streaming';
    return held.vendor === 'codex' && !answers && !(held.writing && !held.peers) && background.work(id) === null && !unlessMissing(() => s.checks.running(id), false) && !unlessMissing(() => s.tools.working(id), false) && s.waits.waitingCommand(id) === null;
  };
  /** After a while the process closes. Codex is asked about its thread first: a goal, or a writer Faber cannot see, keeps it. */
  const waitIdle = (conversation: string, held: Held, delay: number, again: boolean): void => {
    const off = s.clock.after(delay, () => {
      const stands = (): boolean => open.get(conversation) === held && held.cancelIdle === off && !held.retiring;
      if (held.retiring && open.get(conversation) === held) return rest(conversation);
      if (!stands()) return;
      if (held.vendor !== 'codex') return void (atRest(conversation, held) && retire(conversation, true));
      const thread = idleThread(conversation, held);
      if (thread === undefined) return;
      held.session.releaseIdle(thread, (ready) => {
        if (!stands() || idleThread(conversation, held) !== thread) return false;
        // Its driver lets go of the thread by itself: closing would interrupt it.
        if (ready) part(conversation, () => {});
        else if (again) waitIdle(conversation, held, IDLE_AGAIN, false);
        return ready;
      });
    });
    held.cancelIdle = off;
  };
  /** It keeps settings the person changed. Its goal may be about to go on, so it still has the while of an idle one, but no longer. */
  const leave = (conversation: string, held: Held): void => {
    if (held.retiring) return;
    held.retiring = true;
    held.cancelIdle?.();
    waitIdle(conversation, held, IDLE, false);
  };
  /** An idle process closes after a while, and at once when it was only waiting to be replaced. */
  const rest = (conversation: string): void => {
    const held = open.get(conversation);
    if (!held) return;
    held.cancelIdle?.();
    delete held.cancelIdle;
    // The process its thread shares may work for others: that keeps none that is to go, whose goal would go on and be cut each time.
    const free = (): boolean => atRest(conversation, held) || (held.vendor === 'codex' && idleThread(conversation, held) !== undefined) || (held.narrowed === true && doneThere(conversation, held));
    if (held.retiring) return void (free() && retire(conversation, true));
    if (held.vendor === 'codex' ? idleThread(conversation, held) !== undefined : atRest(conversation, held)) waitIdle(conversation, held, IDLE, true);
  };
  /** It has what the person took back. What runs goes on; nothing begins in it any more, and it closes as soon as it may. */
  const narrow = (conversation: string, held: Held): void => {
    held.narrowed = true;
    held.retiring = true;
    rest(conversation);
  };
  /** Helpers at work have it too. That they could not be told keeps nobody else from losing it. */
  const helpersLose = async (tell: (helpers: Partial<WithTakenBackFromHelpers>) => unknown): Promise<void> => {
    try {
      await unlessMissing(() => tell(s.helpers as Partial<WithTakenBackFromHelpers>), undefined);
    } catch (e) {
      s.log(`the helpers were not told what was taken back: ${e instanceof Fail ? e.key : 'unknown'}`);
    }
  };
  const takings = new Takings();
  const takenBack: WithTakenBack = {
    wider(conversation) {
      const held = open.get(conversation);
      // Also one that was only being looked at: after a cut the driver of Codex cuts every turn of the goal until the person writes,
      // so an open thread would only cost.
      if (held) narrow(conversation, held);
    },
    serverGone(name, project, replaced) {
      takings.serverGone(project);
      for (const [id, held] of [...open]) {
        if (project !== undefined && s.conversations.get(id)?.projectId !== project) continue;
        if (held.given.some((part) => part.kind === 'server' && part.name === name)) narrow(id, held);
      }
      if (!replaced) void helpersLose((helpers) => helpers.serverGone?.(name, project));
    },
    async neverTouch(project, change) {
      const mark = () => {
        const mine = [...open].filter(([id]) => s.conversations.get(id)?.projectId === project);
        for (const [, held] of mine) held.looks = (held.looks ?? 0) + 1;
        return mine;
      };
      const unmark = (held: Held): void => void (held.looks = (held.looks ?? 1) - 1);
      const projects = s.projects as Partial<WithFreshRules>;
      const before = mark();
      const over = takings.saves(project);
      const late = s.clock.after(SAVING, over);
      let saved: (() => void) | undefined;
      try {
        saved = await projects.changing?.(project);
        return await change();
      } finally {
        late();
        saved?.();
        takings.notesChanged(project);
        over();
        // Beside the reads for the open conversations, never after them: a helper works on until it is told.
        const told = helpersLose((helpers) => helpers.neverTouch?.(project));
        // Also those that opened meanwhile, and after a change that failed: a part of it may be on the disk.
        const now = mark();
        for (const [, held] of before) unmark(held);
        await Promise.all(now.map(async ([id, held]) => {
          // Rules that cannot be read may forbid anything.
          const paths = await s.projects.neverTouch(project, held.folder).catch(() => undefined);
          const more = paths === undefined || paths.some((path) => !held.tuning.protected?.includes(path));
          if (more) narrow(id, held);
          unmark(held);
          (s.turns as Partial<WithAgain>).looked?.(id);
        }));
        await told;
      }
    },
  };
  /** What only got ready before its CLI was updated in place still is the old version, and has no work to lose. */
  const outdated = (vendor: Vendor): void => {
    if (vendorDriver(vendor) !== 'claude') return;
    for (const [id, held] of open) {
      if (!held.prepared || vendorDriver(held.vendor) !== 'claude') continue;
      held.retiring = true;
      rest(id);
    }
  };
  /** Codex's threads share their processes, so closing one frees next to nothing. */
  const makeRoom = (keep: string): void => {
    const own = [...open].filter(([, held]) => vendorDriver(held.vendor) === 'claude');
    const warm = own.filter(([id, held]) => id !== keep && atRest(id, held)).sort(([, a], [, b]) => a.used - b.used);
    for (const [id] of warm.slice(0, Math.max(0, own.length - MAX_WARM))) retire(id, false);
  };

  // ---- What a session says ----

  const saveSession = (conversation: string, held: Held, event: EngineEvent): void => {
    const id = held.unsaved;
    if (id === undefined || (BEFORE_WORK.has(event.type) && event.type !== 'turnStarted')) return;
    if (event.type === 'turnStarted') {
      s.conversations.edit(conversation, 'sessions', (c) => {
        saveKit(c, id, held.kit);
        if (c.sessions?.[held.vendor] !== id) c.tentative = { ...c.tentative, [held.vendor]: id };
      });
      return;
    }
    delete held.unsaved;
    s.conversations.edit(conversation, 'sessions', (c) => {
      saveKit(c, id, held.kit);
      c.sessions = { ...c.sessions, [held.vendor]: id };
      const { [held.vendor]: _, ...others } = c.tentative ?? {};
      c.tentative = others;
    });
  };
  /** Claude Code counts a session's whole cost: this turn's own is what came on top of what was seen before. */
  const ownCost = (conversation: string, held: Held, event: Extract<EngineEvent, { type: 'done' }>): EngineEvent => {
    const { costTotalUsd, ...rest } = event;
    if (held.vendor === 'local') return { ...rest, costTotalUsd: 0 };
    if (held.vendor === 'codex') return event;
    const record = s.conversations.get(conversation);
    const { cost, base } = settleCost(record?.costBase?.[held.vendor] ?? null, record?.sessions?.[held.vendor] ?? '', !held.resumed, costTotalUsd);
    if (base) s.conversations.edit(conversation, 'sessions', (c) => void (c.costBase = { ...c.costBase, [held.vendor]: base }));
    return { ...rest, ...(cost === null ? {} : { costTotalUsd: cost }) };
  };
  /** The branch goes on from the saved messages instead of from the CLI's own session. */
  const dropFork = (conversation: string, vendor: Vendor): void => {
    s.conversations.edit(conversation, 'conversations', (c) => {
      delete c.nativeFork;
      c.rewindNotice = 'note.rewind.savedMessages';
    });
    port.forget(conversation, vendor);
  };
  /** A fork that opened as its source, or did not open at all, is no fork: true when the reply starts again without it. */
  const forkLost = (conversation: string, held: Held, event: EngineEvent): boolean => {
    if (held.fork === undefined || !s.conversations.get(conversation)?.nativeFork) return false;
    if (event.type === 'started' && event.sessionId !== held.fork) {
      s.conversations.edit(conversation, 'sessions', (c) => {
        delete c.nativeFork;
        c.tentative = { ...c.tentative, [held.vendor]: event.sessionId };
      });
      return false;
    }
    if (event.type !== 'started' && !(event.type === 'error' && event.fatal)) return false;
    const again = (s.turns as Partial<WithAgain>).startAgain?.(conversation) ?? false;
    // The new start reads the record after a wait, so it finds no fork.
    if (again) dropFork(conversation, held.vendor);
    return again;
  };
  /** The session cannot be cut back to before the turns that were undone: the conversation goes on from the saved messages. */
  const dropCut = (conversation: string): void => {
    s.conversations.edit(conversation, 'changes', (c) => {
      delete c.rewindNative;
      c.rewindNotice = 'note.rewind.savedMessages';
    });
    s.conversations.edit(conversation, 'sessions', (c) => {
      c.sessions = {};
      c.tentative = {};
    });
  };
  /** Its driver says `started` only once the cut is made. One that failed is not tried again: true when the reply starts again. */
  const cutHeard = (conversation: string, held: Held, event: EngineEvent): boolean => {
    if (!held.cuts || !s.conversations.get(conversation)?.rewindNative) return false;
    if (event.type === 'started') s.conversations.edit(conversation, 'changes', (c) => delete c.rewindNative);
    if (event.type !== 'error' || !event.fatal) return false;
    dropCut(conversation);
    return (s.turns as Partial<WithAgain>).startAgain?.(conversation) ?? false;
  };
  /** How full the context is, once both halves are known: a CLI may report either alone. */
  const heardContext = (conversation: string, event: Extract<EngineEvent, { type: 'context' }>): void => {
    const before = reported.get(conversation);
    const [used, window] = [event.used ?? before?.used, event.window ?? before?.window];
    reported.set(conversation, { ...(used !== undefined && { used }), ...(window !== undefined && { window }) });
    if (used === undefined || window === undefined) return;
    if (isDeepStrictEqual(s.conversations.get(conversation)?.context, { used, window })) return;
    s.conversations.edit(conversation, 'sessions', (c) => void (c.context = { used, window }));
    s.tell({ type: 'context', conversationId: conversation, context: { used, window } });
  };
  /** The compaction of a context, and the person's words that go back after one. `turns` has the other half. */
  const theirs = (): CompactHooks => (s.turns as WithHooks).compacting as CompactHooks;
  const context = compaction(s, {
    betweenSteps: (id) => theirs().betweenSteps(id),
    queue: (...what) => theirs().queue(...what),
    drain: (id, cut) => theirs().drain(id, cut),
    sendAsked: (id) => theirs().sendAsked(id),
    ended: (id) => theirs().ended(id),
  });
  /** The size before a compaction is no longer true: the meter goes blank until the CLI says the new one. */
  const compacted = (conversation: string, vendor: Vendor, after: number | undefined): void => {
    if (after !== undefined) return heardContext(conversation, { type: 'context', used: after });
    if (vendor === 'codex' || !s.conversations.get(conversation)?.context) return;
    const { window } = reported.get(conversation) ?? {};
    reported.set(conversation, window === undefined ? {} : { window });
    s.conversations.edit(conversation, 'sessions', (c) => void delete c.context);
    s.tell({ type: 'context', conversationId: conversation, context: null });
  };
  /** True when the event was about the session and not about its turn. */
  const own = (conversation: string, held: Held, event: EngineEvent): boolean => {
    const { sid, vendor } = held;
    switch (event.type) {
      case 'started':
        held.model = event.model;
        held.unsaved = event.sessionId;
        return false;
      case 'turnStarted':
      case 'capabilities':
        return true;
      case 'context':
        heardContext(conversation, event);
        return true;
      case 'compacted':
        s.conversations.edit(conversation, 'sessions', (c) => kitCompacted(c, held.kit));
        context.compacted(conversation);
        compacted(conversation, vendor, event.after);
        return true;
      case 'contextParts':
        s.tell({ type: 'contextParts', conversationId: conversation, parts: [...event.parts] });
        return true;
      case 'commands':
        advertised.set(vendor, event.commands);
        s.conversations.edit(conversation, 'sessions', (c) => void (c.commands = { ...c.commands, [vendor]: event.commands.map((command) => ({ ...command })) }));
        s.tell({ type: 'commands', conversationId: conversation, vendor });
        return true;
      case 'mcpServers':
        s.tools.servers(conversation, sid, event.servers);
        return true;
      case 'nativeGoalHoldCleared': {
        const intent = s.conversations.get(conversation)?.codexGoalIntent;
        if (intent?.thread !== event.sessionId || (event.afterRearm && intent.hold)) return true;
        s.conversations.edit(conversation, 'sessions', (c) => void delete c.codexGoalIntent);
        held.goalHeld = false;
        return true;
      }
      case 'quota':
        s.routing.quota(vendor, event);
        return true;
      case 'signals':
        s.routing.signals(vendor, event.signals);
        return true;
      default:
        return false;
    }
  };
  /** A process that another replaced still says what became of its commands, and may stop them. */
  const heardCommand = (conversation: string, { sid, vendor, session, gone }: Process, update: BackgroundUpdate): void => {
    if (session && !gone) background.heard(conversation, sid, vendor, session, update);
    else background.late(conversation, sid, update);
  };
  /** The process of the open session went: nothing more goes to it. Its driver says why at once, where it knows. */
  const processGone = (conversation: string, held: Held): void => {
    held.retiring = true;
    queueMicrotask(() => {
      if (closing || open.get(conversation) !== held) return;
      const record = s.conversations.get(conversation);
      // Nobody waits for its answer. One whose end nobody confirms holds back no message either: the next takes a new process.
      if (s.turns.current(conversation)?.sid !== held.sid && !record?.compacting) return retire(conversation, true);
      // A Stop may end a server while the next message is on its way to it: that message was never read.
      const stopped = record?.stopped ?? false;
      if (!stopped && !record?.compacting && (s.turns as Partial<WithAgain>).startAgain?.(conversation)) return;
      held.sink({ type: 'error', message: stopped ? 'error.cli.interruptTimeout' : 'error.driverStopped', fatal: true });
    });
  };
  const hear = (conversation: string, from: Process, event: EngineEvent): void => {
    const { sid } = from;
    // What a CLI said it loaded is about the CLI, whichever process said it.
    if (event.type === 'startReport') return void heardStart(s, from.vendor, event.seen);
    if (event.type === 'background') return heardCommand(conversation, from, event.update);
    if (event.type === 'writers') {
      background.writers(conversation, sid, event.active);
      unlessMissing(() => s.changes.writers(conversation, sid, event.active, event.unknown), undefined);
      const live = open.get(conversation);
      if (live?.sid !== sid) return;
      s.turns.heard(conversation, sid, event);
      const writing = event.unknown || event.active.length > 0;
      const peers = live.vendor === 'codex' && event.active.length === 1 && event.active[0] === SHARED_TREE;
      if (writing === live.writing && peers === live.peers) return;
      Object.assign(live, { writing, peers });
      return rest(conversation);
    }
    if (event.type === 'writerExit') {
      const live = open.get(conversation);
      if (live?.sid === sid) processGone(conversation, live);
      if (!event.confirmed) return;
      from.gone = true;
      replaced.delete(sid);
      if (!closing) background.exited(conversation, sid);
      s.news.say('writersGone', { conversation, sid });
      return;
    }
    const held = open.get(conversation);
    if (held?.sid !== sid) return;
    if (forkLost(conversation, held, event) || cutHeard(conversation, held, event)) return;
    // Antigravity lost Faber's tools: the answer under way may end, and the next message takes a new process.
    if (event.type === 'reason' && event.key === BRIDGE_CLOSED) {
      held.retiring = true;
      return rest(conversation);
    }
    if (event.type === 'unsent') {
      held.giveBack?.();
      held.unsent = true;
      return s.turns.heard(conversation, sid, event);
    }
    if (event.type !== 'done' || !held.unsent) saveSession(conversation, held, event);
    if (held.kit.unread && READ_IT.has(event.type)) {
      held.kit.unread = false;
      s.conversations.edit(conversation, 'sessions', (c) => saveDigests(c, held.kit));
    }
    // The turn hears those too, as a sign of life. What is said of the account is no word from this answer.
    if (own(conversation, held, event) && (event.type === 'quota' || event.type === 'signals')) return;
    // While its context is compacted only the end of that matters.
    if (context.heard(conversation, held.vendor, event)) return;
    // A session that cannot serve another turn is gone before the turn hears why, so what the turn starts next is a new one.
    if (event.type === 'error' && event.fatal) retire(conversation, true);
    s.turns.heard(conversation, sid, event.type === 'done' ? ownCost(conversation, held, event) : event);
  };
  /** One conversation's failure stays its own: whatever breaks while an event is handled ends that turn alone. */
  const sinkOf = (conversation: string, from: Process) => (event: EngineEvent): void => {
    try {
      hear(conversation, from, event);
    } catch (e) {
      const key = e instanceof Fail ? e.key : 'error.driverStopped';
      s.log(`an event of a session failed (${event.type}): ${e instanceof Fail ? `${e.key} ${e.detail ?? ''}` : e instanceof Error ? e.stack : 'unknown'}`);
      if (open.get(conversation)?.sid !== from.sid) return;
      const turn = s.turns.current(conversation);
      retire(conversation, true);
      if (turn) s.turns.fail(turn, key);
    }
  };

  // ---- Starting one ----

  /** Research changes what a thread is told, and one still loaded would keep the old words: its peers move to a new process too. */
  const leaveShared = ({ permissions, userHooks }: Held, area: Area): void => {
    for (const [id, peer] of open) {
      if (peer.vendor === 'codex' && peer.permissions === permissions && peer.userHooks === userHooks && s.conversations.get(id)?.area === area) leave(id, peer);
    }
    s.drivers.codex.retireServer?.({ area, userHooks, permissions });
  };

  const groupOf = (conversation: string, record: Read): ChatGroup | undefined =>
    record.area === 'chat' ? s.store.groups.now().find((g) => g.conversationIds.includes(conversation)) : undefined;
  /** The level a start runs at now, once nothing forbids it. */
  const allowed = (conversation: string, vendor: Vendor): Level => {
    if (closing) throw new Fail('error.conversationGone');
    const level = levelOf(s, conversation);
    // Its default mode does not promise a request for every command.
    if (vendor === 'gemini' && level.toPublish) throw new Fail('error.antigravity.publishApproval');
    if (vendor === 'gemini' && level.permissions !== 'ask' && level.permissions !== 'dontAsk') throw new Fail('error.antigravity.permissions');
    return level;
  };
  const launchOf = async (conversation: string, record: Read, pick: Pick, { permissions, userHooks, toPublish }: Level, folder: string, tuning: Tuning, group: string, from: string | null, mode: StartMode): Promise<Omit<Planned, 'tools'> & { launch: SessionOpen['launch'] }> => {
    const { area } = record;
    const research = researchPhase(record.messages, permissions);
    const project = area === 'project';
    const full = permissions === 'dontAsk';
    const local = pick.vendor === 'local';
    // Codex keeps the tools of its first turn for the whole thread: it has these in every mode, and each call asks the mode of now.
    const fullTools = project && (full || pick.vendor === 'codex');
    const helper = offersHelper(s, area, pick.vendor);
    // Where publishing waits for the person, its subagents stay on the CLI's own choice.
    const subagents = helper === 'offers' && !local && !toPublish ? subagentModels(s, conversation, pick.vendor, pick.model) : undefined;
    const request = record.messages.findLast((m) => m.role === 'user')?.text ?? '';
    const delivery: KitDelivery = await s.tools.delivery({ conversation, vendor: pick.vendor, permissions, folder, request, helper });
    if (delivery.projectSkills?.uncovered && !['claude', 'local'].includes(pick.vendor)) {
      delivery.release();
      throw new Fail('error.skills.uncovered');
    }
    const { kit, resume, reset, tools } = sessionKit({ vendor: pick.vendor, record, delivery, resume: from, mode });
    const launch: SessionOpen['launch'] = {
      area,
      cwd: folder,
      permissions,
      tuning,
      tools,
      helper,
      ...(pick.model === null ? {} : { model: pick.model }),
      effort: pick.effort,
      ...(resume === null ? {} : { resume }),
      temporary: record.temporary ?? false,
      userHooks,
      // The person approved a plan that Codex made: its saved thread still plans until it is told once.
      leavePlan: record.codexPlan === true && permissions !== 'plan',
      ...(record.title === '' ? {} : { title: record.title }),
      ...(record.userName === undefined ? {} : { userName: record.userName }),
      ...(group === '' ? {} : { groupInstructions: group }),
      ...(research === undefined ? {} : { research }),
      browse: !local && fullTools && !(s.tools as WithWindow).windowless,
      conversations: !local && project,
      leads: !local && project && record.startedBy === undefined && record.goalFix === undefined,
      verify: fullTools,
      progress: !local && project,
      faber: !local,
      ...(subagents ? { subagents } : {}),
    };
    return { kit, resume, reset, launch };
  };
  /** What Faber gives the CLI for every reply of this session, by name. */
  const givenOf = async (launch: SessionOpen['launch'], vendor: Vendor, runs: Permissions): Promise<readonly Given[]> => {
    const { area, permissions, tools, helper } = launch;
    const project = area === 'project';
    const own = [
      ['helpers', project && helper === 'offers'],
      ['browser', project && launch.browse],
      ['conversations', project && launch.conversations],
      ['checks', project && launch.verify && !launch.tuning.benchChecksOff],
      ['plan', project && launch.progress],
      ['commands', launch.faber],
      ['views', vendor !== 'local' && (helper === 'off' || helper === 'offers')],
    ] as const;
    const names = own.filter(([, on]) => on).map(([name]) => name);
    const servers = [...tools.servers, ...tools.own.servers].filter(({ name }) => vendor === 'gemini' || ((vendor === 'codex' || offersServers(area, permissions)) && !tools.disabledServers.includes(name)));
    return [...((await s.drivers[vendor].given?.(launch)) ?? []), ...(names.length > 0 ? [{ kind: 'faberTools' as const, name: names.join(',') }] : []), ...servers.map(serverPart), { kind: 'mode', name: runs }];
  };
  /** What becomes of the goal the CLI may still have for the thread that goes on. */
  const nativeGoalOf = (record: Read, vendor: Vendor): 'checkStopped' | 'rearm' | undefined => {
    const intent = vendor === 'codex' ? record.codexGoalIntent : undefined;
    if (!intent || resumable(read(record), vendor) !== intent.thread) return undefined;
    return intent.hold ? 'checkStopped' : 'rearm';
  };
  /** Whether the history goes with this turn. The session owes it until a message is handed to it (`first`). */
  const heardFirst = (held: Held, record: Read): boolean => held.untold && contextMessages(read(record)).length > 0;
  type Started = Awaited<ReturnType<WithReset['start']>>;
  /** Faber left the old session by itself: the reply says that the conversation goes on from the saved messages. */
  const leftBehind = (held: Held, record: Read, mode: StartMode): { readonly reset?: true } => {
    if (mode !== 'turn' || !held.reset || !heardFirst(held, record)) return {};
    s.conversations.edit(record.id, 'conversations', (c) => delete c.nativeFork);
    s.conversations.edit(record.id, 'changes', (c) => void (c.rewindNotice = 'note.rewind.savedMessages'));
    return { reset: true };
  };
  /** `stands`: whoever asked still wants it. It is asked again after every wait: a stopped reply loads no model and opens nothing.
   * `opens`: no open session goes on, so what the project's files say is read at once. */
  const begin = async (conversation: string, asked: Pick, mode: StartMode, stands: () => boolean, patience: Patience, rounds = 0, opens = !open.has(conversation)): Promise<Started> => {
    if (rounds > MAX_AGAIN) {
      s.log('a session did not start: its settings changed at every look');
      throw new Fail('error.driverStopped');
    }
    const projectNow = (): string | undefined => s.conversations.get(conversation)?.projectId;
    const saving = (of: string | undefined): Promise<void> | undefined => (patience.over ? undefined : takings.saving(of));
    // The wait for a save is a pace of its own: however many come, they are no settings that never rest.
    const afresh = (): Promise<Started> => begin(conversation, asked, mode, stands, patience, saving(projectNow()) ? rounds : rounds + 1);
    // Rules read before the end of the save would hold for the whole turn.
    for (let save; (save = saving(projectNow())) !== undefined; ) {
      await patience.wait(save);
      if (!stands()) return null;
    }
    const project = projectNow();
    const servers = takings.servers(project);
    let notes = takings.notes(project);
    const pick = available(s, asked);
    const { vendor } = pick;
    const cli = s.launcher.cli(vendor);
    const level = allowed(conversation, vendor);
    const { permissions, userHooks } = level;
    // The folder is checked at every turn: a link in its path may lead elsewhere since the last one.
    const folder = await s.conversations.folder(conversation).catch((e: unknown) => {
      // One given up meanwhile may have left its place to another start.
      if (stands()) retire(conversation, true);
      throw e;
    });
    await known(vendor);
    const seen = looking(s, { conversation, vendor, folder, level: () => allowed(conversation, vendor) });
    const settings = await seen.tuning();
    if (!stands()) return null;
    if (seen.moved(level)) return afresh();
    // Its server first: another address or another size of context is another session, as any other setting is.
    const tuning = vendor === 'local' ? { ...settings, local: await s.local.serve(conversation, pick.model ?? undefined) } : settings;
    const due = mode === 'turn' && ((await computerOf(s)?.due(conversation, { vendor, permissions })) ?? false);
    const before = opens ? await seen.standing(permissions) : { own: await seen.own(permissions) };
    if (!stands()) return null;
    // A note was written meanwhile: only one that changed the rules has this start begin again.
    while (takings.notes(project) !== notes) {
      notes = takings.notes(project);
      const now = await seen.tuning();
      if (!stands()) return null;
      if (!isDeepStrictEqual(now, settings)) return afresh();
    }
    if (seen.moved(level) || takings.servers(project) !== servers || saving(project)) return afresh();
    const record = s.conversations.get(conversation);
    if (!record) throw new Fail('error.conversationGone');
    const native = record.rewindNative;
    // Typing cuts nothing. A turn that came meanwhile could not cut again, and would lose the session.
    if (native && mode === 'prepare') return null;
    const runs = s.drivers[vendor].runs(permissions);
    const group = groupOf(conversation, record);
    const goal = nativeGoalOf(record, vendor);
    const wanted = { vendor, goalHeld: goal === 'checkStopped', effort: pick.effort, cli: JSON.stringify(cli), permissions, userHooks, runs, folder, group: group ? JSON.stringify([group.instructions, group.files.map((f) => f.id)]) : '', research: researchPhase(record.messages, permissions), own: before.own };
    const held = open.get(conversation);
    const same = held !== undefined && !held.retiring && held.asked === pick.model && Object.entries(wanted).every(([name, value]) => held[name as keyof typeof wanted] === value) && isDeepStrictEqual(held.tuning, tuning);
    const reused = (live: Held): Started => {
      live.used = s.clock.steady();
      live.cancelIdle?.();
      delete live.cancelIdle;
      return { live, fresh: heardFirst(live, record), ...leftBehind(live, record, mode) };
    };
    // One that was only prepared did not know the words yet: its tools are chosen again. Codex keeps those a thread began with.
    const again = same && held.prepared && mode === 'turn';
    // Switched on in Catalog since: the control of the computer comes only with a new process.
    const has = !due || (held?.computer ?? false);
    if (same && !again && has) return reused(held);
    if (!('all' in before)) return begin(conversation, asked, mode, stands, patience, rounds, true);
    if (held && (!again || vendor === 'codex')) {
      // A saved thread of Codex works in one process at a time: only closing lets go of it on the old one.
      retire(conversation, held.vendor === 'codex' && !leftAtWork(conversation, held));
      if (held.vendor === 'codex' && held.research !== wanted.research) leaveShared(held, record.area);
    }
    if (!cli) throw new Fail('error.notConnected');
    const forked = record.nativeFork;
    const forks = forked !== undefined && supported(forked, pick, s.drivers[vendor].canFork());
    if (forked && !forks && mode === 'turn') {
      dropFork(conversation, vendor);
      const reply = s.turns.current(conversation)?.reply;
      if (reply !== undefined) s.conversations.message(conversation, reply, (m) => void (m.note = 'note.rewind.savedMessages'));
    }
    const saved = resumable(read(record), vendor);
    const from = saved ?? (forks ? forked.point.session : null);
    const { launch, kit, resume, reset } = await launchOf(conversation, record, pick, level, folder, tuning, group?.instructions ?? '', from, mode);
    let given: readonly Given[];
    let files: GroupFiles | undefined;
    let stale: boolean;
    try {
      given = await givenOf(launch, vendor, runs);
      // The first message of the session brings the files of the chat's group.
      if (group?.files.length) files = await groupFiles(s.dataDir, group, folder);
      // What the person took back while the tools were made ready is not handed over: everything is asked again.
      do {
        notes = takings.notes(project);
        stale = await seen.changed({ level, tuning: settings, standing: before.all });
      } while (!stale && takings.notes(project) !== notes);
      // The person went back meanwhile: the saved session knows what was undone.
      const now = s.conversations.get(conversation);
      stale ||= takings.servers(project) !== servers || saving(project) !== undefined || now === undefined || now.rewindNative !== native || resumable(read(now), vendor) !== saved;
    } catch (e) {
      launch.tools.release();
      throw e;
    }
    // Nothing waits between this look and the start.
    if (!stands() || stale) {
      launch.tools.release();
      return stands() ? afresh() : null;
    }
    if (again && has && open.get(conversation) === held && held.kit.identity === kit.identity) {
      launch.tools.release();
      Object.assign(held, { kit, given });
      return reused(held);
    }
    if (open.has(conversation)) retire(conversation, false);
    // Only Codex can be cut, and only while its saved thread goes on.
    const cut = native && vendor === 'codex' && resume === native.thread ? native.before_turn : undefined;
    if (native && cut === undefined) dropCut(conversation);
    const fork = forks && resume === forked.point.session ? forked.point : undefined;
    const sid = ++lastSid;
    const hold = s.conversations.hold(conversation);
    let disown = (): void => {};
    const letGo = (): void => {
      hold();
      launch.tools.release();
      disown();
    };
    const process: Process = { sid, vendor, gone: false };
    // A goal belongs to its thread: one that begins anew, or from a copy of another, has none.
    const goalKept = resume === null || fork ? undefined : goal;
    const sink = sinkOf(conversation, process);
    let session;
    try {
      const copy = vendorDriver(vendor) === 'claude' ? s.copies.guarded(conversation, permissions) : null;
      session = s.drivers[vendor].open({ launch, sink, identity: { id: conversation, revoke: () => {} }, ...(goalKept ? { nativeGoal: goalKept } : {}), ...(fork ? { fork } : {}), ...(cut === undefined ? {} : { beforeTurn: cut }), ...(copy ? { copy } : {}) });
      disown = memory.owns(session);
      if (vendor === 'local') session = s.local.untilLoaded(session, tuning.local!);
    } catch (e) {
      letGo();
      throw e;
    }
    process.session = session;
    const live: Held = { ...wanted, goalHeld: goalKept === 'checkStopped', sid, process, asked: pick.model, tuning, session, given, kit, computer: due || given.some(({ kind, name }) => kind === 'server' && name === SERVER), ...(launch.subagents ? { subagents: launch.subagents } : {}), prepared: mode !== 'turn', ...(files ? { files } : {}), ...(fork ? { fork: fork.session } : {}), ...(cut === undefined ? {} : { cuts: true }), retiring: false, resumed: resume !== null, untold: resume === null, ...(reset ? { reset } : {}), writing: false, peers: false, used: s.clock.steady(), sink, letGo };
    open.set(conversation, live);
    makeRoom(conversation);
    s.news.say('sessionStarted', { conversation, sid, vendor });
    if (mode === 'prepare') rest(conversation);
    return { live, fresh: heardFirst(live, record), ...leftBehind(live, record, mode) };
  };

  s.news.on('work', ({ conversation }) => rest(conversation));
  s.news.on('gone', ({ conversation, removed }) => {
    retire(conversation, true);
    reported.delete(conversation);
    if (!removed) return;
    background.forget(conversation);
    // Nobody is left to stop what these run.
    for (const one of replaced.values()) if (one.conversation === conversation) one.session.close();
  });
  // What runs goes on as it began; the next turn of each starts with the new settings.
  s.news.on('settings', ({ before, after }) => {
    const areas = staleAreas(before, after);
    for (const [id, held] of open) if (areas.some((area) => s.conversations.get(id)?.area === area)) leave(id, held);
    for (const key of serversIn(areas)) s.drivers.codex.retireServer?.(key);
  });
  s.news.on('clis', ({ vendors }) => {
    for (const vendor of vendors) probed.delete(vendor);
    // A shared process is still the old program: the next thread opens the new one, and the threads at work end where they are.
    if (vendors.includes('codex')) for (const key of EVERY_SERVER) s.drivers.codex.retireServer?.(key);
    for (const [id, held] of open) {
      if (!vendors.includes(held.vendor)) continue;
      held.retiring = true;
      rest(id);
    }
  });

  const waiting = notPorted<Sessions>('sessions');
  const asides = asker(s, known, memory.owns, IDLE);
  const warmth = warming(s, { idle: IDLE, rest, askReady: asides.ready, prepare: (id, pick, stands) => port.start(id, pick, 'prepare', stands) });
  const port: Sessions & WithTakenBack & WithContext & WithFirst & WithCommands & WithAdvertised & WithWorkWaits & WithDraft & WithGoal & WithReplaced = {
    ...takenBack,
    takeDraft: warmth.takeDraft,
    returnDraft: warmth.returnDraft,
    dropDraft: warmth.dropDraft,
    live: (conversation) => open.get(conversation),
    first(conversation, text, images) {
      const held = open.get(conversation);
      if (!held) return { ahead: '', body: text, images };
      const { files, untold } = held;
      const kit = beforeFirst(held.kit);
      held.giveBack = () => {
        kit();
        held.untold = untold;
        if (files) held.files = files;
        delete held.giveBack;
      };
      delete held.unsent;
      // A command of the CLI's own goes alone: what this session was not told waits for the next message.
      if (isCliCommand(held.vendor, text)) return { ahead: '', body: text, images };
      held.untold = false;
      held.prepared = false;
      delete held.files;
      const ahead = firstOf(held.kit, text);
      return files ? { ahead, body: withAttachments(text, 'chat', files.paths), images: [...files.images, ...images] } : { ahead, body: text, images };
    },
    start(conversation, pick, mode, stands = () => true) {
      // What is only got ready never replaces a process at work, and never holds back a message: that one starts its own.
      const free = (): boolean => mode !== 'prepare' || !s.turns.busy(conversation);
      // Given up once is given up: the next start may be under way already.
      let over = false;
      const wanted = (): boolean => !(over ||= closing || !stands() || !free());
      const patience = new Patience(s.clock, SAVING);
      // A save already in progress counts against the limit even while this start is queued.
      if (takings.saving(s.conversations.get(conversation)?.projectId)) patience.start();
      return starts.run(conversation, async () => {
        if (!wanted()) return null;
        // A start given up while it waits for something that never answers holds back nobody: it opens nothing any more.
        const gone = Promise.withResolvers<null>();
        const off = s.news.on('work', (e) => {
          if (e.conversation === conversation && !wanted()) gone.resolve(null);
        });
        return Promise.race([begin(conversation, pick, mode, wanted, patience), gone.promise]).finally(off);
      });
    },
    died(conversation, sid, why) {
      const held = open.get(conversation);
      if (held?.sid === sid) held.sink({ type: 'error', message: why, fatal: true });
    },
    retire,
    stopReplaced(conversation) {
      for (const one of replaced.values()) if (one.conversation === conversation) one.session.interrupt();
    },
    holdGoal(conversation) {
      const record = s.conversations.get(conversation);
      if (!record) return;
      const held = open.get(conversation);
      const thread = (held?.vendor === 'codex' ? held.unsaved : undefined) ?? resumable(read(record), 'codex');
      s.conversations.edit(conversation, 'sessions', (c) => {
        if (thread === null) delete c.codexGoalIntent;
        else c.codexGoalIntent = { thread, hold: true };
      });
    },
    rearmGoal(conversation) {
      if (s.conversations.get(conversation)?.codexGoalIntent) s.conversations.edit(conversation, 'sessions', (c) => void (c.codexGoalIntent = { ...c.codexGoalIntent!, hold: false }));
    },
    forget(conversation, vendor) {
      s.conversations.edit(conversation, 'sessions', (c) => {
        const { [vendor]: _session, ...sessions } = c.sessions;
        const { [vendor]: _tentative, ...tentative } = c.tentative ?? {};
        c.sessions = sessions;
        c.tentative = tentative;
      });
    },
    forgetAll(conversation) {
      s.conversations.edit(conversation, 'sessions', (c) => {
        c.sessions = {};
        c.tentative = {};
        c.costBase = {};
      });
      reported.delete(conversation);
    },
    compact: context.now,
    compactAtBoundary: context.atBoundary,
    context,
    ask: asides.ask,
    background: background.work,
    commands: background,
    advertised,
    openApart: (apart) => waiting.openApart(apart),
    room: memory.room,
    workWaits: memory.waiting,
    owns: memory.owns,
  };
  const handlers: HandlersOf<'sessions'> = {
    ...background.handlers,
    compact_now: ({ id }) => context.now(id),
    context_parts: ({ id }) => context.parts(id),
    warm: ({ req }) => warmth.warm(req),
  };
  return {
    port,
    handlers,
    async start() {
      // The help of the CLI is read before the first message needs it.
      void known('claude').catch(() => probed.delete('claude'));
    },
    async stop() {
      closing = true;
      warmth.close();
      memory.close();
      context.stop();
      asides.close();
      for (const id of [...open.keys()]) retire(id, true);
      await Promise.all(Object.values(s.drivers).map((driver) => driver.close()));
    },
  };
};
export const sessions: ModuleFactory<'sessions'> = sessionsWith();
