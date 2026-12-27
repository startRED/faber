// The codec toolkit: how a value of one of Faber's shapes is read from JSON and written back, exactly as serde did it in
// the Rust engine. Three rules hold everywhere:
//
// 1. The value in memory IS the JSON value: same names, and a field the file omits is an absent property. There is no
//    second model to convert to, so the screen and the engine share one set of types.
// 2. `read` fills what serde filled (a missing `#[serde(default)]` field), drops unknown fields unless the shape keeps
//    them, and throws `DecodeError` where serde refused.
// 3. `write` answers the fields in the order serde wrote them and leaves out what serde left out. `encode` (json.ts) turns
//    that into the same bytes, numbers included.

/** Why a value could not be read: `at` is the path inside it. */
export class DecodeError extends Error {
  readonly at: string;
  constructor(at: string, why: string) {
    super(`${at || 'value'}: ${why}`);
    this.name = 'DecodeError';
    this.at = at;
  }
}

/** What a write is for: `text` when it becomes JSON text (floats and map order then need care), or a value sent as it is. */
export interface Writing {
  readonly text: boolean;
  /** Fields this Faber does not know are written too (`keepingUnknown`). */
  more?: boolean;
  /** Set when a map has keys JavaScript would reorder: the text then goes through the slower ordered writer. */
  ordered: boolean;
  /** Rust went through `serde_json::Value` (`encodeSorted`, `toWire`), which holds an f32 as the double nearest to it. */
  readonly value?: boolean;
}

