// What Faber learns about an account from the readings it takes: when the week's use happens, how much of it came from
// outside Faber, and how much quota each model really takes. Pure functions over plain records.
import { bin, uniform, type Shape } from './budget.ts';
import { byCodePoint } from './pending_a.ts';

/** Two readings of one window further apart than this say nothing about when the use happened. */
export const GAP_MAX = 12 * 3600;
/** Outside movement under this many points is ignored: one point is the resolution of a reading. */
export const OUTSIDE_MIN = 2;
/** A stretch must have moved the window this many points to count toward a weight. */
export const STRETCH_MIN = 3;
/** Stretches kept per model. */
export const KEEP = 20;
/** Stretches a model needs before its weight is anything but 1. */
export const ENOUGH = 8;
/** A vendor's capacity moving by more than this factor is a plan change. */
export const CAPACITY_JUMP = 2;
const WEEK = 7 * 86_400;
const COVER_FULL = 336 * 3600;

/** One reading of one window. */
export interface Point {
  /** Unix seconds. */
  at: number;
  /** 0 to 1. */
  used: number;
  resets_at: number;
}

/** A span in which Faber itself was using the vendor: a user turn, a router question, a pulse or a summary. */
export interface Span {
  start: number;
  end: number;
  model: string;
  /** What the span cost in the vendor's own unit (API-equivalent US dollars); null when not known. */
  cost: number | null;
  /** Missing counters exclude a span from calibration, while its known API cost is retained. */
  incomplete: boolean;
}

/**
 * Movement in points between two readings of one window, when they say something: the same reset, a gap of at most 12
 * hours, and use that did not go down. Rounded to a thousandth of a point.
 */
function movement(a: Point, b: Point): number | null {
  const dt = b.at - a.at;
  if (!(a.resets_at === b.resets_at && dt > 0 && dt <= GAP_MAX && b.used >= a.used)) return null;
  return Math.round((b.used - a.used) * 100_000) / 1000;
}

const overlaps = (span: Span, a: number, b: number): boolean => span.start < b && span.end > a;

/** How long of [a, b] the spans cover, overlaps counted twice. */
const coveredBy = (spans: Span[], a: number, b: number): number =>
  spans.reduce((all, s) => all + Math.max(0, Math.min(s.end, b) - Math.max(s.start, a)), 0);

/** The usage profile as it is learned: where in the week the movement of a window happened. */
export interface Learned {
  /** Points moved in each weekday-hour bin. */
  mass: number[];
  /** Seconds of accepted gaps. */
  covered: number;
}

export const learned = (): Learned => ({ mass: new Array<number>(168).fill(0), covered: 0 });

/** Adds the movement between two consecutive readings, spread over the hours the gap overlaps in proportion. */
export function add(into: Learned, a: Point, b: Point, offset: number): void {
  const d = movement(a, b);
  if (d === null) return;
  const dt = b.at - a.at;
  let t = a.at;
  while (t < b.at) {
    const hourEnd = Math.floor((t + offset) / 3600) + 1;
    const end = Math.min(Math.max(hourEnd * 3600 - offset, t + 1), b.at);
    into.mass[bin(t, offset)] += (d * (end - t)) / dt;
    t = end;
  }
  into.covered += dt;
}

/**
 * The shape in use: uniform until there is data, then more and more of what was learned, all of it after two weeks. Every
 * bin starts with a prior of one average hour.
 */
export function shape(from: Learned): Shape {
  const total = from.mass.reduce((a, b) => a + b, 0);
  if (from.covered <= 0 || total <= 0) return uniform();
  const averageHour = total / (from.covered / 3600);
  const sum = total + averageHour * 168;
  const c = Math.min(from.covered / COVER_FULL, 1);
  return Array.from({ length: 168 }, (_, i) => (1 - c) / 168 + (c * (from.mass[i] + averageHour)) / sum);
}

/** What the readings say about use from outside Faber over the last seven days. */
export interface Outside {
  /** Points moved in gaps with no Faber turn in them (gaps under two points ignored): a lower bound. */
  outside: number;
  /** A quota change that own measured turns could not explain; never added to own USD spend. */
  foreign: boolean;
  /** Points moved in all the gaps that said something. */
  observed: number;
  /** Hours of the gaps with no Faber turn in them. */
  quietHours: number;
  /** Outside movement in the last two hours. */
  recent: number;
  /** The average outside rate before those two hours, in points per hour. */
  rate: number;
}

/** The share of the observed movement that came from outside, for the screen ("at least"). Null with nothing observed. */
export const share = (o: Outside): number | null => (o.observed > 0 ? Math.min(o.outside / o.observed, 1) : null);

/** Use from outside just jumped: more than 3 points in the last two hours and more than 3 times the average rate. */
export const jumped = (o: Outside): boolean => o.recent > 3 && (o.rate <= 0 || o.recent / 2 > 3 * o.rate);

/** The sum of every value, or null when any is unknown. */
function sumAll(values: (number | null)[]): number | null {
  let total = 0;
  for (const v of values) {
    if (v === null) return null;
    total += v;
  }
  return total;
}

