// Extension developer mode in Faber's browser (R577, R616, board F17): the rules a folder passes before it is handed to the
// developer profile, the list Faber keeps, and when a saved change reloads an extension. The views are the shell's.
import { createHash } from 'node:crypto';
import type { Dirent, Stats } from 'node:fs';
import { lstat, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { equalsIgnoringAsciiCase, takeChars, trim } from '../../lib/text.ts';
import { Fail } from '../../shared/failure.ts';
import type { BrowserExtension } from '../../shared/model.ts';
import { field, textAt } from './fields.ts';

/** The developer profile's folder under Faber's data folder: on disk, apart from the in-memory profile of the usual pane. */
export const PROFILE_DIR = 'browser-developer-profile';
/** The most extension folders the panel keeps. */
export const MAX_EXTENSIONS = 20;
/** How often the loaded folders are looked at for saved changes, while developer mode is on and the pane is open. */
export const POLL = 700;
/** A change reloads its extension once the folder stayed the same this long: an editor's save of many files is one reload. */
export const QUIET = 400;
/** A manifest larger than this is no extension's. */
const MAX_MANIFEST = 1 << 20;
/** The most files one look counts in a folder; past it the rest is not looked at. */
const MAX_FILES = 5_000;

/** What the panel shows of an extension, from its `manifest.json`: `missing` are the parts of a browser it asks for that Faber's
 * browser has not. */
export type Manifest = { name: string; version: string; missing: string[] };

/** What an extension can ask for in Chrome, and could in Faber 2.0 (measured there, 2026-12-25), that Electron leaves out: it
 * loads the extension without them, and what the extension does with them fails. `extensions.proof.mjs` holds this list to the
 * Electron in use. */
export const NOT_HERE: ReadonlySet<string> = new Set(['bookmarks', 'browsingData', 'contentSettings', 'contextMenus', 'cookies', 'debugger',
  'declarativeContent', 'desktopCapture', 'downloads', 'fontSettings', 'gcm', 'history', 'identity', 'notifications', 'pageCapture', 'privacy',
  'proxy', 'readingList', 'search', 'sessions', 'sidePanel', 'tabCapture', 'tabGroups', 'topSites', 'tts', 'ttsEngine', 'webNavigation']);
/** The same of what is asked with a key of the manifest's own. */
const NOT_HERE_KEYS = ['commands', 'omnibox'];

function missingOf(json: unknown): string[] {
  const asked = ['permissions', 'optional_permissions'].flatMap((key) => {
    const list = field(json, key);
    return Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string' && NOT_HERE.has(one)) : [];
  });
  return [...new Set([...asked, ...NOT_HERE_KEYS.filter((key) => field(json, key) !== undefined)])];
}

/** Reads the `manifest.json` at the top of `folder` (Manifest V2 or V3) for its name and version. The folder must be a plain
 * absolute local path with no `..` in it, never a network share or a device path, and the manifest a file of its own there,
 * never a link that leads elsewhere. */
export async function readManifest(folder: string): Promise<Manifest> {
  // Any path that starts with two slashes, either way, is a share, a device or a verbatim path: never what the dialog gives.
  const plain = path.isAbsolute(folder) && !/^[\\/]{2}/.test(folder) && !folder.split(/[\\/]/).some((part) => part === '..' || part === '.');
  if (!plain || !(await stat(folder).catch(() => null))?.isDirectory()) throw new Fail('error.extension.folder');
  const file = path.join(folder, 'manifest.json');
  const meta = await lstat(file).catch(() => null);
  if (!meta?.isFile() || meta.size > MAX_MANIFEST) throw new Fail('error.extension.noManifest');
  const bytes = await readFile(file).catch(() => null);
  if (!bytes) throw new Fail('error.extension.noManifest');
  let text: string;
  let json: unknown;
  try {
    // Chromium accepts a byte order mark at the start of a manifest; JSON does not.
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Fail('error.extension.noManifest');
  }
  try {
    json = JSON.parse(text);
  } catch {
    throw new Fail('error.extension.badManifest');
  }
  const [name, version] = [trim(textAt(json, 'name') ?? ''), trim(textAt(json, 'version') ?? '')];
  const manifest = field(json, 'manifest_version');
  if (name === '' || version === '' || (manifest !== 2 && manifest !== 3)) throw new Fail('error.extension.badManifest');
  const key = field(json, 'key');
  if (key !== undefined) {
    // The browser refuses a key it cannot read; so does Faber, so none it reads another way ever gets past this look.
    const id = typeof key === 'string' ? idOfKey(key) : null;
    if (id === null) throw new Fail('error.extension.badManifest');
    if (builtIn(id)) throw new Fail('error.extension.builtIn');
  }
  // A translated name (`__MSG_appName__`) is read from `_locales`; the folder's name says enough.
  return { name: takeChars(name.startsWith('__MSG_') ? path.basename(folder) || name : name, 120), version: takeChars(version, 40), missing: missingOf(json) };
}

/** The id the browser gives an extension whose manifest carries this public `key`: the first 16 bytes of the key's SHA-256,
 * each half byte written as a letter from `a` to `p`. A PEM key is what stands between its first `KEY-----` and its last
 * `-----END`. Null for a key that is no base64, which the browser refuses itself. */
export function idOfKey(key: string): string | null {
  let body = key;
  if (key.includes('-----BEGIN')) {
    const [from, to] = [key.indexOf('KEY-----'), key.lastIndexOf('-----END')];
    if (from < 0 || to < from + 8) return null;
    body = key.slice(from + 8, to);
  }
  body = body.replace(/\s+/g, '');
  if (body.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(body)) return null;
  const digest = createHash('sha256').update(Buffer.from(body, 'base64')).digest('hex').slice(0, 32);
  return Array.from(digest, (half) => String.fromCharCode(97 + Number.parseInt(half, 16))).join('');
}

/** Windows paths do not tell case apart. */
const sameFolder = (a: string, b: string): boolean => equalsIgnoringAsciiCase(a, b);

/** The list with `folder` added on, at the end; a folder already there stays where it is and is turned on. */
export function added(list: readonly BrowserExtension[], folder: string): BrowserExtension[] {
  const known = toggled(list, folder, true);
  if (known) return known;
  if (list.length >= MAX_EXTENSIONS) throw new Fail('error.extension.tooMany');
  return [...list, { folder, enabled: true }];
}
/** The list with `folder` turned on or off; null when it holds no such folder. */
export function toggled(list: readonly BrowserExtension[], folder: string, on: boolean): BrowserExtension[] | null {
  const at = list.findIndex((e) => sameFolder(e.folder, folder));
  return at < 0 ? null : list.map((e, i) => (i === at ? { ...e, enabled: on } : e));
}
/** The list without `folder`; null when it holds no such folder. */
export function removed(list: readonly BrowserExtension[], folder: string): BrowserExtension[] | null {
  const at = list.findIndex((e) => sameFolder(e.folder, folder));
  return at < 0 ? null : list.toSpliced(at, 1);
}

/** One word for what `folder` holds now (each file's path, size and time written), so a save anywhere in it changes it. Dot
 * folders and `node_modules` are skipped: a build tool's cache is no change to the extension. Looks at no more than `most`
 * entries, folders included: a tree of empty folders costs a walk too. */
export async function stamp(folder: string, most = MAX_FILES): Promise<string> {
  const hash = createHash('sha256');
  const todo = [folder];
  let seen = 0;
  for (let dir = todo.pop(); dir !== undefined; dir = todo.pop()) {
    const entries: Dirent[] = await readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const entry of entries) {
      if (++seen > most) return hash.digest('hex');
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules') todo.push(at);
        continue;
      }
      const meta: Stats | null = await lstat(at).catch(() => null);
      if (meta) hash.update(`${at}\0${meta.size}\0${meta.mtimeMs}\0`);
    }
  }
  return hash.digest('hex');
}

