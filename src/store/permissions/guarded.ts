// An approved command of a guarded mode, rewritten to run inside the sandbox: it reads normal files and writes its project,
// but no Store. Every step that cannot be proven answers null, and the caller then refuses the command.
import { takeChars, trimStart } from '../../lib/text.ts';
import type { Cli } from '../../shared/store.ts';
import { readdir } from 'node:fs/promises';
import { canonicalizeLater, exists, isFile, linkStat, linkTarget, realOf } from './disk.ts';
import { launched, workingRoot } from './folders.ts';
import { WINDOWS, ancestors, isAbsolute, join, parts, relative } from './path.ts';
import { environment, inside, insideAny, normal, relocatedCredentials, secret, unified } from './places.ts';
import { guarded, storeRoots, type Permissions } from './ports.ts';
import { config, connectedExternalRoots, copyProfile, dataProfile, inline, keepReadOnly, type Profile, type Table } from './sandbox.ts';
import { unlinkedStore } from './scan.ts';
import { asciiLower, hasSpace, isObject, textField } from './text.ts';
import { programOf, words } from './words.ts';

/** Finds a program the way the CLIs are found, never through a shell. */
export type Resolve = (name: string) => Cli | null | Promise<Cli | null>;
export interface Approved {
  root: string;
  mode: Permissions;
  tool: string;
  input: unknown;
  /** The CLI that has the sandbox. */
  sandbox: Cli | null;
  resolve: Resolve;
}
/** The copy a session works in, and the paths of the person's "never touch" rules. */
export interface OwnCopy {
  folder: string;
  protected: readonly string[];
}

/** One word of a command line. PowerShell also ends a quoted text at the curly quotes, which a file name may hold. */
export const quoted = (value: string, powershell: boolean): string =>
  powershell ? `'${value.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'` : `'${value.replaceAll("'", "'\\''")}'`;

/** The line the CLI's own shell runs, outside the sandbox, to start `command` inside it. Windows PowerShell 5.1 passes a
 * double quote on bare, so a sandbox option with a space inside such quotes would arrive as several; `inline` writes none. */
export function shellLine(command: readonly string[], powershell: boolean): string | null {
  const splits = (arg: string): boolean => arg.split('"').some((part, i) => i % 2 === 1 && hasSpace(part));
  const own = command.includes('--') ? command.slice(0, command.indexOf('--')) : command;
  if (powershell && own.some(splits)) return null;
  return `${powershell ? '& ' : ''}${command.map((arg) => quoted(arg, powershell)).join(' ')}`;
}

/** What runs ahead of a guarded PowerShell script, on its first line: accents, plain error text and no progress records reach
 * the agent as they are, since no console is there to set them. */
const POWERSHELL_OUTPUT =
  'try{$OutputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)}catch{};' +
  "$ProgressPreference='SilentlyContinue';if($PSStyle){$PSStyle.OutputRendering='PlainText'};";
/** What PowerShell takes only as the first statement. */
const LEADS: readonly string[] = ['param(', 'usingnamespace', 'usingmodule', 'usingassembly', '[cmdletbinding'];
/** A script with that ahead of it, unless it opens with such a statement. */
export function powershellScript(command: string): string {
  let code = trimStart(command);
  for (;;) {
    const mark = code.startsWith('<#') ? '#>' : code.startsWith('#') ? '\n' : null;
    if (mark === null) break;
    const end = code.indexOf(mark);
    if (end < 0 && mark === '#>') break;
    code = end < 0 ? '' : trimStart(code.slice(end + mark.length));
  }
  const start = asciiLower([...takeChars(code, 200)].filter((char) => !hasSpace(char)).join(''));
  return LEADS.some((word) => start.startsWith(word)) ? command : POWERSHELL_OUTPUT + command;
}

/** A place as it is written and as it resolves, for comparing with resolved paths. */
function spellings(path: string): string[] {
  const real = realOf(path);
  return real === null ? [normal(path)] : [normal(path), normal(real)];
}
const later = async (path: string): Promise<string | null> => {
  const found = await canonicalizeLater(path);
  return found.ok ? found.value : null;
};

/** `split_paths`: on Windows a quoted part may hold a `;`. */
export function splitPath(value: string, windows = WINDOWS): string[] {
  if (!windows) return value.split(':');
  return value.split('"').reduce<string[]>((found, part, i) => {
    const [first = '', ...rest] = i % 2 ? [part] : part.split(';');
    found.push(`${found.pop() ?? ''}${first}`, ...rest);
    return found;
  }, []);
}
/** Whether a folder has programs, and no secret among what lies beside them. */
async function holdsPrograms(dir: string): Promise<boolean> {
  const names = await readdir(dir).catch(() => []);
  // The public certificates PHP and others keep beside their program.
  return names.some((name) => /[^]\.(exe|cmd|bat)$/i.test(name)) && !names.some((name) => name !== 'cacert.pem' && secret(join(dir, name), true));
}
/** The folders of `path` (the `PATH` variable) a command in a copy may read, so the person's Node or Python starts from
 * wherever it is installed. A copy's sandbox reads nothing else beyond Windows and Program Files. Only a folder that holds
 * programs counts: never a drive, a network share, one that lies in a repository or holds a secret, one that holds or lies in
 * one of `keepOut`, or one that holds one of `homes` (the person's folder and where programs keep their data). */