export interface Codec<T> {
  read(value: unknown, at: string): T;
  write(value: T, to: Writing): unknown;
  /** The words of an enum in the order Rust declares them, which is how a map or a set of them is written. */
  readonly order?: readonly string[];
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const kindOf = (v: unknown): string => (v === null ? 'null' : v === undefined ? 'nothing' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const bad = (at: string, want: string, got: unknown): never => {
  throw new DecodeError(at, `expected ${want}, got ${kindOf(got)}`);
};

// ---- Numbers as the file spelled them ----
//
// `JSON.parse` turns `5.0` into 5 and rounds an integer past 2^53; serde_json keeps both. `decode` remembers, for the
// object or list that holds such a number, the text it is written back as while the number has not changed. The values
// themselves stay plain numbers. A copy made with `{ ...value }` forgets it.

type Spelled = Map<string, string>;
const spelled = new WeakMap<object, Spelled>();
/** The spelling of the number being read now, when JavaScript's own would differ: `5.0` is no whole number to serde. */
let heard: string | undefined;

const remember = (holder: object, key: string, text: string): void => {
  let own = spelled.get(holder);
  if (!own) spelled.set(holder, (own = new Map()));
  own.set(key, text);
};
/** What serde_json writes for a number it read as `source`; undefined when that is what JavaScript writes too. */
const spelling = (source: string, value: number): string | undefined => {
  if (!Number.isFinite(value)) throw new DecodeError('', 'number out of range');
  const integer = /^-?\d+$/.test(source) && source !== '-0';
  const exact = integer && (Number.isSafeInteger(value) || (BigInt(source) >= -(2n ** 63n) && BigInt(source) < 2n ** 64n));
  const text = exact ? source : floatText(value);
  return text === String(value) ? undefined : text;
};
/** A number JavaScript might write another way. A match inside a text only costs the slower parse. */
const SUSPECT = /[:,[]\s*(?:-0|-?\d+\.\d*0|-?\d+(?:\.\d+)?[eE][+-]?\d+|-?\d{16,})\s*[,}\]]/;
/** `JSON.parse` that remembers how its numbers were spelled. */
export const parseJson = (source: string): unknown => {
  if (!SUSPECT.test(source)) return JSON.parse(source);
  return (JSON.parse as (text: string, reviver: (this: object, key: string, value: unknown, context: { source?: string }) => unknown) => unknown)(source, function (key, value, context) {
    if (typeof value === 'number' && context.source !== undefined) {
      const text = spelling(context.source, value);
      if (text !== undefined) remember(this, key, text);
    }
    return value;
  });
};
/** The raw form of a number kept as it was spelled, while it is still that number. */
const asSpelled = (own: Spelled | undefined, key: string, inner: unknown): unknown => {
  const text = typeof inner === 'number' ? own?.get(key) : undefined;
  return text !== undefined && Number(text) === inner ? rawJson(text) : inner;
};
/** Reads one part of a container, with its spelling known to the codec and carried to the object read. */
const part = (own: Spelled | undefined, key: string, out: object, read: (value: unknown, at: string) => unknown, value: unknown, at: string): unknown => {
  const text = own?.get(key);
  let inner: unknown;
  try {
    heard = text;
    inner = read(value, at);
  } finally {
    heard = undefined;
  }
  if (text !== undefined && typeof inner === 'number') remember(out, key, text);
  return inner;
};
/** `to` was made from `from` by code that knows nothing of spellings. */
const carry = <T>(from: unknown, to: T): T => {
  const own = isObject(from) && isObject(to) && (from as unknown) !== to ? spelled.get(from) : undefined;
  if (own) spelled.set(to as object, own);
  return to;
};
/** Sets a property whatever its name: `out['__proto__'] = …` would change the prototype instead. */
const put = (out: Json, name: string, value: unknown): void => {
  if (name === '__proto__') Object.defineProperty(out, name, { value, enumerable: true, configurable: true, writable: true });
  else out[name] = value;
};

// ---- Leaves ----

/** A lone surrogate would be written as an escape serde refuses to read, which makes the whole file unreadable. */
const whole = (s: string): string => (s.isWellFormed() ? s : s.toWellFormed());

export const str: Codec<string> = {
  read: (v, at) => (typeof v === 'string' ? v : bad(at, 'text', v)),
  write: (v, to) => {
    if (typeof v !== 'string') throw new TypeError(`expected text to write, got ${kindOf(v)}`);
    return to.text ? whole(v) : v;
  },
};

/** Text that Rust keeps as a free string while only these words are ever written: typed, not checked. */
export const word = <T extends string>(): Codec<T> => str as unknown as Codec<T>;

export const bool: Codec<boolean> = {
  read: (v, at) => (typeof v === 'boolean' ? v : bad(at, 'true or false', v)),
  write: (v) => v,
};

/**
 * A whole number of one Rust type. What does not fit refuses the value, as serde did: a file is then not half believed. Only
 * a fraction is dropped when it is written: a file's time has one, and refused it would keep a whole conversation unsaved.
 */
const integer = (from: number, to: number): Codec<number> => {
  const fits = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= from && v <= to;
  return {
    read: (v, at) => (fits(v) && !(heard !== undefined && /[.e]/.test(heard)) ? v : bad(at, `a whole number from ${from} to ${to}`, v)),
    write: (v) => {
      const whole = typeof v === 'number' ? Math.trunc(v) : v;
      if (!fits(whole)) throw new TypeError(`expected a whole number from ${from} to ${to}, got ${v}`);
      return Object.is(whole, -0) ? 0 : whole;
    },
  };
};
export const u8 = integer(0, 0xff);
export const u16 = integer(0, 0xffff);
export const u32 = integer(0, 0xffff_ffff);
/** Also `usize`. Past 2^53 a JavaScript number is another number, so it is refused rather than changed. */
export const u64 = integer(0, Number.MAX_SAFE_INTEGER);
export const i32 = integer(-0x8000_0000, 0x7fff_ffff);
export const i64 = integer(Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);

/** The text serde_json (zmij) gives a double: `1.0`, `0.1`, `1e+16`, `1.5e-6`. */
export const floatText = (v: number): string => {
  if (!Number.isFinite(v)) return 'null';
  if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
  const exponential = v.toExponential();
  const exponent = Number(exponential.slice(exponential.indexOf('e') + 1));
  if (exponent < -5 || exponent > 15) return exponential;
  const fixed = String(v);
  return fixed.includes('.') ? fixed : `${fixed}.0`;
};

/** The shortest double that reads back as the same single-precision number, as Rust prints an f32. */
export const shortestF32 = (v: number): number => {
  const single = Math.fround(v);
  if (!Number.isFinite(single)) return single;
  for (let digits = 1; digits <= 9; digits++) {
    const short = Number(single.toPrecision(digits));
    if (Math.fround(short) === single) return short;
  }
  return single;
};

export const rawJson = (text: string): unknown => (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(text);
/** Only a float whose text differs from JavaScript's own needs the raw form. */
const floatOut = (v: number, to: Writing): unknown => {
  if (typeof v !== 'number') throw new TypeError(`expected a number to write, got ${kindOf(v)}`);
  if (!to.text) return v;
  const text = floatText(v);
  return text === String(v) ? v : rawJson(text);
};

export const f64: Codec<number> = {
  read: (v, at) => (typeof v === 'number' ? v : bad(at, 'a number', v)),
  write: floatOut,
};
export const f32: Codec<number> = {
  read: (v, at) => (typeof v === 'number' ? shortestF32(v) : bad(at, 'a number', v)),
  write: (v, to) => floatOut(to.value ? Math.fround(v) : shortestF32(v), to),
};

/** The order of Rust's `BTreeMap<String, _>`: by UTF-8 bytes, which is by code point. */
export const byteOrder = (a: string, b: string): number => {
  if (a === b) return 0;
  const end = Math.min(a.length, b.length);
  for (let i = 0; i < end; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x === y) continue;
    // A surrogate stands for a code point above every other unit.
    const high = (unit: number): boolean => unit >= 0xd800 && unit <= 0xdfff;
    if (high(x) !== high(y)) return high(x) ? 1 : -1;
    return x - y;
  }
  return a.length - b.length;
};

const INDEX_KEY = /^(?:0|[1-9]\d{0,9})$/;
/** A map ready to write: its entries in order, as a plain object unless JavaScript would reorder its keys. */
const orderedMap = (entries: [string, unknown][], to: Writing): unknown => {
  if (to.text && entries.some(([key]) => INDEX_KEY.test(key))) {
    to.ordered = true;
    return new Map(entries);
  }
  return Object.fromEntries(entries);
};

const sortedValue = (v: unknown, to: Writing): unknown => {
  if (typeof v === 'string') return whole(v);
  // An integer of unknown spelling is taken for one; anything else is a float to serde.
  if (typeof v === 'number' && (!Number.isInteger(v) || Object.is(v, -0) || Math.abs(v) >= 1e21)) return floatOut(v, to);
  if (typeof v !== 'object' || v === null) return v === undefined ? null : v;
  const own = spelled.get(v);
  if (Array.isArray(v)) return v.map((item, i) => asSpelled(own, String(i), sortedValue(item, to)));
  const entries: [string, unknown][] = [];
  for (const key of Object.keys(v).sort(byteOrder)) {
    const inner = (v as Json)[key];
    if (inner !== undefined) entries.push([whole(key), asSpelled(own, key, sortedValue(inner, to))]);
  }
  return orderedMap(entries, to);
};

/** Any JSON (`serde_json::Value`): its keys are written sorted. */
export const json: Codec<unknown> = {
  read: (v) => v ?? null,
  write: (v, to) => (to.text ? sortedValue(v, to) : (v ?? null)),
};
/** `serde_json::Map<String, Value>`. */
export const jsonMap: Codec<Record<string, unknown>> = {
  read: (v, at) => (isObject(v) ? v : bad(at, 'an object', v)),
  write: json.write,
};

export const oneOf = <T extends string>(...words: readonly T[]): Codec<T> => {
  const known = new Set<string>(words);
  return {
    order: words,
    read: (v, at) => (typeof v === 'string' && known.has(v) ? (v as T) : bad(at, `one of ${words.join(', ')}`, v)),
    write: (v) => {
      if (!known.has(v)) throw new TypeError(`"${v}" is not one of ${words.join(', ')}`);
      return v;
    },
  };
};

// ---- Containers ----

export const list = <T>(item: Codec<T>): Codec<T[]> => ({
  read: (v, at) => {
    if (!Array.isArray(v)) return bad(at, 'a list', v);
    const own = spelled.get(v);
    const out: T[] = [];
    for (let i = 0; i < v.length; i++) out.push(part(own, String(i), out, item.read, v[i], `${at}[${i}]`) as T);
    return out;
  },
  write: (v, to) => {
    const own = to.text ? spelled.get(v) : undefined;
    return v.map((x, i) => asSpelled(own, String(i), item.write(x, to)));
  },
});

/** How Rust orders the keys of a map or a set: by the enum's own order, or by the text's bytes. */
const orderOf = (keys: Codec<never> | Codec<string>): ((a: string, b: string) => number) => {
  const { order } = keys;
  return order ? (a, b) => order.indexOf(a) - order.indexOf(b) : byteOrder;
};
/** A `BTreeSet` of text or of an enum: a list without repeats, written in order. */
export const set = <T extends string>(item: Codec<T>): Codec<T[]> => ({
  read: (v, at) => [...new Set(list(item).read(v, at))].sort(orderOf(item)),
  write: (v, to) => [...new Set(v)].sort(orderOf(item)).map((x) => item.write(x, to)),
});

/** The parts Rust compares a path by on Windows: either slash, no empty part or `.`, and the drive's letter in one case. */
const pathParts = (path: string): string[] => {
  const drive = /^[A-Za-z]:/.test(path) ? path.slice(0, 2).toUpperCase() : '';
  const rest = path.slice(drive.length);
  const root = /^[\\/]/.test(rest) ? ['\0'] : [];
  return [...(drive ? [`\0${drive}`] : []), ...root, ...rest.split(/[\\/]/).filter((name, i) => name !== '' && (name !== '.' || (i === 0 && !drive)))];
};
const pathOrder = (a: string, b: string): number => {
  const [x, y] = [pathParts(a), pathParts(b)];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const order = byteOrder(x[i] as string, y[i] as string);
    if (order) return order;
  }
  return x.length - y.length;
};
/** A `BTreeSet<PathBuf>` of folders on this PC: two spellings of one path are one, and the first stays. */
export const pathSet: Codec<string[]> = {
  read: (v, at) => pathSetOf(list(str).read(v, at)),
  write: (v, to) => pathSetOf(v).map((x) => str.write(x, to)),
};
const pathSetOf = (paths: readonly string[]): string[] => paths.toSorted(pathOrder).filter((path, i, all) => i === 0 || pathOrder(all[i - 1] as string, path) !== 0);

