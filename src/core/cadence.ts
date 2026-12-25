// When to read each vendor's quota: a plain schedule over explicit times, so it is tested with a fake clock. The readings
// themselves cost no model tokens; this only decides how often to ask.
//
// Faber reads when it starts and then every 15 minutes; a vendor with a turn running, or still counting Faber's own use
// for `FAST_FOR` after one, is read once its reading is older than its gap instead. Events in between (a request ended,
// the window gained focus, the PC woke up) may ask for an earlier reading, but all of them share ONE debounce per vendor.
import type { Vendor } from '../shared/model.ts';

/** How often the loop looks at the clock. */
export const TICK = 30;
/** Between two timed readings (docs/product/quota-pacing.md). */
export const EVERY = 15 * 60;
/** The shared debounce of event readings: at least this long since the last reading. */
export const CLAUDE_GAP = 5 * 60;
export const CODEX_GAP = 60;
/** With no turn running, a vendor still counting is read at its gap for at most this long. */
export const FAST_FOR = 30 * 60;
/** A loop that was not heard from for this long slept with the PC. */
const SLEPT = 3 * TICK;

export const gap = (vendor: Vendor): number => (vendor === 'codex' ? CODEX_GAP : CLAUDE_GAP);

export type Reason = 'start' | 'timer' | 'wake';

export class Cadence {
  private lastRead = new Map<Vendor, number>();
  private lastTick: number | null = null;

  /** Takes the reading if the last one is at least `gap` seconds old (or there is none, or the clock went back). */
  private take(vendor: Vendor, now: number, gap: number): boolean {
    const last = this.lastRead.get(vendor);
    const due = last === undefined || !(now - last >= 0 && now - last < gap);
    if (due) this.lastRead.set(vendor, now);
    return due;
  }

  /** The loop's look at the clock: who is due, and why. */
  tick(now: number, vendors: readonly Vendor[]): [Vendor, Reason][] {
    return this.tickCounting(now, vendors, []);
  }

  /** The same look, told which vendors to follow closely: their timed reading comes after the vendor's gap. */
  tickCounting(now: number, vendors: readonly Vendor[], counting: readonly Vendor[]): [Vendor, Reason][] {
    const woke = this.lastTick !== null && !(now - this.lastTick >= 0 && now - this.lastTick < SLEPT);
    this.lastTick = now;
    const due: [Vendor, Reason][] = [];
    for (const v of vendors) {
      const [reason, wait]: [Reason, number] = !this.lastRead.has(v)
        ? ['start', 0]
        : woke
          ? ['wake', gap(v)]
          : ['timer', counting.includes(v) ? gap(v) : EVERY];
      if (this.take(v, now, wait)) due.push([v, reason]);
    }
    return due;
  }

  /** Something happened that makes the readings worth refreshing: who should be read now. */
  event(now: number, vendors: readonly Vendor[]): Vendor[] {
    return vendors.filter((v) => this.take(v, now, gap(v)));
  }

  /** The window gained focus: read, unless one was taken lately. */
  attention(now: number, vendors: readonly Vendor[], visible: boolean, focused: boolean): Vendor[] {
    return visible && focused ? this.event(now, vendors) : [];
  }
}
