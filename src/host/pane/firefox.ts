// Reading the sign-ins a person has in Firefox, so the browser pane can start where they already are. Only Firefox is read:
// other browsers lock their cookies with keys that belong to their own app, and Faber does not get around that.
//
// This file only reads. It finds the profiles, lists the sites that have cookies and returns the cookies of the sites the
// person picked; putting them in the pane is the pane's job. A cookie's value lives in the returned list and nowhere else: it
// is never logged and never put in an error. The working copy of the database sits in the person's own temporary folder and is
// deleted after the read; one a crash left is swept on the next.
//
// Firefox keeps `cookies.sqlite` open and in WAL mode, so it is never opened in place: it is copied, with its `-wal` file, and
// the copy is read. The screen never sends a path, only a profile id, which is found again here.
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdtemp, readdir, readFile, readlink, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { DatabaseSync } from 'node:sqlite';
import { asciiLower, equalsIgnoringAsciiCase, lines, takeChars, trim } from '../../lib/text.ts';
import { isRemoteDrive } from '../../native/index.ts';
import { Fail } from '../../shared/failure.ts';
import { holdsOnly, removeFolder } from '../../store/removal.ts';
import type { CookieSite } from '../../shared/screen.ts';

const DB = 'cookies.sqlite';
/** The start of the name of the temporary folder a database is copied to. */
const COPY_PREFIX = 'faber-firefox-';
/** All such a folder ever holds: the copy, and what SQLite keeps beside it. */
const COPIED = [DB, `${DB}-wal`, `${DB}-shm`, `${DB}-journal`];
/** The biggest database (and the biggest `-wal` file) that is copied; a real one is a few megabytes. */
const MAX_DB = 64 * 1024 * 1024;
const MAX_INI = 1024 * 1024;
/** At most this many sites are listed for the person to pick from. */
const MAX_SITES = 500;
/** At most this many cookies come back from one import. */
const MAX_COOKIES = 10_000;
/** Hosts per query, under SQLite's limit of 999 parameters. */
const CHUNK = 500;
/** A name is shown on screen, so it is cut. */
const MAX_NAME = 64;
/** A cookie that outlives this is cut to it: a brought-over sign-in is a loan, not a copy for life. */
const MAX_AGE = 30 * 24 * 60 * 60;
/** Firefox writes some expiry times in seconds and some in milliseconds; nothing in seconds reaches this until 2286. */
const MILLISECONDS = 10_000_000_000;
/** The expiry of a row in seconds, whichever unit it was stored in, never past what a number holds. */
const EXPIRY = 'MIN(CASE WHEN expiry > 10000000000 THEN expiry / 1000 ELSE expiry END, 9007199254740991)';

/** A Firefox profile with a cookie database. The path stays here: callers hold the `id`. */
export interface Profile {
  /** `firefox/<folder>` or `store/<folder>`: stable between calls, the folder being the profile's own. */
  id: string;
  /** Its name in Firefox, or `default` for the ones Firefox makes by itself (the screen writes that in its language). */
  name: string;
  /** The profile Firefox opened most recently; exactly one across every root when there is any. */
  lastUsed: boolean;
  db: string;
  /** Firefox names it as the default of an installation (or, with none named, marks it `Default=1`). */
  candidate: boolean;
  modified: number;
}
export type Kind = NonNullable<CookieSite['kind']>;
/** One site with cookies, and the hosts as Firefox stores them, dots included, so `cookies` can pick them exactly. */
export interface Site extends CookieSite {
  hosts: string[];
}
/** A cookie ready for the pane. Its value must never reach a log. */
export interface FirefoxCookie {
  name: string;
  value: string;
  host: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: 'None' | 'Lax' | 'Strict' | null;
  /** Unix seconds. */
  expires: number;
}

// ---- Profiles

