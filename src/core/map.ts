// Faber's project map (R146): what a project has, read from its code by small extractors, each entry tied to the file and
// line it came from. Nothing in it is written by an AI. A project's agent gets a short index through the `map` tool and
// looks details up by kind and words, so it extends what exists instead of building a second one.
//
// The extractors go language by language: Rust (exports, Tauri commands, a `Settings` struct), TypeScript and JavaScript
// (exports, screen files, browser storage keys, the English locale's text keys) and `package.json` scripts.
import { constants, type Dirent } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { byCodePoint, lines as textLines, trim, trimStart, words } from '../lib/text.ts';

/** The name both drivers give the call, whatever the CLI calls it. */
export const TOOL = 'Map';
/** The tool as Codex knows it, and as Faber's MCP server lists it to Claude Code. */
export const NAME = 'map';
/** The tool as Claude Code names it: `mcp__<server>__<tool>`. */
export const CLAUDE_NAME = 'mcp__faber__map';

/** Folders that hold no source of the project's own: dependencies, builds and caches. */
const SKIP = ['node_modules', 'target', 'dist', 'dist-test', 'build', 'out', 'vendor', 'coverage', '__pycache__'];
/** A larger tree is read up to here, so one call stays well under a second. */
const MOST_FILES = 20_000;
/** Entries of any kind one scan visits, read files or not. */
const MOST_ENTRIES = 200_000;
/** Folders below the project's own. */
export const MOST_DEPTH = 32;
/** A file this big is generated or data, not source. */
const MOST_BYTES = 1 << 20;
/** Text one scan holds at once. */
const MOST_TOTAL = 64 << 20;
/** Entries one scan keeps: far more than an index needs, and a few tens of MB at most. */
const MOST_ITEMS = 100_000;
/** Entries one lookup lists; the rest are counted. */
const SHOWN = 60;

const DESCRIPTION =
  'Lists what this project has, read from its code, each with file and line: the commands its screen may call, settings, screen texts, browser-storage keys, screen files, package scripts and module exports. Call it with nothing for a short index, then with a kind, words to look for, or both. Look here before you add a setting, command, text or screen, so you extend what exists instead of adding a second way.';

export type Kind = 'command' | 'setting' | 'text' | 'stored' | 'screen' | 'script' | 'export';
const KINDS: readonly Kind[] = ['command', 'setting', 'text', 'stored', 'screen', 'script', 'export'];

const ABOUT: Record<Kind, string> = {
  command: 'commands the screen may call',
  setting: 'fields of the stored settings',
  text: 'text keys of the English locale',
  stored: 'keys kept in browser storage',
  screen: 'screen files',
  script: 'package scripts',
  export: 'names modules export',
};

const schema = () => ({
  additionalProperties: false,
  properties: {
    kind: { description: 'Only entries of this kind.', enum: [...KINDS], type: 'string' },
    query: { description: "Words that each entry's name or file must contain, in any case.", type: 'string' },
  },
  type: 'object',
});

/** The tool as a Codex `dynamicTools` entry. */
export const codexTool = () => ({ description: DESCRIPTION, inputSchema: schema(), name: NAME, type: 'function' });

/** The tool as Faber's MCP server lists it to Claude Code. */
export const mcpTool = () => ({ description: DESCRIPTION, inputSchema: schema(), name: NAME });

/** One thing the project has, where it is written. */
export interface Item {
  kind: Kind;
  name: string;
  /** Relative to the project's folder, with `/`. */
  file: string;
  /** 1-based. */
  line: number;
}

type Push = (kind: Kind, name: string, line: number) => void;

/**
 * Everything the extractors find in `root`, by kind, then file, then line. A storage key written in several places is
 * listed once, where it first appears.
 */
export async function scan(root: string): Promise<Item[]> {
  const files: [string, string][] = [];
  await walk(root, '', 0, { entries: 0, bytes: 0 }, files);
  return extract(files);
}

