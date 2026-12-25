// One pending, single-use visual document per frame; never a file server or an engine-data origin.
import { randomUUID } from 'node:crypto';
import { publicHttps } from './address.ts';
import { isVisualPage, SCREEN_ORIGIN, VISUAL_ORIGIN } from './rules.ts';

const CLOSED = "base-uri 'none'; form-action 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'";
export const OFFLINE = `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; ${CLOSED}`;
export const LIVE = `default-src 'none'; connect-src https:; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; ${CLOSED}`;
/** Independent from the screen's own loader: both policies must pass. */
export const LOADER = `script-src 'sha256-0bC38SaDD0B+6jvfczkP7RXTEuwNXQv1ydsZ0yMX1lg=' 'strict-dynamic'; sandbox allow-scripts; frame-ancestors ${SCREEN_ORIGIN}`;
const LIMIT = 8 * 1024 * 1024;
/** Origins kept of one list. */
const ORIGINS = 16;
/** One frame's lease each: the side pane or a preview, and the views drawn inside replies. */
export const SESSIONS = 8;

/** The origins an MCP App declares (`_meta.ui.csp`), as the server wrote them: each is checked before it enters a policy. */
export type AppCsp = { connect?: string[]; resource?: string[] };
export type Prepared = { url: string; live: boolean };
export type Answer = { status: number; body: string; headers: Record<string, string> };

/** `https://host[:port]`, where the host may begin with `*.` above at least two names. Nothing else: no other scheme, path,
 * bare wildcard, quote, space or separator, so a declared origin can never add a directive or a source of its own. */
function originAllowed(source: string): boolean {
  const parts = /^https:\/\/(?:\*\.)?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)(?::(\d{1,5}))?$/.exec(source);
  if (!parts || source.length > 260) return false;
  const port = parts[2] === undefined ? 443 : Number(parts[2]);
  return port > 0 && port <= 65535 && publicHttps(source.replace('://*.', '://'));
}

function sources(list: string[] = []): string {
  const clean = list.map((source) => (source.endsWith('/') ? source.slice(0, -1) : source)).filter(originAllowed);
  return clean.slice(0, ORIGINS).map((source) => ` ${source}`).join('');
}

/** The policy of one app's page: with nothing declared it reaches no network. No frames, plugins, forms or base address
 * whatever it declares. Also says whether any origin survived. */
export function appPolicy(csp: AppCsp): { policy: string; live: boolean } {
  const [connect, resource] = [sources(csp.connect), sources(csp.resource)];
  return {
    live: connect !== '' || resource !== '',
    policy: `default-src 'none'; script-src 'unsafe-inline'${resource}; style-src 'unsafe-inline'${resource}; img-src data: blob:${resource}; font-src data:${resource}; media-src data: blob:${resource}; connect-src${connect || " 'none'"}; ${CLOSED}`,
  };
}

type Session = { id: string; revision: number; pending: { url: string; document: string; policy: string } | null };

export interface Pages {
  open(): string;
  close(id: string): void;
  prepare(id: string, revision: number, document: string, live: boolean): Prepared;
  /** An app's page, under the policy its declared origins allow. */
  prepareApp(id: string, revision: number, document: string, csp: AppCsp): Prepared;
  /** The page `url` names, once. `dest` is what the browser says it is for; a request without it can still be a frame's. */
  respond(request: { url: string; method: string; dest: string | null }): Answer;
  /** How many frames hold a lease. */
  held(): number;
}

export function createPages(): Pages {
  let sessions: Session[] = [];
  const keep = (id: string, revision: number, document: string, live: boolean, policy: string): Prepared => {
    const session = sessions.find((s) => s.id === id);
    if (Buffer.byteLength(document) > LIMIT || !session || !(revision > session.revision)) throw new Error('error.messageGone');
    session.revision = revision;
    const url = `${VISUAL_ORIGIN}/${randomUUID().replaceAll('-', '')}.html`;
    session.pending = { url, document, policy };
    return { url, live };
  };
  return {
    open() {
      // A screen that reloads never closes its leases: the oldest make room.
      if (sessions.length >= SESSIONS) sessions.shift();
      const id = randomUUID().replaceAll('-', '');
      sessions.push({ id, revision: 0, pending: null });
      return id;
    },
    close(id) {
      sessions = sessions.filter((session) => session.id !== id);
    },
    prepare: (id, revision, document, live) => keep(id, revision, document, live, live ? LIVE : OFFLINE),
    prepareApp(id, revision, document, csp) {
      const { policy, live } = appPolicy(csp);
      return keep(id, revision, document, live, policy);
    },
    respond({ url, method, dest }) {
      const valid = method === 'GET' && (dest === 'iframe' || dest === null) && isVisualPage(url);
      const session = valid ? sessions.find((s) => s.pending?.url === url) : undefined;
      const page = session?.pending ?? null;
      if (session) session.pending = null;
      return {
        status: page ? 200 : 403,
        body: page?.document ?? '',
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': `${page?.policy ?? "default-src 'none'; sandbox"}, ${LOADER}`,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          // No answer frame ever gets the microphone or the camera, whatever the system's own rule does.
          'Permissions-Policy': 'microphone=(), camera=()',
          'X-Content-Type-Options': 'nosniff',
          // A link's name is looked up before anything asks for it, which no content policy stops.
          'X-DNS-Prefetch-Control': 'off',
        },
      };
    },
    held: () => sessions.length,
  };
}
