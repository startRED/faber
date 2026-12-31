// Names of places, compared as text: nothing here opens a file. Every check brings a path to one form first (`normal`), so
// that a spelling cannot slip past a rule written for another.
import { byteLength } from '../../lib/text.ts';
import { PLACE_FILE } from '../../lib/place.ts';
import { CHOICE_FILE, LOCAL_MODELS_FILE } from './ports.ts';
import { WINDOWS, parts } from './path.ts';
import { asciiLower, bare, sameAscii, splitOnce, trimEndOf, trimStartOf } from './text.ts';

/** Reads one variable of the environment. */
export type Var = (name: string) => string | null;
export const environment: Var = (name) => process.env[name] ?? null;

/** Folders that hold the sign-ins of the CLIs and the keys of the person's other tools. Only their names are used here:
 * nothing in Faber opens what is inside them, except the history files of a project folder, read to list its terminal
 * sessions (never a sign-in). */
const CREDENTIAL_FOLDERS: readonly string[] = ['.ssh', '.aws', '.claude', '.codex', '.gemini', '.docker', '.azure', '.kube'];
const CREDENTIAL_FILES: readonly string[] = ['.claude.json', '.credentials.json', '.git-credentials', '.npmrc', 'hosts.yml'];

/** Faber's records of the person's decisions, including the storage choice beside the profile, the file that says where Faber is and the
 * program that runs local models. Their names are distinct enough to refuse agent writes and commands naming them in every mode. */
export const FABER_RECORDS: readonly string[] = ['decisions-kept.json', 'faber-trust', CHOICE_FILE, PLACE_FILE, LOCAL_MODELS_FILE];
export const ENGINE_NOTES: readonly string[] = ['taste.md', 'lessons.md'];

/** A variable the CLIs document for moving their sign-in somewhere else: the variable, whether it names a file, and the
 * folder inside its value that holds the sign-in. */
const RELOCATED: readonly (readonly [name: string, file: boolean, below: string])[] = [
  ['CLAUDE_CONFIG_DIR', false, ''],
  ['CODEX_HOME', false, ''],
  ['GEMINI_CLI_HOME', false, '.gemini'],
  ['GH_CONFIG_DIR', false, ''],
  ['DOCKER_CONFIG', false, ''],
  ['AZURE_CONFIG_DIR', false, ''],
  ['AWS_SHARED_CREDENTIALS_FILE', true, ''],
  ['AWS_CONFIG_FILE', true, ''],
];

/** Every variable the checks of a sign-in read. */
export const SIGN_IN_VARIABLES: readonly string[] = [...RELOCATED.map(([name]) => name), 'USERPROFILE', 'HOME'];

export const absolute = (path: string): boolean => path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path);

/** What stands before the drive or `UNC` of a path in the system's own form (`\??\F:\a`), alone or below a device. */
const SYSTEM_FORM = /^(?:\/{2}[?.]\/+|\/{1,2}\?\?\/+)(?:(?:globalroot\/+)?(?:\?\?|global\?\?|dosdevices|global)\/+)*(?=[a-z]:|unc\/)/i;
/** `\\?\`, `\\.\` or `\??\` taken off a path with forward slashes; `//?/UNC/host/share` is `//host/share`. */
export function withoutDevice(given: string): string {
  const system = SYSTEM_FORM.exec(given)?.[0];
  const path = system === undefined ? given : `//?/${given.slice(system.length)}`;
  if (!path.startsWith('//?/') && !path.startsWith('//./')) return path;
  const rest = path.slice(4);
  return sameAscii(rest.slice(0, 4), 'unc/') ? `//${rest.slice(4)}` : rest;
}

/** One spelling of a path: forward slashes and no `\\?\` or `\\.\` prefix. A network name that points back at this PC
 * (`\\localhost\C$\Windows`) is the local path (`C:/Windows`). */
export function unified(path: string): string {
  const text = withoutDevice(path.replaceAll('\\', '/'));
  if (!text.startsWith('//')) return text;
  const [host, tail] = splitOnce(text.slice(2), '/') ?? [text.slice(2), ''];
  const thisPc = process.env.COMPUTERNAME ?? '';
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(asciiLower(host)) || (thisPc !== '' && sameAscii(host, thisPc));
  const [share, below] = splitOnce(tail, '/') ?? [tail, ''];
  return local && /^[A-Za-z]\$$/.test(share) ? `${share[0]}:/${below}` : text;
}

/** The other reading of a path that starts with three slashes or more, or null: `///x` is `/x` to Node and Git Bash when they
 * are given it, and the share `//x` in the text of a program, which doubles each `\`. Closed by either is closed. */
export const fromTop = (path: string): string | null => (/^[\\/]{3}/.test(path) ? path.replace(/^[\\/]+/, '/') : null);

