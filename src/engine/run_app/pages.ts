// A project that is only pages (an `index.html` and no script to run) needs no program: Faber hands its files to the browser
// itself, from an address only this PC reaches, until the person stops it. Read only, and nothing of the project runs here.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Clock } from '../../lib/clock.ts';
import { openPlainFile } from '../../native/index.ts';
import type { HeldFile } from '../../native/types.ts';
import { readable } from '../../projects/changes/files.ts';
import { keyFile } from '../../projects/rewind/policy.ts';
import type { RunAppView } from '../../shared/engine.ts';
import type { Run } from './run.ts';

const HOME = 'index.html';
const PIECE = 256 * 1024;
/** A connection that takes nothing for this long is ended, and its file let go. */
const IDLE = 60_000;
/** Where a first page usually is, the folder itself first. */
const PLACES = ['', 'public/', 'site/', 'dist/'];
const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', webmanifest: 'application/manifest+json', map: 'application/json', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8', xml: 'text/xml',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', pdf: 'application/pdf', wasm: 'application/wasm',
};

/** The folder of the project's first page, from its top; null when it has none. */
export async function firstPage(folder: string): Promise<string | null> {
  for (const place of PLACES) if (await isPage(folder, `${place}${HOME}`)) return place;
  return null;
}
/** Never through a link: the handle itself is checked, so nothing swapped in meanwhile is read. */
const held = (folder: string, path: string): Promise<HeldFile | null> => openPlainFile(folder, path).catch(() => null);
const isPage = async (folder: string, path: string): Promise<boolean> => {
  const file = await held(folder, path);
  file?.close();
  return file !== null;
};
/** Windows opens one file by several names: the short one (`ENV~1`), or with dots and spaces after it. */
const otherName = (path: string): boolean => path.split('/').some((part) => /~\d|[. ]$/.test(part));

async function* piecesOf(file: HeldFile): AsyncGenerator<Buffer> {
  for (let at = 0; ; ) {
    const piece = await file.read(at, PIECE);
    if (piece.length === 0) return;
    at += piece.length;
    yield piece;
  }
}

/** The file an address names, from the folder's top; null for one that names none the screen may show. */
const named = (address: string): string | null => {
  try {
    const path = decodeURIComponent(address.split(/[?#]/)[0] ?? '').replace(/^\//, '');
    return path === '' || path.endsWith('/') ? `${path}${HOME}` : path;
  } catch {
    return null;
  }
};

async function answer(folder: string, port: number, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const end = (status: number, headers: Record<string, string> = {}): void => void response.writeHead(status, headers).end();
  // A site that points its own name at this PC is not this page.
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host ?? '')) return end(403);
  if (request.method !== 'GET' && request.method !== 'HEAD') return end(405, { Allow: 'GET, HEAD' });
  const path = named(request.url ?? '');
  if (path === null || !readable(path) || otherName(path) || keyFile(path)) return end(404);
  // Its relative addresses are read from the folder only with the slash.
  if (await isPage(folder, `${path}/${HOME}`)) return end(301, { Location: `/${path.split('/').map(encodeURIComponent).join('/')}/` });
  const file = await held(folder, path);
  if (!file) return end(404);
  try {
    // shortcut: no byte ranges, so a long video cannot be skipped ahead; add them when somebody needs it.
    response.writeHead(200, {
      'Content-Type': TYPES[/\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      // No page of another address may load one of these as a script or a picture.
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    if (request.method === 'HEAD') response.end();
    else await pipeline(Readable.from(piecesOf(file), { objectMode: false }), response);
  } finally {
    file.close();
  }
}

/** Opens `place` of the folder, and answers once the address does. */
export async function pages(folder: string, place: string, clock: Clock, about: Pick<Run, 'owner' | 'project' | 'folder'>): Promise<Run> {
  const server = createServer((request, response) => void answer(folder, (server.address() as AddressInfo).port, request, response).catch(() => response.destroy()));
  server.setTimeout(IDLE);
  await new Promise<void>((listening, failed) => server.once('error', failed).listen(0, '127.0.0.1', listening));
  server.on('error', () => {});
  let view: RunAppView = { phase: 'running', url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/${place}` };
  let active = true;
  const over = Promise.withResolvers<void>();
  return {
    ...about,
    command: `${place}${HOME}`,
    since: clock.now(),
    view: () => view,
    output: () => '',
    active: () => active,
    over: () => over.promise,
    stop() {
      if (!active) return view;
      active = false;
      view = { phase: 'idle' };
      server.close(() => over.resolve());
      server.closeAllConnections();
      return view;
    },
  };
}