export async function programFolders(path: string, homes: readonly string[], keepOut: readonly string[]): Promise<string[]> {
  const found: string[] = [];
  for (const folder of splitPath(path).filter(isAbsolute).slice(0, 200)) {
    const real = await later(folder);
    if (real === null) continue;
    const text = unified(real);
    const name = normal(text);
    if (
      name.startsWith('//') ||
      name.split('/').filter(Boolean).length < 2 ||
      text.includes("'") ||
      homes.some((home) => inside(home, name)) ||
      secret(real, true) ||
      keepOut.some((kept) => inside(kept, name) || inside(name, kept)) ||
      found.some((known) => inside(name, normal(known))) ||
      !(await holdsPrograms(real))
    ) {
      continue;
    }
    // The person's own folder may be a repository of settings; what lies above it says nothing.
    const above = ancestors(real);
    const home = above.findIndex((dir) => homes.includes(normal(dir)));
    if (!above.slice(0, home < 0 ? undefined : home).some((dir) => exists(join(dir, '.git')))) found.push(text);
  }
  return found.slice(0, 64);
}

/** The real place of a shell. The Microsoft Store's PowerShell is an alias Windows starts but does not open, so it stands for
 * itself; a link that leads nowhere does not. */
export async function shellPath(shell: string, powershell: boolean): Promise<string | null> {
  const found = await canonicalizeLater(shell);
  if (found.ok) return launched(found.value);
  const own = powershell && found.why === 'failed' ? linkStat(shell) : null;
  if (!own?.ok) return null;
  if (!own.value.isSymbolicLink()) return own.value.isFile() ? shell : null;
  // Node calls the alias a link, which Rust did not. It names a program that is there; a link in a circle names none.
  const program = linkTarget(shell);
  return program.ok && program.value !== null && isAbsolute(program.value) && isFile(program.value) ? shell : null;
}

