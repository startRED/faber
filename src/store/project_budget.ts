// The count of requests in flight whose cost is not known yet, kept on the shared ledger. No processes or clock.
//
// Older versions kept a mission's grants and spending in the same record. They are left in the file exactly as they were
// written, never read and never dropped.
import { type Codec, DecodeError, def, f64, map, req, struct, u32, u64 } from '../shared/codec/codec.ts';
import { vendor as vendorCodec } from '../shared/codec/model.ts';
import { Fail } from '../shared/failure.ts';
import type { Vendor } from '../shared/model.ts';
import { type Books, type Ledger, of, spend } from './ledger.ts';

const KEY = 'missionBudget';
const SCHEMA = 1;

export interface Budget {
  schema: number;
  /** Requests under way per vendor. */
  unbounded: Partial<Record<Vendor, number>>;
  unboundedAt: Partial<Record<Vendor, number>>;
  lastAt: number;
}
const codec: Codec<Budget> = struct<Budget>(
  { schema: req(u32), unbounded: req(map(u64, vendorCodec)), unboundedAt: def(map(f64, vendorCodec), () => ({})), lastAt: req(f64) },
  { extra: true },
);
const corrupt = (): Fail => new Fail('error.store.corrupt');
type Json = Record<string, unknown>;
/** The ledger keeps a field it does not know as it was read. */
const held = (ledger: Ledger): Json => ledger as unknown as Json;
const object = (value: unknown): Json => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw corrupt();
  return value as Json;
};

/** The record on the ledger, or an empty one; an unreadable one is `error.store.corrupt`. */
export function loadBudget(ledger: Ledger): Budget {
  if (!Object.hasOwn(ledger, KEY)) return { schema: SCHEMA, unbounded: {}, unboundedAt: {}, lastAt: 0 };
  let budget: Budget;
  try {
    budget = codec.read(held(ledger)[KEY], KEY);
  } catch (error) {
    throw error instanceof DecodeError ? corrupt() : error;
  }
  const times = [budget.lastAt, ...Object.values(budget.unboundedAt)];
  if (budget.schema !== SCHEMA || times.some((at) => !Number.isFinite(at) || at < 0)) throw corrupt();
  return budget;
}

const countOf = (active: Json, vendor: Vendor): number => {
  const count = Object.hasOwn(active, vendor) ? active[vendor] : 0;
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw corrupt();
  return count;
};

/** Counts one more request in flight for `vendor`, on Chat's hot path. Nothing changes when it throws. */
export function startUnbounded(ledger: Ledger, vendor: Vendor, now: number): void {
  if (!Number.isFinite(now) || now < 0) throw new Fail('reason.budget.clock');
  if (!Object.hasOwn(ledger, KEY)) held(ledger)[KEY] = { schema: SCHEMA, unbounded: {}, unboundedAt: {}, lastAt: 0 };
  const budget = object(held(ledger)[KEY]);
  const active = object(budget.unbounded);
  const count = countOf(active, vendor) + 1;
  if (!Number.isSafeInteger(count)) throw new Fail('reason.budget.cost');
  const dates = Object.hasOwn(budget, 'unboundedAt') ? object(budget.unboundedAt) : {};
  dates[vendor] = now;
  budget.unboundedAt = dates;
  active[vendor] = count;
}

export function finishUnbounded(ledger: Ledger, vendor: Vendor): void {
  if (!Object.hasOwn(ledger, KEY)) return;
  const active = object(object(held(ledger)[KEY]).unbounded);
  active[vendor] = Math.max(countOf(active, vendor) - 1, 0);
}

/** A request a dead engine left counted is spending of unknown size, not a process that runs for ever. Answers whether any was. */
export function recoverUnbounded(books: Books): boolean {
  const budget = loadBudget(books.ledger);
  let changed = false;
  for (const [vendor, count] of Object.entries(budget.unbounded) as [Vendor, number][]) {
    if (count === 0) continue;
    const account = of(books, vendor);
    const read = Object.values(account.saved.readings).map((r) => r.read_at);
    spend(account, null, true, budget.unboundedAt[vendor] ?? (read.length > 0 ? Math.max(...read) : budget.lastAt), 0);
    object(object(held(books.ledger)[KEY]).unbounded)[vendor] = 0;
    changed = true;
  }
  return changed;
}
