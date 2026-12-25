// Catalog items made of several parts: skills, commands, agents and npm servers of one plugin. The parts share their parent's
// install, switch and removal; only the parent enters the ledger.
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { revision } from '../../lib/ids.ts';
import { asciiLower } from '../../lib/text.ts';
import type { PluginDefinition, PluginPart, ToolItem } from '../../shared/projects.ts';
import { folderDigest } from './kits/files.ts';
import { isPin, portableName, portablePath, validId } from './names.ts';
import { SKILL_LIMIT } from './unpack.ts';

/** The item of a plugin, as the ledger and Catalog see it. */
export function itemOf({ parts: _parts, ...item }: PluginDefinition): ToolItem {
  return item;
}
/** The name the CLIs know a part by. */
export const aliasOf = ({ cliName, id }: Pick<ToolItem, 'cliName' | 'id'>): string => cliName ?? id;
/** No dash at either end, so `<plugin>--<part>` splits back into exactly its two ids. */
const plainId = (id: string): boolean => validId(id) && !/^-|-$|--/.test(id);

const badPart = (): Error => new Error('Invalid, duplicate or overlapping plugin part');
/** Throws unless a server part is one pinned package Node can start on every system. */
function checkServer({ kind, server: item }: PluginPart): void {
  if (kind !== 'server' && item === undefined) return;
  if (kind !== 'server' || item === undefined) throw new Error('A server package belongs only to a server part');
  const { server } = item;
  if (!server) throw new Error('A plugin server needs a pinned npm package');
  const portable = !item.chatSafe && item.cliName === undefined && isPin(item.commit, 40) && isPin(item.digest) && portablePath(server.entry)
    && /\.[cm]?js$/.test(server.entry) && portablePath(server.package) && /^\d+\.\d+\.\d+$/.test(server.version);
  if (!portable) throw new Error('A plugin server is not R253-portable');
}
export function validateDefinition({ parts, ...item }: PluginDefinition): void {
  const right = plainId(item.id) && !item.chatSafe && item.cliName === undefined && item.server === undefined && isPin(item.commit, 40) && isPin(item.digest)
    && (item.path === '' || portablePath(item.path)) && item.repo.split('/').length === 2 && item.repo.split('/').every(portableName) && parts.length > 0 && parts.length <= 64;
  if (!right) throw new Error('Invalid pinned plugin definition');
  const ids = new Set<string>();
  const aliases = new Set<string>();
  const paths: string[] = [];
  for (const part of parts) {
    const named = part.kind === 'skill' || part.kind === 'agent';
    const alias = `${part.kind}:${aliasOf(part)}`;
    const path = asciiLower(part.path);
    if (!plainId(part.id) || `${item.id}--${part.id}`.length > 64 || ids.has(part.id) || !portablePath(part.path) || !isPin(part.digest)) throw badPart();
    if (part.cliName !== undefined && (!validId(part.cliName) || !named)) throw badPart();
    if (named && aliases.has(alias)) throw badPart();
    if (paths.some((one) => one === path || path.startsWith(`${one}/`) || one.startsWith(`${path}/`))) throw badPart();
    ids.add(part.id);
    if (named) aliases.add(alias);
    paths.push(path);
    checkServer(part);
  }
}

/** The digest of a part: a folder's as a skill's, a single file's of its bytes. */
export async function partDigest(path: string): Promise<string> {
  const own = await lstat(path);
  if (own.isDirectory()) return folderDigest(path);
  if (!own.isFile() || own.size > SKILL_LIMIT) throw new Error('Not a bounded plain plugin part');
  return revision(await readFile(path));
}

/** The items with each plugin taken apart into the skills and servers a session gets on their own. */
export function expand(items: readonly ToolItem[], definitions: readonly PluginDefinition[]): ToolItem[] {
  const parents = new Set(definitions.map(({ id }) => id));
  const parts = definitions.flatMap((definition) =>
    definition.parts.flatMap((part): ToolItem[] => {
      if (part.kind !== 'skill' && part.kind !== 'server') return [];
      const base = { ...(part.server ?? itemOf(definition)), id: `${definition.id}--${part.id}`, job: definition.job, tier: definition.tier };
      // Claude names a plugin's skill by its own front matter, so the index must say the same.
      return part.kind === 'skill'
        ? [{ ...base, cliName: aliasOf(part), digest: part.digest, path: `plugins/${definition.id}/source/${part.path}` }]
        : [{ ...base, path: `plugins/${definition.id}/servers/${part.id}` }];
    }));
  return [...items.filter(({ id }) => !parents.has(id)), ...parts];
}
/** The folder of a plugin's part under the store that keeps it. Only an id `expand` made may name one, never a path of the
 * catalog. */
export function partSource(root: string, { id, path, server }: ToolItem): string | undefined {
  const at = id.indexOf('--');
  const [parent, child] = [id.slice(0, Math.max(at, 0)), id.slice(at + 2)];
  if (at < 0 || !validId(parent) || !validId(child) || !portablePath(path)) return undefined;
  return path.startsWith(`plugins/${parent}/${server ? 'servers' : 'source'}/`) ? join(root, path) : undefined;
}
/** Throws when another item of the catalog brings a skill or an agent of the same name: the CLI would take one for the other. */
export function checkAliases(definition: PluginDefinition, resources: readonly ToolItem[], plugins: readonly PluginDefinition[]): void {
  const agents = plugins.filter(({ id }) => id !== definition.id).flatMap(({ parts }) => parts.filter(({ kind }) => kind === 'agent')).map(aliasOf);
  const skills = resources.filter((item) => item.server === undefined && !item.id.startsWith(`${definition.id}--`)).map(aliasOf);
  for (const part of definition.parts) {
    const taken = part.kind === 'skill' ? skills : part.kind === 'agent' ? agents : [];
    if (taken.includes(aliasOf(part))) throw new Error(`The plugin instruction name ${aliasOf(part)} is already used in the catalog`);
  }
}
