// Where each tool of the store is and which one counts as installed. The ledger (`installed.json`) and the files must both say
// so: an install that was cut leaves nothing a session would load half.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { missing, realDisk, replaceFile } from '../../lib/files.ts';
import { openCatalogFile } from '../../native/index.ts';
import { byteOrder, map, str } from '../../shared/codec/codec.ts';
import { decode, encodePretty } from '../../shared/codec/json.ts';
import type { PluginDefinition, ToolItem } from '../../shared/projects.ts';
import { folderDigest, smallFile } from './kits/files.ts';
import { fileRoots, sameStore, sourceRoot } from './location.ts';
import { validId } from './names.ts';
import { listed, mustBePlain } from './plain.ts';
import { sameItem } from './same.ts';
import { itemOf as pluginItem } from './plugins.ts';
import { checkPlugin } from './plugins/check.ts';
import { verify } from './runtime/integrity.ts';

export interface Stock {
  /** Faber's data folder; the store is its `tools`. */
  readonly data: string;
  readonly root: string;
  /** The `tools` folder of the drive the person chose for what is installed from now on. */
  newRoot(): Promise<string | undefined>;
  readonly items: readonly ToolItem[];
  readonly resources: readonly ToolItem[];
  readonly plugins: readonly PluginDefinition[];
}
export const itemOf = ({ items }: Stock, id: string): ToolItem | undefined => items.find((item) => item.id === id);
export const pluginOf = ({ plugins }: Pick<Stock, 'plugins'>, id: string): PluginDefinition | undefined => plugins.find((plugin) => plugin.id === id);

/** The kind's folder under a store. */
export const shelfOf = (stock: Pick<Stock, 'plugins'>, item: ToolItem): string => (item.runtime ? 'runtimes' : pluginOf(stock, item.id) ? 'plugins' : item.server ? 'servers' : 'plugin/skills');
export const folderAt = (stock: Stock, root: string, item: ToolItem): string => join(root, shelfOf(stock, item), item.id);
export const folderOf = async (stock: Stock, item: ToolItem): Promise<string> => folderAt(stock, await sourceRoot(stock, item.id), item);
export const disabledCopy = async (stock: Stock, id: string): Promise<string> => join(await sourceRoot(stock, id), 'disabled', id);
export const removedCopy = async (stock: Stock, id: string): Promise<string> => join(await sourceRoot(stock, id), 'removed', id);

/** Whether the name is taken, by a link too. Throws when that cannot be told. */
export const taken = (path: string): Promise<boolean> =>
  lstat(path).then(() => true, (e: unknown) => {
    if (missing(e)) return false;
    throw e;
  });
/** Whether something is there to use. */
export const present = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

/** The file or folder without which a tool's folder is no tool. */
const hasMarker = (stock: Stock, item: ToolItem, folder: string): Promise<boolean> => {
  const plugin = pluginOf(stock, item.id) !== undefined;
  const marker = plugin ? 'source' : item.runtime ? 'instructions/SKILL.md' : (item.server?.entry ?? 'SKILL.md');
  return stat(join(folder, marker)).then((own) => (plugin ? own.isDirectory() : own.isFile()), () => false);
};
const ledgerPath = (stock: Pick<Stock, 'root'>): string => join(stock.root, 'installed.json');
const ledgerFile = map(str);
/** Each installed tool of the catalog and the commit it came from. */
export async function installed(stock: Stock): Promise<Map<string, string>> {
  const bytes = await smallFile(ledgerPath(stock));
  let said: Record<string, string> = {};
  try {
    if (bytes) said = decode(ledgerFile, strictText(bytes)) as Record<string, string>;
  } catch {
    // A damaged ledger lists nothing.
  }
  return standing(stock, said);
}
/** Those of a ledger whose files are there. */
export async function standing(stock: Stock, said: Ledger): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const id of Object.keys(said).sort(byteOrder)) {
    const item = itemOf(stock, id);
    if (!item || !validId(id)) continue;
    if ((await hasMarker(stock, item, await folderOf(stock, item))) || (await hasMarker(stock, item, await disabledCopy(stock, id)))) found.set(id, said[id]!);
  }
  return found;
}
/** Whether an installed copy stands where sessions are given it from, by its files alone. */
export const standsOn = async (stock: Stock, id: string): Promise<boolean> => {
  const item = itemOf(stock, id);
  return item !== undefined && validId(id) && !(await present(await disabledCopy(stock, id))) && hasMarker(stock, item, await folderOf(stock, item));
};

