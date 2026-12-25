// Text as the engine counts it: whole characters (code points, never UTF-16 halves) and Unicode's own white space.
import { takeChars, trim, trimEnd, words } from '../lib/text.ts';

export { byteLength, lines, takeChars as take, trim, trimEnd, trimStart, words as splitWhitespace } from '../lib/text.ts';

export const longer = (text: string, most: number): boolean => takeChars(text, most).length < text.length;

// contract-request: `line` and `firstSentence` belong to src/core/conversation_state.ts (engine-core/src/conversation_state.rs).
/** `text` on one line, trimmed, cut to `most` characters with an ellipsis. */
export const line = (text: string, most: number): string => {
  const one = words(text).join(' ');
  const start = takeChars(one, most);
  return start === one ? one : `${trimEnd(start)}…`;
};

/** The first sentence of a recap: up to its first full stop, question or exclamation mark followed by a space, or all of it. */
export const firstSentence = (recap: string): string => {
  const text = trim(recap);
  const end = /[.!?。](?=\p{White_Space})/u.exec(text);
  return line(end ? text.slice(0, end.index + 1) : text, 160);
};
