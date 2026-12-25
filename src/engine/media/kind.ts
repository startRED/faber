// What a media file is, by its own first bytes, and which part of it a request asks for.
import { extname } from 'node:path';
import { Fail } from '../../shared/failure.ts';

export const CHUNK = 1024 * 1024;
export const IMAGE_LIMIT = 8 * CHUNK;
export const PATH_LIMIT = 4096;

export interface MediaChunk {
  readonly type: string;
  readonly bytes: Uint8Array;
  readonly contentRange: string | null;
}

/** A refusal of the media route: the file's length for a range it does not have, the seconds to wait for a busy host. */
export class MediaError extends Fail {
  readonly length: number | undefined;
  readonly retryAfter: number | undefined;
  constructor(key: string, length?: number, retryAfter?: number) {
    super(key, retryAfter === undefined ? undefined : String(retryAfter));
    this.length = length;
    this.retryAfter = retryAfter;
  }
}

/** The first and last byte a `Range` header asks for, at most one chunk. */
export function bounds(header: string, length: number): [number, number] | undefined {
  const found = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!found || length === 0) return undefined;
  const [, start, end] = found as unknown as [string, string, string];
  const last = length - 1;
  if (start === '') {
    const count = Number(end);
    return end === '' || count === 0 ? undefined : [Math.max(0, length - Math.min(count, CHUNK)), last];
  }
  const first = Number(start);
  const until = end === '' ? last : Math.min(Number(end), last);
  return first <= until ? [first, Math.min(until, first + CHUNK - 1)] : undefined;
}

const at = (b: Uint8Array, from: number, magic: string): boolean =>
  b.length >= from + magic.length && [...magic].every((c, i) => b[from + i] === c.charCodeAt(0));
const text = (b: Uint8Array, from: number, to: number): string => Buffer.from(b.subarray(from, to)).toString('latin1');

const svg = (bytes: Uint8Array): boolean => {
  let rest = Buffer.from(bytes).toString('latin1').replace(/^\xef\xbb\xbf/, '');
  for (;;) {
    rest = rest.replace(/^[\t\n\f\r ]+/, '');
    const marker = rest.startsWith('<?xml ') ? '?>' : rest.startsWith('<!--') ? '-->' : undefined;
    if (marker === undefined) return /^<svg[\t\n\f\r >/]/.test(rest);
    const end = rest.indexOf(marker);
    if (end < 0) return false;
    rest = rest.slice(end + marker.length);
  }
};

export function kind(path: string, b: Uint8Array): string | undefined {
  const size = b.length >= 4 ? Buffer.from(b.subarray(0, 4)).readUInt32BE() : 0;
  const iso = at(b, 4, 'ftyp') && b.length >= 16 && size >= 16;
  const brand = (...names: string[]): boolean => {
    if (!iso) return false;
    if (names.includes(text(b, 8, 12))) return true;
    for (let i = 0, from = 16; i < Math.floor((size - 16) / 4) && from + 4 <= b.length; i += 1, from += 4) {
      if (names.includes(text(b, from, from + 4))) return true;
    }
    return false;
  };
  const ogg = at(b, 0, 'OggS\0') && b.length > 27 && b.length > 27 + b[26]!;
  switch (extname(path).slice(1).toLowerCase()) {
    case 'png':
      return at(b, 0, '\x89PNG\r\n\x1a\n') ? 'image/png' : undefined;
    case 'jpg':
    case 'jpeg':
      return at(b, 0, '\xff\xd8\xff') ? 'image/jpeg' : undefined;
    case 'gif':
      return at(b, 0, 'GIF87a') || at(b, 0, 'GIF89a') ? 'image/gif' : undefined;
    case 'webp':
      return at(b, 0, 'RIFF') && at(b, 8, 'WEBP') ? 'image/webp' : undefined;
    case 'avif':
      return brand('avif', 'avis') ? 'image/avif' : undefined;
    case 'bmp':
      return at(b, 0, 'BM') && b.length >= 26 ? 'image/bmp' : undefined;
    case 'svg':
      return svg(b) ? 'image/svg+xml' : undefined;
    case 'mp4':
      return brand('isom', 'iso2', 'mp41', 'mp42', 'avc1', 'dash', 'iso5', 'iso6') ? 'video/mp4' : undefined;
    case 'webm':
      return at(b, 0, '\x1a\x45\xdf\xa3') && text(b, 0, 134).includes('\x42\x82\x84webm') ? 'video/webm' : undefined;
    case 'mp3':
      return at(b, 0, 'ID3') || (b.length >= 3 && b[0] === 0xff && (b[1]! & 0xe6) === 0xe2 && (b[2]! & 0xf0) !== 0xf0) ? 'audio/mpeg' : undefined;
    case 'wav':
      return at(b, 0, 'RIFF') && at(b, 8, 'WAVE') ? 'audio/wav' : undefined;
    case 'ogg':
      return ogg ? 'audio/ogg' : undefined;
    case 'opus':
      return ogg && at(b, 27 + b[26]!, 'OpusHead') ? 'audio/ogg' : undefined;
    case 'm4a':
      return brand('M4A ', 'isom', 'mp42') ? 'audio/mp4' : undefined;
    case 'flac':
      return at(b, 0, 'fLaC') ? 'audio/flac' : undefined;
    default:
      return undefined;
  }
}
