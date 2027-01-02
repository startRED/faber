// A whole project for one picture: every file of it, which file uses which, and which folders hold what nobody here wrote. Read
// from the files themselves: no model, no command and no link followed. It runs in the worker, once per opening of the map
// (ui/ProjectAtlas.tsx), and keeps nothing. Where each thing sits is the screen's own work (ui/atlas-layout.ts).
import type { Dirent } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { isPythonHome } from '../lib/files.ts';
import { asciiLower, byCodePoint, trim } from '../lib/text.ts';
import type { AtlasFile, AtlasForeign } from '../shared/engine.ts';

/** Folders that hold nothing of the project's own and that everybody knows: dependencies, builds and caches. */
const SKIP = new Set('node_modules target dist dist-test build out coverage __pycache__ venv env obj'.split(' '));
/** What a project only keeps: the map says it is there and leaves it out, or a year of logs would be most of the picture. */
const KEPT = /^(?:logs?|te?mp|cache|caches|worktrees?|backups?(?:[-_ ].*)?|bkp)$/i;
/** Every file is on the map, so the search finds it and a click reaches it: the limits are only for a folder that is no project. */
const MOST_FILES = 20_000;
const MOST_ENTRIES = 80_000;
const MOST_DEPTH = 24;
/** What is read for the links: a bigger file is generated or data. */
const MOST_BYTES = 256 * 1024;
const MOST_TOTAL = 24 << 20;
/** Names of what was left out that the map tells. */
const MOST_LEFT = 24;
/** Links one file tells of. */
const MOST_USES = 40;

/** Folders whose name says that others wrote what is in them. */
const BROUGHT = /^(?:vendor|third[-_ ]?party|externals?|extern|bower_components|site-packages|pods|carthage)$/i;
/** What a compiler, an installer or a game engine writes. */
const PROGRAM = /\.(?:dll|exe|so|dylib|pdb|lib|class|jar|nupkg|whl|pyc|xnb|pak|vpk|uasset|wasm|asar|msi|cab|node|winmd)$/i;
/** A file a bundler names after its contents, or made small for a browser: `index-c9f3a1b2.js`, `app.min.css`. */
const BUNDLED = /\.min\.(?:js|css)$|\.(?:js|css|mjs)\.map$|(?<!\w)(?=\w*\d)(?=\w*[a-z])\w{8,}\.(?:js|css|mjs)$/i;
/** From how many files, and which share of them, a folder is a program somebody else made. */
const FOREIGN_FROM = 20;
const FOREIGN_SHARE = 0.6;
/** This share of the files written in the same minutes is a copy or a checkout being made, not work. */
const AT_ONCE = 0.3;
const NEAR = 2 * 60_000;

const CODE = new Set('ts tsx js jsx mjs cjs mts cts vue svelte astro py rs lua luau cs java kt kts gd go rb php c h cpp hpp cc swift dart html css scss less json tscn tres xml yml yaml toml md'.split(' '));
/** Languages whose files are named after the class they hold, and that name other classes with no path. */
const NAMED = new Set(['cs', 'java', 'kt', 'gd']);
const ending = (path: string): string => asciiLower(posix.extname(path).slice(1));
const stem = (path: string): string => posix.basename(path, posix.extname(path));

/** The plain folder names a `.gitignore` leaves out. What it says with wildcards is not read: an ignored picture or video is
 * often just what the person wants to see. */
const ignored = async (root: string): Promise<Set<string>> => {
  const meta = await lstat(join(root, '.gitignore')).catch(() => undefined);
  if (!meta?.isFile() || meta.size > MOST_BYTES) return new Set();
  const text = await readFile(join(root, '.gitignore'), 'utf8').catch(() => '');
  // `/saves` and `app/saves` are one place; `saves` is every folder of that name, kept as `*/saves`.
  return new Set(text.split('\n').flatMap((line) => {
    const [, first, path] = /^(\/?)([\w.-]+(?:\/[\w.-]+)*)\/?$/.exec(trim(line)) ?? [];
    return path === undefined ? [] : [first || path.includes('/') ? path : `*/${path}`];
  }));
};

