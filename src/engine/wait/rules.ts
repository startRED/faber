// What a saved wait says by itself: whether its return may still go out, and whether it already did.
import type { Read } from '../../contract/state.ts';
import type { QueuedTurn } from '../../shared/model.ts';

/** The id of the message that returns from this wait: the same wait never returns twice. */
export const receiptOf = ({ since, until }: { readonly since: number; readonly until: number }): string => `wait-${since}-${until}`;
export const hasReceipt = (c: Read, receipt: string): boolean => (c.queued ?? []).some((q) => q.id === receipt) || c.messages.some((m) => m.id === receipt);
export const hasOpenPermission = (c: Read): boolean => (c.messages.at(-1)?.permissions?.length ?? 0) > 0;
/** The reply after which only the person sends this return on. */
export const heldAfter = (q: QueuedTurn): string | undefined => (typeof q.wake?.waitRestart === 'object' ? q.wake.waitRestart.needsSend.after : undefined);
export const needsSend = (q: QueuedTurn): boolean => heldAfter(q) !== undefined;
/** What these waits bring goes out only when the person sends it: Faber closed, or they stopped, after this reply. */
export const holdReturns = (queued: readonly QueuedTurn[], after: string): QueuedTurn[] =>
  queued.map((q) => (q.wake?.why === 'wake.wait' ? { ...q, wake: { ...q.wake, waitRestart: { needsSend: { after } } } } : q));
export const permissionHoldsReturn = (c: Read, q: QueuedTurn): boolean => q.wake?.why === 'wake.wait' && hasOpenPermission(c);
/** The reply that a restart cut was already the return from a wait after another one: it is not tried a third time. */
export const cutWhileResumingWait = (c: Read): boolean => c.messages.at(-1)?.closed === true && c.messages.at(-2)?.wake?.waitRestart === 'resumed';
