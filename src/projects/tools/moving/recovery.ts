// What a move of the tools leaves written down, and what the next start makes of it. The record in `tools/locations/` is the
// switch: until it is on the disk the old folder is the truth, and nothing is ever deleted on a guess.
import { randomUUID } from 'node:crypto';
import { rename } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize } from 'node:path';
import { retryBusy } from '../../../lib/files.ts';
import { type Codec, list, str } from '../../../shared/codec/codec.ts';
import { decode, encode } from '../../../shared/codec/json.ts';
import { storageLeftover, storageMoveJournal } from '../../../shared/codec/projects.ts';
import type { StorageLeftover, StorageMoveJournal, StorageMoveOutcome, StorageMoving } from '../../../shared/projects.ts';
import { plainFile } from '../../tool_inventory.ts';
import { smallFile } from '../kits/files.ts';
import { external, type Place, recordOf } from '../location.ts';
import { validId } from '../names.ts';
import { listed } from '../plain.ts';
import { writtenLedger, strictText } from '../stock.ts';
import { exists, makeDirs, type MoveDisk, moveDisk, mustBePlainRoot, readTree, removeDurable, removeTree, sameTree, writeDurable } from './tree.ts';

/** Faber's own folder for moves, inside its data folder. */
export const FOLDER = 'storage-move';
/** The originals of moved tools, kept until the person removes them. */
export const OLD = 'old';
/** Originals that could not go back to their place. Nothing deletes what is here; each start tries to put it back. */
export const HELD = 'held';
export const JOURNAL = 'journal.json';
/** Copies a move could not delete because their drive was away, deleted by a later start that reaches it. */
export const LEFTOVERS = 'leftovers.json';
/** The `tools` folders beside which a cut move left half a copy while their drive was away. The first engine never reads it. */
const HALVES = 'halves.json';
/** Copies renamed into place with no note saying so, while their drive was away. The first engine never reads it. */
const UNNOTED = 'unnoted.json';
/** On the destination, beside its `tools`. */
export const STAGING = 'move-staging';
/** The folders of a store that hold tools. */
export const PAYLOADS = ['disabled', 'plugin/skills', 'plugins', 'runtimes', 'servers'] as const;

export const placeIn = (data: string): Place => ({ data, root: join(data, 'tools') });
const samePath = (a: string, b: string): boolean => normalize(a) === normalize(b);

/** What the disk says of where an item is, whether or not the folder it names can be reached now. */
async function recorded(place: Place, id: string): Promise<{ readonly at?: string } | 'unclear'> {
  const path = recordOf(place, id);
  try {
    if (!(await exists(path))) return {};
    const named: unknown = (await plainFile(path)) && JSON.parse(strictText((await smallFile(path)) ?? Buffer.of()));
    return typeof named === 'string' ? { at: named } : 'unclear';
  } catch {
    return 'unclear';
  }
}
const unswitched = (record: Awaited<ReturnType<typeof recorded>>): boolean => record !== 'unclear' && record.at === undefined;
const names = (record: Awaited<ReturnType<typeof recorded>>, target: string): boolean => record !== 'unclear' && record.at !== undefined && samePath(record.at, target);

/** Only 32 hexadecimal digits: a journal that names anything else is not trusted. */
const attemptName = (name: string): boolean => /^[0-9a-f]{32}$/.test(name);
/** Whether a tool can live there: nothing is deleted by what a file names before this. */
const itemFolder = (id: string, folder: string): boolean => validId(id) && PAYLOADS.some((parent) => folder === `${parent}/${id}`);
const isTools = (target: string): boolean => basename(target) === 'tools' && isAbsolute(target);
/** The destination is this data folder's own and none of its folders is a link: only then is anything deleted there. */
const usable = async (place: Place, target: string): Promise<boolean> => (await external(place, target)) && mustBePlainRoot(target).then(() => true, () => false);