interface Found {
  path: string;
  bytes: number;
  /** When it was last written. */
  at: number;
}
interface Walked {
  files: Found[];
  cut: boolean;
  /** Folders left out. */
  left: string[];
}
async function walk(root: string): Promise<Walked> {
  const out: string[] = [];
  const skipped = await ignored(root);
  const left: string[] = [];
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
      for (const entry of entries) {
        seen += 1;
        if (out.length >= MOST_FILES || seen > MOST_ENTRIES) {
          cut = true;
          break;
        }
        const path = dir === '' ? entry.name : `${dir}/${entry.name}`;
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (SKIP.has(entry.name) || (built && entry.name === 'bin')) continue;
          if (KEPT.test(entry.name) || skipped.has(path) || skipped.has(`*/${entry.name}`)) left.push(path);
          else next.push(path);
        } else if (entry.isFile() && !skipped.has(path) && !skipped.has(`*/${entry.name}`)) out.push(path);
      }
    }
    level = next;
  }
  const files: Found[] = [];
  for (let at = 0; at < out.length; at += 128)
    files.push(...(await Promise.all(out.slice(at, at + 128).map(async (path) => {
      const meta = await lstat(join(root, path)).catch(() => undefined);
      return { path, bytes: meta?.size ?? 0, at: Math.floor(meta?.mtimeMs ?? 0) };
    }))));
  return { files, cut, left: left.slice(0, MOST_LEFT) };
}

/**
 * The folders nobody of this project wrote, the outermost of each: libraries brought in, and a program or a game that is there
 * ready-made. They stay on the map, in the background, and their files are not read for links.
 */
export function foreignIn(paths: readonly string[]): AtlasForeign[] {
  const all = new Map<string, number>();
  const made = new Map<string, number>();
  const brought = new Set<string>();
  for (const path of paths) {
    const parts = path.split('/');
    const odd = PROGRAM.test(path) || BUNDLED.test(path) || parts.slice(0, -1).some((part) => BROUGHT.test(part));
    for (let n = 1; n < parts.length; n += 1) {
      const dir = parts.slice(0, n).join('/');
      all.set(dir, (all.get(dir) ?? 0) + 1);
      if (odd) made.set(dir, (made.get(dir) ?? 0) + 1);
      if (BROUGHT.test(parts[n - 1]!)) brought.add(dir);
    }
  }
  const is = (dir: string): boolean => brought.has(dir) || (all.get(dir)! >= FOREIGN_FROM && (made.get(dir) ?? 0) >= all.get(dir)! * FOREIGN_SHARE);
  const found = [...all.keys()].filter((dir) => is(dir)).sort((a, b) => a.length - b.length || byCodePoint(a, b));
  const out: AtlasForeign[] = [];
  for (const dir of found) if (!out.some((one) => dir.startsWith(`${one.at}/`))) out.push({ at: dir, files: all.get(dir)! });
  return out;
}

/** The time each file was worked on; 0 for the ones that came all at once, with a copy or a download of the project. */
export function workedAt(times: readonly number[]): number[] {
  const counts = new Map<number, number>();
  for (const at of times) {
    const minute = Math.floor(at / 60_000);
    counts.set(minute, (counts.get(minute) ?? 0) + 1);
  }
  const at = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (!at || times.length < FOREIGN_FROM) return [...times];
  const from = at[0] * 60_000;
  const near = (one: number): boolean => one >= from - NEAR && one < from + 60_000 + NEAR;
  return times.filter(near).length >= times.length * AT_ONCE ? times.map((one) => (near(one) ? 0 : one)) : [...times];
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
  files: AtlasFile[];
  foreign: AtlasForeign[];
  cut: boolean;
  /** Folders the map leaves out: copies, backups and logs. */
  left: string[];
}
export async function atlasOf(root: string): Promise<Scanned> {
  const { files: found, cut, left } = await walk(root);
  const paths = found.map(({ path }) => path);
  const foreign = foreignIn(paths);
  const own = (path: string): boolean => !foreign.some(({ at }) => path.startsWith(`${at}/`));
  const known = knownOf(paths);
  const uses: number[][] = paths.map(() => []);
  let total = 0;
  // Small files first: the links of many say more than the words of one.
  const readable = found.map(({ path, bytes }, n) => ({ n, path, bytes })).filter(({ path, bytes }) => CODE.has(ending(path)) && bytes > 0 && bytes <= MOST_BYTES && own(path)).sort((a, b) => a.bytes - b.bytes);
  for (let at = 0; at < readable.length && total < MOST_TOTAL; at += 32) {
    const some = readable.slice(at, at + 32);
    const texts = await Promise.all(some.map(({ path }) => readFile(join(root, path), 'utf8').catch(() => '')));
    for (const [i, { n, path, bytes }] of some.entries()) {
      total += bytes;
      uses[n] = usesIn(path, texts[i]!, known);
    }
  }
  const times = workedAt(found.map(({ at }) => at));
  return { files: found.map(({ path, bytes }, n): AtlasFile => ({ path, bytes, at: times[n]!, uses: uses[n]! })), foreign, cut, left };
}
