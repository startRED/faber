// Reading loosely typed JSON the way the engine always did: a missing field, a field of another type and null all read as
// nothing, so a line of a CLI with an unexpected shape never throws.

export type Json = Record<string, unknown>;

export const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
/** `v[a][b]...`, null where a step is missing. */
export const at = (v: unknown, ...path: readonly (string | number)[]): unknown => {
  let here = v;
  for (const step of path) {
    if (typeof step === 'number') here = Array.isArray(here) ? here[step] : null;
    else here = isObject(here) && Object.hasOwn(here, step) ? here[step] : null;
  }
  return here ?? null;
};
export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
/** The text, or an empty one. */
export const text = (v: unknown): string => (typeof v === 'string' ? v : '');
export const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? v : []);
export const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
/** A count: a whole number from zero up. */
export const uint = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined);
/** Whether the object has the field, null included. */
export const has = (v: unknown, key: string): boolean => isObject(v) && Object.hasOwn(v, key) && v[key] !== undefined;

const sorted = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(sorted);
  if (!isObject(v)) return v;
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((key) => [key, sorted(v[key])]),
  );
};
// contract-request: src/shared/codec/json.ts has `valueText`; use it once it is committed.
/** A value as text with its keys sorted, as `serde_json::Value` prints one. */
export const valueText = (v: unknown): string => JSON.stringify(sorted(v ?? null));

/** A line of a CLI, or undefined when it is not JSON. */
export const parse = (line: string): { readonly value: unknown } | undefined => {
  try {
    return { value: JSON.parse(line) };
  } catch {
    return undefined;
  }
};