/** `scan` of files already read, as (relative path, text). */
export function extract(files: readonly (readonly [string, string])[]): Item[] {
  const prefixes = new Set(
    files
      .filter(([rel]) => isScript(rel) && !isTestFile(rel))
      .flatMap(([, text]) => storageCalls(text))
      .flatMap(([key]) => prefixOf(key) ?? []),
  );
  const ordered = [...prefixes].sort(byCodePoint);
  let items: Item[] = [];
  for (const [rel, text] of files) {
    const push: Push = (kind, name, line) => {
      if (items.length < MOST_ITEMS) items.push({ kind, name, file: rel, line });
    };
    if (rel.endsWith('.rs')) {
      if (!isTestFile(rel)) rust(text, push);
    } else if (isScript(rel)) {
      scripts(rel, text, ordered, push);
    } else if (rel === 'package.json' || rel.endsWith('/package.json')) {
      packageFile(text, push);
    }
    if (isLocale(rel)) for (const [name, line] of textKeys(text)) push('text', name, line);
  }
  items.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || byCodePoint(a.file, b.file) || a.line - b.line);
  const seen = new Set<string>();
  items = items.filter((i) => i.kind !== 'stored' || (!seen.has(i.name) && seen.add(i.name)));
  return items;
}

/** What one scan may still visit and read. */
interface Budget {
  entries: number;
  bytes: number;
}

/**
 * The project's files the extractors read, with their text: no hidden folder, no dependency or build folder, no link,
 * only plain files, within the budget's limits however many entries a folder holds.
 */
// shortcut: a file swapped for a link between the type check and the read is read through it; the agent that asks is in full
// access and can read that file itself, so it learns nothing it could not, and the read is still capped.
async function walk(root: string, dir: string, depth: number, budget: Budget, out: [string, string][]): Promise<void> {
  if (depth > MOST_DEPTH) return;
  let entries: Dirent[];
  try {
    entries = await readdir(join(root, dir), { withFileTypes: true });
  } catch {
    return;
  }
  entries = entries.slice(0, Math.max(MOST_ENTRIES - budget.entries, 0));
  budget.entries += entries.length;
  entries.sort((a, b) => byCodePoint(a.name, b.name));
  for (const entry of entries) {
    if (out.length >= MOST_FILES || budget.bytes >= MOST_TOTAL) return;
    const name = entry.name;
    if (name.startsWith('.') || entry.isSymbolicLink()) continue;
    const rel = dir === '' ? name : `${dir}/${name}`;
    if (entry.isDirectory()) {
      if (!SKIP.includes(name)) await walk(root, rel, depth + 1, budget, out);
      continue;
    }
    const wanted = name.endsWith('.rs') || name === 'package.json' || isScript(name) || isLocaleFile(name);
    if (!entry.isFile() || !wanted) continue;
    const text = await readCapped(join(root, rel));
    if (text === null) continue;
    budget.bytes += Buffer.byteLength(text);
    out.push([rel, text.replaceAll('\r\n', '\n')]);
  }
}

/**
 * A plain text file of at most `MOST_BYTES`, however much it grows while it is read. Where the system has the flags, it is
 * opened without following a link and without waiting (a pipe put in its place cannot hold the scan).
 */
async function readCapped(path: string): Promise<string | null> {
  try {
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      if (!(await file.stat()).isFile()) return null;
      const bytes = Buffer.alloc(MOST_BYTES + 1);
      let length = 0;
      while (length < bytes.length) {
        const { bytesRead } = await file.read(bytes, length, bytes.length - length, null);
        if (bytesRead === 0) break;
        length += bytesRead;
      }
      if (length > MOST_BYTES) return null;
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
    } finally {
      await file.close();
    }
  } catch {
    return null;
  }
}

const isScript = (rel: string): boolean =>
  ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte'].some((e) => rel.endsWith(e)) && !rel.endsWith('.d.ts');

/** A check, a test or a story: what it names is not something the project has. */
function isTestFile(rel: string): boolean {
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  return rel.startsWith('tests/') || rel.includes('/tests/') || ['.test.', '.spec.', '.check.', '.stories.'].some((m) => name.includes(m));
}

