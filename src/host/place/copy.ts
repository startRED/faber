// Copies Faber's folders to a new place while no engine runs. Nothing in the old place is ever changed. A link is made again,
// never followed; `settle` puts it all on the disk before the place file names it.
import { dirname, join, relative, resolve } from 'node:path';
import { retryBusy } from '../../lib/files.ts';
import { inPlace } from '../../lib/place.ts';
import { plainFs } from '../../lib/plain_fs.ts';
import { privateDir } from '../../native/index.ts';
import { windowsSays } from './windows.ts';

const { chmod, copyFile, lstat, mkdir, open, readdir, readlink, rm, stat, symlink, writeFile } = plainFs.promises;

/** A folder that goes to another. */
export interface Part {
  from: string;
  to: string;
  /** Names right below it that are left out. */
  skip?: ReadonlySet<string>;
}
export type Maps = readonly (readonly [from: string, to: string])[];
export interface Size { files: number; bytes: number }

/** Chromium makes these again; the last three belong to a running one. */
export const CACHES: ReadonlySet<string> = new Set([
  'Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'GrShaderCache', 'ShaderCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
  'Shared Dictionary', 'Crashpad', 'lockfile', 'DevToolsActivePort',
]);
/** How many files are read or written at once: an antivirus looks at each, and it does so side by side. */
const AT_ONCE = 16;

/** Tries of a busy file, 7 seconds in all: what Faber started ends a moment after it. */
export const ENDING = 24;

/** What a path is called at the new place; undefined when it is in none of the folders. */
export const mapped = (path: string, maps: Maps): string | undefined => {
  const map = maps.find(([from]) => inPlace(path, from));
  return map && resolve(join(map[1], path.slice(map[0].length)));
};

/** Runs work for up to `AT_ONCE` things side by side; the first error ends it. `over` waits for the last ones. */
export function crowd(): { run(work: () => Promise<void>): Promise<void>; over(): Promise<void> } {
  const under = new Set<Promise<void>>();
  let failed: { error: unknown } | undefined;
  const run = async (work: () => Promise<void>): Promise<void> => {
    while (under.size >= AT_ONCE) await Promise.race(under);
    if (failed) throw failed.error;
    const one: Promise<void> = work().catch((error: unknown) => void (failed ??= { error })).finally(() => under.delete(one));
    under.add(one);
  };
  return { run, over: async () => {
    await Promise.all(under);
    if (failed) throw failed.error;
  } };
}
/** Walks a tree without following a link. */
async function walk(part: Part, each: (from: string, to: string, kind: 'file' | 'link') => Promise<void>, folder: (to: string) => Promise<void>): Promise<void> {
  const { run, over } = crowd();
  const waiting: [string, string, boolean][] = [[part.from, part.to, true]];
  try {
    for (let next = waiting.pop(); next; next = waiting.pop()) {
      const [from, to, top] = next;
      await folder(to);
      for (const entry of await readdir(from, { withFileTypes: true })) {
        if (top && part.skip?.has(entry.name)) continue;
        const [source, target] = [join(from, entry.name), join(to, entry.name)];
        if (entry.isDirectory()) waiting.push([source, target, false]);
        else if (entry.isSymbolicLink()) await run(() => each(source, target, 'link'));
        else if (entry.isFile()) await run(() => each(source, target, 'file'));
      }
    }
  } catch (error) {
    await over();
    throw error;
  }
  await over();
}
export const isThere = (path: string): Promise<boolean> => lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
  throw error;
});

/** What the parts hold. `room` is what they take of a disk with the usual 4 KB pieces. */
export async function sizeOf(parts: readonly Part[], signal?: AbortSignal): Promise<Size & { room: number }> {
  const size = { files: 0, bytes: 0, room: 0 };
  for (const part of parts) {
    if (!(await isThere(part.from))) continue;
    await walk(part, async (from, _to, kind) => {
      signal?.throwIfAborted();
      size.files++;
      if (kind === 'link') return;
      const bytes = await lstat(from).then((own) => own.size, (error: NodeJS.ErrnoException) => {
        // The person may be using Faber while it measures.
        if (error.code === 'ENOENT') return 0;
        throw error;
      });
      size.bytes += bytes;
      size.room += Math.ceil(bytes / 4096) * 4096 + 1024;
    }, async () => {});
  }
  return size;
}

