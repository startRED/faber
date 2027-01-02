// The project's list of MCP servers. The CLIs' reports supply names and status; the project's files supply names only.
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Reported } from '../contract/driver.ts';
import { inputHash } from '../core/model.ts';
import { isTheirs, PREFIX, theirNames, theirs } from '../core/own_servers.ts';
import { field } from '../lib/json.ts';
import type { Workers } from '../lib/workers.ts';
import { byteOrder, parseJson } from '../shared/codec/codec.ts';
import type { Vendor } from '../shared/model.ts';
import type { McpServerRow } from '../shared/projects.ts';
import { forbiddenFolder, relocatedCredentials } from '../store/permissions.ts';
import { isTable, parseToml } from '../store/project_rules/toml.ts';
import { pathWithin, sameFolder } from './project/git.ts';
import { ancestors, home } from './project_settings.ts';
import { linked, startOf } from './tool_inventory.ts';

const FILES: Readonly<Record<Vendor, string>> = { claude: '.mcp.json', local: '.mcp.json', codex: '.codex/config.toml', gemini: '.agents/mcp_config.json' };
const FILE_BYTES = 1024 * 1024;
const MAX_NAMES = 256;

const real = (path: string): Promise<string | undefined> => realpath(path).catch(() => undefined);
const ours = async (path: string, kind: 'file' | 'folder'): Promise<boolean> => {
  const own = await lstat(path).catch(() => undefined);
  return own !== undefined && (kind === 'file' ? own.isFile() : own.isDirectory()) && !(await linked(path, own).catch(() => true));
};
/** Whether a path is in a CLI's own setup, wherever its variables put it. */
async function personal(path: string, person: string | undefined): Promise<boolean> {
  if (person !== undefined && ['.codex', '.claude', '.gemini'].some((dir) => pathWithin(path, join(person, dir)))) return true;
  for (const [place, file] of relocatedCredentials((name) => process.env[name] ?? null)) {
    const at = await real(place);
    if (at !== undefined && (file ? sameFolder(path, at) : pathWithin(path, at))) return true;
  }
  return false;
}

/** The only places this feature may read. Resolution must stay in the project, including through junctions; a project may be a
 * drive root that holds the person's folder, and a link into that folder's setup still stays inside the project. */
async function projectFile(folder: string, relative: string, person: string | undefined): Promise<string | undefined> {
  const root = await real(folder);
  const own = person === undefined ? undefined : await real(person);
  if (root === undefined || (own !== undefined && sameFolder(own, root)) || (await forbiddenFolder(root))) return undefined;
  const written = join(root, relative);
  if (!(await ours(written, 'file')) || (relative.includes('/') && !(await ours(dirname(written), 'folder')))) return undefined;
  const path = await real(written);
  return path !== undefined && pathWithin(path, root) && !(await personal(path, own)) ? path : undefined;
}

const textOf = async (path: string): Promise<string | undefined> => {
  const bytes = await startOf(path, FILE_BYTES);
  return bytes.length > FILE_BYTES ? undefined : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
};
/** The names of the servers in the text of a CLI's file. Throws when it is not such a file. */
export function serverNames(text: string, vendor: Vendor): string[] {
  if (vendor === 'codex') {
    const servers = parseToml(text).get('mcp_servers');
    return isTable(servers) ? [...servers.keys()] : [];
  }
  const root: unknown = JSON.parse(text);
  const servers = typeof root === 'object' && root !== null && 'mcpServers' in root ? root.mcpServers : undefined;
  return typeof servers === 'object' && servers !== null && !Array.isArray(servers) ? Object.keys(servers) : [];
}
/** A hash of how the text of a project's `.mcp.json` sets one server up; nothing when it does not, or is no such file. */
export function serverSetup(text: string, server: string): string | undefined {
  try {
    const entry = field(field(parseJson(text), 'mcpServers'), server) ?? null;
    return entry === null ? undefined : inputHash(entry);
  } catch {
    return undefined;
  }
}
/** Longer than this is for the worker: a whole file at its limit holds the main loop for a quarter of a second. */
const AT_ONCE = 32 * 1024;
type Jobs = Pick<Workers, 'run'>;

/** The names of the servers a project's own file gives this CLI. `read` is given, so a test can say nothing else was opened. */
export async function projectNames(jobs: Jobs, folder: string, vendor: Vendor, person: string | undefined = home(), read: (path: string) => Promise<string | undefined> = textOf): Promise<ReadonlySet<string>> {
  try {
    const path = await projectFile(folder, FILES[vendor], person);
    const text = path === undefined ? undefined : await read(path);
    if (text === undefined) return new Set();
    const names = await (text.length > AT_ONCE ? jobs.run('serverNames', text, vendor) : serverNames(text, vendor));
    return new Set(names.sort(byteOrder).slice(0, MAX_NAMES));
  } catch {
    return new Set();
  }
}
/** Every file Claude Code would find servers in for a folder: in it and in each one above, the nearest last, which wins. Only for
 * files the person trusted as they are, so none of them is a link. One it cannot read would keep it from starting. */
export async function serverFiles(folder: string): Promise<string[]> {
  const files = await Promise.all(ancestors(resolve(folder)).map(async (dir) => {
    const path = join(dir, FILES.claude);
    return textOf(path).then((text) => (serverNames(text ?? '', 'claude').length > 0 ? [path] : []), () => []);
  }));
  return files.flat().sort((a, b) => a.length - b.length);
}
/** `serverSetup` of the project's own file, which is read as the list of servers reads it: within bounds and through no link. */
export async function projectSetup(jobs: Jobs, folder: string, server: string, person: string | undefined = home()): Promise<string | undefined> {
  const path = await projectFile(folder, FILES.claude, person).catch(() => undefined);
  const text = path === undefined ? undefined : await textOf(path).catch(() => undefined);
  if (text === undefined) return undefined;
  return text.length > AT_ONCE ? jobs.run('serverSetup', text, server) : serverSetup(text, server);
}

export interface Known {
  readonly vendor: Vendor;
  /** What Faber handed to the session. */
  readonly added: ReadonlySet<string>;
  /** The catalog's servers on this computer. */
  readonly installed: ReadonlySet<string>;
  readonly disabled: ReadonlySet<string>;
  /** Named by the project's own files. */
  readonly project: ReadonlySet<string>;
}
/** One row per server, by name, with where it came from. The catalog's have a switch, and the ones a CLI opens by itself. */
export function rows(reported: readonly Reported[], { vendor, added, installed, disabled, project }: Known): McpServerRow[] {
  const outside = (name: string, fixed = false): Pick<McpServerRow, 'source' | 'enabled'> => ({
    source: project.has(name) ? 'project' : 'user',
    ...(!fixed && isTheirs(theirs(vendor, name)) ? { enabled: !disabled.has(theirs(vendor, name)) } : {}),
  });
  const out = new Map<string, McpServerRow>();
  for (const { name, status, fixed } of reported) {
    const its = !added.has(name) ? outside(name, fixed) : name.startsWith(PREFIX) ? { source: 'own' as const } : { source: 'catalog' as const, enabled: !disabled.has(name) };
    out.set(name, { name, ...its, ...(status === undefined ? {} : { status }) });
  }
  for (const name of installed) if (!out.has(name)) out.set(name, { name, source: 'catalog', enabled: !disabled.has(name) });
  // One that is off is not in the CLI's report: without its row nobody could switch it on again.
  for (const name of theirNames(disabled, vendor)) if (!out.has(name)) out.set(name, { name, ...outside(name) });
  return [...out.values()].sort((a, b) => byteOrder(a.name, b.name));
}
