// Text as the engine counts it: whole characters (code points, never UTF-16 halves) and Unicode's own white space.

const SPACE = /\p{White_Space}+/u;
const LEADING = /^\p{White_Space}+/u;
const TRAILING = /\p{White_Space}+$/u;

export const trimStart = (text: string): string => text.replace(LEADING, '');
/** The end is walked by hand: a pattern anchored at the end is slow on a long text full of spaces. */
export const trimEnd = (text: string): string => {
  let end = text.length;
  while (end > 0 && TRAILING.test(text[end - 1] as string)) end--;
  return text.slice(0, end);
};
export const trim = (text: string): string => trimEnd(trimStart(text));
export const splitWhitespace = (text: string): string[] => text.split(SPACE).filter((word) => word !== '');

/** Where character `n` starts, or -1 when the text is shorter. Reads no further than that character. */
const charAt = (text: string, n: number): number => {
  let at = 0;
  for (; n > 0 && at < text.length; n--) at += (text.codePointAt(at) as number) > 0xffff ? 2 : 1;
  return at < text.length ? at : -1;
};
/** The first `most` characters. */
export const take = (text: string, most: number): string => {
  const at = charAt(text, most);
  return at < 0 ? text : text.slice(0, at);
};
export const longer = (text: string, most: number): boolean => charAt(text, most) >= 0;

// contract-request: `line` and `firstSentence` belong to src/core/conversation_state.ts (engine-core/src/conversation_state.rs).
/** `text` on one line, trimmed, cut to `most` characters with an ellipsis. */
export const line = (text: string, most: number): string => {
  const one = splitWhitespace(text).join(' ');
  const at = charAt(one, most);
  return at < 0 ? one : `${trimEnd(one.slice(0, at))}…`;
};

/** The first sentence of a recap: up to its first full stop, question or exclamation mark followed by a space, or all of it. */
export const firstSentence = (recap: string): string => {
  const text = trim(recap);
  const end = /[.!?。](?=\p{White_Space})/u.exec(text);
  return line(end ? text.slice(0, end.index + 1) : text, 160);
};

/** `text.lines()`: without the line ends, and no empty line after a last line end. */
export const lines = (text: string): string[] => {
  const all = text.split('\n');
  const last = all.pop() as string;
  const whole = all.map((one) => (one.endsWith('\r') ? one.slice(0, -1) : one));
  return last === '' ? whole : [...whole, last];
};

const encoder = new TextEncoder();
export const byteLength = (text: string): number => encoder.encode(text).length;
