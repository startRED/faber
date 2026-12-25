// One check as a process: started with no shell and no window, inside its own kill-on-close job and below normal priority,
// its output streamed to the run's log on disk. Only a bounded head and tail of the output stay in memory, for the readers of
// its failures, and they go when the check ends.
import type { Clock } from '../../lib/clock.ts';
import { workers } from '../../lib/workers.ts';
import { asciiLower } from '../../lib/text.ts';
import { IDENTITY_VARS } from '../../core/proc.ts';
import { CLAUDE_SESSION_VARS } from '../../core/signals.ts';
import { spawn, type NativeChild } from '../../native/index.ts';
import type { EnvChanges } from '../../native/types.ts';
import { type Cli, resolveCli } from '../../store/cli.ts';
import { isFile } from '../../store/permissions/disk.ts';
import { fileName, WINDOWS } from '../../store/permissions/path.ts';
import { nodeTool } from '../own_launch.ts';
import { readFileSync } from 'node:fs';
import { holdBudget } from './budget.ts';
import type { Log } from './log.ts';
import { Cleaner, limited, type RunJobs } from './clean.ts';
import { pause, Stopped, until } from './waiting.ts';

/** One command to start: the program by its bare name (found on the `PATH` of `env`), its arguments, where it runs and what it
 * adds to the engine's environment. */
export interface Spec {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: readonly (readonly [name: string, value: string])[];
  /** The most memory the check's processes may commit together, in bytes (admit.ts); none leaves it uncapped. */
  readonly memory?: number | undefined;
}

/** A started check: its two pipes and its end. */
export interface Started {
  readonly stdout: AsyncIterable<Uint8Array>;
  readonly stderr: AsyncIterable<Uint8Array>;
  /** The exit code, null when it ended without one. Never rejects. */
  readonly exit: Promise<number | null>;
  /** Asks for its end, at once and with everything it started; `confirmed` proves it. Doing it again does nothing. */
  stop(): void;
  /** True only after every owned process has ended, false when that cannot be known; absent for runners that start none. */
  readonly confirmed?: Promise<boolean>;
  /** Caps the check's processor share while a game is in front (true) or lifts the cap (false), saying whether it took. */
  throttle?(game: boolean): boolean;
  /** The most memory the check and what it started held at once, in bytes, when it can tell. */
  peak?(): number | undefined;
}

/** Whether a game or another full-screen app is in front of the person, so no new check starts and a running one is held. */
export type Guard = () => Promise<boolean>;
/** The processor share, in percent of the whole machine, a check keeps while a game is in front. */
export const GAME_CPU = 10;
/** How often the guard is read while a run waits for a game to end or a check runs; never while idle. */
export const GUARD_EVERY = 5000;

/** Starts checks. Tests give one that starts nothing. */
export interface Runner {
  /** Rejects with why it could not start, in words. */
  start(spec: Spec, jobs?: RunJobs, stop?: AbortSignal): Promise<Started>;
}

// ----- The real runner -----

/** Programs that are shells: a check never runs one. */
const SHELLS = ['cmd', 'powershell', 'pwsh', 'sh', 'bash', 'wscript', 'cscript'];

const readText = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

/** The program behind a name, resolved like the CLIs are (an npm `.cmd` shim becomes `node script.js`). Throws why not. */
export function programFor(program: string, path: string, computer = { windows: WINDOWS, exists: isFile, read: readText }): Cli {
  const cli = resolveCli(program, path, computer) ?? nodeTool(program, path, computer.windows, computer.exists);
  if (!cli) throw new Error(`${program} is not on the PATH`);
  const command = asciiLower(cli.command);
  const name = (fileName(command) ?? '').replace(/(?!^)\.[^.]*$/, '');
  if (SHELLS.includes(name) || /\.(?:cmd|bat)$/.test(command)) throw new Error('a check never runs a shell');
  return cli;
}

/** Ends what a check started and waits until nothing of it is left. A failed query never drops the tree: it is asked again. */
export async function confirmTree(tree: { finish(): Promise<boolean> }, clock: Clock): Promise<void> {
  while (!(await tree.finish())) await new Promise<void>((go) => clock.after(1000, go));
}

