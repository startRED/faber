// A real child process as the drivers see one. The child and its tree come from `src/native`, which starts the unmodified CLI
// inside its own job and never through a shell.
import type { Readable, Writable } from 'node:stream';
import { type DriverProcess, LineSplitter, type ProcessIdentity, WriteError } from './process.ts';

/** contract-request: the part this file uses of `NativeChild` in src/native/types.ts. */
export interface Child {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr: Readable;
  readonly exited: Promise<number>;
  readonly tree: {
    descendants(): readonly ProcessIdentity[];
    terminate(): void;
    finish(withinMs?: number): Promise<boolean>;
  };
  kill(): void;
  close(): void;
}

const STDERR_KEPT = 2_000;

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
  stdout.on('data', (chunk: Buffer) => {
    if (over) return;
    try {
      for (const line of splitter.feed(chunk)) onLine(line);
    } catch {
      end();
    }
  });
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

export const driverProcess = (child: Child): DriverProcess => {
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
        (line) => lineListeners.forEach((tell) => tell(line)),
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
      if (gone) child.close();
      return gone;
    },
    ended: async () => ({ code: await code, stderr }),
    descendants: () => (gone ? [] : child.tree.descendants()),
  };
};
