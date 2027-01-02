// The whole project for one picture: its parts (folders, split where most of the work is), the files of each and which file uses
// which, read from the files themselves. No model, no command and no link followed. It runs in the worker, once per opening of
// the map (ui/ProjectAtlas.tsx), and keeps nothing.
import type { Dirent } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { isPythonHome } from '../lib/files.ts';
import { asciiLower, byCodePoint, trim } from '../lib/text.ts';
import type { AtlasArea, AtlasFile } from '../shared/engine.ts';

/** Folders that hold nothing of the project's own: dependencies, builds and caches. */
const SKIP = new Set('node_modules target dist dist-test build out vendor coverage __pycache__ venv env obj'.split(' '));
/** What a project only keeps: the map says it is there and leaves it out, or a year of logs would be most of the picture. */
const KEPT = /^(?:logs?|te?mp|cache|caches|worktrees?|backups?(?:[-_ ].*)?|bkp)$/i;
const MOST_FILES = 6000;
/** Files one folder puts on the map; the rest of it is counted. */
const MOST_IN_FOLDER = 300;
const MOST_ENTRIES = 60_000;
const MOST_DEPTH = 24;
/** What is read for the links: a bigger file is generated or data. */
const MOST_BYTES = 256 * 1024;
const MOST_TOTAL = 24 << 20;
/** Parts one picture holds, and files it draws. The rest is counted. */
export const MOST_AREAS = 18;
export const MOST_DRAWN = 450;
/** Names of what was left out that the map tells. */
const MOST_LEFT = 12;
/** A part with more than this share of the work is shown as the folders in it. */
const TOO_BIG = 0.22;
/** A part that big is opened even when the picture is full: the smallest ones then share one place. */
const OPENED = 5;
/** Links one file tells of. */
const MOST_USES = 40;
/** A folder this small stays inside the one that holds it. */
const SMALL = 3;
/** The part of every folder that did not fit. */
export const REST = '*';

const CODE = new Set('ts tsx js jsx mjs cjs mts cts vue svelte astro py rs lua luau cs java kt kts gd go rb php c h cpp hpp cc swift dart html css scss less json tscn tres xml yml yaml toml md'.split(' '));
/** Languages whose files are named after the class they hold, and that name other classes with no path. */
const NAMED = new Set(['cs', 'java', 'kt', 'gd']);
/** What a file says of where the work is: a folder of a thousand pictures is not a bigger part than the code that uses them. */
const WORDS = new Set(['md', 'txt', 'json', 'xml', 'yml', 'yaml', 'toml']);
const worth = (path: string): number => (WORDS.has(ending(path)) ? 0.4 : CODE.has(ending(path)) ? 1 : 0.08);
const ending = (path: string): string => asciiLower(posix.extname(path).slice(1));
const stem = (path: string): string => posix.basename(path, posix.extname(path));

interface Found {
  path: string;
  bytes: number;
}
/** The plain folder names a `.gitignore` leaves out: what it says with wildcards is not read. */
const ignored = async (root: string): Promise<Set<string>> => {
  const meta = await lstat(join(root, '.gitignore')).catch(() => undefined);
  if (!meta?.isFile() || meta.size > MOST_BYTES) return new Set();
  const text = await readFile(join(root, '.gitignore'), 'utf8').catch(() => '');
  return new Set(text.split('\n').flatMap((line) => /^\/?([\w.-]+(?:\/[\w.-]+)*)\/?$/.exec(trim(line))?.[1] ?? []));
};