type Items<T extends readonly unknown[]> = { [K in keyof T]: Codec<T[K]> };
/** A Rust tuple or fixed array: exactly these items. */
export const tuple = <T extends readonly unknown[]>(...items: Items<T>): Codec<T> => ({
  read: (v, at) => {
    if (!Array.isArray(v) || v.length !== items.length) return bad(at, `a list of ${items.length}`, v);
    const own = spelled.get(v);
    const out: unknown[] = [];
    items.forEach((c: Codec<unknown>, i: number) => out.push(part(own, String(i), out, c.read, v[i], `${at}[${i}]`)));
    return out as unknown as T;
  },
  write: (v, to) => items.map((c: Codec<unknown>, i: number) => asSpelled(to.text ? spelled.get(v) : undefined, String(i), c.write(v[i], to))),
});

/** A `BTreeMap` keyed by text or by an enum. */
export const map = <V, K extends string = string>(item: Codec<V>, keys: Codec<K> = str as Codec<K>): Codec<Partial<Record<K, V>>> => ({
  read: (v, at) => {
    if (!isObject(v)) return bad(at, 'an object', v);
    const own = spelled.get(v);
    const out: Json = {};
    for (const key of Object.keys(v)) put(out, keys.read(key, at), part(own, key, out, item.read, v[key], `${at}.${key}`));
    return out as Partial<Record<K, V>>;
  },
  write: (v, to) => {
    const own = to.text ? spelled.get(v) : undefined;
    const entries: [string, unknown][] = [];
    for (const key of Object.keys(v).sort(orderOf(keys as Codec<string>))) {
      const inner = (v as Json)[key];
      if (inner !== undefined) entries.push([key, asSpelled(own, key, item.write(inner as V, to))]);
    }
    return orderedMap(entries, to);
  },
});
/** A map whose keys are whole numbers in Rust: kept in number order, which is JavaScript's own for keys from zero up. */
export const numberMap = <V>(item: Codec<V>): Codec<Record<string, V>> => ({
  read: (v, at) => map(item).read(v, at) as Record<string, V>,
  write: (v, to) => Object.fromEntries(Object.keys(v).sort((a, b) => Number(a) - Number(b)).map((k) => [k, item.write(v[k] as V, to)])),
});

