// A real child process as the drivers see one. The child and its tree come from `src/native`, which starts the unmodified CLI
// inside its own job and never through a shell.
import { win32 } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { named } from '../lib/slow.ts';
import type { NativeChild, ProcessIdentity, ProcessInfo } from '../native/types.ts';
import { type DriverProcess, LineSplitter, STDERR_KEPT, WriteError } from './process.ts';
import { systemTimers, type Timers, within } from './runner.ts';

/** The part of a native child this file uses. */
export type Child = Pick<NativeChild, 'stdin' | 'stdout' | 'stderr' | 'exited' | 'kill' | 'close' | 'tree'>;

const LF = 10;
const QUEUE_BYTES = 1024 * 1024;
/** How long an ended process has to say its code. */
const CODE_MS = 1_000;
const CONSOLE = 'conhost.exe';
type Processes = () => Promise<readonly ProcessInfo[]>;
type ProgramsNamed = (name: string) => Promise<readonly string[]>;

/** What writes the CLI's input. A stream that was already closed took nothing; any other failure may have cut a line. */
const writer =
  (stdin: Writable) =>
  (line: string): Promise<void> =>
    new Promise((resolve, reject) => {
      if (!stdin.writable) return reject(new WriteError(false));
      stdin.write(line, (error) => (error ? reject(new WriteError(true)) : resolve()));
    });

/** Lines until the output ends or stops being text. */
const readLines = (stdout: Readable, onLine: (line: string) => void, onEnd: () => void): void => {
  const splitter = new LineSplitter();
  let over = false;
  const end = (): void => {
    if (over) return;
    over = true;
    onEnd();
  };
  const hear = (chunk: Buffer): void => {
    if (over) return;
    try {
      // One line at a time, so those before one that is no text are still heard.
      for (let from = 0, to = 0; from < chunk.length; from = to) {
        to = chunk.indexOf(LF, from) + 1 || chunk.length;
        for (const line of splitter.feed(chunk.subarray(from, to))) onLine(line);
      }
    } catch {
      end();
    }
  };
  stdout.on('data', (chunk: Buffer) => named("output of an AI's CLI", () => hear(chunk)));
  stdout.on('end', () => {
    if (over) return;
    try {
      const last = splitter.end();
      if (last !== undefined) onLine(last);
    } catch {
      // The last piece was no text.
    }
    end();
  });
  stdout.on('error', end);
  stdout.on('close', end);
};

const systemConsoles = async (listed: readonly ProcessInfo[], programsNamed: ProgramsNamed): Promise<boolean> => {
  const windows = process.env['SystemRoot'];
  if (!windows || !win32.isAbsolute(windows)) return false;
  const expected = win32.join(windows, 'System32', CONSOLE).toLowerCase();
  // The addon returns paths without PIDs, so every instance must be accounted for and trusted.
  const paths = await programsNamed(CONSOLE);
  return paths.length > 0 && paths.length === listed.filter((one) => one.name.toLowerCase() === CONSOLE).length && paths.every((path) => path.toLowerCase() === expected);
};

const workersOf = (child: Child, processes: Processes, programsNamed: ProgramsNamed, timers: Pick<Timers, 'after'>) => {
  const key = ({ pid, created }: ProcessIdentity): string => `${pid}:${created}`;
  const known = new Map<string, 'idle' | 'writer'>();
  let pending: { keys: Set<string>; done: Promise<void> } | undefined;
  const lookup = async (keys: Set<string>): Promise<void> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const listed = await processes();
      if (pending?.keys !== keys) return;
      const root = child.tree.root;
      const found = listed.filter((one) => keys.has(key(one)));
      const verified = found.some((one) => one.parent === root.pid && one.name.toLowerCase() === CONSOLE) && await systemConsoles(listed, programsNamed);
      if (pending?.keys !== keys) return;
      for (const one of found) {
        keys.delete(key(one));
        const console = one.parent === root.pid && one.name.toLowerCase() === CONSOLE;
        if (console && !verified) continue;
        known.set(key(one), console ? 'idle' : 'writer');
      }
      if (!keys.size) return;
    }
  };
  const list = (): readonly ProcessIdentity[] => {
    const all = child.tree.descendants();
    if (process.platform !== 'win32') return all;
    const keys = new Set(all.map(key));
    for (const id of known.keys()) if (!keys.delete(id)) known.delete(id);
    if (!keys.size) pending = undefined;
    else if (pending && !keys.isDisjointFrom(pending.keys)) {
      for (const id of pending.keys) if (!keys.has(id)) pending.keys.delete(id);
      for (const id of keys) pending.keys.add(id);
    } else {
      const done = within(lookup(keys), 1_000, undefined, timers).catch(() => {}).finally(() => {
        if (pending?.keys === keys) pending = undefined;
      });
      pending = { keys, done };
    }
    return all.filter((member) => known.get(key(member)) !== 'idle');
  };
  const named = async (): Promise<void> => {
    try {
      list();
    } catch {
      return;
    }
    await pending?.done;
  };
  return { list, named };
};

/** Without `processes` every descendant counts as work. */
export const driverProcess = (
  child: Child,
  processes: Processes = async () => [],
  programsNamed: ProgramsNamed = async () => [],
  timers: Pick<Timers, 'after'> = systemTimers,
): DriverProcess => {
  const workers = workersOf(child, processes, programsNamed, timers);
  let stderr = '';
  let gone = false;
  const lineListeners: ((line: string) => void)[] = [];
  const exitListeners: (() => void)[] = [];
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (words: string) => {
    stderr = (stderr + words).slice(-STDERR_KEPT);
  });
  child.stderr.on('error', () => {});
  // A failed write is told to whoever wrote; without a listener it would also end the program.
  child.stdin.on('error', () => {});
  const code = child.exited.then(String, () => 'unknown');
  let reading = false;
  let spoke = false;
  let queued = 0;
  return {
    stdin: { write: writer(child.stdin) },
    holdLine(line) {
      // Count UTF-16 storage and a minimum per entry so even empty lines fill the queue.
      const bytes = Math.max(128, line.length * 2);
      queued += bytes;
      if (queued >= QUEUE_BYTES) child.stdout.pause();
      return () => {
        queued -= bytes;
        if (queued <= QUEUE_BYTES / 2 && child.stdout.isPaused()) child.stdout.resume();
      };
    },
    onLine: (listener) => {
      lineListeners.push(listener);
    },
    onExit: (listener) => {
      exitListeners.push(listener);
      if (reading) return;
      reading = true;
      readLines(
        child.stdout,
        (line) => {
          // Its console is there by now, and has its name long before the first turn ends.
          if (!spoke) void workers.named();
          spoke = true;
          lineListeners.forEach((tell) => tell(line));
        },
        () => exitListeners.forEach((tell) => tell()),
      );
    },
    kill: async () => {
      if (gone) return true;
      // The processes go first: a CLI that quits when its input closes would be gone before its workers were found.
      child.tree.terminate();
      child.kill();
      child.stdin.destroy();
      gone = await child.tree.finish();
      if (!gone) return false;
      // Closing the handle before the code arrived would lose why the CLI ended.
      const waited = new AbortController();
      await Promise.race([code, delay(CODE_MS, undefined, { signal: waited.signal }).catch(() => {})]);
      waited.abort();
      child.close();
      return true;
    },
    ended: async () => ({ code: await code, stderr }),
    descendants: () => (gone ? [] : workers.list()),
    named: async () => (gone ? undefined : workers.named()),
    tree: child.tree,
  };
};
