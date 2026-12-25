// Asking the disk the way Windows itself does. Node hands every path over as `\\?\...`, which Windows takes literally: it
// would call `secret.` or `secret ` missing while a program opens `secret`. So a path is first given the full form Windows
// would give it. Node also says "not there" for a name that cannot exist; Rust did not, and what is refused depends on it.
import { lstatSync, readlinkSync, realpathSync, statSync, type Stats } from 'node:fs';
import { resolve } from 'node:path';
import { realpath, stat } from 'node:fs/promises';
import { bare, trimEndOf } from './text.ts';
import { WINDOWS, parts } from './path.ts';

/** `missing` is Rust's `ErrorKind::NotFound`; `failed` is any other error, on which nothing may be granted. */
export type Trouble = 'missing' | 'failed';
export type Asked<T> = { ok: true; value: T } | { ok: false; why: Trouble };
const no = (why: Trouble): { ok: false; why: Trouble } => ({ ok: false, why });

/** No longer path opens on Windows. */
export const MAX_PATH = 32_760;
const isVerbatim = (path: string): boolean => path.startsWith('\\\\?\\');

/** The null device, which answers in every folder of a drive. */
export const NUL = /^nul[.: ]*$/i;
/** Rust opens a short path with a drive as it is written. Of any other it asks Windows for the full form first, which for the
 * null device is the device itself, wherever the path says it is. */
export const nulByFolder = (path: string): boolean => /^[a-z]:[\\/]/i.test(path) && path.length < 247;
const NULL_DEVICE = '\\\\.\\NUL';
/** `GetFullPathNameW`: `.` and `..` folded, and what Windows drops from names dropped. */
export function fullPath(path: string): string {
  if (!WINDOWS) return resolve(path);
  if (isVerbatim(path)) return path;
  const list = parts(path);
  const first = list[0];
  let root: string;
  if (first?.kind === 'prefix') {
    if (first.prefix.kind === 'device') return path;
    if (first.prefix.kind === 'disk') root = list[1]?.kind === 'root' ? `${first.text}\\` : `${resolve(first.text)}\\`;
    else root = `${first.text.replaceAll('/', '\\')}\\`;
  } else if (first?.kind === 'root') root = `${resolve('/').slice(0, 2)}\\`;
  else root = `${resolve('.')}\\`;
  // What the path is relative to is a full path already.
  const base = root.replace(/\\\\$/, '\\');
  const names = base.split('\\').slice(first?.kind === 'prefix' && first.prefix.kind === 'unc' ? 4 : 1).filter(Boolean);
  const held = first?.kind === 'prefix' && first.prefix.kind === 'unc' ? trimEndOf(base, '\\') : base.slice(0, 2);
  const text = path.slice(first?.kind === 'prefix' ? first.text.length : 0);
  const segments = text.split(/[\\/]/);
  let open = /[\\/]$/.test(text);
  segments.forEach((segment, i) => {
    if (segment === '' || segment === '.') return;
    if (segment === '..') names.pop();
    // Before another name, Windows drops a single dot at the end and no more.
    else names.push(i < segments.length - 1 && segment.endsWith('.') && !segment.endsWith('..') ? segment.slice(0, -1) : segment);
  });
  if (NUL.test(segments.at(-1) ?? '') && !(first?.kind === 'prefix' && first.prefix.kind === 'unc')) return NULL_DEVICE;
  const last = names.at(-1);
  if (!open && last !== undefined) {
    names[names.length - 1] = bare(last);
    if (!bare(last)) {
      names.pop();
      open = true;
    }
  }
  return `${held}\\${names.join('\\')}${open && names.length ? '\\' : ''}`;
}

