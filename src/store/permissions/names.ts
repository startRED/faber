// Which requests name a place nobody may touch: a credential, one of Faber's records, a Store, a path of the person's "never
// touch" rules. Best effort for a command line: a shell can build a name from pieces that no reading of the text can follow.
import { createHash } from 'node:crypto';
import { trim, trimStart } from '../../lib/text.ts';
import { canonicalize, realOr } from './disk.ts';
import { isDevice, lander, misread, onNetwork, realPlace, throughParents } from './links.ts';
import { HEAVY, gitPlaces } from './git_places.ts';
import { moves } from './moves.ts';
import { leadsInto } from './lookup.ts';
import { WINDOWS, besideIt } from './path.ts';
import {
  ENGINE_NOTES, FABER_RECORDS, absolute, claudeRulePath, credentialPiece, environment, folded, fromTop, inside, insideAny, normal, onDriveOf, onThisPc, pieceName, recordPiece, relocatedCredentials, relocatedSignIns,
  resolve, unified, type Var,
} from './places.ts';
import { placeFile } from '../../lib/place.ts';
import { CHOICE_FILE, storeRoots, type Permissions } from './ports.ts';
import { CUT, CUT_NAMES, CUT_PIECES, QUOTES, bare, commandLine, field, isCut, isObject, pieceIn, readings, textField, trimEndOf, unspaced } from './text.ts';
import { READS, SHELLS, programOf, words } from './words.ts';

/** The fields that hold what a request writes (a file's text, an edit's old and new strings, a patch), not what it acts on. */
export const CONTENTS: readonly string[] = ['content', 'old_string', 'new_string', 'diff', 'new_source'];

/** Where an AI works, as its links lead: null when it is not said. Empty when nobody can say. A link to another drive is there
 * as it is written too: Windows counts `\x` from the drive a program was started on. */
const workedIn = (cwd: string | null): readonly (string | null)[] => {
  if (cwd === null) return [null];
  const real = realPlace(cwd);
  if (real === null) return [];
  const written = unified(cwd);
  return !absolute(written) || normal(onDriveOf(written, '/')) === normal(onDriveOf(real, '/')) ? [real] : [real, written];
};
/** The folders a command line is followed to, and the characters read again from all of them: a long one is followed to fewer. */
const MOST_MOVED = 256;
const MOST_READ = 1_000_000;
/** The folders the command of a request moves to. A move counts from where the one before it led and, as that one may have
 * been undone or meant for one program, from where the command starts. */
function movedTo(input: unknown, starts: readonly (string | null)[], read: Var): string[] {
  const lines = moves(input);
  if (lines.length === 0) return [];
  const length = strings(input).reduce((sum, text) => sum + text.length, 0);
  const most = Math.min(MOST_MOVED, Math.ceil(MOST_READ / (length + 1)));
  const found = new Set<string>();
  const known = new Map<string, readonly (string | null)[]>();
  for (const line of lines) {
    // Each folder once, by its real place: a link may lead back to where it is.
    let at = new Map<string, string>();
    for (const word of line) {
      const next = new Map<string, string>();
      for (const from of new Set([...starts, ...at.values()])) {
        for (const place of placesOf(word, from, read).map((to) => (to.endsWith(':') ? `${to}/` : to)).filter(absolute)) {
          if (known.size >= most) return [...found];
          const real = known.get(place) ?? workedIn(place);
          known.set(place, real);
          for (const folder of real) if (folder !== null) found.add(folder);
          const key = normal(real[0] ?? place);
          if (!next.has(key)) next.set(key, place);
        }
      }
      at = next;
    }
  }
  return [...found].filter((place) => !starts.includes(place));
}
/** Whether a check says yes from where an AI works or from a folder its command moves to, or nobody can say where it works. */
const fromThere = (input: unknown, cwd: string | null, read: Var, check: (here: string | null) => boolean): boolean => {
  const folders = workedIn(cwd);
  return folders.length === 0 || folders.some(check) || movedTo(input, folders, read).some(check);
};

/** A command line that only prints the folder or reads files (`pwd`, `cat`, `type`, `Get-Content`, `ls` without options). */
function plainRead(tool: string, input: unknown): boolean {
  if (!SHELLS.includes(tool)) return false;
  const args = words((commandLine(input) ?? '').replaceAll('\\\\?\\', ''), true);
  if (!args) return false;
  const program = programOf(args);
  if (program === 'pwd') return args.length === 1;
  return ['cat', 'type', 'get-content', 'ls'].includes(program) && !args.slice(1).some((arg) => arg.startsWith('-'));
}

