// Text as the engine counts it: whole characters (code points, never UTF-16 halves) and Unicode's own white space.
import { takeChars } from '../lib/text.ts';

export { firstSentence, line } from '../core/conversation_state.ts';
export { byteLength, lines, takeChars as take, trim, trimEnd, trimStart, words as splitWhitespace } from '../lib/text.ts';

export const longer = (text: string, most: number): boolean => takeChars(text, most).length < text.length;