const isLocaleFile = (name: string): boolean => ['en.ts', 'en.js', 'en.json', 'en-US.json', 'en-us.json'].includes(name);

/** The English locale, in a `locales`, `i18n`, `lang` or `translations` folder. */
function isLocale(rel: string): boolean {
  const all = rel.split('/');
  const name = all.at(-1) ?? '';
  return isLocaleFile(name) && ['locales', 'i18n', 'lang', 'translations'].includes(all.at(-2) ?? '');
}

/** The name an item starts with: letters, digits and `_`. */
const ident = (text: string): string => /^[\p{Alphabetic}\p{N}_]*/u.exec(text)?.[0] ?? '';

function camel(snake: string): string {
  return snake
    .split('_')
    .map((part, i) => {
      const [first, ...rest] = Array.from(part);
      return first === undefined ? '' : `${i > 0 ? first.toUpperCase() : first}${rest.join('')}`;
    })
    .join('');
}

const stripped = (text: string, prefix: string): string | null => (text.startsWith(prefix) ? text.slice(prefix.length) : null);
const past = (text: string, prefix: string): string => stripped(text, prefix) ?? text;

function rust(text: string, push: Push): void {
  const lines = textLines(text);
  lines.forEach((line, i) => {
    // Only items at the top of a file: an indented `pub fn` is a method.
    const pub = stripped(line, 'pub ');
    if (pub !== null) {
      const rest = past(pub, 'async ');
      for (const keyword of ['fn ', 'struct ', 'enum ', 'trait ', 'const ', 'type ']) {
        const after = stripped(rest, keyword);
        const name = after === null ? '' : ident(after);
        if (name !== '') push('export', name, i + 1);
      }
    }
    const trimmed = trim(line);
    if (trimmed.startsWith('pub struct Settings ') || trimmed.startsWith('struct Settings ')) settings(lines, i, push);
    const handler = line.indexOf('generate_handler![');
    if (handler >= 0) commandList(lines, i, handler + 'generate_handler!['.length, push);
    if (line.startsWith('table! {')) table(lines, i, push);
  });
}

/** The fields of a `Settings` struct, as they are stored: camelCase when serde renames them so. */
function settings(lines: readonly string[], at: number, push: Push): void {
  const camelCase = lines.slice(Math.max(at - 4, 0), at).some((l) => l.includes('rename_all = "camelCase"'));
  // What the field's own `#[serde(...)]` says: the name it is stored under, or that it is never stored.
  let renamed: string | null = null;
  let skipped = false;
  for (let i = at + 1; i < lines.length; i++) {
    const trimmed = trim(lines[i] as string);
    if (trimmed.startsWith('}')) return;
    const args = stripped(trimmed, '#[serde(');
    if (args !== null) {
      for (const arg of args.replace(/(?<!\)\])(\)\])+$/, '').split(',').map(trim)) {
        skipped ||= arg === 'skip' || arg === 'skip_serializing';
        const rename = stripped(arg, 'rename');
        const value = rename === null ? null : stripped(trimStart(rename), '=');
        if (value !== null) renamed = trim(value).replace(/^"+|(?<!")"+$/g, '');
      }
      continue;
    }
    const field = past(trimmed, 'pub ');
    const name = ident(field);
    if (name !== '' && trimStart(field.slice(name.length)).startsWith(':')) {
      const stored: string = renamed ?? (camelCase ? camel(name) : name);
      renamed = null;
      if (!skipped) push('setting', stored, i + 1);
      skipped = false;
    }
  }
}

/** The commands in `generate_handler![...]`, from `start` on line `at`. One behind a test-only `#[cfg(...)]` is left out. */
function commandList(lines: readonly string[], at: number, start: number, push: Push): void {
  let testOnly = false;
  for (let i = at; i < lines.length; i++) {
    let line = i === at ? (lines[i] as string).slice(start) : (lines[i] as string);
    // An attribute holds a `]` of its own, so it is read before the list's end is looked for.
    if (trim(line).startsWith('#[')) {
      testOnly = line.includes('test') && !line.includes('not(');
      continue;
    }
    const end = line.indexOf(']');
    if (end >= 0) line = line.slice(0, end);
    for (const piece of line.split(',').map(trim).filter((p) => p !== '')) {
      const name = piece.split('::').at(-1) ?? piece;
      const skip = testOnly;
      testOnly = false;
      if (!skip && name !== '' && ident(name) === name) push('command', name, i + 1);
    }
    if (end >= 0) return;
  }
}

