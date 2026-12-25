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
  /** Set when a map has keys JavaScript would reorder: the text then goes through the slower ordered writer. */
  ordered: boolean;
}

export interface Codec<T> {
  read(value: unknown, at: string): T;
  write(value: T, to: Writing): unknown;
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const kindOf = (v: unknown): string => (v === null ? 'null' : v === undefined ? 'nothing' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const bad = (at: string, want: string, got: unknown): never => {
  throw new DecodeError(at, `expected ${want}, got ${kindOf(got)}`);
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

const wholeNumber = (v: number): number => {
  if (!Number.isInteger(v)) throw new TypeError(`expected a whole number to write, got ${v}`);
  return Object.is(v, -0) ? 0 : v;
};

/** u8 to u64 and usize. */
export const uint: Codec<number> = {
  read: (v, at) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : bad(at, 'a whole number', v)),
  write: (v) => {
    if (v < 0) throw new TypeError(`expected a number from zero up, got ${v}`);
    return wholeNumber(v);
  },
};

/** i8 to i64. */
export const int: Codec<number> = {
  read: (v, at) => (typeof v === 'number' && Number.isInteger(v) ? v : bad(at, 'a whole number', v)),
  write: wholeNumber,
};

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

const rawJson = (text: string): unknown => (JSON as unknown as { rawJSON(text: string): unknown }).rawJSON(text);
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
  write: (v, to) => floatOut(shortestF32(v), to),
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
  if (typeof v !== 'object' || v === null) return v === undefined ? null : v;
  if (Array.isArray(v)) return v.map((item) => sortedValue(item, to));
  const entries: [string, unknown][] = [];
  for (const key of Object.keys(v).sort(byteOrder)) {
    const inner = (v as Json)[key];
    if (inner !== undefined) entries.push([whole(key), sortedValue(inner, to)]);
  }
  return orderedMap(entries, to);
};

/**
 * Any JSON (`serde_json::Value`): its keys are written sorted. One thing is not kept, because `JSON.parse` does not keep it:
 * a whole float inside such a value (`1.0`) is written `1`, and an integer past 2^53 is rounded.
 */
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
    read: (v, at) => (typeof v === 'string' && known.has(v) ? (v as T) : bad(at, `one of ${words.join(', ')}`, v)),
    write: (v) => {
      if (!known.has(v)) throw new TypeError(`"${v}" is not one of ${words.join(', ')}`);
      return v;
    },
  };
};

// ---- Containers ----

export const list = <T>(item: Codec<T>): Codec<T[]> => ({
  read: (v, at) => (Array.isArray(v) ? v.map((x, i) => item.read(x, `${at}[${i}]`)) : bad(at, 'a list', v)),
  write: (v, to) => v.map((x) => item.write(x, to)),
});

/** A `BTreeSet<String>`: a list without repeats, written sorted. */
export const set = <T extends string>(item: Codec<T>): Codec<T[]> => ({
  read: (v, at) => [...new Set(list(item).read(v, at))].sort(byteOrder),
  write: (v, to) => [...new Set(v)].sort(byteOrder).map((x) => item.write(x, to)),
});

type Items<T extends readonly unknown[]> = { [K in keyof T]: Codec<T[K]> };
/** A Rust tuple or fixed array: exactly these items. */
export const tuple = <T extends readonly unknown[]>(...items: Items<T>): Codec<T> => ({
  read: (v, at) => {
    if (!Array.isArray(v) || v.length !== items.length) return bad(at, `a list of ${items.length}`, v);
    return items.map((c: Codec<unknown>, i: number) => c.read(v[i], `${at}[${i}]`)) as unknown as T;
  },
  write: (v, to) => items.map((c: Codec<unknown>, i: number) => c.write(v[i], to)),
});

/** A `BTreeMap` keyed by text, by an enum (whose order in Rust is alphabetical for every one here) or by a whole number. */
export const map = <V, K extends string = string>(item: Codec<V>, keys: Codec<K> = str as Codec<K>): Codec<Partial<Record<K, V>>> => ({
  read: (v, at) => {
    if (!isObject(v)) return bad(at, 'an object', v);
    // `fromEntries` defines each key, so one named `__proto__` stays a key.
    return Object.fromEntries(Object.entries(v).map(([key, inner]) => [keys.read(key, at), item.read(inner, `${at}.${key}`)])) as Partial<Record<K, V>>;
  },
  write: (v, to) => {
    const entries: [string, unknown][] = [];
    for (const key of Object.keys(v).sort(byteOrder)) {
      const inner = (v as Json)[key];
      if (inner !== undefined) entries.push([key, item.write(inner as V, to)]);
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

export const struct = <T extends object>(fields: Fields<T>, shape: Shape = {}): Codec<T> => {
  const known = Object.entries(fields) as [string, Field<unknown>][];
  const names = new Set(known.map(([name]) => name));
  return {
    read: (v, at) => {
      if (!isObject(v)) return bad(at, 'an object', v);
      const out: Json = {};
      for (const [name, field] of known) {
        const inner = field.read(v[name], at ? `${at}.${name}` : name);
        if (inner !== undefined) out[name] = inner;
      }
      if (shape.strict || shape.extra) {
        for (const name of Object.keys(v)) {
          if (names.has(name)) continue;
          if (shape.strict) throw new DecodeError(at, `unknown field "${name}"`);
          out[name] = v[name];
        }
      }
      return out as T;
    },
    write: (v, to) => {
      const from = v as Json;
      const out: Json = {};
      for (const [name, field] of known) {
        let inner: unknown;
        try {
          inner = field.write(from[name], to);
        } catch (e) {
          throw e instanceof TypeError ? new TypeError(`${name}: ${e.message}`) : e;
        }
        if (inner !== undefined) out[name] = inner;
      }
      if (shape.extra) {
        const rest = Object.keys(from).filter((name) => !names.has(name) && from[name] !== undefined);
        for (const name of rest.sort(byteOrder)) out[name] = json.write(from[name], to);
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
      return { [tag]: name, ...inner.read(rest, at) } as T;
    },
    write: (v, to) => {
      const name = (v as Json)[tag] as string;
      const inner = known.get(name);
      if (!inner) throw new TypeError(`"${name}" is not a known ${tag}`);
      return { [tag]: name, ...(inner.write(v as Json, to) as Json) };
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
      if (name !== undefined && inner) return { [name]: inner.read(v[name], `${at}.${name}`) } as T;
    }
    return bad(at, `one of ${[...units, ...Object.keys(cases)].join(', ')}`, v);
  },
  write: (v, to) => {
    if (typeof v === 'string') return v;
    const [name, inner] = Object.entries(v as Json)[0] ?? ['', undefined];
    const codec = cases[name];
    if (!codec) throw new TypeError(`"${name}" is not a known word`);
    return { [name]: codec.write(inner, to) };
  },
});

/** A codec whose reading goes through `fix` first: an old spelling, a value that no longer counts. */
export const reading = <T>(c: Codec<T>, fix: (value: unknown) => unknown): Codec<T> => ({ read: (v, at) => c.read(fix(v), at), write: c.write });
