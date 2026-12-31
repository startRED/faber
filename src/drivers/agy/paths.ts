// Where a request of agy's really points, with every link followed, and what a read-only session may read.
import { lstat, mkdir, realpath, stat } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import { codeOf, missing } from '../../lib/files.ts';
import { withoutLast } from '../../lib/text.ts';
import { touchesCredentials } from '../../store/permissions.ts';
import { at, str } from '../json.ts';

const WINDOWS = process.platform === 'win32';
const { basename, dirname, isAbsolute, join } = WINDOWS ? win32 : posix;

/**
 * Windows itself drops the dots and spaces a name ends with, and reads what follows a second colon as a stream of the file:
 * `.codex.\auth.json` opens the sign-in though its words name another folder. Node looks names up as they are written, so
 * such a path has no known place.
 */
const disguised = (path: string): boolean => path.slice(2).includes(':') || path.split(/[\\/]/).some((name) => /[. ]$/.test(name) && name !== '.' && name !== '..');

const placeOf = (cwd: string, path: string): string | undefined => {
  if (path === '' || path.includes('\0')) return undefined;
  if (!WINDOWS) return isAbsolute(path) ? path : isAbsolute(cwd) ? `${cwd}/${path}` : undefined;
  // `C:file` is relative to a folder nobody here knows.
  if (/^[A-Za-z]:(?![\\/])/.test(path) || disguised(path) || !isAbsolute(cwd)) return undefined;
  return win32.resolve(cwd, path);
};
const isFolder = async (path: string): Promise<boolean> => (await stat(path)).isDirectory();

/** The real path of a place that may not exist yet: its nearest folder with every link followed, and the rest of the name. */
export const realPath = async (cwd: string, path: string): Promise<string | undefined> => {
  let here = placeOf(cwd, path);
  if (here === undefined) return undefined;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = await realpath(here);
      return rest.length > 0 && !(await isFolder(real)) ? undefined : join(real, ...rest);
    } catch (error) {
      if (!missing(error)) return undefined;
    }
    // A link to nowhere is there, whatever it points at.
    if (await lstat(here).then(() => true, (error: unknown) => !missing(error))) return undefined;
    const name = basename(here);
    const parent = dirname(here);
    if (name === '' || name === '.' || name === '..' || parent === here) return undefined;
    rest.unshift(name);
    here = parent;
  }
};

/**
 * A path that names a place on a local disk: a drive letter on Windows, one leading slash elsewhere. Never a network share
 * (`\\host\share`, `//host`) or a device or verbatim path (`\\.\`, `\\?\`).
 */
export const localAbsolute = (path: string, windows = WINDOWS): boolean => (windows ? /^[A-Za-z]:[\\/]/.test(path) : /^\/(?!\/)/.test(path));

/** Whether `path` is `root` or under it, both real paths (case-blind on Windows). */
export const inside = (root: string, path: string, windows = WINDOWS): boolean => {
  const fold = (one: string): string => {
    const bare = withoutLast(one, '\\/');
    return windows ? bare.replaceAll('/', '\\').toLowerCase() : bare;
  };
  const [above, below] = [fold(root), fold(path)];
  return above !== '' && (below === above || below.startsWith(above + (windows ? '\\' : '/')));
};

/**
 * Whether a read-only session may run one of agy's own tools: only a read of a file inside the project. The session works in
 * an empty folder of its own, so every access to the project is outside it and asks first (`acp-guard-outside`); a read is
 * allowed when its real path (links followed) is in the project, and everything else is refused: a write, a command, a read
 * anywhere else, a path that cannot be resolved.
 *
 * The path's own text must be a plain local path before anything on disk is touched, so a network share or a device path is
 * refused without being opened; a short name (`C:\PROGRA~1`) is fine, since only the real path is compared. Its real path
 * must be a regular file in the project, never a folder, and never inside the AI tools' sign-in folders (`keptOut`), even in
 * a project that holds them. Nor may it be a sign-in file by the engine's own rule, which judges the requests of the other
 * AIs: by its name wherever it is (`.npmrc`, `.git-credentials`), or in a sign-in folder a variable moved. With `out`
 * undefined nobody knows where the sign-ins are, so nothing is read.
 *
 * `skills`: the real folders of the skills Faber wrote or checked for this session. They sit in Faber's data, which is kept
 * out, and are the only files there it may read.
 */
export const readOnlyAllows = async (project: string, work: string, tool: string, input: unknown, out: readonly string[] | undefined, skills: readonly string[] = []): Promise<boolean> => {
  const path = str(at(input, 'file_path'));
  if (out === undefined || tool !== 'Read' || path === undefined || !localAbsolute(path)) return false;
  const real = await realPath(work, path);
  if (real === undefined) return false;
  if (!skills.some((folder) => inside(folder, real)) && (!inside(project, real) || out.some((folder) => inside(folder, real)))) return false;
  if (await touchesCredentials({ file_path: real }, null, (name) => process.env[name] ?? null).catch(() => true)) return false;
  return stat(real).then((found) => found.isFile(), () => false);
};

const SECRETS = ['.claude', '.codex', '.gemini', '.antigravity', '.ssh', '.aws', '.azure', '.config', '.gnupg', '.docker', '.kube'];
/**
 * The AI tools' sign-in folders and other secrets in the home folder, and Faber's data folder, as real paths: a read-only
 * session reads none of them, even in a project that holds the home folder. Only their places are looked up. Undefined when
 * the home folder is unknown.
 */
export const keptOut = async (home: string | undefined, data: string | undefined): Promise<string[] | undefined> => {
  if (home === undefined) return undefined;
  const folders = await Promise.all(SECRETS.map((name) => realPath(home, join(home, name))));
  return [...folders, data].filter((folder) => folder !== undefined);
};

/** A folder of Faber's own at `base`/`name`, made when missing. Throws when a link stands there: it would lead elsewhere. */
export const openFolder = async (base: string, name: string): Promise<string> => {
  const folder = join(base, name);
  await mkdir(folder).catch((error: unknown) => {
    if (codeOf(error) !== 'EEXIST') throw error;
  });
  const found = await lstat(folder);
  if (!found.isDirectory() || found.isSymbolicLink()) throw new Error('Antigravity folder is not a regular directory');
  const [real, wanted] = [await realpath(folder), join(await realpath(base), name)];
  if (WINDOWS ? real.toLowerCase() !== wanted.toLowerCase() : real !== wanted) throw new Error('Antigravity folder leads elsewhere');
  return folder;
};
