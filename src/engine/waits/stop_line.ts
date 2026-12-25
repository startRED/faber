// The line an agent ends its reply with when "Keep going" has nothing left to do. It is a signal for Faber and never words
// for the person, so it leaves every reply, wherever it is.
import { isSpace, trim, trimEnd } from '../../lib/text.ts';

/** A model on this PC still ends with it; the others close with a box that says the request is done. */
export const STOP = '[keep going: stop]';

/** What a model puts around a line: quotes, bold, a code mark. */
const MARKS = '`*_"\'';
const isMark = (c: string): boolean => MARKS.includes(c);
const says = (text: string): boolean => /^\[keep going: stop\]$/i.test(text);

/** Where the answer ends once the line is taken off its end, or null when it does not end with it. */
export const stopAt = (text: string): number | null => {
  let end = text.length;
  while (end > 0 && (isSpace(text[end - 1]!) || isMark(text[end - 1]!) || text[end - 1] === '.')) end -= 1;
  const start = end - STOP.length;
  if (start < 0 || !says(text.slice(start, end))) return null;
  const line = text.lastIndexOf('\n', start - 1) + 1;
  const alone = text.slice(line, start).split('').every((c) => isSpace(c) || isMark(c));
  return trimEnd(text.slice(0, alone ? line : start)).length;
};

const bare = (line: string): boolean => {
  const text = trim(line);
  let [from, to] = [0, text.length];
  while (from < to && (isMark(text[from]!) || text[from] === '.')) from += 1;
  while (to > from && (isMark(text[to - 1]!) || text[to - 1] === '.')) to -= 1;
  return says(trim(text.slice(from, to)));
};

export interface Stripped {
  readonly text: string;
  /** Where a place in the old text is in the new one. */
  readonly at: (place: number) => number;
}
/** The reply without the line, or null when it never had it. */
export const stripStop = (text: string): Stripped | null => {
  const cuts: { readonly start: number; readonly size: number }[] = [];
  let kept = '';
  let at = 0;
  for (const line of text.split(/(?<=\n)/)) {
    if (bare(line)) cuts.push({ start: at, size: line.length });
    else kept += line;
    at += line.length;
  }
  const end = stopAt(kept);
  if (end !== null) kept = kept.slice(0, end);
  else if (cuts.length === 0) return null;
  kept = trimEnd(kept);
  const shift = (place: number): number => cuts.reduce((sum, cut) => (cut.start < place ? sum + Math.min(place - cut.start, cut.size) : sum), 0);
  return { text: kept, at: (place) => Math.min(place - shift(place), kept.length) };
};