/**
 * The commands in the host's `table! { ... }`, one per `<Kind> <Reach> fn name(` line, until the block's closing brace at
 * the start of a line. One behind a test-only `#[cfg(...)]` is left out.
 */
function table(lines: readonly string[], at: number, push: Push): void {
  let testOnly = false;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i] as string;
    if (line.startsWith('}')) return;
    const trimmed = trim(line);
    if (trimmed.startsWith('#[cfg(')) {
      testOnly = trimmed.includes('test') && !trimmed.includes('not(');
      continue;
    }
    const split = trimmed.indexOf(' fn ');
    if (split < 0 || !['Read', 'Write', 'StartsTurn', 'Window'].includes(trimmed.slice(0, split).split(' ')[0] as string)) continue;
    const name = ident(trimmed.slice(split + 4));
    const skip = testOnly;
    testOnly = false;
    if (!skip && name !== '') push('command', name, i + 1);
  }
}

const KEYWORDS = ['function* ', 'function ', 'const ', 'let ', 'var ', 'class ', 'abstract class ', 'interface ', 'type ', 'enum '];

function scripts(rel: string, text: string, prefixes: readonly string[], push: Push): void {
  if (isTestFile(rel)) return;
  if (['.tsx', '.jsx', '.vue', '.svelte'].some((e) => rel.endsWith(e))) push('screen', rel, 1);
  const all = textLines(text);
  all.forEach((line, i) => {
    const exported = stripped(line, 'export ');
    if (exported === null) return;
    const rest = past(past(exported, 'default '), 'async ');
    for (const keyword of KEYWORDS) {
      const after = stripped(rest, keyword);
      const name = after === null ? '' : ident(after);
      if (name !== '') {
        push('export', name, i + 1);
        break;
      }
    }
  });
  // A key used straight in a storage call, and every literal that starts like the keys the project builds.
  for (const [key, line] of storageCalls(text)) push('stored', key, line);
  all.forEach((line, i) => {
    for (const prefix of prefixes) {
      for (let at = line.indexOf(prefix); at >= 0; at = line.indexOf(prefix, at + prefix.length)) {
        if (at === 0 || !'\'"`'.includes(line[at - 1] as string)) continue;
        const key = /^[\p{Alphabetic}\p{N}._-]*/u.exec(line.slice(at))?.[0] ?? '';
        // Only a whole literal, or the literal start of a template: never the cut front of a longer key.
        const next = line[at + key.length];
        if (next !== undefined && '\'"`$'.includes(next)) push('stored', key, i + 1);
      }
    }
  });
}

/**
 * The literal first argument of each `localStorage` or `sessionStorage` call, and its line. A key built at run time keeps
 * only its literal start (`'faber.choice.' + id` gives `faber.choice.`).
 */
function storageCalls(text: string): [string, number][] {
  const out: [string, number][] = [];
  textLines(text).forEach((line, i) => {
    for (const call of ['Storage.getItem(', 'Storage.setItem(', 'Storage.removeItem(']) {
      for (let at = line.indexOf(call); at >= 0; at = line.indexOf(call, at + call.length)) {
        const rest = trimStart(line.slice(at + call.length));
        const quote = rest[0];
        if (quote !== "'" && quote !== '"' && quote !== '`') continue;
        const key = rest.slice(1).split(quote)[0]?.split('$')[0] ?? '';
        if (key !== '') out.push([key, i + 1]);
      }
    }
  });
  return out;
}

/** The part of a key before and with its first dot: the project's own key prefix (`faber.`). */
function prefixOf(key: string): string | null {
  const at = key.indexOf('.');
  return at > 0 ? key.slice(0, at + 1) : null;
}

