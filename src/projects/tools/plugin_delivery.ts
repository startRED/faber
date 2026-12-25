// The commands and agents a plugin brings, in the folders of a session's copy. Claude Code reads their Markdown; for Codex each
// agent also gets a role layer, which holds its instructions and nothing else: no tool, model, permission or sandbox.
import { link, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { missing } from '../../lib/files.ts';
import { revision } from '../../lib/ids.ts';
import { byteLength, trim } from '../../lib/text.ts';
import type { PluginDefinition, PluginPart, PluginPartKind } from '../../shared/projects.ts';
import { frontMatter } from '../project_skills/front.ts';
import { plainFolder } from '../tool_inventory.ts';
import { checkedDescription } from './kits/choose.ts';
import { copyNew, folderDigest, holdsExactly, type Room, smallFile, take } from './kits/files.ts';
import type { AgentPart, PluginParts } from './kits/store.ts';
import { partDigest } from './plugins.ts';
import { checkPlugin } from './plugins/check.ts';
import { tomlString } from './plugin_delivery/toml.ts';

const FOLDERS = { command: 'commands', agent: 'agents' } as const;
type Native = keyof typeof FOLDERS;
const nameOf = (plugin: PluginDefinition, part: PluginPart): string => `${plugin.id}--${part.id}`;
const native = (plugins: readonly PluginDefinition[], kind: Native): { plugin: PluginDefinition; part: PluginPart; name: string }[] =>
  plugins.flatMap((plugin) => plugin.parts.filter((part) => part.kind === kind).map((part) => ({ plugin, part, name: nameOf(plugin, part) })));
const strict = (bytes: Uint8Array): string => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);

/** An agent's role layer. It opens and splits the front matter exactly as the check at the install does, so what installed always
 * has a closing line here. */
export function roleLayer(markdown: string): string {
  const front = frontMatter(markdown);
  if (front === undefined) throw new Error('Invalid checked agent front matter');
  for (let from = 0; from < front.length;) {
    const end = front.indexOf('\n', from);
    const next = end < 0 ? front.length : end + 1;
    if (trim(front.slice(from, next)) === '---') return `developer_instructions = ${tomlString(front.slice(next))}\n`;
    from = next;
  }
  throw new Error('Unclosed checked agent front matter');
}
/** The files the parts of one kind make. */
export const names = (plugins: readonly PluginDefinition[], kind: PluginPartKind): string[] =>
  kind === 'command' || kind === 'agent' ? native(plugins, kind).flatMap(({ name }) => (kind === 'agent' ? [`${name}.md`, `${name}.toml`] : [`${name}.md`])) : [];

/** Whether the plugin's files were read and are others. One that is a link or cannot be read says nothing. */
export async function sourceChanged(root: string, { id, digest, parts }: PluginDefinition): Promise<boolean> {
  const parent = join(root, 'plugins', id);
  for (const folder of [root, join(root, 'plugins'), parent, join(parent, 'source')]) if (!(await plainFolder(folder))) return false;
  const other = (folder: string, pinned: string): Promise<boolean> => folderDigest(folder).then((now) => now !== pinned, () => false);
  if (await other(join(parent, 'source'), digest)) return true;
  if (!(await plainFolder(join(parent, 'servers')))) return false;
  for (const part of parts) {
    const folder = join(parent, 'servers', part.id);
    if (part.server && (await plainFolder(folder)) && (await other(folder, part.server.digest))) return true;
  }
  return false;
}
async function copyPart(from: string, target: string, part: PluginPart, name: string, room: Room): Promise<void> {
  if ((await partDigest(from)) !== part.digest) throw new Error('The plugin part changed during snapshot preparation');
  take(room, (await lstat(from)).size);
  await mkdir(target, { recursive: true });
  if (!(await plainFolder(target))) throw new Error('Not a plain native part folder');
  const dest = join(target, `${name}.md`);
  await link(from, dest).catch(() => copyNew(from, dest));
  if (part.kind !== 'agent') return;
  const layer = roleLayer(strict(await readFile(dest)));
  take(room, byteLength(layer));
  await writeFile(join(target, `${name}.toml`), layer, { flag: 'wx' });
}
async function partIs(folder: string, { digest, kind }: PluginPart, name: string): Promise<boolean> {
  const bytes = await smallFile(join(folder, `${name}.md`));
  if (!bytes || revision(bytes) !== digest) return false;
  if (kind !== 'agent') return true;
  try {
    return (await smallFile(join(folder, `${name}.toml`)))?.equals(Buffer.from(roleLayer(strict(bytes)))) === true;
  } catch {
    return false;
  }
}
/** Whether the copy's own folders hold these plugins' parts, unchanged, and nothing else. */
export async function intact(root: string, plugins: readonly PluginDefinition[]): Promise<boolean> {
  for (const kind of ['command', 'agent'] as const) {
    const [folder, expected] = [join(root, FOLDERS[kind]), names(plugins, kind)];
    if (expected.length === 0) {
      if (await lstat(folder).then(() => true, (e: unknown) => !missing(e))) return false;
      continue;
    }
    if (!(await holdsExactly(folder, expected))) return false;
    for (const { part, name } of native(plugins, kind)) if (!(await partIs(folder, part, name))) return false;
  }
  return true;
}
export async function agents(root: string, plugins: readonly PluginDefinition[]): Promise<AgentPart[]> {
  const found: AgentPart[] = [];
  for (const { part, name } of native(plugins, 'agent')) {
    const bytes = await smallFile(join(root, 'agents', `${name}.md`));
    if (!bytes) throw new Error('Unreadable checked agent');
    if (revision(bytes) !== part.digest) throw new Error('The agent changed during metadata preparation');
    found.push({ name: `faber-${name}`, path: join(root, 'agents', `${name}.toml`), description: checkedDescription(strict(bytes), part.id) });
  }
  return found;
}

/** What the kits ask of the plugins a store holds. `rootOf` says which drive keeps one. */
export const pluginParts = (rootOf: (id: string) => Promise<string>): PluginParts => ({
  async verified(plugin) {
    const root = await rootOf(plugin.id);
    if (!(await plainFolder(root)) || !(await plainFolder(join(root, 'plugins')))) return false;
    return checkPlugin(plugin, join(root, 'plugins', plugin.id)).then(() => true, () => false);
  },
  changed: async (plugin) => sourceChanged(await rootOf(plugin.id), plugin),
  async copy(target, plugins, room) {
    for (const plugin of plugins) {
      const root = await rootOf(plugin.id);
      for (const part of plugin.parts) {
        if (part.kind !== 'command' && part.kind !== 'agent') continue;
        await copyPart(join(root, 'plugins', plugin.id, 'source', part.path), join(target, FOLDERS[part.kind]), part, nameOf(plugin, part), room);
      }
    }
  },
  intact,
  agents,
});
