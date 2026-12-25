// What Faber remembers about each vendor's quota: the latest reading of every window, the readings over the last week, the
// turns Faber itself ran, and what was learned from them. Plain data with explicit times, so it is testable without a clock.
// The functions change the account they are given; the engine changes a copy and writes it to `budget.json` (budget.ts).
import { type Billing, type Reach, type Shape, type Snap, STALE_SECS, dailyStart, vendorWide, windowSecs } from '../core/budget.ts';
import {
  ENOUGH, type Learned, type Outside, type Point, type Span, add as learn, jumped, outside as outsideOf, sameModelsChanged, shape as shapeOf, stretches,
  weights as weightsOf,
} from '../core/learn.ts';
import { USAGE_PARTS, addCall, mergeTotals, newPartTotals, settleLateCost } from '../core/usage.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import { ledger as ledgerCodec, vendorLedger } from '../shared/codec/store.ts';
import type { UsagePart, UsagePartTotals, Vendor } from '../shared/model.ts';
import type { Ledger, LedgerDailySample, LedgerWork, VendorLedger } from '../shared/store.ts';
import type { LedgerRules } from './budget.ts';
import { fault } from './fault.ts';
import { type Spend, load } from './project_budget.ts';

export type { Ledger, VendorLedger } from '../shared/store.ts';

/** Readings kept per window, spans kept per vendor, and stretches: they bound the file at a few tens of kilobytes. */
const KEEP_POINTS = 200;
const KEEP_SPANS = 200;
const KEEP_STRETCHES = 60;
/** Requests kept one by one while the counter may not hold them yet. Past this the oldest are folded into one, never dropped. */
const KEEP_WORK = 100;
const KEEP_DAYS = 31;
const DAY = 86_400;
/** How long a vendor's counter may trail real use, with margin (docs/product/quota-pacing.md "Quota lag, measured"). Work that
 * ended within this long ago may not be in the reading yet. */
export const LAG_CLAUDE = 10 * 60;
export const LAG_CODEX = 5 * 60;
/** Two reset times this close are the same window: one source prints the minute, the other the second. */
const SAME_RESET = 120;
/** A plan check younger than this lets a discount stand. */
export const PLAN_FRESH = 30 * 60;
/** After a plan change, discounts wait for this long or for enough stretches. */
export const RELEARN = 48 * 3600;
/** Failed checks in a row before the user is asked which plan they have. */
export const ASK_AFTER = 3;

/** What is known only while Faber runs: checked again at each start, and never written. */
export interface Live {
  refreshPending: boolean;
  billing: Billing;
  reach: Reach;
  overageActive: boolean;
  creditBalance: number | null;
  /** When a plan check last succeeded, and how many failed in a row since. */
  planSeenAt: number | null;
  failedChecks: number;
  /** A check worked but named no plan. */
  nameless: boolean;
  /** Seconds the counter may trail real use; 0 switches the "still counting" logic off. */
  lag: number;
}
/** One vendor: what its file keeps and what is known now. */
export interface Account {
  saved: VendorLedger;
  readonly live: Live;
}
/** Every vendor. A model on this PC has no quota: what a run counts for it is never saved. */
export interface Books {
  ledger: Ledger;
  readonly local: Account;
  readonly live: Readonly<Record<'claude' | 'codex' | 'gemini', Live>>;
}

export const newLive = (lag = 0): Live => ({
  refreshPending: false, billing: 'unknown', reach: 'clear', overageActive: false, creditBalance: null, planSeenAt: null, failedChecks: 0, nameless: false, lag,
});
export const newAccount = (known: Partial<VendorLedger> = {}): Account => ({ saved: { ...vendorLedger.read({}, ''), ...known }, live: newLive() });
export const newLedger = (): Ledger => ledgerCodec.read({}, '');
export const newBooks = (ledger: Ledger = newLedger()): Books => ({
  ledger,
  local: newAccount(),
  live: { claude: newLive(LAG_CLAUDE), codex: newLive(LAG_CODEX), gemini: newLive() },
});
export const of = (books: Books, vendor: Vendor): Account => (vendor === 'local' ? books.local : { saved: books.ledger[vendor], live: books.live[vendor] });

