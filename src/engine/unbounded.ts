// The ledger's count of answers whose cost is not known yet. It is on the disk while the answer runs, so a Faber that died in
// the middle knows at its next start that something was spent.
import type { Services } from '../contract/ports.ts';
import { finishUnbounded, startUnbounded } from '../store/project_budget.ts';
import type { Vendor } from '../shared/model.ts';
import type { Accounts } from './routing/books.ts';

interface Running {
  readonly vendor: Vendor;
  readonly at: number;
}
export interface Unbounded {
  /**
   * An answer of the conversation's own session was paid for: it is not in flight any more. One that was never in flight, as a
   * turn its CLI began by itself and Faber stopped, takes no other's place. Gives when it began: a reply that waited for its
   * quota, or was sent again, is older than what was paid.
   */
  settled(vendor: Vendor, conversation: string): number | undefined;
  /** A question beside the conversations' own answers is paid for from now on: a title, a route, a helper. */
  asking(vendor: Vendor): void;
  /** One of those was paid. */
  answered(vendor: Vendor): void;
  /** An answer is paid for from now on: a turn began, or goes on after a rest. */
  begin(conversation: string, vendor: Vendor): void;
}

export const unbounded = (s: Services, accounts: Accounts, spent: (vendor: Vendor, at: number, model: string, conversation: string) => void): Unbounded => {
  const running = new Map<string, Running>();
  const beside = new Map<Vendor, number>();
  const start = (vendor: Vendor): void => {
    accounts.closeOnDamage(() => startUnbounded(accounts.ledger(), vendor, accounts.now()));
    accounts.save(true);
  };
  const finish = (vendor: Vendor): void => accounts.closeOnDamage(() => finishUnbounded(accounts.ledger(), vendor));
  const settled = (vendor: Vendor, conversation: string): number | undefined => {
    const was = running.get(conversation);
    if (was?.vendor !== vendor) return undefined;
    running.delete(conversation);
    finish(vendor);
    return was.at;
  };
  /** The turn is over and nobody said what it cost: it counts as an answer of unknown cost. */
  const lost = (id: string): void => {
    const was = running.get(id);
    if (!was) return;
    const reply = s.conversations.get(id)?.messages.findLast((m) => m.role === 'assistant' && m.vendor === was.vendor);
    spent(was.vendor, was.at, reply?.model ?? '', id);
  };
  const begin = (conversation: string, vendor: Vendor): void => {
    lost(conversation);
    running.set(conversation, { vendor, at: s.clock.now() });
    start(vendor);
  };
  const asking = (vendor: Vendor): void => {
    beside.set(vendor, (beside.get(vendor) ?? 0) + 1);
    start(vendor);
  };
  const answered = (vendor: Vendor): void => {
    const count = beside.get(vendor) ?? 0;
    if (count === 0) return;
    beside.set(vendor, count - 1);
    finish(vendor);
  };
  s.news.on('turnStarted', ({ conversation, vendor }) => begin(conversation, vendor));
  s.news.on('turnEnded', ({ conversation }) => lost(conversation));
  s.news.on('gone', ({ conversation }) => lost(conversation));
  return { settled, begin, asking, answered };
};