interface Walked {
  files: Found[];
  cut: boolean;
  /** Folders left out, and the files of a full folder that were only counted. */
  left: string[];
  more: Map<string, number>;
}
async function walk(root: string): Promise<Walked> {
  const out: string[] = [];
  const skipped = await ignored(root);
  const left: string[] = [];
  const more = new Map<string, number>();
  let seen = 0;
  let cut = false;
  // Wide before deep, so a project cut short still shows all of its parts.
  let level = [''];
  for (let depth = 0; level.length > 0 && depth <= MOST_DEPTH; depth += 1) {
    const next: string[] = [];
    for (const dir of level) {
      const entries = (await readdir(join(root, dir), { withFileTypes: true }).catch((): Dirent[] => [])).sort((a, b) => byCodePoint(a.name, b.name));
      // A linked copy of a repository has a file where the repository has a folder; a browser keeps its profile beside `Local State`.
      if (dir !== '' && (entries.some((one) => (one.name === '.git' && one.isFile()) || one.name === 'Local State') || isPythonHome(entries.map((one) => one.name)))) {
        left.push(dir);
        continue;
      }
      const built = entries.some((one) => one.name.endsWith('.csproj'));
      let inFolder = 0;
      for (const entry of entries) {
        seen += 1;
        if (out.length >= MOST_FILES || seen > MOST_ENTRIES) {
          cut = true;
          break;
        }
        const path = dir === '' ? entry.name : `${dir}/${entry.name}`;
        if (entry.name.startsWith('.') || entry.isSymbolicLink() || skipped.has(path)) continue;
        if (entry.isDirectory()) {
          if (SKIP.has(entry.name) || skipped.has(entry.name) || (built && entry.name === 'bin')) continue;
          if (KEPT.test(entry.name)) left.push(path);
          else next.push(path);
        } else if (entry.isFile()) {
          inFolder += 1;
          if (inFolder > MOST_IN_FOLDER) more.set(dir, (more.get(dir) ?? 0) + 1);
          else out.push(path);
        }
      }
    }
    level = next;
  }
  const files: Found[] = [];
  for (let at = 0; at < out.length; at += 64)
    files.push(...(await Promise.all(out.slice(at, at + 64).map(async (path) => ({ path, bytes: (await lstat(join(root, path)).catch(() => undefined))?.size ?? 0 })))));
  return { files, cut, left: left.slice(0, MOST_LEFT), more };
}

/** The part of each file, by folder: the biggest folder is opened into the ones in it while there is room for them. */
export function areasOf(paths: readonly string[]): string[] {
  const areas = new Map<string, string[]>();
  const put = (at: string, path: string): void => {
    const held = areas.get(at);
    if (held) held.push(path);
    else areas.set(at, [path]);
  };
  const childOf = (at: string, path: string): string | undefined => {
    const rest = at === '' ? path : path.slice(at.length + 1);
    const cut = rest.indexOf('/');
    return cut < 0 ? undefined : posix.join(at, rest.slice(0, cut));
  };
  for (const path of paths) put(childOf('', path) ?? '', path);
  const weigh = (held: readonly string[]): number => held.reduce((sum, path) => sum + worth(path), 0);
  const all = weigh(paths);
  const whole = new Set<string>(['']);
  for (;;) {
    const biggest = [...areas].filter(([at]) => !whole.has(at)).map(([at, held]) => ({ at, held, weight: weigh(held) })).sort((x, y) => y.weight - x.weight || byCodePoint(x.at, y.at))[0];
    if (!biggest || biggest.weight <= Math.max(SMALL * 2, all * TOO_BIG)) break;
    const { at, held } = biggest;
    const inside = new Map<string, number>();
    for (const path of held) {
      const child = childOf(at, path);
      if (child !== undefined) inside.set(child, (inside.get(child) ?? 0) + worth(path));
    }
    const room = MOST_AREAS - areas.size;
    const opened = new Set([...inside].filter(([, n]) => n >= SMALL).sort(([a, x], [b, y]) => y - x || byCodePoint(a, b)).slice(0, Math.max(room, OPENED)).map(([child]) => child));
    whole.add(at);
    if (opened.size === 0) continue;
    areas.delete(at);
    for (const path of held) {
      const child = childOf(at, path);
      put(child !== undefined && opened.has(child) ? child : at, path);
    }
  }
  const order = [...areas].map(([at, held]) => [at, weigh(held)] as const).sort(([a, x], [b, y]) => y - x || byCodePoint(a, b));
  const kept = new Set(order.slice(0, order.length > MOST_AREAS ? MOST_AREAS - 1 : MOST_AREAS).map(([at]) => at));
  const of = new Map<string, string>();
  for (const [at, held] of areas) for (const path of held) of.set(path, kept.has(at) ? at : REST);
  return paths.map((path) => of.get(path)!);
}

