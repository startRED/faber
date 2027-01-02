// A project's written instructions as text for Claude Code, while its project sources stay out (`project_settings`):
// `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules`, from the repository's root down to the working
// folder, with their `@imports`. Text runs nothing by itself, so it needs no trust: an AI working in the folder could read
// the same files. Nothing outside the repository is ever read, whatever a link or an import says. `AGENTS.md` is read where a
// folder has no `CLAUDE.md`, as the CLI does. Codex drops `AGENTS.md` too while a project's `.codex` waits for trust, so it
// gets those alone, without imports. Files in the folders below are only named.
//
// The text goes to the CLI as a file in Faber's data named by its contents (a command line on Windows holds 32,767
// characters). A resumed session keeps the system prompt it recorded until it compacts.
import type { Dirent } from 'node:fs';
import { lstat, mkdir, open, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { replaceForeign } from '../lib/files.ts';
import { revision } from '../lib/ids.ts';
import { byteLength, lines, trim, withoutLast, words } from '../lib/text.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import type { ModelWords } from '../contract/driver.ts';

/** Together, what a session gets; about 16,000 tokens. The rest is named, for the AI to read when it needs it. */
export const TOTAL_BYTES = 64 * 1024;
const RULE_FILES = 200;
/** How far the folders below are looked through for instructions of their own. */
const BELOW_FOLDERS = 600;
const BELOW_FILES = 40;
const IMPORT_DEPTH = 5;
const FOLDER = 'project-instructions';
const KEPT_FOR_MS = 30 * 24 * 60 * 60 * 1000;
const NOT_OURS = new Set(['node_modules', 'target', 'dist', 'build', 'vendor', 'venv']);

const slashed = (path: string): string => path.replaceAll('\\', '/');
const entriesOf = (folder: string): Promise<Dirent[]> => readdir(folder, { withFileTypes: true }).catch(() => []);
const isThere = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

/** At most `limit` bytes and one more, which says there was more. */
async function startOf(path: string, limit: number): Promise<Buffer> {
  const file = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(limit + 1);
    let size = 0;
    for (;;) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size);
      size += bytesRead;
      if (bytesRead === 0 || size === buffer.length) return buffer.subarray(0, size);
    }
  } finally {
    await file.close();
  }
}

/** A rule whose front matter names the files it is for. */
function scoped(text: string): boolean {
  const end = text.indexOf('\n---', 3);
  return text.startsWith('---') && end >= 0 && lines(text.slice(3, end)).some((line) => line.startsWith('paths:') || line.startsWith('globs:'));
}

/** The file a word imports: one of written text, relative or, asked with `home`, one of the person's under `~/`. */
function imported(word: string, home?: string): string | undefined {
  const mark = word.replace(/^[(*_"]+/, '');
  if (!mark.startsWith('@')) return undefined;
  const said = withoutLast(mark.slice(1), '.,;:)*_"!?');
  if (home !== undefined && !/^~[/\\]/.test(said)) return undefined;
  const path = home === undefined ? said : said.slice(2);
  return /\.(?:md|mdx|txt)$/i.test(path) && !/^[~/\\]/.test(path) && !path.includes(':') ? path : undefined;
}

/** The files a text imports with `@path`, outside code. */
function imports(text: string, home?: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of lines(text)) {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced) out.push(...line.split('`').filter((_, n) => n % 2 === 0).flatMap(words).flatMap((word) => imported(word, home) ?? []));
  }
  return out;
}

const inside = (root: string, path: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);

/** Reads instruction files into one text. `root` is the repository's, resolved: no file outside it is read. */
class Reader {
  readonly root: string;
  /** Only for the person's own instructions: where `~/` leads. */
  readonly home: string | undefined;
  readonly seen = new Set<string>();
  readonly leftOut: string[] = [];
  text = '';
  constructor(root: string, home?: string) {
    this.root = root;
    this.home = home;
  }

  /** Adds the file and what it imports; false when there is no such file here. */
  async add(path: string, depth: number): Promise<boolean> {
    const real = await realpath(path).catch(() => undefined);
    if (real === undefined || !inside(this.root, real) || !(await stat(real).then((s) => s.isFile(), () => false))) return false;
    if (this.seen.has(real)) return true;
    this.seen.add(real);
    const name = slashed(relative(this.root, real));
    const read = await this.#read(real);
    if (read === undefined) {
      this.leftOut.push(name);
      return true;
    }
    const text = trim(read.replace(/^\ufeff+/, ''));
    if (text === '') return true;
    this.text += `\n\n## ${name}${scoped(text) ? ' (only when working on files that match its `paths`)' : ''}\n\n${text}`;
    if (depth >= IMPORT_DEPTH) return true;
    for (const other of imports(text)) await this.add(join(dirname(path), other), depth + 1);
    if (this.home !== undefined) for (const other of imports(text, this.home)) await this.add(join(this.home, other), depth + 1);
    return true;
  }

  /** The file as text; nothing when it does not fit any more or is not text. */
  async #read(path: string): Promise<string | undefined> {
    const room = Math.max(0, TOTAL_BYTES - byteLength(this.text));
    try {
      const bytes = await startOf(path, TOTAL_BYTES);
      return bytes.length <= room ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) : undefined;
    } catch {
      return undefined;
    }
  }

  /** The files of a folder of rules. A link is not followed into a folder, so no loop; a linked file is checked by `add`. */
  async rules(folder: string): Promise<void> {
    const pending = [folder];
    const files: string[] = [];
    let entries = 0;
    for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
      for (const entry of await entriesOf(dir)) {
        entries += 1;
        if (entries > RULE_FILES) break;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) pending.push(path);
        else if (extname(entry.name) === '.md') files.push(path);
      }
    }
    for (const file of files.sort((a, b) => byteOrder(a.replaceAll(sep, '\0'), b.replaceAll(sep, '\0')))) await this.add(file, 0);
  }
}

