// What changed in a folder: the files that differ from where its branch left its base, committed or not, plus the new ones
// git does not ignore, each with a hash of its content. Asked of git through the engine's own runner (fixed arguments, no
// shell, no hooks); there is no file watcher, so a verify asks git each time, and once more when its checks ended.
import { createHash } from 'node:crypto';
import { lstat, open, opendir, readdir, readFile, stat } from 'node:fs/promises';
import { trim } from '../../lib/text.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { join } from '../../store/permissions/path.ts';
import { ownLog } from '../changes/files.ts';
import { GitError, invocation, validOid, type Executor } from '../project/git.ts';
import type { RunJobs } from './clean.ts';

export { ownLog };

/** The changed files of a folder. */
export interface Changed {
  /** The commit the changes are counted from (the merge base with the base branch, or the head). */
  readonly base: string;
  /** Each changed path, relative to the repository's top with `/`, and the hash of its content: null when the file is gone or
   * was not hashed (too big, or too many files), which no early cutoff ever trusts. */
  readonly files: readonly (readonly [path: string, hash: string | null])[];
  /** What git ignores and still decides how a check ends: the `.env` files by size and time (never read), the installed
   * packages by the list their installer keeps. */
  readonly ignored?: readonly (readonly [name: string, mark: string])[];
}
/** Each file that differs and what tells one content of it from another: a hash, or its size and time. */
export type Marks = readonly (readonly [path: string, mark: string])[];
/** One look at a folder. */
export interface Seen {
  /** Undefined: what changed is not known, so every check runs and no pass is remembered. */
  readonly changed?: Changed | undefined;
  /** Compared with those of a later look (`moved`), whatever is known of the changes; undefined when nothing could be read. */
  readonly marks?: Marks | undefined;
}

/** The most files hashed and the largest one: past either, the file counts as changed with no hash. */
const MAX_HASHED = 2_000;
const MAX_BYTES = 16 * 1024 * 1024;
const BLOCK = 1024 * 1024;
/** The most files marked one by one. With more changed than that (a dependency folder nobody ignored) the changes count as not
 * known, and the sources are marked first. */
const MOST = 5_000;
/** The most entries read of a folder git knows nothing of. */
const MOST_ENTRIES = 20_000;
/** Dependencies and build output: marked last, and never entered in a folder outside git. */
const BUILT = new Set(['node_modules', 'target', 'dist', 'build', 'out', 'vendor', 'coverage', '__pycache__', 'venv']);
const built = (path: string): boolean => path.split('/').some((part) => BUILT.has(part));
/** Stands for every file past `MOST`, by their names. */
const REST = '*';

