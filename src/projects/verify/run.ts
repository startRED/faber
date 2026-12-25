// One check as a process: started with no shell and no window, inside its own kill-on-close job and below normal priority,
// its output streamed to the run's log on disk. Only a bounded head and tail of the output stay in memory, for the readers of
// its failures, and they go when the check ends.
import type { Clock } from '../../lib/clock.ts';
import { asciiLower } from '../../lib/text.ts';
import { CLAUDE_SESSION_VARS } from '../../core/signals.ts';
import { spawn, type NativeChild } from '../../native/index.ts';
import { type Cli, resolveCli } from '../../store/cli.ts';
import { isFile } from '../../store/permissions/disk.ts';
import { fileName, WINDOWS } from '../../store/permissions/path.ts';
import { nodeTool } from '../own_launch.ts';
import { readFileSync } from 'node:fs';
import { holdBudget } from './budget.ts';
import type { Log } from './log.ts';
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
  start(spec: Spec): Promise<Started>;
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

export const realRunner = (clock: Clock): Runner => ({
  async start({ program, args, cwd, env, memory }) {
    const path = env.find(([name]) => asciiLower(name) === 'path')?.[1] ?? process.env.PATH ?? '';
    const { command, prefix } = programFor(program, path);
    const budget = holdBudget();
    try {
      const child = await spawn({
        file: command,
        args: [...prefix, ...args],
        cwd,
        // The PC's build budget first, so a project's own variables can still set another. A check runs as in the person's own
        // terminal, never as a tool of the session Faber came from.
        env: { ...budget.env, ...Object.fromEntries(env), ...Object.fromEntries(CLAUDE_SESSION_VARS.map((name) => [name, null])) },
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

export class Capture {
  readonly #head: Uint8Array[] = [];
  #tail: Uint8Array[] = [];
  #room = HEAD;
  #kept = 0;
  #skipped = 0;

  push(bytes: Uint8Array): void {
    const take = Math.min(this.#room, bytes.length);
    if (take > 0) this.#head.push(bytes.subarray(0, take));
    this.#room -= take;
    if (take === bytes.length) return;
    this.#tail.push(bytes.subarray(take));
    this.#kept += bytes.length - take;
    let whole = 0;
    while (this.#kept > TAIL) {
      const first = this.#tail[whole] ?? new Uint8Array();
      const cut = Math.min(first.length, this.#kept - TAIL);
      this.#kept -= cut;
      this.#skipped += cut;
      if (cut === first.length) whole++;
      else this.#tail[whole] = first.subarray(cut);
    }
    if (whole > 0) this.#tail = this.#tail.slice(whole);
  }

  text(): string {
    const [head, tail] = [this.#head, this.#tail].map((part) => Buffer.concat(part).toString());
    if (this.#skipped === 0) return Buffer.concat([...this.#head, ...this.#tail]).toString();
    return `${head}\n... (${this.#skipped} bytes left out here; the log has them)\n${keyless(tail ?? '')}`;
  }

  /** The bytes held, never more than the head and the tail. */
  get held(): number {
    return HEAD - this.#room + this.#kept;
  }
}

/** The tail without the rest of a private key whose header was left out before it: no scan could know those lines. */
function keyless(tail: string): string {
  const end = /-----END [A-Z ]*PRIVATE KEY-----/.exec(tail);
  if (!end || /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(tail.slice(0, end.index))) return tail;
  return `[lines withheld: they look like a secret]${tail.slice(end.index + end[0].length)}`;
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
}

/** Runs one check to its end or its deadline, with every byte it prints going to `log`. */
export async function check(runner: Runner, spec: Spec, log: Log, { deadline, clock, stop, guard }: Limits): Promise<Ran> {
  if (stop.aborted) throw new Stopped();
  const began = clock.steady();
  const took = (): number => Math.floor(clock.steady() - began);
  let started: Started;
  try {
    started = await runner.start(spec);
  } catch (e) {
    const refused = e instanceof Error ? e.message : String(e);
    await log.line(`could not start: ${refused}`);
    return { exit: null, output: '', millis: took(), refused, timedOut: false };
  }
  const capture = new Capture();
  const done = new AbortController();
  const over = AbortSignal.any([stop, done.signal]);
  const pump = async (pipe: AsyncIterable<Uint8Array>): Promise<void> => {
    try {
      for await (const chunk of pipe) {
        if (over.aborted) return;
        capture.push(chunk);
        await log.write(chunk);
      }
    } catch {
      // A pipe that broke has nothing more to say; the exit code tells how the check ended.
    }
  };
  const read = Promise.all([pump(started.stdout), pump(started.stderr)]);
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
    const peak = started.peak?.();
    return { exit: code === 'late' ? null : code, output: capture.text(), millis: took(), timedOut: code === 'late', ...(peak !== undefined && { peak }) };
  } finally {
    done.abort();
    started.stop();
  }
}
