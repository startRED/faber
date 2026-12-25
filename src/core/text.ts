// The text rules of the Rust engine that JavaScript does differently: what counts as a space, what a character is (a code
// point, never a UTF-16 unit) and how strings are ordered. Used wherever a result is stored or compared with one.

const SPACE = /^\p{White_Space}$/u;
export const isSpace = (c: string): boolean => SPACE.test(c);

export const trimStart = (s: string): string => s.replace(/^\p{White_Space}+/u, '');
export const trimEnd = (s: string): string => s.replace(/(?<!\p{White_Space})\p{White_Space}+$/u, '');
export const trim = (s: string): string => trimEnd(trimStart(s));

/** Rust's `split_whitespace`. */
export const words = (s: string): string[] => s.split(/\p{White_Space}+/u).filter((w) => w !== '');

/** Rust's `lines`: `\n` or `\r\n` ends a line, and a final one opens no empty line. */
export function lines(s: string): string[] {
  const all = s.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (s.endsWith('\n') || s === '') all.pop();
  return all;
}

export const count = (s: string): number => Array.from(s).length;

/** The first `n` characters. */
export const take = (s: string, n: number): string => Array.from(s).slice(0, n).join('');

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

export const asciiLower = (s: string): string => s.replace(/[A-Z]+/g, (upper) => upper.toLowerCase());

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