/** The profiles of both places Firefox keeps them (the installer's and the Microsoft Store's), last used first. */
export async function profiles(env: NodeJS.ProcessEnv = process.env): Promise<Profile[]> {
  const all: Profile[] = [];
  if (env.APPDATA) all.push(...(await profilesIn(path.join(env.APPDATA, 'Mozilla', 'Firefox'), 'firefox')));
  if (env.LOCALAPPDATA) {
    all.push(...(await profilesIn(path.join(env.LOCALAPPDATA, 'Packages', 'Mozilla.Firefox_n80bbvh6b1yt2', 'LocalCache', 'Roaming', 'Mozilla', 'Firefox'), 'store')));
  }
  markLastUsed(all);
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return all.sort((a, b) => Number(b.lastUsed) - Number(a.lastUsed) || order(a.name.toLowerCase(), b.name.toLowerCase()) || order(a.id, b.id));
}

/** The profiles one `profiles.ini` names, with their cookie databases in place. `tag` starts every id. None is marked as last
 * used yet: that is decided over every root at once. */
export async function profilesIn(root: string, tag: string): Promise<Profile[]> {
  const ini = path.join(root, 'profiles.ini');
  const meta = await stat(ini).catch(() => null);
  if (!meta?.isFile() || meta.size > MAX_INI) return [];
  const sections = parseIni(await readFile(ini, 'utf8').catch(() => ''));
  const installed = new Set(sections.filter(({ name }) => /^install/i.test(name)).map(({ keys }) => keys.get('default')).filter((v) => v !== undefined).map(samePath));
  const found: (Profile & { named: boolean; marked: boolean })[] = [];
  for (const { name: section, keys } of sections) {
    const at = keys.get('path');
    if (!/^profile[0-9]+$/i.test(section) || !at) continue;
    const dir = keys.get('isrelative') === '0' ? absolute(at) : inside(root, at);
    if (dir === null) continue;
    const db = path.join(dir, DB);
    if (!(await staysLocal(db))) continue;
    const file = await stat(db).catch(() => null);
    const id = `${tag}/${path.basename(dir)}`;
    if (!file?.isFile() || file.size > MAX_DB || found.some((p) => p.id === id)) continue;
    // Its `-wal` file counts too, where Firefox's newest writes wait.
    const wal = await stat(`${db}-wal`).catch(() => null);
    found.push({
      id, db, name: displayName(keys.get('name') ?? path.basename(dir)), lastUsed: false, candidate: false,
      modified: Math.max(file.mtimeMs, wal?.mtimeMs ?? 0), named: installed.has(samePath(at)), marked: keys.get('default') === '1',
    });
  }
  const anyNamed = found.some((p) => p.named);
  return found.map(({ named, marked, ...profile }) => ({ ...profile, candidate: anyNamed ? named : marked }));
}

/** Marks the profile Firefox used last: among those it names as a default when there are any, else among all. */
export function markLastUsed(all: Profile[]): void {
  const candidates = all.some((p) => p.candidate) ? all.filter((p) => p.candidate) : all;
  const newest = Math.max(...candidates.map((p) => p.modified));
  const best = candidates.find((p) => p.modified === newest);
  for (const profile of all) profile.lastUsed = profile === best;
}

/** The profiles Firefox makes by itself all read as `default`, which the screen writes in its own language. */
export function displayName(raw: string): string {
  const name = trim(raw.replace(/\p{Cc}/gu, ''));
  const own = ['default', 'default-release', 'default-esr', 'default-beta', 'default-nightly', 'dev-edition-default'];
  return own.some((o) => equalsIgnoringAsciiCase(name, o)) ? 'default' : takeChars(name, MAX_NAME);
}

/** A path as `profiles.ini` writes it, for comparing two of them: any slash, any case. */
const samePath = (raw: string): string => trim(raw).replaceAll('\\', '/').replace(/(?<!\/)\/+$/, '').toLowerCase();

/** A small INI: `[Section]` lines and `Key=Value` lines, with blank lines and `;` or `#` comments left out. Keys in lower
 * case, the first of a name kept. */
