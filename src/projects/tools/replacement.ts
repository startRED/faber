// Puts the catalog's pin in the place of a copy the store holds, for exactly the copy the person confirmed. The old bytes stay
// beside a journal: a replacement cut at any step is finished as "not done" by the next change, from that copy.
import { mkdir, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { realDisk, replaceFile } from '../../lib/files.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { kitSelection, replacementJournal, replacementPlan } from '../../shared/codec/projects.ts';
import type { ReplacementJournal, ReplacementPlan, ToolItem } from '../../shared/projects.ts';
import { type Depot, locked, otherRoots, tell } from './depot.ts';
import type { Sources } from './download.ts';
import { temporaryCopy } from './kits/files.ts';
import { checkRoot, sourceRoot } from './location.ts';
import { isPin, validId } from './names.ts';
import { discard, move, mustBePlain } from './plain.ts';
import { fingerprint, receiptBounds } from './replacement/fingerprint.ts';
import { stage } from './stage.ts';
import { disabledCopy, folderOf, itemOf, ledger, ownBytes, pluginOf, removedCopy, savedLedger, shelfOf, type Stock, strictText, taken, writeLedger } from './stock.ts';
import { switches, switchesPath } from './switches.ts';
import { retire, setAside } from './fate.ts';

const placeOf = (stock: Stock, { disabled_location, item }: ReplacementPlan): Promise<string> => (disabled_location ? disabledCopy(stock, item.id) : folderOf(stock, item));
/** The item's own switches in the bytes of a switches file, which holds the choices about every item. */
function ownSwitches(selection: Uint8Array | readonly number[] | null | undefined, id: string): string {
  try {
    const { disabled, always } = selection ? decode(kitSelection, strictText(Uint8Array.from(selection))) : { disabled: [], always: [] };
    return JSON.stringify([disabled.includes(id), always.includes(id)]);
  } catch {
    throw new Error('Could not read the catalog switches of the replacement');
  }
}
const writeJournal = (folder: string, journal: ReplacementJournal): Promise<void> => replaceFile(realDisk, join(folder, 'state.json'), encode(replacementJournal, journal));

/** The copy that is there now; the store is held. */
async function snapshot(depot: Depot, id: string): Promise<ReplacementPlan> {
  await checkRoot(depot, depot.root);
  const item = validId(id) ? itemOf(depot, id) : undefined;
  if (!item) throw new Error('Unknown tool');
  const root = await sourceRoot(depot, id);
  await checkRoot(depot, root);
  if (await taken(await removedCopy(depot, id))) throw new Error('A removed copy needs attention in Catalog');
  const commit = (await savedLedger(depot))[id];
  if (commit === undefined) throw new Error('The tool is not installed');
  const selection = await ownBytes(switchesPath(depot));
  const { disabled } = await switches(depot);
  const active = await taken(await folderOf(depot, item));
  const aside = await taken(await disabledCopy(depot, id));
  if (active === aside) throw new Error('The stored copy needs attention in Catalog');
  const receipt = join(root, 'replacements', id);
  return {
    item,
    plugin: pluginOf(depot, id) ?? null,
    old_commit: commit,
    enabled: active && !disabled.includes(id),
    disabled_location: aside,
    old_digest: await fingerprint(aside ? await disabledCopy(depot, id) : await folderOf(depot, item)),
    selection: selection ? [...selection] : null,
    previous_receipt: (await taken(receipt)) ? await fingerprint(receipt, receiptBounds(item.runtime !== undefined)) : null,
  };
}
/** The confirmed plan with the switches file of this moment. Only the item's own switches must be the confirmed ones: the person
 * may switch any other item during a download of minutes. */
async function confirmed(depot: Depot, plan: ReplacementPlan): Promise<ReplacementPlan> {
  await recoverFor(depot, plan.item.id);
  const now = await snapshot(depot, plan.item.id);
  const same = encode(replacementPlan, { ...plan, selection: null }) === encode(replacementPlan, { ...now, selection: null });
  if (!same || ownSwitches(now.selection, plan.item.id) !== ownSwitches(plan.selection, plan.item.id)) throw new Error('The catalog copy changed; request confirmation again');
  return now;
}
/** The exact copy a person is asked about. Downloads nothing. */
export const capture = (depot: Depot, id: string): Promise<ReplacementPlan> =>
  locked(depot, async () => {
    await recoverFor(depot, id);
    return snapshot(depot, id);
  });
/** Throws when the copy is no longer the confirmed one. */
export const check = (depot: Depot, plan: ReplacementPlan): Promise<void> => locked(depot, async () => void (await confirmed(depot, plan)));

/** Moves the old copy beside its journal and the new one in its place. */
async function swap(depot: Depot, plan: ReplacementPlan, made: string, journal: string): Promise<void> {
  const [dest, old] = [await placeOf(depot, plan), join(journal, 'old')];
  await move(dest, old);
  if ((await fingerprint(old)) !== plan.old_digest) throw new Error('The original copy changed during replacement');
  await move(made, dest);
  await depot.fault?.('published');
  await writeLedger(depot, { ...(await savedLedger(depot)), [plan.item.id]: plan.item.commit });
  await writeJournal(journal, { plan, finished: true, rolled_back: false });
}
async function publish(depot: Depot, asked: ReplacementPlan, made: string, storage: string, authorized: () => boolean): Promise<void> {
  // The journal keeps the switches this publication starts from: recovery compares the whole file with them.
  const plan = await confirmed(depot, asked);
  const { id } = plan.item;
  if (!authorized()) throw new Error('The catalog request is no longer active');
  if ((await sourceRoot(depot, id)) !== storage) throw new Error('The catalog location changed; request confirmation again');
  const journal = join(storage, 'replacements', id);
  await mkdir(join(storage, 'replacements'), { recursive: true });
  const pending = await temporaryCopy(storage, '.staging-');
  try {
    await mkdir(pending.path);
    await depot.fault?.('journal');
    await writeJournal(pending.path, { plan, finished: false, rolled_back: false });
    if (plan.previous_receipt !== null) {
      const previous = await readJournal(journal);
      const old = join(journal, 'old');
      const extra = (await readdir(journal)).some((name) => name !== 'state.json' && name !== 'old');
      if (extra || ((await taken(old)) && (await fingerprint(old).catch(() => undefined)) !== previous.plan.old_digest)) await setAside(storage, journal, id);
      else await retire(depot, id, storage, journal);
    }
    await move(pending.path, journal);
  } finally {
    await pending.done();
  }
  try {
    await swap(depot, plan, made, journal);
  } catch (error) {
    await recoverFor(depot, id).catch((recovery: unknown) => {
      throw new Error(`${String(error)}; catalog recovery needs attention: ${String(recovery)}`, { cause: error });
    });
    throw error;
  }
  await tell(depot, true);
}
/** Replaces the confirmed copy. `authorized` is asked last, before the first file moves. */
export async function replaceFrom(depot: Depot, plan: ReplacementPlan, sources: Sources, authorized: () => boolean = () => true): Promise<void> {
  await check(depot, plan);
  const storage = await sourceRoot(depot, plan.item.id);
  const made = await stage(depot, storage, plan.item, sources);
  try {
    await locked(depot, () => publish(depot, plan, made.path, storage, authorized));
  } finally {
    await made.done();
  }
}

// ---- After a cut. The caller holds the store, before it prunes or changes anything. ----

async function readJournal(folder: string): Promise<ReplacementJournal> {
  const bytes = await ownBytes(join(folder, 'state.json'));
  if (!bytes) throw new Error('Missing replacement journal');
  let journal: ReplacementJournal;
  try {
    journal = decode(replacementJournal, strictText(bytes));
  } catch {
    throw new Error('Invalid replacement journal');
  }
  const { plan, finished, rolled_back } = journal;
  if (!validId(plan.item.id) || basename(folder) !== plan.item.id || (finished && rolled_back) || plan.old_commit === '' || !isPin(plan.old_digest)) throw new Error('Invalid replacement journal');
  return journal;
}
/** Whether the replacement kept in `folder` ended, done or undone. One that cannot be read has not. */
export const settledReceipt = (folder: string): Promise<boolean> => readJournal(folder).then(({ finished, rolled_back }) => finished || rolled_back, () => false);
/** Throws unless the tool still has its place in the catalog, and its switches and commit are what the interrupted replacement
 * started from. A Faber with another pin undoes it as well: only the kept bytes and where they go matter for that. */
async function checkUnchanged(depot: Depot, plan: ReplacementPlan, now: ToolItem): Promise<void> {
  const { item, plugin, selection, old_commit } = plan;
  if (shelfOf(depot, now) !== shelfOf({ plugins: plugin ? [plugin] : [] }, item)) throw new Error('The interrupted replacement needs attention in Catalog');
  const saved = await ownBytes(switchesPath(depot));
  if (ownSwitches(saved, item.id) !== ownSwitches(selection, item.id) || (await taken(await removedCopy(depot, item.id)))) throw new Error('The interrupted catalog state changed');
  // One the list no longer names, lost and written again while nothing stood in its place, is no reason to stop.
  const commit = (await ledger(depot))[item.id];
  if (commit !== undefined && commit !== old_commit && commit !== item.commit) throw new Error('The interrupted catalog ledger changed');
}
/** Puts the tool's copy back in its place, moved and not copied: a full disk has no room for a third one. Which copy is
 * which is read from the disk alone, never from its bytes, which a tool may change by writing in its own folder: the new copy
 * enters the place only after the old one left it. So with no kept copy what stands there is the original, and with one the
 * kept copy is the original and whatever stands there is set beside it. */
async function bringBack(depot: Depot, folder: string, dest: string): Promise<void> {
  const old = join(folder, 'old');
  if (!(await taken(old))) {
    if (await taken(dest)) return;
    throw new Error('The original catalog copy is missing');
  }
  if (await taken(dest)) {
    await mustBePlain(dest, 'folder');
    let aside = join(folder, 'rejected');
    for (let next = 2; await taken(aside); next++) aside = join(folder, `rejected-${next}`);
    await move(dest, aside);
  }
  await depot.fault?.('recovery');
  await mkdir(dirname(dest), { recursive: true });
  await move(old, dest);
}
async function recoverOne(depot: Depot, storage: string, folder: string): Promise<void> {
  await mustBePlain(folder, 'folder');
  const { plan, finished, rolled_back } = await readJournal(folder);
  if ((await sourceRoot(depot, plan.item.id)) !== storage) return;
  // Nothing uses what a finished one keeps, so whatever became of it stops nobody.
  if (finished || rolled_back) return;
  const now = itemOf(depot, plan.item.id);
  // Not in this Faber's catalog: its bytes wait for one that has it.
  if (!now) return;
  await checkUnchanged(depot, plan, now);
  await bringBack(depot, folder, await placeOf(depot, plan));
  await writeLedger(depot, { ...(await ledger(depot)), [plan.item.id]: plan.old_commit });
  await writeJournal(folder, { plan, finished: false, rolled_back: true });
}
/** Undoes every replacement of one store that was cut short. Answers the tools it could not finish, each with the reason: one
 * tool's trouble never stops another. Throws when the store itself cannot be used. */
export async function recoverAt(depot: Depot, storage: string): Promise<Map<string, unknown>> {
  const failed = new Map<string, unknown>();
  await checkRoot(depot, storage);
  const root = join(storage, 'replacements');
  if (!(await taken(root))) return failed;
  for (const name of await readdir(root)) await recoverOne(depot, storage, join(root, name)).catch((e: unknown) => failed.set(name, e));
  return failed;
}
/** Before a change of one tool: throws while its own replacement cannot be finished. */
export async function recoverFor(depot: Depot, id: string): Promise<void> {
  const storage = await sourceRoot(depot, id);
  for (const root of new Set([depot.root, storage])) {
    const failed = await recoverAt(depot, root);
    if (failed.has(id)) throw failed.get(id);
  }
}
/** Every store. Another drive's trouble does not stop Faber's own tools. Answers the tools left unfinished. */
export async function recoverAll(depot: Depot): Promise<Set<string>> {
  const failed = new Set((await recoverAt(depot, depot.root)).keys());
  for (const storage of await otherRoots(depot)) for (const id of (await recoverAt(depot, storage).catch(() => new Map<string, unknown>())).keys()) failed.add(id);
  return failed;
}
/** Whether a replacement of the tool was cut short, or its journal cannot be read: an agent's change waits for the person. */
export async function unfinished(depot: Depot, id: string): Promise<boolean> {
  const folder = join(await sourceRoot(depot, id), 'replacements', id);
  return (await taken(folder)) && readJournal(folder).then(({ finished, rolled_back }) => !finished && !rolled_back, () => true);
}
