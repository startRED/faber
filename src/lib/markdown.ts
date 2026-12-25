// Where the entries of a note start and end, the names it writes between backticks, and the blocks of code of an answer. The
// first engine asked a CommonMark parser with no extensions; the approvals of the person's decisions are hashes of what it
// found, so the same text must give the same pieces here. Only the block structure is read: a paragraph's words matter only
// for its code spans.
//
// Works on the bytes of the text, since the places of the entries are byte offsets.

const [TAB, LF, CR, SPACE] = [0x09, 0x0a, 0x0d, 0x20];
const code = (c: string): number => c.charCodeAt(0);
const [HASH, LT, GT, TICK, TILDE, STAR, DASH, PLUS, UNDER, EQUAL, DOT, OPEN, CLOSE, LEFT, RIGHT, COLON, BACKSLASH] = [...'#<>`~*-+_=.()[]:\\'].map(code) as [
  number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number,
];
const isDigit = (c: number | undefined): boolean => c !== undefined && c >= 0x30 && c <= 0x39;
const isBullet = (c: number | undefined): boolean => c === DASH || c === PLUS || c === STAR;
const isGap = (c: number | undefined): boolean => c === SPACE || c === TAB || c === 0x0b || c === 0x0c;
const isPunctuation = (c: number | undefined): boolean => c !== undefined && ((c > 0x20 && c < 0x30) || (c > 0x39 && c < 0x41) || (c > 0x5a && c < 0x61) || (c > 0x7a && c < 0x7f));

type Bytes = Uint8Array;
/** The length of the line end at `at`: 0 at the end of the text, undefined when there is none. */
const lineEnd = (b: Bytes, at: number): number | undefined => {
  if (at >= b.length) return 0;
  if (b[at] === LF) return 1;
  if (b[at] === CR) return b[at + 1] === LF ? 2 : 1;
  return undefined;
};
const skipGaps = (b: Bytes, at: number): number => {
  while (isGap(b[at])) at++;
  return at;
};
const run = (b: Bytes, at: number, c: number): number => {
  let n = 0;
  while (b[at + n] === c) n++;
  return n;
};
/** The place after a line that holds nothing more from `at`; undefined when it holds something. */
const afterBlank = (b: Bytes, at: number): number | undefined => {
  const end = skipGaps(b, at);
  const n = lineEnd(b, end);
  return n === undefined ? undefined : end + n;
};
const isBlank = (b: Bytes, at: number): boolean => afterBlank(b, at) !== undefined;
/** The place after the next line break. */
const nextLine = (b: Bytes, at: number): number => {
  for (; at < b.length; at++) {
    const n = lineEnd(b, at);
    if (n !== undefined) return at + n;
  }
  return b.length;
};
/** The same, where only a line feed counts. */
const nextFeed = (b: Bytes, at: number): number => {
  const found = b.indexOf(LF, at);
  return found < 0 ? b.length : found + 1;
};
const ascii = (b: Bytes, from: number, to: number): string => Buffer.from(b.buffer, b.byteOffset + from, Math.max(0, Math.min(to, b.length) - from)).toString('latin1');

