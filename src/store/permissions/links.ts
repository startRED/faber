// Where a path really leads, before anything is allowed in it: no network, no stream, no link out of the folder.
import { MAX_PATH, canonicalize, fullPath, linkStat, linkTarget, reached, type Asked } from './disk.ts';
import { WINDOWS, isAbsolute, join, parent, parts, relative, samePath, spelled } from './path.ts';
import { inside, normal, secret } from './places.ts';
import { storeRoots } from './ports.ts';
import { bare, sameAscii } from './text.ts';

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

interface Reach {
  writing: boolean;
  /** Refuses the folder itself. */
  strict: boolean;
  /** An AI asks: Faber's Stores are closed to it. */
  agent: boolean;
}
function localTarget(root: string, value: string, { writing, strict, agent }: Reach): string | null {
  if (value === '' || /[\0*?[\]$`~]/.test(value) || !value.isWellFormed()) return null;
  if (WINDOWS && !(localPath(value) && localPath(root) && localLinks(root))) return null;
  const base = canonicalize(root);
  if (!base.ok || parts(value).some((part) => part.kind === 'up')) return null;
  const path = isAbsolute(value) ? value : join(base.value, value);
  if (WINDOWS && !localLinks(path)) return null;
  const closed = (place: string): boolean => {
    const name = normal(place);
    return (
      (agent && storeRoots().dataRoots().some((data) => inside(name, normal(data)))) ||
      parts(place).some((part) => sameAscii(bare(part.text), '.git') || sameAscii(bare(part.text), '.mcp.json'))
    );
  };
  if (writing && closed(path)) return null;
  const resolved = throughParents(path);
  if (resolved === null || relative(resolved, base.value) === null || (strict && samePath(resolved, base.value))) return null;
  return (writing && closed(resolved)) || secret(resolved, !writing) ? null : resolved;
}
/** Existing ancestors are resolved too, so a new file under a junction cannot escape the canonical root. */
export function throughParents(path: string): string | null {
  const list = parts(path);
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
/** Host attachments use the same path checks without treating Faber as an agent of its own Store. */
export const hostWriteAllowed = (root: string, value: string): boolean => localTarget(root, value, { writing: true, strict: true, agent: false }) !== null;
