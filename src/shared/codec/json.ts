// From a codec to text and back. The text is what serde_json wrote: `encode` for `to_string`, `encodePretty` for
// `to_string_pretty` (two spaces, no newline at the end).
import { type Codec, type Writing, json } from './codec.ts';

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

/** Reads text; throws `DecodeError` or `SyntaxError`. A byte order mark is refused, as serde refuses it. */
export const decode = <T>(codec: Codec<T>, source: string): T => codec.read(JSON.parse(source), '');

/** The value as it crosses to the screen or into `serde_json::Value`: fields omitted as in a file, numbers as they are. */
export const toWire = <T>(codec: Codec<T>, value: T): unknown => codec.write(value, { text: false, ordered: false });
export const fromWire = <T>(codec: Codec<T>, value: unknown): T => codec.read(value, '');

/** `Value::to_string()`: keys sorted at every level. What hashes and the agent's own tools read. */
export const valueText = (value: unknown): string => encode(json, value);
export const valueTextPretty = (value: unknown): string => encodePretty(json, value);