/** `Option<T>` where it stands alone (a list item, a whole answer): the value or null. */
export const orNull = <T>(item: Codec<T>): Codec<T | null> => ({
  read: (v, at) => (v === null || v === undefined ? null : item.read(v, at)),
  write: (v, to) => (v === null || v === undefined ? null : item.write(v, to)),
});

/** Nothing (`()`), which crosses as null. */
export const nothing: Codec<void> = { read: () => undefined, write: () => null };

// ---- Objects ----

export interface Field<T> {
  /** `undefined` leaves the property out. */
  read(value: unknown, at: string): T | undefined;
  /** `undefined` leaves the field out. */
  write(value: T | undefined, to: Writing): unknown;
}

/** Always there, both ways. */
export const req = <T>(c: Codec<T>): Field<T> => ({
  read: (v, at) => (v === undefined ? bad(at, 'a value', v) : c.read(v, at)),
  write: (v, to) => {
    if (v === undefined) throw new TypeError('a required field has no value');
    return c.write(v, to);
  },
});
/** `Option` left out when there is none. An empty text or list that is there is written. */
export const opt = <T>(c: Codec<T>): Field<T | undefined> => ({
  read: (v, at) => (v === undefined || v === null ? undefined : c.read(v, at)),
  write: (v, to) => (v === undefined || v === null ? undefined : c.write(v, to)),
});
/** `Option` always written, as null when there is none. */
export const nullable = <T>(c: Codec<T>): Field<T | null> => ({
  read: (v, at) => (v === undefined || v === null ? null : c.read(v, at)),
  write: (v, to) => (v === undefined || v === null ? null : c.write(v, to)),
});
/** Always written; when a file lacks it, `value` stands in. */
export const def = <T>(c: Codec<T>, value: () => T): Field<T> => ({
  read: (v, at) => (v === undefined ? value() : c.read(v, at)),
  write: (v, to) => c.write(v === undefined ? value() : v, to),
});
const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || v === false || v === 0 || v === '' || (Array.isArray(v) ? v.length === 0 : isObject(v) && Object.values(v).every((x) => x === undefined));
/** Left out while it says nothing: false, zero, empty, or what `none` says. */
export const some = <T>(c: Codec<T>, none: (v: T) => boolean = isEmpty): Field<T | undefined> => ({
  read: (v, at) => (v === undefined ? undefined : c.read(v, at)),
  write: (v, to) => (v === undefined || v === null || none(v) ? undefined : c.write(v, to)),
});
/** Always written, though the screen may lack it in a value it made itself. Reads and writes like `req`. */
export const loose = <T>(f: Field<T>): Field<T | undefined> => f as Field<T | undefined>;
/** Sent, but never believed from a file: a sign of work under way that must not outlive it. */
export const unread = <T>(f: Field<T>): Field<T> => ({ read: () => undefined, write: f.write });

