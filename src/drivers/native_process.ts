// A real child process as the drivers see one. The child and its tree come from `src/native`, which starts the unmodified CLI
// inside its own job and never through a shell.
import type { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { named } from '../lib/slow.ts';
import type { NativeChild, ProcessIdentity, ProcessInfo } from '../native/types.ts';
import { type DriverProcess, LineSplitter, STDERR_KEPT, WriteError } from './process.ts';

/** The part of a native child this file uses. */
export type Child = Pick<NativeChild, 'stdin' | 'stdout' | 'stderr' | 'exited' | 'kill' | 'close' | 'tree'>;

const LF = 10;
/** How long an ended process has to say its code. */
const CODE_MS = 1_000;
/** The program that keeps a copy of itself for file searches. Codex starts itself too, to change files: that one is work. */
const SEARCHES_ITSELF = 'claude.exe';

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

/**
 * What the CLI started, without what does no work of its own and lives as long as the CLI: a session that counted those would
 * never be seen at rest, so no change could be taken back and its process would never close. They are the console Windows gives
 * every program that has none (`conhost.exe`), and the copy of itself Claude Code answers its file searches with from the first
 * Glob or Grep on (`rg --ant-search-server`, seen on 2.1.357), which only reads. Only the ones the CLI itself started: another
 * program may have those names, and what such a copy started counts. A process counts until its name is known; ending the tree
 * ends them all.
 */
const workersOf = (child: Child, processes: () => Promise<readonly ProcessInfo[]>): { list(): readonly ProcessIdentity[]; named(): Promise<void> } => {
  const key = ({ pid, created }: ProcessIdentity): string => `${pid}:${created}`;
  const asked = new Set<string>();
  const idle = new Set<string>();
  let asking: Promise<unknown> = Promise.resolve();
  const ask = async (unknown: readonly string[]): Promise<void> => {
    for (const one of unknown) asked.add(one);
    try {
      const listed = await processes();
      const nameOf = ({ name }: ProcessInfo): string => name.toLowerCase();
      const root = listed.find((one) => key(one) === key(child.tree.root));
      const names = ['conhost.exe', ...(root && nameOf(root) === SEARCHES_ITSELF ? [SEARCHES_ITSELF] : [])];
      for (const found of listed) if (names.includes(nameOf(found)) && found.parent === child.tree.root.pid && asked.has(key(found))) idle.add(key(found));
      // One the list did not have yet is asked for again.
      const known = new Set(listed.map(key));
      for (const one of unknown) if (!known.has(one)) asked.delete(one);
    } catch {
      for (const one of unknown) asked.delete(one);
    }
  };
  const list = (): readonly ProcessIdentity[] => {
    const all = child.tree.descendants();
    const unknown = all.map(key).filter((one) => !asked.has(one));
    if (unknown.length > 0 && process.platform === 'win32') asking = Promise.all([asking, ask(unknown)]);
    return all.filter((member) => !idle.has(key(member)));
  };
  const named = async (): Promise<void> => {
    try {
      list();
    } catch {
      // Whoever asks for the list hears it.
    }
    await asking;
  };
  return { list, named };
};

/** Without `processes` every descendant counts as work. */
export const driverProcess = (child: Child, processes: () => Promise<readonly ProcessInfo[]> = async () => []): DriverProcess => {
  const workers = workersOf(child, processes);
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
  return {
    stdin: { write: writer(child.stdin) },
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