/** Sign-ins brought over from the person's own browser never reach the developer profile (R577): refused while the mode is on
 * or while the pane on view is a developer one. */
export function signInsAllowed(modeOn: boolean, developerPane: boolean): void {
  if (modeOn || developerPane) throw new Fail('error.cookies.devMode');
}

/** The extensions that are part of the browser itself, by the ids they ship with: the PDF viewer and the clipboard one. A
 * folder whose manifest takes one of these ids would pass for them, so none is ever loaded. */
const BUILT_IN = ['mhjfbmdgcfjbbpaeojofohoefgiehjai', 'dgiklkfkllikcanfonkcabmbdfmgleag'];
/** Whether an id belongs to a part of the browser itself. */
export const builtIn = (id: string): boolean => BUILT_IN.includes(id);

/** When a folder's saved changes reload its extension: the first look is where it starts from; a different look waits until
 * the folder stayed the same for `QUIET`, then reloads once. */
export class Settle {
  private applied: string | null = null;
  private pending: { stamp: string; since: number } | null = null;

  /** The folder looks like `seen` at `now`: answers whether to reload its extension now. */
  step(seen: string, now: number): boolean {
    if (this.applied === null || seen === this.applied) {
      this.applied = seen;
      this.pending = null;
      return false;
    }
    if (this.pending?.stamp !== seen) {
      this.pending = { stamp: seen, since: now };
      return false;
    }
    if (now - this.pending.since < QUIET) return false;
    this.applied = seen;
    this.pending = null;
    return true;
  }
}
