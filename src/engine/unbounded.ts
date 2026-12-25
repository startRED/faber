// The ledger's count of answers whose cost is not known yet. It is on the disk while the answer runs, so a Faber that died in
// the middle knows at its next start that something was spent.
import type { Services } from '../contract/ports.ts';
import { finishUnbounded, startUnbounded } from '../store/project_budget.ts';
import type { Vendor } from '../shared/model.ts';
import type { Accounts } from './routing/books.ts';

interface Running {
  readonly vendor: Vendor;
  /** The reply's own start, in milliseconds: `spent` names the answer by it. */
  readonly at: number;
}
export interface Unbounded {
  /** An answer of the conversation's own session was paid for: it is not in flight any more. */
  settled(vendor: Vendor, at: number): void;
  /** An answer is paid for from now on: a turn began, or goes on after a rest. */
  begin(conversation: string, reply: string, vendor: Vendor): void;
}

export const unbounded = (s: Services, accounts: Accounts, spent: (vendor: Vendor, at: number, model: string) => void): Unbounded => {
  const running = new Map<string, Running>();
  const finish = (vendor: Vendor): void => accounts.closeOnDamage(() => finishUnbounded(accounts.ledger(), vendor));
  const settled = (vendor: Vendor, at: number): void => {
    const mine = [...running].filter(([, r]) => r.vendor === vendor);
    // A message added to the turn starts a new reply: then the oldest answer of this vendor is the one.
    const [id] = mine.find(([, r]) => r.at === at) ?? mine[0] ?? [];
    if (id === undefined) return;
    running.delete(id);
    finish(vendor);
  };
  /** The turn is over and nobody said what it cost: it counts as an answer of unknown cost. */
  const lost = (id: string): void => {
    const was = running.get(id);
    if (!was) return;
    const reply = s.conversations.get(id)?.messages.findLast((m) => m.role === 'assistant' && m.vendor === was.vendor);
    spent(was.vendor, was.at, reply?.model ?? '');
  };
  const begin = (conversation: string, reply: string, vendor: Vendor): void => {
    lost(conversation);
    const at = s.conversations.get(conversation)?.messages.findLast((m) => m.id === reply)?.at ?? s.clock.now();
    running.set(conversation, { vendor, at });
    accounts.closeOnDamage(() => startUnbounded(accounts.ledger(), vendor, accounts.now()));
    accounts.save(true);
  };
  s.news.on('turnStarted', ({ conversation, reply, vendor }) => begin(conversation, reply, vendor));
  s.news.on('turnEnded', ({ conversation }) => lost(conversation));
  s.news.on('gone', ({ conversation }) => lost(conversation));
  return { settled, begin };
};
