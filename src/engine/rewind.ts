// A turn's own baseline, and closing it once nothing writes any more. The history itself lives in a thread (`rewind/thread.ts`);
// here is who may start, when, and what the conversation shows of it.
import type { Changes, Services } from '../contract/ports.ts';
import type { TurnRef } from '../contract/state.ts';
import { GitError } from '../projects/project/git.ts';
import { gitNames } from '../projects/rewind/names.ts';
import { newId } from '../lib/ids.ts';
import { Fail } from '../shared/failure.ts';
import type { RewindPoint } from '../shared/model.ts';
import { gitOf } from './commit.ts';
import type { ScanAsked } from './rewind/calls.ts';
import { checked } from './library/folder.ts';
import { bindingsOf, type HistoryThread, type OpenHistory, openHistory } from './rewind/history.ts';
import { historyThere, overlap, pendingRecovery } from './rewind/places.ts';
import { answerReads } from './rewind/review.ts';
import { steering } from './rewind/steer.ts';
import { type Writers, writersOf } from './rewind/writers.ts';

/** The thread goes after this long with nothing to do and no point to close: an idle Faber holds none. */
const IDLE = 5 * 60_000;
/** The most a message waits for the closing of the turn before it, which reads for as long at most. */
const SEAL_WAIT = 10_000;
const CHECKS_AGAIN = 5_000;
/** How long a closing Faber waits for a restore under way. What a cut leaves is finished at the next start. */
const CLOSING = 5_000;

const wordsOf = (error: unknown): string => (error instanceof Fail ? error.key : error instanceof Error ? (error.stack ?? error.message) : 'unknown');

