// Rust's `std::path::Path`, for the few operations the checks lean on. Node's `path` folds `..` and joins differently, and a
// check that reads a path another way than the one it was written for lets something through.
import { asciiLower } from './text.ts';

export const WINDOWS: boolean = process.platform === 'win32';

export type PrefixKind = 'disk' | 'verbatimDisk' | 'verbatim' | 'verbatimUnc' | 'device' | 'unc';
export interface Prefix {
  kind: PrefixKind;
  /** As it is written. */
  text: string;
}
/** One component: `up` is `..`, `here` a leading `.`. */
export type Part = { kind: 'prefix'; prefix: Prefix; text: string } | { kind: 'root' | 'here' | 'up' | 'name'; text: string };

const slash = (char: string | undefined): boolean => char === '\\' || (char === '/');
const letter = (text: string): boolean => /^[A-Za-z]:/.test(text);
const verbatim = (prefix: Prefix | null): boolean => prefix !== null && prefix.kind.startsWith('verbatim');

/** Where the component that starts at `at` ends, and where the next one starts. */
function next(path: string, at: number, exact: boolean): [end: number, after: number] {
  let end = at;
  while (end < path.length && !(exact ? path[end] === '\\' : slash(path[end]))) end++;
  return [end, Math.min(end + 1, path.length)];
}

function prefixOf(path: string): Prefix | null {
  if (!WINDOWS) return null;
  const cut = (kind: PrefixKind, end: number): Prefix => ({ kind, text: path.slice(0, end) });
  if (!(slash(path[0]) && slash(path[1]))) return letter(path) ? cut('disk', 2) : null;
  if (path[2] === '?' && slash(path[3]) && !path.slice(0, 8).includes('/')) {
    if (path.slice(4, 8) === 'UNC\\') {
      const [, share] = next(path, 8, true);
      return cut('verbatimUnc', next(path, share, true)[0]);
    }
    if (letter(path.slice(4)) && (path.length === 6 || slash(path[6]))) return cut('verbatimDisk', 6);
    return cut('verbatim', next(path, 4, true)[0]);
  }
  if (path[2] === '.' && slash(path[3])) return cut('device', next(path, 4, false)[0]);
  const [host, share] = next(path, 2, false);
  const [end] = next(path, share, false);
  return host > 2 && end > share ? cut('unc', end) : null;
}

const ROOT = WINDOWS ? '\\' : '/';

/** `Path::components`. */
export function parts(path: string): Part[] {
  const prefix = prefixOf(path);
  const exact = verbatim(prefix);
  const rest = path.slice(prefix?.text.length ?? 0);
  const found: Part[] = prefix ? [{ kind: 'prefix', prefix, text: prefix.text }] : [];
  const rooted = WINDOWS ? (exact ? rest[0] === '\\' : slash(rest[0])) : rest[0] === '/';
  if (rooted || (prefix && !exact && prefix.kind !== 'disk')) found.push({ kind: 'root', text: ROOT });
  const names = rest.split(!WINDOWS ? '/' : exact ? '\\' : /[\\/]/);
  names.forEach((name, i) => {
    if (name === '..') found.push({ kind: 'up', text: name });
    else if (name === '.') {
      if (exact || (i === 0 && !prefix && !rooted)) found.push({ kind: 'here', text: name });
    } else if (name) found.push({ kind: 'name', text: name });
  });
  return found;
}

/** The path these components spell. */
export function spelled(list: readonly Part[]): string {
  const first = list[0]?.kind === 'prefix' ? list[0] : null;
  const rooted = list[first ? 1 : 0]?.kind === 'root';
  const start = (first?.text ?? '') + (rooted ? ROOT : '');
  const names = list.slice((first ? 1 : 0) + (rooted ? 1 : 0)).map((part) => part.text).join(ROOT);
  return start === '' || names === '' || slash(start.at(-1)) || first?.prefix.kind === 'disk' ? start + names : `${start}${ROOT}${names}`;
}

export function isAbsolute(path: string): boolean {
  if (!WINDOWS) return path.startsWith('/');
  const prefix = prefixOf(path);
  return prefix !== null && (prefix.kind !== 'disk' || slash(path[2]));
}

/** `Path::join`: an absolute `path`, or one with a drive, stands for itself, and `..` stays except under `\\?\`. */
export function join(base: string, path: string): string {
  if (!WINDOWS) return path.startsWith('/') ? path : base === '' || base.endsWith('/') ? base + path : `${base}/${path}`;
  const own = prefixOf(base);
  if (prefixOf(path)) return path;
  if (verbatim(own) && path !== '') {
    let list = parts(base);
    for (const part of parts(path)) {
      if (part.kind === 'root') list = [...list.slice(0, 1), part];
      else if (part.kind === 'up') {
        if (list.at(-1)?.kind === 'name') list.pop();
      } else if (part.kind === 'name') list.push(part);
    }
    return spelled(list);
  }
  if (slash(path[0])) return (own?.text ?? '') + path;
  const drive = own?.kind === 'disk' && own.text === base;
  return base === '' || drive || slash(base.at(-1)) ? base + path : `${base}\\${path}`;
}

/** `Path::parent`: null for a root, a drive and an empty path. */
export function parent(path: string): string | null {
  const list = parts(path);
  const last = list.at(-1);
  return last && last.kind !== 'root' && last.kind !== 'prefix' ? spelled(list.slice(0, -1)) : null;
}
export function fileName(path: string): string | null {
  const last = parts(path).at(-1);
  return last?.kind === 'name' ? last.text : null;
}
/** The path itself and every folder above it. */
export function ancestors(path: string): string[] {
  const list = parts(path);
  const found = [path];
  while (list.length && list.at(-1)?.kind !== 'root' && list.at(-1)?.kind !== 'prefix') {
    list.pop();
    found.push(spelled(list));
  }
  return found;
}

const drive = (part: Part): string => part.kind !== 'prefix' ? part.text : /disk$/i.test(part.prefix.kind) ? asciiLower(part.text) : part.text.replaceAll('/', '\\');
const samePart = (a: Part, b: Part | undefined): boolean =>
  b !== undefined && a.kind === b.kind && drive(a) === drive(b) && (a.kind !== 'prefix' || b.kind !== 'prefix' || a.prefix.kind === b.prefix.kind);

/** `Path::strip_prefix`, by whole components: null when `path` is not under `base`. */
export function relative(path: string, base: string): string | null {
  const [list, under] = [parts(path), parts(base)];
  return under.every((part, i) => samePart(part, list[i])) ? spelled(list.slice(under.length)) : null;
}
export const samePath = (a: string, b: string): boolean => relative(a, b) === '';
/** `Path::with_file_name`. */
export const besideIt = (path: string, name: string): string => join(fileName(path) === null ? path : (parent(path) ?? ''), name);