type Table<T> = Record<string, T>;
// The names of windows and models come from the CLIs: one called like a part of every object must not read as an entry.
const get = <T>(table: Table<T>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);
const put = <T>(table: Table<T>, name: string, value: T): void => {
  Object.defineProperty(table, name, { value, enumerable: true, configurable: true, writable: true });
};
const retain = <T>(table: Table<T>, keep: (value: T, name: string) => boolean): void => {
  for (const name of Object.keys(table)) if (!keep(table[name] as T, name)) delete table[name];
};
const days = (table: Table<unknown>): string[] => Object.keys(table).sort((a, b) => Number(a) - Number(b));
const lastDays = (table: Table<unknown>): void => {
  for (const day of days(table).slice(0, -KEEP_DAYS)) delete table[day];
};
const newest = <T>(list: T[], count: number): void => {
  if (list.length > count) list.splice(0, list.length - count);
};
const isCost = (cost: number | null): cost is number => cost !== null && Number.isFinite(cost) && cost >= 0;
const finite = (...numbers: number[]): boolean => numbers.every(Number.isFinite);

/** Whether a reading can be real: a share between 0 and a little over 1, and a reset time that is a number. */
export const plausible = (used: number, resetsAt: number): boolean => used >= 0 && used <= 1.5 && Number.isFinite(resetsAt) && resetsAt > 0;

/** Makes a ledger read from disk safe to use: whatever does not make sense is dropped, which only means it is learned again. */
export function sanitize(ledger: Ledger): void {
  for (const one of [ledger.claude, ledger.codex, ledger.gemini]) sanitizeVendor(one);
}

/** The days are whole numbers in Rust, which refused a file where one is not. */
const WHOLE = /^(?:0|-?[1-9]\d*)$/;
const wholeDays = (v: VendorLedger): boolean => {
  const samples = [...Object.values(v.day_baselines), ...Object.values(v.daily_samples)];
  const tables: Table<unknown>[] = [v.own_spend, v.unmetered, v.part_spend, ...samples.flatMap((s) => [s.own_spend, s.unmetered])];
  return tables.every((table) => Object.keys(table).every((day) => WHOLE.test(day)));
};
/** What `budget.json` (budget.ts) asks of a ledger it read. */
export const ledgerRules: LedgerRules = {
  checkBudgets(ledger) {
    load(ledger);
    if (![ledger.claude, ledger.codex, ledger.gemini].every(wholeDays)) throw fault('corrupt');
  },
  sanitizeLedger(ledger) {
    sanitize(ledger);
    return ledger;
  },
};

export function sanitizeVendor(v: VendorLedger): void {
  retain(v.own_spend, isCost);
  for (const parts of Object.values(v.part_spend)) retain(parts, (t) => isCost(t.apiValueUsd));
  retain(v.part_spend, (parts) => Object.keys(parts).length > 0);
  lastDays(v.part_spend);
  retain(v.readings, (r) => plausible(r.used, r.resets_at) && finite(r.read_at));
  for (const name of Object.keys(v.history)) {
    const list = (v.history[name] ?? []).filter((p) => plausible(p.used, p.resets_at) && finite(p.at));
    newest(list, KEEP_POINTS);
    put(v.history, name, list);
  }
  retain(v.history, (list) => list.length > 0);
  v.spans = v.spans.filter((s) => finite(s.start, s.end) && s.end >= s.start && (s.cost === null || isCost(s.cost)));
  newest(v.spans, KEEP_SPANS);
  v.work = v.work.filter((w) => finite(w.start, w.finished) && (w.cost === null || isCost(w.cost)));
  if (v.folded && !(finite(v.folded.start, v.folded.finished) && isCost(v.folded.points))) v.folded = null;
  v.stretches = v.stretches.filter((s) => finite(s.ppd) && s.ppd > 0);
  newest(v.stretches, KEEP_STRETCHES);
  // The shape indexes 168 hours of the week; any other length would index out of range.
  if (v.learned.mass.length !== 168 || !v.learned.mass.every(isCost) || !finite(v.learned.covered)) v.learned = newLearned();
  retain(v.weights.raw, (r) => finite(r) && r > 0);
  retain(v.weights.w, (w) => finite(w));
  for (const name of Object.keys(v.weights.w)) put(v.weights.w, name, Math.min(Math.max(v.weights.w[name] ?? 1, 0.5), 2));
  if (v.weights.capacity !== null && !(finite(v.weights.capacity) && v.weights.capacity > 0)) v.weights.capacity = null;
  foldOverflow(v);
  if (!finite(v.since)) v.since = 0;
  if (!finite(v.outside_since)) v.outside_since = 0;
  if (!finite(v.relearn_until)) v.relearn_until = 0;
}
const newLearned = (): Learned => vendorLedger.read({}, '').learned;