/** The hash of a file's content, when it is a file small enough to read. A block at a time, so no file holds the engine. */
async function hashOf(path: string): Promise<string | null> {
  try {
    const file = await open(path, 'r');
    try {
      const own = await file.stat();
      if (!own.isFile() || own.size > MAX_BYTES) return null;
      const digest = createHash('sha256');
      const block = Buffer.allocUnsafe(Math.min(own.size + 1, BLOCK));
      for (;;) {
        const { bytesRead } = await file.read(block, 0, block.length, null);
        if (bytesRead === 0) return digest.digest('hex');
        digest.update(block.subarray(0, bytesRead));
      }
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

/** Tells one state of a file from another without reading it. */
const markOf = async (path: string): Promise<string> => {
  const own = await stat(path, { bigint: true }).catch(() => undefined);
  return own === undefined ? 'gone' : own.isDirectory() ? 'folder' : `${own.size}:${own.mtimeNs}`;
};
/** The lists the package managers write once everything is installed. */
const INSTALLED = ['.package-lock.json', '.yarn-integrity', '.yarn-state.yml', '.pnpm/lock.yaml'];
/** Whether the packages of `folder` are there whole. An `npm ci` that was cut leaves a folder without any of those lists. One
 * that is a link belongs to another folder, and an install would empty that one: it counts as whole. */
export async function installed(folder: string): Promise<boolean> {
  const own = await lstat(join(folder, 'node_modules')).catch(() => undefined);
  if (!own?.isDirectory()) return own !== undefined;
  const lists = await Promise.all(INSTALLED.map((name) => stat(join(folder, `node_modules/${name}`)).then(() => true, () => false)));
  return lists.includes(true);
}
async function ignoredIn(folders: readonly string[]): Promise<[string, string][]> {
  const found: [string, string][] = [];
  for (const [n, folder] of folders.entries()) {
    const names = (await readdir(folder).catch(() => [])).filter((name) => name.startsWith('.env')).sort(byteOrder);
    for (const name of names) found.push([`${n}/${name}`, await markOf(join(folder, name))]);
    for (const name of INSTALLED) {
      const list = await readFile(join(folder, `node_modules/${name}`)).catch(() => undefined);
      if (list) found.push([`${n}/node_modules/${name}`, createHash('sha256').update(list).digest('hex')]);
    }
  }
  return found;
}
/** `.env` files as marks of their own: one that changes while a check runs is a file that check may have read. */
const envs = (ignored: readonly (readonly [string, string])[]): [string, string][] => ignored.filter(([name]) => !name.includes('/node_modules/')).map(([name, mark]) => [name, mark]);

/** A job of the worker: the names git listed, zero bytes between, with what tells the content of each. `folders`: where the
 * checks run and the repository's top. */
export async function changedFiles(top: string, lists: readonly Uint8Array[], folders: readonly string[]): Promise<{ files?: [string, string | null][]; ignored: [string, string][]; marks: Marks }> {
  const text = lists.map((list) => Buffer.from(list.buffer, list.byteOffset, list.length).toString()).join('\0');
  const names = [...new Set(text.split('\0'))].filter((path) => path !== '' && !ownLog(path)).sort(byteOrder);
  const ignored = await ignoredIn([...new Set(folders)]);
  const few = names.length <= MOST;
  const listed = few ? names : [...names.filter((path) => !built(path)), ...names.filter(built)].slice(0, MOST);
  const files: [string, string | null][] = [];
  const marks: [string, string][] = [];
  for (const [n, name] of listed.entries()) {
    const hash = few && n < MAX_HASHED ? await hashOf(join(top, name)) : null;
    files.push([name, hash]);
    marks.push([name, hash ?? (await markOf(join(top, name)))]);
  }
  if (!few) marks.push([REST, createHash('sha256').update(names.join('\0')).digest('hex')]);
  return { ...(few && { files }), ignored, marks: [...marks, ...envs(ignored)] };
}

/** A job of the worker: the files of a folder git knows nothing of. No link is followed. */
export async function folderFiles(root: string): Promise<Marks> {
  const marks: [string, string][] = [];
  const folders = [''];
  let seen = 0;
  for (let dir = folders.pop(); dir !== undefined; dir = folders.pop()) {
    const entries = await opendir(join(root, dir), { bufferSize: 256 }).catch(() => undefined);
    if (!entries) continue;
    for await (const entry of entries) {
      if (++seen > MOST_ENTRIES || marks.length >= MOST) return marks;
      const path = `${dir}${entry.name}`;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !BUILT.has(entry.name)) folders.push(`${path}/`);
      } else if (entry.isFile() && !OUTPUT.test(path)) marks.push([path, await markOf(join(root, path))]);
    }
  }
  return [...marks, ...envs(await ignoredIn([root]))];
}

/** What a check writes at each run (reports, logs, caches, a test's database): its own output, not the work. */
const OUTPUT = /(?:^|\/)(?:[^/]*(?:report|junit|coverage|lcov|test-?results?)[^/]*\.(?:xml|json|html|txt|info|md)|[^/]*\.(?:log|tsbuildinfo|tmp|lcov|pyc|class|(?:db|sqlite3?)(?:-(?:wal|shm|journal))?))$/i;
/** The paths whose content differs between two looks, without what a check writes itself. */
export function moved(before: Marks | undefined, after: Marks | undefined): string[] {
  if (!before || !after) return [];
  const old = new Map(before);
  const out: string[] = [];
  for (const [path, mark] of after) {
    if (old.get(path) !== mark) out.push(path);
    old.delete(path);
  }
  return [...out, ...old.keys()].filter((path) => !built(path) && !OUTPUT.test(path));
}

/**
 * One look at `folder`. Its changes are counted from its merge base with `base` (the person's branch a copy came from), or else
 * with `origin/HEAD`, its upstream, `main` or `master`. They are not known (so every check runs) when the folder is not in a
 * git repository with a commit, or when no base tells what its commits changed; its marks still are.
 */
export async function look(git: Executor | null, folder: string, base?: string, jobs?: RunJobs): Promise<Seen> {
  const ask = async (cwd: string, ...args: string[]): Promise<Buffer | null> => {
    try {
      const { success, stdout } = (await git?.execute(invocation(cwd, args))) ?? { success: false, stdout: null };
      return success ? stdout : null;
    } catch (e) {
      if (e instanceof GitError) return null;
      throw e;
    }
  };
  const line = async (...args: string[]): Promise<string> => trim((await ask(folder, ...args))?.toString() ?? '');
  const top = await line('rev-parse', '--show-toplevel');
  const head = top === '' ? '' : await line('rev-parse', '--verify', '--quiet', 'HEAD^{commit}');
  if (!validOid(head)) return { marks: await (jobs ? jobs.run('folderFiles', folder) : folderFiles(folder)) };
  const others = ['refs/remotes/origin/HEAD', '@{upstream}', 'refs/heads/main', 'refs/heads/master'];
  let from: string | undefined;
  for (const candidate of base === undefined ? others : [base, ...others]) {
    const found = await line('merge-base', 'HEAD', candidate);
    if (!validOid(found)) continue;
    // Without the branch a copy came from, a base that is HEAD itself (work committed on `main`, no remote) says nothing of
    // what the commits changed: nothing is known, so every check runs and nothing is cut off.
    if (found !== head || candidate === base) from = found;
    break;
  }
  const diff = await ask(folder, 'diff', '--name-only', '-z', '--no-renames', from ?? head, '--');
  // From the top: git lists only what is new under the folder it is asked in, and a check may read a file beside it.
  const fresh = await ask(top, 'ls-files', '--others', '--exclude-standard', '-z', '--full-name');
  // Half a list would let a check that reads the missing files count as unchanged.
  if (diff === null || fresh === null) return {};
  const job = [top, [diff, fresh], [folder, top]] as const;
  const { files, ignored, marks } = await (jobs ? jobs.run('changedFiles', ...job) : changedFiles(...job));
  return { marks, ...(from !== undefined && files && { changed: { base: from, files, ignored } }) };
}

/** The changed files alone, when they are known. */
export const changed = async (git: Executor, folder: string, base?: string, jobs?: RunJobs): Promise<Changed | undefined> => (await look(git, folder, base, jobs)).changed;