const home = (read: Var): string | null => read('USERPROFILE') ?? read('HOME');
/** The full paths a word may stand for: Windows, Git Bash and a CLI each have spellings of their own. */
function placesOf(word: string, cwd: string | null, read: Var = environment): string[] {
  const token = unified(word);
  const found: string[] = [];
  const drive = /^([a-z]):(?!\/)(.*)$/is.exec(token);
  if (WINDOWS && drive) {
    // `X:a` counts from the folder last used on that drive: the one worked in, or its top.
    const [, name = '', rest = ''] = drive;
    if (cwd !== null && normal(cwd).startsWith(`${name.toLowerCase()}:`)) found.push(resolve(cwd, rest));
    found.push(folded(`${name}:/${rest}`));
  }
  // Git Bash, Cygwin and WSL. Of `/f/../x` Git Bash itself makes `/x`, and to another program it hands `F:/../x`.
  for (const way of WINDOWS && token.startsWith('/') && !token.startsWith('//') ? new Set([token, folded(token)]) : []) {
    const mounted = /^\/(?:(?:proc\/+)?cygdrive\/+|mnt\/+)?([a-z])(?:\/(.*))?$/is.exec(way);
    if (mounted) found.push(folded(`${mounted[1]}:/${mounted[2] ?? ''}`));
  }
  const top = fromTop(word);
  if (top !== null) found.push(...placesOf(top, cwd, read));
  const own = /^~(?=\/|$)/.test(token) ? home(read) : null;
  if (own !== null) found.push(folded(`${unified(own)}/${token.slice(2)}`));
  const whole = onDriveOf(cwd, token);
  const path = onThisPc(!absolute(whole) ? resolve(cwd ?? '', whole) : whole.startsWith('//') ? `/${folded(whole)}` : folded(whole));
  return [path, ...found];
}
/** A file's name and the other files a CLI may open for it: without the white space around it, and as Git Bash writes a drive. */
const spellings = (path: string, cwd: string | null, read: Var = environment): string[] => {
  const cut = unspaced(path);
  return [...new Set([path, cut, ...placesOf(cut, cwd === null ? null : unified(cwd), read).slice(1)])];
};

/** The text without the marks a shell drops. */
const unquoted = (text: string): string => text.replace(/["'`^]/g, '');
/** A word of a command that goes up from a variable: nobody read where it starts. */
const climbs = (line: string): boolean => unquoted(line).split(/[\s;|&]/).some((word) => /[\\/]\.\.(?:[\\/),}]|$)/.test(word.slice(word.search(/[$%]|$/))));
/** A `..` that is a whole piece of a path. */
const UPWARD = /(?:^|[\\/\s=(,;|&])\.\.(?:[\\/\s),;|&]|$)/;

/** Does this request name a path inside one of `roots` (normalized), wherever it sits in the input (a path, a command line)?
 * `field` says the value itself is a path. What lies in `own`, a folder inside a root, as it is written and as its links lead,
 * is not in the root; the `.git` that ties a copy to its repository is. */