// ---- Readings ----

/** The windows with a live reading, by name. */
const liveWindows = (v: VendorLedger, now: number): string[] => Object.keys(v.readings).filter((name) => (get(v.readings, name)?.resets_at ?? 0) > now).sort(byteOrder);

/** The window the week's shape and the weights are learned from: the shortest vendor-wide one, which moves the most points per
 * unit of use. */
export function primary({ saved: v }: Account, now: number): string | null {
  let best: { name: string; secs: number } | null = null;
  for (const name of liveWindows(v, now)) {
    const secs = vendorWide(name) ? windowSecs(name) : null;
    if (secs !== null && (best === null || secs < best.secs)) best = { name, secs };
  }
  return best?.name ?? null;
}

export function canonicalReset({ saved: v }: Account, window: string, resetsAt: number, now: number): number {
  const held = get(v.readings, window);
  return held && resetsAt > now && held.resets_at > now && Math.abs(held.resets_at - resetsAt) <= SAME_RESET ? held.resets_at : Math.round(resetsAt);
}

/** A reading of a window. Readings that make no sense (not a number, below 0 or far above 1) are dropped. */
export function record(account: Account, window: string, rawUsed: number, rawReset: number, rawNow: number, offset: number): void {
  const v = account.saved;
  retain(v.own_spend, isCost);
  retain(v.readings, (r) => r.resets_at > rawNow);
  if (!plausible(rawUsed, rawReset) || rawReset <= rawNow) return;
  // Whole seconds and hundredths are all a reading holds; the file stays small. A reset time within two minutes of the one held
  // is the same window's, in the form first seen, so the history keeps comparing like with like.
  const now = Math.round(rawNow);
  const resetsAt = canonicalReset(account, window, rawReset, rawNow);
  const used = Math.round(rawUsed * 1000) / 1000;
  put(v.readings, window, { used, resets_at: resetsAt, read_at: now });
  prune(account, now);
  const point: Point = { at: now, used, resets_at: resetsAt };
  if (vendorWide(window) && windowSecs(window) === 7 * DAY) sampleDay(v, window, point);
  const main = primary(account, now);
  retain(v.day_baselines, (_, name) => Object.hasOwn(v.readings, name));
  retain(v.daily_samples, (_, name) => Object.hasOwn(v.readings, name));
  // Keep reset history for calibration, but retire abandoned windows after a month.
  retain(v.history, (points, name) => Object.hasOwn(v.readings, name) || (points.at(-1)?.at ?? Number.NEGATIVE_INFINITY) >= now - 30 * DAY);
  const list = get(v.history, window) ?? [];
  const previous = list.at(-1);
  list.push(point);
  newest(list, KEEP_POINTS);
  put(v.history, window, list);
  if (main === window && previous && previous.at >= v.since) learn(v.learned, previous, point, offset);
}

/** Keeps the evidence of what the week had used when the day began. */
function sampleDay(v: VendorLedger, window: string, point: Point): void {
  const start = dailyStart(point.resets_at, point.at);
  if (start === null) return;
  const sample = (): LedgerDailySample => ({ reading: { ...point }, own_spend: { ...v.own_spend }, unmetered: { ...v.unmetered } });
  const prior = get(v.daily_samples, window);
  put(v.daily_samples, window, sample());
  if (point.at === start) {
    const held = get(v.day_baselines, window);
    if (held?.reading.at === start && held.reading.resets_at === point.resets_at) held.reading.used = Math.min(held.reading.used, point.used);
    else put(v.day_baselines, window, sample());
  } else if (prior && prior.reading.resets_at === point.resets_at && prior.reading.at <= start && start - prior.reading.at <= STALE_SECS) {
    put(v.day_baselines, window, prior);
  }
}