const METADATA = 1024 * 1024;
/** The bytes of one of the store's own files, held so its name cannot be swapped meanwhile; nothing when it is not there. */
export async function ownBytes(path: string): Promise<Buffer | undefined> {
  if (!(await taken(path))) return undefined;
  await mustBePlain(path, 'file');
  using file = await openCatalogFile(dirname(path), basename(path));
  const bytes = await file.read(0, METADATA + 1);
  if (bytes.length > METADATA) throw new Error('Catalog metadata is too large');
  return bytes;
}
/** JSON bytes must be real UTF-8 without a byte order mark. */
export const strictText = (bytes: Uint8Array): string => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
export type Ledger = Record<string, string>;
/** The ledger as it is written, whatever it names. */
export async function writtenLedger(stock: Pick<Stock, 'root'>): Promise<Ledger> {
  const bytes = await ownBytes(ledgerPath(stock));
  if (!bytes) return {};
  try {
    return decode(ledgerFile, strictText(bytes)) as Ledger;
  } catch {
    throw new Error('Could not read the catalog ledger');
  }
}
export const SHELVES = ['plugin/skills', 'servers', 'plugins', 'runtimes', 'disabled'] as const;
/** Listed with no pin's name: kept, given to no session, until the person replaces it. */
const UNKNOWN = 'unknown';
/** Whether the list is there and says something. One that cannot be opened now throws: it is not damaged for that. */
async function legible(path: string): Promise<boolean> {
  const bytes = await ownBytes(path);
  try {
    return bytes !== undefined && sound(decode(ledgerFile, strictText(bytes)) as Ledger);
  } catch {
    return false;
  }
}
const sound = (said: Ledger): boolean => Object.entries(said).every(([id, commit]) => validId(id) && commit !== '');
/** The ids the list names; nothing when it is gone, damaged or cannot be opened, and then no tool is taken for gone. */
export async function listedIds(stock: Pick<Stock, 'root'>): Promise<((id: string) => boolean) | undefined> {
  const path = ledgerPath(stock);
  if (!(await taken(path)) || !(await legible(path).catch(() => false))) return undefined;
  const said = await writtenLedger(stock);
  return (id) => Object.hasOwn(said, id);
}
async function namesIn(folder: string): Promise<string[]> {
  const found = await listed(folder);
  if (!found) throw new Error('A folder of the tool store cannot be read');
  return found;
}
/** The tools whose originals an open move may still have set aside: those its journal names, or every one kept when the
 * journal cannot be read. */
async function movedOriginals(data: string): Promise<string[]> {
  const own = join(data, 'storage-move');
  if (!(await taken(join(own, 'journal.json')))) return [];
  try {
    const { items } = JSON.parse(((await smallFile(join(own, 'journal.json'))) ?? Buffer.of()).toString('utf8')) as { items: { id: string }[] };
    return items.map((item) => item.id);
  } catch {
    const names: string[] = [];
    for (const attempt of await namesIn(join(own, 'old'))) for (const shelf of SHELVES) names.push(...(await namesIn(join(own, 'old', attempt, shelf))));
    return names;
  }
}
/** A list that is gone or damaged is written again before anything else writes one, from everything that accounts for a
 * tool: the shelves, the records of those on a drive, and the originals a move holds. A tool whose copy, where its record
 * says it lives, matches its pin is listed as that pin; every other one as `UNKNOWN`. Nothing is written while a folder
 * that has to be read cannot be. */
