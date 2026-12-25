// The receipt of a removed copy (`removed/<id>/state.json`) and the Undo that a cut left half done.
import { mkdir, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realDisk, replaceFile } from '../../lib/files.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { toolRemoved } from '../../shared/codec/projects.ts';
import type { ToolItem, ToolRemoved } from '../../shared/projects.ts';
import { plainFolder } from '../tool_inventory.ts';
import { checkShelves, type Depot } from './depot.ts';
import { smallFile } from './kits/files.ts';
import { fileRoots, sourceRoot } from './location.ts';
import { listed, move } from './plain.ts';
import { recoverAll } from './replacement.ts';
import { disabledCopy, folderOf, ledger, removedCopy, strictText, taken, verifyItem, writeLedger } from './stock.ts';
import { saveSwitch, switches } from './switches.ts';

export const RECEIPT = 'state.json';
export const writeReceipt = (folder: string, state: ToolRemoved): Promise<void> => replaceFile(realDisk, join(folder, RECEIPT), encode(toolRemoved, state));
export async function receiptOf(folder: string): Promise<ToolRemoved | undefined> {
  const bytes = await smallFile(join(folder, RECEIPT));
  try {
    return bytes && decode(toolRemoved, strictText(bytes));
  } catch {
    return undefined;
  }
}
/** Where the copy goes back to. */
export const placeFor = (depot: Depot, item: ToolItem, on: boolean): Promise<string> => (on ? folderOf(depot, item) : disabledCopy(depot, item.id));

/** Puts one interrupted Undo through, or takes it back when its files are not the catalog's. */
async function finishRestore(depot: Depot, item: ToolItem): Promise<void> {
  const removed = await removedCopy(depot, item.id);
  const state = (await plainFolder(removed)) ? await receiptOf(removed) : undefined;
  if (!state || state.restored || !state.restoring) return;
  const [files, dest] = [join(removed, 'files'), await placeFor(depot, item, state.enabled)];
  const pending = await taken(files);
  const copy = pending ? files : dest;
  if (!(await plainFolder(copy)) || state.commit !== item.commit || !(await verifyItem(depot, copy, item))) {
    // Never left where a session would read it.
    if (!pending && (await taken(dest))) await move(dest, files);
    return writeReceipt(removed, { ...state, restoring: false });
  }
  if (pending) {
    await mkdir(dirname(dest), { recursive: true });
    await move(files, dest);
  }
  await writeLedger(depot, { ...(await ledger(depot)), [item.id]: state.commit });
  await saveSwitch(depot, await switches(depot), item.id, state.enabled);
  await writeReceipt(removed, { ...state, restoring: false, restored: true });
}
/** Finishes every Undo that was cut, before a check could throw away files that moved and are in no ledger yet.
 * Answers the tools whose cut replacement could not be undone. */
export async function recoverRestores(depot: Depot): Promise<Set<string>> {
  const stuck = await recoverAll(depot);
  await checkShelves(depot);
  for (const root of await fileRoots(depot)) {
    const names = new Set(await listed(join(root, 'removed')));
    for (const item of depot.items) if (names.has(item.id) && !stuck.has(item.id) && (await sourceRoot(depot, item.id)) === root) await finishRestore(depot, item);
  }
  await rmdir(join(depot.root, 'removed')).catch(() => {});
  return stuck;
}