function names(value: unknown, cwd: string | null, roots: readonly string[], field = false, own: readonly string[] = []): boolean {
  const leads = leadsInto(roots);
  const isOwn = (path: string): boolean => {
    if (!insideAny(normal(path), own)) return false;
    // A whole command line is read as a path too: from the first character no file name holds, nothing is there to lead away.
    const pieces = path.split('/');
    const end = pieces.findIndex((piece, at) => at > 0 && (piece.length > 255 || /[<>:"|?*]/.test(piece)));
    const place = throughParents(end < 0 ? path : [...pieces.slice(0, end), pieces[end]!.slice(0, 255).split(/[<>:"|?*]/)[0]!].join('/'));
    // A stream of `.git` is the same file, and a short name says so only once followed.
    return place !== null && insideAny(normal(place), own) && ![path, place].some((at) => normal(at).split('/').some((piece) => bare(piece.split(':')[0]!) === '.git'));
  };
  const judged = new Set<string>();
  const matches = (raw: string): boolean => {
    if (judged.has(raw)) return false;
    judged.add(raw);
    return placesOf(raw, cwd).some((path) => {
      if (own.length > 0 && isOwn(path)) return false;
      if (insideAny(normal(path), roots)) return true;
      // Resolve short names and junctions even when the requested file does not exist yet.
      return absolute(path) && !path.startsWith('//') && (leads(path) || (path.split('/').some(misread) && leads(path, true)));
    });
  };
  /** A path field as it is, and without the white space a CLI may drop. */
  const whole = (at: string, isPath: boolean): boolean => {
    const cut = unspaced(at);
    return matches(at) || (cut !== at && matches(cut)) || (isPath && isDevice(cut));
  };
  /** The folder itself, written out between two cuts of the text. */
  const written = (text: string): boolean =>
    roots.some((root) => {
      for (let at = text.indexOf(root); at >= 0; at = text.indexOf(root, at + (root.length || 1))) {
        // The own folder written out, with no way up in the text, is judged piece by piece alone.
        if (own.some((dir) => text.startsWith(dir, at) && (text[at + dir.length] === '/' || isCut(text[at + dir.length]))) && !UPWARD.test(unquoted(text))) continue;
        const after = text[at + root.length];
        if (isCut(text[at - 1]) && (after === '/' || isCut(after))) return true;
      }
      return false;
    });
  const walk = (at: unknown, isPath: boolean): boolean => {
    if (typeof at === 'string') {
      return readings(at).some((text) => whole(text, isPath) || written(normal(text)) || text.split(CUT).some(matches) || text.split(QUOTES).some(matches));
    }
    if (Array.isArray(at)) return at.some((inner) => walk(inner, isPath));
    // One request shape keys its changes by path, and what a grant opens for writing is a path too.
    const opens = (key: string, inner: unknown): boolean => (/[\\/]/.test(key) && whole(key, true)) || walk(inner, isPath || isPathKey(key) || key === 'write' || key === 'grantRoot');
    return isObject(at) && Object.entries(at).some(([key, inner]) => !CONTENTS.includes(key) && opens(key, inner));
  };
  return walk(value, field);
}

/** Whether leave to write in this folder would reach one of these paths: the path itself, a folder inside or around it, or
 * a place nobody can tell. `away` is the answer for a network folder that names none of them. */
const opensTo = (cwd: string | null, roots: readonly string[], away: boolean = true) => (value: unknown): boolean => {
  const top = typeof value === 'string' ? fromTop(value) : null;
  if (top !== null && opensTo(cwd, roots, away)(top)) return true;
  const text = typeof value === 'string' ? unified(value) : '';
  const path = onDriveOf(cwd, text);
  if (!absolute(path)) return true;
  // Only the disk says what a place is, and nobody asks a network host for an AI, but for where the person's work is.
  if (path.startsWith('//') && !(cwd !== null && inside(normal(`/${folded(path)}`), normal(cwd)))) {
    if (away) return true;
    const here = onThisPc(`/${folded(path)}`);
    if (!here.startsWith('//')) return opensTo(cwd, roots, away)(here);
    return roots.some((root) => inside(root, normal(here))) || names(here, cwd, roots);
  }
  const real = realPlace(path === text ? String(value) : path);
  if (real === null) return true;
  // A `..` in a path that does not exist cannot be resolved, so nobody knows what it opens.
  const unsure = real === path && path.split('/').includes('..');
  const around = (folder: string): boolean => roots.some((root) => inside(root, normal(folder)));
  return unsure || around(path) || around(real) || names(real, cwd, roots);
};
/** Whether a request for more permissions would let the AI write one of these paths, or is a form of grant Faber does not
 * know (the whole disk by name, a pattern). Reading is not touching. */
function grants(asked: unknown, cwd: string | null, roots: readonly string[]): boolean {
  const opens = opensTo(cwd, roots);
  const files = field(asked, 'fileSystem');
  if (!isObject(files)) return files !== null;
  return Object.entries(files).some(([kind, value]) => {
    if (kind === 'read' || value === null || value === undefined) return false;
    if (kind === 'write' && Array.isArray(value)) return value.some(opens);
    if (kind !== 'entries' || !Array.isArray(value)) return true;
    return value.some((entry: unknown) => {
      const place = field(entry, 'path');
      return field(entry, 'access') !== 'read' && (field(place, 'type') !== 'path' || opens(field(place, 'path')));
    });
  });
}

const PATCH = 'item/fileChange/requestApproval';
/** A patch may ask for a whole folder, for the rest of the session. */
const asksAround = (input: unknown, cwd: string | null, roots: readonly string[]): boolean => {
  const folder = field(input, 'grantRoot');
  return folder !== null && folder !== undefined && opensTo(cwd, roots)(folder);
};
const GRANTS: readonly string[] = ['permissions', 'item/permissions/requestApproval'];
/** The folders a request for more permissions names to write in; the whole disk by name is one. Another form names none. */
function foldersOf(asked: unknown): unknown[] {
  const files = field(asked, 'fileSystem');
  const listed = (key: string): unknown[] => {
    const value = field(files, key);
    return Array.isArray(value) ? value : [];
  };
  const entries = listed('entries').filter((entry) => field(entry, 'access') !== 'read').map((entry) => field(entry, 'path'));
  return [...listed('write'), ...entries.flatMap((place) => (field(place, 'type') === 'path' ? [field(place, 'path')] : field(field(place, 'value'), 'kind') === 'root' ? [null] : []))];
}
const PATH_KEYS: readonly string[] = ['source', 'destination', 'target', 'from', 'to', 'file', 'files', 'dir', 'directory'];
function isPathKey(name: string): boolean {
  const key = name.toLowerCase();
  return key.endsWith('path') || key.endsWith('paths') || PATH_KEYS.includes(key);
}
/** The values under path-shaped keys (`file_path`, `path`, `notebook_path`, `paths`, `source`, `destination`, ... and inside
 * `edits`), wherever they sit. */
function pathFields(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(pathFields);
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([name, inner]) => (isPathKey(name) ? [inner] : pathFields(inner)));
}

/** What a shell runs: no other tool moves anywhere. */
const ofShell = (tool: string, input: unknown): unknown => (SHELLS.includes(tool) ? input : null);
/** Item 10 (decided 2026-11-13): does this request write or run something naming a path of the person's "never touch" rules?
 * Reads and the plain reading commands pass. The engine refuses such a request wherever it sees one; the file tools are also
 * refused by the CLI's own deny rules, and guarded sandboxes keep the paths read-only. */
export function namesProtected(tool: string, input: unknown, cwd: string | null, paths: readonly string[]): boolean {
  if (paths.length === 0 || READS.includes(tool) || plainRead(tool, input)) return false;
  const roots = paths.map((path) => normal(realOr(path)));
  return fromThere(ofShell(tool, input), cwd, environment, (here) => namesOne(tool, input, here, roots));
}
function namesOne(tool: string, input: unknown, here: string | null, roots: readonly string[]): boolean {
  const shell = SHELLS.includes(tool);
  if (shell && here !== null && insideAny(normal(here), roots)) return true;
  // Only what names a target is read: a command line, a file change, or a path-shaped field. A description, a commit
  // message field, a search query or a prompt that mentions the folder's name never refuses the call.
  if (shell) return names(typeof input === 'string' || Array.isArray(input) ? input : field(input, 'command'), here, roots);
  if (tool === PATCH) return names(input, here, roots) || asksAround(input, here, roots);
  if (GRANTS.includes(tool)) return grants(field(input, 'permissions'), here, roots);
  return names(pathFields(input), here, roots, true);
}

/** The Stores, the storage choice beside each profile (outside its roots) and the file that says where Faber is: a path check
 * also catches a short name of these files or a link to them. Empty while no Store is open. */
function writeRoots(): string[] {
  const stores = storeRoots();
  const roots = stores.dataRoots().map(normal);
  const place = placeFile(process.env);
  return roots.length ? [...roots, ...stores.profileDataRoots().map((data) => normal(besideIt(data, CHOICE_FILE))), ...(place === undefined ? [] : [normal(place)])] : [];
}

/** File reads remain available; requests naming approval records or engine-owned notes are refused in every mode.
 * Command text is best effort; Full access can bypass the refusal and change the records. */
export function deniesDataWrite(mode: Permissions, tool: string, input: unknown, cwd: string | null, copy: readonly string[] = []): boolean {
  if (READS.includes(tool)) return false;
  if (namesRecord(input)) return true;
  if (mode === 'dontAsk') return false;
  const roots = writeRoots();
  if (roots.length === 0 || plainRead(tool, input)) return false;
  const own = copy.map(normal);
  return fromThere(ofShell(tool, input), cwd, environment, (here) => {
    if (SHELLS.includes(tool) && here !== null && insideAny(normal(here), roots) && !insideAny(normal(here), own)) return true;
    // From the copy, a way up behind a variable (`$PWD\..`) leads into the Store unread.
    if (SHELLS.includes(tool) && own.length > 0 && climbs(commandLine(input) ?? '')) return true;
    if (tool === PATCH && asksAround(input, here, roots)) return true;
    // A folder on a network is the person's to allow: Faber's data is known there by its name alone.
    if (GRANTS.includes(tool) && foldersOf(field(input, 'permissions')).some(opensTo(here, roots, false))) return true;
    return names(input, here, roots, false, own);
  });
}

/** `recordPiece` of any piece of a text in the normal form, without cutting it: a request may be a megabyte long. */
const RECORD = pieceIn(CUT_NAMES, [...FABER_RECORDS, ...ENGINE_NOTES].map((name) => name.toLowerCase()));
/** Does a path or command name one of `FABER_RECORDS` or `ENGINE_NOTES`? What is written (a file's text, an edit's old and
 * new strings, a patch) is skipped: a source file or a note that mentions a record's name is ordinary work. */
export function namesRecord(input: unknown): boolean {
  if (typeof input === 'string') return readings(input).some((text) => RECORD.test(normal(text)));
  if (Array.isArray(input)) return input.some(namesRecord);
  return isObject(input) && Object.entries(input).some(([key, value]) => !CONTENTS.includes(key) && namesRecord(value));
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  return isObject(value) ? Object.values(value).flatMap(strings) : [];
}

/** Does this request name a credential folder or file, wherever it sits in the input (a path, a command line)? Guarded modes
 * refuse such a request without a card. A request is cut into path pieces and compared by name, so `cat ~/.ssh/id_ed25519`,
 * `C:\Users\me\.SSH\id_rsa` and `type %USERPROFILE%\.codex\auth.json` all match. `cwd` is the folder the command runs in:
 * inside a credential folder any command counts (it can name `auth.json` with no folder), and a relative path is resolved
 * from it.
 *
 * Best effort, and only for a command line: a shell can build a name from pieces (`cat .co""dex/auth.json`, a variable, a
 * glob) that no text match can follow. The folders themselves are protected where the CLI can enforce it (deny rules); for
 * the rest this is a net, and nothing on screen claims more. */
export const touchesCredentials = (input: unknown, cwd: string | null, read: Var): boolean => fromThere(input, cwd, read, (worked) => credentialIn(input, worked, read));
function credentialIn(input: unknown, worked: string | null, read: Var): boolean {
  const moved = relocatedCredentials(read).map(([path]) => normal(path));
  // A path is a credential when a piece of it is a credential name or it is inside a moved sign-in folder.
  const credential = (path: string): boolean => insideAny(path, moved) || path.split('/').some(credentialPiece);
  const here = worked === null ? null : normal(worked);
  if (here !== null && (credential(here) || here.split('/').some(recordPiece))) return true;
  if (namesRecord(input)) return true;
  // A field that names a file is also read as Windows opens it: without a stream's name, and where its links lead.
  const land = lander(worked);
  const opens = (path: string): boolean => {
    const place = land(path);
    return normal(path).split('/').some((piece) => credentialPiece(pieceName(piece))) || (place !== null && credential(normal(place)));
  };
  if ([...new Set(pathTexts(input, false).flatMap((path) => spellings(path, worked, read)))].some(opens)) return true;
  const relative = (token: string): boolean => token !== '' && !absolute(token) && !/^[~$%]/.test(token);
  return strings(input).flatMap(readings).some((raw) => {
    const text = normal(raw);
    if (moved.some((dir) => text.includes(dir)) || text.split(CUT_PIECES).some(credentialPiece)) return true;
    return here !== null && text.split(CUT).some((token) => (relative(token) ? credential(resolve(here, token)) : token.startsWith('/') && placesOf(token, here, read).some((at) => [at, full(at)].some((way) => credential(normal(way))))));
  });
}

/** Every string a request acts on, wherever it sits (a field's value, or a key: one request shape keys its changes by path):
 * what it writes is left out, since text that mentions a name opens nothing. */
function actedOn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(actedOn);
  return isObject(value) ? Object.entries(value).flatMap(([key, inner]) => (CONTENTS.includes(key) ? [key] : [key, ...actedOn(inner)])) : [];
}

/** A path's pieces without the trailing dots and spaces Windows drops from each. */
const trimmed = (path: string): string => path.split('/').map((piece) => (piece === '..' ? piece : bare(piece))).join('/');
/** A full path with its `.` and `..` folded; a network path keeps its two slashes, as a moved folder's own spelling does. */
function full(path: string): string {
  const place = resolve('', trimmed(path));
  if (path.startsWith('//')) return `/${place}`;
  return path.startsWith('/') ? place : place.replace(/^\/+/, '');
}

/** The texts under path-shaped keys, without what the request writes. */
export function pathTexts(value: unknown, isPath: boolean): string[] {
  if (typeof value === 'string') return isPath ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((inner) => pathTexts(inner, isPath));
  return isObject(value) ? Object.entries(value).flatMap(([key, inner]) => (CONTENTS.includes(key) ? [] : pathTexts(inner, isPath || isPathKey(key)))) : [];
}
/** Where the files of an edit lead, as its card was judged. */
export interface Landing {
  /** One of them is a file a CLI loads or git runs by itself, by its name or by where its links lead: Claude Code reads these
   * again while it runs, and git its hooks and settings. So is one nobody can tell the place of. */
  readonly loaded: boolean;
  /** The digest of all their places: another one means that a link on the way changed. */
  readonly at: string;
}
const LOADED: readonly string[] = ['.claude', '.mcp.json', '.codex', '.agents', '.git'];
/** `edits` is false for a request that only reads: nothing runs because of it, so it is never `loaded`. `variables` are
 * `GIT_VARIABLES` as the main thread has them. `atOnce` throws `HEAVY` rather than hold the main loop. */
export function landing(asked: readonly string[], cwd: string | null, edits: boolean = true, variables?: Readonly<Record<string, string | null>>, atOnce: boolean = false): Landing {
  const read: Var = variables ? (name) => variables[name] ?? null : environment;
  const paths: string[] = [];
  const places: (string | null)[] = [];
  const land = lander(cwd);
  let unknown = false;
  for (const word of asked) {
    for (const path of spellings(word, cwd, read)) {
      const place = land(path);
      paths.push(path);
      places.push(place);
      if (place !== null) continue;
      // A missing Git Bash drive cannot open a file, but its spelling still counts in git.names.
      if (WINDOWS && /^[a-z]:\//i.test(path) && /^[\\/](?![\\/][^\\/])/.test(unspaced(word))) {
        const drive = canonicalize(path.slice(0, 3));
        if (!drive.ok && drive.why === 'missing') continue;
      }
      unknown = true;
    }
  }
  // Windows opens `.Claude`, `.claude.` and `.claude::$INDEX_ALLOCATION` as the same folder.
  const loaded = (path: string): boolean => path.split(/[/\\:]/).some((part) => LOADED.includes(trimEndOf(part, '. ').toLowerCase()));
  const byGit = (): boolean => {
    try {
      const git = gitPlaces(cwd, (word, from) => placesOf(word, from, read), read, places.filter((place) => place !== null), atOnce);
      return places.some((place) => place !== null && git.runs(place)) || paths.some((path) => placesOf(path, cwd, read).some(git.names));
    } catch (error) {
      if (error === HEAVY) throw error;
      return true;
    }
  };
  return { loaded: edits && (unknown || paths.some(loaded) || places.some((place) => place !== null && loaded(place)) || byGit()), at: digestOf(places) };
}
const digestOf = (places: readonly (string | null)[]): string =>
  createHash('sha256').update(JSON.stringify(places.map((place) => place && normal(place)))).digest('hex');
/** The digest of a `landing` for each of many requests, all looked at together: their files mostly share the folders. */
export function landings(asked: readonly (readonly string[])[], cwd: string | null): string[] {
  const land = lander(cwd);
  return asked.map((paths) => digestOf(paths.flatMap((path) => spellings(path, cwd)).map(land)));
}
/** The paths one request may name in its fields; a request that names more is not looked through. */
const MOST_PATHS = 256;
const SIGN_IN_HOMES: readonly string[] = ['.claude', '.codex', '.gemini'];
/** The folders the CLIs keep their sign-ins in. */
const signInHomes = (moved: readonly string[], read: Var): string[] => {
  const own = home(read);
  return [...moved, ...(own === null ? [] : SIGN_IN_HOMES.map((name) => normal(`${unified(own)}/${name}`)))];
};
/** Whether leave to write in a whole folder reaches a sign-in: one of those folders, a link to it or a folder around it, any
 * `.codex` (as with `auth.json`), or a place nobody can tell. */
function holdsSignIn(folder: unknown, here: string | null, moved: readonly string[], read: Var): boolean {
  if (folder === null || folder === undefined) return false;
  const path = typeof folder === 'string' ? unspaced(folder) : '';
  if (path === '' || isDevice(path)) return true;
  const homes = signInHomes(moved, read).flatMap((dir) => [dir, normal(realPlace(dir) ?? dir)]);
  return placesOf(path, here, read).map((at) => full(normal(at))).some((at) => {
    // The top of a drive, or of the one in use.
    const place = at === '' || at.endsWith(':') ? `${at}/` : at;
    const real = realPlace(place);
    return real === null || [place, full(normal(real))].some((way) => pieceName(way.split('/').at(-1) ?? '') === '.codex' || homes.some((dir) => inside(dir, way)));
  });
}
/** The folders a request for more permissions names to write in. The whole disk and a form nobody knows are `''`, which holds anything. */
function leaveToWrite(asked: unknown): unknown[] {
  const files = field(asked, 'fileSystem');
  const listed = (key: string): unknown[] => {
    const value = field(files, key);
    return value === null ? [] : Array.isArray(value) ? value : [''];
  };
  const writes = listed('entries').filter((entry) => field(entry, 'access') !== 'read' && field(entry, 'access') !== 'none').map((entry) => field(entry, 'path'));
  const own = (place: unknown): boolean => field(place, 'type') === 'special' && field(field(place, 'value'), 'kind') !== 'root';
  return [...listed('write'), ...writes.filter((place) => !own(place)).map((place) => (field(place, 'type') === 'path' ? (field(place, 'path') ?? '') : ''))];
}
/** What the paths of a request really are, or null when nobody can tell, or when it searches the texts of a sign-in folder: that
 * reads the sign-in without naming it. Any other use of those folders is the person's to allow (R564). */
function plainPlaces(tool: string, input: unknown, here: string | null, moved: readonly string[], read: Var): string[] | null {
  const homes = signInHomes(moved, read);
  const searched = (path: string): boolean => tool === 'Grep' && homes.includes(path);
  const paths = [...new Set(pathTexts(input, false).map(unspaced).filter(Boolean))];
  if (paths.length > MOST_PATHS) return null;
  const found: string[] = [];
  const folders = new Map<string, string | null>();
  const folderAt = (dir: string): string | null => {
    const known = folders.get(dir);
    if (known !== undefined) return known;
    const real = realPlace(dir);
    folders.set(dir, real);
    return real;
  };
  for (const path of paths) {
    if (isDevice(path)) return null;
    for (const place of placesOf(path, here, read).map((at) => full(normal(at)))) {
      if (!absolute(place)) continue;
      // The folder is asked by itself too: a file that is not there has no real place of its own.
      const at = place.lastIndexOf('/');
      const [real, folder] = [realPlace(place), folderAt(place.slice(0, at + 1))];
      if (real === null || folder === null) return null;
      const reals = [normal(real), `${trimEndOf(normal(folder), '/')}/${place.slice(at + 1)}`];
      if (reals.some(searched)) return null;
      found.push(...reals);
    }
  }
  return found;
}

/** Does this request name an AI tool's own sign-in file, the release signing key or one of Faber's approval records? The one
 * refusal Full access keeps (R564): a token a tool printed would be saved in the conversation and sent to the model's maker.
 * `auth.json` is a common name, so it counts only beside its folder (`.codex`, a moved sign-in folder) or in a command run
 * from inside one. Best effort for a command line, like `touchesCredentials`. */
export const touchesSignIn = (input: unknown, cwd: string | null, read: Var, tool: string = ''): boolean => fromThere(input, cwd, read, (worked) => signInFrom(input, worked, read, tool));
function signInFrom(input: unknown, worked: string | null, read: Var, tool: string): boolean {
  const here = worked === null ? null : full(normal(worked));
  const moved = relocatedSignIns(read).map(normal).filter(Boolean);
  const places = plainPlaces(tool, input, here, moved, read);
  if (places === null || [field(input, 'grantRoot'), ...leaveToWrite(field(input, 'permissions'))].some((folder) => holdsSignIn(folder, here, moved, read))) return true;
  const texts = [...actedOn(input).flatMap(readings), ...places];
  if (here?.split('/').some(recordPiece) || texts.some(namesRecord)) return true;
  // A moved sign-in folder named in a text, ending where a path piece ends: `cred` is not `credits`, and Windows drops a
  // piece's trailing dots and its stream name.
  const namesMoved = (text: string): boolean =>
    moved.some((dir) => {
      for (let at = text.indexOf(dir); at >= 0; at = text.indexOf(dir, at + dir.length)) {
        const after = text[at + dir.length];
        if (isCut(after) || (after !== undefined && '/.:'.includes(after))) return true;
      }
      return false;
    });
  // The folder `auth.json` belongs to, named anywhere in a text: `.codex` as a whole path piece, a moved sign-in folder, or
  // the variable that moves it.
  const signedIn = (text: string): boolean => text.includes('codex_home') || namesMoved(text) || text.split(CUT_PIECES).some((piece) => pieceName(piece) === '.codex');
  const fromHome = here !== null && signedIn(here);
  // The same once a path is read from the working folder with its `.` and `..` folded: the whole text (a path field may hold
  // spaces), what sits between quotes, and each word of a command.
  const landsHome = (text: string): boolean => {
    const lands = (raw: string): boolean => {
      const path = unified(trim(raw));
      if (path === '') return false;
      const top = fromTop(path);
      if (top !== null && lands(top)) return true;
      return absolute(path) ? signedIn(onThisPc(full(onDriveOf(here, path)))) : here !== null && signedIn(resolve(here, trimmed(path)));
    };
    return lands(text) || text.split(QUOTES).some(lands) || text.split(CUT).some(lands);
  };
  const signIn = (piece: string): boolean =>
    piece === '.credentials.json' || piece === 'oauth_creds.json' || piece.startsWith('.claude.json') || piece.includes('updater.key');
  return texts.some((raw) => {
    const text = normal(raw);
    const pieces = text.split(CUT_PIECES).map(pieceName);
    return pieces.some(signIn) || (pieces.includes('auth.json') && (fromHome || signedIn(text) || landsHome(text)));
  });
}

/** The CLI's tools that change one file, and where each names it. */
const FILE_EDITS: ReadonlyMap<string, string> = new Map([
  ['Edit', 'file_path'], ['Write', 'file_path'], ['MultiEdit', 'file_path'], ['NotebookEdit', 'notebook_path'],
]);

/** Does this request change one file of the verified copy at `root`, for a session working in `cwd` there? The copy lies in
 * Faber's data, where `deniesDataWrite` refuses every write. The place counts as it is written and as its links lead; the
 * `.git` that ties a copy to its repository is never one of them. */
export function editsOwnCopy(root: string, cwd: string, tool: string, input: unknown): boolean {
  const key = FILE_EDITS.get(tool);
  const path = key === undefined ? null : textField(input, key);
  const copy = canonicalize(root);
  // Without its prefix a device reads as a folder of the copy.
  if (path === null || isDevice(unspaced(path)) || !copy.ok) return false;
  const real = normal(copy.value);
  const text = unified(path);
  // The CLI may read it as the home folder.
  if (trimStart(text).startsWith('~')) return false;
  const written = absolute(text) && text.includes('/') ? folded(text) : resolve(unified(cwd), text);
  // A stream (`a.txt:x`) or a name Windows would change is no plain file.
  const plain = (rest: string): boolean => rest.split('/').every((part) => part !== '' && !part.includes(':') && bare(part) === part && part !== '.git');
  const own = (place: string, dir: string): boolean => {
    const folder = `${trimEndOf(dir, '/')}/`;
    return place.startsWith(folder) && plain(place.slice(folder.length));
  };
  if (!own(normal(written), normal(root)) && !own(normal(written), real)) return false;
  // A link to a network leads out, and is not followed to find out where.
  if (onNetwork(written) !== null) return false;
  const place = throughParents(written);
  return place !== null && own(normal(place), real);
}

/** The characters of a Store's names except `own`, as a glob set: `0-9a-bd-z._-` for `c`. */
function others(own: string): string {
  const code = own.charCodeAt(0);
  const range = (from: number, to: number): string => (from > to ? '' : `${String.fromCharCode(from)}${from < to ? `-${String.fromCharCode(to)}` : ''}`);
  const without = (from: string, to: string): string => {
    const [low, high] = [from.charCodeAt(0), to.charCodeAt(0)];
    return code < low || code > high ? range(low, high) : range(low, code - 1) + range(code + 1, high);
  };
  return `${without('0', '9')}${without('a', 'z')}${own === '-' ? '._' : '._-'}`;
}

/** The deny rules that close the Store at `root` to the CLI's file tools. `own` is the copy the session works in, in each
 * spelling: with one in this Store, they close every place but it. A deny rule takes no exception, and the CLI reads `[^a]`
 * as `[a]` (checked with 2.1.335), so each rule stands for the names that differ from the way to the copy at one character,
 * among those a Store uses. Any other name is outside the working folder: when the CLI asks about it, `deniesDataWrite`
 * refuses. */
export function storeEditRules(root: string, own: readonly string[]): string[] {
  const whole = ['Edit', 'Write'].map((tool) => `${tool}(${claudeRulePath(root)}/**)`);
  const store = normal(root);
  const copy = own.find((place) => inside(normal(place), store));
  if (copy === undefined) return whole;
  // Counted in folders: a lower-case name may be longer than the name.
  const way = trimEndOf(unified(copy), '/').split('/').slice(store.split('/').length);
  if (!/^[A-Za-z0-9/-]+$/.test(way.join('/'))) return whole;
  const rules: string[] = [];
  let at = claudeRulePath(root);
  for (const name of way) {
    [...name].forEach((char, place) => rules.push(`Edit(${at}/${'?'.repeat(place)}[${others(char.toLowerCase())}]*)`));
    rules.push(`Edit(${at}/${'?'.repeat(name.length)}?*)`);
    at += `/${name}`;
  }
  // The file that ties a copy to its repository (git runs what the place it names says), in each spelling Windows opens it by.
  return [...rules, ...['.git', '.git[. :]*', 'git~*'].map((name) => `Edit(${at}/**/${name})`)];
}