function parseIni(text: string): { name: string; keys: Map<string, string> }[] {
  const sections: { name: string; keys: Map<string, string> }[] = [];
  for (const raw of lines(text.replace(/^\ufeff+/, ''))) {
    const line = trim(raw);
    if (line === '' || line.startsWith(';') || line.startsWith('#')) continue;
    const equals = line.indexOf('=');
    if (line.length >= 2 && line.startsWith('[') && line.endsWith(']')) sections.push({ name: trim(line.slice(1, -1)), keys: new Map() });
    else if (equals >= 0) {
      const keys = sections.at(-1)?.keys;
      const key = asciiLower(trim(line.slice(0, equals)));
      if (keys && !keys.has(key)) keys.set(key, trim(line.slice(equals + 1)));
    }
  }
  return sections;
}

/** Whether every folder on the way to `file` stays on this computer. A mapped drive, a junction or a link may lead to another
 * computer's share, which Windows would reach (and sign in to) on the first look, so the drive must be this computer's own and
 * the path is looked at from its root down, each step before anything goes through it: a link is followed only to a path that
 * passes the same look, read without opening what it points to. */
export async function staysLocal(file: string, links = 0): Promise<boolean> {
  if (process.platform !== 'win32') return true;
  // Links that lead to links: past a few, the path is refused rather than followed.
  if (links > 4 || !onADrive(file)) return false;
  const plain = file.startsWith('\\\\?\\') ? file.slice(4) : file;
  if (isRemoteDrive(plain.slice(0, 1))) return false;
  // The drive's root first, never the bare `C:` (that names the drive's current folder), then each part: a step that cannot be
  // looked at is never gone through.
  let step = plain.slice(0, 3);
  for (const part of ['', ...plain.slice(3).split(/[\\/]/).filter(Boolean)]) {
    step = path.join(step, part);
    const meta = await lstat(step).catch(() => null);
    if (!meta) return false;
    if (!meta.isSymbolicLink()) continue;
    const to = await readlink(step).catch(() => null);
    if (to === null || !(await staysLocal(to, links + 1))) return false;
  }
  return true;
}

/** A plain drive path (`C:\...`, also in its `\\?\` form), never a share or a device. */
export const onADrive = (file: string): boolean => /^(?:\\\\\?\\)?[a-z]:[\\/]/i.test(file);

/** A folder under `root`, from a relative path, or null when the path would climb out of `root`. */
function inside(root: string, relative: string): string | null {
  const parts = lexical(relative);
  return parts?.length ? path.join(root, ...parts) : null;
}
/** A folder from a plain drive path (`C:\...`). Network, device and verbatim paths are never read. */
export function absolute(file: string): string | null {
  if (!/^[a-z]:[\\/]/i.test(file)) return null;
  const parts = lexical(file.slice(3));
  return parts?.length ? [`${file.slice(0, 1).toUpperCase()}:`, ...parts].join('\\') : null;
}
/** The parts of a path with `.` and `..` settled by reading alone, or null when a `..` has nothing left to climb or a part
 * could name a drive, a stream or a device. */
function lexical(file: string): string[] | null {
  const parts: string[] = [];
  for (const part of file.split(/[\\/]/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.pop() === undefined) return null;
    } else if (/[:\0]|[. ]$/.test(part)) return null;
    else parts.push(part);
  }
  return parts;
}

// ---- Sites

const RANK: Record<Kind, number> = { signin: 0, email: 1, money: 2 };

/** The sites with cookies that have not expired, the ones that guard sign-ins, mail or money first. */
export async function sites(profile: Profile, now: number): Promise<Site[]> {
  const sql = `SELECT host, COUNT(*) AS n FROM moz_cookies WHERE COALESCE(originAttributes, '') = '' AND ${EXPIRY} > ? GROUP BY host`;
  const rows = await withCopy(profile, (db) => db.prepare(sql).all(now));
  const rank = (site: Site) => (site.kind === null ? 3 : RANK[site.kind]);
  return group(rows.flatMap(({ host, n }) => (typeof host === 'string' && typeof n === 'number' ? [[host, n] as const] : [])))
    .sort((a, b) => rank(a) - rank(b) || b.cookies - a.cookies || (a.name < b.name ? -1 : 1))
    .slice(0, MAX_SITES);
}

/** Hosts with their cookie counts, as Firefox stores them, into sites by name: a host under a domain cookie belongs to that
 * domain, the others stand alone without a `www.`. */
