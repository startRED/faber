// The screen's session: its own files, the pages and media its frames show, and what any of them may ask for or reach.
import { type BrowserWindow, protocol, session, type Session, type WebContents, type WebFrameMain } from 'electron';
import { readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { publicHttps } from './address.ts';
import { type ReadMedia, respondMedia } from './media.ts';
import { granted } from './microphone.ts';
import { isScreen, MEDIA_SCHEME, navigationAllowed, PERMISSIONS_POLICY, SCREEN_ORIGIN, SCREEN_SCHEME, screenPath, screenPolicy, VISUAL_SCHEME } from './rules.ts';
import type { Pages } from './visual-page.ts';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm',
};
/** An empty page of the screen's origin: the profile import writes through it, and a test prepares its renderer there. */
export const BLANK = `${SCREEN_ORIGIN}/__blank__`;

/** Before the app is ready. */
export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCREEN_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
    { scheme: VISUAL_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, corsEnabled: true } },
  ]);
}

const denied = () => new Response(null, { status: 404 });

/** Serves `folder` under the screen's address. Every answer carries the policy, so no file there can become a page without
 * it. Also used by an agent's own view of the app, which has a session of its own. Again on one session, it takes the last one's place. */
export function serveScreen(to: Session, folder: string): void {
  // The real folder, so a link inside it can never lead outside.
  const root = realpathSync(folder);
  const policy = screenPolicy(readFileSync(path.join(root, 'index.html'), 'utf8'));
  const headers = { 'Content-Security-Policy': policy, 'Permissions-Policy': PERMISSIONS_POLICY, 'X-Content-Type-Options': 'nosniff' };
  if (to.protocol.isProtocolHandled(SCREEN_SCHEME)) to.protocol.unhandle(SCREEN_SCHEME);
  to.protocol.handle(SCREEN_SCHEME, async (request) => {
    if (request.url === BLANK) return new Response('', { headers: { ...headers, 'Content-Type': 'text/html' } });
    const file = screenPath(request.url, root);
    if (file === null || request.method !== 'GET') return denied();
    try {
      if (!realpathSync(file).startsWith(root + path.sep)) return denied();
      const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      return new Response(await readFile(file), { headers: { ...headers, 'Content-Type': type } });
    } catch {
      return denied();
    }
  });
}

const same = (a: WebFrameMain | null | undefined, b: WebFrameMain | null | undefined) =>
  !!a && !!b && a.processId === b.processId && a.routingId === b.routingId;

/** Everything the screen's own session answers: its files, drawn pages, media, permissions and the network. */
export function installScreen(folder: string, pages: Pages, read: ReadMedia, screen: () => BrowserWindow | null): void {
  const own = session.defaultSession;
  serveScreen(own, folder);
  own.protocol.handle(VISUAL_SCHEME, (request) => {
    const { status, body, headers } = pages.respond({ url: request.url, method: request.method, dest: request.headers.get('sec-fetch-dest') });
    return new Response(body, { status, headers });
  });
  own.protocol.handle(MEDIA_SCHEME, (request) => respondMedia(request, read));

  const isMain = (contents: WebContents | null) => contents !== null && contents === screen()?.webContents;
  own.setPermissionRequestHandler((contents, permission, answer, details) => {
    const media = 'mediaTypes' in details ? (details.mediaTypes ?? []) : [];
    answer(isMain(contents) && details.isMainFrame && granted({ permission, media }, details.requestingUrl));
  });
  own.setPermissionCheckHandler((contents, permission, origin, details) =>
    isMain(contents) && details.isMainFrame && granted({ permission, media: details.mediaType === 'audio' ? ['audio'] : details.mediaType ? [details.mediaType] : [] }, `${origin}/`));
  own.setDevicePermissionHandler(() => false);

  // The screen itself asks the network for nothing. A page it draws may reach public HTTPS hosts when its own policy lets it;
  // everything else on this computer or its network is refused here, whatever a policy says.
  own.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file://*/*', 'ftp://*/*'] }, (details, answer) => {
    const top = screen()?.webContents.mainFrame;
    const frame = details.frame;
    const drawn = !!frame && !same(frame, top) && same(frame.parent, top);
    answer({ cancel: !(drawn && details.resourceType !== 'subFrame' && publicHttps(details.url)) });
  });
}

/** Keeps the screen and its frames where they belong: no other page, no window of their own, no webview. */
export function guardNavigation(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  contents.on('will-attach-webview', (event) => event.preventDefault());
  contents.on('will-frame-navigate', (details) => {
    const depth = details.isMainFrame ? 'top' : same(details.frame?.parent, contents.mainFrame) ? 'child' : 'nested';
    if (!navigationAllowed(details.url, depth)) details.preventDefault();
  });
  contents.on('will-redirect', (details) => {
    if (details.isMainFrame && !isScreen(details.url)) details.preventDefault();
  });
}
