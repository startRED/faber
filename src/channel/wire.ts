// The local channel between a running Faber and its command line (`faber`, in src/cli). It is a named pipe only the signed-in
// user can open, never a network port. Its names and shapes are those of the public 2.0, whose command line may ask this
// Faber and the other way round.
//
// One JSON object per line. A request is `{"id":1,"cmd":"state","args":{}}`, its reply `{"id":1,"ok":...}` or
// `{"id":1,"err":"error.key"}` with an optional `detail` and `data`, and an event `{"event":{...}}`. Two commands belong to the
// channel itself and never to the command table: `hello` (who is asking, and what Faber offers) and `subscribe`.
import { asText, isRecord } from '../lib/json.ts';
import { rawJson } from '../shared/codec/codec.ts';

/** The protocol level this build speaks. A newer Faber keeps answering older clients; a change that cannot raises it. */
export const PROTOCOL = 1;
/** The longest line the command line reads: a long conversation opened whole is several megabytes. */
export const MAX_LINE = 64 * 1024 * 1024;
/** The longest line Faber reads from a client, and the tool server from its CLI. */
export const MAX_REQUEST = 1024 * 1024;

export interface Request {
  readonly id: number | bigint;
  readonly cmd: string;
  readonly args: unknown;
}
/** Why a command was refused, as it crosses. */
export interface WireError {
  readonly key: string;
  readonly detail?: string;
  readonly data?: unknown;
}
export type Answer = { readonly ok: unknown } | { readonly error: WireError };
export type FromFaber = { readonly id: Request['id']; readonly answer: Answer } | { readonly event: unknown };

const isId = (v: unknown): v is Request['id'] => typeof v === 'bigint' ? v >= 0n && v < 2n ** 64n : typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Only a large numeric id needs the slower reviver. Leave numbers inside arguments and results alone. */
export const parseWithId = (line: string): unknown => {
  const value: unknown = JSON.parse(line);
  if (!isRecord(value) || typeof value.id !== 'number' || Math.abs(value.id) <= Number.MAX_SAFE_INTEGER) return value;
  const exact = (JSON.parse as (s: string, read: (key: string, v: unknown, context: { source?: string }) => unknown) => Record<string, unknown>)(
    line, (key, v, context) => key === 'id' && context?.source && /^-?\d{1,20}$/.test(context.source) ? BigInt(context.source) : v,
  );
  return { ...value, id: exact.id };
};
const wireId = (id: Request['id']): unknown => typeof id === 'bigint' ? rawJson(String(id)) : id;

/** Objects and lists inside each other in one request, itself included. What reads it further on walks it step by step. */
const MAX_DEPTH = 127;
/**
 * Named values in one request, and commas. A line within the size limit could hold 100,000 names, and reading them would hold
 * the engine's loop, with every click, for a third of a second. The largest honest request is a `tools_replace`, whose plan
 * carries a small file as a list of bytes; the longest list of names is a commit's, 2,000 paths.
 */
const MAX_NAMED = 10_000;
const MAX_COMMAS = 50_000;
/** Looks at the text alone, so a line past these limits is never built. */
const tooMuch = (line: string): boolean => {
  if (line.length <= MAX_DEPTH) return false;
  let depth = 0;
  let named = 0;
  let commas = 0;
  let quoted = false;
  for (let at = 0; at < line.length; at++) {
    const c = line.charCodeAt(at);
    if (quoted) {
      if (c === 92) at++;
      else if (c === 34) quoted = false;
    } else if (c === 34) quoted = true;
    else if (c === 91 || c === 123) {
      if (++depth > MAX_DEPTH) return true;
    } else if (c === 93 || c === 125) depth--;
    else if (c === 58) {
      if (++named > MAX_NAMED) return true;
    } else if (c === 44 && ++commas > MAX_COMMAS) return true;
  }
  return false;
};

