// The count of requests in flight whose cost is not known yet, kept on the shared ledger.
//
// Older versions kept a mission's grants and spending in the same record. They stay in the file exactly as they were
// written, never read and never dropped: that is why the record is changed in place.
import { Fail } from '../shared/failure.ts';
import { type Codec, f64, json, map } from '../shared/codec/codec.ts';
import { decode, encode, fromWire } from '../shared/codec/json.ts';
import { projectBudget } from '../shared/codec/store.ts';
import { VENDOR_ORDER } from '../core/pending_a.ts';
import type { Ledger, ProjectBudget, VendorLedger } from '../shared/store.ts';
import type { Vendor } from '../shared/model.ts';

const KEY = 'missionBudget';
const SCHEMA = 1;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const corrupt = (): Fail => new Fail('error.store.corrupt');
const time = (n: number): boolean => Number.isFinite(n) && n >= 0;
/** An object under `key` of the record; anything else is a damaged count. */
const inside = (from: unknown, key: string): Json => {
  const found = isObject(from) ? from[key] : undefined;
  if (!isObject(found)) throw corrupt();
  return found;
};
const active = (counts: Json, vendor: Vendor): number => {
  const n = Object.hasOwn(counts, vendor) ? counts[vendor] : 0;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) throw corrupt();
  return n;
};
/** Fields a newer Faber wrote stay on the ledger object, and this record is one of them. */
const extra = (ledger: Ledger): Json => ledger as unknown as Json;

/** The record on the ledger, or an empty one; an unreadable one is `error.store.corrupt`. */
export const load = (ledger: Ledger): ProjectBudget => {
  const value = extra(ledger)[KEY];
  if (value === undefined) return { schema: SCHEMA, unbounded: {}, unboundedAt: {}, lastAt: 0 };
  let b: ProjectBudget;
  try {
    b = fromWire(projectBudget, value);
  } catch {
    throw corrupt();
  }
  if (b.schema !== SCHEMA || !time(b.lastAt) || !Object.values(b.unboundedAt).every(time)) throw corrupt();
  return b;
};

/** The dates are doubles: a round one is written `7.0`, as the first engine does. */
const dates: Codec<unknown> = { read: json.read, write: (v, to) => (typeof v === 'number' ? f64 : json).write(v as number, to) };

/** Counts one more request in flight for `vendor`, on Chat's hot path. */
export const startUnbounded = (ledger: Ledger, vendor: Vendor, now: number): void => {
  if (!time(now)) throw new Fail('reason.budget.clock');
  // Through text, so its `0.0` is remembered as one.
  if (extra(ledger)[KEY] === undefined) extra(ledger)[KEY] = decode(json, encode(projectBudget, load(ledger)));
  const b = extra(ledger)[KEY];
  const counts = inside(b, 'unbounded');
  const count = active(counts, vendor) + 1;
  if (!Number.isSafeInteger(count)) throw new Fail('reason.budget.cost');
  const record = b as Json;
  const at = record.unboundedAt === undefined ? {} : inside(record, 'unboundedAt');
  record.unboundedAt = decode(json, encode(map(dates), { ...at, [vendor]: now }));
  counts[vendor] = count;
};

export const finishUnbounded = (ledger: Ledger, vendor: Vendor): void => {
  const b = extra(ledger)[KEY];
  if (b === undefined) return;
  const counts = inside(b, 'unbounded');
  counts[vendor] = Math.max(0, active(counts, vendor) - 1);
};

// contract-request: `VendorLedger::spend` of src/store/ledger.ts (lane permissions); import it there and drop the parameter.
export type Spend = (ledger: VendorLedger, usd: number | null, incomplete: boolean, now: number, offset: number) => void;

/**
 * A persisted request from a dead engine is uncertain spend, not a permanently running process. Answers whether the ledger
 * changed.
 */
export const recoverUnbounded = (ledger: Ledger, spend: Spend): boolean => {
  const b = load(ledger);
  let changed = false;
  for (const vendor of VENDOR_ORDER) {
    if (!b.unbounded[vendor]) continue;
    // A model on this PC has no ledger of its own: its count only goes back to zero.
    if (vendor !== 'local') {
      const reads = Object.values(ledger[vendor].readings).map((r) => r.read_at);
      spend(ledger[vendor], null, true, b.unboundedAt[vendor] ?? (reads.length ? Math.max(...reads) : b.lastAt), 0);
    }
    inside(extra(ledger)[KEY], 'unbounded')[vendor] = 0;
    changed = true;
  }
  return changed;
};
