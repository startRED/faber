// The engine's one loop, watched. Every command, timer and word of a CLI runs on it, so one piece of work that keeps it for
// long freezes the screen with no error: a click changes the crumb but the conversation never shows. Work that takes `SLOW`
// or more adds a line to `engine-slow.log` in the data folder, the file Faber 2.0 keeps for its engine's lock:
//
//   1795644021 waited=0ms held=2310ms at=command open            that work itself kept the loop
//   1795644021 waited=2310ms held=0ms at=command open, timer ...  the loop was kept while these were under way (one of them,
//                                                                after an `await`, when it is no longer known which)
//
// Cost: two clock reads for each command, timer and piece of a CLI's output, and one short timer while such work is under
// way. A quiet engine has no timer here at all, and the file is written only when something was slow.
import { appendFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** A person notices a click this late, so work this long gets a line. */
export const SLOW = 200;
/** The file starts over past this size, its older lines kept once in `engine-slow.old.log`. */
export const MAX_BYTES = 64 * 1024;
export const FILE = 'engine-slow.log';
/** How often the loop is looked at while something is under way. */
const BEAT = 50;
/** A command that takes longer waits for a person or a program: it no longer keeps the beat going. */
const PATIENCE = 10_000;
/** A line names no more than this many pieces of work, the newest first. */
const NAMES = 3;

/** The parts of a clock the watch uses; a test brings its own. */
export interface Beats {
  now(): number;
  after(ms: number, then: () => void): void;
}
const realBeats: Beats = {
  now: () => performance.now(),
  after: (ms, then) => void setTimeout(then, ms).unref(),
};

export interface LoopWatch {
  /** Runs `work` under a name, given only when it is needed. A promise it answers is under way until it settles. */
  run<T>(name: string | (() => string), work: () => T): T;
}

type Name = string | (() => string);
const said = (name: Name): string => (typeof name === 'string' ? name : name());

export const loopWatch = (tell: (waited: number, held: number, at: string) => void, beats: Beats = realBeats): LoopWatch => {
  /** Commands and timers whose promise has not settled, by when they began. */
  const open = new Map<object, { name: Name; since: number }>();
  /** What ran since the last beat. */
  let recent = new Set<Name>();
  let beating = false;
  /** What was told already of the work that runs now, so work inside other work makes one line. */
  let told = 0;
  /** The same since the last beat. */
  let toldSince = 0;

  const beat = (): void => {
    beating = true;
    const due = beats.now() + BEAT;
    beats.after(BEAT, () => {
      beating = false;
      const now = beats.now();
      const waited = now - due - toldSince;
      if (waited >= SLOW) {
        const names = [...[...recent].reverse(), ...[...open.values()].reverse().map(({ name }) => name)].map(said);
        tell(waited, 0, [...new Set(names)].slice(0, NAMES).join(', '));
      }
      recent = new Set();
      toldSince = 0;
      for (const [key, { since }] of open) if (now - since > PATIENCE) open.delete(key);
      if (open.size > 0) beat();
    });
  };

  return {
    run(name, work) {
      recent.add(name);
      if (!beating) beat();
      const outer = told;
      told = 0;
      const since = beats.now();
      try {
        const answer = work();
        if (answer instanceof Promise) {
          const key = {};
          open.set(key, { name, since });
          const over = (): void => {
            if (!open.delete(key)) return;
            // The rest of this turn of the loop is still its own.
            recent.add(name);
          };
          answer.then(over, over);
        }
        return answer;
      } finally {
        const held = beats.now() - since - told;
        if (held >= SLOW) {
          tell(0, held, said(name));
          told += held;
          toldSince += held;
        }
        told += outer;
      }
    },
  };
};

/** One line, whatever the name holds. */
export const slowLine = (secs: number, waited: number, held: number, at: string): string =>
  `${secs} waited=${Math.round(waited)}ms held=${Math.round(held)}ms at=${at.replace(/\s+/g, ' ').slice(0, 200)}\n`;

/** Best effort: a log that cannot be written changes nothing else. */
export const writeSlow = (dataDir: string, line: string): void => {
  const file = join(dataDir, FILE);
  try {
    if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES) renameSync(file, join(dataDir, 'engine-slow.old.log'));
    appendFileSync(file, line);
  } catch {
    // Said nowhere, stops nothing.
  }
};

/** The watch of this process's engine; a process without one (the command line) runs its work bare. */
let current: LoopWatch | undefined;

/** Keeps the log in `dataDir` until the answer is called. */
export const watchLoop = (dataDir: string): (() => void) => {
  const own = loopWatch((waited, held, at) => writeSlow(dataDir, slowLine(Math.floor(Date.now() / 1000), waited, held, at)));
  current = own;
  return () => {
    if (current === own) current = undefined;
  };
};

/** Runs `work` on the loop under a name the log can say. */
export const named = <T>(name: Name, work: () => T): T => (current ? current.run(name, work) : work());

/** A timer has no name of its own: the start of its code says which one it is. */
export const timerName = (then: () => void): (() => string) => () => `timer ${String(then).slice(0, 120)}`;
