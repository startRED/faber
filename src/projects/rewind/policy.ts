// Which files the history may read, keep and put back: never a sign-in, a key, a repository's own data or a check log,
// under whatever name a link, a short name or a moved credential folder gives them.
import type { HeldFile } from '../../native/index.ts';
import { relocatedCredentials, secret, type Var } from '../../store/permissions.ts';
import { linkStat, realOf, realOr } from '../../store/permissions/disk.ts';
import { join, parts } from '../../store/permissions/path.ts';
import { environment, pieceName } from '../../store/permissions/places.ts';
import { equalsIgnoringAsciiCase, withoutLast } from '../../lib/text.ts';
import { ownLog, safe } from '../changes/files.ts';
import { nativePath } from '../project/git.ts';

const inRepository = (path: string): boolean => parts(path).some((part) => equalsIgnoringAsciiCase(part.text, '.git'));
const slashed = (path: string): string => nativePath(path).replaceAll('\\', '/').toLowerCase();
/** A real path in the one form two of them are compared in: forward slashes, lower case, no `.` or `..`. */
const written = (real: string): string => {
  const names: string[] = [];
  for (const name of slashed(real).split('/')) {
    const last = names.at(-1);
    if (name === '.') continue;
    if (name !== '..') names.push(name);
    else if (last !== undefined && last !== '' && !last.endsWith(':')) names.pop();
  }
  return withoutLast(names.join('/'), '/');
};
type Moved = readonly (readonly [path: string, file: boolean])[];
/** Resolved each time: a moved folder can come to lead elsewhere while its variable stays the same. */
const movedCredentials = (read: Var): Moved => relocatedCredentials(read).map(([path, file]) => [written(realOr(path)), file] as const);
const credential = (absolute: string, moved: Moved): boolean => moved.some(([path, file]) => absolute === path || (!file && absolute.startsWith(`${path}/`)));

/** May the history name this file? For many paths at once: where the credentials are is asked once, and each path once. Keep
 * one only for one pass, such as opening the history. */
export class PathCheck {
  readonly #moved: Moved;
  /** By the exact root and path as written, so two spellings never share an answer. */
  readonly #seen = new Map<string, Map<string, boolean>>();
  readonly #named = new Map<string, Map<string, boolean>>();
  /** The answers that had to be worked out. */
  resolved = 0;

  constructor(read: Var = environment) {
    this.#moved = movedCredentials(read);
  }
  allowed(root: string, path: string): boolean {
    return this.#once(this.#seen, root, path, () => this.#check(root, path));
  }
  /** The same of the name as written, wherever it leads. */
  named(root: string, path: string): boolean {
    return this.#once(this.#named, root, path, () => {
      const joined = join(root, path);
      return safe(path) && !secret(joined, true) && !credential(written(joined), this.#moved);
    });
  }
  #once(answers: Map<string, Map<string, boolean>>, root: string, path: string, ask: () => boolean): boolean {
    const own = answers.get(root) ?? new Map<string, boolean>();
    answers.set(root, own);
    const seen = own.get(path);
    if (seen !== undefined) return seen;
    const answer = ask();
    this.resolved++;
    own.set(path, answer);
    return answer;
  }
  #check(root: string, path: string): boolean {
    const joined = join(root, path);
    if (!safe(path) || secret(joined, true)) return false;
    const real = realOf(joined);
    if (real !== null && (secret(real, true) || inRepository(real))) return false;
    return !credential(written(real ?? joined), this.#moved);
  }
}
export const allowed = (root: string, path: string, read: Var = environment): boolean => new PathCheck(read).allowed(root, path);