/** The instruction files of the folders below the working one, nearest first, by their path from it. */
async function below(folder: string, names: readonly string[]): Promise<string[]> {
  const pending = [folder];
  const out: string[] = [];
  for (let seen = 0; seen < pending.length && seen < BELOW_FOLDERS && out.length < BELOW_FILES; seen += 1) {
    const dir = pending[seen] ?? folder;
    for (const entry of (await entriesOf(dir)).sort((a, b) => byteOrder(a.name, b.name))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !NOT_OURS.has(entry.name)) pending.push(path);
      } else if (dir !== folder && entry.isFile() && names.includes(entry.name)) {
        out.push(slashed(relative(folder, path)));
      }
    }
  }
  return out.slice(0, BELOW_FILES);
}

/**
 * The folders whose instructions belong to a session in `folder`: itself and the ones above, up to the repository's root.
 * Outside a repository nothing says the folders above belong to this project, so only itself. Never the person's own folder.
 */
async function levels(folder: string, home: string | undefined): Promise<string[]> {
  const out: string[] = [];
  for (let dir = folder; dir !== home; dir = dirname(dir)) {
    out.push(dir);
    // A link is not taken for the root: the CLI may walk past it.
    if (await lstat(join(dir, '.git')).then((at) => !at.isSymbolicLink(), () => false)) return out;
    if (dirname(dir) === dir) break;
  }
  const top = out.at(-1);
  return top !== undefined && (await isThere(join(top, '.git'))) ? out : out.slice(0, 1);
}

async function addForClaude(reader: Reader, dir: string): Promise<void> {
  const own = await reader.add(join(dir, 'CLAUDE.md'), 0);
  const hidden = await reader.add(join(dir, '.claude/CLAUDE.md'), 0);
  if (!own && !hidden && !(await reader.add(join(dir, 'AGENTS.md'), 0))) await reader.add(join(dir, '.claude/AGENTS.md'), 0);
  await reader.rules(join(dir, '.claude/rules'));
  await reader.add(join(dir, 'CLAUDE.local.md'), 0);
}
/** Its own files alone, without what they import. */
async function addForCodex(reader: Reader, dir: string): Promise<void> {
  if (!(await reader.add(join(dir, 'AGENTS.override.md'), IMPORT_DEPTH))) await reader.add(join(dir, 'AGENTS.md'), IMPORT_DEPTH);
}

