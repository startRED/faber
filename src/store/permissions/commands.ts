// What an isolated session may do without being asked: a few tools inside its folder, and a few commands of plain words.
// Anything that is not understood here is refused.
import { readdir } from 'node:fs/promises';
import { setImmediate as breathe } from 'node:timers/promises';
import type { Cli } from '../../shared/store.ts';
import { canonicalizeLater, isDir } from './disk.ts';
import { workingRoot } from './folders.ts';
import { quoted, sandboxArgv, withCommand, type Resolve } from './guarded.ts';
import { entryTarget, localLinks, localPath, target, withoutVerbatim } from './links.ts';
import { WINDOWS, isAbsolute, join, relative } from './path.ts';
import { deniesDataWrite } from './request.ts';
import { sandboxConfig } from './sandbox.ts';
import { readable } from './scan.ts';
import { asciiLower, field, has, sameAscii, textField, unspaced } from './text.ts';
import { literalWords, programOf, words } from './words.ts';

/** The most different places one command may name. A program takes them in one line, and each is looked up on the disk. */
const MAX_OPERANDS = 256;
/** Each different one once, or null when there are too many. */
const different = (operands: readonly string[]): string[] | null => {
  const all = [...new Set(operands)];
  return all.length > MAX_OPERANDS ? null : all;
};
/** Lets the rest of Faber go on once a check has held the main loop for a while. */
function rests(): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < 8) return;
    await breathe();
    since = performance.now();
  };
}

const isOneOf = (arg: string, flags: readonly string[]): boolean => flags.some((flag) => sameAscii(arg, flag));

/** Git accepts abbreviated long options, so a blacklist of full names cannot constrain their effects. */
const GIT_OPTIONS: ReadonlySet<string> = new Set([
  '--', '--no-ext-diff', '--no-textconv', '--stat', '--numstat', '--shortstat', '--name-only', '--name-status', '--check', '--patch', '--no-patch',
  '--raw', '--summary', '--oneline', '--graph', '--all', '--decorate', '--no-decorate', '--abbrev-commit', '--no-abbrev-commit', '--color',
  '--no-color', '--max-count', '--grep', '--short', '--porcelain', '--branch', '--show-toplevel', '--show-prefix', '--verify', '--cached', '--others',
  '--exclude-standard', '-n', '-p', '-s', '-z', '-b',
]);

async function git(folder: string, args: readonly string[]): Promise<boolean> {
  const root = workingRoot(folder);
  if (root === null) return false;
  // Validate user operands relative to the canonical root. A trusted Windows root can contain an 8.3 spelling (RUNNER~1), or
  // a literal tilde, without making a relative operand a shell expansion.
  const checked = (cwd: string, operand: string): string | null => {
    const path = isAbsolute(operand) ? operand : join(cwd, operand);
    const below = relative(path, root);
    return target(root, below === null ? withoutVerbatim(path) : below || '.', false, false);
  };
  const rest = rests();
  let at = 0;
  let cwd = root;
  let moves = 0;
  for (; args[at] !== undefined; at++) {
    if (args[at] === '--no-pager') continue;
    if (args[at] === '-C') {
      if (++moves > MAX_OPERANDS) return false;
      await rest();
      const dir = args[++at];
      const next = dir === undefined ? null : checked(cwd, dir);
      if (next === null) return false;
      cwd = next;
      continue;
    }
    // Configuration, alternate metadata directories and aliases can run arbitrary programs.
    if (args[at]?.startsWith('-')) return false;
    break;
  }
  const sub = args[at];
  const given = args.slice(at + 1);
  if (sub === undefined || given.some((arg) => arg.startsWith('-') && !GIT_OPTIONS.has(arg.split('=', 1)[0] ?? '') && !/^-n[0-9]+$/.test(arg))) return false;
  const operands: string[] = [];
  for (let i = 0; i < given.length; i++) {
    const arg = given[i] ?? '';
    if (['--grep', '-n', '--max-count'].includes(arg)) {
      if (++i >= given.length) return false;
    } else if (!arg.startsWith('-')) operands.push(arg);
  }
  const places = different(operands);
  if (!places) return false;
  for (const place of places) {
    await rest();
    // A second diff operand outside the worktree implicitly enables --no-index in Git.
    if (checked(cwd, place) === null) return false;
  }
  if (['status', 'log', 'rev-parse', 'ls-files'].includes(sub)) return true;
  // Faber owns git mutations. Local history inspection stays available; even a safe-looking commit writes .git.
  return ['diff', 'show'].includes(sub) && given.includes('--no-ext-diff') && given.includes('--no-textconv');
}

const DELETE_FLAGS: readonly string[] = ['-r', '-f', '-rf', '-fr', '--recursive', '--force', '-Recurse', '-Force', '-LiteralPath'];
const DELETES: readonly string[] = ['rm', 'rmdir', 'unlink', 'remove-item'];
/** The options and the operands of a delete: after `--` everything is an operand. */
function deletion(args: readonly string[]): { flags: string[]; operands: string[] } {
  const end = args.indexOf('--');
  const [before, after] = end < 0 ? [args, []] : [args.slice(0, end), args.slice(end + 1)];
  const flag = (arg: string): boolean => arg.startsWith('-');
  return { flags: before.filter(flag), operands: [...before.filter((arg) => !flag(arg)), ...after] };
}

