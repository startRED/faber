// A reply Faber was closed under: loading the conversation marks it, the screen says so under it, and "Continue" sends one
// turn Faber writes by itself, never the person's message again.
import { command } from '../core/nudge.ts';
import type { Services } from '../contract/ports.ts';
import type { Read } from '../contract/state.ts';
import { Fail } from '../shared/failure.ts';
import type { Message } from '../shared/model.ts';
import { cutWhileResumingWait, needsSend } from './wait/rules.ts';
import type { Tools } from './waits/tools.ts';

/** At most this many for each conversation in `CONTINUES_MS`, so a Faber that keeps closing cannot loop the agent. */
export const CONTINUES = 3;
export const CONTINUES_MS = 5 * 60_000;
/** Seconds before a leader that was cut off goes on, so the accounts are read first. */
export const LEADER_WAIT = 20;
export const CONTINUE_CLOSED = 'Faber was closed while your last answer was running, which cut it short. Before you go on, look at the files and the work as they are now: some steps may have finished and others not. Then continue from where you stopped; do not start over.';

const inBackground = (input: unknown): boolean => typeof input === 'object' && input !== null && (input as { run_in_background?: unknown }).run_in_background === true;
/**
 * The background commands that went with Faber: the agent starts again only those it still needs. A call that was refused,
 * failed or was cut before it reported is not known to have run, and is not named.
 */
export const vanished = (reply: Readonly<Message>): string => {
  const lost = (reply.tools ?? [])
    .filter((t) => t.parent === undefined && !t.declined && !t.interrupted && t.ok !== false && inBackground(t.input))
    .flatMap((t) => command(t) ?? [])
    .map((line) => [...line.split(/\s+/).filter((word) => word !== '').join(' ')].slice(0, 100).join(''))
    .slice(0, 5);
  return lost.length === 0 ? '' : ` These background commands ended with Faber: ${lost.join('; ')}. Start again only the ones you still need.`;
};

export const closedReplies = (s: Services, t: Tools) => {
  const times = new Map<string, readonly number[]>();
  /** Sent, and not begun yet: a second click finds the same last reply. */
  const going = new Set<string>();
  const recent = (id: string): readonly number[] => (times.get(id) ?? []).filter((at) => s.clock.now() - at < CONTINUES_MS);
  const spent = (id: string): boolean => recent(id).length >= CONTINUES;
  const count = (id: string): void => void times.set(id, [...recent(id), s.clock.now()]);

  /** Refused once that reply is no longer the last one, while the turn would only wait in the queue, and past the cap. */
  const go = async (id: string, turn: string): Promise<void> => {
    const c = await s.conversations.open(id);
    const last = c.messages.at(-1);
    const waits = c.stopped || c.compacting || (c.queued?.some((q) => !q.held && !needsSend(q)) ?? false);
    if (last?.id !== turn || !last.closed || waits || going.has(id) || s.turns.current(id)) throw new Fail('error.closed.stale');
    if (spent(id)) throw new Fail('error.closed.tooMany');
    const before = recent(id);
    count(id);
    going.add(id);
    try {
      await t.send(id, `${CONTINUE_CLOSED}${vanished(last)}`, { why: 'wake.closed' });
    } catch (e) {
      times.set(id, before);
      throw e;
    } finally {
      going.delete(id);
    }
    t.settled(id);
  };
  /**
   * A leader the close cut off goes on by itself when nothing else will wake it: its members all finished, or none ran. One
   * whose turn was already a pick-up after a close waits for the person, since the cap lives in memory and a Faber that
   * keeps crashing would send one at every start.
   */
  const leader = async (id: string, members: readonly string[], resumeQueued: (id: string) => Promise<boolean | null>): Promise<void> => {
    if (s.store.settings.now().resumeInterrupted === false) return;
    const wakes = (c: Read | undefined): boolean => c !== undefined && (s.turns.current(c.id) !== undefined || c.pendingParentReport === true || c.keepGoing !== undefined || (c.queued?.some((q) => !q.held) ?? false));
    const c = await s.conversations.open(id);
    if (c.waitingOn || members.some((m) => wakes(s.conversations.get(m)))) return;
    const last = c.messages.at(-1);
    const again = ['wake.closed', 'wake.updated'].includes(c.messages.at(-2)?.wake?.why ?? '');
    if (!last?.closed || again || cutWhileResumingWait(c) || c.keepGoing || c.archivedAt !== undefined) return;
    if ((await resumeQueued(id)) !== null) return t.settled(id);
    await go(id, last.id).catch(() => {});
  };
  return { go, leader, spent, count, forget: (id: string): void => void times.delete(id) };
};
export type ClosedReplies = ReturnType<typeof closedReplies>;
