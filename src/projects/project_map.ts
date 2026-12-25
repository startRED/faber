// Compact project map handed once at project session start (R602): a fast, deterministic, zero-model, zero-shell snapshot
// of stack, top-level layout, entry points and key configs, bounded to `MAX_MAP_BYTES` and cached by a structural
// fingerprint so an unchanged project is not scanned again.
//
// Security: every path component is checked with `lstat` and no link or junction is followed; only allowlisted ASCII names
// are written, never the repository's prose or its commands.

import { createHash } from 'node:crypto';
import type { BigIntStats, Dirent } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { byCodePoint, trim } from '../core/text.ts';

export const MAX_MAP_BYTES = 1500;
const MANIFEST_MAX = 128 * 1024;
const CACHE_CAP = 32;

const SKIP_DIRS = new Set(
  'node_modules target dist dist-test build out vendor coverage __pycache__ .git .faber .venv venv .next .nuxt'.split(' '),
);
const KEY_CONFIGS = new Set(
  (
    'package.json tsconfig.json Cargo.toml pyproject.toml requirements.txt go.mod Makefile Dockerfile docker-compose.yml ' +
    'docker-compose.yaml vite.config.ts vite.config.js vite.config.mjs next.config.ts next.config.js next.config.mjs ' +
    'AGENTS.md CLAUDE.md'
  ).split(' '),
);
const ENTRY_CANDIDATES = (
  'index.html src/main.rs src/lib.rs src/main.ts src/main.tsx src/main.js src/index.ts src/index.tsx src/index.js src/App.tsx ' +
  'src/App.jsx app/page.tsx app/layout.tsx pages/index.tsx pages/index.js server.js server.ts app.py main.py main.go cmd/main.go'
).split(' ');
const STACK_DEPENDENCIES = [
  ['typescript', 'TypeScript'],
  ['react', 'React'],
  ['solid-js', 'SolidJS'],
  ['next', 'Next.js'],
  ['vite', 'Vite'],
  ['vue', 'Vue'],
  ['svelte', 'Svelte'],
  ['express', 'Express'],
  ['tailwindcss', 'Tailwind'],
  ['electron', 'Electron'],
] as const;

export interface ProjectMap {
  stack: string[];
  topDirs: string[];
  entryPoints: string[];
  configs: string[];
  fingerprint: string;
}

/** A link and a junction answer `isSymbolicLink`, so neither is ever a directory or a file here. */
const stats = (file: string): Promise<BigIntStats | undefined> => lstat(file, { bigint: true }).catch(() => undefined);
const isPlainFile = async (file: string): Promise<boolean> => (await stats(file))?.isFile() ?? false;
const entries = (folder: string): Promise<Dirent[]> => readdir(folder, { withFileTypes: true }).catch((): Dirent[] => []);

/** The file at `relative` under `root`, when no step to it is a link and nothing in the name leaves the folder. */
async function safeRelativeFile(root: string, relative: string): Promise<string | undefined> {
  if (relative === '' || /[\\:]/.test(relative) || relative.startsWith('/')) return undefined;
  const all = relative.split('/');
  const parts = all.filter((part) => part !== '' && part !== '.');
  if (all[0] === '.' || parts.length === 0 || parts.includes('..')) return undefined;
  let current = root;
  for (const [at, part] of parts.entries()) {
    current = path.join(current, part);
    const found = await stats(current);
    if (found === undefined || !(at + 1 === parts.length ? found.isFile() : found.isDirectory())) return undefined;
  }
  return current;
}

async function readSmallFile(root: string, relative: string): Promise<string | undefined> {
  const file = await safeRelativeFile(root, relative);
  if (file === undefined) return undefined;
  try {
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(MANIFEST_MAX + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      if (length > MANIFEST_MAX) return undefined;
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, length));
    } finally {
      await handle.close();
    }
  } catch {
    return undefined;
  }
}

/** Keeps prose and instructions in a crafted folder name out of the map. */
const safeDirName = (name: string): boolean => /^(?!\.)[A-Za-z0-9._-]{1,32}$/.test(name);

/** A `main` of `package.json` as a plain relative path, or nothing. */
export function safeEntry(raw: string): string | undefined {
  const entry = trim(raw).replace(/^(?:\.\/)+/, '');
  if (!/^[A-Za-z0-9._/-]{1,64}$/.test(entry) || entry.includes('..') || entry.startsWith('/')) return undefined;
  return entry === '.' || entry.startsWith('./') ? undefined : entry;
}

