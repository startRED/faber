// A saved wait: an agent said what it waits for, and Faber returns it once, on a report, on its pull request, or when the
// wait's time comes. One finite return for each declared wait: its message carries the wait's own id, so a restart, a retry
// or a second check never sends it twice. The return is reserved on the disk before it is sent: a crash in between leaves a
// problem the person can see, never a second paid attempt.
import { stateOf } from '../core/conversation_state.ts';
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import type { WaitCheck } from '../shared/engine.ts';
import { Fail } from '../shared/failure.ts';
import type { WaitingOn } from '../shared/model.ts';
import { DELIVERY_UNKNOWN } from './silence.ts';
import { hasOpenPermission, hasReceipt, heldAfter, needsSend, permissionHoldsReturn, receiptOf } from './wait/rules.ts';
import type { Others } from './waits/others.ts';
import type { Room } from './waits/room.ts';
import type { Tools } from './waits/tools.ts';

const STATE_CHECK = 'Check the actual state of the work you were waiting for, including any background command or helper interrupted by restart. Continue if possible; otherwise state the concrete blocker and who must act.';
/** Milliseconds until the state is looked at again while what it waits for still works. */
export const LOOK_AGAIN = 300_000;
const SAVE_RETRY = 15_000;
const MAX_NOTE = 200;
const STOPPED = 'reason.wait.stopped';
const ARCHIVED = 'reason.wait.archived';
const CAP = 'reason.goal.cap';
/** A refusal made before anything was sent: new evidence about the account opens it again. */
const admission = (problem: string | undefined): boolean => problem === 'error.noSubscription' || problem === 'reason.budget.other';
const storage = (key: string | undefined): boolean => key === 'error.chat.saveFailed' || key === 'error.chat.saveFull';

type Saved = WaitingOn & { readonly since: number; readonly until: number };
interface Timer {
  readonly since: number;
  readonly until: number;
  readonly at: number;
  /** It waits to write the disk again, not for the wait itself. */
  readonly saving: boolean;
  readonly cancel: () => void;
}

