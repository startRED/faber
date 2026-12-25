// One checked copy of everything switched on, which every session shares. The CLIs read it instead of the store, so a change
// of the catalog never reaches a session under way.
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerLaunch } from '../../../contract/driver.ts';
import { missing, retryBusy } from '../../../lib/files.ts';
import { encode } from '../../../shared/codec/json.ts';
import { kitSnapshotState } from '../../../shared/codec/projects.ts';
import type { PluginDefinition, ToolItem } from '../../../shared/projects.ts';
import { byCodePoint } from '../../../lib/text.ts';
import { plain, plainFile, plainFolder } from '../../tool_inventory.ts';
import type { FindNode } from '../node.ts';
import { copyChecked, folderDigest, holdsExactly, inUse, keep, MARKER, plainWay, type Room, smallFile, sweepCopies, temporaryCopy } from './files.ts';
import { type AgentPart, hasNativeParts, isComputer, launchName, ownerOf, type ToolStore } from './store.ts';

const SNAPSHOT_LIMIT = 256 * 1024 * 1024;
export const MANIFEST = '{"name":"faber","description":"Skills Faber installed from its catalog, each from its own repository.","version":"1.0.0"}';
const STATE = '.catalog.json';
const PLUGIN = '.claude-plugin';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Sixteen bytes of a hash, written as the first engine named its folders and server sets. */
export const uuidOf = (...pieces: string[]): string => {
  const hash = createHash('sha256');
  for (const piece of pieces) hash.update(piece);
  return hash.digest('hex').slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
};

/** What a snapshot is made of. */
export interface Wanted {
  readonly items: readonly ToolItem[];
  readonly plugins: readonly PluginDefinition[];
}
/** What a snapshot holds, as it is written in it. The control of the computer runs from the store's own checked files. */
export const stateOf = ({ items, plugins }: Wanted): { readonly held: readonly ToolItem[]; readonly text: string } => {
  const held = items.filter((item) => !isComputer(item)).sort((a, b) => byCodePoint(a.id, b.id));
  return { held, text: encode(kitSnapshotState, { items: [...held], plugins: [...plugins] }) };
};

export interface Snapshot {
  readonly root: string;
  readonly plugins: readonly PluginDefinition[];
  /** `root` holds a folder of skills, commands or agents for Claude Code. */
  readonly plugin: boolean;
  readonly skills: string | undefined;
  readonly servers: readonly ServerLaunch[];
  readonly agents: readonly AgentPart[];
  release(): void;
}

/** An item whose own files in the store are no longer the pinned ones. */
export class InvalidItem extends Error {
  readonly id: string;
  constructor(id: string) {
    super(id);
    this.id = id;
  }
}

/** The digest of an item's files in the store. Throws when they cannot be read or a link stands in their way. */
export async function sourceDigest(store: ToolStore, item: ToolItem): Promise<string> {
  // An empty digest is no item's.
  if (item.runtime !== undefined && !(await store.runtimes.verifiedCached(item))) return '';
  const folder = await store.source(item);
  if (!(await plainWay(await store.sourceRoot(ownerOf(store, item.id)), folder))) throw new Error('Not a plain catalog source folder');
  return folderDigest(folder);
}

export const folderOf = (root: string, item: ToolItem): string => join(root, item.server === undefined ? 'skills' : 'servers', item.id);

async function treeBytes(root: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) total += await treeBytes(join(root, entry.name));
    else if (entry.isFile()) total += await lstat(join(root, entry.name)).then((own) => own.size, () => 0);
  }
  return total;
}
const isManifest = async (root: string): Promise<boolean> =>
  (await holdsExactly(join(root, PLUGIN), ['plugin.json'])) && (await smallFile(join(root, PLUGIN, 'plugin.json')))?.toString('latin1') === MANIFEST;
/** The folder Claude Code loads is what Faber placed: it would load whatever else a plugin folder holds. */
export async function pluginIntact(root: string, held: readonly ToolItem[]): Promise<boolean> {
  const known = new Set([MARKER, STATE, PLUGIN, 'skills', 'servers', 'commands', 'agents']);
  return (await plainFolder(root)) && (await isManifest(root)) && (await holdsExactly(join(root, 'skills'), held.filter((item) => item.server === undefined).map((item) => item.id)))
    && (await readdir(root).then((names) => names.every((name) => known.has(name)), () => false));
}

/** Every file of the snapshot is the one that was checked, and nothing else is there. */
async function intact(store: ToolStore, root: string, held: readonly ToolItem[], plugins: readonly PluginDefinition[], state: string): Promise<boolean> {
  if (!(await plainFolder(root)) || !(await plainFile(join(root, MARKER))) || (await smallFile(join(root, STATE)))?.toString('utf8') !== state) return false;
  const expected = new Set([MARKER, STATE]);
  const skills = held.filter((item) => item.server === undefined);
  const servers = held.filter((item) => item.server !== undefined);
  const native = hasNativeParts(plugins);
  if (servers.length > 0) {
    expected.add('servers');
    if (!(await holdsExactly(join(root, 'servers'), servers.map((item) => item.id)))) return false;
  }
  if (skills.length > 0 || native) {
    expected.add('skills').add(PLUGIN);
    if (!(await isManifest(root)) || !(await holdsExactly(join(root, 'skills'), skills.map((item) => item.id)))) return false;
  }
  for (const item of held) {
    const folder = folderOf(root, item);
    if (!(await plainFolder(folder)) || (await folderDigest(folder).catch(() => '')) !== item.digest) return false;
  }
  for (const { kind } of plugins.flatMap((plugin) => plugin.parts)) if (kind === 'command' || kind === 'agent') expected.add(`${kind}s`);
  if (!(await holdsExactly(root, expected)) || !(await store.parts.intact(root, plugins))) return false;
  let bytes = 0;
  for (const name of ['skills', 'servers', 'commands', 'agents']) bytes += await treeBytes(join(root, name));
  return bytes <= SNAPSHOT_LIMIT;
}