/** The quoted keys of a flat locale (`'composer.send': 'Send',` or `"composer.send": "Send"`). */
// shortcut: flat keys only, which is how Faber and most Vite apps write them; a nested JSON locale lists its top keys.
function textKeys(text: string): [string, number][] {
  return textLines(text).flatMap((line, i): [string, number][] => {
    const trimmed = trimStart(line);
    const quote = trimmed[0];
    if (quote !== "'" && quote !== '"') return [];
    const end = trimmed.indexOf(quote, 1);
    return end >= 0 && trimStart(trimmed.slice(end + 1)).startsWith(':') ? [[trimmed.slice(1, end), i + 1]] : [];
  });
}

/** The `scripts` of a package.json, their names in the order Rust lists them, or null when it has none. */
export function packageScripts(text: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const found = (parsed as Record<string, unknown>)['scripts'];
  if (typeof found !== 'object' || found === null || Array.isArray(found)) return null;
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => byCodePoint(a, b)));
}

function packageFile(text: string, push: Push): void {
  const found = packageScripts(text);
  if (!found) return;
  const all = textLines(text);
  // Each script's line is looked for inside the `scripts` object, so a key of the same name above it is not taken.
  const start = Math.max(all.findIndex((l) => l.includes('"scripts"')), 0);
  // An object lists names that are whole numbers first, so the order is made again.
  for (const name of Object.keys(found).sort(byCodePoint)) {
    const key = `"${name}"`;
    const at = all.findIndex((l, i) => i >= start && stripped(trimStart(l), key) !== null && trimStart(trimStart(l).slice(key.length)).startsWith(':'));
    push('script', `npm run ${name}`, at < 0 ? start + 1 : at + 1);
  }
}

/** What the agent reads for one call: the index with no arguments, or the entries a kind and words pick. */
export function answer(items: readonly Item[], input: unknown): [boolean, string] {
  const read = (key: string): string => {
    const value = typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[key] : undefined;
    return typeof value === 'string' ? value : '';
  };
  const word = read('kind');
  const kind = KINDS.find((k) => k === word);
  if (word !== '' && kind === undefined) return [false, `There is no kind "${word}". The kinds are: ${KINDS.join(', ')}.`];
  const wanted = words(read('query')).map((w) => w.toLowerCase());
  if (kind === undefined && wanted.length === 0) return [true, index(items)];
  const found = items.filter((i) => {
    const hay = `${i.name} ${i.file}`.toLowerCase();
    return (kind === undefined || i.kind === kind) && wanted.every((w) => hay.includes(w));
  });
  if (found.length === 0) return [true, 'Nothing in the map matches. Call it with nothing to see what it holds.'];
  const out = found.slice(0, SHOWN).map((i) => `${i.kind} ${i.name} — ${i.file}:${i.line}`);
  if (found.length > SHOWN) out.push(`(${found.length - SHOWN} more: add words to narrow it)`);
  return [true, out.join('\n')];
}

/** Each kind with its count and the files that hold the most of it. */
function index(items: readonly Item[]): string {
  const out = [
    'The project map, read from the code of this folder. Call it again with a kind, words, or both, for the entries with their files and lines.',
  ];
  for (const kind of KINDS) {
    const files = new Map<string, number>();
    let total = 0;
    for (const item of items) {
      if (item.kind !== kind) continue;
      files.set(item.file, (files.get(item.file) ?? 0) + 1);
      total++;
    }
    if (total === 0) continue;
    const ranked = [...files].sort((a, b) => b[1] - a[1] || byCodePoint(a[0], b[0]));
    const top = kind === 'screen' ? [] : ranked.slice(0, 3).map(([file]) => file);
    const more = files.size > 3 ? ` and ${files.size - 3} more files` : '';
    const place = top.length ? `, in ${top.join(', ')}${more}` : '';
    out.push(`- ${kind} (${total}): ${ABOUT[kind]}${place}`);
  }
  if (out.length === 1) return 'Faber found nothing it can read in this folder: it reads Rust, TypeScript, JavaScript and package.json.';
  return out.join('\n');
}
