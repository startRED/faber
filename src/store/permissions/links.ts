// Where a path really leads, before anything is allowed in it: no network, no stream, no link out of the folder.
import type { Dirent } from 'node:fs';
import { MAX_PATH, NUL, canonicalize, fullPath, linkStat, linkTarget, literally, reached, realOr, type Asked } from './disk.ts';
import { WINDOWS, isAbsolute, join, parent, parts, relative, samePath, spelled } from './path.ts';
import { absolute, inside, normal, onDriveOf, onThisPc, secret, unified } from './places.ts';
import { storeRoots } from './ports.ts';
import { asciiLower, bare, sameAscii, trimEndOf, unspaced } from './text.ts';

/** What a place is a link to, or null: `linkTarget`, or a stand-in for it in a test. */
export type Probe = (path: string) => Asked<string | null>;
const MAX_LINKS = 40;
/** The names one path may have. A project has no deeper place, and each is asked about on the main loop. */
const MAX_DEPTH = 256;
/** The places asked about for one path with all its links: links that lead to links can double them at every step. */
const MAX_PLACES = 1_024;

/** A path on a drive of this PC, or a relative one; never a stream. */
export function localPath(value: string): boolean {
  const first = parts(value)[0];
  if (first?.kind === 'root') return false;
  if (first?.kind !== 'prefix') return !value.includes(':');
  return first.prefix.kind === 'disk' && isAbsolute(value) && value.indexOf(':') === value.lastIndexOf(':');
}

/** Whether every link on the way to `path` stays on a drive of this PC, asked name by name so that no share is touched. */
export function localLinks(path: string, probe: Probe = linkTarget, left: number = MAX_LINKS, places: { left: number } = { left: MAX_PLACES }): boolean {
  if (left === 0 || !path.isWellFormed()) return false;
  const first = parts(path)[0];
  const text = first?.kind === 'prefix' && first.prefix.kind === 'verbatimDisk' ? path.slice(4) : path;
  if (!localPath(text)) return false;
  const whole = fullPath(text);
  if (whole.length > MAX_PATH) return false;
  const list = parts(whole);
  if (list.length > MAX_DEPTH || (list[0]?.kind === 'prefix' && list[0].prefix.kind === 'device')) return false;
  for (let count = 2; count <= list.length; count++) {
    if (places.left-- === 0) return false;
    const here = spelled(list.slice(0, count));
    const found = probe(here);
    // Below a missing folder there is no link.
    if (!found.ok) return found.why === 'missing';
    if (found.value === null) continue;
    if (parts(found.value).some((step) => step.kind === 'up')) return false;
    if (!localLinks(isAbsolute(found.value) ? found.value : join(parent(here) ?? '', found.value), probe, left - 1, places)) return false;
  }
  return true;
}

/** The times one path may lead to a network and back. */
export const MAX_TRIPS = 8;
/** A device that is no drive, or the system's own form of a path (`\??\`): another name of a disk, which nobody can compare. */
export const isDevice = (path: string): boolean => WINDOWS && /^(?:[\\/]{2}[?.][\\/](?![a-z]:|unc[\\/])|[\\/]\?\?[\\/])/i.test(path);
const isVerbatim = (path: string): boolean => path.startsWith('\\\\?\\');
export const withoutVerbatim = (path: string): string => path.replaceAll('\\\\?\\', '');
/** Where on a network a path leads, as text and without asking there: a host an AI chose would be handed this PC's sign-in,
 * and one that does not answer would hold the main loop. Null when the way stays on this PC, false when nobody can say. */
