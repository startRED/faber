// Credits and pay per use are the person's money: a turn that began to spend them without the person's word ends at once.
import type { Services } from '../../contract/ports.ts';
import type { TurnRef } from '../../contract/state.ts';
import { exhausted } from '../../core/budget.ts';
import type { Vendor } from '../../shared/model.ts';
import { personsMessage } from '../computer.ts';
import type { Accounts } from './books.ts';

/**
 * The person chose this model for this request themselves. Faber's own requests, the brief an agent began the conversation
 * with, and a pick of Auto's never count; a message that joined such a turn does not make it theirs.
 */
export const byHand = (s: Services, { conversation, reply }: Pick<TurnRef, 'conversation' | 'reply'>): boolean => {
  const c = s.conversations.get(conversation);
  const at = c?.messages.findIndex((m) => m.id === reply) ?? -1;
  if (!c || c.messages[at]?.reason !== 'reason.chosen' || personsMessage(c, reply) === undefined) return false;
  const before = c.messages[at - 2];
  return !c.messages[at - 1]?.joins || before === undefined || byHand(s, { conversation, reply: before.id });
};

// contract-request: `EngineNews.quota.spent`.
/** The news `quota`. `spent`: paid credit of this account went away since it last said how much is left. */
export interface QuotaNews {
  readonly vendor: Vendor;
  readonly spent?: boolean;
}
export interface PaidStop {
  /** `spent`: the CLI said that credit went away. */
  (vendor: Vendor, spent: boolean): void;
}
export interface Consent {
  /** The person said yes to paid credits for this turn. */
  approved(turn: TurnRef, vendor: Vendor): boolean;
  /** They picked its model themselves. */
  chosen(turn: TurnRef): boolean;
  /** It goes on elsewhere, or later: nothing is left to end here. */
  goOn(turn: TurnRef): boolean;
}
export const paidStop = (s: Services, accounts: Accounts, { approved, chosen, goOn }: Consent): PaidStop => (vendor, spent) => {
  const { saved, live } = accounts.account(vendor);
  const paid = spent || live.overageActive || ((saved.paid_fallback ?? true) && exhausted(accounts.snap(vendor), accounts.now()));
  const billing = accounts.billing(vendor);
  const [unknown, billed] = [billing === 'unknown', billing === 'usageBilled'];
  if (!paid && !unknown && !billed) return;
  const turns = [...s.conversations.loaded()].flatMap(({ id }) => {
    const turn = s.turns.current(id);
    const live = s.sessions.live(id);
    if (!turn || !turn.sid || live?.sid !== turn.sid || live.vendor !== vendor) return [];
    const mine = chosen(turn);
    const stops = (!mine && (unknown || billed)) || (paid && !approved(turn, vendor) && !(mine && billed));
    return stops ? [turn] : [];
  });
  if (paid && turns.length > 0) live.reach = { out: null };
  const why = unknown ? 'error.billingUnknown' : billed ? 'error.billedPerUse' : 'error.quotaOut';
  for (const turn of turns) {
    const { conversation, reply, sid } = turn;
    try {
      s.helpers.stop(conversation);
    } catch (e) {
      s.log(`helpers were not stopped with their turn: ${e instanceof Error ? e.message : 'unknown'}`);
    }
    if (why === 'error.quotaOut' && goOn(turn)) continue;
    s.turns.heard(conversation, sid, { type: 'reason', key: why });
    s.sessions.retire(conversation, true);
    s.turns.heard(conversation, sid, { type: 'done', ok: false, reason: 'interrupted', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: true });
    s.log(`a turn stopped before it spent money nobody approved (${vendor}, ${reply})`);
  }
};
