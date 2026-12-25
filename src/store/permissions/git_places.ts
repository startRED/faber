// What git runs without being asked: the hooks and settings of a repository, wherever it keeps them. A repository's own folder
// may have any name (a bare one, `--separate-git-dir`), `core.hooksPath` puts the hooks anywhere, and a setting may come from
// a file another one includes. Nothing here starts git: its settings are read as text.
import { readFileSync } from 'node:fs';
import { linkStat, literally } from './disk.ts';
import { landsAt } from './links.ts';
import { absolute, inside, insideAny, normal, unified, type Var } from './places.ts';

/** More than any settings file, folder or list of includes a person has. */
const MOST_TEXT = 1_000_000;
const MOST_FOLDERS = 256;
const MOST_FILES = 64;

/** Text of a file at its real place, null when there is none. It throws when one is there and nobody can read it whole. */
const textOf = (path: string): string | null => {
  const there = linkStat(path);
  if (!there.ok || !there.value.isFile()) return null;
  if (there.value.size > MOST_TEXT) throw new Error('too long to be settings');
  const text = readFileSync(literally(path), 'utf8');
  return text;
};
/** A value of git's settings: quotes, escapes and a comment at its end. */
const valueOf = (text: string): string => {
  let [value, quoted] = ['', false];
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === '\\') value += text.charAt(++i);
    else if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '#' || char === ';')) break;
    else value += char;
  }
  return value.trim();
};
/** What one file says of the hooks and of other files. A condition on an include is not weighed: it counts. */
const settingsIn = (text: string): { hooks: string[]; includes: string[] } => {
  const found: { hooks: string[]; includes: string[] } = { hooks: [], includes: [] };
  // Most say neither, and one with a section for each of many branches is long.
  if (!/hookspath|include/i.test(text)) return found;
  let section = '';
  for (const line of text.replace(/^\ufeff/, '').replace(/\\\r?\n/g, '').split(/\r?\n/)) {
    const header = /^\s*\[\s*([\w.-]+)\s*(?:"(?:[^"\\]|\\.)*")?\s*\]/.exec(line);
    if (header) section = (header[1] ?? '').toLowerCase();
    const [, name = '', value = ''] = /^\s*([\w-]+)\s*=(.*)$/.exec(header ? line.slice(header[0].length) : line) ?? [];
    if (section === 'core' && name.toLowerCase() === 'hookspath') found.hooks.push(valueOf(value));
    if (/^include(if)?$/.test(section) && name.toLowerCase() === 'path') found.includes.push(valueOf(value));
  }
  return found;
};

/** `landsAt` for the few files looked up here, which share their folders: each folder is followed once. */
const lands = (): ((path: string) => string | null) => {
  const folders = new Map<string, string | null>();
  return (path) => {
    const cut = path.lastIndexOf('/');
    const name = path.slice(cut + 1);
    if (cut < 3 || path.startsWith('//') || !/^[\w.-]*[\w-]$/.test(name)) return landsAt(path, null);
    const dir = path.slice(0, cut);
    const way = folders.has(dir) ? (folders.get(dir) ?? null) : landsAt(dir, null);
    folders.set(dir, way);
    if (way === null || way.startsWith('//')) return way;
    const place = `${way}/${name}`;
    const own = linkStat(place);
    return own.ok ? (own.value.isSymbolicLink() ? landsAt(place, null) : place) : own.why === 'missing' ? place : null;
  };
};