export function onNetwork(path: string, probe: Probe = linkTarget): string | null | false {
  if (!WINDOWS) return null;
  if (isDevice(path)) return false;
  let at = path;
  let places = MAX_PLACES;
  for (let left = MAX_LINKS; left > 0; left--) {
    const text = unified(at);
    if (text.startsWith('//')) return text;
    if (/^[\\/]{2}[?.][\\/]/.test(at) && !absolute(text)) return false;
    const whole = isVerbatim(at) && !/^.{4}UNC\\/i.test(at) ? at : fullPath(text);
    if (whole.length > MAX_PATH) return null;
    const list = parts(whole);
    let next: string | null = null;
    for (let count = 2; count <= list.length && next === null; count++) {
      if (places-- === 0) return false;
      const here = spelled(list.slice(0, count));
      const found = probe(here);
      if (found.ok ? found.value === null : found.why !== 'missing') {
        // A disk mounted in a folder is on this PC, whatever it is; a link nobody can read may lead anywhere.
        const own = found.ok ? null : linkStat(here);
        if (own?.ok && own.value.isSymbolicLink()) return false;
        continue;
      }
      // Below a missing folder there is no link.
      if (!found.ok) return null;
      const to = isAbsolute(found.value ?? '') ? (found.value ?? '') : join(parent(here) ?? '', found.value ?? '');
      const rest = list.slice(count).map((part) => part.text).join('\\');
      const start = isVerbatim(whole) && !unified(to).startsWith('//') ? literally(fullPath(to)) : to;
      next = rest === '' ? start : join(start, rest);
    }
    if (next === null) return null;
    at = next;
  }
  return false;
}
/** The real place of a path an AI wrote, in one spelling, or null when nobody can say. What lies on a network is not asked. */
export function realPlace(path: string, trips: number = MAX_TRIPS): string | null {
  const away = onNetwork(path);
  if (away === false || trips === 0) return null;
  if (away !== null) {
    const here = onThisPc(away);
    return here === away ? away : realPlace(here, trips - 1);
  }
  // Without a `\\?\` it may be a share of this PC, which is no reason to ask the network.
  return unified(realOr(isVerbatim(path) && !/^.{4}UNC\\/i.test(path) ? path : unified(path)));
}
/**
 * Where a file an AI wrote the name of would be opened, there or still to come, as its links lead. Null when nobody can say,
 * and a place on a network as its text. `folder` is where a relative name counts from.
 */
export function landsAt(path: string, folder: string | null, trips: number = MAX_TRIPS): string | null {
  const text = unified(path);
  if (!absolute(text) && folder === null) return null;
  const whole = absolute(text) ? onDriveOf(folder, text) : `${unified(folder ?? '')}/${text}`;
  const away = onNetwork(whole);
  if (away === false || trips === 0) return null;
  if (away !== null) {
    // This PC answers to more host names than anybody can list: its links are followed whatever it is called.
    const here = onThisPc(away);
    return here === away ? away : landsAt(here, null, trips - 1);
  }
  const place = throughParents(whole);
  return place === null ? null : unified(place);
}
/** A name every program reads the same way: it needs no question to the disk beyond what it is. */
const plain = (name: string): boolean => /^[\w-](?:[\w. -]*[\w-])?$/.test(name) && !NUL.test(name);
/**
 * `landsAt` for the files of one request, which mostly share their folders: each folder is followed once, and of a plain name
 * in it the disk is only asked whether it is a link itself.
 */
export function lander(folder: string | null): (path: string) => string | null {
  const known = new Map<string, string | null>();
  const base = folder === null ? null : unified(folder);
  return (path) => {
    const text = unified(path);
    const whole = absolute(text) || base === null ? onDriveOf(base, text) : `${trimEndOf(base, '/')}/${text}`;
    const cut = whole.lastIndexOf('/');
    const name = whole.slice(cut + 1);
    if (!absolute(whole) || whole.startsWith('//') || cut < 3 || !plain(name)) return landsAt(path, folder);
    const dir = whole.slice(0, cut);
    const way = known.has(dir) ? (known.get(dir) ?? null) : landsAt(dir, null);
    known.set(dir, way);
    if (way === null) return null;
    const place = `${trimEndOf(way, '/')}/${name}`;
    // What lies on a network is not asked.
    if (way.startsWith('//')) return place;
    const own = linkStat(place);
    return own.ok ? (own.value.isSymbolicLink() ? landsAt(path, folder) : place) : own.why === 'missing' ? place : null;
  };
}
/** A name Windows reads as another: `lnk.` may be there beside `lnk`, and a program can open it. */
export const misread = (name: string): boolean => WINDOWS && name !== '.' && name !== '..' && bare(name) !== name;

