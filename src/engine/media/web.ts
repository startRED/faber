// Direct media for the screen's own protocol. The screen never sees the network's answer: the address is resolved once, every
// address it gave must be public, and the connection is made only to those.
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { getCACertificates } from 'node:tls';
import { checkBlockedUrl } from '../../core/browser.ts';
import { namesReady } from '../../lib/names.ts';
import { Fail } from '../../shared/failure.ts';
import type { WebSearch } from '../../shared/model.ts';
import { bounds, CHUNK, IMAGE_LIMIT, kind, type MediaChunk, MediaError, PATH_LIMIT } from './kind.ts';

const PRIVATE = 'error.media.webPrivate';
const HTTPS = 'error.media.webHttps';
const SIZE = 'error.media.webSize';
const KIND = 'error.media.webKind';
const UNREACHABLE = 'error.media.webUnreachable';
const PROBE = 4096;
export const ITEM_LIMIT = 128 * CHUNK;
const REDIRECTS = 3;
const DEADLINE = 15_000;
const CONNECT = 5_000;

const unreachable = (): MediaError => new MediaError(UNREACHABLE);

export function mode(web: WebSearch): void {
  if (web === 'off') throw new MediaError('error.media.webOff');
  if (web === 'cached') throw new MediaError('error.media.webCached');
}
export function policy(web: WebSearch, blocked: readonly string[], url: URL): void {
  mode(web);
  if (url.protocol !== 'https:' || url.hostname === '' || url.username !== '' || url.password !== '') throw new MediaError(HTTPS);
  if (url.href.length > PATH_LIMIT) throw unreachable();
  if (checkBlockedUrl(url.href, blocked) !== null) throw new MediaError('error.media.webBlocked');
}

export function isPublic(address: string): boolean {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split('.').map(Number) as [number, number, number];
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 88 && c === 99) || (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(address) !== 6) return false;
  // Only the first two groups decide; a `::` before them leaves them zero.
  const head = address.split('::')[0]!.split(':');
  const group = (i: number): number => parseInt(head[i] || '0', 16);
  const a = group(0);
  const b = group(1);
  if (a < 0x2000 || a > 0x3fff) return false;
  return !((a === 0x2001 && (b <= 0x01ff || b === 0x0db8)) || a === 0x2002 || a === 0x3fff);
}

export interface Pin {
  readonly url: URL;
  readonly addresses: readonly string[];
}
export interface Answer {
  readonly status: number;
  header(name: string): string | undefined;
  /** The next piece of the body, or null at its end. */
  chunk(): Promise<Uint8Array | null>;
  close(): void;
}
export interface Net {
  resolve(host: string): Promise<readonly string[]>;
  send(pin: Pin, range: string, signal: AbortSignal): Promise<Answer>;
}