/** A turn Faber ran, for outside use and weights. */
export function span({ saved: v }: Account, one: Span): void {
  v.spans.push({ ...one, start: Math.round(one.start), end: Math.round(one.end), cost: one.cost === null ? null : Math.round(one.cost * 1e6) / 1e6 });
  newest(v.spans, KEEP_SPANS);
}

const recent = (v: VendorLedger, window: string): Point[] => (get(v.history, window) ?? []).filter((p) => p.at >= v.since);
const recentSpans = (v: VendorLedger): Span[] => v.spans.filter((s) => s.end >= v.since);

/** Use from outside Faber over the last week, from the primary window. */
export function outside(account: Account, now: number): Outside {
  const window = primary(account, now);
  const v = account.saved;
  return window === null ? outsideOf([], [], now) : outsideOf(recent(v, window).filter((p) => p.at >= v.outside_since), recentSpans(v), now);
}

/** Learns the weights again from the stretches in the history. Answers true when the vendor's capacity moved by more than a
 * factor of two, which is a plan change the name did not announce. */
export function learnWeights(account: Account, now: number): boolean {
  const window = primary(account, now);
  if (window === null) return false;
  const v = account.saved;
  const found = stretches(recent(v, window), recentSpans(v));
  v.stretches = found.slice(-KEEP_STRETCHES);
  v.stretches_since = found.length;
  const fresh = weightsOf(found);
  const changed = sameModelsChanged(v.weights, fresh);
  if (changed) restart(v, now);
  else v.weights = fresh;
  return changed;
}

/** A different plan: what was learned about weights, capacity and outside use is cleared, and discounts wait. */
function restart(v: VendorLedger, now: number): void {
  v.weights = { raw: {}, w: {}, capacity: null };
  v.stretches = [];
  v.stretches_since = 0;
  v.since = now;
  v.relearn_until = now + RELEARN;
}

// ---- The plan ----

/** A plan name, from a successful check. A change from one name to another restarts the learning. */
export function planDetected({ saved: v, live }: Account, plan: string | null, now: number): void {
  live.planSeenAt = now;
  live.failedChecks = 0;
  live.nameless &&= plan === null;
  if (v.plan !== null && plan !== null && v.plan !== plan) restart(v, now);
  if (plan !== null) v.plan = plan;
  // A typed plan never outlives a detection that disagrees with it.
  if (v.plan !== null && v.typed_plan !== v.plan) v.typed_plan = null;
}
export function planFailed({ live }: Account): void {
  live.failedChecks += 1;
}
/** A check worked but the answer named no plan. */
export function planMissing({ live }: Account): void {
  live.nameless = true;
  live.failedChecks = 0;
}
/** Whether to ask the user which plan they have: detection failed three times in a row, or worked but named no plan. */
export const askForPlan = ({ saved: v, live }: Account): boolean => v.plan === null && v.typed_plan === null && (live.failedChecks >= ASK_AFTER || live.nameless);
/** A discount needs a plan detected less than half an hour ago, or typed by the user. */
export const planOk = ({ saved: v, live }: Account, now: number): boolean =>
  v.typed_plan !== null || (live.planSeenAt !== null && now - live.planSeenAt >= 0 && now - live.planSeenAt <= PLAN_FRESH);
export const relearning = ({ saved: v }: Account, now: number): boolean => now < v.relearn_until && v.stretches_since < ENOUGH;
export const shape = ({ saved: v }: Account): Shape => shapeOf(v.learned);

// ---- Work the counter may not hold yet ----

/** Whether a request that ended at `finished` is known to be in this window's counter: the window has been read since it ended
 * plus the lag. Another window's reading settles nothing here, and time alone settles nothing, so when every refresh fails
 * the floor stays up. */