export function outside(points: readonly Point[], spans: readonly Span[], now: number): Outside {
  const o: Outside = { outside: 0, foreign: false, observed: 0, quietHours: 0, recent: 0, rate: 0 };
  const { raw } = weights(stretches(points, spans));
  let quietBefore = 0;
  let outsideBefore = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (b.at < now - WEEK || b.at > now) continue;
    let d = movement(a, b);
    if (d === null) continue;
    o.observed += d;
    const inside = spans.filter((s) => overlaps(s, a.at, b.at));
    const expected = sumAll(inside.map((s) => (s.incomplete || s.cost === null || !Object.hasOwn(raw, s.model) ? null : s.cost * raw[s.model])));
    if (inside.length === 0) {
      o.foreign ||= d > 0;
    } else if (expected !== null) {
      if (d <= 2 * expected + 1) continue;
      d = Math.max(d - expected, 0);
    } else {
      o.foreign ||= d >= OUTSIDE_MIN && b.at - a.at > coveredBy(inside, a.at, b.at) + 120;
      continue;
    }
    const hours = (b.at - a.at) / 3600;
    o.quietHours += hours;
    if (d < OUTSIDE_MIN) {
      if (b.at <= now - 7200) quietBefore += hours;
      continue;
    }
    o.foreign = true;
    o.outside += d;
    const recentShare = Math.min(1, Math.max(0, (b.at - Math.max(a.at, now - 7200)) / (b.at - a.at)));
    o.recent += d * recentShare;
    outsideBefore += d * (1 - recentShare);
    quietBefore += hours * (1 - recentShare);
  }
  o.rate = quietBefore > 0 ? outsideBefore / quietBefore : 0;
  return o;
}

/** One stretch of Faber's own use that moved a window enough to measure: points of the window per unit of cost. */
export interface Stretch {
  model: string;
  ppd: number;
}

/**
 * Stretches in a window's readings: a pair of consecutive readings with, between them, Faber turns of one model that do not
 * overlap each other, with known costs, the window moving at least 3 points, and no outside movement on either side.
 */
export function stretches(points: readonly Point[], spans: readonly Span[]): Stretch[] {
  const outsideMoved = (a: Point, b: Point) => {
    const d = movement(a, b);
    return d !== null && d >= OUTSIDE_MIN && !spans.some((s) => overlaps(s, a.at, b.at));
  };
  const found: Stretch[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const d = movement(a, b);
    if (d === null || d < STRETCH_MIN) continue;
    const inside = spans.filter((s) => overlaps(s, a.at, b.at));
    if (inside.length === 0) continue;
    if (b.at - a.at > coveredBy(inside, a.at, b.at) + 120 || inside.some((s) => s.incomplete)) continue;
    const { model } = inside[0];
    const oneModel = inside.every((s) => s.model === model);
    const apart = inside.every((s, j) => inside.slice(j + 1).every((t) => s.end <= t.start || t.end <= s.start));
    const cost = sumAll(inside.map((s) => s.cost));
    const before = i > 0 && outsideMoved(points[i - 1], a);
    const after = i + 2 < points.length && outsideMoved(b, points[i + 2]);
    if (!oneModel || !apart || cost === null || before || after || !(cost > 0)) continue;
    const prior = found.filter((s) => s.model === model).map((s) => s.ppd);
    if (prior.length >= 3 && d > 2 * quartile(sorted(prior)) * cost + 1) continue;
    found.push({ model, ppd: d / cost });
  }
  return found;
}

/** What the stretches say about a vendor's models. */
export interface Weights {
  /** Unnormalised points per API-equivalent dollar, compared only for shared models. */
  raw: Record<string, number>;
  /** The weight of each model in its vendor's quota, 0.5 to 2; a model with no entry counts as 1. */
  w: Record<string, number>;
  /** The median raw points per cost over the models: the size of the plan in one number. */
  capacity: number | null;
}

const sorted = (v: number[]): number[] => [...v].sort((a, b) => a - b);
const quartile = (v: number[]): number => v[Math.floor((v.length - 1) / 4)];
const median = (v: number[]): number => {
  const n = v.length;
  return n % 2 === 1 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
};

/**
 * `stretches` are oldest first. Outside use can only add points, so the lower quartile of the last 20 is kept; when the
 * median is more than twice the lower quartile the estimate is unreliable and the model keeps 1.
 */
export function weights(all: readonly Stretch[]): Weights {
  const perModel = new Map<string, number[]>();
  for (const s of all) {
    const values = perModel.get(s.model);
    if (values) values.push(s.ppd);
    else perModel.set(s.model, [s.ppd]);
  }
  const raw: [string, number][] = [];
  for (const model of [...perModel.keys()].sort(byCodePoint)) {
    const last = perModel.get(model)!.slice(-KEEP);
    if (last.length < ENOUGH) continue;
    const v = sorted(last);
    const low = quartile(v);
    if (low > 0 && median(v) <= 2 * low) raw.push([model, low]);
  }
  if (raw.length === 0) return { raw: {}, w: {}, capacity: null };
  const capacity = median(sorted(raw.map(([, r]) => r)));
  return {
    raw: Object.fromEntries(raw),
    w: Object.fromEntries(raw.map(([m, r]) => [m, Math.min(2, Math.max(0.5, r / capacity))])),
    capacity,
  };
}

/** Whether a vendor's capacity moved enough to be a different plan. */
export const capacityChanged = (old: number, now: number): boolean =>
  old > 0 && now > 0 && (now / old > CAPACITY_JUMP || old / now > CAPACITY_JUMP);

/** Compare like with like: new models qualifying do not imply a different plan. */
export function sameModelsChanged(old: Weights, now: Weights): boolean {
  const ratios = Object.entries(old.raw).flatMap(([model, before]) => (Object.hasOwn(now.raw, model) ? [now.raw[model] / before] : []));
  return ratios.length > 0 && capacityChanged(1, median(sorted(ratios)));
}
