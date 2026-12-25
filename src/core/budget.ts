// Quota arithmetic: how fast a window is being used against the time it has left, what that does to a model's price, and
// whether a vendor may be asked at all. Pure functions: no clock, no process, no disk. Every constant is a starting value
// that the simulation is allowed to tune.

/** The safe share of a window to reach at its reset is `1 - MARGIN` scaled by the time left (see `mOf`). */
import { at } from './at.ts';
export const MARGIN = 0.3;
/** Weekly pricing starts to rise above its neutral rate at 90% of accrued quota. */
const WEEKLY_MARGIN = 0.1;
const DAY_SECS = 86_400;
const WEEK_SECS = 7 * DAY_SECS;
/** A window counts as at least this much elapsed, so a burst in its first minutes is not a runaway. */
export const ELAPSED_FLOOR = 0.1;
export const M_MIN = 0.1;
export const M_MAX = 25;
/** A reading older than this is not believed when it says there is quota to spare. */
export const STALE_SECS = 6 * 3600;
/** A step up is bought only in a vendor whose windows are all at or below this share. */
export const STEP_LIMIT = 0.9;
/** No request goes to a vendor with a window above this share. */
export const ADMIT_LIMIT = 0.98;
/** A window at or above this share is out. */
export const OUT = 0.99;
/** A message waits for quota only when the wait is this long or shorter. */
export const QUEUE_SECS = 6 * 3600;
/** `m` at or above this is "running low" on the screen. */
export const LOW_M = 4;
/** `m` at or below this is "plenty left" on the screen. */
export const SPARE_M = 0.6;

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));
const maxOf = (values: number[]): number | null => (values.length ? Math.max(...values) : null);
const minOf = (values: number[]): number | null => (values.length ? Math.min(...values) : null);

/** The current 24-hour day's start within a live weekly window. */
export function dailyStart(reset: number, now: number): number | null {
  const start = reset - WEEK_SECS;
  if (!(Number.isFinite(reset) && Number.isFinite(now) && now >= start && now < reset)) return null;
  return start + Math.floor((now - start) / DAY_SECS) * DAY_SECS;
}

/**
 * The price multiplier of one window: `p` is the share expected to be used at the reset, `left` the share of the window
 * still ahead.
 */
export const mOf = (p: number, left: number): number => projectedM(p, MARGIN * Math.sqrt(clamp(left, 0, 1)));

function projectedM(p: number, margin: number): number {
  if (Number.isNaN(p)) return 1;
  if (p >= 1) return M_MAX * Math.min(p, 15);
  return clamp((margin / (1 - Math.max(p, 0))) ** 2, M_MIN, M_MAX);
}