interface Reach {
  writing: boolean;
  /** Refuses the folder itself. */
  strict: boolean;
  /** An AI asks: Faber's Stores are closed to it. */
  agent: boolean;
}
/** What nothing may write: git's own files, the project's servers and, for an AI, Faber's Stores. */
function closed(place: string, agent: boolean): boolean {
  const name = normal(place);
  return (
    (agent && storeRoots().dataRoots().some((data) => inside(name, normal(data)))) ||
    parts(place).some((part) => sameAscii(bare(part.text), '.git') || sameAscii(bare(part.text), '.mcp.json'))
  );
}
function localTarget(root: string, value: string, { writing, strict, agent }: Reach): string | null {
  if (value === '' || /[\0*?[\]$`~]/.test(value) || !value.isWellFormed()) return null;
  if (WINDOWS && !(localPath(value) && localPath(root) && localLinks(root))) return null;
  // A CLI may drop the white space around a path, or open a name Windows reads as another: neither is the place judged here.
  if (agent && unspaced(value) !== value) return null;
  const named = parts(value);
  if (named.some((part) => part.kind === 'up' || (part.kind === 'name' && misread(part.text)))) return null;
  const base = canonicalize(root);
  if (!base.ok) return null;
  const path = isAbsolute(value) ? value : join(base.value, value);
  if (WINDOWS && !localLinks(path)) return null;
  if ((writing && closed(path, agent)) || (agent && personal(path, writing))) return null;
  const resolved = throughParents(path);
  if (resolved === null || relative(resolved, base.value) === null || (strict && samePath(resolved, base.value))) return null;
  return (writing && closed(resolved, agent)) || (agent && personal(resolved, writing)) || secret(resolved, !writing) ? null : resolved;
}
const KEYS: readonly string[] = ['.netrc', '_netrc', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', 'credentials.toml'];
/** What an isolated session has no business with beyond `secret`: other keys, and all of git's settings, which may hold a
 * sign-in in their addresses. The checks a person set for this PC are theirs to change. */
function personal(path: string, writing: boolean): boolean {
  const names = parts(path).map((part) => asciiLower(bare(part.text)));
  const name = names.at(-1) ?? '';
  if (writing) return name === 'verify.local.json' && names.at(-2) === '.faber';
  return KEYS.includes(name) || (names.includes('.git') && /^(?:config|credentials)/.test(name));
}
/** Existing ancestors are resolved too, so a new file under a junction cannot escape the canonical root. */
export function throughParents(given: string): string | null {
  // A `..` is folded before anything is opened, so it also takes back a folder that is not there.
  const path = parts(given).some((part) => part.kind === 'up') ? fullPath(given) : given;
  const list = parts(path);
  // After `\\?\` it is a name like any other, and nobody can say what it opens.
  if (list.some((part) => part.kind === 'up')) return null;
  const names = list.filter((part) => part.kind === 'name').map((part) => part.text);
  const start = list.slice(0, list.length - names.length);
  // Only a path from a root, as this always is, can be cut so.
  if (!start.some((part) => part.kind === 'root')) return null;
  const drive = start[0]?.kind === 'prefix' ? start[0].text : fullPath('/').slice(0, 2);
  const upTo = WINDOWS ? reached(drive, names) : names.length;
  if (upTo === null || path.length > MAX_PATH) return null;
  for (let count = upTo; ; count--) {
    // The whole path is asked as it is written: a `\` after a file's name opens nothing.
    const at = count === names.length ? path : spelled(list.slice(0, start.length + count));
    const found = canonicalize(at);
    if (found.ok) return count === names.length ? found.value : join(found.value, names.slice(count).join(WINDOWS ? '\\' : '/'));
    // A dangling link must not be mistaken for a missing file.
    if (count === 0 || found.why === 'failed' || linkStat(at).ok) return null;
  }
}

/** The real place an AI may use for `value` in `root`, or null. */
export const target = (root: string, value: string, writing: boolean, strict: boolean): string | null =>
  localTarget(root, value, { writing, strict, agent: true });
/**
 * `target` for one entry of a `folder` that `target` gave: the listing already says it is no link, so a plain name is judged
 * by its text alone and the disk is asked only about the rest. A search checks thousands of files, and each asked dozens of times.
 */
export function entryTarget(root: string, folder: string, entry: Dirent, writing: boolean, strict: boolean): string | null {
  const path = join(folder, entry.name);
  // Windows lists a junction, a mounted disk and a file kept in the cloud as links too.
  if (!(entry.isFile() || entry.isDirectory()) || !plain(entry.name) || parts(path).length > MAX_DEPTH) {
    return target(root, withoutVerbatim(path), writing, strict);
  }
  return (writing && closed(path, true)) || personal(path, writing) || secret(path, !writing) ? null : path;
}
/** Host attachments use the same path checks without treating Faber as an agent of its own Store. */
export const hostWriteAllowed = (root: string, value: string): boolean => localTarget(root, value, { writing: true, strict: true, agent: false }) !== null;
