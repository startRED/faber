// What git runs without being asked: the hooks and settings of a repository, wherever it keeps them. A repository's own folder
// may have any name (a bare one, `--separate-git-dir`), `core.hooksPath` puts the hooks anywhere, and a setting may come from
// a file another one includes. Nothing here starts git: its settings are read as text.
import { readFileSync } from 'node:fs';
import { NUL, linkStat, linkTarget, literally } from './disk.ts';
import { landsAt } from './links.ts';
import { absolute, inside, insideAny, normal, unified, type Var } from './places.ts';
import { bare, trimEndOf } from './text.ts';

/** More than any settings file, folder or list of includes a person has. */
const MOST_TEXT = 1_000_000;
const MOST_FOLDERS = 256;
const MOST_FILES = 64;
/** The characters of a path in the settings. */
const MOST_WORD = 4_096;
/** What is read and looked up on the main loop: the characters of settings nobody read yet, their files, the hooks they name
 * and the characters of one path. */
const AT_ONCE = { text: 64_000, files: 32, hooks: 8, word: 512 };
/** Thrown by a look on the main loop that has more to do than that: it belongs in the worker. */
export const HEAVY: Error = new Error('too much to look up at once');
/** The characters of a path whose folders are looked at one by one. */
const LONG = 2_000;

/** Text of a file at its real place, null when there is none. It throws when one is there and nobody can read it whole. */
const textOf = (path: string): string | null => {
  const there = linkStat(path);
  if (!there.ok || !there.value.isFile()) return null;
  if (there.value.size > MOST_TEXT) throw new Error('too long to be settings');
  const text = readFileSync(literally(path), 'utf8');
  return text;
};
/** A value of git's settings, from its first line `text` on: quotes, escapes and a comment at its end. A `\` at the end of a line,
 * which is not in a comment, takes the next of `more` in. */