/** The sandbox options for a command in a copy that lies in a Store. */
async function copyConfig(root: string, stores: readonly string[], writable: boolean, copy: OwnCopy): Promise<{ options: Table; made: Profile } | null> {
  const name = normal(root);
  if (!WINDOWS || (await later(copy.folder)) !== root || !insideAny(name, stores) || stores.some((data) => inside(data, name))) return null;
  const made = await copyProfile(root, writable);
  if (!made) return null;
  const signIns = relocatedCredentials(environment).map(([path]) => path);
  const homes = ['USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'TEMP'].flatMap((variable) => environment(variable) ?? []);
  for (const folder of await programFolders(environment('PATH') ?? '', homes.flatMap(spellings), [...stores, ...signIns].flatMap(spellings))) {
    made.places[folder] = 'read';
  }
  const pinned = copy.protected.flatMap((path) => {
    const rule = normal(path);
    if (!isAbsolute(path)) return [];
    if (inside(name, rule)) return [root];
    const first = rule.startsWith(`${name}/`) ? parts(rule.slice(name.length + 1))[0] : undefined;
    if (!first || secret(first.text, true)) return [];
    // Keep the full branch pinned, even if the protected path already exists.
    const anchor = realOf(join(root, first.text));
    return [anchor !== null && relative(anchor, root) !== null ? anchor : root];
  });
  made.body.network = { enabled: true };
  const options = config(made);
  keepReadOnly(options, pinned);
  return { options, made };
}

/** The sandbox options for a command in the person's own folder: every Store is closed to it. */
async function projectConfig(root: string, writable: boolean): Promise<{ options: Table; made: Profile } | null> {
  const made = dataProfile(root, writable);
  for (const metadata of ['.claude', '.codex', '.mcp.json', '.git', '.faber/verify.local.json']) made.workspace[metadata] = 'read';
  const denied: string[] = [];
  for (const data of storeRoots().profileDataRoots()) {
    // A missing, replaced or unresolvable Store never authorizes an unprotected command.
    const real = await later(data);
    const linked = real === null ? null : await unlinkedStore(real);
    if (real === null || linked === null) return null;
    denied.push(...linked, real);
  }
  // The sandbox needs a present object to check for aliases to a denied path; the resolved path (case, junctions, a root
  // swapped for a link) is what the workspace prefix below is compared with.
  for (const data of connectedExternalRoots()) denied.push((await later(data)) ?? data);
  for (const data of denied) {
    if (!data.isWellFormed()) return null;
    made.places[unified(data)] = 'deny';
    if (inside(normal(root), normal(data))) return null;
    const below = relative(data, root);
    if (below === null) continue;
    // Deny its first workspace ancestor too: renaming an allowed parent bypasses a deeper path rule.
    const first = parts(below)[0];
    if (!first) return null;
    made.workspace[unified(first.text)] = 'deny';
  }
  made.body.network = { enabled: true };
  return { options: config(made), made };
}

/** Programs that start without a shell when the command line is plain words. */
const ENTRYPOINTS: readonly string[] = ['node', 'python', 'python3', 'cargo', 'npm', 'pnpm', 'yarn', 'bun', 'dotnet', 'go', 'git', 'rg'];
const withoutExe = (name: string): string => {
  let end = name.length;
  while (name.endsWith('.exe', end)) end -= 4;
  return name.slice(0, end);
};

/** How the sandbox is asked to start something: its options, the profile and the folder. What follows is the command. */
export const sandboxArgv = (sandbox: Cli, options: Table, id: string, root: string): string[] => [
  sandbox.command,
  ...Object.keys(options).sort().flatMap((key) => ['-c', `${key}=${inline(options[key])}`]),
  'sandbox', '--permission-profile', id, '--include-managed-config', '-C', root, '--',
];

/** A guarded command can read normal files and write its project, but cannot read or write any Store root. */
export const guardedCommandArgv = (asked: Approved): Promise<string[] | null> => guardedArgv(asked, null);

async function guardedArgv({ root: folder, mode, tool, input, sandbox, resolve }: Approved, copy: OwnCopy | null): Promise<string[] | null> {
  if (!sandbox || !guarded(mode) || !['Bash', 'PowerShell'].includes(tool) || sandbox.prefix.length || !isAbsolute(sandbox.command)) return null;
  const worked = workingRoot(folder);
  const root = worked === null ? null : await later(worked);
  const command = textField(input, 'command');
  const stores = storeRoots().dataRoots().map(normal);
  if (root === null || !root.isWellFormed() || stores.length === 0 || command === null) return null;
  const writable = mode !== 'plan';
  const ready = copy ? await copyConfig(root, stores, writable, copy) : await projectConfig(root, writable);
  if (!ready) return null;
  if (WINDOWS) ready.options['windows.sandbox'] = 'mxc';
  const argv = sandboxArgv(sandbox, ready.options, ready.made.id, unified(root));
  const powershell = tool === 'PowerShell';
  // Literal project entrypoints need no shell runtime; npm's fixed launcher prefix stays inside the sandbox.
  const args = powershell ? null : words(command, false);
  if (args?.[0] !== undefined && ENTRYPOINTS.includes(withoutExe(programOf(args)))) {
    const native = await resolve(args[0]);
    if (native) return isAbsolute(native.command) ? [...argv, native.command, ...native.prefix, ...args.slice(1)] : null;
  }
  const shell = await firstShell(powershell ? ['pwsh', 'powershell'] : ['bash'], powershell, resolve);
  // The Windows bash in System32 is a WSL launcher, not the native shell whose filesystem is sandboxed.
  if (shell === null || (WINDOWS && !powershell && normal(shell).includes('/system32/'))) return null;
  if (!powershell) return [...argv, shell, '--noprofile', '--norc', '-c', command];
  const script = Buffer.from(powershellScript(command), 'utf16le').toString('base64');
  const hidden = WINDOWS ? ['-WindowStyle', 'Hidden'] : [];
  return [...argv, shell, '-NoProfile', '-NonInteractive', ...hidden, '-OutputFormat', 'Text', '-EncodedCommand', script];
}
async function firstShell(names: readonly string[], powershell: boolean, resolve: Resolve): Promise<string | null> {
  for (const name of names) {
    const shell = await resolve(name);
    const place = shell && !shell.prefix.length && isAbsolute(shell.command) ? await shellPath(shell.command, powershell) : null;
    if (place?.isWellFormed()) return place;
  }
  return null;
}

/** The request with its command replaced. It never runs in the background, where the sandbox's end would go unseen. */
export function withCommand(tool: string, input: unknown, command: readonly string[]): Record<string, unknown> | null {
  const line = shellLine(command, tool === 'PowerShell');
  if (line === null || !isObject(input)) return null;
  return { ...input, command: line, ...(Object.hasOwn(input, 'run_in_background') ? { run_in_background: false } : {}) };
}

export async function guardedInput(asked: Approved): Promise<Record<string, unknown> | null> {
  const command = await guardedCommandArgv(asked);
  return command && withCommand(asked.tool, asked.input, command);
}
/** The caller must establish copy ownership before asking to wrap an approved command. */
export async function guardedCopyInput(asked: Approved, copy: OwnCopy): Promise<Record<string, unknown> | null> {
  const command = await guardedArgv(asked, copy);
  const updated = command && withCommand(asked.tool, asked.input, command);
  // Leave space for the launcher's quoting and arguments on Windows.
  return updated && typeof updated.command === 'string' && updated.command.length <= 24_000 ? updated : null;
}
