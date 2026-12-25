// Whether a path leads into one of some folders once links and short names are resolved, asked for every word of a command
// an AI wrote: a request of one megabyte may hold hundreds of thousands, so each place on the disk is asked once.
import { lstatSync, readdirSync } from 'node:fs';
import { MAX_PATH, NUL, canonicalize, fullPath, gone, literally, nulByFolder, reached } from './disk.ts';
import { MAX_TRIPS, onNetwork } from './links.ts';
import { ancestors } from './path.ts';
import { absolute, folded, insideAny, normal, onThisPc } from './places.ts';
import { bare, splitOnce } from './text.ts';

/** From this many questions about one folder on, its list of names answers them. A short request never has as many: listing a
 * folder of a hundred thousand files would hold the main loop. */
const LISTED_AFTER = 1_000;
/** The most places the disk is asked about for one request, some two seconds. What names more is not looked through. */
const MOST = 20_000;
/** A name the disk holds as it is written, but for its case. */
const LETTERS = /^[\w@#!%&'()+,;=[\]{}^`$ .-]+$/;
const ordinary = (name: string): boolean => LETTERS.test(name) && name === bare(name) && !/^nul$/i.test(name);

interface Folder {
  asked: number;
  /** Its names in lower case, once listed; null when the list cannot be trusted. */
  names?: ReadonlySet<string> | null;
}
/** `literal` takes each name as it is, with the dots and spaces Windows would drop from its end. */
export type Leads = (path: string, literal?: boolean) => boolean;

/** Answers for paths that start with `/` or a drive and have forward slashes. Rust's rule: the nearest existing place on the
 * way decides, and a place that cannot be resolved for any reason but being absent is in none of the folders. */
export function leadsInto(roots: readonly string[]): Leads {
  const answers = new Map<string, boolean | null>();
  const absent = new Map<string, boolean>();
  const folders = new Map<string, Folder>();
  /** Where the links that leave this PC lead, by `onNetwork`. */
  const shares = new Map<string, string | false>();
  let last = '';
  const tired = (): boolean => answers.size + absent.size > MOST;

  /** Null when nothing is there. */
  const answer = (path: string): boolean | null => {
    const known = answers.get(path);
    if (known !== undefined) return known;
    const found = canonicalize(path);
    const now = found.ok ? insideAny(normal(found.value), roots) : found.why === 'missing' ? null : false;
    answers.set(path, now);
    return now;
  };
  const listed = (dir: string, name: string): boolean => {
    const folder = folders.get(dir) ?? { asked: 0 };
    folders.set(dir, folder);
    if (++folder.asked <= LISTED_AFTER || !ordinary(name)) return true;
    if (folder.names === undefined) {
      try {
        folder.names = new Set(readdirSync(literally(`${dir}\\`)).map((other) => other.toLowerCase()));
      } catch {
        folder.names = null;
      }
    }
    return folder.names?.has(name.toLowerCase()) ?? true;
  };
  /** A link is read before anything opens it: what it leads to may be on a network. */
  const missing = (path: string): boolean => {
    try {
      const own = lstatSync(literally(path), { throwIfNoEntry: false });
      if (!own?.isSymbolicLink()) return own === undefined;
    } catch {
      return false;
    }
    const share = onNetwork(literally(path));
    if (share === null) return gone(path);
    shares.set(path, share);
    return true;
  };
  const nothingAt = (dir: string, name: string): boolean => {
    const path = `${dir}\\${name}`;
    last = path;
    let now = absent.get(path);
    if (now === undefined) {
      now = !listed(dir, name) || missing(path);
      absent.set(path, now);
    }
    return now;
  };

  const leads = (path: string, literal: boolean, trips: number): boolean => {
    if (path.length > MAX_PATH) return false;
    if (tired()) return true;
    if (process.platform !== 'win32') return ancestors(path).map(answer).find((now) => now !== null) ?? false;
    const [start, tail] = splitOnce(path, '/') ?? [path, ''];
    const drive = literal ? `\\\\?\\${start || fullPath('/').slice(0, 2)}` : start;
    const base = drive || fullPath('/').slice(0, 2);
    const names = tail.split('/').filter(Boolean);
    last = '';
    const upTo = reached(base, names, nothingAt);
    if (upTo === null) return false;
    const share = shares.get(last);
    if (share !== undefined) {
      if (share === false || trips === 0) return true;
      const there = onThisPc([share, ...names.slice(upTo)].join('/'));
      return absolute(there) && !there.startsWith('//') ? leads(folded(there), literal, trips - 1) : insideAny(normal(`/${folded(there)}`), roots);
    }
    const place = (count: number): string => `${drive}\\${names.slice(0, count).join('\\')}`;
    // Deeper than what is there, only the null device is more than absent.
    if (names.some((name, i) => i >= upTo && NUL.test(name) && !nulByFolder(place(i + 1)))) return false;
    for (let count = upTo; count > 0; count--) {
      const at = place(count);
      if (absent.get(`${base}\\${names.slice(0, count).join('\\')}`) && ordinary(names[count - 1] ?? '')) continue;
      const now = answer(at);
      if (now !== null) return now;
    }
    return answer(`${base}\\`) ?? false;
  };
  return (path, literal = false) => leads(path, literal, MAX_TRIPS);
}