/** Sorted top-level names and kinds, with the size and time of each manifest. */
export async function fingerprint(root: string): Promise<string | undefined> {
  if (!((await stats(root))?.isDirectory() ?? false)) return undefined;
  let lines: string[] = [];
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return undefined;
  }
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const found = await stats(path.join(root, name));
    if (found === undefined || !(found.isDirectory() || found.isFile())) continue;
    const extra = found.isFile() && KEY_CONFIGS.has(name) ? `:${found.size}:${found.mtimeNs}` : '';
    lines.push(`${found.isDirectory() ? 'd' : 'f'}:${name}${extra}`);
  }
  lines = lines.sort(byCodePoint).slice(0, 512);
  for (const candidate of ENTRY_CANDIDATES)
    if ((await safeRelativeFile(root, candidate)) !== undefined) lines.push(`e:${candidate}`);
  const hash = createHash('sha256');
  for (const line of lines) hash.update(`${line}\n`);
  return hash.digest('hex');
}

const property = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.hasOwn(value, name)
    ? (value as Record<string, unknown>)[name]
    : undefined;

async function scanWith(root: string, print: string): Promise<ProjectMap> {
  const stack = new Set<string>();
  const entryPoints = new Set<string>();
  const topDirs: string[] = [];
  const configs: string[] = [];
  for (const entry of await entries(root)) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && safeDirName(entry.name)) topDirs.push(entry.name);
    } else if (entry.isFile() && KEY_CONFIGS.has(entry.name)) configs.push(entry.name);
  }

  const manifest = await readSmallFile(root, 'package.json');
  if (manifest !== undefined) {
    let parsed: { value: unknown } | undefined;
    try {
      parsed = { value: JSON.parse(manifest) };
    } catch {
      parsed = undefined;
    }
    if (parsed !== undefined) {
      const pkg = parsed.value;
      stack.add('Node.js');
      for (const [dependency, label] of STACK_DEPENDENCIES)
        if (['dependencies', 'devDependencies'].some((key) => property(property(pkg, key), dependency) !== undefined))
          stack.add(label);
      const main = property(pkg, 'main');
      const entry = typeof main === 'string' ? safeEntry(main) : undefined;
      if (entry !== undefined && (await safeRelativeFile(root, entry)) !== undefined) entryPoints.add(entry);
    }
  }
  const has = (name: string) => isPlainFile(path.join(root, name));
  if (await has('tsconfig.json')) stack.add('TypeScript');
  if (await has('Cargo.toml')) stack.add('Rust');
  if ((await has('pyproject.toml')) || (await has('requirements.txt'))) stack.add('Python');
  if (await has('go.mod')) stack.add('Go');
  if ((await has('Dockerfile')) || (await has('docker-compose.yml'))) stack.add('Docker');
  for (const candidate of ENTRY_CANDIDATES)
    if ((await safeRelativeFile(root, candidate)) !== undefined) entryPoints.add(candidate);

  return {
    stack: [...stack].sort(byCodePoint).slice(0, 8),
    topDirs: topDirs.sort(byCodePoint).slice(0, 10),
    entryPoints: [...entryPoints].sort(byCodePoint).slice(0, 8),
    configs: configs.sort(byCodePoint).slice(0, 8),
    fingerprint: print,
  };
}

/** Scans a project root without starting anything or following links. */
export async function scan(root: string): Promise<ProjectMap | undefined> {
  const print = await fingerprint(root);
  return print === undefined ? undefined : scanWith(root, print);
}

/** The map as plain text of at most `MAX_MAP_BYTES`, safe inside a fence. */
export function render(map: ProjectMap): string {
  const lines = (
    [
      ['Stack', map.stack],
      ['Folders', map.topDirs],
      ['Entry points', map.entryPoints],
      ['Key files', map.configs],
    ] as const
  ).flatMap(([title, values]) => (values.length === 0 ? [] : [`- ${title}: ${values.join(', ')}`]));
  let out = '';
  for (const line of lines) {
    const next = out === '' ? line.replaceAll('```', '') : `${out}\n${line.replaceAll('```', '')}`;
    if (Buffer.byteLength(next) > MAX_MAP_BYTES) break;
    out = next;
  }
  return out;
}

const cache = new Map<string, { print: string; rendered: string }>();

/** The rendered map of `root`, scanned again only when its structure changed; nothing for an unreadable or empty folder. */
export async function renderCached(root: string): Promise<string | undefined> {
  const print = await fingerprint(root);
  if (print === undefined) return undefined;
  const kept = cache.get(root);
  if (kept?.print === print) return kept.rendered || undefined;
  const rendered = render(await scanWith(root, print));
  if (cache.size >= CACHE_CAP && !cache.has(root)) cache.clear();
  cache.set(root, { print, rendered });
  return rendered || undefined;
}