export async function relist(stock: Stock): Promise<void> {
  const path = ledgerPath(stock);
  const there = await taken(path);
  if (there && (await legible(path))) return;
  /** Each tool, and the folder to judge it by; none when its copy is not where it lives. */
  const found = new Map<string, string | undefined>();
  const count = async (name: string, folder?: string): Promise<void> => {
    if (validId(name) && itemOf(stock, name) && !found.get(name)) found.set(name, folder);
  };
  for (const root of await fileRoots(stock)) {
    for (const shelf of SHELVES) {
      for (const name of await namesIn(join(root, shelf))) await count(name, validId(name) && (await sameStore(await sourceRoot(stock, name), root)) ? join(root, shelf, name) : undefined);
    }
  }
  for (const name of await namesIn(join(stock.root, 'locations'))) if (name.endsWith('.json')) await count(name.slice(0, -'.json'.length));
  // `storage-move/held` of the data folder: `moving/recovery.ts`.
  for (const shelf of SHELVES) for (const name of await namesIn(join(stock.data, 'storage-move', 'held', shelf))) await count(name);
  for (const name of await movedOriginals(stock.data)) await count(name);
  if (!there && found.size === 0) return;
  const said: Record<string, string> = {};
  for (const id of [...found.keys()].sort(byteOrder)) {
    const [item, folder] = [itemOf(stock, id)!, found.get(id)];
    said[id] = (folder !== undefined && (await pinOf(stock, folder, item))) || UNKNOWN;
  }
  // Kept for whoever wants to read what was in it.
  if (there) await rename(path, `${path}.damaged-${randomUUID().slice(0, 8)}`);
  await writeLedger(stock, said);
}
/** The ledger as a change starts from it: empty when there is none, and never guessed when it cannot be read. */
export async function ledger(stock: Stock): Promise<Ledger> {
  await relist(stock);
  const said = await writtenLedger(stock);
  if (!sound(said)) throw new Error('Invalid catalog ledger');
  return said;
}
/** The ledger of a store that must have one. */
export async function savedLedger(stock: Stock): Promise<Ledger> {
  await relist(stock);
  if (!(await taken(ledgerPath(stock)))) throw new Error('The tool is not installed');
  return ledger(stock);
}
export async function writeLedger(stock: Stock, said: Ledger): Promise<void> {
  await mkdir(stock.root, { recursive: true });
  await replaceFile(realDisk, ledgerPath(stock), encodePretty(ledgerFile, said));
}

/** The item as the copy at this pin has it: a skill whose pin moved on is still the one Faber checked at its old pin. */
export function itemAt(item: ToolItem, commit: string | undefined): ToolItem {
  const was = item.earlier?.find((one) => one.commit === commit);
  return was ? { ...item, ...was } : item;
}
/** Whether a folder holds exactly what the item was at this pin, today's or an earlier one. */
export async function checkedAt(stock: Stock, folder: string, item: ToolItem, commit: string): Promise<boolean> {
  const then = itemAt(item, commit);
  return then.commit === commit && verifyItem(stock, folder, then);
}
/** The pin whose files a folder holds, today's or an earlier one; undefined for anything else. */
async function pinOf(stock: Stock, folder: string, item: ToolItem): Promise<string | undefined> {
  for (const { commit } of [item, ...(item.earlier ?? [])]) if (await checkedAt(stock, folder, item, commit).catch(() => false)) return commit;
  return undefined;
}
/** Whether a folder holds exactly what the catalog pins for the item. Anything unreadable is not. */
export async function verifyItem(stock: Stock, folder: string, item: ToolItem): Promise<boolean> {
  if (item.runtime) return verify(folder, item);
  const plugin = pluginOf(stock, item.id);
  if (plugin) return sameItem(pluginItem(plugin), item) && checkPlugin(plugin, folder).then(() => true, () => false);
  if ((await folderDigest(folder).catch(() => undefined)) !== item.digest) return false;
  return item.server === undefined || stat(join(folder, item.server.entry)).then((own) => own.isFile(), () => false);
}
/** Whether a copy of the item's files is in the store, on or off. Throws when its place cannot be used. */
export const hasFiles = async (stock: Stock, item: ToolItem): Promise<boolean> => (await taken(await folderOf(stock, item))) || taken(await disabledCopy(stock, item.id));
