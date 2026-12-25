// The checks of one verify before any of them runs: which command lines may run at all, what each one reads, and what names
// the content, the tools and the variables it passed with.
import { readdir, readFile, stat } from 'node:fs/promises';
import { asciiLower, equalsIgnoringAsciiCase } from '../../lib/text.ts';
import { isRecord } from '../../lib/json.ts';
import { revision } from '../../lib/ids.ts';
import { byteOrder } from '../../shared/codec/codec.ts';
import type { VerifyCheck } from '../../shared/projects.ts';
import { touchesCredentials } from '../../store/permissions.ts';
import { environment } from '../../store/permissions/places.ts';
import { join, WINDOWS } from '../../store/permissions/path.ts';
import { commandTokens } from '../project/checks.ts';
import type { Changed } from './changes.ts';
import { unstarted } from './outcome.ts';
import { heavy, type Manifest, programOf, reads, scripts, watch, type Watch } from './select.ts';

export type Vars = readonly (readonly [name: string, value: string])[];

// ----- What this PC adds -----

/** What one PC adds to the checks' environment, from the untracked `.faber/verify.local.json` of the project folder:
 * `{"env": {"RUSTUP_HOME": "…"}, "path": ["E:\\Apps\\rust\\cargo\\bin"]}`. `path` goes before the PATH. */
export interface Local {
  readonly env: Vars;
  readonly path: readonly string[];
}
export const LOCAL_FILE = '.faber/verify.local.json';
export const NO_LOCAL: Local = { env: [], path: [] };

/** Reads the project's local file; a missing one, or one that is not exactly that shape, adds nothing. */
export async function readLocal(project: string): Promise<Local> {
  const path = join(project, LOCAL_FILE);
  try {
    if ((await stat(path)).size >= 64 * 1024) return NO_LOCAL;
    const said: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!isRecord(said) || Object.keys(said).some((key) => key !== 'env' && key !== 'path')) return NO_LOCAL;
    const { env = {}, path: first = [] } = said;
    if (!isRecord(env) || !Array.isArray(first) || !first.every((p) => typeof p === 'string')) return NO_LOCAL;
    const pairs = Object.entries(env);
    if (!pairs.every((pair): pair is [string, string] => typeof pair[1] === 'string')) return NO_LOCAL;
    return {
      env: pairs.filter(([k, v]) => k !== '' && !/[=\0]/.test(k) && !v.includes('\0') && !equalsIgnoringAsciiCase(k, 'PATH')).sort(([a], [b]) => byteOrder(a, b)),
      path: first.filter((p) => p !== '' && !/[\0;]/.test(p)),
    };
  } catch {
    return NO_LOCAL;
  }
}

/** The variables a check gets on top of the engine's own. A check builds once and ends, so Cargo's incremental state would
 * only fill the copy's `target` (often half of it): it stays off unless the person or the local file turned it on. */
export function localVars({ env, path }: Local, incrementalSet: boolean = process.env.CARGO_INCREMENTAL !== undefined): Vars {
  const vars = [...env];
  if (!incrementalSet && !env.some(([k]) => equalsIgnoringAsciiCase(k, 'CARGO_INCREMENTAL'))) vars.push(['CARGO_INCREMENTAL', '0']);
  if (path.length > 0) vars.push(['PATH', [...path, process.env.PATH ?? ''].join(WINDOWS ? ';' : ':')]);
  return vars;
}

// ----- The planned checks -----

export interface Planned {
  readonly command: string;
  readonly tokens: readonly string[];
  readonly watch: Watch;
  readonly heavy: boolean;
}

/** The project's commands as checks. A line that needs a shell or names a program by path is refused, and so is one that names
 * a sign-in folder or file, as every command an agent runs is. */
export async function plan(commands: readonly string[], folder: string): Promise<{ planned: Planned[]; refused: VerifyCheck[] }> {
  const known = await scripts(folder);
  const planned: Planned[] = [];
  const refused: VerifyCheck[] = [];
  const refuse = (command: string, why: string): void =>
    void refused.push(unstarted(command, why));
  for (const command of commands) {
    const tokens = commandTokens(command);
    if (await touchesCredentials({ command }, folder, environment)) refuse(command, 'This command names a sign-in folder or file, so Faber does not run it.');
    else if (!tokens) refuse(command, 'This command needs a shell or names a program by path, so Faber does not run it.');
    else planned.push({ command, tokens, watch: watch(tokens, known), heavy: heavy(tokens) });
  }
  return { planned, refused };
}

/** What fast adds for a Rust change: Clippy on each package it touches, named by its manifest (with `--workspace` when that
 * manifest is a workspace too), which catches a compile error in seconds on a warm folder where the project's own list may
 * compile nothing. Never in full; a package the list already checks that way is not checked twice. The manifest is one
 * argument, spaces and all: no shell reads it. */