export function group(rows: readonly (readonly [host: string, cookies: number])[]): Site[] {
  const seen = rows.flatMap(([raw, n]) => {
    const host = cleanHost(raw);
    return host === null ? [] : [{ raw, host, n }];
  });
  const domains = new Set(seen.filter(({ raw }) => raw.trim().startsWith('.')).map(({ host }) => host));
  const byName = new Map<string, Site>();
  for (const { raw, host, n } of seen) {
    // The shortest domain this host is under: its parents are looked at from the top down.
    const labels = host.split('.');
    const parents = labels.map((_, i) => labels.slice(labels.length - 1 - i).join('.'));
    const name = parents.find((parent) => domains.has(parent)) ?? (/^www\.(.*\..*)$/.exec(host)?.[1] || host);
    const site = byName.get(name) ?? { name, cookies: 0, kind: kindOf(name), hosts: [] };
    byName.set(name, site);
    site.cookies += Math.max(n, 0);
    if (!site.hosts.includes(raw)) site.hosts.push(raw);
  }
  return [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** A host as a site could be named: lowercase, no leading dot, a real DNS name with at least one dot. Addresses and names that
 * only exist inside a network are not sites a person signs in to. */
function cleanHost(raw: string): string | null {
  const host = asciiLower(trim(raw).replace(/^\./, ''));
  const labels = host.split('.');
  if (!/^[a-z0-9.-]{1,253}$/.test(host) || labels.length < 2 || labels.includes('')) return null;
  return /^[0-9]+$/.test(labels.at(-1) ?? '') || /\.(?:local|internal|localhost)$/.test(host) ? null : host;
}

/** Names whose sign-in opens other doors. */
const SIGN_IN_WORDS = new Set(['okta', 'onelogin', 'auth0', 'duosecurity', 'duo', 'pingidentity', 'microsoftonline', '1password', 'lastpass', 'bitwarden', 'dashlane', 'keepersecurity']);
const SIGN_IN_DOMAINS = ['login.live.com', 'live.com', 'microsoft.com', 'apple.com', 'icloud.com', 'accounts.google.com'];
const EMAIL_DOMAINS = ['google.com', 'gmail.com', 'outlook.com', 'hotmail.com', 'office.com', 'yahoo.com', 'proton.me', 'protonmail.com', 'fastmail.com', 'hey.com', 'zoho.com'];
const MONEY_WORDS = new Set([
  'paypal', 'stripe', 'wise', 'revolut', 'nubank', 'mercadopago', 'picpay', 'inter', 'itau', 'bradesco', 'santander', 'caixa', 'chase', 'schwab',
  'fidelity', 'vanguard', 'robinhood', 'coinbase', 'binance', 'kraken', 'americanexpress',
]);
/** Any label holding one of these is a bank, in the languages the people who use Faber write in. */
const MONEY_PARTS = /bank|banco|banque/;

/** Whether a site's sign-in guards something worth a second look. Whole labels are compared, so `wise` is a money site and
 * `otherwise` is not; the first match of sign-in, then mail, then money wins. */
export function kindOf(site: string): Kind | null {
  const under = (domain: string) => site === domain || site.endsWith(`.${domain}`);
  const labels = site.split('.');
  if (labels.some((l) => SIGN_IN_WORDS.has(l)) || SIGN_IN_DOMAINS.some(under)) return 'signin';
  if (EMAIL_DOMAINS.some(under)) return 'email';
  return labels.some((l) => MONEY_WORDS.has(l) || MONEY_PARTS.test(l)) ? 'money' : null;
}

// ---- Cookies

/** The cookies that have not expired on exactly these hosts (as `Site.hosts` gives them). Containers, private windows and
 * partitioned storage are left out. */
export async function cookies(profile: Profile, hosts: readonly string[], now: number): Promise<FirefoxCookie[]> {
  const rows = await withCopy(profile, (db) => {
    const out: Row[] = [];
    for (let at = 0; at < hosts.length && out.length < MAX_COOKIES * 2; at += CHUNK) {
      const chunk = hosts.slice(at, at + CHUNK);
      const sql = `SELECT name, value, host, path, ${EXPIRY} AS expiry, isSecure, isHttpOnly, sameSite FROM moz_cookies
        WHERE COALESCE(originAttributes, '') = '' AND host IN (${chunk.map(() => '?').join(',')}) AND ${EXPIRY} > ? LIMIT ?`;
      out.push(...db.prepare(sql).all(...chunk, now, MAX_COOKIES * 2 - out.length));
    }
    return out;
  });
  return rows.map((row) => finish(row, now)).filter((cookie) => cookie !== null).slice(0, MAX_COOKIES);
}

type Row = Record<string, unknown>;

/** The rules a row passes before it is a cookie: a lifetime in seconds, no more than thirty days, and a name and value a
 * `Cookie` header can carry. */
export function finish(row: Row, now: number): FirefoxCookie | null {
  const { expiry, isSecure, isHttpOnly, sameSite } = row;
  if (typeof expiry !== 'number' || typeof isSecure !== 'number' || typeof isHttpOnly !== 'number' || typeof sameSite !== 'number') return null;
  const [name, value, host, at] = [row.name, row.value, row.host, row.path].map((v) => v ?? '');
  if (typeof name !== 'string' || typeof value !== 'string' || typeof host !== 'string' || typeof at !== 'string') return null;
  const seconds = expiry > MILLISECONDS ? Math.trunc(expiry / 1000) : expiry;
  const odd = /[\p{Cc};]/u;
  if (seconds <= now || name === '' || odd.test(name) || odd.test(value)) return null;
  const secure = isSecure !== 0;
  return {
    name, value, host, path: at || '/', secure, httpOnly: isHttpOnly !== 0, expires: Math.min(seconds, now + MAX_AGE),
    sameSite: sameSite === 0 ? (secure ? 'None' : null) : sameSite === 1 ? 'Lax' : sameSite === 2 ? 'Strict' : null,
  };
}

// ---- The database copy

/** Runs `read` on a private copy of the profile's database. The copy needs write access so SQLite can replay the `-wal` file
 * into it; it is never the original. The folder that holds it is gone when this settles. */
async function withCopy<T>(profile: Profile, read: (db: DatabaseSync) => T): Promise<T> {
  const file = (await staysLocal(profile.db)) && (await stat(profile.db).catch(() => null));
  if (process.platform !== 'win32' || !file || !file.isFile()) throw new Fail('error.cookies.missing');
  await sweepLeftCopies();
  let dir: string | null = null;
  let db: DatabaseSync | null = null;
  try {
    dir = await mkdtemp(path.join(tmpdir(), COPY_PREFIX));
    const copy = path.join(dir, DB);
    await copyCapped(profile.db, copy);
    const wal = `${profile.db}-wal`;
    if (await lstat(wal).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT')) await copyCapped(wal, `${copy}-wal`);
    const { DatabaseSync: Database } = await import('node:sqlite');
    db = new Database(copy);
    return read(db);
  } catch (error) {
    // The system's own words may name a path, and never help here.
    throw error instanceof Fail ? error : new Fail('error.cookies.locked');
  } finally {
    db?.close();
    if (dir !== null) await removeFolder(dir).catch(() => {});
  }
}

/** The folders of earlier copies Faber could not delete (it stopped mid-read), older than a minute so a read under way keeps
 * its own. */
export async function sweepLeftCopies(): Promise<void> {
  for (const entry of await readdir(tmpdir(), { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !entry.name.startsWith(COPY_PREFIX)) continue;
    const left = path.join(tmpdir(), entry.name);
    const meta = await lstat(left).catch(() => null);
    if (meta && Date.now() - meta.mtimeMs > 60_000 && (await holdsOnly(left, COPIED))) await removeFolder(left).catch(() => {});
  }
}

/** Copies a file that may be growing as it is read, and gives up on one over `MAX_DB`. */
async function copyCapped(from: string, to: string): Promise<void> {
  let copied = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      copied += chunk.length;
      if (copied > MAX_DB) done(new Fail('error.cookies.tooBig'));
      else done(null, chunk);
    },
  });
  await pipeline(createReadStream(from), cap, createWriteStream(to, { flags: 'wx' }));
}
