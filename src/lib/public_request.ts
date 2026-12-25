// The product's one way to public addresses: the catalog's search, the installers and every download. It goes through the proxy
// the person's environment or system names and trusts the certificates this computer trusts, and Node's `fetch` does neither.
import { type ClientRequest, type IncomingMessage, request as httpRequest, type RequestOptions } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Socket } from 'node:net';
import { Readable } from 'node:stream';
import { connect as tlsConnect, createSecureContext, getCACertificates, type SecureContext } from 'node:tls';
import { namesReady } from './names.ts';

type Env = Readonly<Record<string, string | undefined>>;
const first = (env: Env, name: string): string => env[name.toUpperCase()] ?? env[name] ?? '';

/**
 * The proxy the environment names for an https address, by the rules of 2.0: `HTTPS_PROXY`, then `ALL_PROXY`, `http://` when it
 * says no scheme. Null when `NO_PROXY` keeps the host direct: it names it, a domain above it or `*`. Undefined when nothing is
 * said. Ranges of numeric addresses in `NO_PROXY` are not read: nothing public is asked by number.
 */
export function proxyFor(host: string, env: Env = process.env): URL | null | undefined {
  const name = host.toLowerCase();
  const direct = first(env, 'no_proxy').toLowerCase().split(',').map((one) => one.trim().replace(/^\./, ''));
  if (direct.some((one) => one !== '' && (one === '*' || name === one || name.endsWith(`.${one}`)))) return null;
  for (const said of [first(env, 'https_proxy'), first(env, 'all_proxy')]) {
    const whole = said === '' || said.includes('://') ? said : `http://${said}`;
    if (/^(https?|socks(4a?|5h?)):/i.test(whole) && URL.canParse(whole)) return new URL(whole);
  }
  return undefined;
}

type System = (url: string) => Promise<string | null>;
let system: System | undefined;
/** Who knows the proxy this computer is set to: the desktop. The engine alone has nobody to ask. */
export const askSystem = (ask: System | undefined): void => void (system = ask);
/** A desktop that has not answered by then is taken for no proxy. */
const SYSTEM_WAIT = 3000;
/** Asked for each request, because a laptop changes network while Faber is open. What the environment says wins. */
async function routeTo(address: URL): Promise<URL | null> {
  const said = proxyFor(address.hostname);
  if (said !== undefined || !system) return said ?? null;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((done) => (timer = setTimeout(done, SYSTEM_WAIT, null)));
  // Only the host: a proxy script needs no more of the address.
  const found = await Promise.race([system(`${address.origin}/`).catch(() => null), late]).finally(() => clearTimeout(timer));
  return found !== null && URL.canParse(found) ? new URL(found) : null;
}

let trusted: Promise<SecureContext> | undefined;
/** Made once: reading the certificates and making them ready are the two slow steps, so other work gets its turn between them. */
const trust = (): Promise<SecureContext> =>
  (trusted ??= (async () => {
    const ca = getCACertificates('system').concat(getCACertificates('default'));
    await new Promise((turn) => setImmediate(turn));
    return createSecureContext({ ca: [...new Set(ca)] });
  })().catch((error: unknown) => {
    trusted = undefined;
    throw error;
  }));

/** Informational answers count for no limit of Node's, and a flood of them would hold the main loop. */
const INFORMATIONAL = 10;
/** Sends it and answers with what came first: `name` is the event of a good answer. Whatever happens, the promise settles. */
const heard = <T>(asked: ClientRequest, name: 'response' | 'connect', take: (answer: IncomingMessage, socket: Socket) => T): Promise<T> =>
  new Promise((done, failed) => {
    let informed = 0;
    asked.on('information', () => void (++informed > INFORMATIONAL && asked.destroy(new Error('the server never answers'))));
    asked.on('upgrade', (_answer, socket) => {
      socket.destroy();
      failed(new Error('the server changed the protocol'));
    });
    asked.on('error', failed);
    // After an answer this changes nothing.
    asked.on('close', () => failed(new Error('the connection was closed')));
    asked.on(name, (answer: IncomingMessage, socket: Socket) => {
      try {
        done(take(answer, socket));
      } catch (error) {
        asked.destroy();
        failed(error);
      }
    });
    asked.end();
  });