/** Nothing when no move was cut, and 'damaged' for a journal nobody can read. */
async function readJournal(path: string): Promise<StorageMoveJournal | 'damaged' | undefined> {
  try {
    if (!(await exists(path))) return undefined;
    const bytes = (await plainFile(path)) ? await smallFile(path) : undefined;
    const journal = bytes && decode(storageMoveJournal, strictText(bytes));
    return journal && attemptName(journal.attempt) ? journal : 'damaged';
  } catch {
    return 'damaged';
  }
}
const leftoverList = list(storageLeftover);
const halvesList = list(str);
/** A list that cannot be read only costs the room its copies take. */
async function readList<T>(path: string, codec: Codec<T[]>): Promise<T[]> {
  try {
    const bytes = await smallFile(path);
    return bytes ? decode(codec, strictText(bytes)) : [];
  } catch {
    return [];
  }
}
/** Deletes a copy a move made, so that a power cut does not bring it back. */
async function deleteCopy(copy: string, disk: MoveDisk): Promise<void> {
  await removeTree(copy);
  if (await exists(dirname(copy))) await disk.flush(dirname(copy));
}
/** Whether a leftover is settled: deleted now, or the tool's own folder since. */
async function settle(place: Place, { id, target, folder }: StorageLeftover, disk: MoveDisk): Promise<boolean> {
  if (!itemFolder(id, folder) || !isTools(target)) return true;
  if (!(await usable(place, target))) return false;
  const record = await recorded(place, id);
  if (record === 'unclear') return false;
  if (names(record, target)) return true;
  // A listed tool with no copy at home: this may be the only one in use.
  const listed = await listedIds(place);
  if ((!listed || listed(id)) && !(await onAnyShelf(place.root, id))) return false;
  // The staging copies stay: a journal reads its own before anything takes them.
  await deleteCopy(join(target, folder), disk);
  return true;
}
/** Deletes, where the drive is back, a copy nobody noted: only once it proves to be the move's own, byte for byte. */
async function sweepUnnoted(place: Place, disk: MoveDisk): Promise<void> {
  const path = join(place.data, FOLDER, UNNOTED);
  const found = await readList(path, leftoverList);
  const kept: StorageLeftover[] = [];
  for (const left of found) {
    const { id, target, folder } = left;
    if (!itemFolder(id, folder) || !isTools(target)) continue;
    if (!(await usable(place, target))) {
      kept.push(left);
      continue;
    }
    const own = unswitched(await recorded(place, id)) && (await unnoted(place, target, left));
    if (own && !(await deleteCopy(join(target, folder), disk).then(() => true, () => false))) kept.push(left);
  }
  if (kept.length === found.length) return;
  await (kept.length === 0 ? removeDurable(path, disk) : writeDurable(path, encode(leftoverList, kept), disk));
}
/** Deletes the half copies whose drive is back. Only with no move cut: a journal reads its own staging copy first. */
async function sweepHalves(place: Place, disk: MoveDisk): Promise<void> {
  const path = join(place.data, FOLDER, HALVES);
  const found = await readList(path, halvesList);
  const away: string[] = [];
  for (const target of found) {
    if (!isTools(target)) continue;
    const gone = (await usable(place, target)) && (await removeTree(join(dirname(target), STAGING)).then(() => true, () => false));
    if (!gone) away.push(target);
  }
  if (away.length === found.length) return;
  await (away.length === 0 ? removeDurable(path, disk) : writeDurable(path, encode(halvesList, away), disk));
}
/** An original goes back to its place unless something is there. */
async function putBack(aside: string, original: string, disk: MoveDisk): Promise<void> {
  if (!(await exists(aside)) || (await exists(original))) return;
  await makeDirs(dirname(original), disk);
  await retryBusy(() => rename(aside, original));
  await disk.flush(dirname(original));
}
async function childrenOf(folder: string): Promise<string[]> {
  const found = await listed(folder);
  if (!found) throw new Error('A folder of the move cannot be read');
  return found.sort();
}

/** The ids the list names; nothing when there is no list, and then no tool is taken for gone. */
const listedIds = async (place: Place): Promise<((id: string) => boolean) | undefined> => {
  if (!(await exists(join(place.root, 'installed.json')))) return undefined;
  const said = await writtenLedger(place);
  return (id) => Object.hasOwn(said, id);
};
const onAnyShelf = async (tools: string, id: string): Promise<boolean> => (await Promise.all(PAYLOADS.map((parent) => exists(join(tools, parent, id))))).some(Boolean);
/** Whether the record names a drive where the tool's copy stands now, on any shelf: one switched off there counts. */
const livesElsewhere = async (record: Awaited<ReturnType<typeof recorded>>, id: string): Promise<boolean> => record !== 'unclear' && record.at !== undefined && onAnyShelf(record.at, id);