export const savedWaits = (s: Services, t: Tools, room: Room, others: Others, waitsForCommand: (id: string) => boolean) => {
  const timers = new Map<string, Timer>();
  /** What touches one wait runs one at a time: each step saves, and the next one reads what it left. */
  const lines = new Map<string, Promise<unknown>>();
  const inLine = <T>(id: string, work: () => Promise<T>): Promise<T> => {
    const mine = (lines.get(id) ?? Promise.resolve()).then(work, work);
    const end = mine.then(() => {}, () => {}).then(() => void (lines.get(id) === end && lines.delete(id)));
    lines.set(id, end);
    return mine;
  };

  const get = (id: string): Read | undefined => s.conversations.get(id);
  const waitOf = (id: string): Saved | undefined => {
    const w = get(id)?.waitingOn;
    if (!w) return undefined;
    const since = w.since ?? 0;
    return { ...w, since, until: w.until ?? since + LOOK_AGAIN };
  };
  const same = (a: Pick<WaitingOn, 'since' | 'until'> | undefined, b: Pick<WaitingOn, 'since' | 'until'>): boolean => a?.since === b.since && a?.until === b.until;
  const set = (id: string, wait: WaitingOn | undefined): void => {
    s.conversations.edit(id, 'waits', (c) => {
      if (wait) c.waitingOn = wait;
      else delete c.waitingOn;
    });
  };
  const listed = (id: string): void => {
    s.news.say('listed', { conversation: id });
    s.news.say('work', { conversation: id });
  };
  const active = (id: string): boolean => {
    const c = get(id);
    return !t.closing() && c !== undefined && !c.stopped && c.archivedAt === undefined;
  };
  const cancel = (id: string): void => {
    timers.get(id)?.cancel();
    timers.delete(id);
  };
  /** The timer of this same wait that waits to save again. */
  const retryAt = (id: string, wait: Saved): number | undefined => {
    const timer = timers.get(id);
    return timer?.saving && same(timer, wait) ? timer.at : undefined;
  };
  const schedule = (id: string, at: number, saving: boolean, then: () => Promise<void>): void => {
    const wait = waitOf(id);
    if (!wait || t.closing()) return;
    cancel(id);
    const { since, until, problem } = wait;
    const stop = t.later((at - s.clock.now()) / 1000, () =>
      inLine(id, async () => {
        if (timers.get(id) !== timer) return;
        timers.delete(id);
        const now = waitOf(id);
        if (active(id) && now && same(now, wait) && now.problem === problem) await then();
      }),
    );
    const timer: Timer = { since, until, at, saving, cancel: stop };
    timers.set(id, timer);
  };
  const arm = (id: string): void => {
    const wait = waitOf(id);
    if (!wait || wait.problem !== undefined) return;
    const timer = timers.get(id);
    if (timer && !timer.saving && same(timer, wait)) return;
    schedule(id, wait.until, false, () => deadline(id, wait.until, 'The saved wait deadline has arrived.', true));
  };
  /** The disk refused: the wait stands as it was. One more try comes soon; after that the row says why. */
  const saveFailed = (id: string, wait: WaitingOn, error: string, again?: () => Promise<void>): void => {
    if (!get(id)) return;
    const retry = active(id) ? again : undefined;
    let kept = wait;
    if (!retry) kept = active(id) && storage(error) ? { ...wait, problem: error, storageBlocked: true } : { ...wait, problem: wait.problem ?? error };
    set(id, kept);
    if (retry) schedule(id, s.clock.now() + SAVE_RETRY, true, retry);
    // A disk that takes files again opens it, with nothing sent before.
    else if (kept.storageBlocked) schedule(id, s.clock.now() + LOOK_AGAIN, true, () => restoreNow(id, true));
    listed(id);
  };
  const saved = async (id: string): Promise<string | undefined> =>
    s.conversations.saved(id).then(() => undefined, (e: unknown) => (e instanceof Fail ? e.key : 'error.chat.saveFailed'));

  // ---- The return ----

  /** Still at work, so it will report: nothing is gained by asking the agent that waits for it. */
  const willReport = (child: string): boolean => {
    const c = get(child);
    if (!c || c.waitingOn?.problem !== undefined) return false;
    if (c.messages.findLast((m) => m.role === 'assistant')?.permissions?.length) return false;
    const state = waitsForCommand(child) ? 'working' : stateOf(s.turns.current(child) !== undefined, c as Parameters<typeof stateOf>[1]);
    return state === 'working' || (state === 'waiting' && c.waitingOn !== undefined);
  };
  const defer = async (id: string, until: number, again?: () => Promise<void>): Promise<void> => {
    const before = waitOf(id);
    if (!before) return;
    const { problem: _, ...wait } = before;
    set(id, { ...wait, until: Math.max(until, s.clock.now()) + LOOK_AGAIN });
    const error = await saved(id);
    if (error !== undefined) return saveFailed(id, before, error, again);
    arm(id);
    listed(id);
  };
  const deadline = async (id: string, until: number, cause: string, retry: boolean): Promise<void> => {
    const [c, wait] = [get(id), waitOf(id)];
    if (!c || !wait) return;
    const children = wait.ids ?? [];
    const works = children.length > 0 ? children.every(willReport) : s.helpers.running(id).length > 0;
    if (works || hasOpenPermission(c)) return defer(id, until, retry ? () => deadline(id, until, cause, false) : undefined);
    return goBack(id, `${cause} ${STATE_CHECK}`, retry);
  };
  const blockerOf = (id: string, c: Read): string | undefined => {
    if (c.stopped) return STOPPED;
    if (c.archivedAt !== undefined) return ARCHIVED;
    return t.goalOut(id) ? CAP : (room.spendBlocker(id) ?? undefined);
  };
  /** One that was refused stays visible and saved, rather than trying a paid turn again and again. */
  const goBack = async (id: string, cause: string, retry: boolean): Promise<void> => {
    if (t.closing()) return;
    const c = await s.conversations.open(id).catch(() => undefined);
    const wait = waitOf(id);
    if (!c || !wait) return;
    const receipt = receiptOf(wait);
    const done = (): void => {
      set(id, undefined);
      cancel(id);
      listed(id);
    };
    if (hasReceipt(c, receipt)) return done();
    const { problem } = wait;
    if (problem !== undefined && !admission(problem) && problem !== STOPPED && problem !== ARCHIVED && problem !== CAP) return;
    const again = retry ? () => goBack(id, cause, false) : undefined;
    if (!c.stopped && c.archivedAt === undefined && hasOpenPermission(c)) return defer(id, wait.until, again);
    const blocked = blockerOf(id, c);
    const { storageBlocked: _, ...rest } = wait;
    const reserved = { ...rest, problem: blocked ?? 'reason.wait.delivery' };
    set(id, reserved);
    const error = await saved(id);
    if (error !== undefined && blocked === undefined) return saveFailed(id, wait, error, again);
    cancel(id);
    // Stopped, closed, or another wait in its place while it was saved: what stands there now stays.
    const now = waitOf(id);
    if (error !== undefined || blocked !== undefined || !active(id) || !now || !same(now, wait) || now.problem !== reserved.problem) return listed(id);
    const text = `[Faber] ${cause}\nYour saved wait: ${wait.note ?? ''}\nReply in the conversation's language. Do not repeat a wait without new evidence.`;
    const refused = await t.send(id, text, { why: 'wake.wait' }, receipt).then(() => undefined, (e: unknown) => (e instanceof Fail ? e.key : 'error.driverStopped'));
    const after = get(id);
    const left = waitOf(id);
    if (after && left && same(left, wait)) {
      // Behind a running turn it waits in the queue, already saved there: the wait itself is over.
      if (hasReceipt(after, receipt)) return done();
      set(id, { ...left, problem: refused ?? 'reason.wait.delivery' });
    }
    listed(id);
  };

  const restoreNow = async (id: string, retry: boolean): Promise<void> => {
    await s.conversations.open(id);
    const wait = waitOf(id);
    if (!wait) return;
    const recovered = active(id) && wait.storageBlocked === true && storage(wait.problem);
    const { problem, storageBlocked, ...rest } = wait;
    // It also writes the end of a wait saved before waits had one, without moving its clock.
    set(id, recovered ? rest : { ...rest, ...(problem === undefined ? {} : { problem }), ...(storageBlocked === undefined ? {} : { storageBlocked }) });
    const error = await saved(id);
    if (error !== undefined) {
      if (recovered || problem === undefined) saveFailed(id, wait, error, retry ? () => restoreNow(id, false) : undefined);
      return;
    }
    arm(id);
    s.pulls.waitRestored(id);
    if (recovered) listed(id);
  };

  return {
    cancel,
    /** Its deadline is looked at again after a restart, never moved by it. */
    restore: (id: string): Promise<void> => inLine(id, () => restoreNow(id, true)),
    goBack: (id: string, cause: string): Promise<void> => inLine(id, () => goBack(id, cause, true)),
    /** Saves a wait and arms its return. After the person's Stop it is only shown. Throws what the disk said. */
    declare: (id: string, on: { readonly conversations?: readonly string[]; readonly until?: number }, note = ''): Promise<{ readonly until: number; readonly stopped: boolean }> =>
      inLine(id, async () => {
        const c = await s.conversations.open(id);
        const since = s.clock.now();
        const until = on.until !== undefined && on.until > since ? on.until : since + LOOK_AGAIN;
        const stopped = c.stopped ?? false;
        const words = [...note];
        const before = c.waitingOn;
        // What was read of the pull request so far: a later result is news only against it.
        const pr = s.pulls.waitPr(id);
        const wait: Saved = {
          ...(on.conversations?.length ? { ids: [...on.conversations] } : {}),
          note: words.length > MAX_NOTE ? `${words.slice(0, MAX_NOTE - 1).join('')}…` : note,
          since,
          until,
          ...(stopped ? { problem: STOPPED } : {}),
          ...(pr ? { pr } : {}),
        };
        set(id, wait);
        const error = await saved(id);
        if (error !== undefined) {
          if (same(waitOf(id), wait)) set(id, before);
          throw new Fail(error);
        }
        cancel(id);
        arm(id);
        listed(id);
        if (!stopped) s.pulls.waitStarted(id);
        return { until, stopped };
      }),
    /** Only account or quota evidence opens a refusal made before anything was sent. One already reserved never opens. */
    recheck(): void {
      if (t.closing()) return;
      for (const c of [...s.conversations.loaded()]) {
        const { id } = c;
        if (!active(id) || !admission(c.waitingOn?.problem) || t.goalOut(id)) continue;
        const blocked = room.spendBlocker(id);
        if (blocked === null) inLine(id, () => goBack(id, 'New account or quota evidence now permits the saved state check.', true)).catch(t.lost);
        else if (blocked !== c.waitingOn?.problem) {
          set(id, { ...waitOf(id), problem: blocked });
          listed(id);
        }
      }
    },
    /** The local control channel checks a wait it already saw, with no words of its own to send. */
    check: (id: string, since: number, until: number): Promise<WaitCheck> =>
      inLine(id, async (): Promise<WaitCheck> => {
        if (t.closing()) return { state: 'closing' };
        const c = until > since ? await s.conversations.open(id).catch(() => undefined) : undefined;
        if (!c || c.area !== 'project' || c.temporary || c.projectId === undefined || !s.projects.get(c.projectId)) return { state: 'obsolete' };
        const receipt = receiptOf({ since, until });
        if (hasReceipt(c, receipt)) return { state: 'alreadyHandled' };
        const wait = waitOf(id);
        if (!wait || !same(wait, { since, until })) return { state: 'obsolete' };
        const blocked = c.stopped ? STOPPED : c.archivedAt !== undefined ? ARCHIVED : wait.problem;
        if (blocked !== undefined) return { state: 'blocked', reason: blocked };
        if (until > s.clock.now()) return { state: 'tooSoon', until };
        if (hasOpenPermission(c)) return { state: 'decisionPending' };
        const later = retryAt(id, wait);
        if (later !== undefined) return { state: 'deferred', until: later };
        cancel(id);
        await deadline(id, until, 'A local control client requested a check of this overdue saved wait.', true);
        const after = get(id);
        const left = waitOf(id);
        // A receipt saved before the reply started counts, even if the reply later fails.
        if (!after || hasReceipt(after, receipt) || !left) return { state: 'admitted' };
        return left.problem === undefined ? { state: 'deferred', until: retryAt(id, left) ?? left.until } : { state: 'blocked', reason: left.problem };
      }),
    /**
     * A return already in the queue can do the work of the turn that would pick up after a restart. Null when there is none;
     * false when it may not go out, and then everything stays where it is.
     */
    async resumeQueued(id: string): Promise<boolean | null> {
      const c = get(id);
      const last = c?.messages.at(-1);
      if (!c) return null;
      if (c.queued?.some((q) => permissionHoldsReturn(c, q) || (last !== undefined && heldAfter(q) === last.id))) return false;
      const head = c.queued?.find((q) => !q.held && !needsSend(q));
      if (head?.wake?.why !== 'wake.wait') return null;
      const unsure = last?.error === DELIVERY_UNKNOWN || (last?.status === 'stopped' && !last.closed);
      if (!active(id) || c.compacting || head.sending || unsure || t.goalOut(id) || room.spendBlocker(id) !== null) return false;
      others.markResumed(id, head.id, true);
      const sent = await others.sendQueued(id, head.id).then(() => true, () => false);
      if (get(id)?.queued?.some((q) => q.id === head.id)) {
        others.markResumed(id, head.id, false);
        return false;
      }
      return sent;
    },
  };
};
export type SavedWaits = ReturnType<typeof savedWaits>;