interface Secure {
  readonly secureContext: SecureContext;
  readonly rejectUnauthorized: true;
}
/** A connection to `host` that the proxy opened. Its answer to a sign-in it did not like holds nothing for the person. */
async function tunnel(proxy: URL, host: string, secure: Secure, signal?: AbortSignal): Promise<Socket> {
  // 2.0 was built without SOCKS: such a request failed, and never went around the proxy the person asked for.
  if (!/^https?:$/.test(proxy.protocol)) throw new Error('this kind of proxy is not supported');
  const [user, password] = [proxy.username, proxy.password].map(decodeURIComponent);
  const options: RequestOptions = {
    host: proxy.hostname.replace(/^\[|\]$/g, ''), port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80), method: 'CONNECT', path: host, agent: false,
    headers: { host, ...((user || password) && { 'proxy-authorization': `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` }) }, ...(signal && { signal }),
  };
  const asked = proxy.protocol === 'https:' ? httpsRequest({ ...options, ...secure }) : httpRequest(options);
  return heard(asked, 'connect', (answer, socket) => {
    if (answer.statusCode === 200) return socket;
    socket.destroy();
    throw new Error(`the proxy refused with ${answer.statusCode}`);
  });
}

const BODILESS = new Set([204, 205, 304]);
const responseOf = (answer: IncomingMessage): Response => {
  const status = answer.statusCode ?? 0;
  const headers = new Headers();
  for (let i = 0; i < answer.rawHeaders.length; i += 2) headers.append(answer.rawHeaders[i]!, answer.rawHeaders[i + 1]!);
  if (BODILESS.has(status)) answer.resume();
  return new Response(BODILESS.has(status) ? null : (Readable.toWeb(answer) as ReadableStream<Uint8Array>), { status, statusText: answer.statusMessage ?? '', headers });
};

export interface PublicAsk {
  readonly headers?: Readonly<Record<string, string>>;
  /** A redirect is always given back, never followed: the caller checks where it leads. */
  readonly redirect?: 'manual';
  /** Ends the request and every connection of it. There is no other limit on its time. */
  readonly signal?: AbortSignal;
}
/**
 * A GET like `fetch`'s, only over https. No connection is kept. `trusts`: for a test, whose server has a certificate of its own.
 */
export async function publicFetch(url: string, { headers = {}, signal }: PublicAsk = {}, trusts: () => Promise<SecureContext> = trust): Promise<Response> {
  const address = new URL(url);
  if (address.protocol !== 'https:') throw new Error('only https is asked');
  const [secureContext, proxy] = await Promise.all([trusts(), routeTo(address), namesReady()]);
  signal?.throwIfAborted();
  // Said here because NODE_TLS_REJECT_UNAUTHORIZED=0, which developers leave set, turns the check off where nothing is said.
  const secure: Secure = { secureContext, rejectUnauthorized: true };
  const through = proxy && (await tunnel(proxy, `${address.hostname}:${address.port || 443}`, secure, signal));
  try {
    const asked = httpsRequest(address, {
      ...secure, headers, ...(signal && { signal }),
      // Node uses a connection made here only when no agent is named, `false` included.
      ...(through ? { createConnection: () => tlsConnect({ ...secure, socket: through, servername: address.hostname }) } : { agent: false }),
    });
    // Said outright, here and below: a request that ends, or never takes the tunnel, must not leave it open.
    if (through) asked.on('close', () => through.destroy());
    return await heard(asked, 'response', responseOf);
  } catch (error) {
    through?.destroy();
    throw error;
  }
}