/** The start of a line, where a tab stands for the spaces up to the next stop of four. */
class Line {
  readonly b: Bytes;
  at: number;
  tab: number;
  /** Spaces of a tab already passed that nobody took yet. */
  left = 0;
  constructor(b: Bytes, at: number) {
    this.b = b;
    this.at = at;
    this.tab = at;
  }
  copy(): Line {
    const line = new Line(this.b, this.at);
    line.tab = this.tab;
    line.left = this.left;
    return line;
  }
  back(to: Line): void {
    this.at = to.at;
    this.tab = to.tab;
    this.left = to.left;
  }
  /** Takes up to `max` spaces and answers how many there were. */
  upTo(max: number): number {
    let want = max;
    const own = Math.min(this.left, want);
    this.left -= own;
    want -= own;
    while (want > 0) {
      const c = this.b[this.at];
      if (c === SPACE) {
        this.at++;
        want--;
      } else if (c === TAB) {
        const spaces = 4 - ((this.at - this.tab) % 4);
        this.at++;
        this.tab = this.at;
        const taken = Math.min(spaces, want);
        want -= taken;
        this.left = spaces - taken;
      } else break;
    }
    return max - want;
  }
  spaces(n: number): boolean {
    return this.upTo(n) === n;
  }
  all(): void {
    this.left = 0;
    while (this.b[this.at] === SPACE || this.b[this.at] === TAB) this.at++;
  }
  ended(): boolean {
    return lineEnd(this.b, this.at) !== undefined;
  }
  quote(): boolean {
    if (this.b[this.at] !== GT) return false;
    this.at++;
    this.spaces(1);
    return true;
  }
  /** A list marker: its character, its number and how far its item's lines are indented. */
  marker(indent: number): { sign: number; indent: number } | undefined {
    const saved = this.copy();
    const { b } = this;
    const c = b[this.at];
    let width = 0;
    if (isBullet(c) && rule(b, this.at) === undefined) width = 1;
    else if (isDigit(c)) {
      while (width < 9 && isDigit(b[this.at + width])) width++;
      const end = b[this.at + width];
      width = end === DOT || end === CLOSE ? width + 1 : 0;
    }
    const sign = b[this.at + width - 1];
    if (width > 0 && sign !== undefined) {
      this.at += width;
      if (this.spaces(1) || this.ended()) {
        const own = indent + width + 1;
        if (isBlank(b, this.at)) return { sign, indent: own };
        const before = this.copy();
        const more = this.upTo(4);
        if (more < 4) return { sign, indent: own + more };
        this.back(before);
        return { sign, indent: own };
      }
    }
    this.back(saved);
    return undefined;
  }
}

/** The last line found to be no thematic break: from where, up to the character that spoils it. */
const spoiled = new WeakMap<Bytes, { sign: number; from: number; to: number }>();
/** The place after a thematic break. */
const rule = (b: Bytes, from: number): number | undefined => {
  const c = b[from];
  if (b.length - from < 3 || (c !== STAR && c !== DASH && c !== UNDER)) return undefined;
  // Every mark of a line of them may open an item: each would read the rest of the line again.
  const known = spoiled.get(b);
  if (known?.sign === c && from >= known.from && from < known.to) return undefined;
  let n = 0;
  let at = from;
  for (; at < b.length; at++) {
    const end = lineEnd(b, at);
    if (end !== undefined) {
      at += end;
      break;
    }
    if (b[at] === c) n++;
    else if (b[at] !== SPACE && b[at] !== TAB) {
      if (at - from > 16) spoiled.set(b, { sign: c, from, to: at });
      return undefined;
    }
  }
  return n >= 3 ? at : undefined;
};
const heading = (b: Bytes, at: number): number | undefined => {
  const level = run(b, at, HASH);
  return level >= 1 && level <= 6 && (isGap(b[at + level]) || lineEnd(b, at + level) !== undefined) ? level : undefined;
};
/** The place after the line that makes the paragraph above it a heading. */
const underline = (b: Bytes, at: number): number | undefined => {
  const c = b[at];
  return c === EQUAL || c === DASH ? afterBlank(b, at + run(b, at, c)) : undefined;
};
const fence = (b: Bytes, at: number): { sign: number; size: number } | undefined => {
  const sign = b[at];
  if (sign !== TICK && sign !== TILDE) return undefined;
  const size = run(b, at, sign);
  if (size < 3) return undefined;
  const tick = sign === TICK ? b.indexOf(TICK, at + size) : -1;
  return tick >= 0 && tick < nextFeed(b, at + size) ? undefined : { sign, size };
};

