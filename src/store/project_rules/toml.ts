// A reader of TOML 1.1, whole and strict: a manifest with an error anywhere gives nothing, as in the first engine.
// Dates are checked and kept as their text. contract-request: the lanes that read a CLI's config.toml need the same reader; its
// place is src/lib/toml.ts.

export class TomlError extends Error {}
/** A date or a time, as written. */
export class TomlDate {
  readonly text: string;
  constructor(text: string) {
    this.text = text;
  }
}
export type TomlValue = string | number | boolean | TomlDate | TomlValue[] | TomlTable;
export type TomlTable = Map<string, TomlValue>;
export const isTable = (value: unknown): value is TomlTable => value instanceof Map;

const MAX_DEPTH = 80;
const bad = (why: string): never => {
  throw new TomlError(why);
};

/** How a table came to be, which says who may still add to it: `made` by the path of another, `dotted` by a dotted key. */
interface Kind {
  made: boolean;
  dotted: boolean;
  inline: boolean;
}

const DATE = String.raw`(\d{4})-(\d{2})-(\d{2})`;
const TIME = String.raw`(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?`;
const WHEN = new RegExp(`^(?:${DATE}(?:[Tt ]${TIME}(?:[Zz]|[+-](\\d{2}):(\\d{2}))?)?|${TIME})$`);
/** Whether the text is a date, a time or both, and exists. */
const isDate = (text: string): boolean => {
  const m = WHEN.exec(text);
  if (!m) return false;
  const n = (i: number): number => Number(m[i] ?? 0);
  const [year, month, day] = [n(1), n(2), n(3)];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const last = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  const dated = m[1] === undefined || (month >= 1 && month <= 12 && day >= 1 && day <= last);
  return dated && Math.max(n(4), n(9)) < 24 && Math.max(n(5), n(10)) < 60 && Math.max(n(6), n(11)) <= 60 && n(7) < 24 && n(8) < 60;
};
const DIGITS = '\\d(?:_?\\d)*';
const DECIMAL = new RegExp(`^[+-]?(?:0|[1-9](?:_?\\d)*)$`);
const FLOAT = new RegExp(`^[+-]?(?:0|[1-9](?:_?\\d)*)(?:\\.${DIGITS})?(?:[eE][+-]?${DIGITS})?$`);
const RADIX = /^0(?:x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|o[0-7](?:_?[0-7])*|b[01](?:_?[01])*)$/;
const plainValue = (text: string): TomlValue => {
  if (text === 'true' || text === 'false') return text === 'true';
  const digits = text.replaceAll('_', '');
  if (DECIMAL.test(text) || RADIX.test(text)) {
    const whole = BigInt(digits.replace(/^\+/, ''));
    return whole >= -(2n ** 63n) && whole < 2n ** 63n ? Number(whole) : bad('number out of range');
  }
  if (FLOAT.test(text)) return Number.isFinite(Number(digits)) ? Number(digits) : bad('number out of range');
  if (/^[+-]?(?:inf|nan)$/.test(text)) return text.endsWith('nan') ? NaN : text.startsWith('-') ? -Infinity : Infinity;
  return isDate(text) ? new TomlDate(text) : bad('unknown value');
};

const ESCAPES: Readonly<Record<string, string>> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };
// oxlint-disable-next-line no-control-regex -- what a text of TOML may not hold
const CONTROL = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]|\r(?!\n)/;

class Reader {
  readonly text: string;
  at = 0;
  depth = 0;
  readonly kinds = new WeakMap<TomlTable, Kind>();
  /** The lists that `[[header]]` made. */
  readonly lists = new WeakSet<TomlValue[]>();
  constructor(text: string) {
    this.text = text.replace(/^\ufeff/, '');
  }

