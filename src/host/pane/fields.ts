// Reading what a page or the DevTools protocol answered: nothing in it has a type until it is looked at.

export const field = (value: unknown, ...path: (string | number)[]): unknown => {
  let at = value;
  for (const key of path) {
    if (typeof at !== 'object' || at === null || !Object.hasOwn(at, key)) return undefined;
    at = (at as Record<string | number, unknown>)[key];
  }
  return at;
};
export const textAt = (value: unknown, ...path: (string | number)[]): string | null => {
  const found = field(value, ...path);
  return typeof found === 'string' ? found : null;
};
/** A finite number, else null. */
export const numberAt = (value: unknown, ...path: (string | number)[]): number | null => {
  const found = field(value, ...path);
  return typeof found === 'number' && Number.isFinite(found) ? found : null;
};
export const listAt = (value: unknown, ...path: (string | number)[]): unknown[] => {
  const found = field(value, ...path);
  return Array.isArray(found) ? found : [];
};
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
