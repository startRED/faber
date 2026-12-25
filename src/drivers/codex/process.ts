// The process this driver talks to, as it needs it. Injected, so tests replay recordings without starting anything.
import type { Readable, Writable } from 'node:stream';
import { LineSplitter } from './framing.ts';

/** `torn`: some bytes may have gone out, so nothing written after them can be trusted. */
export type Written = 'ok' | 'failed' | 'torn';

/** The process tree the server owns: what tells whether a command it started is still running. */
export interface OwnedTree {
  /** Throws when the list cannot be trusted. */
  descendants(): readonly unknown[];
  /** Only where terminals leave the server's group (Unix): processes seen before outside it. */
  externalDescendants?(): readonly unknown[];
  /** Whether every process of a tree already told to end is gone. Asks only, never ends anything. */
  confirmStopped(): boolean;
}

export interface ServerProcess {
  readonly stdin: { write(line: string): Promise<Written> };
  /** One line of output without its line end. Called from a later turn of the loop than the call that sets it. */
  onLine(listener: (line: string) => void): void;
  /** The output ended, or was no text. Nothing comes after it. */
  onExit(listener: () => void): void;
  /** Ends the process and everything it started. True once all of it is confirmed gone. */
  kill(): Promise<boolean>;
  /** How the root ended, for the message the person reads; `0` with no process behind the pipes. */
  exitCode(): Promise<string>;
  /** The last words of its error output. */
  stderrTail(): string;
  readonly tree?: OwnedTree;
  /** False for a replayed recording: no process and no tree stand behind the pipes. */
  readonly real: boolean;
}

const WRITE_LIMIT_MS = 30_000;
const TAIL_BYTES = 2000;

const writeTo = (stdin: Writable, line: string, limitMs: number): Promise<Written> => {
  if (stdin.destroyed || stdin.writableEnded) return Promise.resolve('failed');
  return new Promise((resolve) => {
    // A write that gave up leaves the stream untrustworthy, even if no progress was seen.
    const timer = setTimeout(() => resolve('torn'), limitMs);
    stdin.write(line, (error) => {
      clearTimeout(timer);
      // Node does not say how much of a failed write went out.
      resolve(error ? 'torn' : 'ok');
    });
  });
};

export interface PipeOptions {
  readonly stdin: Writable;
  readonly stdout: Readable;
  readonly stderr?: Readable;
  readonly kill: () => Promise<boolean>;
  readonly exitCode: () => Promise<string>;
  readonly tree?: OwnedTree;
  readonly real?: boolean;
  readonly writeLimitMs?: number;
}

/** A server process over ordinary pipes (contract-request: `src/native` gives the pipes, the tree and `kill`). */
export const pipedServer = (pipes: PipeOptions): ServerProcess => {
  const { stdin, stdout, stderr, tree } = pipes;
  let tail = Buffer.alloc(0);
  stderr?.on('data', (chunk: Buffer) => (tail = Buffer.concat([tail, chunk]).subarray(-TAIL_BYTES)));
  stderr?.on('error', () => {});
  // A closed input is reported by the write that met it.
  stdin.on('error', () => {});
  let onLine: (line: string) => void = () => {};
  let onExit: () => void = () => {};
  let over = false;
  const end = (): void => {
    if (over) return;
    over = true;
    stdout.destroy();
    onExit();
  };
  const splitter = new LineSplitter();
  const deliver = (lines: () => readonly string[]): void => {
    if (over) return;
    try {
      for (const line of lines()) onLine(line);
    } catch {
      end();
    }
  };
  const listen = (): void => {
    stdout.on('data', (chunk: Buffer) => deliver(() => splitter.push(chunk)));
    stdout.on('error', end);
    stdout.on('close', end);
    stdout.on('end', () => {
      deliver(() => {
        const last = splitter.end();
        return last === undefined ? [] : [last];
      });
      end();
    });
  };
  return {
    stdin: { write: (line) => writeTo(stdin, line, pipes.writeLimitMs ?? WRITE_LIMIT_MS) },
    onLine: (listener) => {
      onLine = listener;
      listen();
    },
    onExit: (listener) => (onExit = listener),
    kill: pipes.kill,
    exitCode: pipes.exitCode,
    stderrTail: () => tail.toString(),
    ...(tree ? { tree } : {}),
    real: pipes.real ?? true,
  };
};