/** The length of a window, from its name. Null for a name Faber does not know. */
export function windowSecs(name: string): number | null {
  if (name.startsWith('five_hour')) return 18_000;
  if (name.startsWith('seven_day')) return WEEK_SECS;
  if (!name.endsWith('_minutes')) return null;
  const text = name.slice(0, -'_minutes'.length);
  if (!/^\+?((\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|inf|infinity)$/i.test(text)) return null;
  const minutes = /inf/i.test(text) ? Infinity : Number(text);
  return minutes > 0 ? minutes * 60 : null;
}

/** Windows that cover the whole vendor; every other window is a family window. */
export function vendorWide(name: string): boolean {
  if (name === 'five_hour' || name === 'seven_day') return true;
  const count = name.endsWith('_minutes') ? name.slice(0, -'_minutes'.length) : '';
  return /^\+?\d+$/.test(count) && BigInt(count) < 1n << 64n;
}

/** The model family a family window belongs to, or the family of a model id. */
export const familyOf = (name: string): string | null => ['fable', 'opus', 'sonnet', 'haiku', 'gemini'].find((f) => name.includes(f)) ?? null;

/** How a week of use is spread over its 168 hours in the PC's local time, Monday 00:00 first, summing to 1. */
export type Shape = readonly number[];

export const uniform = (): Shape => new Array<number>(168).fill(1 / 168);

/** The weekday-hour bin of an instant: Monday 00:00 is 0 and Sunday 23:00 is 167. */
export function bin(t: number, offset: number): number {
  const local = Math.floor(t + offset);
  const mod = (a: number, b: number) => ((a % b) + b) % b;
  const weekday = mod(Math.floor(local / DAY_SECS) + 3, 7); // 1 January 1970 was a Thursday
  return weekday * 24 + Math.floor(mod(local, DAY_SECS) / 3600);
}

/** The shape's mass between two instants (Unix seconds). `offset` is the local time's distance from UTC in seconds. */
export function mass(shape: Shape, from: number, to: number, offset: number): number {
  if (!(Number.isFinite(from) && Number.isFinite(to)) || to <= from) return 0;
  const until = Math.min(to, from + 31 * DAY_SECS);
  let t = from;
  let sum = 0;
  while (t < until) {
    const hourEnd = Math.floor((t + offset) / 3600) + 1;
    const end = Math.min(Math.max(hourEnd * 3600 - offset, t + 1), until);
    sum += (at(shape, bin(t, offset)) * (end - t)) / 3600;
    t = end;
  }
  return sum;
}

/** The share of a window already passed, weighted by the shape (so a quiet Sunday does not count as time gone). */
export function elapsed(shape: Shape, start: number, now: number, end: number, offset: number): number {
  const total = mass(shape, start, end, offset);
  if (total <= 0) return end > start ? clamp((now - start) / (end - start), 0, 1) : 1;
  return clamp(mass(shape, start, Math.min(now, end), offset) / total, 0, 1);
}

/** The latest reading of one quota window. */
export interface Window {
  /** 0 to 1. */
  used: number;
  /** Unix seconds; a window whose reset has passed is ignored. */
  resetsAt: number;
  /** When Faber read it, Unix seconds. */
  readAt: number;
  /** Seconds; 0 when the window's name says nothing about it. */
  length: number;
}

const live = (w: Window, now: number): boolean => Number.isFinite(w.used) && w.resetsAt > now;

/** The multiplier of one window. 1 when there is nothing to go on; never below 1 on a doubtful or old reading. */
export function windowM(w: Window, now: number, shape: Shape, offset: number, discountOk: boolean): number {
  if (!live(w, now) || w.length <= 0) return 1;
  const projected = () => {
    const e = elapsed(shape, w.resetsAt - w.length, now, w.resetsAt, offset);
    return mOf(w.used / Math.max(e, ELAPSED_FLOOR), 1 - e);
  };
  let m: number;
  if (w.length === WEEK_SECS) {
    const start = dailyStart(w.resetsAt, now);
    if (start === null) return 1;
    const accrued = (start + DAY_SECS - (w.resetsAt - WEEK_SECS)) / WEEK_SECS;
    const pace = w.used / accrued;
    if (w.used > STEP_LIMIT) m = Math.max(projectedM(pace, WEEKLY_MARGIN), projected());
    else if (pace > 1 - WEEKLY_MARGIN) m = projectedM(pace, WEEKLY_MARGIN);
    // A short-lived lead over the line can disappear in one busy day; reserve upgrades for accumulated spare room.
    else if (accrued - w.used > 2 / 7) m = Math.min(projected(), 1);
    else m = 1;
  } else {
    m = projected();
  }
  return discountOk && now - w.readAt >= 0 && now - w.readAt <= STALE_SECS ? m : Math.max(m, 1);
}

/** Whether the login is a subscription. Auto requires a confirmed one even before the first quota reading. */
export type Billing = 'subscription' | 'usageBilled' | 'unknown';

/** How long Antigravity stays out after its CLI said the quota ran out without naming a reset. */
export const AGY_BACKOFF = 3600;

/** Whether the CLI itself said the vendor cannot answer; `out` is the reset in Unix seconds when the CLI gave one. */
export type Reach = 'clear' | { out: number | null };

/** Everything the router and the gate know about one vendor at one moment. */
export interface Snap {
  windows: [string, Window][];
  billing: Billing;
  reach: Reach;
  /** The CLI says it is spending paid extra usage now. */
  overageActive: boolean;
  /** The CLI may switch to paid use by itself (extra usage on, or credits available). */
  paidFallback: boolean;
  /** Use outside Faber jumped in the last two hours. */
  jumped: boolean;
  /** The plan changed and the weights are being learned again. */
  relearning: boolean;
  /** A plan was detected less than 30 minutes ago, or the user typed one that no detection contradicts. */
  planOk: boolean;
  /** Faber's own recent work may not be in the readings yet: they are a floor, never final. */
  counting: boolean;
}

export const snap = (known: Partial<Snap> = {}): Snap => ({
  windows: [],
  billing: 'unknown',
  reach: 'clear',
  overageActive: false,
  paidFallback: false,
  jumped: false,
  relearning: false,
  planOk: false,
  counting: false,
  ...known,
});

export type State = 'spare' | 'normal' | 'tight' | 'fast';

/** Whether recent account use exceeds the work Faber can explain. */
export const someoneElseUsing = (s: Snap): boolean => s.jumped;

const wide = (s: Snap, now: number): Window[] => s.windows.filter(([n, w]) => vendorWide(n) && live(w, now)).map(([, w]) => w);

/** Discounts (a multiplier below 1) are believed only while nothing makes the reading doubtful. */
export const discountOk = (s: Snap): boolean => s.planOk && !s.jumped && !s.relearning && !s.counting && s.billing === 'subscription';

/** The highest multiplier over the vendor-wide windows; 1 with no live reading. */
export function vendorM(s: Snap, shape: Shape, offset: number, now: number): number {
  const ok = discountOk(s);
  return maxOf(wide(s, now).map((w) => windowM(w, now, shape, offset, ok))) ?? 1;
}

/** The multiplier of a profile: its vendor's, or its family window's when that is higher. */
export function profileM(s: Snap, family: string | null, shape: Shape, offset: number, now: number): number {
  const ok = discountOk(s);
  const own = s.windows
    .filter(([n, w]) => live(w, now) && !vendorWide(n) && family !== null && familyOf(n) === family)
    .map(([, w]) => windowM(w, now, shape, offset, ok));
  return Math.max(vendorM(s, shape, offset, now), maxOf(own) ?? 0);
}

/** True when every vendor-wide window is at or below the step limit. */
export const stepOk = (s: Snap, now: number): boolean => wide(s, now).every((w) => w.used <= STEP_LIMIT);

const top = (s: Snap, now: number): number => Math.max(0, ...wide(s, now).map((w) => w.used));

/** The vendor cannot answer at all: a vendor-wide window is out, the CLI says so, or paid extra usage is running. */
export const exhausted = (s: Snap, now: number): boolean =>
  wide(s, now).some((w) => w.used >= OUT) || s.overageActive || (s.reach !== 'clear' && (s.reach.out === null || s.reach.out > now));

/** A model family is out while the rest of the vendor is not. */
export const familyOut = (s: Snap, family: string, now: number): boolean =>
  s.windows.some(([n, w]) => !vendorWide(n) && familyOf(n) === family && live(w, now) && w.used >= OUT);

/** May a profile of this family be chosen. Paid credits never make anything usable. */
export const usable = (s: Snap, family: string | null, now: number): boolean =>
  !exhausted(s, now) && !(family !== null && familyOut(s, family, now)) && top(s, now) <= ADMIT_LIMIT;

/** When the vendor can answer again: the latest reset among what blocks it. Null when a block has no reset time. */
export const recovery = (s: Snap, now: number): number | null => recoveryFor(s, null, now);

/** Every vendor-wide window was read in the last minute and has room: what overrules a limit reported without a reset. */
export function windowsShowRoom(s: Snap, now: number): boolean {
  const all = wide(s, now);
  return all.length > 0 && all.every((w) => w.used <= ADMIT_LIMIT && now - w.readAt <= 60);
}

/** The reset of the vendor-wide window that is full, whatever the CLI last said about reaching the limit. */
export const fullUntil = (s: Snap, now: number): number | null =>
  maxOf(wide(s, now).filter((w) => w.used > ADMIT_LIMIT && w.resetsAt > now).map((w) => w.resetsAt));

/** A pinned family also waits for its own blocking window; another family's earlier reset cannot admit it. */
export function recoveryFor(s: Snap, family: string | null, now: number): number | null {
  const resets = wide(s, now)
    .filter((w) => w.used > ADMIT_LIMIT || (s.paidFallback && w.used > STEP_LIMIT))
    .map((w) => w.resetsAt);
  for (const [name, w] of s.windows) {
    if (family !== null && !vendorWide(name) && familyOf(name) === family && live(w, now) && w.used >= OUT) resets.push(w.resetsAt);
  }
  if (s.reach !== 'clear') {
    if (s.reach.out === null) return null;
    if (s.reach.out > now) resets.push(s.reach.out);
  }
  return s.overageActive ? null : maxOf(resets);
}

/** The word the screen shows for the vendor. */
export function state(s: Snap, shape: Shape, offset: number, now: number): State {
  const m = vendorM(s, shape, offset, now);
  // "Running low" is for a window that is nearly used up. Being ahead of the daily line only says the quota is going fast.
  if (top(s, now) > 0.9) return 'tight';
  if (m >= LOW_M) return 'fast';
  return m <= SPARE_M && discountOk(s) ? 'spare' : 'normal';
}

/** What to do with a message when the vendor it needs is out: send it at `queue`, or do not queue it. */
export type Wait = { queue: number } | { refuse: number | null };

/** The earliest recovery across the exhausted vendors; an unknown one counts as longer than the queue limit. */
export function wait(out: readonly Snap[], now: number): Wait {
  const earliest = minOf(out.flatMap((s) => recovery(s, now) ?? []));
  return earliest !== null && earliest - now <= QUEUE_SECS ? { queue: earliest } : { refuse: earliest };
}

/** `userTurn.byHand`: the user picked this vendor themselves. `planCheck` is a local command that spends no quota. */
export type Purpose = { userTurn: { byHand: boolean } } | 'router' | 'summary' | 'planCheck';
export type Why = 'billing' | 'exhausted' | 'window' | 'paid';

/**
 * The one door every request to a CLI goes through; null lets it in. `approved` is the user's one-message approval to spend
 * paid credits on this vendor; it lifts the quota rules for that message and nothing else.
 */
export function gate(s: Snap, family: string | null, purpose: Purpose, approved: boolean, now: number): Why | null {
  if (purpose === 'planCheck') return null;
  if (s.billing !== 'subscription' && !(typeof purpose === 'object' && purpose.userTurn.byHand)) return 'billing';
  if (approved) return null;
  if (exhausted(s, now) || (family !== null && familyOut(s, family, now))) return 'exhausted';
  const highest = top(s, now);
  if (highest > ADMIT_LIMIT) return 'window';
  return s.paidFallback && highest > STEP_LIMIT ? 'paid' : null;
}

export function backgroundGate(s: Snap, family: string | null, purpose: Purpose, now: number): Why | null {
  if (typeof purpose === 'object' && !purpose.userTurn.byHand && someoneElseUsing(s)) return 'window';
  return gate(s, family, purpose, false, now);
}

/** Maximum share of a quota window remaining for expiring-quota background work (R605). */
export const EXPIRING_WINDOW_LEFT_MAX = 0.2;
/** Minimum seconds remaining so an expiring-quota pass has time to finish before reset. */
export const EXPIRING_MIN_SECS_LEFT = 600;
/** Minimum unused share that would otherwise be lost at reset. */
export const EXPIRING_UNUSED_MIN = 0.3;
/** No other vendor-wide window may be at or above this share. */
export const EXPIRING_OTHER_MAX_USED = 0.8;
/** Expiring-quota decisions require a fresh quota reading. */
export const EXPIRING_READING_MAX_AGE = 3600;

/** A live subscription window with substantial unused quota about to expire. */
export interface ExpiringQuota {
  window: string;
  resetsAt: number;
  unusedShare: number;
  secsLeft: number;
}

export function expiringQuotaCandidate(s: Snap, now: number): ExpiringQuota | null {
  if (!Number.isFinite(now) || s.billing !== 'subscription' || !s.planOk || s.overageActive || s.paidFallback) return null;
  if (s.counting || s.jumped || s.relearning || exhausted(s, now)) return null;
  const all = s.windows.filter(([n, w]) => vendorWide(n) && live(w, now));
  const doubtful = ([, w]: [string, Window]) =>
    !Number.isFinite(w.readAt) || !(now - w.readAt >= 0 && now - w.readAt <= EXPIRING_READING_MAX_AGE) || w.used >= EXPIRING_OTHER_MAX_USED;
  if (all.length === 0 || all.some(doubtful)) return null;
  let found: ExpiringQuota | null = null;
  for (const [window, w] of all) {
    if (w.length <= 0 || !Number.isFinite(w.length)) continue;
    const secsLeft = w.resetsAt - now;
    const unusedShare = 1 - w.used;
    if (secsLeft <= EXPIRING_MIN_SECS_LEFT || secsLeft / w.length > EXPIRING_WINDOW_LEFT_MAX || unusedShare < EXPIRING_UNUSED_MIN) continue;
    if (!found || secsLeft < found.secsLeft) found = { window, resetsAt: w.resetsAt, unusedShare, secsLeft };
  }
  return found;
}
