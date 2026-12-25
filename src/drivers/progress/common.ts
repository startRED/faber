import { at, isObject, list, str } from '../json.ts';
import { line } from '../text.ts';

/** A call the agent has to fix: the message is what it reads as the tool's answer. */
export class Refused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Refused';
  }
}
export const refuse = (message: string): never => {
  throw new Refused(message);
};

/** A field's words on one line, cut to `most` characters; nothing when there are none. */
export const textOf = (v: unknown, most: number): string | undefined => {
  const given = str(v);
  return given === undefined ? undefined : line(given, most) || undefined;
};

/** The value without the fields that say nothing, which are never stored: undefined, false, 0, '' and empty lists. */
export const lean = <T extends object>(value: T, keep: readonly (keyof T)[] = []): T => {
  const out = {} as T;
  for (const key of Reflect.ownKeys(value) as (keyof T)[]) {
    const v = value[key];
    const empty = v === undefined || v === null || v === false || v === 0 || v === '' || (Array.isArray(v) && v.length === 0);
    if (!empty || (keep.includes(key) && v !== undefined)) out[key] = v;
  }
  return out;
};

export { at, isObject, list };
