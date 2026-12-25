// Reading loosely typed JSON the way the engine always did: a missing field, a field of another type and null all read as
// nothing, so a line with an unexpected shape never throws.
// contract-request: lane read-claude writes the same helpers in src/drivers/json.ts and src/drivers/text.ts; keep one.

export type Json = { [key: string]: unknown };

export const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/** `v[a][b]...`, null where a step is missing. */
export const at = (v: unknown, ...path: readonly string[]): unknown => {
  let here = v;
  for (const step of path) here = isObject(here) && Object.hasOwn(here, step) ? here[step] : null;
  return here ?? null;
};
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
/** The text, or an empty one. */
export const text = (v: unknown): string => (typeof v === 'string' ? v : '');
/** The text when it is not empty. */
export const filled = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
/** The text when it holds more than white space. */
export const said = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v : undefined);
export const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
export const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
export const int = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) ? v : undefined);
/** A count: a whole number from zero up. */
export const uint = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined);
/** Whether the object has the field, null included. */
export const has = (v: unknown, key: string): boolean => isObject(v) && Object.hasOwn(v, key);

/** Keys in the order the engine always wrote and walked them (a sorted map). */
export const keys = (v: unknown): string[] => (isObject(v) ? Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) : []);
const sorted = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(sorted);
  return isObject(v) ? Object.fromEntries(keys(v).map((key) => [key, sorted(v[key])])) : v;
};
/** A value as text with its keys sorted. */
export const valueText = (v: unknown, indent?: number): string => JSON.stringify(sorted(v ?? null), null, indent);

export const bytes = (value: string): number => Buffer.byteLength(value);
/** The first `most` whole characters. */
export const take = (value: string, most: number): string => {
  if (value.length <= most) return value;
  let end = 0;
  for (let left = most; left > 0 && end < value.length; left--) end += (value.codePointAt(end) as number) > 0xffff ? 2 : 1;
  return value.slice(0, end);
};

export const parse = (line: string): { readonly value: unknown } | undefined => {
  try {
    return { value: JSON.parse(line) };
  } catch {
    return undefined;
  }
};

/** A request id as the map key both sides agree on: 5 and "5" are the same request. */
export const idText = (id: unknown): string => (typeof id === 'string' ? id : JSON.stringify(id));