  take(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0];
    if (found !== undefined) this.at += found.length;
    return found;
  }
  has(text: string): boolean {
    if (!this.text.startsWith(text, this.at)) return false;
    this.at += text.length;
    return true;
  }
  blanks(): void {
    this.take(/[ \t]*/y);
  }
  comment(): void {
    const found = this.take(/#[^\n]*/y);
    if (found !== undefined && CONTROL.test(found.replace(/\r$/, ''))) bad('control character in a comment');
  }
  /** Blanks, comments and line ends. */
  gap(): void {
    do {
      this.blanks();
      this.comment();
    } while (this.take(/\r?\n/y) !== undefined);
  }
  lineEnd(): void {
    this.blanks();
    this.comment();
    if (this.at < this.text.length && this.take(/\r?\n/y) === undefined) bad('text after the value');
  }

  table(kind: Partial<Kind> = {}): TomlTable {
    const table: TomlTable = new Map();
    this.kinds.set(table, { made: false, dotted: false, inline: false, ...kind });
    return table;
  }

  string(): string | undefined {
    const long = this.take(/"""|'''/y);
    if (long) {
      this.take(/\r?\n/y);
      const quote = long[0]!;
      // Up to two more quotes at the end belong to the text.
      const body = this.take(quote === '"' ? /(?:[^"\\]+|\\[^]|"{1,2}(?!"))*/y : /(?:[^']+|'{1,2}(?!'))*/y) ?? '';
      const end = this.take(quote === '"' ? /"{3,5}/y : /'{3,5}/y) ?? bad('text without an end');
      const inner = (body + end.slice(3)).replaceAll('\r\n', '\n');
      if (CONTROL.test(inner)) bad('control character in a text');
      return quote === '"' ? this.escapes(inner, true) : inner;
    }
    const short = this.take(/"(?:[^"\\\n]|\\[^\n])*"|'[^'\n]*'/y);
    if (short === undefined) return undefined;
    const inner = short.slice(1, -1);
    if (CONTROL.test(inner) || inner.includes('\r')) bad('control character in a text');
    return short.startsWith('"') ? this.escapes(inner, false) : inner;
  }
  escapes(text: string, long: boolean): string {
    return text.replace(/\\(?:([ \t]*\n[ \t\n]*)|x([0-9A-Fa-f]{2})|u([0-9A-Fa-f]{4})|U([0-9A-Fa-f]{8})|([^]))/g, (_, fold?: string, x?: string, u?: string, U?: string, c = '') => {
      if (fold !== undefined) return long ? '' : bad('unknown escape');
      const hex = x ?? u ?? U;
      if (hex === undefined) return ESCAPES[c] ?? bad('unknown escape');
      const point = Number.parseInt(hex, 16);
      return point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff) ? bad('no such character') : String.fromCodePoint(point);
    });
  }

  key(): string[] {
    const path: string[] = [];
    do {
      this.blanks();
      if (/"""|'''/y.test(this.text.slice(this.at, this.at + 3))) bad('a key is one line');
      path.push(this.take(/[A-Za-z0-9_-]+/y) ?? this.string() ?? bad('a name is missing'));
      this.blanks();
    } while (this.has('.'));
    return path.length <= MAX_DEPTH ? path : bad('too deep');
  }

  value(): TomlValue {
    const text = this.string();
    if (text !== undefined) return text;
    this.depth++;
    const inner = this.has('[') ? this.list() : this.has('{') ? this.inline() : undefined;
    this.depth--;
    // A date may have a space before its time.
    return inner ?? plainValue(this.take(/\d{4}-\d{2}-\d{2} \d{2}:[\d:.]*(?:[Zz]|[+-][\d:]+)?|[^\s,\]}#=[{"']+/y) ?? bad('a value is missing'));
  }
  list(): TomlValue[] {
    if (this.depth > MAX_DEPTH) bad('too deep');
    const items: TomlValue[] = [];
    for (this.gap(); !this.has(']'); this.gap()) {
      items.push(this.value());
      this.gap();
      if (!this.has(',') && this.text[this.at] !== ']') bad('a comma is missing');
    }
    return items;
  }
  inline(): TomlTable {
    if (this.depth > MAX_DEPTH) bad('too deep');
    const table = this.table({ inline: true });
    for (this.gap(); !this.has('}'); this.gap()) {
      this.pair(table, true);
      this.gap();
      if (!this.has(',') && this.text[this.at] !== '}') bad('a comma is missing');
    }
    return table;
  }

  pair(table: TomlTable, inline: boolean): void {
    const path = this.key();
    if (!this.has('=')) bad('`=` is missing');
    this.blanks();
    const value = this.value();
    const name = path.pop()!;
    const holder = this.descend(table, path, true, inline);
    // A dotted key never adds to a table that has a place of its own.
    if ((path.length > 0 && !this.kinds.get(holder)!.made) || holder.has(name)) bad('duplicate key');
    holder.set(name, value);
  }

  /** The table at a path, making those that are missing. */
  descend(from: TomlTable, path: readonly string[], dotted: boolean, inline = false): TomlTable {
    let table = from;
    for (const name of path) {
      const found = table.get(name);
      const next = Array.isArray(found) && this.lists.has(found) ? found.at(-1) : found;
      if (next === undefined) {
        const made = this.table({ made: true, dotted, inline });
        table.set(name, made);
        table = made;
        continue;
      }
      if (!isTable(next)) return bad('not a table');
      const kind = this.kinds.get(next)!;
      if ((kind.inline && !inline) || (dotted && !kind.made)) bad('duplicate key');
      if (dotted) kind.dotted = true;
      table = next;
    }
    return table;
  }

  header(root: TomlTable): TomlTable {
    const many = this.has('[');
    const path = this.key();
    if (!this.has(many ? ']]' : ']')) bad('a header without an end');
    this.lineEnd();
    const name = path.pop()!;
    const holder = this.descend(root, path, false);
    const found = holder.get(name);
    if (many) {
      const list: TomlValue[] = found === undefined ? [] : Array.isArray(found) && this.lists.has(found) ? found : bad('duplicate key');
      this.lists.add(list);
      holder.set(name, list);
      const table = this.table();
      list.push(table);
      return table;
    }
    if (found === undefined) {
      const table = this.table();
      holder.set(name, table);
      return table;
    }
    const kind = isTable(found) ? this.kinds.get(found)! : undefined;
    if (!isTable(found) || !kind?.made || kind.dotted) return bad('duplicate key');
    kind.made = false;
    return found;
  }

  document(): TomlTable {
    const root = this.table();
    let table = root;
    for (this.gap(); this.at < this.text.length; this.gap()) {
      if (this.has('[')) table = this.header(root);
      else {
        this.pair(table, false);
        this.lineEnd();
      }
    }
    return root;
  }
}

/** The document; throws a `TomlError` when any of it is wrong. */
export const parseToml = (text: string): TomlTable => new Reader(text).document();