/** The files `text` names: by a path in quotes, or by what the language writes instead of one. */
export function usesIn(path: string, text: string, known: Known): number[] {
  const kind = ending(path);
  const dir = posix.dirname(path);
  const out = new Set<number>();
  const add = (at: number | undefined) => at !== undefined && out.add(at);
  for (const [, , written] of text.matchAll(/(["'`(])((?:res:\/\/|@\/|~\/|\.{0,2}\/)?[\w@.-][\w@./ -]{0,180})(?=["'`)?#])/g)) {
    const plain = written!.replace(/^(?:res:\/\/|@\/|~\/)/, '');
    if (!/[/.]/.test(plain)) continue;
    add(known.at(posix.normalize(posix.join(dir, plain))) ?? (plain.startsWith('.') ? undefined : (known.at(posix.normalize(plain)) ?? known.at(posix.join('src', plain)))));
  }
  if (kind === 'py')
    for (const [, dots, from, one] of text.matchAll(/^[ \t]*(?:from\s+(\.*)([\w.]*)\s+import\s+(\w+)|import\s+[\w.]+)/gm)) {
      const base = dots ? posix.join(dir, '../'.repeat(dots.length - 1)) : '';
      const at = posix.normalize(posix.join(base, (from ?? '').replaceAll('.', '/')));
      add(known.at(posix.join(at, one ?? '')) ?? known.at(at) ?? known.at(posix.join(dir, at)));
    }
  if (kind === 'py') for (const [, name] of text.matchAll(/^[ \t]*import\s+([\w.]+)/gm)) add(known.at(name!.replaceAll('.', '/')) ?? known.at(posix.join(dir, name!.replaceAll('.', '/'))));
  if (kind === 'rs') {
    for (const [, name] of text.matchAll(/^[ \t]*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/gm)) add(known.at(posix.join(dir, name!)) ?? known.at(posix.join(dir, name!, 'mod')) ?? known.at(posix.join(dir, stem(path), name!)));
    const crate = /^(?:.*\/)?src(?=\/)/.exec(path)?.[0];
    if (crate) for (const [, name] of text.matchAll(/\bcrate::(\w+(?:::\w+)*)/g)) {
      const parts = name!.split('::');
      for (let n = parts.length; n > 0; n -= 1) {
        const at = known.at(posix.join(crate, ...parts.slice(0, n))) ?? known.at(posix.join(crate, ...parts.slice(0, n), 'mod'));
        if (at !== undefined) { add(at); break; }
      }
    }
  }
  if (kind === 'lua' || kind === 'luau') for (const [, name] of text.matchAll(/\brequire\s*\(?[^()\n]*?(\w+)["'\])]*\s*\)/g)) add(known.named('lua', name!));
  if (NAMED.has(kind)) for (const [name] of text.matchAll(/\b[A-Z]\w{2,60}\b/g)) add(known.named(kind, name));
  return [...out].filter((at) => known.paths[at] !== path).slice(0, MOST_USES);
}
export interface Known {
  readonly paths: readonly string[];
  /** The file at a path, written with its ending or without, or the one that opens the folder there. */
  at(path: string): number | undefined;
  /** The one file of a language with this name. Two with one name say nothing. */
  named(kind: string, name: string): number | undefined;
}
export function knownOf(paths: readonly string[]): Known {
  const exact = new Map<string, number>();
  const bare = new Map<string, number>();
  const names = new Map<string, number>();
  for (const [n, path] of paths.entries()) {
    const kind = ending(path);
    exact.set(path, n);
    const short = path.slice(0, path.length - posix.extname(path).length);
    if (CODE.has(kind) && !bare.has(short)) bare.set(short, n);
    if (/^(?:index|__init__|init)$/.test(stem(path)) && !bare.has(posix.dirname(path))) bare.set(posix.dirname(path), n);
    const family = kind === 'luau' ? 'lua' : kind;
    if (family === 'lua' || NAMED.has(family)) {
      // Roblox writes `Name.server.lua`: the name is what stands before the first point.
      const key = `${family} ${stem(path).split('.')[0]}`;
      names.set(key, names.has(key) ? -1 : n);
    }
  }
  return {
    paths,
    // TypeScript may write the ending the file gets once built.
    at: (path) => exact.get(path) ?? bare.get(path) ?? (/\.[cm]?jsx?$/.test(path) ? bare.get(path.replace(/\.[cm]?jsx?$/, '')) : undefined),
    named: (kind, name) => { const n = names.get(`${kind} ${name}`); return n === undefined || n < 0 ? undefined : n; },
  };
}

export interface Scanned {
  areas: AtlasArea[];
  files: AtlasFile[];
  total: number;
  cut: boolean;
  /** Folders the map leaves out: copies, backups and logs. */
  left: string[];
}
/** `first` are the files the notes and the last conversations name: they are drawn whatever their size. */
export async function atlasOf(root: string, first: readonly string[]): Promise<Scanned> {
  const { files: found, cut, left, more } = await walk(root);
  const paths = found.map(({ path }) => path);
  const known = knownOf(paths);
  const uses: number[][] = paths.map(() => []);
  let total = 0;
  // Small files first: the links of many say more than the words of one.
  const readable = found.map(({ path, bytes }, n) => ({ n, path, bytes })).filter(({ path, bytes }) => CODE.has(ending(path)) && bytes > 0 && bytes <= MOST_BYTES).sort((a, b) => a.bytes - b.bytes);
  for (let at = 0; at < readable.length && total < MOST_TOTAL; at += 32) {
    const some = readable.slice(at, at + 32);
    const texts = await Promise.all(some.map(({ path }) => readFile(join(root, path), 'utf8').catch(() => '')));
    for (const [i, { n, path, bytes }] of some.entries()) {
      total += bytes;
      uses[n] = usesIn(path, texts[i]!, known);
    }
  }
  const at = areasOf(paths);
  const used = paths.map(() => 0);
  for (const list of uses) for (const n of list) used[n]! += 1;
  const named = new Set(first.map(asciiLower));
  const weight = (n: number): number => (named.has(asciiLower(paths[n]!)) ? 1e6 : 0) + used[n]! * 4 + uses[n]!.length + Math.log2(found[n]!.bytes + 2);
  const held = Map.groupBy(paths.keys(), (n) => at[n]!);
  const size = (all: readonly number[]): number => all.reduce((sum, n) => sum + worth(paths[n]!), 0);
  const order = [...held].map(([area, all]) => ({ area, all, size: size(all) })).sort((x, y) => y.size - x.size || byCodePoint(x.area, y.area));
  const sizes = order.reduce((sum, one) => sum + one.size, 0);
  const extra = new Map<string, number>();
  for (const [dir, n] of more) {
    const area = at[paths.findIndex((path) => posix.dirname(path) === (dir === '' ? '.' : dir))]!;
    extra.set(area, (extra.get(area) ?? 0) + n);
  }
  const drawn: number[] = [];
  const areas = order.map(({ area, all, size }, n): AtlasArea => {
    // A small project shows all it has; in a big one each part gets room by what it holds.
    const room = paths.length <= MOST_DRAWN ? all.length : Math.max(8, Math.floor((MOST_DRAWN * size) / Math.max(sizes, 1)));
    const shown = all.toSorted((a, b) => weight(b) - weight(a) || byCodePoint(paths[a]!, paths[b]!)).slice(0, room);
    for (const one of shown) { drawn.push(one); at[one] = String(n); }
    return { at: area, files: all.length + (extra.get(area) ?? 0) };
  });
  const place = new Map(drawn.map((n, i) => [n, i]));
  const files = drawn.map((n): AtlasFile => ({ path: paths[n]!, bytes: found[n]!.bytes, area: Number(at[n]), uses: uses[n]!.flatMap((to) => place.get(to) ?? []) }));
  // Links between parts are counted over every file, drawn or not.
  const areaOf = new Map(order.flatMap(({ all }, n) => all.map((one) => [one, n] as const)));
  const links = new Map<string, { from: number; to: number; count: number }>();
  for (const [n, list] of uses.entries()) for (const to of list) {
    const [a, b] = [areaOf.get(n)!, areaOf.get(to)!];
    if (a === b) continue;
    const key = `${a} ${b}`;
    const link = links.get(key);
    if (link) link.count += 1;
    else links.set(key, { from: a, to: b, count: 1 });
  }
  for (const { from, to, count } of links.values()) (areas[from]!.uses ??= []).push({ to, count });
  return { areas, files, total: areas.reduce((sum, one) => sum + one.files, 0), cut, left };
}
