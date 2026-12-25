// Which drive holds each tool. One the person moved, or installed after choosing another drive, has a record in `locations/`;
// while that drive is away its place stays taken, and nothing is installed a second time somewhere else.
import { lstat, mkdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { type Disk, missing, realDisk, replaceFile } from '../../lib/files.ts';
import { Fail } from '../../shared/failure.ts';
import { externalRootName, ownsExternalRoot } from '../../store/storage.ts';
import { isReal, realPath } from '../project/lease.ts';
import { smallFile } from './kits/files.ts';
import { validId } from './names.ts';
import { listed, mustBePlain } from './plain.ts';
import type { Stock } from './stock.ts';

/** What the location needs of the store. */
export type Place = Pick<Stock, 'data' | 'root'>;
const RECORDS = 'locations';
export const recordOf = ({ root }: Place, id: string): string => join(root, RECORDS, `${id}.json`);
/** Whether `root` is what `sourceRoot` answers for a tool whose record names nothing that can be used now. */
export const isAway = (place: Place, root: string): boolean => root === unavailable(place);
/** Says the person removed this tool while its drive was away. The first engine reads only the `.json` records. */
export const forgottenOf = ({ root }: Place, id: string): string => join(root, RECORDS, `${id}.forgotten`);
/** Whether two spellings are one folder: a record may name a drive in another letter case. */
export const sameStore = async (a: string, b: string): Promise<boolean> =>
  a === b || Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })]).then(([x, y]) => x.dev === y.dev && x.ino === y.ino, () => false);
/** A path nothing can be at: the ledger is a file. */
const unavailable = ({ root }: Place): string => join(root, 'installed.json', '.unavailable');

/** Whether `root` is the `tools` folder of storage Faber made on another drive for this data folder. */
export const external = async (place: Place, root: string): Promise<boolean> =>
  basename(root) === 'tools' && externalRootName(dirname(root)) && (await isReal(root)) && ownsExternalRoot(place.data, dirname(root));
const free = (path: string): Promise<boolean> => lstat(path).then(() => false, missing);

/** The `tools` folder that keeps an item, a path that cannot be when its drive is away, or nothing when the record is there and
 * cannot be read: held by another program, or damaged. */
export async function recordedRoot(place: Place, id: string): Promise<string | undefined> {
  if (!validId(id)) return unavailable(place);
  const path = recordOf(place, id);
  if (await free(path)) return place.root;
  const bytes = (await isReal(path)) ? await smallFile(path) : undefined;
  let root: unknown;
  try {
    root = bytes && JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
  if (typeof root !== 'string') return undefined;
  return (await external(place, root)) ? root : unavailable(place);
}
/** The same, where a record nobody can read keeps the place taken too. */
export const sourceRoot = async (place: Place, id: string): Promise<string> => (await recordedRoot(place, id)) ?? unavailable(place);
/** The items kept somewhere else than Faber's own folder, and where. */
export async function moved(stock: Stock): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const name of (await listed(join(stock.root, RECORDS))) ?? []) {
    const id = name.endsWith('.json') ? name.slice(0, -'.json'.length) : '';
    if (stock.items.some((item) => item.id === id)) found.set(id, await sourceRoot(stock, id));
  }
  return found;
}

/** Records where an item is: no record for Faber's own folder. When this answers, the record is on the disk, so nothing is
 * deleted on the strength of a switch a power cut could still undo. */
export async function record(place: Place, id: string, root: string, flush: Disk['flush'] = realDisk.flush): Promise<void> {
  if (!validId(id)) throw new Error(`Invalid tool id: ${id}`);
  const file = recordOf(place, id);
  if (root === place.root) {
    if (await free(file)) return;
    await realPath(file);
    await rm(file, { force: true });
    return flush(dirname(file));
  }
  await realPath(file);
  if (!(await external(place, root))) throw new Fail('error.storage.unreachable');
  await mkdir(dirname(file), { recursive: true });
  await replaceFile({ ...realDisk, flush }, file, JSON.stringify(root));
}

/** The item was stored on a chosen drive that is away now. */
export async function locationUnavailable(place: Place, id: string): Promise<boolean> {
  const root = await sourceRoot(place, id);
  return validId(id) && root !== place.root && !(await external(place, root));
}
const FOLDERS = ['plugin', 'plugin/skills', 'servers', 'plugins', 'runtimes', 'disabled', 'removed', 'replacements', 'forgotten'];
/** Throws unless a store is reachable and none of its own folders is a link. */
export async function checkRoot(place: Place, root: string): Promise<void> {
  const own = root === place.root;
  if (!own && !(await external(place, root))) throw new Fail('error.storage.unreachable');
  // external checked the ancestors. FOLDERS is parent first, and the only nested shelf rechecks all parents last.
  for (const path of [root, ...FOLDERS.map((name) => join(root, name))]) {
    if (!(await free(path))) await mustBePlain(path, 'folder');
  }
  if (!own && !(await isReal(join(root, 'plugin/skills')))) throw new Error('The tool store contains a linked or invalid directory');
}
export const usable = (place: Place, root: string): Promise<boolean> => checkRoot(place, root).then(() => true, () => false);
/** Every store that can be used now, Faber's own first. */
export async function fileRoots(stock: Stock): Promise<string[]> {
  const roots = [stock.root];
  const chosen = await stock.newRoot();
  for (const root of new Set([...(await moved(stock)).values(), ...(chosen === undefined ? [] : [chosen])])) {
    const seen = await Promise.all(roots.map((other) => sameStore(other, root)));
    if (!seen.includes(true) && (await usable(stock, root))) roots.push(root);
  }
  return roots;
}
