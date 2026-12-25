// RAM admission: a Cargo build starts when the memory it is expected to take fits in what the machine has free, so two
// builds run together only when both fit. A build whose peak is not known yet runs alone. Idle it holds nothing: a waiting
// build reads the free memory every `EVERY`.
import { freemem } from 'node:os';
import type { Clock } from '../../lib/clock.ts';
import { Stopped } from './waiting.ts';

const GB = 2 ** 30;
/** What stays free for the person, past every admitted build. */
export const RESERVE: number = 2 * GB;
/** How often a waiting build reads the free memory again, besides when a build ends. */
const EVERY = 2000;
/** The smallest memory cap a check's job gets. */
export const FLOOR: number = GB;

/** The free memory now, in bytes, or none when it cannot be told. */
export type Free = () => number | undefined;
/** The machine's available memory, the way the system reports it. */
export const freeMemory: Free = () => freemem() || undefined;

/**
 * The memory cap of a check's job: half again the most its kept runs held, or what is free past the person's reserve when
 * that is more, and at least `FLOOR`. So a check is never capped under what it usually takes, and only a run far past it
 * fails instead of pushing the PC into paging. A check with no kept peak runs uncapped: nothing tells yet what it needs.
 */
export function cap(peak: number | undefined, free: number | undefined): number | undefined {
  if (peak === undefined) return undefined;
  const room = Math.max((free ?? 0) - RESERVE, 0);
  return Math.min(Math.max(peak + Math.floor(peak / 2), room, FLOOR), Number.MAX_SAFE_INTEGER);
}

export interface Admission {
  /** Waits until a build expected to take `need` bytes at most fits, after every build that came before it. Answers what
   * gives its place back; rejects with `Stopped` when `stop` fires first. */
  admit(need: number | undefined, free: Free, stop: AbortSignal): Promise<() => void>;
}

export function admission(clock: Clock): Admission {
  /** The builds waiting, in the order they came: only the first may start, so a big one is never passed for ever. */
  const line: symbol[] = [];
  const wakes = new Set<() => void>();
  let builds = 0;
  /** Builds running with no known peak: while one runs, no other starts. */
  let unknown = 0;
  let reserved = 0;
  const wake = (): void => {
    const now = [...wakes];
    for (const go of now) go();
  };
  // The free memory already counts what the running builds use now, so their reserve is counted twice while they run:
  // less overlap, never more.
  const fits = (need: number | undefined, free: Free): boolean => {
    if (builds === 0) return true;
    const now = unknown === 0 && need !== undefined ? free() : undefined;
    return now !== undefined && reserved + (need ?? 0) + RESERVE <= now;
  };
  const turn = (stop: AbortSignal): Promise<void> =>
    new Promise((go) => {
      const over = (): void => {
        wakes.delete(over);
        stop.removeEventListener('abort', over);
        cancel();
        go();
      };
      const cancel = clock.after(EVERY, over);
      wakes.add(over);
      stop.addEventListener('abort', over, { once: true });
    });
  return {
    async admit(need, free, stop) {
      const ticket = Symbol('build');
      line.push(ticket);
      try {
        while (!stop.aborted) {
          if (line[0] !== ticket || !fits(need, free)) {
            await turn(stop);
            continue;
          }
          builds++;
          if (need === undefined) unknown++;
          else reserved += need;
          let held = true;
          return () => {
            if (!held) return;
            held = false;
            builds--;
            if (need === undefined) unknown--;
            else reserved -= need;
            wake();
          };
        }
        throw new Stopped();
      } finally {
        line.splice(line.indexOf(ticket), 1);
        // The next one in line may fit too.
        wake();
      }
    },
  };
}