async function command(root: string, line: string): Promise<boolean> {
  const args = words(line, false);
  if (!args) return false;
  const program = programOf(args);
  if (program === 'git' || program === 'git.exe') return git(root, args.slice(1));
  // No unsandboxed interpreter, build script, executable wrapper or remote CLI is approved automatically.
  if (!DELETES.includes(program)) return false;
  const { flags, operands } = deletion(args.slice(1));
  if (!operands.length || !flags.every((arg) => isOneOf(arg, DELETE_FLAGS))) return false;
  const places = different(operands);
  return places !== null && safeTree(root, places, true, true);
}

const MAX_TREE = 10_000;
/** Inspect descendants too: recursive deletion and search must not follow a junction into secrets or .git. */
async function safeTree(root: string, values: readonly string[], writing: boolean, strict: boolean): Promise<boolean> {
  const rest = rests();
  const pending: { path: string; file: boolean }[] = [];
  for (const value of values) {
    await rest();
    const path = target(root, value, writing, strict);
    if (path === null) return false;
    pending.push({ path, file: false });
  }
  const seen = new Set<string>();
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    // shortcut: inspect at most 10,000 paths for one command; larger trees require an OS sandbox or Ask mode.
    if (seen.size >= MAX_TREE) return false;
    await rest();
    // A folder, or what a link led to, is judged again where it really is and just before it is listed.
    const path = next.file ? next.path : target(root, withoutVerbatim(next.path), writing, strict);
    if (path === null) return false;
    if (seen.has(path)) continue;
    seen.add(path);
    if (next.file || !isDir(path)) continue;
    const entries = await readdir(path, { withFileTypes: true }).catch(() => null);
    if (!entries?.every((entry) => readable(entry.name)) || pending.length + seen.size + entries.length > MAX_TREE) return false;
    for (const entry of entries) {
      await rest();
      const below = entryTarget(root, path, entry, writing, strict);
      if (below === null) return false;
      pending.push({ path: below, file: entry.isFile() });
    }
  }
  return true;
}

