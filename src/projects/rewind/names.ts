// The names of a project's files, as git lists them. Git only names files: their bytes never come through it, and nothing it
// is asked here writes an index or a reference.
import { Fail } from '../../shared/failure.ts';
import { type Executor, invocation, nativePath } from '../project/git.ts';

export const LISTING_LIMIT: number = 4 * 1024 * 1024;
export interface Asked {
  readonly root: string;
  /** The history's own repository, which lists the files of a folder that is none. */
  readonly gitDir: string;
  /** The names the project ignores instead of those it has. */
  readonly ignored: boolean;
}
/** Up to `LISTING_LIMIT` and one byte, which tells that not all fitted. `withinMs`: how long it may take. */
export type Names = (asked: Asked, withinMs: number) => Promise<Uint8Array>;

export const gitNames = (git: Executor): Names => async ({ root, gitDir, ignored }, withinMs) => {
  const deadline = performance.now() + withinMs;
  const kind = ignored ? ['--others', '--ignored', '--exclude-standard', '--directory', '-z', '--'] : ['--others', '--exclude-standard', '-z', '--'];
  const own = await git.executeWindow(invocation(root, ['ls-files', ...(ignored ? [] : ['--cached']), ...kind], deadline), 0, LISTING_LIMIT);
  if (own.success) return own.stdout;
  const listed = await git.executeWindow(invocation(root, [`--git-dir=${nativePath(gitDir)}`, `--work-tree=${nativePath(root)}`, 'ls-files', ...kind], deadline), 0, LISTING_LIMIT);
  if (!listed.success) throw new Fail('error.rewind.git');
  return listed.stdout;
};