/** Characters no name may have. A stream's name may have them. */
// oxlint-disable-next-line no-control-regex -- Windows refuses the control characters too.
const odd = (name: string): boolean => /[<>"|?*\x00-\x1f]/.test(name.split(':', 1)[0] ?? '');
/** The long names a folder also answers to on the way to what is inside it. */
const FOLDER = /^(?!\.\.?:)([^:]+)(:\$I30|:(\$I30)?:\$(INDEX_ALLOCATION|BITMAP))$/i;
/** A name as Windows reads it: a single dot is dropped inside a path, every dot and space at its end. */
const asRead = (name: string, last: boolean): string => (last ? bare(name) : name.endsWith('.') && !name.endsWith('..') ? name.slice(0, -1) : name);
/** The kinds of stream Windows knows, and those an ordinary file simply lacks. Any other name after two `:` is refused. */
const LACKED: readonly string[] = ['$DATA', '$ATTRIBUTE_LIST', '$REPARSE_POINT', '$EA', '$LOGGED_UTILITY_STREAM'];
const STREAMS: readonly string[] = [
  ...LACKED, '$INDEX_ALLOCATION', '$STANDARD_INFORMATION', '$FILE_NAME', '$OBJECT_ID', '$SECURITY_DESCRIPTOR', '$VOLUME_NAME', '$VOLUME_INFORMATION',
  '$INDEX_ROOT', '$BITMAP', '$EA_INFORMATION',
];
/** `name:stream` and `name:stream:type`, at the end of a path only, but for the long names of a folder. */
const badStream = (name: string, last: boolean): boolean => {
  if (!name.includes(':')) return false;
  if (!last) return !FOLDER.test(name.replace(/^\.\.?:/, 'x:'));
  const [file, stream, type, ...more] = name.split(':');
  return file === '' || more.length > 0 || (type === undefined ? !stream : !STREAMS.includes(type.toUpperCase()));
};
/** Whether Windows refuses these names without looking: one `:` anywhere makes it read them all first. */
const refused = (names: readonly string[]): boolean =>
  names.some((name) => name.includes(':')) && names.some((name, i) => odd(name) || badStream(name, i === names.length - 1));

/** Whether Windows would call this path missing rather than impossible, once the disk has nothing there. */
function reallyMissing(full: string): boolean {
  if (!WINDOWS) return true;
  const list = parts(full);
  const names = list.filter((part) => part.kind === 'name').map((part) => part.text);
  if (refused(names)) return false;
  const seen = (count: number, name: string[] = []): string => {
    const below = [...names.slice(0, count), ...name];
    const root = `${list[0]?.text ?? ''}\\`;
    return below.length ? literally(root + below.join('\\')) : (drive(root) ?? root);
  };
  const end = names.length - 1;
  const at = names.findIndex((name, i) => {
    const own = name.split(':', 1)[0] ?? '';
    // A folder's own dots have no streams, and the length of a name only counts at the end of a path.
    return odd(name) || (own !== name && (own === '..' || (own === '.' && i === end))) || (i === end && own.length > 255);
  });
  // An impossible name is only noticed once the folder before it is found.
  if (at >= 0) return !statSync(seen(at), { throwIfNoEntry: false })?.isDirectory();
  const last = names.at(-1) ?? '';
  const [file = '', stream = '', type = '$DATA'] = last.split(':');
  if (file === last) return true;
  // A link has no streams, and what is there has no other kind of stream.
  const place = seen(names.length - 1, [file]);
  const link = lstatSync(place, { throwIfNoEntry: false })?.isSymbolicLink();
  const there = statSync(place, { throwIfNoEntry: false });
  if (!there) return true;
  // A stream is no folder, though Windows says so of a file's own text only.
  if (full.endsWith('\\')) return there.isDirectory() && stream === '' && type.toUpperCase() === '$DATA';
  return !link && (LACKED.includes(type.toUpperCase()) || (['', '$I30'].includes(stream.toUpperCase()) && type.toUpperCase() === '$BITMAP'));
}

/** `X:\`, which Node opens by no other name: of `\\?\X:\` it drops the last `\`, and what is left is the drive itself. */
const drive = (verbatim: string): string | null => /^\\\\\?\\([a-z]:\\)\\*$/i.exec(verbatim)?.[1] ?? null;
/** `\\.\X:\...` and `//?/X:/...`: folded as any path is, though `..` may even take the drive away. Other devices stay as they are. */
function device(path: string): string | Trouble {
  const names: string[] = [];
  const segments = path.slice(4).split(/[\\/]/);
  let open = segments.at(-1) === '';
  segments.forEach((segment, i) => {
    if (segment === '' || segment === '.') return;
    if (segment === '..') names.pop();
    else names.push(i < segments.length - 1 && segment.endsWith('.') && !segment.endsWith('..') ? segment.slice(0, -1) : segment);
  });
  if (!open && names.length) {
    names.push(bare(names.pop() ?? ''));
    if (names.at(-1) === '') open = names.pop() === '';
  }
  if (!names.length) return 'failed';
  if (path[2] === '.' && names.length === 1 && NUL.test(names[0] ?? '')) return NULL_DEVICE;
  if (/^[a-z]:$/i.test(names[0] ?? '')) return `\\\\?\\${names.join('\\')}${open ? '\\' : ''}`;
  return /^[a-z]:$/i.test(segments[0] ?? '') ? 'missing' : path;
}
/** What Windows says of a `\\?\` path with `/`, `.` or `..` in it: they are names there, and Node would fold them. */
function unfolded(verbatim: string): Trouble | null {
  const names = verbatim.slice(4).split('\\');
  const at = names.findIndex((name, i) => name === '.' || name === '..' || name.includes('/') || (name === '' && i > 1 && names.slice(i).some(Boolean)));
  if (at < 0) return null;
  if (at === 0 || (names[at] === '.' && at < names.length - 1)) return 'missing';
  const before = `\\\\?\\${names.slice(0, at).join('\\')}\\`;
  return isDirectory(drive(before) ?? before) ? 'failed' : 'missing';
}
const isDirectory = (full: string): boolean => {
  try {
    return statSync(full).isDirectory();
  } catch {
    return false;
  }
};
const opens = (full: string): boolean => {
  try {
    return statSync(full, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
};
/** The full path of the folder this one names something in. */
function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'), /^[a-z]:/i.test(path) ? 1 : -1);
  return fullPath(`${path.slice(0, cut + 1)}.`);
}
/** The path as Windows opens it, or why it opens nothing. */
function opened(path: string): Asked<string> {
  if (path === '') return no('missing');
  if (path.includes('\0')) return no('failed');
  const written = WINDOWS && !isVerbatim(path) && /^[\\/]{2}[?.][\\/]/.test(path) ? device(path) : fullPath(path);
  if (written === 'missing' || written === 'failed') return no(written);
  const odd = WINDOWS && isVerbatim(written) ? unfolded(written) : null;
  if (odd) return no(odd);
  const full = drive(written) ?? written;
  // Windows opens the null device but has no path for it, and only looks for it in a folder that is there.
  if (full === NULL_DEVICE) return no(nulByFolder(path) && !opens(folderOf(path)) ? 'missing' : 'failed');
  // A longer path than this exists nowhere.
  return full.length > MAX_PATH ? no('failed') : { ok: true, value: full };
}
function trouble(full: string, error: unknown): { ok: false; why: Trouble } {
  const code = (error as NodeJS.ErrnoException).code;
  // A share or a host that does not answer is "not found" in Rust, and has no name in Node.
  const share = WINDOWS && code === 'UNKNOWN' && /^\\\\(?![?.]\\(?!UNC\\))/i.test(full.replaceAll('/', '\\'));
  try {
    return no(((code === 'ENOENT' || /::\$DATA\\$/i.test(full)) && reallyMissing(full)) || share ? 'missing' : 'failed');
  } catch {
    return no('failed');
  }
}
function ask<T>(path: string, call: (full: string) => T): Asked<T> {
  const full = opened(path);
  if (!full.ok) return full;
  try {
    return { ok: true, value: call(full.value) };
  } catch (error) {
    return trouble(full.value, error);
  }
}

/** A file named as a folder (`a.txt\`) opens nothing. */
const asFolder = (full: string): boolean => WINDOWS && full.endsWith('\\') && full.length > 3;
const verbatim = (real: string): string =>
  !WINDOWS || isVerbatim(real) ? real : real.startsWith('\\\\') ? `\\\\?\\UNC\\${real.slice(2)}` : `\\\\?\\${real}`;

/** `fs::canonicalize`: links followed, the names as the disk has them, in the `\\?\` form on Windows. */
export function canonicalize(path: string): Asked<string> {
  return ask(path, (full) => {
    const real = realpathSync.native(full);
    if (asFolder(full) && !statSync(full).isDirectory()) throw new Error('not a folder');
    return verbatim(real);
  });
}
/** The same without holding the main loop: a network folder may take seconds to answer. */
export async function canonicalizeLater(path: string): Promise<Asked<string>> {
  const full = opened(path);
  if (!full.ok) return full;
  try {
    const real = await realpath(full.value);
    if (asFolder(full.value) && !(await stat(full.value)).isDirectory()) return no('failed');
    return { ok: true, value: verbatim(real) };
  } catch (error) {
    return trouble(full.value, error);
  }
}
/** The real path, or null whatever the reason. */
export const realOf = (path: string): string | null => {
  const found = canonicalize(path);
  return found.ok ? found.value : null;
};
/** The real path, or the path as it is written. */
export const realOr = (path: string): string => realOf(path) ?? path;

/** `fs::symlink_metadata`. A junction counts as a link. */
export const linkStat = (path: string): Asked<Stats> => ask(path, (full) => lstatSync(full));
/** Where a link leads as it is written, or null for what is no link. */
export function linkTarget(path: string): Asked<string | null> {
  return ask(path, (full) => {
    const own = lstatSync(full);
    if (own.isSymbolicLink()) return readlinkSync(full);
    // Node takes a mounted volume, and any link it cannot read, for a plain folder or file.
    const there = statSync(full);
    if (own.ino !== there.ino || own.dev !== there.dev) throw new Error('a link nobody can read');
    return null;
  });
}
const followed = (path: string): Stats | null => {
  const found = ask(path, (full) => {
    const there = statSync(full);
    if (asFolder(full) && !there.isDirectory()) throw new Error('not a folder');
    return there;
  });
  return found.ok ? found.value : null;
};
export const isFile = (path: string): boolean => followed(path)?.isFile() ?? false;
export const isDir = (path: string): boolean => followed(path)?.isDirectory() ?? false;
export const exists = (path: string): boolean => followed(path) !== null;
/** A full path taken letter by letter: the dots and spaces at its end count. */
export const literally = (full: string): string => {
  if (!WINDOWS || isVerbatim(full)) return full;
  return verbatim(full.replaceAll('/', '\\'));
};
/** Whether nothing has this name, taken so. */
export function gone(full: string): boolean {
  try {
    return statSync(literally(full), { throwIfNoEntry: false }) === undefined;
  } catch {
    return false;
  }
}

/** How many of `names` under `base` the disk can say anything about: up to the first where nothing is. Below it nothing
 * exists either, so only a name Windows refuses without looking says more, and then the answer is null: the whole path is
 * impossible. Asking about every folder of a path an AI made long would hold the main loop for seconds. */
export function reached(base: string, names: readonly string[], nothingAt: (dir: string, name: string) => boolean = (dir, name) => gone(`${dir}\\${name}`)): number | null {
  const last = names.at(-1);
  if (WINDOWS && !isVerbatim(base) && last !== undefined && (NUL.test(last) || bare(last) === '')) {
    // The null device is there when its folder is, whatever that folder is called; a name of dots and spaces is no name.
    const upTo = reached(base, names.slice(0, -1), nothingAt);
    return upTo === names.length - 1 ? names.length : upTo;
  }
  const read = isVerbatim(base) ? names : names.map((name, i) => asRead(name, i === names.length - 1));
  if (WINDOWS && refused(read)) return null;
  let dir = base;
  let first = 0;
  for (; first < read.length; first++) {
    const name = read[first] ?? '';
    const folder = first < read.length - 1 ? (FOLDER.exec(name)?.[1] ?? name) : name;
    if (nothingAt(dir, folder)) break;
    dir += `\\${folder}`;
  }
  return Math.min(first + 1, names.length);
}
