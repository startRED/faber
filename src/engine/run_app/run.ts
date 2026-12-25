// One dev server the person started: what it printed, the local address it announced, and its end with everything it started.
import { localAppUrl, MAX_URL } from '../../core/browser.ts';
import type { Clock } from '../../lib/clock.ts';
import { byteLength, charCount, lastBytes, trimEnd } from '../../lib/text.ts';
import type { NativeChild } from '../../native/types.ts';
import type { RunAppView } from '../../shared/engine.ts';

export const STARTUP = 30_000;
const STOP = 5_000;
/** A process it left can keep the pipes open after the root ended. */
const AFTER_EXIT = 150;
/** What is kept of its output, in bytes, and shown of it, in lines. */
export const TAIL = 8192;
const LINES = 20;

/** The text without terminal colors and controls. */
const plain = (text: string): string =>
  text
    .split('\x1b')
    .map((part, n) => {
      const letter = n > 0 && part.startsWith('[') ? /[A-Za-z]/.exec(part) : null;
      return letter ? part.slice(letter.index + 1) : part;
    })
    .join('')
    .replace(/(?![\n\r\t])\p{Cc}/gu, '');
/** The last 20 lines and 8 KB of what a run printed, as plain text. */
const render = (tail: Buffer): string => {
  const text = trimEnd(plain(tail.toString()).replace(/\r\n?/g, '\n'));
  const last = text.split('\n').slice(-LINES).join('\n');
  return byteLength(last) > TAIL ? lastBytes(last, TAIL) : last;
};

const urlOn = (line: Uint8Array): string | null => {
  for (const said of plain(Buffer.from(line).toString()).split(/[\p{White_Space}'"`<>]/u)) {
    const word = said.replace(/^\(+/, '').replace(/(?<![.,;!)}])[.,;!)}]+$/, '');
    if (!word.includes('://')) continue;
    const url = localAppUrl(word.replace(/^\w+=/, ''))?.href;
    if (url !== undefined && charCount(url) <= MAX_URL) return url;
  }
  return null;
};
const NONE = new Uint8Array();
/** No address is shorter than `http://0`. */
const SHORTEST = 8;
/** One pipe's unfinished line, kept apart from the other's: reads cut inside an address, or mixed, cannot invent one. */
export class Line {
  #kept: Uint8Array = NONE;
  /** Whether the line has what every address has, colors between or not: only then it is read as text. */
  #colon = false;
  #slashes = 0;
  /** The first local address on a line that these bytes end. */
  push(bytes: Buffer): string | null {
    let from = 0;
    for (let at = 0; at < bytes.length; at++) {
      const byte = bytes[at];
      if (byte === 58) this.#colon = true;
      else if (byte === 47) this.#slashes++;
      else if (byte === 10 || byte === 13) {
        const url = this.#worth() && this.#kept.length + at - from >= SHORTEST ? urlOn(this.#with(bytes.subarray(from, at))) : null;
        from = at + 1;
        this.#kept = NONE;
        this.#colon = false;
        this.#slashes = 0;
        if (url !== null) return url;
      }
    }
    if (from < bytes.length) this.#kept = this.#with(bytes.subarray(from));
    return null;
  }
  unfinished(): string | null {
    return this.#worth() ? urlOn(this.#kept) : null;
  }
  #worth(): boolean {
    return this.#colon && this.#slashes >= 2;
  }
  #with(more: Uint8Array): Uint8Array {
    return Buffer.concat([this.#kept, more]).subarray(-TAIL);
  }
}

export interface Run {
  readonly owner: string;
  readonly project: string;
  /** The real path of the folder it runs in. */
  readonly folder: string;
  /** The command the person confirmed, as shown. */
  readonly command: string;
  readonly since: number;
  view(): RunAppView;
  output(): string;
  /** Whether something of it may still run. */
  active(): boolean;
  /** Asks it to end, or again when it did not. Answers what it shows from now on. */
  stop(): RunAppView;
  /** Settles once it is over, or once the newest try to end it failed. */
  over(): Promise<void>;
}

export const follow = (child: NativeChild, clock: Clock, about: Pick<Run, 'owner' | 'project' | 'folder' | 'command'>, release: () => void): Run => {
  let view: RunAppView = { phase: 'starting' };
  let tail = Buffer.alloc(0);
  let found = false;
  let exited = false;
  let left = 2;
  let ending = false;
  let stopped = false;
  let active = true;
  let cancel = (): void => {};
  const first = Promise.withResolvers<void>();
  let over = first.promise;
  const pipes = [child.stdout, child.stderr].map((from) => ({ from, line: new Line() }));

  const emptied = async (reason: string | null): Promise<void> => {
    child.tree.terminate();
    const gone = await child.tree.finish(STOP).catch(() => false);
    const output = render(tail);
    if (!gone) {
      view = { phase: 'stopFailed', output };
      return;
    }
    active = false;
    child.close();
    release();
    view = reason === null || stopped ? { phase: 'idle' } : { phase: 'notice', reason, output };
  };
  const end = (reason: string | null): void => {
    if (ending) return;
    ending = true;
    cancel();
    view = { phase: 'stopping' };
    void emptied(reason).finally(first.resolve);
  };
  const running = (url: string): void => {
    found = true;
    if (exited) return;
    cancel();
    view = { phase: 'running', url };
  };
  const ended = (): void => void (exited && left === 0 && end('reason.runApp.exited'));

  cancel = clock.after(STARTUP, () => {
    // Some servers leave their final line open: only now is a partial address taken for a whole one.
    const url = pipes.map(({ line }) => line.unfinished()).find((one) => one !== null);
    if (url) running(url);
    else end('reason.runApp.noUrl');
  });
  for (const { from, line } of pipes) {
    let open = true;
    const closed = (): void => {
      if (!open) return;
      open = false;
      left -= 1;
      ended();
    };
    from.on('data', (bytes: Buffer) => {
      // A copy, so a large read is not kept for its last lines.
      tail = Buffer.concat([tail, bytes.subarray(-TAIL)]);
      if (tail.length > TAIL) tail = Buffer.from(tail.subarray(-TAIL));
      if (found || ending) return;
      const url = line.push(bytes);
      if (url !== null) running(url);
    });
    from.on('end', closed).on('close', closed).on('error', closed);
  }
  // Nothing is ever typed into it.
  child.stdin.on('error', () => {});
  child.stdin.end();
  const rootGone = (): void => {
    exited = true;
    cancel();
    if (!ending) cancel = clock.after(AFTER_EXIT, () => end('reason.runApp.exited'));
    ended();
  };
  child.exited.then(rootGone, rootGone);

  return {
    ...about,
    since: clock.now(),
    view: () => view,
    output: () => render(tail),
    active: () => active,
    over: () => over,
    stop() {
      if (!active) return view;
      stopped = true;
      const again = view.phase === 'stopFailed';
      view = { phase: 'stopping' };
      if (again) over = emptied(null);
      else end(null);
      return view;
    },
  };
};