function settled({ saved: v, live }: Account, finished: number, window: string, now: number): boolean {
  const reading = get(v.readings, window);
  return reading !== undefined && reading.resets_at > now && reading.read_at >= finished + live.lag;
}
/** Faber's own requests, one by one or folded, that this window's counter may not hold yet. */
function pending<T extends { finished: number }>(account: Account, work: readonly T[], window: string, now: number): T[] {
  if (account.live.lag <= 0) return [];
  return work.filter((w) => w.finished >= account.saved.since && w.finished <= now && !settled(account, w.finished, window, now));
}
const foldedOf = (v: VendorLedger) => (v.folded ? [v.folded] : []);

/** Drops what every live window has settled; with no live window nothing is settled. */
function prune(account: Account, now: number): void {
  const v = account.saved;
  const live = liveWindows(v, now);
  const done = (finished: number): boolean => finished < v.since || (live.length > 0 && live.every((window) => settled(account, finished, window, now)));
  v.work = v.work.filter((w) => !done(w.finished));
  if (v.folded && done(v.folded.finished)) v.folded = null;
  foldOverflow(v);
}

/** Too many pending requests to keep one by one: the oldest become one that keeps what is known of them (their points) and the
 * latest end, so it settles last. Nothing pending is ever thrown away. */
function foldOverflow(v: VendorLedger): void {
  if (v.work.length <= KEEP_WORK) return;
  const folded = v.folded ?? { start: Number.MAX_VALUE, finished: -Number.MAX_VALUE, points: 0, unknown: false };
  for (const w of v.work.splice(0, v.work.length - KEEP_WORK)) {
    folded.start = Math.min(folded.start, w.start);
    folded.finished = Math.max(folded.finished, w.finished);
    const points = knownPoints(v, w);
    if (points === null) folded.unknown = true;
    else folded.points += points;
  }
  v.folded = folded;
}

/** The points of the primary window one request is known to have cost, if its cost and its model's conversion are known. */
function knownPoints(v: VendorLedger, w: LedgerWork): number | null {
  const each = get(v.weights.raw, w.model);
  return w.incomplete || w.cost === null || each === undefined ? null : w.cost * each;
}

/** A request Faber made has just ended: the counter may not hold it yet. */
export function worked(account: Account, work: LedgerWork, now: number): void {
  account.saved.work.push(work);
  prune(account, now);
}

/** Whether any window's reading may still be rising because of Faber's own recent work. It holds whether or not the reading
 * has moved yet: a counter that has not moved has not counted it either. */
export function counting(account: Account, now: number): boolean {
  const { saved: v, live } = account;
  const windows = liveWindows(v, now);
  if (windows.length > 0) return windows.some((window) => pending(account, [...v.work, ...foldedOf(v)], window, now).length > 0);
  return live.lag > 0 && (v.folded !== null || v.work.some((w) => w.finished >= v.since && w.finished <= now));
}

/** The share (0 to 1) that Faber's own work pending for this window is known to add beyond what its reading holds, from the cost
 * of each request and the points per dollar measured for its model. Work with no cost or no measured conversion adds nothing to
 * the number but never takes the known part away: the floor only goes up. Null when nothing is pending or none of it can be
 * converted. What the reading already rose by since the work began is taken off only when all of the work is known (otherwise
 * the rise may be the unknown part), so nothing counts twice and nothing is lost. */
export function uncounted(account: Account, window: string, now: number): number | null {
  const v = account.saved;
  const work = pending(account, v.work, window, now);
  const [folded] = pending(account, foldedOf(v), window, now);
  if ((work.length === 0 && !folded) || primary(account, now) !== window) return null;
  const known = work.map((w) => knownPoints(v, w)).filter((points) => points !== null);
  const carried = folded?.points ?? 0;
  if (known.length === 0 && carried <= 0) return null;
  const reading = get(v.readings, window);
  const history = get(v.history, window);
  if (!reading || !history) return null;
  const begun = Math.min(Number.MAX_VALUE, ...work.map((w) => w.start), ...(folded ? [folded.start] : []));
  const before = history.findLast((p) => p.at <= begun && p.resets_at === reading.resets_at);
  const allKnown = known.length === work.length && !folded?.unknown;
  const risen = allKnown && before ? Math.max((reading.used - before.used) * 100, 0) : 0;
  return Math.max((known.reduce((a, b) => a + b, 0) + carried - risen) / 100, 0);
}

