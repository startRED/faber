// A real child process as the drivers see one. The child and its tree come from `src/native`, which starts the unmodified CLI
// inside its own job and never through a shell.
import { win32 } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { named } from '../lib/slow.ts';
import type { NativeChild, ProcessApi, ProcessIdentity, ProcessProgram } from '../native/types.ts';
import { type DriverProcess, LineSplitter, STDERR_KEPT, WriteError } from './process.ts';
import { systemTimers, type Timers, within } from './runner.ts';
import { type Known, type Since, toolServers } from './tool_servers.ts';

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

// All CLI trees share the native query slot.
let tail: Promise<void> | undefined;
const workersOf = (child: Child, program: Program | undefined, timers: Pick<Timers, 'after'>, script?: string) => {
  const key = ({ pid, created }: ProcessIdentity): string => `${pid}:${created}`;
  const known = new Map<string, Known & { readonly idle: boolean }>();
  const pending = new Map<string, PromiseWithResolvers<void>>();
  const identify = async (one: ProcessIdentity, job: PromiseWithResolvers<void>): Promise<(Known & { readonly idle: boolean }) | undefined> => {
    const info = await program?.(one, undefined, script ?? '');
    if (!info || !win32.isAbsolute(info.path)) return undefined;
    const waits = await idle(one, job, info);
    return waits === undefined ? undefined : { parent: info.parent, image: win32.basename(info.path).toLowerCase(), idle: waits };
  };
  const idle = async (one: ProcessIdentity, job: PromiseWithResolvers<void>, info: ProcessProgram): Promise<boolean | undefined> => {
    const root = child.tree.root;
    if (!root.created || info.parent !== root.pid || one.created < root.created) return false;
    const { matches: systemConsole } = info;
    if (systemConsole) return true;
    if (!info.searchServer) return false;
    const image = win32.basename(info.path).toLowerCase();
    if (script === undefined ? image !== 'claude.exe' : !win32.isAbsolute(script) || !['node.exe', 'bun.exe'].includes(image)) return false;
    // Claude Code's own search server only reads files and lives as long as the CLI.
    if (pending.get(key(one)) !== job) return undefined;
    const cli = await program?.(root, info.path);
    return cli?.matches;
  };
  const lookup = async (id: string, one: ProcessIdentity, job: PromiseWithResolvers<void>): Promise<void> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const verified = await identify(one, job).catch(() => undefined);
      if (pending.get(id) !== job) return;
      if (verified === undefined) continue;
      known.set(id, verified);
      break;
    }
    pending.delete(id);
    job.resolve();
  };
  const forget = (id: string): void => {
    pending.get(id)?.resolve();
    pending.delete(id);
  };
  const look = (): readonly ProcessIdentity[] => {
    const all = child.tree.descendants();
    if (process.platform !== 'win32' || !program) return all;
    const members = new Map(all.map((one) => [key(one), one]));
    for (const id of known.keys()) if (!members.delete(id)) known.delete(id);
    for (const id of pending.keys()) if (!members.delete(id)) forget(id);
    for (const [id, one] of members) {
      const job = Promise.withResolvers<void>();
      pending.set(id, job);
      const start = (): Promise<void> => {
        if (pending.get(id) !== job) return job.promise;
        // Release the queue, but do not ask twice about a process that is still being identified.
        const cancel = timers.after(1_000, job.resolve);
        void lookup(id, one, job);
        return job.promise.finally(cancel);
      };
      tail = tail ? tail.then(start) : start();
      const last = tail;
      void last.then(() => {
        if (tail === last) tail = undefined;
      });
    }
    return all;
  };
  const waits = (one: ProcessIdentity): boolean => known.get(key(one))?.idle === true;
  const list = (): readonly ProcessIdentity[] => look().filter((one) => !waits(one));
  const work = (since?: Since): readonly ProcessIdentity[] => {
    const all = look();
    const serves = toolServers(child.tree.root, all, (one) => known.get(key(one)), since);
    return all.filter((one) => !waits(one) && !serves(one));
  };
  const named = async (): Promise<void> => {
    try {
      list();
    } catch {
      return;
    }
    if (pending.size) {
      const done = Promise.all([...pending.values()].map((job) => job.promise));
      await within(done, 1_000, [], timers);
    }
  };
  return {
    list, work, named,
    close() {
      for (const id of pending.keys()) forget(id);
    },
  };
};

export type Lower = (one: ProcessIdentity) => void;
/** How soon after the CLI last spoke, or was told something, what it starts is looked for: once at the start of a command, and
 * once more for one that a hook or a question held back. */
const STARTED_MS = 1_000;
const LATE_MS = 4_000;
/** What a CLI starts gives way to it, to Faber and to the person's own programs. What those start inherits it. A silent CLI is
 * not looked at, so an idle one costs nothing. */
const givingWay = (tree: Child['tree'], lower: Lower, timers: Pick<Timers, 'after'>) => {
  let lowered = new Set<string>();
  let waits: 'started' | 'late' | undefined;
  let cancel = (): void => {};
  const look = (next?: 'late'): void => {
    waits = undefined;
    try {
      const now = new Set<string>();
      for (const one of tree.descendants()) {
        const id = `${one.pid}:${one.created}`;
        if (!lowered.has(id)) lower(one);
        now.add(id);
      }
      lowered = now;
    } catch {
      // The list could not be read now: the next look has another chance.
    }
    if (next) wait(next, LATE_MS, () => look());
  };
  const wait = (which: 'started' | 'late', ms: number, run: () => void): void => {
    waits = which;
    cancel = timers.after(ms, run);
  };
  return {
    heard(): void {
      if (waits === 'started') return;
      cancel();
      wait('started', STARTED_MS, () => look('late'));
    },
    close(): void {
      cancel();
      waits = 'started';
    },
  };
};

/** Without a program lookup every descendant counts as work. Without `lower` they keep the priority they start with. */
export const driverProcess = (
  child: Child,
  program?: Program,
  timers: Pick<Timers, 'after'> = systemTimers,
  script?: string,
  lower?: Lower,
): DriverProcess => {
  const workers = workersOf(child, program, timers, script);
  const way = lower && givingWay(child.tree, lower, timers);
  const write = writer(child.stdin);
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
    stdin: {
      write: (line) => {
        way?.heard();
        return write(line);
      },
    },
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
          way?.heard();
          lineListeners.forEach((tell) => tell(line));
        },
        () => {
          way?.close();
          exitListeners.forEach((tell) => tell());
        },
      );
    },
    kill: async () => {
      if (gone) return true;
      way?.close();
      // The processes go first: a CLI that quits when its input closes would be gone before its workers were found.
      child.tree.terminate();
      child.kill();
      child.stdin.destroy();
      gone = await child.tree.finish();
      if (!gone) return false;
      workers.close();
      // Closing the handle before the code arrived would lose why the CLI ended.
      const waited = new AbortController();
      await Promise.race([code, delay(CODE_MS, undefined, { signal: waited.signal }).catch(() => {})]);
      waited.abort();
      child.close();
      return true;
    },
    ended: async () => ({ code: await code, stderr }),
    descendants: () => (gone ? [] : workers.list()),
    working: (since) => (gone ? [] : workers.work(since)),
    named: async () => (gone ? undefined : workers.named()),
    tree: child.tree,
  };
};
