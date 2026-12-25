// The names of a project's files, as git lists them. Git only names files: their bytes never come through it, and nothing it
// is asked here writes an index or a reference.
import { readdir } from 'node:fs/promises';
import { utf8 } from '../../store/fault.ts';
import { join } from '../../store/permissions/path.ts';
import { Fail } from '../../shared/failure.ts';
import { type Executor, invocation, nativePath } from '../project/git.ts';

export const LISTING_LIMIT: number = 4 * 1024 * 1024;
export interface Asked {
  readonly root: string;
  /** The history's own repository, which lists the files of a folder that is none. */
  readonly gitDir: string;
  /** The names the project ignores instead of those it has. */
  readonly ignored: boolean;
  /** Links to folders that git must not go into. */
  readonly leaveOut: readonly string[];
}
/** Up to `LISTING_LIMIT` and one byte, which tells that not all fitted. `withinMs`: how long it may take. */
export type Names = (asked: Asked, withinMs: number) => Promise<Uint8Array>;

export const gitNames = (git: Executor): Names => async ({ root, gitDir, ignored, leaveOut }, withinMs) => {
  const deadline = performance.now() + withinMs;
  const kind = ignored ? ['--others', '--ignored', '--exclude-standard', '--directory', '-z', '--'] : ['--others', '--exclude-standard', '-z', '--'];
  // Git reads these from the top of the repository, which may be a folder above the project.
  const without = (top: string): string[] => leaveOut.map((path) => `--exclude=/${`${top}${path}`.replace(/[*?[\\]/g, '\\$&')}/`);
  let top = '';
  if (leaveOut.length > 0) {
    const asked = await git.executeWindow(invocation(root, ['rev-parse', '--show-prefix'], deadline), 0, LISTING_LIMIT);
    if (asked.success) top = utf8(asked.stdout).replace(/\r?\n$/, '');
  }
  const own = await git.executeWindow(invocation(root, ['ls-files', ...(ignored ? [] : ['--cached']), ...without(top), ...kind], deadline), 0, LISTING_LIMIT);
  if (own.success) return own.stdout;
  const listed = await git.executeWindow(invocation(root, [`--git-dir=${nativePath(gitDir)}`, `--work-tree=${nativePath(root)}`, 'ls-files', ...without(''), ...kind], deadline), 0, LISTING_LIMIT);
  if (!listed.success) throw new Fail('error.rewind.git');
  return listed.stdout;
};

/** What fits in a command line with room to spare. */
const LINKS_LENGTH = 16_000;
/** The links to folders in a project. On Windows git goes into a junction as into any folder, and one that leads to a folder
 * above it has no end. The history refuses what is behind a link, so leaving them out loses nothing. */
export async function folderLinks(root: string, withinMs: number): Promise<string[]> {
  const deadline = performance.now() + withinMs;
  const found: string[] = [];
  let length = 0;
  const folders = [''];
  // Installed packages are full of links, and git seldom goes in there: last.
  const packages: string[] = [];
  for (let folder = folders.shift(); folder !== undefined; folder = folders.shift() ?? packages.shift()) {
    if (performance.now() >= deadline) break;
    for (const entry of await readdir(join(root, folder), { withFileTypes: true }).catch(() => [])) {
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        length += path.length + 16;
        if (length > LINKS_LENGTH) return found;
        found.push(path);
      } else if (entry.isDirectory() && entry.name.toLowerCase() !== '.git') (entry.name === 'node_modules' ? packages : folders).push(path);
    }
  }
  return found;
}
