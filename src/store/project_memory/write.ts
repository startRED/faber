// How a note is replaced: the new words go to a file beside it, the old ones are checked once more while nobody can write
// them, and one move puts the new file under the name. A crash at any point leaves the old words or the new ones.
import { randomUUID } from 'node:crypto';
import { codeOf, missing } from '../../lib/files.ts';
import { revision } from '../../lib/ids.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import type { MemoryDirectory } from '../../native/index.ts';
import { Fail } from '../../shared/failure.ts';
import { CHANGED, MAX_BYTES, Project, READ, READ_ONLY, REFUSED, WRITE, orFail, readUpTo, refused } from './folder.ts';

const mutex = keyedMutex();
/** One writer at a time for the notes and `rules.md`. */
export const writing = <T>(work: () => Promise<T>): Promise<T> => mutex.run('notes', work);

/** The points of a replacement, for the tests that look at the disk there. */
export type Stage = 'created' | 'prepared' | 'checked' | 'installed';

/** Puts `bytes` under `name` while it still holds the words of `expected`; CHANGED when it does not. */
export const replaceNote = async (dir: MemoryDirectory, name: string, bytes: Uint8Array, expected: string, at: (stage: Stage) => void = () => {}): Promise<void> => {
  using file = await orFail(WRITE, dir.file(`.faber-memory-${randomUUID()}.tmp`, true));
  try {
    at('created');
    await file.write(0, bytes);
    await file.sync();
    at('prepared');
    // Held until the new file has the name: Windows keeps every writer out of the old one meanwhile.
    using old = await orFail(CHANGED, dir.replacementFile(name));
    const same = async (): Promise<boolean> => !(await old.metadata()).readOnly && revision(await readUpTo(old, MAX_BYTES)) === expected;
    if (!(await orFail(CHANGED, same()))) throw new Fail(CHANGED);
    at('checked');
    await dir.replace(file, name);
  } catch (e) {
    await dir.discard(file).catch(() => {});
    if (e instanceof Fail) throw e;
    throw new Fail(codeOf(e) === 'AlreadyExists' ? CHANGED : WRITE);
  }
  at('installed');
};

/** The answer; undefined when there is no such file or folder, and REFUSED for any other failure. */
export const orMissing = async <T>(work: Promise<T>): Promise<T | undefined> => {
  try {
    return await work;
  } catch (e) {
    if (missing(e)) return undefined;
    throw refused();
  }
};
/** A folder inside this one, made when it is not there. A link in its place is refused. */
export const childFolder = async (dir: MemoryDirectory, name: string): Promise<MemoryDirectory> =>
  (await orMissing(dir.under(name))) ?? (await orFail(REFUSED, dir.createUnder(name)));

/** Rewrites `.faber/<name>`, made when it is not there, with what `update` answers for its bytes. Says whether it wrote. */
export const updateFaberFile = (project: string, name: string, update: (bytes: Buffer) => Uint8Array): Promise<boolean> =>
  writing(async () => {
    using held = await Project.open(project);
    using dir = await childFolder(held.dir, '.faber');
    const current = await (async () => {
      using file = (await orMissing(dir.file(name, false))) ?? (await orFail(REFUSED, dir.file(name, true)));
      if ((await orFail(READ, file.metadata())).readOnly) throw new Fail(READ_ONLY);
      return await orFail(READ, readUpTo(file, MAX_BYTES));
    })();
    if (current.length > MAX_BYTES) throw refused();
    const next = update(current);
    if (next.length > MAX_BYTES) throw refused();
    if (current.equals(next)) return false;
    try {
      await replaceNote(dir, name, next, revision(current));
    } catch {
      throw new Fail(WRITE);
    }
    return true;
  });
/** Writes `.faber/<name>` when its bytes differ; a link in place of the file or its folder is refused, never followed. */
export const writeFaberFile = (project: string, name: string, bytes: Uint8Array): Promise<boolean> => updateFaberFile(project, name, () => bytes);