const valueOf = (text: string, more: () => string | undefined): string => {
  let [value, quoted] = ['', false];
  for (let line: string | undefined = text; line !== undefined; ) {
    let goes = false;
    for (let i = 0; i < line.length; i++) {
      const char = line.charAt(i);
      if (char === '\\' && i === line.length - 1) goes = true;
      else if (char === '\\') value += line.charAt(++i);
      else if (char === '"') quoted = !quoted;
      else if (!quoted && (char === '#' || char === ';')) break;
      else value += char;
    }
    line = goes ? more() : undefined;
  }
  return value.trim();
};
interface Said {
  readonly hooks: readonly string[];
  readonly includes: readonly string[];
}
/** What one file says of the hooks and of other files. A condition on an include is not weighed: it counts. */
const settingsIn = (text: string): Said => {
  const found = { hooks: [] as string[], includes: [] as string[] };
  // Most say neither. One with a section for each of many branches is long, and only the sections read here are taken apart.
  if (!/hookspath|include/i.test(text)) return found;
  for (const { 0: header, 1: section = '', index } of text.matchAll(/^[^\S\r\n\u2028\u2029]*\[\s*(core|include(?:if)?)\s*(?:"(?:[^"\\\n]|\\.)*"\s*)?\]/gim)) {
    const from = index + header.length;
    const next = text.slice(from).search(/\n[^\S\n]*\[/);
    const lines = text.slice(from, next < 0 ? undefined : from + next).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const [, name = '', start = ''] = /^\s*([\w-]+)\s*=(.*)$/.exec(lines[i] ?? '') ?? [];
      const said = valueOf(start, () => lines[++i]);
      if (section.toLowerCase() === 'core') {
        if (name.toLowerCase() === 'hookspath') found.hooks.push(said);
      } else if (name.toLowerCase() === 'path') found.includes.push(said);
      // Each is looked up at every request.
      if (found.hooks.length + found.includes.length > MOST_FILES) throw new Error('too many places in the settings');
    }
  }
  return found;
};
/** What each file said the last time, while nobody changed it: every request asks again about the same few. */
const read = new Map<string, { readonly mark: string; readonly said: Said }>();
const MOST_READ = 64;
const NOTHING: Said = { hooks: [], includes: [] };
const saidBy = (path: string, reads: (size: number) => void): Said => {
  const there = linkStat(path);
  if (!there.ok || !there.value.isFile()) return NOTHING;
  const { ino, size, mtimeMs, ctimeMs } = there.value;
  const mark = `${ino} ${size} ${mtimeMs} ${ctimeMs}`;
  const known = read.get(path);
  if (known?.mark === mark) return known.said;
  reads(size);
  const said = settingsIn(textOf(path) ?? '');
  if (read.size >= MOST_READ) read.clear();
  read.set(path, { mark, said });
  return said;
};

/** `landsAt` for the few files looked up here, which share their folders: each folder is looked at once, from the top. */
const lands = (): ((path: string) => string | null) => {
  const known = new Map<string, string | null>();
  const follow = (path: string): string | null => {
    const cut = path.lastIndexOf('/');
    const name = path.slice(cut + 1);
    if (cut < 3 || path.startsWith('//') || path.length > LONG || !/^[\w.-]*[\w-]$/.test(name) || NUL.test(name)) return landsAt(path, null);
    const way = land(path.slice(0, cut));
    if (way === null || way.startsWith('//')) return way;
    const place = `${way}/${name}`;
    const to = linkTarget(place);
    return (to.ok ? to.value === null : to.why === 'missing') ? place : landsAt(place, null);
  };
  const land = (path: string): string | null => {
    const seen = known.get(path);
    if (seen !== undefined) return seen;
    const at = follow(path);
    known.set(path, at);
    return at;
  };
  return land;
};

/** The full paths a word may stand for, counted from a folder. */
type Spell = (word: string, from: string | null) => string[];
interface Settings {
  readonly files: readonly string[];
  readonly hooks: readonly string[];
}
interface Closed {
  readonly places: readonly string[];
  /** Folders of repositories: closed whole, but for a folder inside with a `.git` of its own, which is somebody's work. */
  readonly repositories: readonly string[];
}
/** What says where git's own settings are. */
export const GIT_VARIABLES: readonly string[] = ['GIT_CONFIG_GLOBAL', 'XDG_CONFIG_HOME', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'USERPROFILE'];
export interface GitPlaces {
  /** Whether git would run, or read its settings from, a file whose real place this is. */
  runs(place: string): boolean;
  /** The same for a file by the name it was given, which may be a link in a folder of hooks. */
  names(path: string): boolean;
}
/**
 * `folder` is where the AI works, `written` the real places of all the files one request writes: together with what is there
 * they may make a folder a repository. A look throws when a file that says where the hooks are cannot be read, and `HEAVY` when
 * it is `atOnce` and has much to read.
 */
export function gitPlaces(folder: string | null, spell: Spell, variable: Var, written: readonly string[] = [], atOnce: boolean = false): GitPlaces {
  const land = lands();
  let left = AT_ONCE.text;
  const reads = (size: number): void => {
    left -= size;
    if (atOnce && left < 0) throw HEAVY;
  };
  /** The places on this PC a word may name, as it is written and where its links lead. What lies on a network is not asked. */
  const placesOf = (word: string, from: string | null): string[] => {
    if (word.length > MOST_WORD) throw new Error('too long to be a path');
    if (atOnce && word.length > AT_ONCE.word) throw HEAVY;
    return word === '' ? [] : [...new Set(spell(word, from).filter(absolute).flatMap((at) => [at, land(at) ?? at]))].filter((at) => !at.startsWith('//'));
  };
  const real = (path: string): string[] => {
    const at = land(path);
    return at === null || at.startsWith('//') ? [] : [at];
  };

  /** The hooks and the files of settings, with every file these include. */
  const settingsOf = (first: readonly string[]): Settings => {
    const waiting = [...first];
    const files = new Set<string>();
    const hooks: string[] = [];
    for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
      if (files.has(at)) continue;
      if (files.size >= MOST_FILES) throw new Error('too many files of settings');
      files.add(at);
      const [place] = real(at);
      if (place === undefined) continue;
      files.add(place);
      const said = saidBy(place, reads);
      hooks.push(...said.hooks);
      if (hooks.length > MOST_FILES) throw new Error('too many hooks in the settings');
      if (atOnce && (files.size > AT_ONCE.files || hooks.length > AT_ONCE.hooks)) throw HEAVY;
      for (const path of said.includes) waiting.push(...placesOf(path, at.slice(0, at.lastIndexOf('/'))));
    }
    return { files: [...files], hooks };
  };
  // Without a HOME, Git for Windows takes the home drive of a company's PC before the profile.
  const [drive, below] = [variable('HOMEDRIVE'), variable('HOMEPATH')];
  const homes = new Set([variable('HOME'), drive === null || below === null ? null : drive + below, variable('USERPROFILE')].flatMap((dir) => (dir === null || dir === '' ? [] : trimEndOf(unified(dir), '/'))));
  const config = variable('XDG_CONFIG_HOME');
  const starts = [...[...homes].map((dir) => `${dir}/.config`), ...(config === null ? [] : [config])].flatMap((dir) => placesOf(`${dir}/husky/init.sh`, null)).map(normal);
  const own = settingsOf(
    [variable('GIT_CONFIG_GLOBAL') ?? '', ...[...homes].flatMap((dir) => [`${dir}/.gitconfig`, `${dir}/.config/git/config`]), config === null ? '' : `${config}/git/config`].flatMap((path) => placesOf(path, null)),
  );
  /** Husky points git at a folder `_` of its own, whose hooks run the file of the same name beside it, and first its own start
   * file. Another folder of that name closes only itself, and never the project around it. */
  const husky = (hooks: string, from: string | null): string[] => {
    const beside = hooks.endsWith('/_') ? hooks.slice(0, -2) : null;
    if (beside === null || (from !== null && inside(normal(from), beside)) || !(beside.endsWith('/.husky') || linkStat(`${hooks}/h`).ok)) return [];
    return [beside, ...starts];
  };
  const closedBy = ({ files, hooks }: Settings, from: string | null): string[] => {
    const folders = hooks.flatMap((path) => placesOf(path, from)).map(normal);
    return [...files.map(normal), ...folders, ...folders.flatMap((path) => husky(path, from))];
  };
  const everywhere = closedBy(own, null);

  /** `folder` is worked on with these repositories: their folders, their settings, and their hooks where links lead. */
  const using = (repositories: readonly string[], dir: string, more: readonly string[]): Closed => {
    const { files, hooks } = settingsOf(repositories.flatMap((git) => [`${git}/config`, `${git}/config.worktree`]));
    const kept = repositories.flatMap((git) => [`${git}/hooks`, ...real(`${git}/hooks`)]);
    return { places: [...kept.map(normal), ...closedBy({ files, hooks: [...hooks, ...more] }, dir)], repositories: repositories.map(normal) };
  };
  /** A path as Windows opens it: no stream, and no dot or space at the end of a name. */
  const asOpened = (at: string): string => normal(at).split('/').map((name, i) => (i === 0 ? name : bare(name.split(':', 1)[0] ?? ''))).join('/');
  const making = written.map(asOpened);
  /** One of the files being written is this one, or lies in this folder. */
  const made = (path: string): boolean => making.some((place) => inside(place, asOpened(path)));
  const has = (path: string, kind: 'isFile' | 'isDirectory'): boolean => {
    const there = linkStat(path);
    return there.ok ? there.value[kind]() || there.value.isSymbolicLink() : made(path);
  };
  /** What git takes for a repository, there or once the files are written. Other folders have a `head` and `objects` too. */
  const isRepository = (dir: string): boolean => {
    const head = linkStat(`${dir}/HEAD`);
    if (!(head.ok ? head.value.isFile() || head.value.isSymbolicLink() : made(`${dir}/HEAD`))) return false;
    if (!has(`${dir}/commondir`, 'isFile') && !(has(`${dir}/objects`, 'isDirectory') && has(`${dir}/refs`, 'isDirectory'))) return false;
    // What it is to say is not known here.
    return made(`${dir}/HEAD`) || !head.ok || head.value.isSymbolicLink() || head.value.size > MOST_TEXT || /^(?:ref:\s*refs\/|[0-9a-fA-F]{40})/.test(textOf(`${dir}/HEAD`) ?? '');
  };
  const pointed = (git: string, dir: string | null): string[] =>
    [...new Set(placesOf(git, dir).flatMap((at) => [at, ...placesOf(real(`${at}/commondir`).map(textOf)[0]?.trim() ?? '', at)]))];
  /** What is closed because of this one folder: all of it when it is a repository's own, or what the repository worked on in it uses. */
  const closedIn = (dir: string): Closed => {
    if (isRepository(dir)) return using(pointed(dir, null), dir, []);
    const link = linkStat(`${dir}/.git`);
    if (!link.ok && link.why === 'failed') throw new Error('a repository nobody can read');
    if (!link.ok) return { places: [], repositories: [] };
    const [at] = real(`${dir}/.git`);
    if (at === undefined) return { places: [], repositories: [] };
    const pointer = link.value.isDirectory() ? at : (/^gitdir:([^\r\n]*)/.exec(textOf(at) ?? '')?.[1]?.trim() ?? at);
    // A worktree has a folder of its own, and shares the hooks and settings of the main one.
    return using(pointed(pointer, dir), dir, own.hooks);
  };
  const known = new Map<string, readonly Closed[]>();
  /** The same for a folder, by its real place, and all those around it. */
  const closedFrom = (dir: string): readonly Closed[] => {
    const seen = known.get(dir);
    if (seen) return seen;
    if (dir.split('/').length > MOST_FOLDERS) throw new Error('too deep');
    const cut = dir.lastIndexOf('/');
    const closed = [closedIn(dir), ...(cut < 0 ? [] : closedFrom(dir.slice(0, cut)))];
    known.set(dir, closed);
    return closed;
  };
  const works = new Map<string, boolean>();
  /** A worktree may be kept inside the bare repository it belongs to. */
  const inWork = (place: string, repository: string): boolean => {
    for (let cut = place.lastIndexOf('/'); cut > repository.length; cut = place.lastIndexOf('/', cut - 1)) {
      const dir = place.slice(0, cut);
      const is = works.get(dir) ?? linkStat(`${dir}/.git`).ok;
      works.set(dir, is);
      if (is) return true;
    }
    return false;
  };
  const closes = ({ places, repositories }: Closed, place: string): boolean => insideAny(place, places) || repositories.some((at) => inside(place, at) && !inWork(place, at));
  const here: readonly Closed[] = [{ places: everywhere, repositories: [] }, ...(folder === null ? [] : real(unified(folder)).flatMap(closedFrom))];
  const names = (path: string): boolean => here.some((closed) => closes(closed, normal(path)));
  return {
    names,
    runs(place) {
      if (place.startsWith('//') || !absolute(place)) return false;
      return names(place) || closedFrom(place.slice(0, place.lastIndexOf('/'))).some((closed) => closes(closed, normal(place)));
    },
  };
}