export function snap(account: Account, now: number): Snap {
  const { saved: v, live } = account;
  const windows = liveWindows(v, now).flatMap((name): Snap['windows'] => {
    const r = get(v.readings, name);
    if (!r) return [];
    // A window still counting Faber's own work is a floor: the reading plus what is known to be missing from it.
    const used = Math.max(Math.min(r.used + (uncounted(account, name, now) ?? 0), 1), r.used);
    return [[name, { used, resetsAt: r.resets_at, readAt: r.read_at, length: windowSecs(name) ?? 0 }]];
  });
  return {
    windows,
    counting: counting(account, now),
    billing: live.billing,
    reach: live.reach,
    overageActive: live.overageActive,
    // Not knowing whether paid use can start is no permission to spend.
    paidFallback: v.paid_fallback ?? true,
    jumped: jumped(outside(account, now)),
    relearning: relearning(account, now),
    planOk: planOk(account, now),
  };
}

// ---- What Faber spent, by local day ----

const dayOf = (now: number, offset: number): number => Math.floor((now + offset) / DAY);

/** The last thirty days up to `day`: the day, its cost and its calls of unknown cost. */
export const spendDays = ({ saved: v }: Account, day: number): [day: number, cost: number, unmetered: number][] =>
  Array.from({ length: 30 }, (_, i) => day - 29 + i).map((d) => [d, v.own_spend[d] ?? 0, v.unmetered[d] ?? 0]);

export const spend = (account: Pick<Account, 'saved'>, cost: number | null, incomplete: boolean, now: number, offset: number): void =>
  spendPart(account, 'main', cost, incomplete, now, offset);

/** `spend` on what the file keeps of a vendor, as `recoverUnbounded` asks for it. */
export const spendSaved: Spend = (saved, ...rest) => spend({ saved }, ...rest);

/** Records one call's cost both in the daily total and under what the call was for (R602). */
export function spendPart({ saved: v }: Pick<Account, 'saved'>, part: UsagePart, cost: number | null, incomplete: boolean, now: number, offset: number): void {
  const day = dayOf(now, offset);
  if (isCost(cost)) v.own_spend[day] = (v.own_spend[day] ?? 0) + cost;
  if (incomplete || cost === null) v.unmetered[day] = (v.unmetered[day] ?? 0) + 1;
  addCall(partOf(v, day, part), cost, incomplete);
  forget(v, day);
}

/** The late cost of a side call already counted when it was cancelled: the calls are not counted twice. */
export function settleLatePart({ saved: v }: Account, part: UsagePart, cost: number | null, now: number, offset: number): void {
  const day = dayOf(now, offset);
  if (isCost(cost)) {
    v.own_spend[day] = (v.own_spend[day] ?? 0) + cost;
    settleLateCost(partOf(v, day, part), cost);
  }
  forget(v, day);
}
const partOf = (v: VendorLedger, day: number, part: UsagePart): UsagePartTotals => ((v.part_spend[day] ??= {})[part] ??= newPartTotals());
function forget(v: VendorLedger, day: number): void {
  for (const table of [v.own_spend, v.unmetered, v.part_spend] as Table<unknown>[]) {
    retain(table, (_, d) => Number(d) >= day - 30);
    lastDays(table);
  }
}

/** Per-part totals across the local days from `start` to `end`, both included. */
export function partTotals({ saved: v }: Account, start: number, end: number): Partial<Record<UsagePart, UsagePartTotals>> {
  const out: Partial<Record<UsagePart, UsagePartTotals>> = {};
  for (const [day, parts] of Object.entries(v.part_spend)) {
    if (Number(day) < start || Number(day) > end) continue;
    // A part a newer Faber named is kept in the file and counted by none of ours.
    for (const part of USAGE_PARTS) if (parts[part]) mergeTotals((out[part] ??= newPartTotals()), parts[part]);
  }
  return out;
}
