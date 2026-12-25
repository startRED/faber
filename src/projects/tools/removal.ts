// Removes a tool and brings it back. A removed copy waits outside the folders sessions read, with a receipt that says how it
// was, until another removal or the next start of Faber. Bringing it back needs no network and is finished after a cut.
import { lstat, mkdir, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { missing } from '../../lib/files.ts';
import type { ToolItem } from '../../shared/projects.ts';
import { externalRootName } from '../../store/storage.ts';
import { plainFolder } from '../tool_inventory.ts';
import { checkShelves, type Depot, enabled, locked, tell } from './depot.ts';
import { holdsExactly, smallFile } from './kits/files.ts';
import { checkRoot, fileRoots, forgottenOf, record, recordOf, sourceRoot, usable } from './location.ts';
import { validId } from './names.ts';
import { discard, listed, move } from './plain.ts';
import { prune } from './prune.ts';
import { placeFor, RECEIPT, receiptOf, recoverRestores, writeReceipt } from './receipts.ts';
import { recoverFor } from './replacement.ts';
import { disabledCopy, folderOf, installed, itemOf, ledger, present, removedCopy, taken, verifyItem, writeLedger } from './stock.ts';
import { switches } from './switches.ts';
import { whyNotSwitchNow } from './switching.ts';
import { retire } from './fate.ts';

// ---- Undo ----

const undone = async (depot: Depot, item: ToolItem, removed: string, commit: string): Promise<boolean> => {
  const state = (await plainFolder(removed)) ? await receiptOf(removed) : undefined;
  if (!state?.restored || state.restoring || state.commit !== item.commit || commit !== state.commit || state.enabled !== (await enabled(depot, item.id))) return false;
  const dest = await placeFor(depot, item, state.enabled);
  return !(await present(join(removed, 'files'))) && (await plainFolder(dest)) && verifyItem(depot, dest, item);
};
/** Brings back the last removed copy, only when it is still, byte for byte, the catalog's. */
export async function restore(depot: Depot, id: string): Promise<void> {
  if (!validId(id)) throw new Error(`Invalid tool id: ${id}`);
  await locked(depot, async () => {
    const item = itemOf(depot, id);
    if (!item) throw new Error('Unknown tool');
    await recoverFor(depot, id);
    await checkRoot(depot, await sourceRoot(depot, id));
    const removed = await removedCopy(depot, id);
    if (!(await prune(depot))) throw new Error('The tool store cannot be checked');
    const commit = (await installed(depot)).get(id);
    if (commit !== undefined) {
      // Another start or change may have finished this Undo before the person asked again.
      if (await undone(depot, item, removed, commit)) return tell(depot);
      throw new Error('The tool is already installed');
    }
    const files = join(removed, 'files');
    if (!(await plainFolder(removed)) || !(await plainFolder(files))) throw new Error('The removed tool is not a plain directory');
    const state = await receiptOf(removed);
    if (!state) throw new Error('The removed tool has no valid state');
    if (state.commit !== item.commit || !(await verifyItem(depot, files, item))) throw new Error('The removed tool does not match the catalog');
    // The wish stays beside the files until their move and the ledger are both done.
    await writeReceipt(removed, { ...state, restoring: true });
    await recoverRestores(depot);
    if (!(await installed(depot)).has(id)) throw new Error('The removed tool could not be restored');
    await tell(depot);
  });
}

// ---- Removal ----

const ATTENTION = 'The stored copy needs attention. Check it in Catalog; nothing was removed.';
/** Whether the receipt that is there says only that an earlier Undo was finished. */
const finished = async (depot: Depot, id: string, removed: string): Promise<boolean> => {
  const state = (await holdsExactly(removed, [RECEIPT])) ? await receiptOf(removed) : undefined;
  return state?.restored === true && !state.restoring && (await installed(depot)).get(id) === state.commit;
};
/** Why an agent may not remove it; the store is held. */
export async function whyNotRemoveNow(depot: Depot, id: string): Promise<string | undefined> {
  const wrong = await Promise.all([checkShelves(depot), switches(depot)]).then(() => false, () => true);
  if (wrong) return ATTENTION;
  const why = await whyNotSwitchNow(depot, id);
  if (why !== undefined) return why;
  const removed = await removedCopy(depot, id);
  const receipt = await lstat(removed).then(() => true, (e: unknown) => (missing(e) ? false : undefined));
  if (receipt === undefined || (receipt && !(await finished(depot, id, removed))) || depot.hooks?.statusOf(id) !== undefined) return ATTENTION;
  return undefined;
}
/** The drive mark must survive cleanup of a later install, until the original returns. */
async function retireRemoved(depot: Depot, root: string, id: string): Promise<void> {
  const folder = join(root, 'removed', id);
  const item = validId(id) && (await taken(forgottenOf(depot, id))) ? itemOf(depot, id) : undefined;
  const state = item && (await holdsExactly(folder, [RECEIPT, 'files'])) ? await receiptOf(folder) : undefined;
  const files = join(folder, 'files');
  const unchanged = item && state && !state.restored && !state.restoring && state.commit === item.commit
    && (await plainFolder(files)) && (await verifyItem(depot, files, item).catch(() => false));
  await retire(depot, id, root, folder, unchanged ? 'removed' : undefined);
}
/** Only the last Undo is offered: the older copies go once this removal stands. */
async function forgetOthers(depot: Depot, kept: string): Promise<void> {
  for (const root of await fileRoots(depot)) {
    for (const name of (await listed(join(root, 'removed'))) ?? []) {
      const folder = join(root, 'removed', name);
      if (folder !== kept) await retireRemoved(depot, root, name).catch(() => {});
    }
  }
}
async function driveGone(depot: Depot, id: string): Promise<boolean> {
  const bytes = await smallFile(recordOf(depot, id)).catch(() => undefined);
  let named: unknown;
  try {
    named = JSON.parse((bytes ?? Buffer.of()).toString('utf8'));
  } catch {
    return false;
  }
  return typeof named === 'string' && basename(named) === 'tools' && externalRootName(dirname(named)) && (await lstat(named).then(() => false, missing));
}
/** The person removes a tool whose drive is away, perhaps for good: it leaves the list and frees its place. Nothing on
 * the drive is touched; a mark says so, for the day it returns. */
async function forgetAway(depot: Depot, id: string): Promise<void> {
  // One cut here before left the tool unlisted and its record standing: the record still goes.
  const { [id]: commit, ...rest } = await ledger(depot);
  await writeFile(forgottenOf(depot, id), '');
  if (commit !== undefined) await writeLedger(depot, rest);
  await record(depot, id, depot.root);
  await tell(depot);
}

/** Moves an installed copy out of the folders sessions read, and keeps how it was for Undo. An agent's removal is refused when
 * anything of the copy is not as it should be; the person's checks the store first. */
export async function remove(depot: Depot, id: string, agent: boolean): Promise<void> {
  if (!validId(id)) throw new Error(`Invalid tool id: ${id}`);
  await locked(depot, async () => {
    const item = itemOf(depot, id);
    if (!item) throw new Error('Unknown tool');
    // Only a record that reads and names a drive that is not there: a damaged one, or a slow drive, stops at the check.
    if (!agent && (await driveGone(depot, id))) return forgetAway(depot, id);
    if (agent) {
      const why = await whyNotRemoveNow(depot, id);
      if (why !== undefined) throw new Error(why);
    } else {
      await recoverFor(depot, id);
      if (!(await prune(depot))) throw new Error('The tool store cannot be checked');
    }
    const root = await sourceRoot(depot, id);
    await checkRoot(depot, root);
    if (!(await installed(depot)).has(id)) return;
    const { [id]: commit, ...rest } = await ledger(depot);
    if (commit === undefined) return;
    const on = await enabled(depot, id);
    const aside = await disabledCopy(depot, id);
    const source = (await present(aside)) ? aside : await folderOf(depot, item);
    const removed = await removedCopy(depot, id);
    await retire(depot, id, root, removed);
    await mkdir(removed, { recursive: true });
    await writeReceipt(removed, { commit, enabled: on, agent, restoring: false, restored: false });
    const files = join(removed, 'files');
    // With the files where they were, the receipt goes too: it would refuse every update of a tool that is still installed.
    const forget = (): Promise<void> => discard(root, removed).catch(() => {});
    await move(source, files).catch(async (e: unknown) => {
      await forget();
      throw e;
    });
    await writeLedger(depot, rest).catch(async (e: unknown) => {
      if (await move(files, source).then(() => true, () => false)) await forget();
      throw e;
    });
    await forgetOthers(depot, removed);
    await tell(depot);
  });
}

/** Whether it was on, for a copy an agent removed and Undo is still offered for. */
export async function removedEnabled(depot: Depot, id: string): Promise<boolean | undefined> {
  const item = validId(id) ? itemOf(depot, id) : undefined;
  if (!item) return undefined;
  const [root, removed] = [await sourceRoot(depot, id), await removedCopy(depot, id)];
  // The Catalog asks this of every tool and almost none was removed: the look at the whole store comes after that.
  if (!(await plainFolder(removed)) || !(await usable(depot, root)) || !(await plainFolder(join(root, 'removed')))) return undefined;
  const state = await receiptOf(removed);
  if (!state || (await installed(depot)).has(id)) return undefined;
  return state.agent && !state.restoring && !state.restored && state.commit === item.commit ? state.enabled : undefined;
}
/** Drops what the person's own removals kept, as Catalog opens. What an agent removed stays until Faber starts again. */
export const clearRemovedForCatalog = (depot: Depot): Promise<void> =>
  locked(depot, async () => {
    const unread = new Error('Could not read removed tools');
    const folder = join(depot.root, 'removed');
    if ((await taken(folder).catch(() => true)) && !(await plainFolder(folder))) throw unread;
    await recoverRestores(depot);
    for (const root of await fileRoots(depot)) {
      await checkRoot(depot, root);
      const names = await listed(join(root, 'removed'));
      if (!names) throw unread;
      for (const name of names) {
        const own = join(root, 'removed', name);
        const state = (await plainFolder(own)) ? await receiptOf(own) : undefined;
        if (!state) throw new Error('Could not read the removal receipt');
        if (!state.agent) await retireRemoved(depot, root, name);
      }
    }
    await tell(depot);
  });
/** Drops every kept copy as Faber starts, after finishing an Undo that was cut. */
export const clearRemoved = (depot: Depot): Promise<void> =>
  locked(depot, async () => {
    await recoverRestores(depot);
    for (const root of await fileRoots(depot)) {
      await checkRoot(depot, root);
      for (const name of (await listed(join(root, 'removed'))) ?? []) await retireRemoved(depot, root, name);
      await rmdir(join(root, 'removed')).catch(() => {});
    }
    await tell(depot);
  });
