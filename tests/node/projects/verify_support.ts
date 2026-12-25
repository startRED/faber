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

/** A look at a folder where these files changed; null: gone, or too large to read. */
export const seenOf = (files: Record<string, string | null>) => ({
  changed: { base: '2'.repeat(40), files: Object.entries(files) },
  marks: Object.entries(files).map(([path, hash]) => [path, hash ?? 'gone'] as const),
});
/** A folder whose `lint` script is a linter (it selects) and whose `docs` script is a program of its own (it reads all). */
export const request = (folder: string, level: VerifyLevel, files: Record<string, string | null>, more: Partial<Request> = {}): Request => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'package.json'), '{"scripts":{"lint":"oxlint ui","docs":"node scripts/docs.mjs"}}');
  return { folder, level, commands: COMMANDS, ...seenOf(files), ...more };
};
export const verify = (verifier: Verifier, asked: Request, owner = ''): Promise<VerifyOutcome> =>
  verifier.start({ folder: asked.folder, owner, level: asked.level, request: async () => asked });
export const verdicts = (outcome: VerifyOutcome): string[] => outcome.checks.map((c) => `${c.command}: ${c.verdict}`);
export const checkOf = (outcome: VerifyOutcome, command: string) => outcome.checks.find((c) => c.command === command) ?? assert.fail(`${command} is missing`);

/** Waits until nothing goes on by itself any more: no file is read or written, for a few turns in a row. The clock of a test
 * moves only then, so a slow disk never sees time go by that its work had no part in. */
const quiet = async (): Promise<void> => {
  const end = Date.now() + 30_000;
  for (let still = 0; still < 20; ) {
    await turn();
    still = process.getActiveResourcesInfo().some((name) => /^(FS|FILEHANDLE|CLOSE)/i.test(name)) ? 0 : still + 1;
    assert.ok(Date.now() < end, 'the disk never came to rest');
  }
};
/** Lets `ms` go by, a second at a time, with the disk's own work done between. */
export const pass = async (clock: TestClock, ms: number, step = 1000): Promise<void> => {
  for (let at = 0; at < ms; at += step) {
    await quiet();
    clock.tick(step);
  }
  await quiet();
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
  for (const end = Date.now() + 30_000; !what() && Date.now() < end; ) await turn();
  assert.ok(what(), 'it never came');
};