/** The point of a message whose files could not be saved. */
export const unsavedPoint = (messageId: string, turnId: string, at: number): RewindPoint => ({
  id: newId(), messageId, turnId, at, coverage: { saved: 0, skipped: 0, unavailable: true, incomplete: true }, sealed: false, cursor: { entry: null, turn: null },
});
export interface Held {
  readonly roots: readonly string[];
  readonly why: Fail;
}
/** What the commands that restore need of the points and their history. */
export interface Rewinding {
  readonly writers: Writers;
  /** Folders a restore has to itself. */
  readonly admission: Set<string>;
  /** The restore that had this folder is over. */
  leave(folder: string): void;
  /** A restore was left half done and nobody looked at it yet: nothing may start before that. */
  recovering: boolean;
  /** By conversation, the restores that could not be finished: only their folders wait. */
  readonly held: Map<string, Held>;
  /** Why this conversation, or anything else in this folder, waits for a restore to be finished. Null: it does not. */
  waitsFor(conversation: string, folder: string | null): Fail | null;
  history(): Promise<HistoryThread | null>;
  /** The same, trying again after a failure, also what could not be read. Throws `error.rewind.recovery`. */
  reopened(): Promise<HistoryThread>;
  /** Tries the points again that a restore kept from being closed. */
  resume(): void;
}
export const rewinding = (s: Services, open: OpenHistory = openHistory) => {
  /** Baselines being taken, by conversation. */
  const capturing = new Map<string, Promise<void>>();
  /** The last reply of each conversation that asked for a baseline: a turn that starts again keeps its first one. */
  const asked = new Map<string, string>();
  const admission = new Set<string>();
  /** Settles when the next folder is given back. */
  let left = Promise.withResolvers<void>();
  const leave = (folder: string): void => {
    admission.delete(folder);
    left.resolve();
    left = Promise.withResolvers();
  };
  const sealing = new Set<string>();
  /** Folders with a point to close, or a failed one to tidy up after. */
  const unsealed = new Set<string>();
  const deferred = new Set<string>();
  /** Checks and writers in overlapping folders may finish without notifying this conversation. */
  const looking = new Map<string, () => void>();
  const cursors = new Map<string, ScanAsked['cursors'][number]>();
  const steers = steering(s, (id, message, turn) => baseline(id, message, turn, true), (id) => writers.observe(id));
  const writers = writersOf(s, (id) => capturing.has(id) || steers.preparing(id));
  /** A baseline (of the conversation `by`) or a closing (`by` is null) has the history. A baseline never waits behind that of
   * another conversation. It does wait for a closing, since the next message often comes as the last turn ends, and for its own
   * conversation's: after a Stop, the files of the stopped turn may still be read when the next message is there. */
  let busy: { readonly by: string | null; readonly over: PromiseWithResolvers<void> } | undefined;
  let closing = false;
  let thread: Promise<HistoryThread | null> | undefined;
  let leaving: Promise<void> = Promise.resolve();
  let letGo: (() => void) | undefined;
  const state = { recovering: pendingRecovery(s.dataDir) };
  /** Where a restore may be half done, by a record nobody here can read, and the conversations it names. */
  let brokenRoots: readonly string[] = [];
  let brokenFor: readonly string[] = [];
  const unreadable = (): boolean => brokenRoots.length > 0 || brokenFor.length > 0;
  const askBroken = async (now: HistoryThread, how: 'broken' | 'readAgain' | 'putDamagedApart'): Promise<void> => {
    brokenRoots = await now.call(how);
    brokenFor = await now.call('brokenFor');
  };
  const broken = (id: string, folder: string | null): boolean => brokenFor.includes(id) || (folder !== null && brokenRoots.some((root) => overlap(root, folder)));
  const held = new Map<string, Held>();
  /** Conversations that may go although a restore of theirs is not finished: its folder is gone for good. */
  const apart = new Set<string>();
  const waitsFor = (id: string, folder: string | null): Fail | null => {
    if (state.recovering) return new Fail('error.rewind.recovery');
    const over = held.get(id) ?? [...held.values()].find(({ roots }) => folder !== null && roots.some((root) => overlap(root, folder)));
    return over?.why ?? (broken(id, folder) ? new Fail('error.rewind.recovery') : null);
  };
  /** One that is not loaded may work there: nobody can tell yet. */
  const stuck = (id: string): boolean => ((brokenRoots.length > 0 || held.size > 0) && !s.conversations.get(id)) || waitsFor(id, writers.about(id)) !== null;
  /** Finishes what a cut left; known from the start on. */
  let recovery: (() => Promise<void>) | undefined;
  let recoveringNow = false;

  // ---- The thread ----

  const lost = (): void => {
    thread = undefined;
    s.log('the history of changes stopped');
    state.recovering ||= pendingRecovery(s.dataDir);
    // A journal is there, finished or not: only reading it tells, and until then nothing may start.
    if (state.recovering && !closing) void recoverOnce();
  };
  /** By itself, and never again because of a thread that ended meanwhile: after that the person is asked. */
  const recoverOnce = async (): Promise<void> => {
    if (!recovery || recoveringNow) return;
    recoveringNow = true;
    await recovery().catch((error: unknown) => s.log(`a restore that was cut is not finished: ${wordsOf(error)}`));
    recoveringNow = false;
  };
  const start = async (): Promise<HistoryThread> => {
    await leaving;
    const listed = gitNames({ executeWindow: (...args: Parameters<Services['git']['executeWindow']>) => {
      const git = gitOf(s);
      if (!git) throw new Fail('error.rewind.git');
      return git.executeWindow(...args);
    } } as Services['git']);
    // Only the key crosses to the thread, and the log has to tell a git that ran out of time from a disk that failed.
    const names: typeof listed = (asked, withinMs) => {
      const from = performance.now();
      return listed(asked, withinMs).catch((error: unknown) => {
        const why = error instanceof GitError ? error.why : wordsOf(error);
        s.log(`git did not list the files of a project: ${why}, after ${Math.round(performance.now() - from)} of ${Math.round(withinMs)} ms`);
        throw error instanceof Fail ? error : new Fail('error.rewind.git');
      });
    };
    const now = await open({ data: s.dataDir, at: s.clock.now(), names, lost });
    await askBroken(now, 'broken');
    await withoutDamaged(now);
    if (unreadable()) s.log(`a restore's record cannot be read, so its folder waits: ${Math.max(brokenRoots.length, brokenFor.length)}`);
    return now;
  };
  /** A damaged record of a restore, or a finished one of a later Faber, holds its folder only until the conversations there have a
   * note of it on the disk. */
  const withoutDamaged = async (now: HistoryThread): Promise<void> => {
    if (brokenRoots.length === 0) return;
    try {
      const told = await now.call('damagedFor');
      for (const [id, later] of told) {
        const c = await s.conversations.open(id).catch((error: unknown) => {
          if (error instanceof Fail && error.key === 'error.conversationGone') return null;
          throw error;
        });
        if (!c) continue;
        const letGoOf = s.conversations.hold(id);
        try {
          s.conversations.edit(id, 'changes', (record) => void (record.rewindNotice = later ? 'note.rewind.later' : 'note.rewind.damaged'));
          await s.conversations.saved(id);
        } finally {
          letGoOf();
        }
      }
      if (told.length === 0) return;
      await askBroken(now, 'putDamagedApart');
      s.log('the record of a restore says nothing here, so its folder goes on without it');
    } catch (error) {
      s.log(`the record of a restore that says nothing here still holds its folder: ${wordsOf(error)}`);
    }
  };
  /** Null: it cannot be read. It is not tried again by itself. */
  const history = (): Promise<HistoryThread | null> => {
    thread ??= start().catch((error: unknown) => {
      s.log(`the history of changes did not open: ${wordsOf(error)}`);
      state.recovering ||= pendingRecovery(s.dataDir);
      return null;
    });
    void thread.then(rest);
    return thread;
  };
  const reopened = async (): Promise<HistoryThread> => {
    const now = await history();
    if (now && unreadable()) {
      await askBroken(now, 'readAgain');
      await withoutDamaged(now);
    }
    if (now) return now;
    thread = undefined;
    const again = await history();
    if (!again) throw new Fail('error.rewind.recovery');
    return again;
  };
  const rest = (): void => {
    letGo?.();
    letGo = undefined;
    if (closing || !thread || unsealed.size > 0 || state.recovering) return;
    letGo = s.clock.after(IDLE, () => {
      if (busy || admission.size > 0 || unsealed.size > 0 || state.recovering) return rest();
      const going = thread;
      thread = undefined;
      leaving = Promise.resolve(going).then((now) => now?.close()).catch(() => {});
    });
  };

  // ---- What the conversation shows ----

  const show = (conversation: string, message: string): void => s.turns.show(conversation, message, true);
  /** The point goes on the message that asked for the turn. */
  const mark = ({ conversation, reply }: TurnRef, point: RewindPoint | null): void => {
    const messages = s.conversations.get(conversation)?.messages ?? [];
    const question = messages.slice(0, Math.max(0, messages.findLastIndex((m) => m.id === reply))).findLast((m) => m.role === 'user');
    if (!question) return;
    const info = point ?? unsavedPoint(question.id, reply, question.at);
    if (s.conversations.message(conversation, question.id, (m) => void (m.rewind = info))) show(conversation, question.id);
  };
  const publish = async (points: readonly (readonly [string, RewindPoint])[]): Promise<void> => {
    for (const [conversation, { ...info }] of points) {
      if (!info.sealed) info.coverage = { ...info.coverage, unavailable: true, incomplete: true };
      const loaded = s.conversations.get(conversation) !== undefined;
      const c = await s.conversations.open(conversation).catch(() => null);
      const message = c?.messages.find((m) => m.rewind?.id === info.id);
      if (!message) continue;
      const release = s.conversations.hold(conversation);
      try {
        s.conversations.message(conversation, message.id, (m) => void (m.rewind = info));
        show(conversation, message.id);
        if (!loaded) await s.conversations.saved(conversation);
      } catch (error) {
        s.log(`a rewind point was not saved: ${wordsOf(error)}`);
      } finally {
        release();
      }
    }
  };

  // ---- Before the turn ----

  /**
   * The files as they are now, for one message. Null when they could not be saved: a busy or failed history never holds what the
   * person sent. `steered`: a line for a turn under way, which is writing already. Call `over` once the point is noted.
   */
  const baseline = async (id: string, message: string, turn: string, steered: boolean): Promise<{ readonly point: RewindPoint | null; over(): void }> => {
    let mine = false;
    const over = (): void => {
      if (mine) release();
    };
    try {
      const root = await writers.locate(id);
      const certain = !steered && await writers.recheck(root, true);
      const late = Promise.withResolvers<void>();
      const cancel = s.clock.after(SEAL_WAIT, late.resolve);
      const inTheWay = (): Promise<void> | undefined => (busy?.by === null || busy?.by === id ? busy.over.promise : undefined);
      let now: HistoryThread | null;
      let others: ReturnType<Writers['running']> | null;
      let waits = true;
      do {
        for (let other = inTheWay(); other && waits; other = inTheWay()) waits = await Promise.race([other.then(() => true), late.promise.then(() => false)]);
        // Asked for first: opening it may take a while, and everything after must be one step.
        now = !busy && gitOf(s) ? await history() : null;
        others = await writers.located(() => {
          if (busy || !now) return null;
          busy = { by: id, over: Promise.withResolvers() };
          mine = true;
          return writers.running(root, id);
        });
        // Something may have taken the history while it was opened.
      } while (!others && waits && inTheWay());
      cancel();
      const saved = s.conversations.get(id);
      if (!now || !others || !saved) return { point: null, over };
      unsealed.add(root);
      const point = await now.call('capture', { root, conversation: id, rest: bindingsOf(saved), message, turn, at: s.clock.now(), unknownAuthor: !certain || others.length > 0 });
      return { point, over };
    } catch (error) {
      s.log(`the files before a turn were not saved: ${wordsOf(error)}`);
      return { point: null, over };
    }
  };
  /** Only this turn waits for its own baseline. A failed one never keeps the turn from running: it says that nothing can be undone. */
  const take = async (turn: TurnRef, taken: () => void): Promise<void> => {
    const { conversation: id, reply } = turn;
    const messages = s.conversations.get(id)?.messages ?? [];
    const message = messages.slice(0, Math.max(0, messages.findLastIndex((m) => m.id === reply))).findLast((m) => m.role === 'user');
    const { point, over } = await (message ? baseline(id, message.id, reply, false) : { point: null, over: () => {} });
    mark(turn, point);
    taken();
    writers.observe(id);
    over();
  };
  const capture = async (turn: TurnRef): Promise<void> => {
    const { conversation: id, reply } = turn;
    const c = s.conversations.get(id);
    // Going back beside another conversation would take that one's work along: there is no point to go back to.
    if (!c || c.temporary || c.sideOf !== undefined || c.messages.some((m) => m.rewind?.turnId === reply)) return;
    if (asked.get(id) === reply) return capturing.get(id);
    asked.set(id, reply);
    // After a Stop the next turn may be waiting already: the conversation is free only once the last one has its files.
    const work: Promise<void> = take(turn, () => void (capturing.get(id) === work && capturing.delete(id)));
    capturing.set(id, work);
    writers.observe(id);
    return work;
  };

  // ---- Before there is a turn ----

  const prime = async (folder: string, wanted: () => boolean): Promise<string | undefined> => {
    const root = await checked(s, folder).catch(() => undefined);
    if (root === undefined || closing || !gitOf(s) || !wanted()) return undefined;
    const now = await history();
    // Anyone's baseline or closing goes first, and nothing is read while a restore is not finished.
    if (!now || busy || closing || state.recovering || admission.size > 0 || !wanted()) return undefined;
    // As a closing has it: a baseline asked for meanwhile waits, much less than the time it has (`PRIME_MS`).
    busy = { by: null, over: Promise.withResolvers() };
    await now.call('prime', root).catch((error: unknown) => s.log(`a new copy was not read ahead: ${wordsOf(error)}`));
    release();
    return root;
  };
  const unprime = (root: string): void => {
    // A history that closed since has forgotten it, and cleans up as it opens.
    void thread?.then((now) => now?.call('unprime', root)).catch((error: unknown) => s.log(`what was read ahead of a copy stays: ${wordsOf(error)}`));
  };

  // ---- Once nothing writes ----

  const release = (): void => {
    const was = busy;
    busy = undefined;
    for (const id of writers.deleted.keys()) settle(id);
    const again = [...deferred];
    deferred.clear();
    for (const id of again) seal(id);
    rest();
    was?.over.resolve();
  };
  /** The writers of a deleted conversation ended: the others of its folder can go on. */
  const settle = (id: string): void => {
    if (!writers.deleted.has(id) || writers.active(id)) return;
    writers.deleted.delete(id);
    writers.forget(id);
    for (const c of s.conversations.loaded()) seal(c.id);
  };
  const again = (id: string, root: string, retry = false): void => {
    const checks = writers.checking(root);
    if (closing || looking.has(root) || (!retry && (!checks || checks.unknown))) return;
    looking.set(root, s.clock.after(CHECKS_AGAIN, () => {
      looking.delete(root);
      seal(id);
    }));
  };
  const close = async (id: string): Promise<void> => {
    const c = s.conversations.get(id);
    if (closing || unsealed.size === 0 || !c || c.temporary) return;
    const root = await writers.locate(id).catch(() => null);
    if (closing || root === null || !unsealed.has(root)) return;
    const blocked = (): boolean => [...admission].some((folder) => overlap(folder, root)) || writers.running(root).length > 0;
    const before = await writers.located(() => {
      if (closing || blocked() || sealing.has(root) || !gitOf(s)) return null;
      if (busy) {
        deferred.add(id);
        return null;
      }
      busy = { by: null, over: Promise.withResolvers() };
      sealing.add(root);
      return writers.revision(root);
    });
    if (before === null) return again(id, root, writers.running(root).some((run) =>
      run.conversationId !== '' && run.conversationId !== id && writers.place(run.conversationId) !== root,
    ));
    try {
      const now = await history();
      if (!now) return void unsealed.delete(root);
      const used = [...cursors];
      const scanned = await now.call('scan', { root, at: s.clock.now(), writers: writers.seen(), cursors: used.map(([, cursor]) => cursor) });
      if (scanned.failed !== undefined) {
        s.log(`what the turns left could not be read: ${scanned.failed}`);
        return await publish(scanned.open);
      }
      if (!scanned.ready) return void unsealed.delete(root);
      if (closing || !(await writers.recheck(root))) return again(id, root, true);
      // What was read is true only if nothing began since. It is said in the same step in which it is looked at.
      const publishing = await writers.located(() => (closing || writers.revision(root) !== before || blocked() ? null : now.call('publish', s.clock.now())));
      if (!publishing) return void deferred.add(id);
      const { points, failed } = await publishing;
      if (failed !== undefined) s.log(`what the turns left was not saved: ${failed}`);
      unsealed.delete(root);
      for (const [key] of used) cursors.delete(key);
      for (const [conversation] of points) writers.settled(conversation);
      await publish(points);
    } catch (error) {
      s.log(`a rewind point was not closed: ${wordsOf(error)}`);
    } finally {
      sealing.delete(root);
      release();
    }
  };
  const seal = (id: string): void => {
    if (writers.deleted.has(id)) return settle(id);
    if (unsealed.size > 0) void close(id).catch((error: unknown) => s.log(`a rewind point was not closed: ${wordsOf(error)}`));
  };

  /** A restore has the folder of this conversation. */
  const admitted = (id: string): boolean => {
    if (admission.size === 0 || !s.conversations.get(id)) return false;
    const folder = writers.place(id);
    // Where it works was not looked at yet: it waits, since a restore never takes long.
    return folder === undefined || (folder !== null && [...admission].some((other) => overlap(other, folder)));
  };
  const port: Changes = {
    ...answerReads(s, history),
    steer: steers.steer,
    steered: steers.steered,
    forgetSteer: steers.forgetSteer,
    capture,
    ready() {
      if (!closing && gitOf(s)) void history();
    },
    prime,
    unprime,
    seal(id) {
      writers.observe(id);
      seal(id);
    },
    blocked: (id) => stuck(id) || admitted(id),
    async mayRemove(id) {
      const under = (): boolean => capturing.has(id) || admitted(id);
      let lost = false;
      let why: Fail | null = null;
      // A restore can begin while the history answers, and what was asked before it says nothing any more.
      do {
        while (under()) await (capturing.get(id) ?? left.promise);
        const now = historyThere(s.dataDir) ? await history() : null;
        const unread = now ? broken(id, brokenRoots.length > 0 ? await writers.locate(id).catch(() => writers.about(id)) : null) : state.recovering;
        const unfinished = !unread && now !== null && (await now.call('pending', id));
        lost = unfinished && (await now.call('lostFolder', id));
        why = unread || (unfinished && !lost) ? new Fail('error.rewind.deleteRecovery') : null;
      } while (under());
      if (why) throw why;
      if (lost) apart.add(id);
    },
    writers(conversation, sid, active, unknown, recheck, folder, onlyServers) {
      writers.reported(conversation, sid, active, unknown, recheck, folder, onlyServers);
      seal(conversation);
    },
    writing: writers.writing,
    notice(id) {
      const summary = s.conversations.get(id)?.rewindSummary;
      if (summary === undefined) return null;
      s.conversations.edit(id, 'changes', (c) => delete c.rewindSummary);
      return summary;
    },
    cursor({ conversation, reply }, cursor, own) {
      const key = `${reply} ${conversation}`;
      if (!cursors.has(key)) cursors.set(key, { conversation, turn: reply, cursor, thread: own });
    },
    sealingIn: (folder) => [...sealing].some((root) => overlap(root, folder)),
  };

  s.news.on('sessionStarted', ({ conversation, sid }) => writers.started(conversation, sid));
  s.news.on('sessionEnded', ({ conversation, sid }) => {
    writers.letGo(conversation, sid);
    seal(conversation);
  });
  s.news.on('writersGone', ({ conversation, sid }) => {
    writers.ended(conversation, sid);
    seal(conversation);
  });
  s.news.on('turnStarted', ({ conversation, reply }) => {
    writers.observe(conversation);
    const notice = s.conversations.get(conversation)?.rewindNotice;
    if (notice === undefined) return;
    s.conversations.edit(conversation, 'changes', (c) => delete c.rewindNotice);
    s.conversations.message(conversation, reply, (m) => void (m.note = notice));
  });
  s.news.on('work', ({ conversation }) => {
    writers.observe(conversation);
    if (!writers.active(conversation)) seal(conversation);
  });
  s.news.on('gone', ({ conversation, removed }) => {
    asked.delete(conversation);
    steers.gone(conversation);
    if (!removed) return writers.forget(conversation);
    held.delete(conversation);
    // One that fails here is found again at the next start.
    if (apart.delete(conversation)) void history().then((now) => now?.call('setApart', conversation)).catch((error: unknown) => s.log(`a restore was not set apart: ${wordsOf(error)}`));
    writers.remove(conversation);
    queueMicrotask(() => settle(conversation));
  });

  return {
    port,
    rewinding: {
      writers, admission, leave, held, waitsFor, history, reopened,
      get recovering() {
        return state.recovering;
      },
      set recovering(on: boolean) {
        state.recovering = on;
      },
      resume(): void {
        for (const c of s.conversations.loaded()) seal(c.id);
      },
    } satisfies Rewinding,
    /** `recover`: finishes what a cut left. It runs before any turn, queue or watch goes on. */
    async start(recover: () => Promise<void>): Promise<void> {
      recovery = recover;
      if (state.recovering) return recoverOnce();
      // What is too old goes at every start, and nobody waits for it.
      if (historyThere(s.dataDir)) void history();
    },
    async stop(): Promise<void> {
      closing = true;
      letGo?.();
      for (const cancel of looking.values()) cancel();
      looking.clear();
      const late = Promise.withResolvers<void>();
      const cancel = s.clock.after(CLOSING, late.resolve);
      await Promise.race([Promise.allSettled([leaving, thread?.then((now) => now?.close())]), late.promise]);
      cancel();
    },
  };
};
