// What a check prints, before anything keeps it: a line that looks like a secret is replaced on its way from the pipe, so
// neither the log on the disk nor what the agent reads ever holds one. The scan of a large part runs in the worker.
import type { Clock } from '../../lib/clock.ts';
import type { Workers } from '../../lib/workers.ts';
import { hasSecret, suspect } from '../project/proof.ts';
import { withheld } from '../project/proof/output.ts';

export type RunJobs = Pick<Workers, 'run'>;
/** How long one part of an output may take to be scanned or read. */
export const JOB_LIMIT = 60_000;
/** The jobs of `pool`, none longer than `JOB_LIMIT`: past it the worker itself is ended, for nothing else stops a job. */
export const limited = (pool: Workers, clock: Clock): RunJobs => {
  const inTime = <T>(work: Promise<T>): Promise<T> => {
    const late = Promise.withResolvers<never>();
    const cancel = clock.after(JOB_LIMIT, () => {
      late.reject(new Error('it took too long'));
      void pool.close();
    });
    return Promise.race([work, late.promise]).finally(cancel);
  };
  return { run: (name, ...args) => inTime(pool.run(name, ...args)) };
};
/** What the lines before said of the next ones. */
export interface Before {
  /** Inside a private key, from its header to its footer. */
  readonly inKey: boolean;
  /** The rest of a line too long to scan in one go, in whose first parts a secret was. */
  readonly inLine: boolean;
}
export interface Cleaned extends Before {
  /** Absent: the part as it was given. */
  readonly bytes?: Uint8Array;
}
const LF = 10;
const NOTICE = '[line withheld: it looks like a secret]';

/**
 * One part of an output: whole lines, or a piece of a line that is too long. Its last `ahead` bytes come again with the next
 * part and are only looked at, so a secret cut by the end of a part is still seen. Every pattern is plain ASCII, so the bytes
 * are read one for one and what is kept is exactly what was printed. Each line is judged alone: a token a program breaks over two
 * lines is not seen, except a private key.
 */
export function cleanPart(part: Uint8Array, before: Before, ahead = 0): Cleaned {
  const state = { inKey: before.inKey };
  let text = Buffer.from(part.buffer, part.byteOffset, part.length).toString('latin1');
  let from = 0;
  if (before.inLine) {
    const end = text.indexOf('\n');
    // The rest of that line is left out, but a key may begin or end in it.
    withheld(end < 0 ? text : text.slice(0, end), hasSecret, state);
    if (end < 0) return { ...state, inLine: true, bytes: new Uint8Array() };
    from = end;
    text = text.slice(end);
  }
  const kept = text.length - ahead;
  if (!state.inKey && !suspect(text)) return { inKey: false, inLine: false, ...((from > 0 || ahead > 0) && { bytes: part.slice(from, part.length - ahead) }) };
  const said = withheld(text, hasSecret, state);
  const inLine = !text.endsWith('\n') && said.endsWith(NOTICE);
  // A piece of a long line is either withheld whole or, as it was, without what comes again.
  return { inKey: state.inKey, inLine, bytes: Buffer.from(inLine || ahead === 0 ? said : said.slice(0, kept), 'latin1') };
}

/** Scanned on the spot up to here; a larger part goes to the worker. */
export const SMALL = 8 * 1024;
/** A line is scanned in pieces of this size, each with `AHEAD` of the next. */
const PIECE = 64 * 1024;
const AHEAD = 1024;
/** What may wait for its scan before the pipe is held back. */
const WAITING = 1024 * 1024;

/** One pipe's bytes on their way to `out`, whole lines at a time. */
export class Cleaner {
  readonly #jobs: RunJobs | undefined;
  readonly #out: (bytes: Uint8Array) => Promise<void>;
  #waiting = Buffer.allocUnsafe(4096);
  #used = 0;
  #before: Before = { inKey: false, inLine: false };
  #busy = false;
  #working: Promise<void> = Promise.resolve();
  #ended = false;

  constructor(out: (bytes: Uint8Array) => Promise<void>, jobs?: RunJobs) {
    this.#out = out;
    this.#jobs = jobs;
  }

  /** Resolves when there is room for more. */
  async push(chunk: Uint8Array): Promise<void> {
    if (this.#ended) return;
    this.#add(chunk);
    this.#work();
    while (this.#used > WAITING && this.#busy) await this.#working;
  }
  /** Everything that came by now, an unfinished line too. What comes later is dropped. */
  async end(): Promise<void> {
    this.#ended = true;
    this.#work();
    await this.#working;
  }

  #add(chunk: Uint8Array): void {
    const need = this.#used + chunk.length;
    if (need > this.#waiting.length) {
      const larger = Buffer.allocUnsafe(Math.max(need, this.#waiting.length * 2));
      this.#waiting.copy(larger, 0, 0, this.#used);
      this.#waiting = larger;
    }
    this.#waiting.set(chunk, this.#used);
    this.#used = need;
  }
  /** The next part to scan, in memory of its own, and how much of it comes again. */
  #next(): { part: Uint8Array; ahead: number } | null {
    const held = this.#waiting.subarray(0, this.#used);
    const lines = held.lastIndexOf(LF) + 1;
    const long = lines === 0 && this.#used >= PIECE;
    const length = lines > 0 ? lines : long || this.#ended ? this.#used : 0;
    if (length === 0) return null;
    const ahead = long && !this.#ended ? AHEAD : 0;
    const part = new Uint8Array(held.subarray(0, length));
    this.#waiting.copyWithin(0, length - ahead, this.#used);
    this.#used -= length - ahead;
    return { part, ahead };
  }
  #work(): void {
    if (this.#busy) return;
    this.#busy = true;
    this.#working = this.#loop();
  }
  async #loop(): Promise<void> {
    try {
      for (let next = this.#next(); next; next = this.#next()) await this.#clean(next.part, next.ahead);
    } finally {
      this.#busy = false;
    }
  }
  async #clean(part: Uint8Array, ahead: number): Promise<void> {
    try {
      const jobs = part.length > SMALL ? this.#jobs : undefined;
      const { bytes = part, ...before } = jobs ? await jobs.run('cleanPart', part, this.#before, ahead) : cleanPart(part, this.#before, ahead);
      this.#before = before;
      await this.#out(bytes);
    } catch {
      // Not scanned, so nobody keeps it.
      await this.#out(Buffer.from(`[${part.length - ahead} bytes withheld: they could not be scanned for secrets]\n`));
    }
  }
}

/** A whole text without its secrets. */
export async function clean(text: string, jobs?: RunJobs): Promise<string> {
  const parts: Uint8Array[] = [];
  const cleaner = new Cleaner(async (bytes) => void parts.push(bytes), jobs);
  await cleaner.push(Buffer.from(text));
  await cleaner.end();
  return Buffer.concat(parts).toString();
}