let resolving = 0;
let roots: readonly string[] | undefined;
export const realNet = (version: string): Net => ({
  async resolve(host) {
    // A stuck system resolver keeps its place after the caller gave up: they cannot pile up.
    if (resolving >= 2) throw unreachable();
    resolving += 1;
    try {
      await namesReady();
      const { lookup } = await import('node:dns/promises');
      return (await lookup(host, { all: true })).map((found) => found.address);
    } catch {
      throw unreachable();
    } finally {
      resolving -= 1;
    }
  },
  send: (pin, range, signal) =>
    new Promise<Answer>((done, failed) => {
      const host = pin.url.hostname.replace(/^\[|\]$/g, '');
      const addresses = pin.addresses.map((address) => ({ address, family: isIP(address) }));
      roots ??= getCACertificates('system');
      const request = httpsRequest(pin.url, {
        agent: false,
        signal,
        // NODE_TLS_REJECT_UNAUTHORIZED=0, which developers leave set, would turn the check off.
        rejectUnauthorized: true,
        ...(roots.length > 0 && { ca: [...roots] }),
        headers: { range, 'user-agent': `Faber-Media/${version} (https://github.com/startRED/faber)` },
        // The connection goes to the addresses that were judged, and to no other name.
        lookup: (name, options, callback) => {
          const give = callback as (error: Error | null, address?: unknown, family?: number) => void;
          if (name !== host) return give(new Error('media DNS pin does not match the request'));
          if (options.all) return give(null, addresses);
          give(null, addresses[0]!.address, addresses[0]!.family);
        },
      });
      const late = setTimeout(() => request.destroy(new Error('connect timed out')), CONNECT);
      request.on('socket', (socket) => socket.once('secureConnect', () => clearTimeout(late)));
      request.on('error', () => {
        clearTimeout(late);
        failed(unreachable());
      });
      request.on('response', (response) => {
        clearTimeout(late);
        const pieces = response[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
        done({
          status: response.statusCode ?? 0,
          header: (name) => {
            const value = response.headers[name];
            return Array.isArray(value) ? value[0] : value;
          },
          async chunk() {
            try {
              const next = await pieces.next();
              return next.done ? null : next.value;
            } catch {
              throw unreachable();
            }
          },
          close: () => void response.destroy(),
        });
      });
      request.end();
    }),
});

type Check = (url: URL) => void;

async function target(given: URL, check: Check, net: Net): Promise<Pin> {
  check(given);
  const url = new URL(given);
  url.hash = '';
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : await net.resolve(host);
  if (addresses.length === 0) throw unreachable();
  if (!addresses.every(isPublic)) throw new MediaError(PRIVATE);
  return { url, addresses };
}

function grantRefusal(answer: Answer): MediaError | undefined {
  if (answer.status === 429) {
    const value = answer.header('retry-after') ?? '';
    const seconds = /^\d+$/.test(value) ? Number(value) : 0;
    return new MediaError('error.media.webBusy', undefined, seconds >= 1 && seconds <= 15 ? seconds : undefined);
  }
  return answer.status !== 200 && answer.status !== 206 ? unreachable() : undefined;
}

const whole = (value: string | undefined): number => {
  if (value === undefined || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw unreachable();
  return Number(value);
};
/** What part of how much the answer holds. */
function layout(answer: Answer): { start: number; end: number; total: number } {
  if (answer.header('content-encoding') !== undefined) throw unreachable();
  const length = answer.header('content-length');
  if (answer.status === 200) {
    const total = whole(length);
    if (total === 0) throw unreachable();
    return { start: 0, end: total - 1, total };
  }
  if (answer.status !== 206) throw unreachable();
  const found = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(answer.header('content-range') ?? '');
  if (!found) throw unreachable();
  const [start, end, total] = [whole(found[1]), whole(found[2]), whole(found[3])];
  if (start > end || end >= total || (length !== undefined && Number(length) !== end - start + 1)) throw unreachable();
  return { start, end, total };
}

/** Fills `held` until it has `wanted` bytes and never past `cap`. When both are one, more than that is refused. */
async function body(answer: Answer, held: Uint8Array[], wanted: number, cap: number): Promise<void> {
  const exact = wanted === cap;
  let length = held.reduce((sum, piece) => sum + piece.length, 0);
  while (exact || length < wanted) {
    const piece = await answer.chunk();
    if (!piece) {
      if (length >= wanted) return;
      throw unreachable();
    }
    const room = cap - length;
    if (exact && piece.length > room) throw unreachable();
    held.push(piece.subarray(0, room));
    length += Math.min(room, piece.length);
  }
}

/** The file's own signatures, never the address or a declared type. */
export const sniff = (bytes: Uint8Array): string | undefined => {
  if (Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'M4A ') return kind('media.m4a', bytes);
  for (const extension of ['png', 'jpg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'mp4', 'm4a', 'webm', 'mp3', 'wav', 'ogg', 'flac']) {
    const found = kind(`media.${extension}`, bytes);
    if (found !== undefined) return found;
  }
  return undefined;
};

interface Ask {
  readonly range: string | undefined;
  readonly probeOnly: boolean;
  readonly openingLength: number;
  readonly pin: Pin;
  readonly check: Check;
  readonly net: Net;
  readonly signal: AbortSignal;
}

async function media(answer: Answer, ask: Ask): Promise<MediaChunk> {
  const { range, probeOnly, openingLength, pin, check, net, signal } = ask;
  const refused = probeOnly ? grantRefusal(answer) : undefined;
  if (refused) throw refused;
  const partial = answer.status === 206;
  const { start, end, total } = layout(answer);
  const prefix = Math.min(total, PROBE);
  if (total > ITEM_LIMIT) throw new MediaError(SIZE);
  const requested = Math.min(total, openingLength);
  if (start !== 0 || (partial && end !== requested - 1)) throw unreachable();
  const held: Uint8Array[] = [];
  await body(answer, held, partial ? requested : prefix, partial ? requested : Math.min(total, IMAGE_LIMIT));
  let bytes: Buffer = Buffer.concat(held);
  const type = sniff(partial ? bytes.subarray(0, prefix) : bytes);
  if (type === undefined) throw new MediaError(KIND);
  const image = type.startsWith('image/');
  if (image && total > IMAGE_LIMIT) throw new MediaError(SIZE);
  if (!partial && !image && total > CHUNK) throw unreachable();
  if (probeOnly) return { type, bytes: Buffer.alloc(0), contentRange: null };
  // Every picture is served whole, so the bytes sent are checked as one image.
  let first = 0;
  let last = image ? total - 1 : Math.min(total, CHUNK) - 1;
  if (!image && range !== undefined) {
    const span = bounds(range, total);
    if (!span) throw new MediaError('error.media.range', total);
    [first, last] = span;
  }
  if (!partial || last < requested) {
    if (!partial) {
      await body(answer, held, total, total);
      bytes = Buffer.concat(held);
    }
    bytes = bytes.subarray(first, last + 1);
  } else {
    answer.close();
    check(pin.url);
    const again = await net.send(pin, `bytes=${first}-${last}`, signal);
    try {
      check(pin.url);
      const got = layout(again);
      if (got.start !== first || got.end !== last || got.total !== total) {
        throw new MediaError(got.total > ITEM_LIMIT || (image && got.total > IMAGE_LIMIT) ? SIZE : UNREACHABLE);
      }
      const rest: Uint8Array[] = [];
      await body(again, rest, last - first + 1, last - first + 1);
      bytes = Buffer.concat(rest);
      if (first === 0 && sniff(bytes) !== type) throw new MediaError(KIND);
    } finally {
      again.close();
    }
  }
  const contentRange = !image && (range !== undefined || last + 1 < total) ? `bytes ${first}-${last}/${total}` : null;
  return { type, bytes, contentRange };
}

export async function fetchWith(given: URL, range: string | undefined, probeOnly: boolean, check: Check, net: Net, signal: AbortSignal): Promise<MediaChunk> {
  let url = given;
  const openingLength = !probeOnly && range === 'bytes=0-' ? CHUNK : PROBE;
  for (let hop = 0; hop <= REDIRECTS; hop += 1) {
    const pin = await target(url, check, net);
    check(pin.url);
    const answer = await net.send(pin, `bytes=0-${openingLength - 1}`, signal);
    try {
      check(pin.url);
      if (answer.status >= 300 && answer.status < 400) {
        if (hop === REDIRECTS) throw unreachable();
        const location = answer.header('location');
        if (location === undefined) throw unreachable();
        try {
          url = new URL(location, pin.url);
        } catch {
          throw new MediaError(HTTPS);
        }
        continue;
      }
      // A choice taken back while the bytes came wins over the answer and over its failure.
      try {
        return await media(answer, { range, probeOnly, openingLength, pin, check, net, signal });
      } finally {
        check(pin.url);
      }
    } finally {
      answer.close();
    }
  }
  throw unreachable();
}

let pending = 0;
let fetching = 0;
const turns: (() => void)[] = [];
/** Two fetches at a time, at most 64 waiting, and each within fifteen seconds of being asked. */
export async function fetchMedia(url: URL, range: string | undefined, probeOnly: boolean, check: Check, net: Net): Promise<MediaChunk> {
  check(url);
  if (pending >= 64) throw new MediaError('error.media.limit');
  pending += 1;
  const signal = AbortSignal.timeout(DEADLINE);
  let cancel = (): void => {};
  const late = new Promise<never>((_, failed) => signal.addEventListener('abort', (cancel = () => failed(unreachable())), { once: true }));
  const work = async (): Promise<MediaChunk> => {
    while (fetching >= 2) await new Promise<void>((next) => turns.push(next));
    if (signal.aborted) {
      turns.shift()?.();
      throw unreachable();
    }
    fetching += 1;
    try {
      return await fetchWith(url, range, probeOnly, check, net, signal);
    } finally {
      fetching -= 1;
      turns.shift()?.();
    }
  };
  try {
    return await Promise.race([work(), late]);
  } catch (e) {
    throw e instanceof Fail || e instanceof MediaError ? e : unreachable();
  } finally {
    pending -= 1;
    signal.removeEventListener('abort', cancel);
  }
}