const BLOCK_TAGS = new Set(
  ('address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form ' +
    'frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option p param search section ' +
    'summary table tbody td tfoot th thead title tr track ul').split(' '),
);
/** What ends the HTML block that starts with the `<` before `at`, for the kinds that go on over blank lines. */
const htmlEnd = (b: Bytes, at: number): string | undefined => {
  const start = ascii(b, at, at + 10);
  const tag = /^(pre|style|script|textarea)(?=[\s>]|$)/i.exec(start)?.[1];
  if (tag) return `</${tag.toLowerCase()}>`;
  if (start.startsWith('!--')) return '-->';
  if (start.startsWith('?')) return '?>';
  if (start.startsWith('![CDATA[')) return ']]>';
  return /^![A-Za-z]/.test(start) ? '>' : undefined;
};
const blockTag = (b: Bytes, at: number): boolean => {
  const found = /^\/?([A-Za-z0-9]*)(?:[ \t\r\n>]|\/>|$)/.exec(ascii(b, at, at + 14));
  return found !== null && BLOCK_TAGS.has(found[1]!.toLowerCase());
};
const ATTRIBUTE = /[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/.source;
const TAG = new RegExp(`<(?:[A-Za-z][A-Za-z0-9-]*(?:\\s+${ATTRIBUTE})*\\s*/?|/[A-Za-z][A-Za-z0-9-]*\\s*)>`, 'y');
/** The length of the HTML tag at `at` of `text`. */
const tagLength = (text: string, at: number): number => {
  TAG.lastIndex = at;
  return TAG.exec(text)?.[0].length ?? 0;
};
/** A line that holds one tag alone. */
const loneTag = (b: Bytes, at: number): boolean => {
  let end = at;
  while (lineEnd(b, end) === undefined) end++;
  const text = ascii(b, at, end);
  const length = tagLength(text, 0);
  return length > 0 && isBlank(b, at + length);
};

/** The length of a link's address at `at`; undefined when it is not one. */
const destination = (b: Bytes, from: number): number | undefined => {
  const pointed = b[from] === LT;
  let nest = 0;
  let at = pointed ? from + 1 : from;
  for (; at < b.length; at++) {
    const c = b[at]!;
    if (c === BACKSLASH && isPunctuation(b[at + 1])) at++;
    else if (pointed) {
      if (c === GT) return at + 1 - from;
      if (c === LF || c === CR || c === LT) return undefined;
    } else if (c <= 0x20) break;
    else if (c === OPEN) {
      if (nest++ > 32) return undefined;
    } else if (c === CLOSE && nest-- === 0) {
      nest = 0;
      break;
    }
  }
  return pointed || nest !== 0 ? undefined : Math.min(at, b.length) - from;
};

type Open = { kind: 'quote' | 'leaf' } | { kind: 'item'; start: number; indent: number } | { kind: 'list'; sign: number; tight: boolean; blank: boolean };

export interface Span {
  start: number;
  end: number;
}

export interface Fence extends Span {
  /** Nothing else holds it. */
  top: boolean;
  /** A line of marks ends it: without one it goes on to the end of what holds it. */
  closed: boolean;
  /** What the opening line says after the marks. */
  info: string;
}

class Blocks {
  readonly b: Bytes;
  readonly open: Open[] = [];
  /** The items of lists and the paragraphs that nothing else holds. */
  readonly spans: Span[] = [];
  /** The text of each paragraph and heading, without the marks of what holds it. */
  readonly leaves: string[] = [];
  /** The blocks of code between fences, those inside a list or a quote included. */
  readonly fences: Fence[] = [];
  /** Where the first line of an item that began empty ended. */
  #began: number | undefined;
  #blank = false;
  /** How many of the open lists had a blank line last: with none, the rest of them need no look at each line. */
  #blanks = 0;

  constructor(b: Bytes) {
    this.b = b;
    let at = 0;
    while (at < b.length) at = this.#block(at);
    while (this.open.length) this.#close(at);
  }

  /** Passes the marks of the open containers; answers how many of them the line continues. */
  #containers(line: Line, update = false): number {
    let i = 0;
    for (; i < this.open.length; i++) {
      const held = this.open[i]!;
      const saved = line.copy();
      if (held.kind === 'list' && update) {
        if (!line.ended()) this.#mark(held, false);
        else if (held.blank && line.left === 0) return this.open.length;
        else this.#mark(held, true);
      } else if (held.kind === 'quote') {
        line.spaces(3);
        if (line.quote()) continue;
        line.back(saved);
        break;
      } else if (held.kind === 'item' && !line.spaces(held.indent) && !line.ended()) {
        line.back(saved);
        break;
      }
    }
    for (let n = i + 1; this.#blanks > 0 && n < this.open.length; n++) {
      const held = this.open[n]!;
      if (held.kind === 'list') this.#mark(held, false);
    }
    return i;
  }
  #mark(list: Extract<Open, { kind: 'list' }>, blank: boolean): void {
    if (list.blank !== blank) this.#blanks += blank ? 1 : -1;
    list.blank = blank;
  }

  #close(at: number): void {
    const held = this.open.pop();
    if (held?.kind === 'list') this.#mark(held, false);
    if (held?.kind === 'list' && held.tight) this.#began = undefined;
    if (held?.kind === 'item' && this.open.length === 1) this.spans.push({ start: held.start, end: at });
  }
  #finishEmptyItem(): void {
    if (this.#began !== undefined && this.#blank && this.open.at(-1)?.kind === 'item') this.#close(this.#began);
    this.#began = undefined;
  }
  #finishList(at: number): void {
    this.#finishEmptyItem();
    if (this.open.at(-1)?.kind === 'list') this.#close(at);
    if (!this.#blank) return;
    const above = this.open.at(-2);
    if (above?.kind === 'list') above.tight = false;
    this.#blank = false;
  }
  #item(start: number, sign: number, indent: number): void {
    this.#finishEmptyItem();
    const list = this.open.at(-1);
    if (list?.kind === 'list' && list.sign === sign) {
      if (this.#blank) list.tight = false;
    } else {
      if (list) this.#finishList(start);
      this.open.push({ kind: 'list', sign, tight: true, blank: false });
    }
    this.#blank = false;
    this.open.push({ kind: 'item', start, indent });
  }

  /** Reads one block from the start of a line; answers where the next one starts. */
  #block(from: number): number {
    const { b } = this;
    let start = from;
    let line = new Line(b, start);
    const held = this.#containers(line, true);
    while (this.open.length > held) this.#close(start);
    for (;;) {
      const saved = line.copy();
      const indent = line.upTo(4);
      const at = line.at;
      const marker = indent < 4 ? line.marker(indent) : undefined;
      if (marker) {
        this.#item(at - indent, marker.sign, marker.indent);
        const next = afterBlank(b, line.at);
        if (next !== undefined) return (this.#began = next);
      } else if (indent < 4 && line.quote()) {
        this.#finishList(start);
        this.open.push({ kind: 'quote' });
      } else {
        line.back(saved);
        break;
      }
    }
    const blank = afterBlank(b, line.at);
    if (blank !== undefined) {
      const holder = this.open.at(-1);
      if (holder?.kind !== 'quote') this.#blank = true;
      // An item that began empty holds nothing after a blank line.
      if (holder?.kind === 'item' && this.#began !== undefined) holder.indent = 0;
      return blank;
    }
    const indent = line.upTo(4);
    const at = line.at;
    if (indent === 4) {
      this.#finishList(start);
      return this.#indented(at);
    }
    if (b[at] === LT) {
      const end = htmlEnd(b, at + 1);
      if (end !== undefined || blockTag(b, at + 1) || loneTag(b, at)) {
        this.#finishList(start);
        return this.#html(at, end);
      }
    }
    const broken = rule(b, at);
    if (broken !== undefined) {
      this.#finishList(start);
      return broken;
    }
    const level = heading(b, at);
    if (level !== undefined) {
      this.#finishList(start);
      const next = nextLine(b, at + level);
      this.leaves.push(this.#text(at + level, next));
      return next;
    }
    const fenced = fence(b, at);
    if (fenced) {
      this.#finishList(start);
      return this.#fenced(at, indent, fenced);
    }
    for (let size = this.#definition(line.at); size !== undefined; size = this.#definition(line.at)) {
      const end = afterBlank(b, line.at + size);
      const next = end === undefined ? undefined : this.#lazy(end);
      if (!next) {
        this.#finishList(start);
        return end ?? line.at + size;
      }
      line = next;
      start = end!;
    }
    return this.#paragraph(line.at);
  }

  #text(from: number, to: number): string {
    return Buffer.from(this.b.buffer, this.b.byteOffset + from, to - from).toString('utf8');
  }

  /** Whether what stands at `at`, after the marks of `held` containers, ends the paragraph above. */
  #interrupts(at: number, held: number): boolean {
    const { b } = this;
    if (lineEnd(b, at) !== undefined || rule(b, at) !== undefined || heading(b, at) !== undefined || fence(b, at) || b[at] === GT) return true;
    if (b[at] === LT) return htmlEnd(b, at + 1) !== undefined || blockTag(b, at + 1);
    let width = isBullet(b[at]) ? 1 : 0;
    let first = width === 1;
    if (isDigit(b[at])) {
      while (width < 9 && isDigit(b[at + width])) width++;
      first = Number(ascii(b, at, at + width)) === 1;
      const end = b[at + width];
      width = end === DOT || end === CLOSE ? width + 1 : 0;
    }
    const next = b[at + width];
    if (width === 0 || !(next === SPACE || next === TAB || lineEnd(b, at + width) !== undefined)) return false;
    // Inside the same container, neither an empty item nor a list that does not start at one.
    return held < this.open.length || (first && !isBlank(b, at + width));
  }

  /** The line after a definition or in a paragraph, when it goes on; undefined when something else starts there. */
  #lazy(at: number): Line | undefined {
    const line = new Line(this.b, at);
    const held = this.#containers(line);
    if ((!line.spaces(4) && this.#interrupts(line.at, held)) || isBlank(this.b, line.at)) return undefined;
    line.all();
    return line;
  }

  #paragraph(start: number): number {
    const { b } = this;
    this.#finishList(start);
    const top = this.open.length === 0;
    this.open.push({ kind: 'leaf' });
    let text = '';
    for (let at = start; ; ) {
      const next = nextLine(b, at);
      text += this.#text(at, next);
      const line = new Line(b, next);
      const held = this.#containers(line);
      at = line.at;
      if (!line.spaces(4)) {
        const end = held === this.open.length ? underline(b, line.at) : undefined;
        if (end !== undefined) {
          this.#close(end);
          this.leaves.push(text);
          return end;
        }
        if (this.#interrupts(line.at, held)) {
          this.#close(next);
          this.leaves.push(text);
          if (top) this.spans.push({ start, end: next });
          return next;
        }
      }
      line.all();
      if (!line.ended()) continue;
      this.#close(next);
      this.leaves.push(text);
      if (top) this.spans.push({ start, end: next });
      return next;
    }
  }

  #indented(start: number): number {
    const { b } = this;
    this.open.push({ kind: 'leaf' });
    this.#blank = false;
    for (let at = start; ; ) {
      const next = nextFeed(b, at);
      const line = new Line(b, next);
      if (this.#containers(line) < this.open.length || !(line.spaces(4) || line.ended()) || line.at === b.length) {
        this.#close(next);
        return next;
      }
      at = line.at;
      this.#blank = isBlank(b, at);
    }
  }

  #fenced(start: number, indent: number, { sign, size }: { sign: number; size: number }): number {
    const { b } = this;
    const top = this.open.length === 0;
    this.open.push({ kind: 'leaf' });
    const first = nextFeed(b, skipGaps(b, start + size));
    const info = this.#text(start + size, first).trim();
    for (let at = first; ; ) {
      const line = new Line(b, at);
      if (this.#containers(line) < this.open.length) {
        this.#close(at);
        this.fences.push({ start, end: at, top, closed: false, info });
        return at;
      }
      line.spaces(indent);
      const end = line.copy();
      if (!end.spaces(4 - indent)) {
        const found = run(b, end.at, sign);
        const after = end.at + found + run(b, end.at + found, SPACE);
        if (end.at >= b.length || (found >= size && lineEnd(b, after) !== undefined)) {
          this.#close(after);
          this.fences.push({ start, end: Math.min(after, b.length), top, closed: found >= size, info });
          return afterBlank(b, after) ?? after;
        }
      }
      at = nextFeed(b, line.at);
    }
  }

  /** An HTML block: up to the line that holds `end`, or without one up to a blank line. */
  #html(start: number, end: string | undefined): number {
    const { b } = this;
    this.open.push({ kind: 'leaf' });
    for (let at = start; ; ) {
      const next = nextFeed(b, at);
      const line = new Line(b, next);
      const goesOn = this.#containers(line) === this.open.length;
      const done = end === undefined ? line.ended() || isBlank(b, line.at) : ascii(b, at, next).includes(end);
      if (!goesOn || done || line.at === b.length) {
        this.#close(next);
        return next;
      }
      at = line.at;
    }
  }

  // ---- Link definitions: they are no paragraph ----

  /** The length of the link definition at `start`. */
  #definition(start: number): number | undefined {
    const { b } = this;
    if (b[start] !== LEFT) return undefined;
    const label = this.#label(start + 1);
    if (label === undefined || b[label] !== COLON) return undefined;
    const before = this.#gap(label + 1);
    const size = before && destination(b, before.at);
    if (!size) return undefined;
    const address = before.at + size;
    const gap = this.#gap(address);
    const alone = address - start;
    if (!gap) return alone;
    const breaks = gap.breaks + (address === b.length ? 1 : 0);
    if (gap.at === address && breaks === 0) return undefined;
    if (breaks > 1) return alone;
    const title = this.#title(gap.at);
    if (title !== undefined && isBlank(b, title)) return title - start;
    return breaks > 0 ? alone : undefined;
  }
  /** The place after the `]` that closes a label. */
  #label(start: number): number | undefined {
    const { b } = this;
    let some = false;
    let size = 0;
    for (let at = start; size < 1000; ) {
      const c = b[at];
      if (c === undefined || c === LEFT) return undefined;
      if (c === RIGHT) return some ? at + 1 : undefined;
      if (isGap(c) || c === LF || c === CR) {
        const from = at;
        let breaks = 0;
        while (isGap(b[at]) || b[at] === LF || b[at] === CR) {
          const end = lineEnd(b, at);
          if (end === undefined) {
            at++;
            continue;
          }
          if (++breaks > 1) return undefined;
          const line = new Line(b, at + end);
          const held = this.#containers(line);
          if (!line.spaces(4) && (this.#interrupts(line.at, held) || (held === this.open.length && underline(b, line.at) !== undefined))) return undefined;
          at = line.at;
        }
        size += at - from;
        continue;
      }
      some = true;
      if (c === BACKSLASH && b[at + 1] === undefined) return undefined;
      const escaped = c === BACKSLASH && isPunctuation(b[at + 1]);
      size += escaped ? 2 : c < 0x80 ? 0 : 1;
      at += escaped ? 2 : 1;
    }
    return undefined;
  }
  /** White space with at most one line break. */
  #gap(start: number): { at: number; breaks: number } | undefined {
    const { b } = this;
    let at = start;
    for (let breaks = 0; ; ) {
      at = skipGaps(b, at);
      const end = lineEnd(b, at);
      if (end === undefined) return { at, breaks };
      if (++breaks > 1) return undefined;
      const line = new Line(b, at + end);
      const held = this.#containers(line);
      if (!line.spaces(4) && (this.#interrupts(line.at, held) || underline(b, line.at) !== undefined)) return undefined;
      at = line.at;
    }
  }
  /** The place after a title. */
  #title(start: number): number | undefined {
    const { b } = this;
    const open = b[start];
    if (open !== code('"') && open !== code("'") && open !== OPEN) return undefined;
    const close = open === OPEN ? CLOSE : open;
    for (let at = start + 1; at < b.length; ) {
      const c = b[at];
      if (c === close) return at + 1;
      if (c === OPEN && close === CLOSE) return undefined;
      const end = lineEnd(b, at);
      if (end !== undefined) {
        const line = this.#lazyTitle(at + end);
        if (line === undefined) return undefined;
        at = line;
      } else at += c === BACKSLASH && b[at + 1] !== undefined && b[at + 1] !== LF && b[at + 1] !== CR ? 2 : 1;
    }
    return undefined;
  }
  #lazyTitle(at: number): number | undefined {
    const line = new Line(this.b, at);
    const held = this.#containers(line);
    if (!line.spaces(4) && (this.#interrupts(line.at, held) || underline(this.b, line.at) !== undefined)) return undefined;
    line.all();
    return isBlank(this.b, line.at) ? undefined : line.at;
  }
}

/** The top-level list items and paragraphs of a text, in order. A block mark at its start is not part of it. */
export const topSpans = (bytes: Uint8Array): Span[] => new Blocks(bytes).spans;

// ---- Code spans ----

const ADDRESS = /<(?:[A-Za-z][A-Za-z0-9.+-]{1,31}:[^\0-\x20<>]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)>/y;
const SPECIAL = /<!---?>|<!--[^]*?-->|<\?[^]*?\?>|<!\[CDATA\[[^\]]*\]+>|<![A-Za-z][^>]*>/y;
const matched = (pattern: RegExp, text: string, at: number): number => {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0].length ?? 0;
};
const GAP = /[ \t\v\f]*(?:\r\n?|\n)?[ \t\v\f]*/y;
const TITLE = /"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|\((?:\\[^]|[^()\\])*\)/y;
/** The place after `(address "title")` at `at`; undefined when it is not one. `bytes` has one for each unit of `text`. */
const afterLink = (text: string, bytes: Bytes, start: number): number | undefined => {
  if (text[start] !== '(') return undefined;
  let at = start + 1;
  at += matched(GAP, text, at);
  const size = destination(bytes, at);
  if (size === undefined) return undefined;
  at += size;
  at += matched(GAP, text, at);
  const title = matched(TITLE, text, at);
  if (title) at += title + matched(GAP, text, at + title);
  return text[at] === ')' ? at + 1 : undefined;
};