/** Every property of T with how it is read and written, in the order serde writes them. */
export type Fields<T> = { [K in keyof T]-?: Field<T[K]> };
interface Shape {
  /** Unknown fields refuse the whole value (`deny_unknown_fields`). */
  strict?: boolean;
  /** Unknown fields stay on the object and are written after the known ones, sorted (`#[serde(flatten)] extra`). */
  extra?: boolean;
}

/**
 * What a later Faber wrote in an object of a kept record, under a symbol: a copy made with `{ ...value }` takes it along (a
 * deep one is `cloned`), and the screen, an agent or a check of the fields never sees it.
 */
const MORE = Symbol('fields of a later Faber');
type Kept = Json & { [MORE]?: Json };
let keeping = false;
/** The same record as a file keeps it: fields this Faber does not know stay, at every level, and are written back. */
export const keepingUnknown = <T>(c: Codec<T>): Codec<T> => ({
  ...c,
  read: (v, at) => {
    const before = keeping;
    keeping = true;
    try {
      return c.read(v, at);
    } finally {
      keeping = before;
    }
  },
  write: (v, to) => {
    const before = to.more;
    to.more = true;
    try {
      return c.write(v, to);
    } finally {
      to.more = before;
    }
  },
});
/** A deep copy of a part of a record. `structuredClone` would lose what a later Faber wrote in it. */
export const cloned = <T>(value: T): T => {
  if (typeof value !== 'object' || value === null) return value;
  const out: Kept | unknown[] = Array.isArray(value) ? value.map(cloned) : {};
  if (!Array.isArray(out)) {
    for (const [name, inner] of Object.entries(value)) put(out, name, cloned(inner));
    const more = (value as Kept)[MORE];
    if (more) out[MORE] = cloned(more);
  }
  const own = spelled.get(value);
  if (own) spelled.set(out, own);
  return out as T;
};

