// What a move of the tools leaves written down, and what the next start makes of it. The record in `tools/locations/` is the
// switch: until it is on the disk the old folder is the truth, and nothing is ever deleted on a guess.
import { rename } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize } from 'node:path';
import { retryBusy } from '../../../lib/files.ts';
import { list } from '../../../shared/codec/codec.ts';
import { decode, encode } from '../../../shared/codec/json.ts';
import { storageLeftover, storageMoveJournal } from '../../../shared/codec/projects.ts';
import type { StorageLeftover, StorageMoveJournal, StorageMoveOutcome } from '../../../shared/projects.ts';
import { plainFile } from '../../tool_inventory.ts';
import { smallFile } from '../kits/files.ts';
import { external, type Place, recordOf } from '../location.ts';
import { validId } from '../names.ts';
import { listed } from '../plain.ts';
import { writtenLedger, strictText } from '../stock.ts';
import { exists, makeDirs, type MoveDisk, moveDisk, mustBePlainRoot, removeDurable, removeTree, writeDurable } from './tree.ts';

/** Faber's own folder for moves, inside its data folder. */
export const FOLDER = 'storage-move';
/** The originals of moved tools, kept until the person removes them. */
export const OLD = 'old';
export const JOURNAL = 'journal.json';
/** Copies a move could not delete because their drive was away, deleted by a later start that reaches it. */
export const LEFTOVERS = 'leftovers.json';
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
/** A list that cannot be read only costs the room its copies take. */
async function readLeftovers(path: string): Promise<StorageLeftover[]> {
  try {
    const bytes = await smallFile(path);
    return bytes ? decode(leftoverList, strictText(bytes)) : [];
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
  await deleteCopy(join(target, folder), disk);
  await removeTree(join(dirname(target), STAGING));
  return true;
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

/** Puts right what an interrupted move left, before anything opens the store: what it did not switch is back in its old folder
 * and its copy is gone; what it switched stays moved. Answers nothing when no move was cut. */
export async function recover(data: string, disk: MoveDisk = moveDisk): Promise<StorageMoveOutcome | undefined> {
  const place = placeIn(data);
  const [own, tools] = [join(data, FOLDER), place.root];
  // Nothing goes back through a link, and every decision rests on the records as the disk keeps them.
  if (await exists(tools)) await mustBePlainRoot(tools);
  if (await exists(join(tools, 'locations'))) await disk.flush(join(tools, 'locations'));

  const found = await readLeftovers(join(own, LEFTOVERS));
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
    return undefined;
  }
  // Without its journal nothing says which copy was the move's own, but the originals of every attempt still go back.
  const journal = read === 'damaged' ? undefined : read;
  const old = join(own, OLD);
  const installed = await writtenLedger(place);
  for (const attempt of journal ? [journal.attempt] : (await childrenOf(old)).filter(attemptName)) {
    for (const parent of PAYLOADS) {
      for (const id of await childrenOf(join(old, attempt, parent))) {
        if (validId(id) && Object.hasOwn(installed, id) && unswitched(await recorded(place, id))) await putBack(join(old, attempt, parent, id), join(tools, parent, id), disk);
      }
    }
  }
  const outcome: StorageMoveOutcome = { moved: [], bytes: 0, left: [], stopped: 'error.storage.moveInterrupted' };
  if (journal && isTools(journal.target)) await settleItems(place, journal, disk, outcome.moved, waiting);
  await saveLeftovers();
  await removeDurable(join(own, JOURNAL), disk);
  return outcome;
}
/** Decides each item of a journal by its record: `moved` hears of those that stay moved, `waiting` of the copies out of reach. */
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
  for (const { id, folder, published: noted, publishing } of items) {
    if (!itemFolder(id, folder)) continue;
    const [copy, original] = [join(target, folder), join(place.root, folder)];
    const published = noted || (reachable && publishing === true);
    const record = await recorded(place, id);
    if (names(record, target)) {
      if (!reachable || (await exists(copy))) {
        moved.push(id);
        continue;
      }
      // The switch reached the disk and its copy did not: the original goes back and the record goes.
      await putBack(join(place.data, FOLDER, OLD, attempt, folder), original, disk);
      if (await exists(original)) await removeDurable(recordOf(place, id), disk);
    } else if (unswitched(record) && published) {
      if (!reachable) waiting.push({ id, target, folder });
      else if (await exists(original)) {
        // The original's way back is flushed first: the flush of a rollback may have failed.
        await disk.flush(dirname(original));
        await deleteCopy(copy, disk);
      }
    }
  }
  if (reachable) await removeTree(join(dirname(target), STAGING));
}
