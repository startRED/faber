// `@` in the composer (parity T4): the files and folders of a conversation's working folder that match what the person typed.
// In a git repository git lists them, so what it ignores stays out; elsewhere a walk leaves out `.git` and the usual build
// folders. No shell runs, and the list stays small.
import { lstat, opendir, stat } from 'node:fs/promises';
import { setImmediate as breathe } from 'node:timers/promises';
import type { Mention } from '../shared/projects.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import { byteLength, trim, withoutLast } from '../lib/text.ts';
import { ancestors, join } from '../store/permissions/path.ts';
import { GitError, invocation, type Executor } from './project/git.ts';

/** The most matches one query returns. */
export const LIMIT = 50;
/** A folder that is not a repository is walked up to this many entries, so one query stays quick. */
const MOST_ENTRIES = 20_000;
/** Names matched before other work of the engine gets its turn. */
const AT_ONCE = 5_000;
/** Folders a walk never enters: dependencies and build output, which git usually ignores too. */
const SKIP: ReadonlySet<string> = new Set(['.git', 'node_modules', 'target', 'dist', 'build', 'out', 'vendor', 'coverage', '__pycache__', '.faber']);

/** A path that stays inside the folder and that the composer can write back: relative, no `..`, no drive, no backslash (git
 * never writes one on Windows; elsewhere it is part of a name that a reader could take for a separator) and no double quote
 * (which ends a quoted path in the message). */
const inside = (path: string): boolean => path !== '' && !path.startsWith('/') && !/[\\:"]/.test(path) && !path.split('/').includes('..');

/** What git knows of the folder, tracked or new, without what it ignores; null outside a repository. */
async function listed(git: Executor, root: string): Promise<string[] | null> {
  try {
    const out = await git.execute(invocation(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']));
    return out.success ? out.stdout.toString().split('\0').filter(inside) : null;
  } catch (e) {
    if (e instanceof GitError) return null;
    throw e;
  }
}

const inRepository = async (root: string): Promise<boolean> => {
  for (const dir of ancestors(root)) if (await stat(join(dir, '.git')).then(() => true, () => false)) return true;
  return false;
};

/** The files and folders (ending with `/`) under `root`, never following a link. */
async function walked(root: string): Promise<string[]> {
  const found: string[] = [];
  const folders = [''];
  let seen = 0;
  for (let dir = folders.pop(); dir !== undefined; dir = folders.pop()) {
    try {
      for await (const entry of await opendir(join(root, dir), { bufferSize: 256 })) {
        if (++seen > MOST_ENTRIES) return found;
        if (!inside(entry.name)) continue;
        const path = `${dir}${entry.name}`;
        if (entry.isDirectory() && !SKIP.has(entry.name)) {
          folders.push(`${path}/`);
          found.push(`${path}/`);
        } else if (entry.isFile()) found.push(path);
      }
    } catch {
      // A folder that cannot be read has nothing to offer.
    }
  }
  return found;
}

/** The entries and the folders they sit in, once each. */
function* entries(files: readonly string[]): Generator<string> {
  const folders = new Set<string>();
  for (const file of files) {
    for (let at = file.lastIndexOf('/'); at >= 0; at = file.lastIndexOf('/', at - 1)) {
      const folder = file.slice(0, at + 1);
      // The folders above one already known are known too.
      if (folders.has(folder)) break;
      folders.add(folder);
      yield folder;
      if (at === 0) break;
    }
    if (!file.endsWith('/')) yield file;
  }
}

/** The matches on the whole path, without case. A name that starts with the query comes first, then a name that holds it,
 * then a path that holds it; in each, what is hidden (a dot starts its name or a folder over it) after the rest, and shorter
 * paths before longer ones. Only the part of the order that is read is sorted. */
export async function* rank(files: readonly string[], query: string): AsyncGenerator<Mention> {
  const wanted = trim(query).replaceAll('\\', '/').toLowerCase();
  const groups: Map<number, string[]>[] = Array.from({ length: 6 }, () => new Map());
  let done = 0;
  for (const entry of entries(files)) {
    if (++done % AT_ONCE === 0) await breathe();
    const path = entry.toLowerCase();
    if (!path.includes(wanted)) continue;
    const name = withoutLast(path, '/').split('/').at(-1) ?? '';
    const group = groups[(name.startsWith(wanted) ? 0 : name.includes(wanted) ? 2 : 4) + (/(^|\/)\./.test(path) ? 1 : 0)];
    const length = byteLength(entry);
    const same = group?.get(length);
    if (same) same.push(entry);
    else group?.set(length, [entry]);
  }
  for (const group of groups) {
    for (const [, same] of [...group].sort(([a], [b]) => a - b)) {
      for (const path of same.sort(byteOrder)) yield { path, dir: path.endsWith('/') };
    }
  }
}

/** Whether the entry is there now and reached through no link, which may lead out of the folder. */
async function there(root: string, { path, dir }: Mention): Promise<boolean> {
  const names = path.split('/').filter(Boolean);
  let at = root;
  for (const [i, name] of names.entries()) {
    at = join(at, name);
    // Every part before the last is a folder, and the last is what the entry says it is.
    const own = await lstat(at).catch(() => null);
    if (!own || own.isSymbolicLink() || own.isDirectory() !== (i + 1 < names.length || dir)) return false;
  }
  return true;
}

/** The entries of `root` that match `query`, the best first, at most `LIMIT`. */
export async function find(root: string, git: Executor | null, query: string): Promise<Mention[]> {
  let files = git && (await listed(git, root));
  if (!files) {
    // In a repository git could not list, a walk would offer what git ignores.
    if (await inRepository(root)) return [];
    files = await walked(root);
  }
  const found: Mention[] = [];
  for await (const mention of rank(files, query)) {
    if (await there(root, mention)) found.push(mention);
    if (found.length === LIMIT) break;
  }
  return found;
}
