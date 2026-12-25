// Text as Rust saw it. JavaScript counts UTF-16 units and its `trim` disagrees on two characters; limits and hashes made by
// the first engine depend on the difference, so code that ports a limit uses these.

/** Rust's `char::is_whitespace`: unlike `\s`, it has U+0085 and not U+FEFF. */
const SPACE = '[\\t-\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000]';
const START = new RegExp(`^${SPACE}+`);
const END = new RegExp(`${SPACE}$`);
const SPACES = new RegExp(`${SPACE}+`);

const ONE_SPACE = new RegExp(`^${SPACE}$`);
/** Rust's `char::is_whitespace` of one character. */
export const isSpace = (c: string): boolean => ONE_SPACE.test(c);

export const trimStart = (s: string): string => s.replace(START, '');
/** A loop, since a pattern for spaces at the end takes quadratic time on a long run of them in the middle. */
export const trimEnd = (s: string): string => {
  let end = s.length;
  while (end > 0 && END.test(s[end - 1]!)) end--;
  return s.slice(0, end);
};
/** Controls and marks nobody sees. The joiners U+200C and U+200D stay: they decide how Persian, Indic and emoji text is spelled. */
const UNSEEN = /\p{Cc}|[\u00AD\u061C\u180E\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB]/gu;
export const visible = (s: string): string => s.replace(UNSEEN, '');
/** Without the characters of `drop` it ends with. A pattern such as `/ +$/` would try every run in the middle of the text again,
 * which takes quadratic time: 85 s were measured for 256 KB of quotes. `tests/node/slow_patterns.test.ts` refuses one in `src`. */
export const withoutLast = (s: string, drop: string): string => {
  let end = s.length;
  while (end > 0 && drop.includes(s[end - 1]!)) end--;
  return s.slice(0, end);
};
/** The same at both ends. */
export const withoutEnds = (s: string, drop: string): string => {
  let from = 0;
  while (from < s.length && drop.includes(s[from]!)) from++;
  return withoutLast(s.slice(from), drop);
};
export const withoutLineEnd = (s: string): string => withoutLast(s, '\r\n');
export const trim = (s: string): string => trimEnd(trimStart(s));
export const isBlank = (s: string): boolean => trimStart(s) === '';
/** `split_whitespace`: the words, never an empty one. */
export const words = (s: string): string[] => s.split(SPACES).filter((w) => w !== '');
/** `lines`: split at `\n`, without a `\r` before it, and with no last empty line. */
export const lines = (s: string): string[] => {
  const all = s.split('\n');
  const last = all.pop();
  const out = all.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (last) out.push(last);
  return out;
};

/** `str::len`: bytes of UTF-8. */
export const byteLength = (s: string): number => Buffer.byteLength(s);
/** `chars().count()`. */
export const charCount = (s: string): number => {
  let n = 0;
  for (const _ of s) n++;
  return n;
};
/** Where the character number `n` starts, or null when the text has no more than `n`. */
export function nthAt(s: string, n: number): number | null {
  let at = 0;
  let seen = 0;
  for (const c of s) {
    if (seen++ === n) return at;
    at += c.length;
  }
  return null;
}

/** Rust's `str` order (UTF-8 bytes, so code points), which differs from JavaScript's above the basic plane. */
export function byCodePoint(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < x.length && i < y.length; i++) {
    const d = (x[i]?.codePointAt(0) ?? 0) - (y[i]?.codePointAt(0) ?? 0);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

const lowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;
/** `chars().take(n)`. */
export const takeChars = (s: string, n: number): string => {
  if (s.length <= n) return s;
  let at = 0;
  for (let left = n; left > 0 && at < s.length; left--) at += s.codePointAt(at)! > 0xffff ? 2 : 1;
  return s.slice(0, at);
};
/** The last `n` characters. */
export const lastChars = (s: string, n: number): string => {
  let at = s.length;
  for (let left = n; left > 0 && at > 0; left--) at -= at > 1 && lowSurrogate(s.charCodeAt(at - 1)) ? 2 : 1;
  return s.slice(at);
};
const unitBytes = (point: number): number => (point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4);
/** The longest start of `s` that fits in `max` bytes of UTF-8, never half a character. */
export const cutBytes = (s: string, max: number): string => {
  if (s.length * 3 <= max) return s;
  let at = 0;
  for (let used = 0; at < s.length; ) {
    const point = s.codePointAt(at)!;
    used += unitBytes(point);
    if (used > max) break;
    at += point > 0xffff ? 2 : 1;
  }
  return s.slice(0, at);
};
/** The longest end of `s` that fits in `max` bytes of UTF-8. */
export const lastBytes = (s: string, max: number): string => {
  if (s.length * 3 <= max) return s;
  let at = s.length;
  for (let used = 0; at > 0; ) {
    const step = at > 1 && lowSurrogate(s.charCodeAt(at - 1)) ? 2 : 1;
    used += unitBytes(s.codePointAt(at - step)!);
    if (used > max) break;
    at -= step;
  }
  return s.slice(at);
};
/** A cut in UTF-16 units, as the screen counts, that never splits a pair. */
export const cutUnits = (s: string, max: number): string => (s.length <= max ? s : s.slice(0, lowSurrogate(s.charCodeAt(max)) && max > 0 ? max - 1 : max));

/** `char::is_alphanumeric`. */
export const isAlphanumeric = (c: string): boolean => /^[\p{Alphabetic}\p{N}]$/u.test(c);
/** `to_ascii_lowercase`: leaves every other letter alone. */
export const asciiLower = (s: string): string => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());
export const equalsIgnoringAsciiCase = (a: string, b: string): boolean => a.length === b.length && asciiLower(a) === asciiLower(b);