/** One unit for each character: no character past latin1 means anything to an address. */
const units = (text: string): Bytes => {
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at++) bytes[at] = Math.min(text.charCodeAt(at), 0xff);
  return bytes;
};
/** What opens a special tag, and what must come after it. Once one is missing from a place on, no later tag is looked for. */
const ENDS: readonly (readonly [open: string, end: string])[] = [['<!--', '-->'], ['<?', '?>'], ['<![CDATA[', ']'], ['<!', '>']];

function* spansOf(text: string): Generator<string> {
  /** The open brackets: whether each is an image's. The first `off` of them that are not may no longer become a link. */
  const brackets: boolean[] = [];
  let off = 0;
  let bytes: Bytes | undefined;
  /** What was looked for up to the end and is not there: a second search for it would read the whole text again. */
  const absent = new Set<number | string>();
  /** The next `]`, when it does not close a CDATA tag: it closes none that opens before it. */
  let wrong = 0;
  const special = (at: number): number => {
    const [, end] = ENDS.find(([open]) => text.startsWith(open, at)) ?? [];
    if (end === undefined || absent.has(end)) return 0;
    if (text.indexOf(end, at + 2) < 0) {
      absent.add(end);
      return 0;
    }
    if (end === ']' && at < wrong) return 0;
    const length = matched(SPECIAL, text, at);
    if (length === 0 && end === ']') wrong = text.indexOf(end, at);
    return length;
  };
  for (let at = 0; at < text.length; ) {
    const c = text[at];
    const escaped = c === '\\' && isPunctuation(text.charCodeAt(at + 1));
    if (c === '`' || (escaped && text[at + 1] === '`')) {
      const from = escaped ? at + 1 : at;
      at = from;
      while (text[at] === '`') at++;
      const want = at - from - (escaped ? 1 : 0);
      if (want === 0 || absent.has(want)) continue;
      const close = new RegExp(`(?<!\`)\`{${want}}(?!\`)`, 'g');
      close.lastIndex = at;
      const end = close.exec(text);
      if (!end) {
        absent.add(want);
        continue;
      }
      const inside = text.slice(at, end.index).replace(/[\r\n]/g, ' ');
      yield /[^ ]/.test(inside) && inside.startsWith(' ') && inside.endsWith(' ') ? inside.slice(1, -1) : inside;
      at = end.index + want;
      continue;
    }
    if (escaped) at += 2;
    else if (c === '<') at += matched(ADDRESS, text, at) || special(at) || tagLength(text, at) || 1;
    else if (c === '[') {
      brackets.push(text[at - 1] === '!' && text[at - 2] !== '\\');
      at++;
    } else if (c === ']') {
      const image = brackets.pop();
      const may = image !== undefined && (image || brackets.length >= off);
      const end = may ? afterLink(text, (bytes ??= units(text)), at + 1) : undefined;
      off = end !== undefined && !image ? brackets.length : Math.min(off, brackets.length);
      at = end ?? at + 1;
    } else at++;
  }
}

/** The blocks of code between fences, in order, by the bytes they take. */
export const fences = (bytes: Uint8Array): Fence[] => new Blocks(bytes).fences;
/** What a text writes between backticks, wherever it stands: never inside a block of code or HTML. */
export const codeSpans = (text: string): string[] => new Blocks(Buffer.from(text)).leaves.flatMap((leaf) => [...spansOf(leaf)]);
