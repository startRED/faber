// The profiles of the command sandbox: what a command may read and write, written so that a doubt closes a place.
import { randomUUID } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { lstatSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { byteOrder } from '../../shared/codec/codec.ts';
import { linkStat, realOr } from './disk.ts';
import { WINDOWS, besideIt, isAbsolute, join } from './path.ts';
import { inside, normal, secret, unified } from './places.ts';
import { placeFile } from '../../lib/place.ts';
import { CHOICE_FILE, storeRoots } from './ports.ts';
import { readable, unlinkedTree } from './scan.ts';
import { bare, isObject, sameAscii } from './text.ts';

export type Table = Record<string, unknown>;
type Access = 'read' | 'write' | 'deny';
/** What a profile says of each place, and how deep it looks for patterns. */
type Places = Record<string, Access | number>;
/** Made without a prototype: a folder may be called `__proto__`, and its rule must not vanish. */
const table = <T>(entries: Record<string, T>): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, entries);

/** A profile being written: the places of the disk, and those counted from the folder worked in. */
export interface Profile {
  id: string;
  places: Places;
  workspace: Places;
  /** The options beside the profile. */
  options: Table;
  body: Table;
}
function profile(places: Places, workspace: Places, body: Table = {}, options: Table = {}): Profile {
  // A fresh name prevents a project's lower-priority settings from adding grants to the host profile.
  return { id: `faber-${randomUUID().replaceAll('-', '')}`, places: table(places), workspace: table(workspace), options, body };
}
/** The options of a profile, as the sandbox takes them. */
export function config({ id, places, workspace, options, body }: Profile): Table {
  const filesystem = table<unknown>({ ...places, ':workspace_roots': workspace });
  return { ...options, default_permissions: id, [`permissions.${id}`]: { ...body, filesystem } };
}

const denied = (names: readonly string[]): Places => Object.fromEntries(names.map((name) => [name, 'deny']));