export const struct = <T extends object>(fields: Fields<T>, shape: Shape = {}): Codec<T> => {
  const known = Object.entries(fields) as [string, Field<unknown>][];
  const names = new Set(known.map(([name]) => name));
  return {
    read: (v, at) => {
      if (!isObject(v)) return bad(at, 'an object', v);
      const own = spelled.get(v);
      const out: Kept = {};
      let found = 0;
      for (const [name, field] of known) {
        const given = v[name];
        if (given !== undefined) found++;
        const inner = part(own, name, out, field.read, given, at ? `${at}.${name}` : name);
        if (inner !== undefined) out[name] = inner;
      }
      if (keeping && !shape.strict && !shape.extra && Object.keys(v).length > found) {
        const more: Json = {};
        for (const name of Object.keys(v)) if (!names.has(name)) put(more, name, part(own, name, more, json.read, v[name], at));
        if (Object.keys(more).length) out[MORE] = more;
      }
      if (shape.strict || shape.extra) {
        for (const name of Object.keys(v)) {
          if (names.has(name)) continue;
          if (shape.strict) throw new DecodeError(at, `unknown field "${name}"`);
          put(out, name, part(own, name, out, json.read, v[name], at));
        }
      }
      return out as T;
    },
    write: (v, to) => {
      const from = v as Json;
      const own = to.text ? spelled.get(from) : undefined;
      const out: Json = {};
      for (const [name, field] of known) {
        let inner: unknown;
        try {
          inner = asSpelled(own, name, field.write(from[name], to));
        } catch (e) {
          throw e instanceof TypeError ? new TypeError(`${name}: ${e.message}`) : e;
        }
        if (inner !== undefined) out[name] = inner;
      }
      const kept = to.more ? (from as Kept)[MORE] : undefined;
      if (shape.extra || kept) {
        const others = kept ?? from;
        const spelling = kept ? (to.text ? spelled.get(kept) : undefined) : own;
        const rest = Object.keys(others).filter((name) => !names.has(name) && others[name] !== undefined).sort(byteOrder);
        const more = rest.map((name): [string, unknown] => [name, asSpelled(spelling, name, json.write(others[name], to))]);
        // JavaScript would put a field named like an index before the known ones.
        if (to.text && rest.some((name) => INDEX_KEY.test(name))) {
          to.ordered = true;
          return new Map([...Object.entries(out), ...more]);
        }
        for (const [name, inner] of more) put(out, name, inner);
      }
      return out;
    },
  };
};