/** One rule, read from the disk, for an original still set aside: a listed tool with no copy elsewhere belongs home, so what
 * could not go back there is held where "Remove old copies" never looks. Answers whether anything was. */
async function setApart(place: Place, attempts: readonly string[], disk: MoveDisk): Promise<boolean> {
  const listed = await listedIds(place);
  let held = false;
  for (const attempt of attempts) {
    for (const parent of PAYLOADS) {
      const from = join(place.data, FOLDER, OLD, attempt, parent);
      for (const id of await childrenOf(from)) {
        if (!validId(id) || (listed && !listed(id)) || (await livesElsewhere(await recorded(place, id), id))) continue;
        const to = join(place.data, FOLDER, HELD, parent, id);
        // One held already keeps its place; this one stays among the old copies of its own attempt, held by the journal.
        if (await exists(to)) throw new Error('An original is already held for this tool');
        await makeDirs(dirname(to), disk);
        await retryBusy(() => rename(join(from, id), to));
        await disk.flush(dirname(to));
        held = true;
      }
    }
  }
  return held;
}
/** Puts each held original back once its place is free; one whose tool is gone from the list, or stands on a drive again,
 * becomes an old copy like any other. */
async function releaseHeld(place: Place, disk: MoveDisk): Promise<void> {
  const held = join(place.data, FOLDER, HELD);
  if (!(await exists(held))) return;
  const listed = await listedIds(place);
  for (const parent of PAYLOADS) {
    for (const id of await childrenOf(join(held, parent))) {
      if (!validId(id)) continue;
      const [from, home] = [join(held, parent, id), join(place.root, parent, id)];
      const record = await recorded(place, id);
      if ((listed && !listed(id)) || (await livesElsewhere(record, id))) {
        const to = join(place.data, FOLDER, OLD, randomUUID().replaceAll('-', ''), parent, id);
        await makeDirs(dirname(to), disk);
        await retryBusy(() => rename(from, to));
      } else if (record !== 'unclear' && !(await onAnyShelf(place.root, id))) {
        // A record naming a drive with no copy goes with the switch it promised.
        if (record.at !== undefined && !(await usable(place, record.at))) continue;
        await putBack(from, home, disk);
        await removeDurable(recordOf(place, id), disk);
      }
    }
  }
}
/** Puts right what an interrupted move left, before anything opens the store: what it did not switch is back in its old folder
 * and its copy is gone; what it switched stays moved. Answers nothing when no move was cut. */
export async function recover(data: string, disk: MoveDisk = moveDisk): Promise<StorageMoveOutcome | undefined> {
  const place = placeIn(data);
  const [own, tools] = [join(data, FOLDER), place.root];
  // Nothing goes back through a link, and every decision rests on the records as the disk keeps them.
  if (await exists(tools)) await mustBePlainRoot(tools);
  if (await exists(join(tools, 'locations'))) await disk.flush(join(tools, 'locations'));

  // Only a tool that waits for its place is concerned: a trouble here never stops the start.
  await releaseHeld(place, disk).catch(() => {});

  const found = await readList(join(own, LEFTOVERS), leftoverList);
  const waiting: StorageLeftover[] = [];
  // A copy that cannot go yet only costs room: it never holds back the rest.
  for (const left of found) if (!(await settle(place, left, disk).catch(() => false))) waiting.push(left);
  const saveLeftovers = async (): Promise<void> => {
    const path = join(own, LEFTOVERS);
    if (JSON.stringify(waiting) === JSON.stringify(found)) return;
    await (waiting.length === 0 ? removeDurable(path, disk) : writeDurable(path, encode(leftoverList, waiting), disk));
  };
  const read = await readJournal(join(own, JOURNAL));
  if (read === undefined) {
    await saveLeftovers();
    // Only room is at stake: it never stops the start. The staging copies go after what reads them.
    await sweepUnnoted(place, disk).then(() => sweepHalves(place, disk)).catch(() => {});
    return undefined;
  }
  // Without its journal nothing says which copy was the move's own, but the originals of every attempt still go back.
  const journal = read === 'damaged' ? undefined : read;
  const old = join(own, OLD);
  const listed = await listedIds(place);
  for (const attempt of journal ? [journal.attempt] : (await childrenOf(old)).filter(attemptName)) {
    for (const parent of PAYLOADS) {
      for (const id of await childrenOf(join(old, attempt, parent))) {
        if (validId(id) && (!listed || listed(id)) && unswitched(await recorded(place, id))) await putBack(join(old, attempt, parent, id), join(tools, parent, id), disk);
      }
    }
  }
  const outcome: StorageMoveOutcome = { moved: [], bytes: 0, left: [], stopped: 'error.storage.moveInterrupted' };
  if (journal && isTools(journal.target)) await settleItems(place, journal, disk, outcome.moved, waiting);
  const held = await setApart(place, journal ? [journal.attempt] : (await childrenOf(old)).filter(attemptName), disk);
  await saveLeftovers();
  await removeDurable(join(own, JOURNAL), disk);
  return held ? { ...outcome, stopped: 'error.storage.moveUnrecovered' } : outcome;
}
/** Decides each item of a journal by its record: `moved` hears of those that stay moved, `waiting` of the copies out of reach.
 * A tool whose original is still set aside keeps every copy. */
