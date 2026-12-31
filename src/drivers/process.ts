// The process a driver talks to, as it sees it: lines in, lines out, and one way to end everything that was started. What
// opens it (`src/native`, or a recording in a test) is injected, so no driver ever starts a program by itself.

import type { ProcessIdentity, ProcessTree } from '../native/types.ts';
import { Fail } from '../shared/failure.ts';
import type { Since } from './tool_servers.ts';

export type { ProcessIdentity };

/** How much of what a process wrote to stderr is kept: its last characters. */
export const STDERR_KEPT = 2_000;

/**
 * A line may not have reached the CLI. When `torn` some of it, or all, was written before the failure: sending it again could
 * corrupt the stream or repeat it, so the process must end.
 */
export class WriteError extends Error {
  readonly torn: boolean;
  constructor(torn: boolean) {
    super(torn ? 'the line may be half written' : 'nothing was written');
    this.torn = torn;
  }
}

/** What a conversation hears of a CLI that did not start. A key goes alone, so that the screen finds its words. */
export const notStarted = (cli: string, error: unknown): string => (error instanceof Fail ? error.key : `${cli} could not start: ${error instanceof Error ? error.message : String(error)}`);

export interface DriverProcess {
  readonly stdin: {
    /** Writes one line, its end included, and flushes it. Rejects with a `WriteError`; any other failure counts as torn. */
    write(line: string): Promise<void>;
  };
  /** Whole lines, whatever the size of the chunks they came in. */
  onLine(listener: (line: string) => void): void;
  /** Charge a line to the output queue until the reader takes it. Recordings have no pipe to pause. */
  holdLine?(line: string): () => void;
  /** Its output ended, after the last line: nothing more will come, whether or not the process itself is gone. */
  onExit(listener: () => void): void;
  /** Ends the process and everything it started, then closes its input. True once the system says nothing is left. */
  kill(): Promise<boolean>;
  /** The code it ended with (`unknown` when it has none) and the end of what it wrote to stderr. */
  ended(): Promise<{ readonly code: string; readonly stderr: string }>;
  /** What it started that still runs; throws when that cannot be told. Absent for a recording, which owns no process. */
  readonly descendants?: () => readonly ProcessIdentity[];
  /** The same without the person's own tool servers, which only wait. `since` is for a CLI that starts them all as it opens. */
  readonly working?: (since?: Since) => readonly ProcessIdentity[];
  /** Unverified descendants still count after a failed or expired lookup. */
  readonly named?: () => Promise<void>;
  /** Everything it started, as the memory limits read and cap it. Absent for a recording. */
  readonly tree?: ProcessTree;
}

const LF = 10;
const CR = 13;
/**
 * Chunks of bytes as lines of text. A chunk is not a line: a character or a line of several MB can come in many pieces, which
 * are joined once, when the line ends. Bytes that are not UTF-8 throw, which ends the reading as it always did.
 */
export class LineSplitter {
  #pieces: Uint8Array[] = [];
  readonly #decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  feed(chunk: Uint8Array): string[] {
    const lines: string[] = [];
    let from = 0;
    for (let end = chunk.indexOf(LF); end >= 0; end = chunk.indexOf(LF, from)) {
      this.#pieces.push(chunk.subarray(from, end));
      lines.push(this.#take());
      from = end + 1;
    }
    if (from < chunk.length) this.#pieces.push(chunk.subarray(from));
    return lines;
  }
  /** What came after the last line end, when the output is over. */
  end(): string | undefined {
    return this.#pieces.length > 0 ? this.#take() : undefined;
  }
  #take(): string {
    const whole = this.#pieces.length === 1 ? (this.#pieces[0] as Uint8Array) : Buffer.concat(this.#pieces);
    this.#pieces = [];
    return this.#decoder.decode(whole.at(-1) === CR ? whole.subarray(0, -1) : whole);
  }
}
