// What Auto knows of the messages that wait while an answer runs: the verdict that was ready when each was sent, and which of
// them need more than the light model that answers now.
import type { Services } from '../../contract/ports.ts';
import { lighterRead } from '../../core/route.ts';
import type { Pick, QueuedTurn, Vendor } from '../../shared/model.ts';
import type { Auto } from '../auto.ts';
import type { Answer, Guesses } from './guess.ts';
import { profileOf, stronger } from './held.ts';

interface Waiting {
  readonly conversation: string;
  readonly only: Vendor | undefined;
  /** Undefined when no read of it had ended. */
  readonly answer: Answer | null | undefined;
}
/** What the conversation runs on, when a next message may be read against it. */
export type Next = (conversation: string) => Pick | null | undefined;
export interface QueuedReads {
  /** The last message of the queue was just added. A read that ends after this moment says nothing of it. */
  sent(conversation: string): void;
  /** Its verdict, once: null when none was ready. Undefined for a message that never waited. */
  take(message: string, only: Vendor | undefined): Answer | null | undefined;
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

export const queuedReads = (s: Services, auto: Auto, guesses: Guesses, next: Next, light: (conversation: string, vendor: Vendor) => boolean): QueuedReads => {
  const reads = new Map<string, Waiting>();
  const attached = (q: Readonly<QueuedTurn>): number => (q.images?.length ?? 0) + (q.attachments?.length ?? 0);

  const pastLight = (id: string, q: Readonly<QueuedTurn>, held: Pick): boolean => {
    if (q.choice.vendor !== 'auto') return false;
    const waits = reads.get(q.id);
    const read = waits?.only === held.vendor ? waits.answer?.read : undefined;
    if (!read) return lighterRead(q.text, attached(q)) === null;
    const project = s.conversations.get(id)?.area === 'project';
    const current = profileOf(held.vendor, held.model, held.effort);
    const row = auto.table(read.asked, { only: held.vendor, project });
    return row !== null && (current === undefined || stronger(row.profile, current));
  };
  return {
    sent(id) {
      const q = s.conversations.get(id)?.queued?.at(-1);
      const before = q?.choice.vendor === 'auto' ? next(id) : undefined;
      if (!q || before === undefined) return;
      const only = before?.vendor;
      reads.set(q.id, { conversation: id, only, answer: guesses.finished(q.text, attached(q), only) });
      guesses.left(id);
    },
    take(message, only) {
      const waits = reads.get(message);
      reads.delete(message);
      return waits && (waits.only === only ? (waits.answer ?? null) : null);
    },
    newSubject: (message) => reads.get(message)?.answer?.read?.newSubject ?? false,
    apart(id, ours) {
      const held = next(id);
      const now = held && light(id, held.vendor) ? held : undefined;
      const changed: string[] = [];
      let behind = false;
      for (const q of s.conversations.get(id)?.queued ?? []) {
        if (q.wake || q.sending || q.held) continue;
        const was = q.after ?? false;
        const after: boolean = ours.has(q.id) ? now !== undefined && (behind || pastLight(id, q, now)) : was;
        behind ||= after;
        if (after !== was) changed.push(q.id);
      }
      return changed;
    },
    drop: (message) => void reads.delete(message),
    tidy(id) {
      const waits = new Set(s.conversations.get(id)?.queued?.map((q) => q.id));
      for (const [message, read] of reads) if (read.conversation === id && !waits.has(message)) reads.delete(message);
    },
  };
};