async function settleItems(place: Place, journal: StorageMoveJournal, disk: MoveDisk, moved: string[], waiting: StorageLeftover[]): Promise<void> {
  const { attempt, target, items } = journal;
  const reachable = await usable(place, target);
  // A rename that did not happen is noted before its staging copy is deleted below: a second cut must not read it as done.
  let refused = false;
  for (const item of items) {
    if (!reachable || !item.publishing || item.published || !itemFolder(item.id, item.folder) || !(await exists(join(dirname(target), STAGING, item.id)))) continue;
    delete item.publishing;
    refused = true;
  }
  if (refused) await writeDurable(join(place.data, FOLDER, JOURNAL), encode(storageMoveJournal, journal), disk);
  for (const item of items) {
    const { id, folder, published: noted, publishing } = item;
    if (!itemFolder(id, folder)) continue;
    const [copy, original] = [join(target, folder), join(place.root, folder)];
    const published = noted || (reachable && publishing === true);
    const record = await recorded(place, id);
    if (names(record, target)) {
      if (!reachable || (await onAnyShelf(target, id))) {
        moved.push(id);
        continue;
      }
      // The switch reached the disk and its copy did not: the original goes back and the record goes.
      const aside = join(place.data, FOLDER, OLD, attempt, folder);
      await putBack(aside, original, disk);
      if (!(await exists(aside)) && (await exists(original))) await removeDurable(recordOf(place, id), disk);
    } else if (unswitched(record) && (published || (reachable && (await unnoted(place, target, item))))) {
      // Looked at before the drive: with the original still set aside, the copy there is never to be deleted.
      if (await exists(join(place.data, FOLDER, OLD, attempt, folder))) continue;
      if (!reachable) waiting.push({ id, target, folder });
      else if (await exists(original)) {
        // The original's way back is flushed first: the flush of a rollback may have failed.
        await disk.flush(dirname(original));
        await deleteCopy(copy, disk);
      }
    }
  }
  if (reachable) return removeTree(join(dirname(target), STAGING));
  // Nobody can look there now: a later start does, before it takes the staging copies away.
  const unsure: StorageLeftover[] = [];
  for (const { id, folder, published, publishing } of items) {
    if (publishing && !published && itemFolder(id, folder) && unswitched(await recorded(place, id))) unsure.push({ id, target, folder });
  }
  if (unsure.length > 0) {
    const list = join(place.data, FOLDER, UNNOTED);
    await writeDurable(list, encode(leftoverList, [...(await readList(list, leftoverList)), ...unsure]), disk).catch(() => {});
  }
  const path = join(place.data, FOLDER, HALVES);
  const halves = await readList(path, halvesList);
  // Only room is at stake: a note that cannot be written never stops the start.
  if (!halves.includes(target)) await writeDurable(path, encode(halvesList, [...halves, target]), disk).catch(() => {});
}
/** Whether a copy nobody noted is the move's own: the first engine renames it into its place and only then says so. Its
 * staging copy is gone, and it is byte for byte the original, which stays. */
async function unnoted({ root }: Place, target: string, { id, folder }: Pick<StorageMoving, 'id' | 'folder'>): Promise<boolean> {
  if (!(await exists(join(target, folder))) || !(await exists(join(root, folder))) || (await exists(join(dirname(target), STAGING, id)))) return false;
  return Promise.all([readTree(root, join(root, folder), () => {}), readTree(target, join(target, folder), () => {})]).then(([a, b]) => sameTree(a, b), () => false);
}
