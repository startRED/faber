import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import type { TestClock } from '../../../src/lib/clock.ts';
import type { Request, Runner, Spec, Started, Verifier } from '../../../src/projects/verify.ts';
import type { VerifyLevel, VerifyOutcome } from '../../../src/shared/projects.ts';

/** What a program does: what it prints and its exit code; null never ends. */
export type Says = readonly [output: string, code: number | null];
export interface Fake extends Runner {
  readonly script: Record<string, Says>;
  /** What a program does the first time only: a check that fails once. */
  readonly once: Record<string, Says>;
  /** Every command line started, in order. */
  readonly started: string[];
  /** The programs asked to end or left to. */
  ended: number;
  /** What the game guard asked of each check's processor share, in order. */
  readonly capped: boolean[];
  /** The memory cap each check was started with. */
  readonly memories: (number | undefined)[];
  /** The peak every check tells, when set. */
  peak?: number;
  /** Hears each start, before the check runs. */
  onStart?: (line: string) => void;
}

export async function* printed(...texts: string[]): AsyncGenerator<Uint8Array> {
  for (const text of texts) yield Buffer.from(text);
}
/** A pipe something holds open for ever. */
export const silent = (): AsyncIterable<Uint8Array> => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) });

/** A runner that starts nothing: each command prints what the script says and ends with its code. */
export const fake = (script: Record<string, Says>): Fake => {
  const me: Fake = {
    script, once: {}, started: [], ended: 0, capped: [], memories: [],
    async start({ program, args, memory }: Spec): Promise<Started> {
      const line = [program, ...args].join(' ');
      me.started.push(line);
      me.memories.push(memory);
      me.onStart?.(line);
      const said = me.once[line] ?? me.script[line];
      delete me.once[line];
      if (!said) throw new Error('unknown program');
      const [output, code] = said;
      const exit = Promise.withResolvers<number | null>();
      if (code !== null) exit.resolve(code);
      let live = true;
      return {
        stdout: printed(output), stderr: printed(), exit: exit.promise, peak: () => me.peak,
        stop() {
          if (live) me.ended++;
          live = false;
          exit.resolve(null);
        },
        throttle: (game) => (me.capped.push(game), true),
      };
    },
  };
  return me;
};

export const COMMANDS = ['npm run lint', 'npm run docs', 'cargo fmt --all --check', 'cargo t --claims'];
export const passing = (more: Record<string, Says> = {}): Fake =>
  fake({ 'npm run lint': ['Found 0 warnings and 0 errors.', 0], 'npm run docs': ['docs ok', 0], 'cargo fmt --all --check': ['', 0], 'cargo t --claims': ['claims ok', 0], ...more });

/** A folder whose `lint` script is a linter (it selects) and whose `docs` script is a program of its own (it reads all). */
export const request = (folder: string, level: VerifyLevel, files: Record<string, string | null>, more: Partial<Request> = {}): Request => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'package.json'), '{"scripts":{"lint":"oxlint ui","docs":"node scripts/docs.mjs"}}');
  return { folder, level, commands: COMMANDS, changed: { base: '2'.repeat(40), files: Object.entries(files) }, ...more };
};
export const verify = (verifier: Verifier, asked: Request, owner = ''): Promise<VerifyOutcome> =>
  verifier.start({ folder: asked.folder, owner, level: asked.level, request: async () => asked });
export const verdicts = (outcome: VerifyOutcome): string[] => outcome.checks.map((c) => `${c.command}: ${c.verdict}`);
export const checkOf = (outcome: VerifyOutcome, command: string) => outcome.checks.find((c) => c.command === command) ?? assert.fail(`${command} is missing`);

/** Lets `ms` go by, a second at a time, with the disk's own work done between. */
export const pass = async (clock: TestClock, ms: number, step = 1000): Promise<void> => {
  for (let at = 0; at < ms; at += step) {
    for (let i = 0; i < 20; i++) await turn();
    clock.tick(step);
  }
  for (let i = 0; i < 20; i++) await turn();
};
/** Lets time go by until `work` ends, at most an hour. */
export const ended = async <T>(clock: TestClock, work: Promise<T>): Promise<T> => {
  let over = false;
  void work.then(() => (over = true), () => (over = true));
  for (let s = 0; s < 3600 && !over; s++) await pass(clock, 1000);
  assert.ok(over, 'it never ended');
  return work;
};
/** Waits for `what` without letting the clock move. */
export const until = async (what: () => boolean): Promise<void> => {
  for (let i = 0; i < 20_000 && !what(); i++) await turn();
  assert.ok(what(), 'it never came');
};