// Only the history leaves these out: in the shared `secret` they would also change what an AI may read.
const KEY_FILES: ReadonlySet<string> = new Set(['.netrc', '_netrc', '.pgpass', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']);
/** Other names that sign-ins and keys go by. Only a new copy is refused: what older points hold can still go back. */
const keyFile = (path: string): boolean => {
  const name = pieceName(parts(path).at(-1)?.text ?? '').toLowerCase();
  return KEY_FILES.has(name) || /\.(?:keystore|jks|ppk|tfvars)$|^service-account[^/]*\.json$|^secrets\.(?:ya?ml|json|toml)$/.test(name);
};

/** What an open file says its long name is. */
type Named = Pick<HeldFile, 'resolvedPath'>;

/** What a capture may read under `root`, the path of a held folder. */
export class CapturePolicy {
  readonly #root: string;
  readonly #read: Var;
  readonly #rootInRepository: boolean;
  readonly #slashedRoot: string;
  constructor(root: string, read: Var = environment) {
    this.#root = root;
    this.#read = read;
    this.#rootInRepository = inRepository(root);
    this.#slashedRoot = slashed(root);
  }
  /** By its name alone, before anything is opened. */
  namesAllow(path: string): boolean {
    return safe(path) && !secret(join(this.#root, path), true) && !keyFile(path) && !ownLog(`${this.#slashedRoot}/${path.toLowerCase()}`) && !this.#rootInRepository;
  }
  /** By the long name of the very file that is open: a short name can hide a secret one. */
  async allowsFile(path: string, file: Named): Promise<boolean> {
    return this.allowsResolved((await file.resolvedPath()) ?? join(this.#root, path));
  }
  /** The same before a new copy is made of it. */
  async allowsCopy(path: string, file: Named): Promise<boolean> {
    const place = (await file.resolvedPath()) ?? join(this.#root, path);
    return !keyFile(place) && this.allowsResolved(place);
  }
  /** An unchanged file in the pinned folder itself cannot have got another long name; one further down can. */
  canReuseAdmission(path: string): boolean {
    return !path.includes('/') && relocatedCredentials(this.#read).length === 0;
  }
  allowsResolved(path: string): boolean {
    if (secret(path, true) || ownLog(slashed(path)) || inRepository(path)) return false;
    const moved = movedCredentials(this.#read);
    return moved.length === 0 || !credential(written(path), moved);
  }
}

/** A folder between the root and the file is a repository of its own. `seen` remembers the folders asked in one pass. */
export const nestedRepository = (root: string, path: string, seen: Map<string, boolean> = new Map()): boolean => {
  const cut = path.lastIndexOf('/');
  if (cut <= 0) return false;
  const folder = path.slice(0, cut);
  const known = seen.get(folder);
  if (known !== undefined) return known;
  const nested = linkStat(join(join(root, folder), '.git')).ok || nestedRepository(root, folder, seen);
  seen.set(folder, nested);
  return nested;
};
/** A plain folder of this project, where git names a file it tracks: the files in it have names of their own. */
export const folderInPlace = (root: string, path: string): boolean => {
  const own = linkStat(join(root, path));
  return own.ok && own.value.isDirectory() && !nestedRepository(root, `${path}/.`);
};
/** Not a plain file of this project, which is no gap in the history. */
export const silentlyExcluded = (root: string, path: string): boolean => {
  if (nestedRepository(root, path)) return true;
  const own = linkStat(join(root, path));
  return own.ok && !own.value.isFile();
};
/** The file that is where a folder of the path would be. */
export const fileAbove = (root: string, path: string): string | undefined => {
  for (let end = path.indexOf('/'); end > 0; end = path.indexOf('/', end + 1)) {
    const above = path.slice(0, end);
    const found = linkStat(join(root, above));
    if (!found.ok) return undefined;
    if (!found.value.isDirectory()) return found.value.isFile() ? above : undefined;
  }
  return undefined;
};
/** What two open folders share, as a path from `root`: '' for all of it, `sub` for one inside it, null for nothing. In lower case. */
export const sharedFolder = (root: string, other: string): string | null => {
  const [own, theirs] = [root, other].map((path) => written(realOf(path) ?? path)) as [string, string];
  if (own === theirs || own.startsWith(`${theirs}/`)) return '';
  return theirs.startsWith(`${own}/`) ? theirs.slice(own.length + 1) : null;
};
/** The file of the project that a name leads to through a link, as a path from `root` in lower case. Null when it is the file
 * of that name, or none of the project. */
export const linkedTo = (root: string, path: string): string | null => {
  const [top, real] = [realOf(root), realOf(join(root, path))].map((found) => (found === null ? null : written(found)));
  if (!top || !real?.startsWith(`${top}/`)) return null;
  const leads = real.slice(top.length + 1);
  return leads === path.toLowerCase() ? null : leads;
};
