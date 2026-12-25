// The account view for the screen: what a plan says about its quota, and Faber's own money, in fields of their own.
import { elapsed, type Snap, state as stateOf } from '../core/budget.ts';
import { type Account, askForPlan, outside as outsideOf, relearning, shape as shapeOf, spendDays, uncounted } from '../store/ledger.ts';
import { share } from '../core/learn.ts';
import type { Vendor, VendorUsage, WindowUsage } from '../shared/model.ts';

/** Two weeks of readings are enough to know when the person usually works. */
const LEARNED = 336 * 3600;
const WORDS = { spare: 'spare', normal: 'ok', fast: 'fast', tight: 'low' } as const;
const clamp = (share: number): number => Math.min(1, Math.max(0, share));

/** `snap` as the decisions see it, and `out` when Auto may not use this account now. Times in Unix seconds. */
export const usageOf = (vendor: Vendor, account: Account, snap: Snap, out: boolean, now: number, offset: number): VendorUsage => {
  const { saved: v, live } = account;
  const day = Math.floor((now + offset) / 86_400);
  const shape = shapeOf(account);
  const outside = outsideOf(account, now);
  const windows = snap.windows.map(([name, w]): WindowUsage => {
    const gone = elapsed(shape, w.resetsAt - w.length, now, w.resetsAt, offset);
    return {
      name,
      // The reading as it was; the floor of the work not counted yet stands beside it.
      used: v.readings[name]?.used ?? w.used,
      elapsed: gone,
      expected: w.length > 0 ? clamp((now - (w.resetsAt - w.length)) / w.length) : gone,
      resetsAt: w.resetsAt,
      readAt: w.readAt,
      uncounted: uncounted(account, name, now),
    };
  });
  const unknown = snap.billing === 'unknown';
  return {
    vendor,
    plan: v.typed_plan ?? v.plan,
    state: unknown ? 'unknown' : out ? 'out' : windows.length === 0 ? 'unknown' : WORDS[stateOf(snap, shape, offset, now)],
    learning: v.learned.covered < LEARNED,
    relearning: relearning(account, now),
    outsideShare: share(outside),
    foreignUse: outside.foreign,
    overageOn: live.overageActive || v.paid_fallback === true,
    paidPossible: v.paid_fallback ?? true,
    billedPerUse: snap.billing === 'usageBilled',
    billingUnknown: unknown,
    askForPlan: snap.billing === 'subscription' && askForPlan(account),
    ownSpendUsd: v.own_spend[day] ?? 0,
    spendDays: spendDays(account, day),
    unmetered: v.unmetered[day] ?? 0,
    counting: snap.counting,
    windows,
  };
};