/** Flushes a file just written. Windows flushes only what was opened for writing, so a read-only one is opened to it for a moment. */
async function flush(path: string): Promise<void> {
  const { mode } = await lstat(path);
  const closed = (mode & 0o200) === 0;
  if (closed) await chmod(path, 0o666);
  const file = await retryBusy(() => open(path, 'r+'));
  try {
    await file.sync();
  } finally {
    await file.close();
  }
  if (closed) await chmod(path, 0o444);
}
/** The same link at the new place; one that led inside Faber leads to where that is now. */
async function copyLink(from: string, to: string, maps: Maps): Promise<void> {
  const said = await readlink(from);
  const old = resolve(dirname(from), said);
  const target = mapped(old, maps) ?? old;
  const folder = await stat(from).then((own) => own.isDirectory(), () => true);
  try {
    await symlink(target, to, folder ? 'junction' : 'file');
  } catch (error) {
    // Windows lets only some people make links to files. The file itself serves whoever reads it.
    if (folder || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    await copyFile(from, to);
  }
}

/** Folders with too many files to flush one by one: each takes a trip to the disk, 25 times what the copy takes. */
const MANY = ['child-transcripts', 'copies', 'tools', 'search-words'];
/** Windows writes what waits in memory within a few seconds. */
const WRITTEN_MS = 10_000;
/** What every running PC has waiting. */
const LITTLE = 64_000_000;
/** The bytes of files that wait in memory to be written; none known where Windows does not say. */
async function waiting(): Promise<number> {
  const said = await windowsSays('WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_PerfRawData_PerfOS_Cache).DirtyPages'], 20_000).catch(() => '');
  return (Number(said.trim()) || 0) * 4096;
}
/**
 * Puts a finished copy on the disk, so that a power cut after it leaves it whole: the records one by one; the folders of `MANY`
 * by waiting until Windows wrote them, and then a flush, which empties the disk's own memory too.
 */
export async function settle(data: string, others: readonly string[], { signal, step, wait = WRITTEN_MS }: { signal?: AbortSignal; step?: () => void; wait?: number }): Promise<void> {
  const parts: Part[] = [{ from: data, to: data, skip: new Set(MANY) }, ...others.map((from) => ({ from, to: from }))];
  for (const part of parts) {
    if (!(await isThere(part.from))) continue;
    await walk(part, async (path, _to, kind) => {
      signal?.throwIfAborted();
      if (kind === 'file') await flush(path);
      step?.();
    }, async () => {});
  }
  // Also on a slow disk with much still in memory: until Windows says that little is left to write.
  for (let tries = 12; ; tries--) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    signal?.throwIfAborted();
    if (wait === 0 || tries === 0 || (await waiting()) < LITTLE) break;
  }
  const last = join(data, `.settled-${process.pid}`);
  await writeFile(last, '', { flush: true });
  await rm(last);
}

export class CopyError extends Error {
  readonly path: string;
  readonly code: string | undefined;
  constructor(path: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.path = path;
    this.code = (cause as { code?: string } | null)?.code;
  }
}
export interface CopyParts {
  parts: readonly Part[];
  maps: Maps;
  signal: AbortSignal;
  /** After each file, with what it took. */
  done: (bytes: number) => void;
}
export async function copyParts({ parts, maps, signal, done }: CopyParts): Promise<void> {
  for (const part of parts) {
    if (!(await isThere(part.from))) continue;
    await walk(part, async (from, to, kind) => {
      signal.throwIfAborted();
      try {
        if (kind === 'link') {
          await copyLink(from, to, maps);
          return done(0);
        }
        const own = await lstat(from);
        await retryBusy(() => copyFile(from, to, plainFs.constants.COPYFILE_EXCL), { waits: ENDING });
        const made = await lstat(to);
        if (made.size !== own.size) throw new Error('the copy has another length');
        done(own.size);
      } catch (error) {
        // A name that went away meanwhile was a temporary one of the program that ended.
        if (!signal.aborted && !(await isThere(from).catch(() => true))) return done(0);
        throw signal.aborted ? error : new CopyError(from, error);
      }
    }, async (to) => {
      signal.throwIfAborted();
      // The history of files is for this person alone wherever it lies, and is refused in a folder that is not.
      if (/^rewind(?:[\\/]|$)/.test(relative(part.to, to))) await privateDir(to);
      else await mkdir(to, { recursive: true });
    });
  }
}