/** The most patterns the braces of one may stand for. */
const MAX_PATTERNS = 64;
/** The patterns a pattern with braces stands for (`{a,b}/c`), or null when there are too many or a brace has no end. */
function unbraced(pattern: string): string[] | null {
  const done: string[] = [];
  const waiting = [pattern];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    if (done.length + waiting.length > MAX_PATTERNS) return null;
    const close = next.indexOf('}');
    const open = next.lastIndexOf('{', close < 0 ? undefined : close);
    if (close < 0 && open < 0) done.push(next);
    else if (close < 0 || open < 0) return null;
    // The innermost braces first: there are none between these two.
    else for (const one of next.slice(open + 1, close).split(',')) waiting.push(next.slice(0, open) + one + next.slice(close + 1));
  }
  return done;
}
/** Whether a pattern finds files only below `folder`: it may start anywhere on the PC, step up, or go through a link. */
async function patternStays(root: string, folder: string, pattern: unknown): Promise<boolean> {
  if (typeof pattern !== 'string' || pattern.length > 4_000) return false;
  // A `\\` is a separator to some programs and an escape to others.
  const all = unbraced(pattern)?.flatMap((one) => (one.includes('\\') ? [one.replaceAll('\\', '/'), one.replaceAll('\\', '')] : [one]));
  const folders = new Set<string>();
  for (const one of all ?? ['/']) {
    if (/^(?:[/~]|[A-Za-z]:)/.test(one) || unspaced(one) !== one || one.includes('..')) return false;
    const names = one.split('/').slice(0, -1);
    const magic = names.findIndex((name) => /[*?[\](!+@|]/.test(name));
    const plain = (magic < 0 ? names : names.slice(0, magic)).filter((name) => name !== '' && name !== '.');
    if (plain.length) folders.add(plain.join('/'));
  }
  const rest = rests();
  for (const below of folders) {
    await rest();
    if (target(root, join(folder, below), false, false) === null) return false;
  }
  return true;
}

/** Whether an isolated session may use this tool so, without being asked. */
export async function allows(root: string, tool: string, input: unknown): Promise<boolean> {
  const reaches = (key: string, writing: boolean): boolean => {
    const path = textField(input, key);
    return path !== null && target(root, path, writing, writing) !== null;
  };
  switch (tool) {
    case 'WebSearch':
    case 'TodoWrite':
      return true;
    case 'Read':
      return reaches('file_path', false);
    case 'Write':
    case 'Edit':
      return reaches('file_path', true);
    case 'NotebookEdit':
      return reaches('notebook_path', true);
    case 'Grep':
      return safeTree(root, [textField(input, 'path') ?? '.'], false, false);
    case 'Glob':
      return target(root, textField(input, 'path') ?? '.', false, false) !== null && (!has(input, 'pattern') || patternStays(root, textField(input, 'path') ?? '.', field(input, 'pattern')));
    case 'Bash':
    case 'PowerShell':
      return command(root, textField(input, 'command') ?? '');
    default:
      return false;
  }
}

export interface Checked {
  root: string;
  tool: string;
  input: unknown;
  /** The CLI that has the sandbox. */
  sandbox: Cli | null;
  resolve: Resolve;
}

/** Build tools execute project code only inside an OS sandbox; never approve the original command as a fallback. */
export async function checkedInput(asked: Checked): Promise<unknown> {
  const { root, tool, input } = asked;
  if (await deniesDataWrite('isolated', tool, input, root)) return null;
  if (!['Bash', 'PowerShell'].includes(tool)) return (await allows(root, tool, input)) ? structuredClone(input) : null;
  const argv = await commandArgv(asked);
  return argv && withCommand(tool, input, argv);
}

/** The script PowerShell is asked to run, or null when any other option comes before it: it takes the first letters of an
 * option for the whole (`-enc`), and `/` for `-`. */
function powershellFile(args: readonly string[]): string | null {
  for (let at = 1; at < args.length; at++) {
    const arg = args[at] ?? '';
    if (sameAscii(arg, '-File')) return args[at + 1] ?? null;
    if (sameAscii(arg, '-ExecutionPolicy') && /^[a-z]+$/i.test(args[at + 1] ?? '')) at++;
    else if (!isOneOf(arg, ['-NoProfile', '-NonInteractive', '-NoLogo'])) return null;
  }
  return null;
}
const PACKAGERS: readonly string[] = ['npm', 'pnpm', 'yarn', 'bun'];
/** Whether these words start a build, a test or a script of the folder. */
function builds(root: string, args: readonly string[]): boolean {
  const program = programOf(args);
  const sub = args[1] ?? '';
  const script = (path: string, writing = false): boolean => target(root, path, writing, true) !== null;
  switch (program) {
    case 'cargo':
    case 'cargo.exe':
      return ['build', 'check', 'test', 'clippy', 'fmt', 't'].includes(sub);
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun':
      return ['run', 'test', 'build', 'ci', 'install'].includes(sub);
    case 'dotnet':
    case 'go':
      return ['build', 'test', 'run'].includes(sub);
    case 'ls':
    case 'rg':
    case 'pwd':
      return true;
    case 'node':
    case 'python':
    case 'python3':
    case 'bash':
      return !sub.startsWith('-') && script(sub);
    case 'pwsh':
    case 'powershell':
      return script(powershellFile(args) ?? '') && !args.some((arg) => isOneOf(arg, ['-c', '-Command', '-EncodedCommand']));
    default:
      return program.startsWith('./') && script(args[0] ?? '', true);
  }
}
/** A delete as PowerShell spells it, for a sandbox without `rm`. */
function removal(args: readonly string[]): string[] {
  const { flags, operands } = deletion(args);
  const asks = (names: readonly string[]): boolean => flags.some((arg) => isOneOf(arg, names));
  const recurse = asks(['-r', '-rf', '-fr', '--recursive', '-Recurse']) ? ' -Recurse' : '';
  const force = asks(['-f', '-rf', '-fr', '--force', '-Force']) ? ' -Force' : '';
  const script = `Microsoft.PowerShell.Management\\Remove-Item -LiteralPath @(${operands.map((arg) => quoted(arg, true)).join(',')})${recurse}${force}`;
  return ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script];
}

/** The same validated argv feeds both vendors' sandboxed command tools. */
export async function commandArgv({ root, tool, input, sandbox, resolve }: Checked): Promise<string[] | null> {
  // A JavaScript launcher could execute host NODE_OPTIONS before the sandbox exists.
  if (!sandbox || sandbox.prefix.length) return null;
  if (!['Bash', 'PowerShell'].includes(tool) || (await deniesDataWrite('isolated', tool, input, root))) return null;
  const args = words(textField(input, 'command') ?? '', false);
  if (!args || !(builds(root, args) || (await allows(root, tool, input)))) return null;
  let argv: readonly string[] = args;
  const program = programOf(args);
  if (WINDOWS && PACKAGERS.includes(program)) {
    // Windows cannot execute npm's .cmd shim directly; reuse the driver's native executable resolution.
    const native = await resolve(args[0] ?? '');
    if (!native) return null;
    argv = [native.command, ...native.prefix, ...args.slice(1)];
  } else if (WINDOWS && DELETES.includes(program)) argv = removal(args.slice(1));
  // A folder known only by its `\\?\` name (`safe.`) would be opened as its neighbour (`safe`).
  if (WINDOWS && !(localPath(root) && localLinks(root))) return null;
  const real = await canonicalizeLater(root);
  if (!real.ok) return null;
  const folder = withoutVerbatim(real.value);
  const options = await sandboxConfig(folder, true);
  return [...sandboxArgv(sandbox, options, String(options.default_permissions), folder), ...argv];
}

/** The shipped command reaches only the host's checked command table. */
export function faberCommand(input: unknown, executable: string): string[] | null {
  const args = literalWords(textField(input, 'command') ?? '', false);
  return args && ['faber', 'faber.exe'].includes(asciiLower(args[0] ?? '')) ? [executable, ...args.slice(1)] : null;
}
