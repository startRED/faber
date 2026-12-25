// The project's list of MCP servers. The CLIs' reports supply names and status; the project's files supply names only.
import { lstat, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Reported } from '../contract/driver.ts';
import { PREFIX } from '../core/own_servers.ts';
import { byteOrder } from '../shared/codec/codec.ts';
import type { Vendor } from '../shared/model.ts';
import type { McpServerRow } from '../shared/projects.ts';
import { forbiddenFolder, relocatedCredentials } from '../store/permissions.ts';
import { isTable, parseToml } from '../store/project_rules/toml.ts';
import { pathWithin, sameFolder } from './project/git.ts';
import { home } from './project_settings.ts';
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
function namesOf(text: string, vendor: Vendor): string[] {
  if (vendor === 'codex') {
    const servers = parseToml(text).get('mcp_servers');
    return isTable(servers) ? [...servers.keys()] : [];
  }
  const root: unknown = JSON.parse(text);
  const servers = typeof root === 'object' && root !== null && 'mcpServers' in root ? root.mcpServers : undefined;
  return typeof servers === 'object' && servers !== null && !Array.isArray(servers) ? Object.keys(servers) : [];
}
/** The names of the servers a project's own file gives this CLI. `read` is given, so a test can say nothing else was opened. */
export async function projectNames(folder: string, vendor: Vendor, person: string | undefined = home(), read: (path: string) => Promise<string | undefined> = textOf): Promise<ReadonlySet<string>> {
  try {
    const path = await projectFile(folder, FILES[vendor], person);
    const text = path === undefined ? undefined : await read(path);
    return new Set(text === undefined ? [] : namesOf(text, vendor).sort(byteOrder).slice(0, MAX_NAMES));
  } catch {
    return new Set();
  }
}

export interface Known {
  /** What Faber handed to the session. */
  readonly added: ReadonlySet<string>;
  /** The catalog's servers on this computer. */
  readonly installed: ReadonlySet<string>;
  readonly disabled: ReadonlySet<string>;
  /** Named by the project's own files. */
  readonly project: ReadonlySet<string>;
}
/** One row per server, by name, with where it came from. Only the catalog's have a switch here. */
export function rows(reported: readonly Reported[], { added, installed, disabled, project }: Known): McpServerRow[] {
  const out = new Map<string, McpServerRow>();
  for (const { name, status } of reported) {
    const source = !added.has(name) ? (project.has(name) ? 'project' : 'user') : name.startsWith(PREFIX) ? 'own' : 'catalog';
    out.set(name, { name, source, ...(status === undefined ? {} : { status }), ...(source === 'catalog' ? { enabled: !disabled.has(name) } : {}) });
  }
  for (const name of installed) if (!out.has(name)) out.set(name, { name, source: 'catalog', enabled: !disabled.has(name) });
  return [...out.values()].sort((a, b) => byteOrder(a.name, b.name));
}
