// The rules of the queue, over the list alone: which message goes next, what the person may still change, and where it moves.
import { named } from '../../core/route.ts';
import { pinned, sameModel } from '../../core/router.ts';
import { queueWaits } from '../../core/model.ts';
import { finishedMany } from '../../drivers/sibling.ts';
import type { LiveSession } from '../../contract/ports.ts';
import type { Read } from '../../contract/state.ts';
import { Fail } from '../../shared/failure.ts';
import type { QueuedTurn } from '../../shared/model.ts';
import { hasTakenBack } from '../sessions/level.ts';
import { DELIVERY_UNKNOWN } from '../silence.ts';
import { researchQuestion } from './research.ts';

export const MAX_QUEUED = 10;
export { queueWaits };

/** A return that waits for the person: only they send it on. */
export const needsSend = (q: QueuedTurn): boolean => typeof q.wake?.waitRestart === 'object';
/** The last turn was one Faber began by itself, and an account it may not spend on alone refused it: nothing ran, and it says
 * nothing of what the person wrote, who may spend there. Otherwise than 2.0, which holds their message until they send it. */
export const refusedAlone = (c: Read): boolean => {
  const last = c.messages.at(-1);
  if (last?.status !== 'error' || (last.error !== 'error.billedPerUse' && last.error !== 'error.billingUnknown')) return false;
  return c.messages.findLast((m) => m.role === 'user')?.wake !== undefined;
};
/** What goes out after this reply: the head after a good one, and only Faber's own oldest after one that failed. */
export const nextQueued = (c: Read): number => {
  const last = c.messages.at(-1);
  const queued = c.queued ?? [];
  // None at all: the first message of the conversation was not kept, and this one came right behind it.
  if (!last || last.status === 'done' || refusedAlone(c)) return queued.findIndex((q) => !q.held && !needsSend(q));
  if (last.status === 'error' && !c.keepGoing && last.error !== DELIVERY_UNKNOWN) return queued.findIndex((q) => q.wake !== undefined && !needsSend(q));
  return -1;
};
/**
 * Reports of conversations an agent started that wait one behind the other from `at` become one message: the first takes the
 * others' texts and their ids, so each is still found delivered after a restart. A message of the person between two keeps them
 * apart, and one in `busy` is not touched. The same list when nothing joins.
 */
export const reportsJoined = (queued: readonly QueuedTurn[], at: number, busy: ReadonlySet<string>): readonly QueuedTurn[] => {
  const report = (q: QueuedTurn): boolean => !q.sending && !busy.has(q.id) && q.wake?.why === 'wake.childDone';
  const run = queued.slice(at);
  const until = run.findIndex((q) => !report(q));
  const [first, ...rest] = until < 0 ? run : run.slice(0, until);
  if (!first?.wake || rest.length === 0) return queued;
  const ids = [...(first.wake.ids ?? []), ...rest.flatMap((q) => [q.id, ...(q.wake?.ids ?? [])])];
  const text = finishedMany(first.text, (first.wake.ids?.length ?? 0) > 0, rest.map((q) => q.text));
  return queued.toSpliced(at, rest.length + 1, { ...first, text, wake: { ...first.wake, ids } });
};
/** What joins the running turn without a turn of its own. */
const JOINING: ReadonlySet<string> = new Set(['wake.asked', 'wake.childDone', 'wake.childQuiet', 'wake.recalled']);
/** What agents of one family tell each other: it need not wait for the end of a step's own reply. */
export const coordinates = (q: Pick<QueuedTurn, 'wake'>): boolean => q.wake !== undefined && JOINING.has(q.wake.why);
/** Whether the message at the head may go into the running turn: same vendor, model and effort, or Auto on a turn Auto chose. */
export const joins = (c: Read, q: QueuedTurn, live: LiveSession): boolean => {
  // Its turn may go on for hours with what the person took back.
  if (hasTakenBack(live)) return false;
  // Research runs at a level of its own, so it never joins a turn of another.
  if ((q.wake && !coordinates(q)) || researchQuestion(q.text) !== undefined) return false;
  const { vendor, model, effort } = q.choice;
  if (vendor === 'auto') {
    // One that names another model than the running one waits for its own turn, on that model.
    const other = named(q.text, live.vendor);
    return c.messages.findLast((m) => m.role === 'assistant')?.reason !== 'reason.chosen' && (other === null || (live.model !== undefined && sameModel(other.model, live.model)));
  }
  if (vendor !== live.vendor) return false;
  return (model === undefined || (live.model !== undefined && sameModel(pinned(live.vendor, model), live.model))) && (effort === undefined || effort === live.effort);
};
/** The first message that is not already on its way, held, or told to wait for the end. */
export const firstToJoin = (c: Read): QueuedTurn | undefined => (c.queued ?? []).find((q) => !q.sending && !q.held && !q.after && !needsSend(q));

const changeable = (queued: readonly QueuedTurn[], id: string, own: boolean): QueuedTurn => {
  const found = queued.find((q) => q.id === id && !q.sending && (!own || q.wake === undefined));
  if (!found) throw new Fail('error.queueChanged');
  return found;
};
const replace = (queued: readonly QueuedTurn[], old: QueuedTurn, next: QueuedTurn): QueuedTurn[] => queued.map((q) => (q === old ? next : q));

export const edited = (queued: readonly QueuedTurn[], id: string, text: string): QueuedTurn[] => {
  const old = changeable(queued, id, false);
  return replace(queued, old, { ...old, text });
};
export const marked = ({ after: _, ...rest }: QueuedTurn, after: boolean): QueuedTurn => (after ? { ...rest, after } : rest);
export const timed = (queued: readonly QueuedTurn[], id: string, after: boolean): QueuedTurn[] => {
  const old = changeable(queued, id, true);
  return replace(queued, old, marked(old, after));
};
/** Faber's own entries and messages on their way keep their places. */
export const moved = (queued: readonly QueuedTurn[], id: string, up: boolean): QueuedTurn[] => {
  const at = queued.indexOf(changeable(queued, id, true));
  const movable = (q: QueuedTurn | undefined): boolean => q !== undefined && !q.sending && q.wake === undefined;
  let other = at;
  do other += up ? -1 : 1;
  while (other >= 0 && other < queued.length && !movable(queued[other]));
  const next = [...queued];
  const [a, b] = [queued[at], queued[other]];
  if (a && b) [next[at], next[other]] = [b, a];
  return next;
};
/** The person chose this one: it goes ahead of the others, behind what is already on its way, and nothing holds it. */
export const first = (queued: readonly QueuedTurn[], id: string): { readonly item: QueuedTurn; readonly rest: QueuedTurn[]; readonly at: number } => {
  const found = queued.find((q) => q.id === id);
  if (!found) throw new Fail('error.messageGone');
  const { held: _held, after: _after, ...item } = found;
  if (needsSend(item) && item.wake) {
    const { waitRestart: _hold, ...wake } = item.wake;
    item.wake = wake;
  }
  const rest = queued.filter((q) => q !== found);
  return { item, rest, at: rest.findLastIndex((q) => q.sending) + 1 };
};