async function fill(store: ToolStore, folder: string, held: readonly ToolItem[], plugins: readonly PluginDefinition[], state: string): Promise<void> {
  await mkdir(folder);
  await writeFile(join(folder, MARKER), '');
  await writeFile(join(folder, STATE), state);
  const room: Room = { left: SNAPSHOT_LIMIT };
  for (const item of held) {
    const target = folderOf(folder, item);
    await mkdir(join(target, '..'), { recursive: true });
    await copyChecked(await store.source(item), target, room, item.server === undefined && item.runtime === undefined);
    if ((await folderDigest(target)) === item.digest) continue;
    if ((await sourceDigest(store, item)) !== item.digest) throw new InvalidItem(item.id);
    throw new Error('The catalog snapshot changed during preparation');
  }
  await store.parts.copy(folder, plugins, room);
  if (held.some((item) => item.server === undefined) || hasNativeParts(plugins)) {
    await mkdir(join(folder, 'skills'), { recursive: true });
    await mkdir(join(folder, PLUGIN));
    await writeFile(join(folder, PLUGIN, 'plugin.json'), MANIFEST);
  }
  if (!(await intact(store, folder, held, plugins, state))) throw new Error('The catalog snapshot failed verification');
}

export interface Making {
  /** Node for the servers; none leaves them out. */
  readonly node: FindNode;
  /** Whether the catalog is still the one this copy was asked for. */
  readonly current: () => Promise<boolean>;
}
/** The snapshot of what is wanted, made or found, and kept from the sweep until `release`. Nothing when nothing is wanted. */
export async function snapshot(store: ToolStore, wanted: Wanted, { node, current }: Making): Promise<Snapshot | undefined> {
  const { items, plugins } = wanted;
  if (items.length === 0 && plugins.length === 0) return undefined;
  for (const path of [store.root, ...['plugin', 'plugin/skills', 'servers'].map((name) => join(store.root, name))]) {
    if ((await lstat(path).catch(() => null)) && !(await plainFolder(path))) throw new Error('Not a plain catalog store folder');
  }
  const { held, text: state } = stateOf(wanted);
  const parent = join(store.root, 'kits');
  await mkdir(parent, { recursive: true });
  if (!(await plainFolder(parent))) throw new Error('Not a plain kit folder');
  let root = join(parent, uuidOf('faber-catalog-snapshot-v5\0', state));
  const there = await lstat(root).then(() => true, (e: unknown) => !missing(e));
  if (there && !(await plainFolder(root))) throw new Error('Not a plain cached snapshot folder');
  const beside = (): string => join(parent, randomUUID());
  let release: (() => void) | undefined;
  if (there && (await intact(store, root, held, plugins, state))) {
    if (!(await current())) throw new Error('Catalog changed during preparation');
    release = keep(root);
  } else {
    const made = await temporaryCopy(store.root, '.kit-staging-');
    try {
      await fill(store, made.path, held, plugins, state);
      if (!(await current())) throw new Error('Catalog changed during preparation');
      // A folder that is not what it should be is replaced, and left alone while a session reads it.
      if (there && inUse(root)) root = beside();
      else if (there) await retryBusy(() => rm(root, { recursive: true, force: true }));
      release = keep(root);
      await retryBusy(() => rename(made.path, root));
    } catch (e) {
      release?.();
      throw e;
    } finally {
      await made.done();
    }
  }
  try {
    const command = held.some((item) => item.server !== undefined) ? await node() : undefined;
    const servers = held.flatMap((item): ServerLaunch[] =>
      item.server === undefined || command === undefined
        ? []
        : [{ name: launchName(item), command, args: [join(folderOf(root, item), item.server.entry), ...item.server.args], env: { ...item.server.env } }]);
    const skills = held.some((item) => item.server === undefined) ? join(root, 'skills') : undefined;
    return { root, plugins, plugin: skills !== undefined || hasNativeParts(plugins), skills, servers, agents: await store.parts.agents(root, plugins), release };
  } catch (e) {
    release();
    throw e;
  }
}

/** Removes copies cut short and snapshots of another state of the catalog that no session reads. */
export async function sweep(store: ToolStore, wanted: Wanted | undefined): Promise<void> {
  if (!(await plainFolder(store.root))) return;
  for (const root of await store.fileRoots()) await sweepCopies(root);
  const state = wanted && stateOf(wanted).text;
  const parent = join(store.root, 'kits');
  if (!(await plainFolder(parent))) return;
  for (const name of await readdir(parent).catch(() => [])) {
    const root = join(parent, name);
    if (!UUID.test(name) || inUse(root) || !(await plainFolder(root))) continue;
    if (state !== undefined && (await smallFile(join(root, STATE)))?.toString('utf8') === state) continue;
    // A mark that is not a file was planted: such a folder is left for the person.
    const mark = await plain(join(root, MARKER));
    if (mark?.isFile() || (await lstat(join(root, MARKER)).then(() => false, missing))) await rm(root, { recursive: true, force: true }).catch(() => {});
  }
}