/** A network path to the hidden share of a drive as the path on that drive, whatever the host is called: this PC answers to
 * more names than anybody can list. Only for comparing with places of this PC. */
export function onThisPc(text: string): string {
  const share = /^\/\/[^/]+\/([A-Za-z])\$(\/.*)?$/s.exec(text);
  return share ? `${share[1]}:${share[2] ?? '/'}` : text;
}

/** The form two paths are compared in: `unified`, lower case (Windows ignores case, and elsewhere the worst case is refusing
 * a folder that differs only by case), no trailing slash except on a root. */
export function normal(path: string): string {
  const text = unified(path).toLowerCase();
  return text.endsWith('/') && byteLength(text) > 3 ? trimEndOf(text, '/') : text;
}

/** Is `path` the folder `dir` or inside it? Both are in the normal form. */
export function inside(path: string, dir: string): boolean {
  const folder = trimEndOf(dir, '/');
  return path.startsWith(folder) && (path.length === folder.length || path[folder.length] === '/');
}
export const insideAny = (path: string, dirs: readonly string[]): boolean => dirs.some((dir) => inside(path, dir));

/** `token` as a path from `cwd`, with `.` and `..` folded away. Plain text work: nothing is opened. */
export function resolve(cwd: string, token: string): string {
  const list = cwd.split('/');
  for (const part of token.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') list.push(part);
    else if (list.length > 1) list.pop();
  }
  return list.join('/');
}
/** An absolute path folded the same way, without the leading slashes of a network path. */
export function folded(path: string): string {
  const [base, tail] = splitOnce(path, '/') ?? [path, ''];
  return resolve(base, tail);
}

/** `/a` as a program working in `folder` reads it on Windows: on the drive of that folder, or in its share, which may not be
 * this process's own: that one counts only when the folder is not known. Any other path stays as it is. */
export function onDriveOf(folder: string | null, path: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  const start = /^(?:[a-z]:|\/\/[^/]+\/[^/]+)/i.exec(unified(folder ?? process.cwd()))?.[0] ?? '';
  // A `..` never leaves the share.
  return start + (start.startsWith('/') ? folded(path) : path);
}

/** Variables that name a place of the person's or of the system, in either shell. */
const PLACES: ReadonlySet<string> = new Set([
  'home', 'userprofile', 'homepath', 'homedrive', 'appdata', 'localappdata', 'programdata', 'programfiles', 'public', 'onedrive', 'temp', 'tmp',
  'tmpdir', 'systemroot', 'systemdrive', 'windir', 'oldpwd', 'allusersprofile', 'programw6432', 'commonprogramfiles', 'commonprogramw6432', 'homeshare',
  'onedriveconsumer', 'onedrivecommercial', 'pshome', 'profile',
]);

/** Whether a word of a command, or a tool's path, names a place outside `root`: an absolute path elsewhere, the home folder or
 * enough `..`. It reads the word alone, so a pattern that looks like a path counts as one. */
export function leavesFolder(root: string, word: string): boolean {
  const start = trimStartOf(word, '0123456789<>&');
  const given = splitOnce(start, '=')?.[1];
  const folder = trimEndOf(oneCase(root), '/');
  return leaves(folder, start) || (given !== undefined && leaves(folder, given));
}
const oneCase = (path: string): string => (WINDOWS ? unified(path).toLowerCase() : unified(path));
function leaves(folder: string, value: string): boolean {
  const drive = /^[A-Za-z]:/.exec(folder)?.[0];
  if (drive !== undefined) {
    // A full path counts wherever a word holds it: `-oC:\x`, `@C:\x`, `file:///C:/x`.
    const at = value.search(/[A-Za-z]:(?:\\|\/(?!\/))/);
    if (at > 0 && !value.startsWith('\\\\')) return leaves(folder, value.slice(at));
    // `C:x` counts from the folder last used on that drive.
    if (at < 0 && /^[A-Za-z]:[^]/.test(value) && !value.includes('://')) {
      return !sameAscii(value.slice(0, 2), drive) || value.includes(':', 2) || leaves(folder, value.slice(2));
    }
    // `\Users\me` is on the drive of the folder. What ends in a lone escape is a search (`\bname\b`).
    const names = /^\\[^\\]/.test(value) ? value.slice(1).split(/[\\/]/) : [];
    if (names.length > 1 && !/[+*?()[\]{}|^$]/.test(value) && !/^[AbBdDnrsStwWzZ.]$/.test(names.at(-1) ?? '')) return leaves(folder, drive + value);
  }
  if (/^file:/i.test(value)) return true;
  // A `\` before a letter or alone is an escape or a line that goes on.
  if (value.includes('://') || (value.startsWith('\\') && !value.startsWith('\\\\'))) return false;
  const text = oneCase(value);
  const name = trimStartOf(text.toLowerCase(), '$%{');
  const named = /^[\p{Alphabetic}\p{N}]*/u.exec(name)?.[0] ?? '';
  const variable = text.startsWith('$');
  if (text.startsWith('~') || ((variable || text.startsWith('%')) && (PLACES.has(named) || name.startsWith('env:')))) return true;
  // A step up from a place only the shell knows.
  if (variable && named !== 'pwd' && text.split(/[\\/]/).includes('..')) return true;
  // The folder a command starts in.
  const place = variable && named === 'pwd' ? `.${trimStartOf(name.slice(3), '}')}` : text;
  if (['', '/dev/null', 'nul'].includes(place)) return false;
  // Git Bash writes `C:/a` as `/c/a`.
  const bash = /^\/[A-Za-z](\/|$)/.test(place) && drive !== undefined;
  const full = bash ? `${place[1]}:/${trimStartOf(place.slice(2), '/')}` : place;
  return !inside(absolute(full) ? folded(full) : resolve(folder, full), folder);
}

