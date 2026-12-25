// From a codec to text and back. The text is what serde_json wrote: `encode` for `to_string`, `encodePretty` for
// `to_string_pretty` (two spaces, no newline at the end).
import { type Codec, type Writing, byteOrder, json, parseJson } from './codec.ts';

const orderedText = (v: unknown, pad: string, pretty: boolean): string => {
  const map = v instanceof Map;
  if (!map && (typeof v !== 'object' || v === null || (JSON as unknown as { isRawJSON(v: unknown): boolean }).isRawJSON(v))) return JSON.stringify(v);
  const inner = `${pad}  `;
  const [open, close, parts] = Array.isArray(v)
    ? ['[', ']', v.map((x) => orderedText(x, inner, pretty))]
    : ['{', '}', [...(map ? v.entries() : Object.entries(v))].map(([k, x]) => `${JSON.stringify(k)}:${pretty ? ' ' : ''}${orderedText(x, inner, pretty)}`)];
  if (!parts.length) return open + close;
  return pretty ? `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${pad}${close}` : open + parts.join(',') + close;
};

const text = <T>(codec: Codec<T>, value: T, pretty: boolean): string => {
  const to: Writing = { text: true, ordered: false };
  const out = codec.write(value, to);
  // JavaScript puts keys that look like indexes first; only then does the slower writer run.
  return to.ordered ? orderedText(out, '', pretty) : JSON.stringify(out, null, pretty ? 2 : undefined);
};

export const encode = <T>(codec: Codec<T>, value: T): string => text(codec, value, false);
export const encodePretty = <T>(codec: Codec<T>, value: T): string => text(codec, value, true);

const isRaw = (v: unknown): boolean => (JSON as unknown as { isRawJSON(v: unknown): boolean }).isRawJSON(v);
const sorted = (v: unknown): unknown => {
  if (typeof v !== 'object' || v === null || isRaw(v)) return v;
  if (Array.isArray(v)) return v.map(sorted);
  const entries = [...(v instanceof Map ? (v as Map<string, unknown>) : Object.entries(v))].map(([key, inner]): [string, unknown] => [key, sorted(inner)]);
  return new Map(entries.sort(([a], [b]) => byteOrder(a, b)));
};
/**
 * The text of a value that Rust first turned into a `serde_json::Value` (`to_value`, then `to_string`): every key sorted,
 * floats as floats. The head of a conversation too big for one file is written so.
 */
export const encodeSorted = <T>(codec: Codec<T>, value: T): string => orderedText(sorted(codec.write(value, { text: true, ordered: false, value: true })), '', false);

/** Reads text; throws `DecodeError` or `SyntaxError`. A byte order mark is refused, as serde refuses it. */
export const decode = <T>(codec: Codec<T>, source: string): T => codec.read(parseJson(source), '');

/**
 * The value as it crosses to the screen or into `serde_json::Value`: fields omitted as in a file, numbers as they are. A
 * single-precision one (the codec `f32`) crosses as the double nearest to it (11.003 is 11.003000259399414), as Rust sent it;
 * a file keeps its short text, and reading it back makes it short again.
 */
export const toWire = <T>(codec: Codec<T>, value: T): unknown => codec.write(value, { text: false, ordered: false, value: true });
export const fromWire = <T>(codec: Codec<T>, value: unknown): T => codec.read(value, '');

/** `Value::to_string()`: keys sorted at every level. What hashes and the agent's own tools read. */
export const valueText = (value: unknown): string => encode(json, value);
export const valueTextPretty = (value: unknown): string => encodePretty(json, value);