/** The full paths a word may stand for, counted from a folder. */
type Spell = (word: string, from: string | null) => string[];
interface Settings {
  readonly files: readonly string[];
  readonly hooks: readonly string[];
}
export interface GitPlaces {
  /** Whether git would run, or read its settings from, a file whose real place this is. */
  runs(place: string): boolean;
  /** The same for a file by the name it was given, which may be a link in a folder of hooks. */
  names(path: string): boolean;
}
/** `folder` is where the AI works. A look throws when a file that says where the hooks are cannot be read. */
export function gitPlaces(folder: string | null, spell: Spell, read: Var): GitPlaces {
  const land = lands();
  /** The places on this PC a word may name, as it is written and where its links lead. What lies on a network is not asked. */
  const placesOf = (word: string, from: string | null): string[] =>
    word === '' ? [] : [...new Set(spell(word, from).filter(absolute).flatMap((at) => [at, land(at) ?? at]))].filter((at) => !at.startsWith('//'));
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
      if (files.size === MOST_FILES) throw new Error('too many files of settings');
      files.add(at);
      const said = settingsIn(real(at).map(textOf)[0] ?? '');
      hooks.push(...said.hooks);
      for (const path of said.includes) waiting.push(...placesOf(path, at.slice(0, at.lastIndexOf('/'))));
    }
    return { files: [...files], hooks };
  };
  const homes = new Set([read('HOME'), read('USERPROFILE')].flatMap((dir) => (dir === null ? [] : unified(dir))));
  const config = read('XDG_CONFIG_HOME');
  const starts = [...[...homes].map((dir) => `${dir}/.config`), ...(config === null ? [] : [config])].flatMap((dir) => placesOf(`${dir}/husky/init.sh`, null)).map(normal);
  const own = settingsOf(
    [read('GIT_CONFIG_GLOBAL') ?? '', ...[...homes].flatMap((dir) => [`${dir}/.gitconfig`, `${dir}/.config/git/config`]), config === null ? '' : `${config}/git/config`].flatMap((path) => placesOf(path, null)),
  );
  /** Husky points git at a folder `_` of its own, whose hooks run the file of the same name beside it, and first its own start file. */
  const husky = (hooks: string): string[] => (hooks.endsWith('/_') ? [hooks.slice(0, -2), ...starts] : []);
  const closedBy = ({ files, hooks }: Settings, from: string | null): string[] => {
    const folders = hooks.flatMap((path) => placesOf(path, from)).map(normal);
    return [...files.map(normal), ...folders, ...folders.flatMap(husky)];
  };
  const everywhere = closedBy(own, null);

  /** What is closed because of this one folder: all of it when it is a repository's own, or what the repository worked on in it uses. */
  const closedIn = (dir: string): string[] => {
    if (linkStat(`${dir}/HEAD`).ok && linkStat(`${dir}/objects`).ok) return [normal(dir), ...closedBy(settingsOf([`${dir}/config`]), dir)];
    const link = linkStat(`${dir}/.git`);
    if (!link.ok && link.why === 'failed') throw new Error('a repository nobody can read');
    if (!link.ok) return [];
    const [at] = real(`${dir}/.git`);
    if (at === undefined) return [];
    const pointer = link.value.isDirectory() ? at : (/^gitdir:([^\r\n]*)/.exec(textOf(at) ?? '')?.[1]?.trim() ?? at);
    // A worktree has a folder of its own, and shares the hooks and settings of the main one.
    const all = [...new Set(placesOf(pointer, dir).flatMap((git) => [git, ...placesOf(real(`${git}/commondir`).map(textOf)[0]?.trim() ?? '', git)]))];
    const settings = settingsOf(all.flatMap((git) => [`${git}/config`, `${git}/config.worktree`]));
    return [...all.map(normal), ...closedBy({ files: settings.files, hooks: [...settings.hooks, ...own.hooks] }, dir)];
  };
  const known = new Map<string, readonly string[]>();
  /** The same for a folder, by its real place, and all those around it. */
  const closedFrom = (dir: string): readonly string[] => {
    const seen = known.get(dir);
    if (seen) return seen;
    if (dir.split('/').length > MOST_FOLDERS) throw new Error('too deep');
    const cut = dir.lastIndexOf('/');
    const closed = [...closedIn(dir), ...(cut < 0 ? [] : closedFrom(dir.slice(0, cut)))];
    known.set(dir, closed);
    return closed;
  };
  const here = [...everywhere, ...(folder === null ? [] : real(unified(folder)).flatMap(closedFrom))];
  const names = (path: string): boolean => insideAny(normal(path), here);
  return {
    names,
    runs(place) {
      if (place.startsWith('//') || !absolute(place)) return false;
      return names(place) || closedFrom(place.slice(0, place.lastIndexOf('/'))).some((closed) => inside(normal(place), closed));
    },
  };
}
