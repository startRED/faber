// What changed in a folder: the files that differ from where its branch left its base, committed or not, plus the new ones
// git does not ignore, each with a hash of its content. Asked of git through the engine's own runner (fixed arguments, no
// shell, no hooks); there is no file watcher, so a verify asks git each time.
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { trim } from '../../lib/text.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { join } from '../../store/permissions/path.ts';
import { ownLog } from '../changes/files.ts';
import { GitError, invocation, validOid, type Executor } from '../project/git.ts';

export { ownLog };

/** The changed files of a folder. */
export interface Changed {
  /** The commit the changes are counted from (the merge base with the base branch, or the head). */
  readonly base: string;
  /** Each changed path, relative to the repository's top with `/`, and the hash of its content: null when the file is gone or
   * was not hashed (too big, or too many files), which no early cutoff ever trusts. */
  readonly files: readonly (readonly [path: string, hash: string | null])[];
}

/** The most files hashed and the largest one: past either, the file counts as changed with no hash. */
const MAX_HASHED = 2_000;
const MAX_BYTES = 16 * 1024 * 1024;
const BLOCK = 1024 * 1024;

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

/**
 * The changed files of `folder`, counted from its merge base with `base` (the person's branch a copy came from), or else with
 * `origin/HEAD`, its upstream, `main` or `master`. Undefined (nothing is known, so every check runs) when the folder is not in
 * a git repository with a commit, or when no base tells what its commits changed.
 */
export async function changed(git: Executor, folder: string, base?: string): Promise<Changed | undefined> {
  const ask = async (...args: string[]): Promise<Buffer | null> => {
    try {
      const { success, stdout } = await git.execute(invocation(folder, args));
      return success ? stdout : null;
    } catch (e) {
      if (e instanceof GitError) return null;
      throw e;
    }
  };
  const line = async (...args: string[]): Promise<string> => trim((await ask(...args))?.toString() ?? '');
  const top = await line('rev-parse', '--show-toplevel');
  const head = await line('rev-parse', '--verify', '--quiet', 'HEAD^{commit}');
  if (top === '' || !validOid(head)) return undefined;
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
  if (from === undefined) return undefined;
  const diff = await ask('diff', '--name-only', '-z', '--no-renames', from, '--');
  const fresh = await ask('ls-files', '--others', '--exclude-standard', '-z', '--full-name');
  // Half a list would let a check that reads the missing files count as unchanged.
  if (diff === null || fresh === null) return undefined;
  // A list cut into names by its zero bytes.
  const names = [diff, fresh].flatMap((list) => list.toString().split('\0')).filter((path) => path !== '' && !ownLog(path));
  const files: [string, string | null][] = [];
  for (const name of [...new Set(names)].sort(byteOrder)) files.push([name, files.length < MAX_HASHED ? await hashOf(join(top, name)) : null]);
  return { base: from, files };
}
