// A real child process as the drivers see one. The child and its tree come from `src/native`, which starts the unmodified CLI
// inside its own job and never through a shell.
import { win32 } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { named } from '../lib/slow.ts';
import type { NativeChild, ProcessApi, ProcessIdentity } from '../native/types.ts';
import { type DriverProcess, LineSplitter, STDERR_KEPT, WriteError } from './process.ts';
import { systemTimers, type Timers, within } from './runner.ts';

/** The part of a native child this file uses. */
export type Child = Pick<NativeChild, 'stdin' | 'stdout' | 'stderr' | 'exited' | 'kill' | 'close' | 'tree'>;

const LF = 10;
const QUEUE_BYTES = 1024 * 1024;
/** How long an ended process has to say its code. */
const CODE_MS = 1_000;
type Program = ProcessApi['processProgram'];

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

const workersOf = (child: Child, program: Program | undefined, timers: Pick<Timers, 'after'>) => {
  const key = ({ pid, created }: ProcessIdentity): string => `${pid}:${created}`;
  const known = new Map<string, 'idle' | 'writer'>();
  const idle = async (one: ProcessIdentity): Promise<boolean | undefined> => {
    const info = await program?.(one);
    if (!info || !win32.isAbsolute(info.path)) return undefined;
    const root = child.tree.root;
    if (!root.created || info.parent !== root.pid || one.created < root.created) return false;
    const { matches: systemConsole } = info;
    if (systemConsole) return true;
    if (!info.searchServer) return false;
    // Claude Code's own search server only reads files and lives as long as the CLI.
    const cli = await program?.(root, info.path);
    return cli?.matches;
  };
  type Members = Map<string, ProcessIdentity>;
  let pending: { members: Members; done: Promise<void> } | undefined;
  const lookup = async (members: Members): Promise<void> => {
    for (const [id, one] of members) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const verified = await idle(one).catch(() => undefined);
        if (pending?.members !== members) return;
        if (!members.has(id)) break;
        if (verified === undefined) continue;
        known.set(id, verified ? 'idle' : 'writer');
        members.delete(id);
        break;
      }
    }
  };
  const list = (): readonly ProcessIdentity[] => {
    const all = child.tree.descendants();
    if (process.platform !== 'win32' || !program) return all;
    const members = new Map(all.map((one) => [key(one), one]));
    for (const id of known.keys()) if (!members.delete(id)) known.delete(id);
    if (pending) {
      for (const id of pending.members.keys()) if (!members.has(id)) pending.members.delete(id);
      if (!pending.members.size) pending = undefined;
    }
    if (pending) {
      for (const [id, one] of members) pending.members.set(id, one);
    } else if (members.size) {
      // The deadline releases callers. Only the native work finishing releases its slot.
      const work = lookup(members).finally(() => {
        if (pending?.members === members) pending = undefined;
      });
      pending = { members, done: within(work, 1_000, undefined, timers).catch(() => {}) };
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

/** Without a program lookup every descendant counts as work. */
export const driverProcess = (
  child: Child,
  program?: Program,
  timers: Pick<Timers, 'after'> = systemTimers,
): DriverProcess => {
  const workers = workersOf(child, program, timers);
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
