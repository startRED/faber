// Reading the small local logs: a line that does not parse is skipped.
import { lines } from '../lib/text.ts';
import { parseLine } from '../lib/jsonl.ts';

/** The values of a log's lines. */
export const linesOf = (text: string): unknown[] => lines(text).map(parseLine).filter((v) => v !== undefined);
/** A field of an object read from JSON; undefined for anything that has none. */
export const field = (v: unknown, name: string): unknown =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.hasOwn(v, name) ? (v as Record<string, unknown>)[name] : undefined;
export const textField = (v: unknown, name: string): string | undefined => {
  const found = field(v, name);
  return typeof found === 'string' ? found : undefined;
};
