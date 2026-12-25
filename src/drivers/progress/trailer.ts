// The machine-only conclusion at the end of a Project's final message, taken out of the words the person reads.
import { lines, trim, trimEnd, trimStart } from '../text.ts';

const OPEN = '<|faber-wrap-up|>';
const CLOSE = '<|/faber-wrap-up|>';

/** What a block held: its JSON, or why it could not be read. */
export type Payload = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: string };
export interface Finished {
  /** The words to show. */
  readonly text: string;
  /** Only for a final top-level block. */
  readonly payload?: Payload;
}

const read = (json: string): Payload => {
  try {
    return { ok: true, value: JSON.parse(json) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
};

/** Markdown examples containing the marker are ordinary answer text, including at the end. */
const insideFence = (text: string): boolean => {
  let open: { mark: string; size: number } | undefined;
  for (const whole of lines(text)) {
    const line = whole.replace(/^ +/, '');
    const fence = /^(`+|~+)/.exec(line)?.[0];
    if (!fence || fence.length < 3) continue;
    const mark = fence[0] as string;
    if (!open) open = { mark, size: fence.length };
    else if (open.mark === mark && fence.length >= open.size && trim(line.slice(fence.length)) === '') open = undefined;
  }
  return open !== undefined;
};

/** A block inside a code fence that a model opened for its JSON and never finished. */
const brokenFence = (start: string): boolean => {
  if (!start.startsWith('```')) return false;
  const fenced = start.slice(3);
  const language = (/^[A-Za-z0-9]*/.exec(fenced) as RegExpExecArray)[0];
  const inner = trimStart(fenced.slice(language.length));
  return (language === '' || language.toLowerCase().startsWith('json')) && (inner === '' || inner.startsWith('{'));
};

export class Trailer {
  private pending = '';
  private candidate = false;
  private start = 0;

  begin(at: number): void {
    this.start = at;
  }
  messageStart(): number {
    return this.start;
  }
  isEmpty(): boolean {
    return this.pending === '';
  }

  /** Holds a possible delimiter across deltas, then holds the candidate until its message ends. */
  feed(delta: string): string {
    this.pending += delta;
    if (this.candidate) return '';
    let at = this.pending.indexOf(OPEN);
    this.candidate = at >= 0;
    if (at < 0) {
      let keep = Math.min(OPEN.length - 1, this.pending.length);
      while (keep > 0 && !this.pending.endsWith(OPEN.slice(0, keep))) keep--;
      at = this.pending.length - keep;
    }
    const visible = this.pending.slice(0, at);
    this.pending = this.pending.slice(at);
    return visible;
  }

  /** The visible words left and, only for a final top-level block, its JSON or a parse error. */
  finish(prefix: string): Finished {
    this.candidate = false;
    let pending = this.pending;
    this.pending = '';
    const marks: number[] = [];
    for (let at = pending.indexOf(OPEN); at >= 0; at = pending.indexOf(OPEN, at + OPEN.length)) {
      const before = prefix + pending.slice(0, at);
      if ((before === '' || before.endsWith('\n')) && !insideFence(before)) marks.push(at);
    }
    const last = marks.at(-1);
    if (last === undefined) {
      // A truncated marker is machine syntax, not part of the answer.
      return { text: pending.startsWith('<|') && OPEN.startsWith(pending) ? '' : pending };
    }
    // A small model may close the block with the opening mark again: with nothing after it, the mark before opens the block.
    let at = last;
    let closedAgain = false;
    if (marks.length > 1 && trim(pending.slice(last + OPEN.length)) === '') {
      at = marks.at(-2) as number;
      pending = pending.slice(0, last);
      closedAgain = !pending.slice(at).includes(CLOSE);
      if (closedAgain) pending += CLOSE;
    }
    const shown = pending.slice(0, at);
    const body = pending.slice(at + OPEN.length).replace(/^\r?\n/, '');
    // Words between the marks are the answer itself, never a broken block: only the marks go.
    const start = trimStart(body);
    const words = start !== '' && !start.startsWith('{') && !brokenFence(start);
    const end = body.indexOf(CLOSE);
    if (end < 0) return { text: shown + (words ? body : ''), payload: { ok: false, error: 'missing closing delimiter' } };
    const trailing = body.slice(end + CLOSE.length);
    const payload = read(trim(body.slice(0, end)));
    if (!payload.ok && (closedAgain || words)) return { text: shown + body.slice(0, end) + trailing, payload };
    if (!payload.ok && trimEnd(trailing) !== '') return { text: pending };
    return { text: shown + trailing, payload };
  }
}