/** For checks and builds of a project: nothing of the person's is read, only the folder is written, no network. */
export async function sandboxConfig(root: string, writable: boolean): Promise<Table> {
  const made = profile(
    {
      ':root': 'deny', ':minimal': 'read', ':tmpdir': 'deny', ':slash_tmp': 'deny', glob_scan_max_depth: 3,
      ...denied(['~/.claude', '~/.codex', '~/.gemini', '~/.ssh', '~/.aws', '~/.claude.json', '~/.git-credentials', '~/.npmrc', '~/.config/gh']),
      ...denied(['~/AppData/Roaming/GitHub CLI', '~/.docker', '~/.azure', '~/.kube']),
    },
    {
      '.': writable ? 'write' : 'read', '.git': 'read', '.mcp.json': 'read',
      ...denied(['.claude', '.codex', '.gemini', '.ssh', '.aws', '**/*updater.key*', '**/.claude.json', '**/.git-credentials', '**/.npmrc']),
      ...denied(['**/hosts.yml', '**/credentials.toml', '.env', '.env.local', '.env.production', '.env.*.local']),
      ...denied(['**/.credentials.json', '**/credentials.json', '**/auth.json']),
    },
    { extends: ':workspace', network: { enabled: false } },
    {
      web_search: 'disabled',
      'sandbox_workspace_write.network_access': false,
      'sandbox_workspace_write.writable_roots': [],
      allow_login_shell: false,
      'shell_environment_policy.set': childEnv(root),
      'shell_environment_policy.ignore_default_excludes': false,
      ...(WINDOWS ? { 'windows.sandbox': 'mxc' } : {}),
    },
  );
  protectData(made, root);
  // A partial scan must not grant writes around unknown repository metadata.
  if (isAbsolute(root) && !(await repositoriesIn(root, made.workspace))) made.workspace['.'] = 'read';
  return config(made);
}
/** Keeps the metadata of every repository under `root` from being written. False when part of the folder was not seen. */
async function repositoriesIn(root: string, workspace: Places): Promise<boolean> {
  const pending = [{ path: root, below: '' }];
  for (let left = 10_000; pending.length; left--) {
    const dir = pending.pop();
    if (!dir) break;
    if (left === 0) return false;
    let entries: Dirent[];
    try {
      entries = await readdir(dir.path, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries) {
      // Windows reads a rule for `dot./.git` as one for `dot/.git`.
      if (!readable(entry.name) || (WINDOWS && bare(entry.name) !== entry.name)) return false;
      const path = join(dir.path, entry.name);
      const below = `${dir.below}${entry.name}`;
      if (sameAscii(bare(entry.name), '.git')) workspace[below] = 'read';
      else if (!secret(path, true) && folderIn(entry, path)) pending.push({ path, below: `${below}/` });
    }
  }
  return true;
}
/** A folder that is no link. One kept in a cloud says it is a link and is none. */
function folderIn(entry: Dirent, path: string): boolean {
  if (!entry.isSymbolicLink()) return entry.isDirectory();
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Where a program writes its temporary files, in the order Windows looks. */
function tempDir(): string {
  if (!WINDOWS) return process.env.TMPDIR ?? '/tmp';
  const named = ['TMP', 'TEMP', 'USERPROFILE', 'SystemRoot'].map((name) => process.env[name]).find(Boolean);
  return named ?? 'C:\\Windows';
}
/** Closes the Stores to writing. */
function protectData({ places, workspace }: Profile, root: string): void {
  const worked = normal(realOr(root));
  const profiles = storeRoots().profileDataRoots();
  for (const data of profiles) places[unified(besideIt(data, CHOICE_FILE))] = 'read';
  const place = placeFile(process.env);
  if (place !== undefined) places[unified(place)] = 'read';
  for (const data of [...profiles, ...connectedExternalRoots()].map(unified)) {
    places[data] = 'read';
    // A more specific workspace grant must not reopen a project nested in the data folder.
    if (inside(worked, normal(data))) workspace['.'] = 'read';
    for (const [alias, path] of [[':tmpdir', tempDir()], [':slash_tmp', '/tmp']] as const) {
      if (places[alias] !== 'deny' && inside(normal(realOr(path)), normal(data))) places[alias] = 'read';
    }
  }
}
/** The Stores on another drive that are there now. */
export const connectedExternalRoots = (): string[] => storeRoots().externalDataRoots().filter((path) => linkStat(path).ok);

/** Marks each path read-only in the sandbox profile a config names (`default_permissions`), so writes there fail for
 * commands too. Item 10 (decided 2026-11-13): the person's "never touch" rules. */
export function keepReadOnly(options: Table, paths: readonly string[]): void {
  const id = options.default_permissions;
  const body = typeof id === 'string' ? options[`permissions.${id}`] : null;
  if (!isObject(body) || !isObject(body.filesystem)) return;
  for (const path of paths) body.filesystem[unified(realOr(path))] = 'read';
}

/** Reads stay open; a Store is closed to writing, but for `root` itself when it is the verified folder of an attached copy. */
export function dataProfile(root: string, writable: boolean, ownCopy = false): Profile {
  const made = profile(
    { ':root': 'read', ...(writable ? {} : { ':tmpdir': 'read', ':slash_tmp': 'read' }) },
    { '.': writable ? 'write' : 'read' },
    { extends: ':workspace' },
  );
  protectData(made, root);
  if (ownCopy && writable) Object.assign(made.workspace, { '.': 'write', '.git': 'read' });
  return made;
}
/** Keep guarded modes' disk reads and native approvals, adding only the Store's write exclusion. */
export const dataSandboxConfig = (root: string, writable: boolean, ownCopy = false): Table => config(dataProfile(root, writable, ownCopy));

/** For the verified launch folder of an attached copy, or null when the copy is not what it looks like. */
export async function copyProfile(root: string, writable: boolean): Promise<Profile | null> {
  // Default deny lets the sandbox enter the granted copy without opening its parent or freezing the set of sibling names.
  const made = profile(
    { ':root': 'deny', ':minimal': 'read', ':tmpdir': 'deny', ':slash_tmp': 'deny', [unified(root)]: writable ? 'write' : 'read' },
    { '.git': 'read', '.mcp.json': 'read', '.faber/verify.local.json': 'read', ...denied(['.claude', '.codex', '.gemini', '.ssh', '.aws']) },
    {},
    { allow_login_shell: false },
  );
  const { places } = made;
  const whole = await unlinkedTree(root, 100_000, (path, names) => {
    if (secret(names.join('/'), true)) {
      if (names.length > 1 && secret(names.slice(0, -1).join('/'), true)) return;
      places[unified(path)] = 'deny';
      const first = unified(join(root, names[0] ?? ''));
      places[first] ??= 'read';
    } else if (sameAscii(bare(names.at(-1) ?? ''), '.git')) places[unified(path)] = 'read';
  });
  return whole ? made : null;
}
/** Use only for the verified launch folder of an attached copy on Windows. */
export async function managedCopyConfig(root: string, writable: boolean): Promise<Table | null> {
  const made = await copyProfile(root, writable);
  return made && config(made);
}

/** Child commands get no Git transport or GitHub authentication, without reading any credential value. */
export function childEnv(root: string): Record<string, string> {
  const tmp = join(root, '.faber/tmp');
  return {
    GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_COUNT: '2', GIT_CONFIG_PARAMETERS: '',
    GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false',
    GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/dev/null',
    GH_CONFIG_DIR: join(root, '.faber/no-gh-auth'), GH_PROMPT_DISABLED: '1',
    GH_TOKEN: '', GITHUB_TOKEN: '', GH_ENTERPRISE_TOKEN: '', GITHUB_ENTERPRISE_TOKEN: '',
    TMP: tmp, TEMP: tmp, TMPDIR: tmp,
    NODE_OPTIONS: '--preserve-symlinks --preserve-symlinks-main',
  };
}

/** A value as the sandbox's options spell it, keys in the order of their bytes. */
export function inline(value: unknown): string {
  if (typeof value === 'string') return literal(value);
  if (!isObject(value)) return JSON.stringify(value);
  return `{${Object.keys(value).sort(byteOrder).map((key) => `${literal(key)}=${inline(value[key])}`).join(',')}}`;
}
function literal(value: string): string {
  // Single-quoted TOML survives legacy PowerShell's native argument forwarding.
  if (!/['\n\r]/.test(value)) return `'${value}'`;
  // It drops the double quotes this one needs; a space written so cannot split the option there (`shellLine`).
  return JSON.stringify(value).replaceAll(' ', '\\u0020');
}