export const rustChecks = (manifests: readonly Manifest[], declared: readonly string[]): Planned[] =>
  manifests
    .map(({ path, workspace }) => ['cargo', 'clippy', '--manifest-path', path, ...(workspace ? ['--workspace'] : []), '--all-targets', '--', '-D', 'warnings'])
    .map((tokens): Planned => ({ command: tokens.join(' '), tokens, watch: 'all', heavy: true }))
    .filter(({ command }) => !declared.includes(command));

const ELSEWHERE = ['cargo', 'rustfmt', 'rustc', 'rustup', 'go', 'python', 'python3', 'pytest', 'dotnet', 'make', 'git'];
/** Whether a check may run on Node, so it needs the folder's `node_modules`: any program but the ones known not to. */
export const onNode = ({ tokens }: Planned): boolean => !ELSEWHERE.includes(programOf(tokens));

// ----- What a pass depends on -----

/** The content a check read: the base, the command, the PC's additions and every changed file it reads with its hash, and
 * what git ignores and still counts.
 * Undefined when a file it reads has no hash, so nothing cuts off on a guess. */
export function inputKey(check: Planned, local: Local, changed: Changed): string | undefined {
  // The 2.0 journal and pass ledger hash Rust's Debug spelling of Local and SystemTime.
  const env = local.env.map(([name, value]) => `${JSON.stringify(name)}: ${JSON.stringify(value)}`).join(', ');
  const paths = local.path.map((path) => JSON.stringify(path)).join(', ');
  let text = `${changed.base}\n${check.command}\nLocal { env: {${env}}, path: [${paths}] }\n`;
  for (const [path, hash] of changed.files) {
    if (!reads(check.watch, path)) continue;
    if (hash === null) return undefined;
    text += `${path}\0${hash}\n`;
  }
  for (const [name, mark] of changed.ignored ?? []) text += `ignored ${name}\0${mark}\n`;
  return revision(text);
}

const CARGO_OWN = ['CARGO_HOME', 'CARGO_TARGET_DIR', 'CARGO_MAKEFLAGS', 'CARGO_INCREMENTAL'];
const TOOL_OWN = ['RUSTFLAGS', 'RUSTDOCFLAGS', 'RUSTUP_TOOLCHAIN', 'NODE_OPTIONS', 'NODE_ENV', 'PATH'];
/** The engine's variables that change what a build or test does; a check's own (`Local`) are in its content key. */
export function resultVariable(variable: string): boolean {
  const name = variable.toUpperCase();
  const cargo = name.startsWith('CARGO_') && !CARGO_OWN.includes(name) && !name.startsWith('CARGO_TERM_');
  return cargo || name.startsWith('RUSTC') || TOOL_OWN.includes(name);
}

const stamp = async (path: string): Promise<string | undefined> => {
  const own = await stat(path, { bigint: true }).catch(() => undefined);
  if (!own) return undefined;
  const ns = own.mtimeNs;
  // Windows counts 100 ns intervals since 1601, Unix counts from 1970.
  const time = WINDOWS
    ? `intervals: ${ns / 100n + 116_444_736_000_000_000n}`
    : `tv_sec: ${ns / 1_000_000_000n}, tv_nsec: ${ns % 1_000_000_000n}`;
  return `${path}:${own.size}:Some(SystemTime { ${time} })`;
};

/** What names the tools a check runs: the program it finds on the PATH with its size and time, and for a Rust tool the times
 * rustup writes when a toolchain is installed or updated. An upgrade changes it, so a pass on the old tools does not count for
 * the new ones. A few file reads, no process. */
export async function toolchain(program: string, vars: Vars): Promise<string> {
  const value = (name: string): string | undefined => vars.findLast(([k]) => equalsIgnoringAsciiCase(k, name))?.[1] ?? process.env[name];
  const find = async (): Promise<string | undefined> => {
    for (const dir of (value('PATH') ?? '').split(WINDOWS ? ';' : ':').map((d) => d.replaceAll('"', ''))) {
      for (const ending of ['', '.exe', '.cmd']) {
        const path = join(dir, `${program}${ending}`);
        if (dir !== '' && (await stat(path).then((own) => own.isFile(), () => false))) return stamp(path);
      }
    }
    return undefined;
  };
  let text = (await find()) ?? `${program}: not found`;
  if (!['cargo', 'rustc', 'rustup', 'rustfmt', 'cargo-clippy'].includes(asciiLower(program).replace(/\.exe$/, ''))) return text;
  const person = value('USERPROFILE') ?? value('HOME');
  const home = value('RUSTUP_HOME') ?? (person === undefined ? undefined : join(person, '.rustup'));
  if (home === undefined) return text;
  for (const name of ['toolchains', 'update-hashes']) {
    const dir = join(home, name);
    const stamps = await Promise.all((await readdir(dir).catch(() => [])).map((entry) => stamp(join(dir, entry))));
    text += `\n${stamps.filter((s) => s !== undefined).sort().join('\n')}`;
  }
  return text;
}