function over(child: NativeChild, release: () => void, clock: Clock): Started {
  const stopped = Promise.withResolvers<null>();
  let most = 0;
  const peak = (): number | undefined => {
    try {
      most = Math.max(most, child.tree.peakMemory());
    } catch {
      // The tree is closed: what was read before stands.
    }
    return most || undefined;
  };
  // Windows gives an exit code as an unsigned number; a crash reads as the negative one tools print.
  const ended = child.exited.then((code) => code | 0, () => null);
  const gone = (async (): Promise<number | null> => {
    const code = await Promise.race([ended, stopped.promise]);
    peak();
    try {
      await confirmTree(child.tree, clock);
    } finally {
      peak();
    }
    return code;
  })();
  // The pipes are closed only after the check's own reader let go and nothing can write to them.
  void Promise.allSettled([gone, stopped.promise]).then(() => {
    child.close();
    release();
  });
  return {
    stdout: child.stdout,
    stderr: child.stderr,
    exit: gone.catch(() => null),
    confirmed: gone.then(() => true, () => false),
    stop: () => stopped.resolve(null),
    peak,
    throttle(game) {
      try {
        child.tree.setCpuCap(game ? GAME_CPU : null);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** The PC's build budget first, so a project's own variables can still set another. A check runs as in the person's own terminal,
 * never as a tool of the session Faber came from, nor able to speak as it. */
export const checkEnv = (budget: EnvChanges, own: readonly (readonly [string, string])[]): EnvChanges => ({
  ...budget, ...Object.fromEntries(own), ...Object.fromEntries([...IDENTITY_VARS, ...CLAUDE_SESSION_VARS].map((name) => [name, null])),
});

export const realRunner = (clock: Clock): Runner => ({
  async start({ program, args, cwd, env, memory }, jobs = limited(workers(), clock), stop) {
    const path = env.find(([name]) => asciiLower(name) === 'path')?.[1] ?? process.env.PATH ?? '';
    const lookup = jobs.run('programFor', program, path);
    const { command, prefix } = await (stop ? until(lookup, stop) : lookup);
    stop?.throwIfAborted();
    const budget = holdBudget();
    try {
      const child = await spawn({
        file: command,
        args: [...prefix, ...args],
        cwd,
        env: checkEnv(budget.env, env),
        belowNormal: true,
        endTreeWithRoot: false,
        ...(memory !== undefined && { memoryCap: memory }),
      });
      // Nothing is ever typed into a check.
      child.stdin.end();
      return over(child, budget.release, clock);
    } catch (e) {
      budget.release();
      throw e;
    }
  },
});

// ----- One check -----

/** What the readers get of an output: its first and its last bytes, and how many were left out between. */
const HEAD = 256 * 1024;
const TAIL = 768 * 1024;

/** The kept bytes in memory of their own, so a check that prints in tiny pieces costs neither time nor a list of them. */
export class Capture {
  #head = Buffer.alloc(0);
  #used = 0;
  /** The last bytes past the head, written round and round. */
  #tail = Buffer.alloc(0);
  #past = 0;

  push(bytes: Uint8Array): void {
    const take = Math.min(HEAD - this.#used, bytes.length);
    if (this.#used + take > this.#head.length) {
      const larger = Buffer.allocUnsafe(Math.min(HEAD, Math.max(this.#used + take, this.#head.length * 2, 4096)));
      this.#head.copy(larger, 0, 0, this.#used);
      this.#head = larger;
    }
    this.#head.set(bytes.subarray(0, take), this.#used);
    this.#used += take;
    if (take === bytes.length) return;
    if (this.#tail.length === 0) this.#tail = Buffer.allocUnsafe(TAIL);
    const rest = bytes.subarray(take);
    const last = rest.subarray(-TAIL);
    const at = (this.#past + rest.length - last.length) % TAIL;
    const first = last.subarray(0, TAIL - at);
    this.#tail.set(first, at);
    this.#tail.set(last.subarray(first.length), 0);
    this.#past += rest.length;
  }

  text(): string {
    const head = this.#head.subarray(0, this.#used);
    const at = this.#past % TAIL;
    if (this.#past <= TAIL) return Buffer.concat([head, this.#tail.subarray(0, this.#past)]).toString();
    const tail = Buffer.concat([this.#tail.subarray(at), this.#tail.subarray(0, at)]);
    return `${head.toString()}\n... (${this.#past - TAIL} bytes left out here; the log has them)\n${tail.toString()}`;
  }

  /** The bytes held, never more than the head and the tail. */
  get held(): number {
    return this.#used + Math.min(this.#past, TAIL);
  }
}

/** How one check ended. */
export interface Ran {
  /** Null: it did not finish (it ran out of time) or ended without a code. */
  readonly exit: number | null;
  readonly output: string;
  readonly millis: number;
  /** Why it could not start, when it did not. */
  readonly refused?: string;
  readonly timedOut: boolean;
  /** The most memory it held at once, in bytes, when the runner could tell. */
  readonly peak?: number;
}

/** How long the pipes are still read once the check itself exited. */
const GRACE = 2000;

export interface Limits {
  readonly deadline: number;
  readonly clock: Clock;
  /** Ends the check with the run: `check` then rejects with `Stopped`. */
  readonly stop: AbortSignal;
  /** With it, the check's processor share is capped while a game is in front and freed when it goes. */
  readonly guard?: Guard | undefined;
  /** Where a large output is scanned; without it, here. */
  readonly jobs?: RunJobs | undefined;
}

/** Runs one check to its end or its deadline. What it prints goes to `log`, but for the lines that look like a secret. */
export async function check(runner: Runner, spec: Spec, log: Log, { deadline, clock, stop, guard, jobs }: Limits): Promise<Ran> {
  if (stop.aborted) throw new Stopped();
  const began = clock.steady();
  const took = (): number => Math.floor(clock.steady() - began);
  let started: Started;
  try {
    started = await runner.start(spec, jobs, stop);
  } catch (e) {
    if (stop.aborted) throw new Stopped();
    const refused = e instanceof Error ? e.message : String(e);
    await log.line(`could not start: ${refused}`);
    return { exit: null, output: '', millis: took(), refused, timedOut: false };
  }
  const capture = new Capture();
  const done = new AbortController();
  const over = AbortSignal.any([stop, done.signal]);
  const keep = (bytes: Uint8Array): Promise<void> => {
    if (!done.signal.aborted) capture.push(bytes);
    return log.write(bytes);
  };
  const pump = async (from: AsyncIterable<Uint8Array>, to: Cleaner): Promise<void> => {
    try {
      for await (const chunk of from) {
        if (over.aborted) return;
        await to.push(chunk);
      }
    } catch {
      // A pipe that broke has nothing more to say; the exit code tells how the check ended.
    }
    await to.end();
  };
  const pipes = [started.stdout, started.stderr].map((from) => ({ from, to: new Cleaner(keep, jobs) }));
  const read = Promise.all(pipes.map(({ from, to }) => pump(from, to)));
  const work = async (): Promise<number | null> => {
    const code = await started.exit;
    // Something the check started may still hold its pipes (off Windows no job ends it): what it printed by now is read, and
    // the check ends with its own code instead of waiting for its deadline.
    await Promise.race([read, pause(clock, GRACE, over)]);
    return code;
  };
  // Time spent capped for a game does not count against the deadline: a check slowed on purpose is no failure.
  let held = 0;
  const hold = async (inFront: Guard, throttle: (game: boolean) => boolean): Promise<never> => {
    for (let capped = false; ; ) {
      const game = await inFront();
      // A cap Windows refused is asked again at the next reading.
      if (game !== capped && !over.aborted && throttle(game)) capped = game;
      await pause(clock, GUARD_EVERY, over);
      if (capped) held += GUARD_EVERY;
    }
  };
  const expiry = async (): Promise<'late'> => {
    for (;;) {
      const left = began + deadline + held - clock.steady();
      if (left <= 0) return 'late';
      await pause(clock, left, over);
    }
  };
  // Whatever still waits when the check ended is let go below, and nobody hears it.
  const unheard = <T>(waiting: Promise<T>): Promise<T> => (waiting.catch(() => {}), waiting);
  try {
    if (guard && started.throttle) unheard(hold(guard, (game) => started.throttle?.(game) ?? false));
    const code = await until(Promise.race([unheard(work()), unheard(expiry())]), stop);
    if (code === 'late') started.stop();
    const peak = started.peak?.();
    // A pipe something still holds, or a check out of time: what it printed by now counts, its unfinished line too.
    await until(Promise.all(pipes.map(({ to }) => to.end())), stop);
    return { exit: code === 'late' ? null : code, output: capture.text(), millis: took(), timedOut: code === 'late', ...(peak !== undefined && { peak }) };
  } finally {
    done.abort();
    started.stop();
  }
}
