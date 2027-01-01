// Pictures, sounds and films of a conversation, read a piece at a time from the engine under a token it granted.
import type { MediaRead } from '../contract/events.ts';
import { SCREEN_ORIGIN } from './rules.ts';

const TOKEN = /^faber-media:\/\/localhost\/([a-f0-9]{32})$/;
const HEADERS = {
  // Faber's own screen alone may read the pixels, to copy a picture.
  'Access-Control-Allow-Origin': SCREEN_ORIGIN,
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
};

export type ReadMedia = (token: string, range: string | null) => Promise<MediaRead>;

function refused(error: string, length: number | null): Response {
  const status = length !== null ? 416 : error === 'error.media.closed' ? 403 : error === 'error.media.limit' ? 413 : 404;
  return new Response(null, {
    status,
    headers: { ...HEADERS, 'X-Faber-Media-Error': error, ...(length === null ? {} : { 'Content-Range': `bytes */${length}` }) },
  });
}

export async function respondMedia(request: Request, read: ReadMedia): Promise<Response> {
  const token = TOKEN.exec(request.url)?.[1];
  const dest = request.headers.get('sec-fetch-dest');
  if (!token || request.method !== 'GET' || (dest !== null && !['image', 'video', 'audio'].includes(dest))) {
    return refused('error.media.closed', null);
  }
  // Two ranges in one request are joined by a comma here, which the engine refuses as an unreadable range.
  let found: MediaRead;
  try {
    found = await read(token, request.headers.get('range'));
  } catch {
    return refused('error.media.gone', null);
  }
  if ('error' in found) return refused(found.error, found.length);
  return new Response(found.bytes as Uint8Array<ArrayBuffer>, {
    status: found.range ? 206 : 200,
    headers: {
      ...HEADERS,
      'Content-Type': found.type,
      'Content-Length': String(found.bytes.byteLength),
      'Accept-Ranges': 'bytes',
      ...(found.range ? { 'Content-Range': found.range } : {}),
    },
  });
}
