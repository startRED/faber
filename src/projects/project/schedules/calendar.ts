// Calendar rules for a scheduled prompt. A saved due time is an instant, even when its rule follows the local clock.
// The zone is the PC's unless another is passed.

import type { Recurrence } from '../../../shared/projects.ts';

const MINUTE_MS = 60_000;
const MAX_EVERY_MINUTES = 365 * 24 * 60;
const DAY_LIMIT = 8;
const DAY_MS = 24 * 3600 * 1000;

export interface Due {
  at: number;
  /** A recurring occurrence had more time to run than its grace period permits. */
  missed: boolean;
}

/** A clock on a wall: what it shows at an instant, as if that were a UTC instant, and back. */
export interface Zone {
  wall(instant: number): number;
  /** The first instant the clock shows `wall`; nothing for a time it jumps over. */
  earliest(wall: number): number | undefined;
}

export const localZone: Zone = {
  wall(instant) {
    const d = new Date(instant);
    return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
  },
  earliest(wall) {
    // The offsets in force around that time: whichever of them shows the wall time back gives a real instant.
    const offsets = [wall - DAY_MS, wall, wall + DAY_MS].map((probe) => this.wall(probe) - probe);
    const real = offsets.map((offset) => wall - offset).filter((instant) => this.wall(instant) === wall);
    return real.length === 0 ? undefined : Math.min(...real);
  },
};

const validAt = (at: number): boolean => at > 0 && !Number.isNaN(new Date(at).getTime());

export function valid(rule: Recurrence): boolean {
  if (rule.kind === 'once') return validAt(rule.at);
  if (rule.kind === 'every') return validAt(rule.from) && rule.minutes >= 1 && rule.minutes <= MAX_EVERY_MINUTES;
  return rule.hour < 24 && rule.minute < 60 && rule.weekdays >= 1 && rule.weekdays <= 0x7f;
}

type WallRule = Extract<Recurrence, { kind: 'localTime' }>;

/** The instant of the rule's time `offset` days from the day of `from`, when that day is one of its weekdays. */
function onDay(rule: WallRule, zone: Zone, from: number, offset: number): number | undefined {
  const day = Math.floor(zone.wall(from) / DAY_MS) + offset;
  // Sunday is bit 0, and day 0 of 1970 was a Thursday.
  if ((rule.weekdays & (1 << ((((day + 4) % 7) + 7) % 7))) === 0) return undefined;
  const wall = day * DAY_MS + (rule.hour * 60 + rule.minute) * MINUTE_MS;
  // The first instant when the clock turns back and the first valid minute if it jumps forward.
  for (let minutes = 0; minutes <= 24 * 60; minutes += 1) {
    const instant = zone.earliest(wall + minutes * MINUTE_MS);
    if (instant !== undefined) return instant;
  }
  return undefined;
}

/** The next eligible instant on or after `from`. */
export function next(rule: Recurrence, from: number, zone: Zone = localZone): number | undefined {
  if (!valid(rule)) return undefined;
  if (rule.kind === 'once') return rule.at >= from ? rule.at : undefined;
  if (rule.kind === 'every') {
    const step = rule.minutes * MINUTE_MS;
    const at = rule.from + Math.ceil(Math.max(from - rule.from, 0) / step) * step;
    return Number.isSafeInteger(at) ? at : undefined;
  }
  for (let offset = 0; offset <= DAY_LIMIT; offset += 1) {
    const at = onDay(rule, zone, from, offset);
    if (at !== undefined && at >= from) return at;
  }
  return undefined;
}

function latest(rule: Recurrence, cursor: number, now: number, zone: Zone): number | undefined {
  if (rule.kind === 'once') return rule.at >= cursor && rule.at <= now ? rule.at : undefined;
  if (rule.kind === 'every') {
    const elapsed = now - rule.from;
    const step = rule.minutes * MINUTE_MS;
    return elapsed < 0 ? undefined : rule.from + Math.floor(elapsed / step) * step;
  }
  for (let offset = 0; offset <= DAY_LIMIT; offset += 1) {
    const at = onDay(rule, zone, now, -offset);
    if (at !== undefined && at <= now) return at;
  }
  return undefined;
}

/** Only the latest occurrence can catch up. Older occurrences do not accumulate while Faber is closed. */
export function due(rule: Recurrence, cursor: number, now: number, graceMs: number, zone: Zone = localZone): Due | undefined {
  if (!valid(rule) || cursor > now) return undefined;
  const at = latest(rule, cursor, now, zone);
  return at !== undefined && at >= cursor ? { at, missed: now - at > Math.max(graceMs, 0) } : undefined;
}
