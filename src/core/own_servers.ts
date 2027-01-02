// The person's own MCP servers: a program Faber's CLIs start, or a web address they call. Saved by the person only, in one
// plain file of Faber's data folder; the values of environment variables and headers are never read back.
import { encode } from '../shared/codec/json.ts';
import { ownServer } from '../shared/codec/model.ts';
import type { OwnServer, OwnServerView, Vendor } from '../shared/model.ts';
import { byCodePoint, trim } from '../lib/text.ts';

/**
 * Their folder in Faber's data, under the records no agent's file tool may change and, unlike those, may not read either:
 * the saved list (`servers.json`), one file per running session that gets them (`launch/`) and an empty folder npm starts
 * from (`npm/`). A shell in Full access can still reach it.
 */
export const FOLDER = 'faber-trust/own-mcp';
/** What the CLIs list one under: never a catalog server's name, the person's own CLI server's or Faber's. */
export const PREFIX = 'own-';
/** How a project writes down that it switched off a server its CLI finds by itself, in the person's or the project's setup. Each
 * open conversation starts all of them, so one that a project has no use for costs memory in every one. */
export const theirs = (vendor: Vendor, name: string): string => `${vendor}/${name}`;
/** Only plain names: an older Claude Code drops the whole settings, permissions included, over any other. */
export const isTheirs = (name: string): boolean => /^(claude|codex)\/[A-Za-z0-9_-]{1,128}$/.test(name);
export const theirNames = (disabled: Iterable<string>, vendor: Vendor): string[] =>
  [...disabled].filter((name) => isTheirs(name) && name.startsWith(theirs(vendor, ''))).map((name) => name.slice(theirs(vendor, '').length));
/** Stands where the person writes a value that was left out: nothing is saved while it is there. */
export const FILL = '<...>';
export const MAX_SERVERS = 20;
const MAX_NAME = 32;
/** All saved servers together: Claude Code takes them on its command line, which Windows keeps under 32 KiB. */
export const MAX_BYTES = 16 * 1024;

const names = (values: Record<string, string> | undefined): string[] => Object.keys(values ?? {}).sort(byCodePoint);

export const view = (server: OwnServer): OwnServerView => ({
  name: server.name,
  command: server.command ?? '',
  args: [...(server.args ?? [])],
  url: server.url ?? '',
  env: names(server.env),
  headers: names(server.headers),
  off: false,
  ...(server.use === undefined ? {} : { use: server.use }),
});

export const fullName = (server: OwnServer): string => `${PREFIX}${server.name}`;

const size = (server: OwnServer): number => Buffer.byteLength(encode(ownServer, server));

/** The servers that fit the limits, in order: a list edited by hand never makes a start too large. */
export function withinLimits(saved: readonly OwnServer[]): OwnServer[] {
  const found: OwnServer[] = [];
  let bytes = 0;
  for (const server of saved.slice(0, MAX_SERVERS)) {
    bytes += size(server) + 1;
    if (bytes > MAX_BYTES) break;
    found.push(server);
  }
  return found;
}

export type SaveError =
  | 'error.ownServer.name'
  | 'error.ownServer.exists'
  | 'error.ownServer.gone'
  | 'error.ownServer.command'
  | 'error.ownServer.address'
  | 'error.ownServer.variable'
  | 'error.ownServer.header'
  | 'error.ownServer.again'
  | 'error.ownServer.fill'
  | 'error.ownServer.tooMuch';

export type Saved = { ok: true; servers: OwnServer[] } | { ok: false; error: SaveError };

const refuse = (error: SaveError): Saved => ({ ok: false, error });

/** An empty value of a variable or header the server already has keeps the saved one, which the screen never got. */
const merged = (values: Record<string, string>, before: Record<string, string> | undefined): [string, string][] =>
  Object.entries(values).map(([name, value]) => [name, value !== '' ? value : before && Object.hasOwn(before, name) ? (before[name] as string) : '']);

/**
 * `saved` with `draft` added, or put in place of the server of its name when `edit`. Errors are keys for the screen.
 */
export function save(saved: readonly OwnServer[], draft: OwnServer, edit: boolean, revision: string): Saved {
  const name = trim(draft.name);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name.length > MAX_NAME) return refuse('error.ownServer.name');
  const at = saved.findIndex((server) => server.name === name);
  if (at >= 0 && !edit) return refuse('error.ownServer.exists');
  if (at < 0 && edit) return refuse('error.ownServer.gone');
  const command = trim(draft.command ?? '');
  const url = trim(draft.url ?? '');
  const args = draft.args ?? [];
  if ([url, ...args].some((one) => one.includes(FILL))) return refuse('error.ownServer.fill');
  if (url === '') {
    if (command === '' || /\p{Cc}/u.test(command) || args.some((a) => a.includes('\0'))) return refuse('error.ownServer.command');
  } else if (!allowedAddress(url)) {
    return refuse('error.ownServer.address');
  }
  const before = at >= 0 ? saved[at] : undefined;
  const env = url === '' ? merged(draft.env ?? {}, before?.env) : [];
  // What was given for one site is never sent to another: there the person writes it again.
  const kept = Object.entries(draft.headers ?? {}).some(([n, value]) => value === '' && before?.headers && Object.hasOwn(before.headers, n) && before.headers[n] !== '');
  if (url !== '' && kept && siteOf(before?.url) !== siteOf(url)) return refuse('error.ownServer.again');
  const headers = url === '' ? [] : merged(draft.headers ?? {}, before?.headers);
  if (!env.every(([n, value]) => variable(n) && !value.includes('\0'))) return refuse('error.ownServer.variable');
  if (!headers.every(([n, value]) => header(n) && !/[\0\r\n]/.test(value))) return refuse('error.ownServer.header');
  // A form that knows nothing of the line leaves it as it is.
  const use = draft.use ?? before?.use;
  const next: OwnServer = {
    name,
    revision,
    ...(url === '' && command !== '' ? { command } : {}),
    ...(url === '' && args.length ? { args: [...args] } : {}),
    ...(env.length ? { env: Object.fromEntries(env) } : {}),
    ...(url === '' ? {} : { url }),
    ...(headers.length ? { headers: Object.fromEntries(headers) } : {}),
    ...(use ? { use } : {}),
  };
  const servers = [...saved];
  if (at >= 0) servers[at] = next;
  else servers.push(next);
  // The list as serde writes it: brackets, each server, a comma between two.
  const bytes = servers.reduce((sum, server) => sum + size(server) + 1, 1);
  if (servers.length > MAX_SERVERS || bytes > MAX_BYTES) return refuse('error.ownServer.tooMuch');
  return { ok: true, servers };
}

const siteOf = (address: string | undefined): string | undefined => (address !== undefined && URL.canParse(address) ? new URL(address).origin : undefined);
const variable = (name: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
const header = (name: string): boolean => /^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(name);

/** https anywhere; plain http only to this computer. A name or password inside the address is refused: it would be shown. */
function allowedAddress(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return (
    url.hostname !== '' &&
    url.username === '' &&
    url.password === '' &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && local))
  );
}