/** Where the documented variables send the CLIs' sign-ins right now: absolute paths (a drive or a network share) with
 * forward slashes, and whether each is a file. A relative value names nothing fixed, so it is left out. Only the variable's
 * value is read, never a file. */
export function relocatedCredentials(read: Var): [path: string, file: boolean][] {
  return RELOCATED.flatMap(([name, file, below]) => {
    const value = trimEndOf(unified(read(name) ?? ''), '/');
    return absolute(value) ? [[below ? `${value}/${below}` : value, file] as [string, boolean]] : [];
  });
}
/** Where a documented variable moved an AI tool's own sign-in folder right now (never the folders of the person's other
 * tools, which Full access leaves open), as `relocatedCredentials` gives them. */
export function relocatedSignIns(read: Var): string[] {
  const own = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GEMINI_CLI_HOME'];
  return relocatedCredentials((name) => (own.includes(name) ? read(name) : null)).map(([path]) => path);
}

/** The path as a Claude Code permission rule writes an absolute one: `//c/Users/me/x` on Windows, `//home/me/x` elsewhere.
 * Windows matching ignores case and slash direction (checked against the installed CLI), so one form is enough. A network
 * path (`//host/share/x`) keeps its two slashes; the CLI's spelling of it could not be checked, so the caller adds that
 * form as well as the one with the extra slash. */
export function claudeRulePath(path: string): string {
  const text = path.replaceAll('\\', '/');
  return /^[A-Za-z]:[^]/.test(text) ? `//${asciiLower(text.charAt(0))}${text.slice(2)}` : `/${text}`;
}

/** A normalized path component that holds sign-ins or keys; shared with project-source readers before content I/O. */
export function credentialPiece(piece: string): boolean {
  const name = bare(piece);
  return CREDENTIAL_FOLDERS.includes(name) || CREDENTIAL_FILES.includes(name) || name.startsWith('.claude.json') || name.includes('updater.key');
}
export const credentialFolder = (piece: string): boolean => CREDENTIAL_FOLDERS.includes(bare(piece));

/** A piece of a path without what Windows ignores at its end (dots, spaces, a stream name). */
export const pieceName = (piece: string): string => bare(piece.split(':', 1)[0] ?? '');
export function recordPiece(piece: string): boolean {
  const name = pieceName(piece);
  return FABER_RECORDS.some((record) => sameAscii(record, name)) || ENGINE_NOTES.includes(name);
}

/** `//host/C$/...`: a network path to the hidden share of a drive (or `ADMIN$`), whatever `host` is. In the normal form. */
export const administrativeShare = (path: string): boolean => path.startsWith('//') && (path.slice(2).split('/', 2)[1] ?? '').endsWith('$');

const SECRET_FILES: readonly string[] = ['.claude.json', '.credentials.json', 'credentials.json', 'auth.json', '.git-credentials', '.npmrc', 'hosts.yml'];
const PLAIN_ENV: readonly string[] = ['.env.example', '.env.sample', '.env.template', '.env.dist'];
/** Whether a path names a sign-in, a key or a place that holds them; `reading` adds what is only closed to being read. */
export function secret(path: string, reading: boolean): boolean {
  const names = parts(path).map((part) => asciiLower(bare(part.text)));
  const name = names.at(-1);
  if (name === undefined) return true;
  const pair = (first: string, second: string): boolean => names.some((at, i) => at === first && names[i + 1] === second);
  if (
    name.includes('updater.key') ||
    // The person's own MCP servers hold their keys (`own_servers::FOLDER`).
    pair('faber-trust', 'own-mcp') ||
    pair('.git', 'config') ||
    SECRET_FILES.includes(name) ||
    names.some((part) => CREDENTIAL_FOLDERS.includes(part) || part === 'no-gh-auth')
  ) {
    return true;
  }
  return reading && (/\.(pem|key|p12|pfx)$/.test(name) || (name.startsWith('.env') && !PLAIN_ENV.includes(name)));
}
