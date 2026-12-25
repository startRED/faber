// Reading a JSON value of unknown shape, as serde's `Value` is read.
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** serde's `value["key"]`: undefined when `value` is not an object or has no such field. */
export const field = (value: unknown, key: string): unknown => (isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined);

export const asText = (v: unknown): string | null => (typeof v === 'string' ? v : null);