/** An enum with data, tagged inside (`#[serde(tag = "kind")]`): one set of fields for each word of the tag. */
export const tagged = <T extends object, K extends keyof T & string>(
  tag: K,
  cases: { [W in T[K] & string]: Fields<Omit<Extract<T, Record<K, W>>, K>> },
  shape: Shape = {},
): Codec<T> => {
  const known = new Map(Object.entries(cases).map(([name, fields]) => [name, struct(fields as Fields<Json>, shape)]));
  return {
    read: (v, at) => {
      if (!isObject(v)) return bad(at, 'an object', v);
      const name = v[tag];
      const inner = typeof name === 'string' ? known.get(name) : undefined;
      if (!inner) return bad(`${at}.${tag}`, `one of ${[...known.keys()].join(', ')}`, name);
      const { [tag]: _, ...rest } = v;
      const out = inner.read(carry(v, rest), at);
      return carry(out, { [tag]: name, ...out }) as T;
    },
    write: (v, to) => {
      const name = (v as Json)[tag] as string;
      const inner = known.get(name);
      if (!inner) throw new TypeError(`"${name}" is not a known ${tag}`);
      const out = inner.write(v as Json, to);
      return out instanceof Map ? new Map([[tag, name], ...out]) : { [tag]: name, ...(out as Json) };
    },
  };
};

/** An enum with data tagged outside, serde's default: a word alone, or `{ word: data }`. */
export const external = <T>(units: readonly string[], cases: Record<string, Codec<unknown>>): Codec<T> => ({
  read: (v, at) => {
    if (typeof v === 'string' && units.includes(v)) return v as T;
    if (isObject(v)) {
      const [name, ...more] = Object.keys(v);
      const inner = name === undefined || more.length ? undefined : cases[name];
      if (name !== undefined && inner) {
        const out: Json = {};
        out[name] = part(spelled.get(v), name, out, inner.read, v[name], `${at}.${name}`);
        return out as T;
      }
    }
    return bad(at, `one of ${[...units, ...Object.keys(cases)].join(', ')}`, v);
  },
  write: (v, to) => {
    if (typeof v === 'string') return v;
    const [name, inner] = Object.entries(v as Json)[0] ?? ['', undefined];
    const codec = cases[name];
    if (!codec) throw new TypeError(`"${name}" is not a known word`);
    return { [name]: asSpelled(to.text ? spelled.get(v as object) : undefined, name, codec.write(inner, to)) };
  },
});

/** A codec whose reading goes through `fix` first: an old spelling. `fix` answers a value, never "none": see `fixed`. */
export const reading = <T>(c: Codec<T>, fix: (value: unknown) => unknown): Codec<T> => ({ ...c, read: (v, at) => c.read(carry(v, fix(v)), at) });
/** A field whose value goes through `fix` before the field looks at it, so `fix` may answer null for none. */
export const fixed = <T>(field: Field<T>, fix: (value: unknown) => unknown): Field<T> => ({ read: (v, at) => field.read(carry(v, fix(v)), at), write: field.write });
