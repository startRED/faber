import { takeChars, trim, trimEnd } from '../lib/text.ts';

const LONGEST = 40;
/** The name a person asks to be called, as Faber keeps it: no control characters, at most 40 characters; empty for none. */
export const cleanName = (typed: string): string => trimEnd(takeChars(trim(typed.replace(/\p{Cc}/gu, '')), LONGEST));