/** The id of a line past those limits, to answer why: the first or the last thing it says, as Faber's own clients write it. */
export const idPastLimits = (line: string): Request['id'] | undefined => {
  const id = /^\{"id":(\d{1,20}),/.exec(line.slice(0, 40)) ?? /,"id":(\d{1,20})\}$/.exec(line.slice(-40));
  if (!id || !tooMuch(line)) return undefined;
  const n = Number(id[1]);
  const exact = Number.isSafeInteger(n) ? n : BigInt(id[1]!);
  return isId(exact) ? exact : undefined;
};
export const PAST_LIMITS: WireError = { key: 'error.host.badArgs', detail: `a request holds at most ${MAX_NAMED} names, ${MAX_COMMAS} commas and ${MAX_DEPTH} levels` };

/** The request of a line, or undefined for a line that is none: it has no id to answer. */
export const parseRequest = (line: string): Request | undefined => {
  if (tooMuch(line)) return undefined;
  let value: unknown;
  try {
    value = parseWithId(line);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || !isId(value.id) || typeof value.cmd !== 'string') return undefined;
  return { id: value.id, cmd: value.cmd, args: value.args ?? null };
};
export const requestLine = (id: Request['id'], cmd: string, args: unknown): string => JSON.stringify({ id: wireId(id), cmd, args: args ?? null });

export const replyLine = (requestId: Request['id'], answer: Answer): string => {
  const id = wireId(requestId);
  if ('ok' in answer) return JSON.stringify({ id, ok: answer.ok ?? null });
  const { key, detail, data } = answer.error;
  return JSON.stringify({ id, err: key, ...(detail === undefined ? {} : { detail }), ...(data === undefined ? {} : { data }) });
};
/** An event whose own JSON is `text`. */
export const eventLine = (text: string): string => `{"event":${text}}`;

/** Only these events can make a caller read a conversation's state again. */
export const stateEvent = (event: unknown): boolean => isRecord(event) && (event.type === 'running' || event.type === 'list' || event.type === 'lagged');

/** A line from Faber, or undefined when it is none of the three shapes. */
export const parseFromFaber = (line: string): FromFaber | undefined => {
  let value: unknown;
  try {
    value = parseWithId(line);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  if ('event' in value) return { event: value.event };
  const { id, err } = value;
  if (!isId(id)) return undefined;
  if ('ok' in value) return { id, answer: { ok: value.ok } };
  if (typeof err !== 'string') return undefined;
  const detail = asText(value.detail) ?? undefined;
  return { id, answer: { error: { key: err, ...(detail === undefined ? {} : { detail }), ...('data' in value ? { data: value.data } : {}) } } };
};

const LF = 10;
const CR = 13;
/**
 * The lines of a stream, without their ends; what comes after the last one is a line too. It throws at a line past `limit`
 * bytes and at one that is not UTF-8. The pieces of a line are copied into one buffer as they come, so a line sent a byte at a
 * time costs no more than its size.
 */
export async function* readLines(source: AsyncIterable<unknown>, limit: number): AsyncGenerator<string, void, void> {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let held = Buffer.alloc(0);
  let size = 0;
  const add = (part: Uint8Array): void => {
    if (size + part.length > limit) throw new RangeError('line too long');
    if (size + part.length > held.length) {
      const grown = Buffer.allocUnsafe(Math.max(256, 2 * (size + part.length)));
      held.copy(grown, 0, 0, size);
      held = grown;
    }
    held.set(part, size);
    size += part.length;
  };
  const take = (): string => {
    const line = held.subarray(0, size && held[size - 1] === CR ? size - 1 : size);
    held = Buffer.alloc(0);
    size = 0;
    return decoder.decode(line);
  };
  for await (const chunk of source) {
    const bytes = chunk as Uint8Array;
    let from = 0;
    for (let end = bytes.indexOf(LF); end >= 0; end = bytes.indexOf(LF, from)) {
      add(bytes.subarray(from, end));
      yield take();
      from = end + 1;
    }
    add(bytes.subarray(from));
  }
  if (size > 0) yield take();
}
