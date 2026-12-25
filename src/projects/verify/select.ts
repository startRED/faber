// What a check reads, found from the command itself, so a fast verify runs only the checks a change can affect. The project
// declares commands, not paths. A false "unchanged" is the worst bug, so only a tool whose inputs are fixed by its nature
// selects (a formatter reads its language, a type checker its scripts); a script runs what `package.json` says it runs, and
// any other command reads every file and always runs.
import { readFile, stat } from 'node:fs/promises';
import { asciiLower, lines, withoutLast, words } from '../../lib/text.ts';
import { asText, field, isRecord } from '../../lib/json.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import { ancestors, join, relative, WINDOWS } from '../../store/permissions/path.ts';

/** The files a check depends on: endings (`.rs`) and file names (`Cargo.toml`), or every file. */
export type Watch = 'all' | readonly string[];

/** `cargo fmt` formats the `.rs` files of the members its `Cargo.toml` files list. */
export const RUST_FORMAT: Watch = ['.rs', 'Cargo.toml', 'rustfmt.toml', '.rustfmt.toml'];
/** A type checker or a script linter reads the script files and its JSON configuration (and JSON a script imports). */
export const SCRIPT: Watch = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.json'];

/** The scripts of a `package.json`, by name. */
export type Scripts = ReadonlyMap<string, string>;
/** Reads the scripts of `<folder>/package.json`; none when it has none or cannot be read. */
export async function scripts(folder: string): Promise<Scripts> {
  try {
    const found = field(JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')), 'scripts');
    return new Map(Object.entries(isRecord(found) ? found : {}).flatMap(([name, line]) => (typeof line === 'string' ? [[name, line] as const] : [])));
  } catch {
    return new Map();
  }
}

/** The program of a command line, as compared: lower case, without `.exe`. */
export const programOf = (tokens: readonly string[]): string => asciiLower((tokens[0] ?? '').replace(/(?<!\.exe)(?:\.exe)+$/, ''));
/** The first word that is not an option: `cargo +nightly fmt` is `fmt`. */
const subcommand = (tokens: readonly string[]): string => tokens.slice(1).find((w) => !/^[-+]/.test(w)) ?? '';

/** What a tool reads by its nature; any other program reads everything. Never a package manager, so it never recurses. */
function tool(tokens: readonly string[]): Watch {
  switch (programOf(tokens)) {
    case 'cargo':
      return subcommand(tokens) === 'fmt' ? RUST_FORMAT : 'all';
    case 'rustfmt':
      return RUST_FORMAT;
    case 'tsc':
    case 'oxlint':
      return SCRIPT;
    default:
      return 'all';
  }
}

/** What a command reads, from its program and first words; `npm run x` reads what the script `x` runs, when it is one plain
 * command of a tool and no `prex` or `postx` script runs with it. */
export function watch(tokens: readonly string[], known: Scripts): Watch {
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(programOf(tokens))) return tool(tokens);
  const [run, name = ''] = tokens.slice(1).filter((w) => !w.startsWith('-'));
  // `npm test` and the like are scripts too, but run by rules of their own.
  if (run !== 'run' && run !== 'run-script') return 'all';
  if (known.has(`pre${name}`) || known.has(`post${name}`)) return 'all';
  const line = known.get(name);
  // A script that chains, pipes or redirects reads anything.
  return line === undefined || /[&|;<>$`()]/.test(line) ? 'all' : tool(words(line));
}

/** Whether a changed path (relative, with `/`) is one the check reads. */
export function reads(watched: Watch, path: string): boolean {
  if (watched === 'all') return true;
  const name = path.slice(path.lastIndexOf('/') + 1);
  return watched.some((ending) => (ending.lastIndexOf('.') === 0 ? name.endsWith(ending) : name === ending));
}

/** Whether a check is heavy: a Cargo build, of which one runs at a time across every folder. */
export const heavy = (tokens: readonly string[]): boolean => programOf(tokens) === 'cargo' && subcommand(tokens) !== 'fmt';

// ----- The Rust packages a change touches -----

/** A package named by its manifest, relative to the folder with `/`. A name is not enough: a nested workspace may share it.
 * `workspace`: that manifest is a workspace too, whose `default-members` may leave its own package out. */
export interface Manifest {
  readonly path: string;
  readonly workspace: boolean;
}

/** A manifest line as a table header reads: no comment, no spaces (`[ package ] # x` is `[package]`). */
const header = (line: string): string => words(line.split('#', 1)[0] ?? '').join('');
const hasTable = (text: string, name: string): boolean => lines(text).some((line) => header(line) === name);
const textOf = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '');
const inOrder = (found: ReadonlyMap<string, boolean>): Manifest[] =>
  [...found].map(([path, workspace]) => ({ path, workspace })).sort((a, b) => byteOrder(a.path, b.path));
/** Windows folders ignore case (ASCII only, so lengths stay). */
const fold = (text: string): string => (WINDOWS ? asciiLower(text) : text);

/**
 * The manifests of the Rust packages a change touches: for each changed `.rs` or `Cargo.toml` inside `folder`, the nearest
 * folder at or above the file, and not above `folder`, whose `Cargo.toml` has a `[package]`. Git's paths are from the
 * repository's top, which may be above `folder` (a project opened in a subfolder; on Windows a folder's case may differ from
 * git's).
 */
export async function rustManifests(folder: string, changed: readonly (readonly [path: string, hash: string | null])[]): Promise<Manifest[]> {
  const touched = changed.map(([path]) => path).filter((path) => path.endsWith('.rs') || path.slice(path.lastIndexOf('/') + 1) === 'Cargo.toml');
  if (touched.length === 0) return [];
  let top = folder;
  for (const dir of ancestors(folder)) {
    if (await stat(join(dir, '.git')).then(() => true, () => false)) {
      top = dir;
      break;
    }
  }
  const prefix = (relative(folder, top) ?? '').split(/[\\/]/).filter((part) => part !== '');
  const read = new Map<string, Promise<string>>();
  const found = new Map<string, boolean>();
  for (const path of touched) {
    const parts = path.split('/');
    if (parts.length <= prefix.length || parts.includes('..') || prefix.some((own, i) => fold(own) !== fold(parts[i] ?? ''))) continue;
    for (const dirs = parts.slice(prefix.length, -1); ; dirs.pop()) {
      const manifest = [...dirs, 'Cargo.toml'].join('/');
      const reading = read.get(manifest) ?? textOf(join(folder, manifest));
      read.set(manifest, reading);
      const text = await reading;
      if (hasTable(text, '[package]')) {
        if (!/\p{Cc}/u.test(manifest)) found.set(manifest, hasTable(text, '[workspace]'));
        break;
      }
      if (dirs.length === 0) break;
    }
  }
  return inOrder(found);
}

/**
 * The packages that depend on a touched one, at any depth, read from `cargo metadata --no-deps` of its workspace (the graph
 * Cargo itself builds from): a change to a library's API breaks them, not it. Only those inside `folder`; the touched ones are
 * left out.
 */
export async function rustDependents(folder: string, metadata: string, touched: readonly Manifest[]): Promise<Manifest[]> {
  let told: unknown;
  try {
    told = JSON.parse(metadata);
  } catch {
    return [];
  }
  // A path with `/` and no `\\?\` before it.
  const plain = (path: string): string => withoutLast(path.replaceAll('\\', '/').replace(/^\/\/\?\//, ''), '/');
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const packages = list(field(told, 'packages')).flatMap((p) => {
    const path = asText(field(p, 'manifest_path'));
    if (path === null || !plain(path).includes('/')) return [];
    const manifest = plain(path);
    const deps = list(field(p, 'dependencies')).flatMap((d) => asText(field(d, 'path')) ?? []);
    return [{ manifest, dir: fold(manifest.slice(0, manifest.lastIndexOf('/'))), deps: new Set(deps.map((d) => fold(plain(d)))) }];
  });
  const root = plain(folder);
  const within = (manifest: string): string | null =>
    fold(manifest.slice(0, root.length)) === fold(root) && manifest[root.length] === '/' ? manifest.slice(root.length + 1) : null;
  const isTouched = (rel: string): boolean => touched.some((t) => fold(t.path) === fold(rel));
  const seen = new Set(packages.filter((p) => isTouched(within(p.manifest) ?? '')).map((p) => p.dir));
  // What is added while it is walked is walked too.
  for (const dir of seen) for (const p of packages) if (p.deps.has(dir)) seen.add(p.dir);
  const found = new Map<string, boolean>();
  for (const { manifest, dir } of packages) {
    const rel = within(manifest);
    if (rel === null || !seen.has(dir) || isTouched(rel) || rel.split('/').includes('..') || /\p{Cc}/u.test(rel)) continue;
    found.set(rel, hasTable(await textOf(join(folder, rel)), '[workspace]'));
  }
  return inOrder(found);
}
