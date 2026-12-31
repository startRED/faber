// A project's folder as it is now: there, gone, or on a disk that is away, and whether git keeps it.
import { readdir, readFile, stat } from 'node:fs/promises';
import type { FolderState, Project } from '../shared/model.ts';
import { WINDOWS, ancestors, join, parts, samePath } from '../store/permissions/path.ts';

/** Whether the path is a folder; throws what the disk says when nothing answers. */
export type Look = (path: string) => Promise<boolean>;
const look: Look = async (path) => (await stat(path)).isDirectory();

/** Off Windows: EIO, ENXIO, ENODEV, ENOTCONN, EHOSTDOWN, EHOSTUNREACH. */
const AWAY = new Set(['EIO', 'ENXIO', 'ENODEV', 'ENOTCONN', 'EHOSTDOWN', 'EHOSTUNREACH']);
const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException | null)?.code);

/** The root of the volume the path is on, when the path says which one. */
export function volumeRoot(path: string): string | null {
  const list = parts(path);
  if (list[0]?.kind === 'prefix') return `${list[0].text}\\`;
  if (/^[A-Za-z]:[\\/]/.test(path)) return path.slice(0, 3);
  const [root, mount, volume, more] = list;
  const mounted = root?.kind === 'root' && mount?.kind === 'name' && ['Volumes', 'mnt', 'media'].includes(mount.text);
  return mounted && volume?.kind === 'name' && more ? `/${mount.text}/${volume.text}` : null;
}

/** Why a folder is not there. Node does not tell Windows' own reasons apart, so the volume's root is always asked. */
export async function whyMissing(path: string, error: unknown, ask: Look = look): Promise<FolderState> {
  if (!WINDOWS && AWAY.has(codeOf(error))) return 'disconnected';
  const root = volumeRoot(path);
  if (root === null) return 'missing';
  if (samePath(root, path)) return 'disconnected';
  return (await ask(root).catch(() => false)) ? 'missing' : 'disconnected';
}

/** One question to the disk, and one more about the volume when the folder is not there. Reads no folder and no file. */
export async function folderState(path: string, ask: Look = look): Promise<FolderState> {
  try {
    return (await ask(path)) ? 'present' : 'missing';
  } catch (e) {
    return whyMissing(path, e, ask);
  }
}

const there = async (path: string): Promise<'file' | 'other' | null> =>
  stat(path).then((found) => (found.isFile() ? 'file' : 'other'), () => null);

/**
 * Whether `path` is in a git repository with a commit, told by names on the disk and without starting git. It answers what
 * `make` in copy.ts will do for the project's home: elsewhere a conversation works in the folder itself.
 * shortcut: a folder its repository does not track also gets no copy, and only git knows that; ask it here if it matters.
 */
export async function inRepository(path: string): Promise<boolean> {
  for (const dir of ancestors(path)) {
    const git = join(dir, '.git');
    const kind = await there(git);
    if (kind === null) continue;
    // A file leads to a repository kept elsewhere (a worktree, a submodule). A folder names a branch once it has a commit.
    if (kind === 'file' || (await there(join(git, 'packed-refs'))) || (await there(join(git, 'reftable')))) return true;
    // On a tag or an older commit HEAD holds the commit itself, and there may be no branch to name.
    if (/^[0-9a-f]{40}/.test(await readFile(join(git, 'HEAD'), 'utf8').catch(() => ''))) return true;
    return readdir(join(git, 'refs/heads')).then((heads) => heads.length > 0, () => false);
  }
  return false;
}

export interface FolderNow {
  state: FolderState;
  repository: boolean;
}
export async function folderNow(path: string): Promise<FolderNow> {
  const state = await folderState(path);
  return { state, repository: state === 'present' && (await inRepository(path)) };
}
/** Copies of the projects with what the screen says about each one's folder. Never stored. */
export const withFolderStates = (projects: readonly Project[]): Promise<Project[]> =>
  Promise.all(projects.map(async (project) => ({ ...project, ...(await folderNow(project.path)) })));
