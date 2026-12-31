// The log of one verify, on disk: what a check prints without its secrets (clean.ts), up to 64 MiB. A log that cannot be written leaves the run without
// one. It lives in `<folder>/.faber/verify/`, which ignores itself in git, and never in a place a link points to.
import { lstat, mkdir, open, readdir, realpath, unlink, type FileHandle } from 'node:fs/promises';
import { codeOf, missing } from '../../lib/files.ts';
import { join } from '../../store/permissions/path.ts';
import { pathWithin } from '../project/git.ts';

/** The most logs kept per folder, of each kind. */
export const KEPT_LOGS = 20;
/** The most one log holds: a check that prints without end fills no disk, and the pipes are still read to their end. */
export const MAX_LOG: number = 64 * 1024 * 1024;

export interface Log {
  /** Written in the order asked; the answer is the disk's own pace, which holds a check's pipes back. */
  write(bytes: Uint8Array): Promise<void>;
  line(text: string): Promise<void>;
  /** Ends the file and tells whether everything written reached it. */
  close(): Promise<boolean>;
}
export const noLog: Log = { write: async () => {}, line: async () => {}, close: async () => false };

/** Which of Faber's logs a file there is: a check's or a test run's the AI started itself (shorten.ts). Nothing else there is
 * removed, and each kind keeps its own last 20. */
export const logKind = (name: string): 'check' | 'run' | undefined => {
  const kind = /^[0-9]+-(fast|full|run)\.log$/.exec(name)?.[1];
  return kind === undefined ? undefined : kind === 'run' ? 'run' : 'check';
};

const linked = (path: string): Promise<boolean> => lstat(path).then((own) => own.isSymbolicLink(), () => false);

/** A new file, or `taken` when anything has the name. Node's `wx` alone would follow a link to nothing on Windows and make the
 * file it points to, so the name is looked at before, and again after in case one came between. */
async function createNew(path: string): Promise<FileHandle | 'taken'> {
  const there = await lstat(path).then(() => true, (e: unknown) => {
    if (missing(e)) return false;
    throw e;
  });
  if (there) return 'taken';
  const file = await open(path, 'wx').catch((e: unknown) => {
    if (codeOf(e) === 'EEXIST') return 'taken' as const;
    throw e;
  });
  if (file === 'taken' || !(await linked(path))) return file;
  await file.close();
  return 'taken';
}

/** The log folder checked and ready, with the oldest logs of `name`'s kind beyond the last 20 removed: the path `name` takes
 * there. None when `.faber` or `verify` is a link or resolves outside the folder: Faber never writes or removes a file
 * somewhere a repository pointed it to. */
async function room(folder: string, name: string): Promise<string | undefined> {
  const faber = join(folder, '.faber');
  const dir = join(faber, 'verify');
  const pointed = async (): Promise<boolean> => (await linked(faber)) || (await linked(dir));
  try {
    if (await pointed()) return undefined;
    await mkdir(dir, { recursive: true });
    if ((await pointed()) || !pathWithin(await realpath(dir), await realpath(folder))) return undefined;
  } catch {
    return undefined;
  }
  // Written once and never through a link: anything already under the name is left alone.
  const ignore = await createNew(join(dir, '.gitignore')).catch(() => 'taken' as const);
  if (ignore !== 'taken') await ignore.writeFile('*\n').catch(() => {}).finally(() => ignore.close());
  const kind = logKind(name);
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const logs = entries.filter((e) => e.isFile() && kind !== undefined && logKind(e.name) === kind).map((e) => e.name).sort();
  for (const old of logs.slice(0, Math.max(0, logs.length + 1 - KEPT_LOGS))) await unlink(join(dir, old)).catch(() => {});
  return join(dir, name);
}

/** Has git ignore Faber's folder in a project when a CLI wrote there before Faber did. */
export const keepOutOfGit = async (folder: string): Promise<void> => {
  if (await lstat(join(folder, '.faber/verify')).then((own) => own.isDirectory(), () => false)) await room(folder, '').catch(() => undefined);
};

function over(file: FileHandle, limit: number): Log {
  let left = limit;
  let whole = true;
  let last: Promise<void> = Promise.resolve();
  const put = async (bytes: Uint8Array): Promise<void> => {
    if (!whole) return;
    const take = Math.min(left, bytes.length);
    left -= take;
    try {
      await file.writeFile(bytes.subarray(0, take));
      if (take === bytes.length) return;
      // Full: one last line says so, and nothing more is written.
      whole = false;
      await file.writeFile('\n... the log stops here: it reached its 64 MiB.\n');
    } catch {
      whole = false;
    }
  };
  const write = (bytes: Uint8Array): Promise<void> => (last = last.then(() => put(bytes)));
  return {
    write,
    line: (text) => write(Buffer.from(`${text}\n`)),
    async close() {
      await last;
      await file.close().catch(() => (whole = false));
      return whole;
    },
  };
}

/** A new log and its place relative to the folder. A name already taken, by a link or by another writer's log, is left as it
 * is and answers `taken`; undefined when the folder can have no log. */
export async function createLog(folder: string, name: string, limit: number = MAX_LOG): Promise<{ log: Log; at: string } | 'taken' | undefined> {
  const path = await room(folder, name);
  if (path === undefined) return undefined;
  const file = await createNew(path).catch(() => undefined);
  return file === undefined || file === 'taken' ? file : { log: over(file, limit), at: `.faber/verify/${name}` };
}

/** Like `createLog`, but a plain file left under the same name is replaced, never written through. */
export async function openLog(folder: string, name: string, limit: number = MAX_LOG): Promise<{ log: Log; at?: string }> {
  let made = await createLog(folder, name, limit);
  if (made === 'taken') {
    const path = join(folder, `.faber/verify/${name}`);
    const plain = await lstat(path).then((own) => own.isFile(), () => false);
    if (plain && (await unlink(path).then(() => true, () => false))) made = await createLog(folder, name, limit);
  }
  return made === 'taken' || made === undefined ? { log: noLog } : made;
}