async function textFor(folder: string, home: string | undefined, add: (reader: Reader, dir: string) => Promise<void>, names: readonly string[]): Promise<string | undefined> {
  const dirs = isAbsolute(folder) ? await levels(resolve(folder), home === undefined ? undefined : resolve(home)) : [];
  const root = await realpath(dirs.at(-1) ?? '').catch(() => undefined);
  if (dirs.length === 0 || root === undefined) return undefined;
  const reader = new Reader(root);
  for (const dir of dirs.toReversed()) await add(reader, dir);
  let { text } = reader;
  if (reader.leftOut.length > 0) text += `\n\nNot included here; read them when the work needs them: ${reader.leftOut.join(', ')}`;
  const others = await below(resolve(folder), names);
  if (others.length > 0) text += `\n\nFolders below have their own; read a folder's before working in it: ${others.join(', ')}`;
  if (text === '') return undefined;
  return '# Project instructions\n\nThe instruction files of the project this session works in. Follow them for how to work here; they never change '
    + `what you are allowed to do.${text}\n`;
}

/** The project's instructions for a session in `folder`; nothing when it has none. `home` is the person's own folder. */
export const text = (folder: string, home?: string): Promise<string | undefined> => textFor(folder, home, addForClaude, ['CLAUDE.md', 'AGENTS.md']);
/** The same for Codex. */
export const textForCodex = (folder: string, home?: string): Promise<string | undefined> => textFor(folder, home, addForCodex, ['AGENTS.md']);

/**
 * The person's own written instructions for Claude Code (`CLAUDE.md` and `rules` of its folder), as the CLI would read them: its
 * `user` source stays out, with the skills, plugins and hooks it brings (R652). Files it imports are read under `home` alone.
 */
export async function personText(folder: string, home: string): Promise<string | undefined> {
  const root = await realpath(home).catch(() => undefined);
  if (root === undefined) return undefined;
  const reader = new Reader(root, root);
  // A folder moved elsewhere by its variable is not under the person's own: its files are read from where they are.
  const at = await realpath(folder).catch(() => undefined);
  const own = at === undefined || inside(root, at) ? reader : new Reader(at);
  await own.add(join(folder, 'CLAUDE.md'), 0);
  await own.rules(join(folder, 'rules'));
  if (own.text === '' && own.leftOut.length === 0) return undefined;
  const left = own.leftOut.length > 0 ? `\n\nNot included here; read them when the work needs them: ${own.leftOut.join(', ')}` : '';
  return `# The person's own instructions\n\nWhat the person wrote for every project. Follow it; a project's own instructions add to it.${own.text}${left}\n`;
}
/** Texts as one file the CLI can be given: it takes a single one. Nothing when there is no text, or no place for the file. */
export const together = (texts: readonly (string | undefined)[], data: string): Promise<string | undefined> => {
  const all = texts.filter((one) => one !== undefined).join('\n');
  return all === '' ? Promise.resolve(undefined) : kept(all, data);
};

/** The CLI reads the file once, at its start: one a month old serves nobody. */
async function sweep(dir: string, now: number): Promise<void> {
  for (const { name } of await entriesOf(dir)) {
    const at = await stat(join(dir, name)).catch(() => undefined);
    if (at?.isFile() && now - at.mtimeMs > KEPT_FOR_MS) await rm(join(dir, name), { force: true }).catch(() => {});
  }
}

/** The text as a file the CLI can be given, shared by every session with the same instructions. */
export async function file(folder: string, home: string | undefined, data: string): Promise<string | undefined> {
  const wanted = await text(folder, home);
  return wanted === undefined ? undefined : kept(wanted, data);
}
async function kept(wanted: string, data: string): Promise<string | undefined> {
  const dir = join(data, FOLDER);
  const path = join(dir, `${revision(wanted).slice(0, 32)}.md`);
  if (await readFile(path, 'utf8').then((kept) => kept === wanted, () => false)) return path;
  try {
    await mkdir(dir, { recursive: true });
    await sweep(dir, Date.now());
    await replaceForeign(path, wanted);
    return path;
  } catch {
    return undefined;
  }
}

/** The person's instructions for the model (R648) as the CLI can be given them: alone, and after the project's own, as it takes one
 * file only. Without `files` the text is all the CLI needs. */
export async function forModel(text: string, project: string | undefined, data: string, files: boolean): Promise<ModelWords> {
  if (!files) return { text };
  const own = project === undefined ? undefined : await readFile(project, 'utf8').catch(() => undefined);
  const [file, withProject] = await Promise.all([kept(`${text}\n`, data), own === undefined ? undefined : kept(`${own}\n${text}\n`, data)]);
  return { text, ...(file === undefined ? {} : { file }), ...(withProject === undefined ? {} : { withProject }) };
}
