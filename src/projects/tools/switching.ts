// Turns an installed tool on and off by moving its checked copy into or out of the folders sessions read. Turning one on never
// downloads or runs anything.
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { plainFolder } from '../tool_inventory.ts';
import { PERSON_ONLY, REINSTALL, UNKNOWN } from '../toolbox/changes.ts';
import { type Depot, locked, tell } from './depot.ts';
import { COMPUTER } from './kits/store.ts';
import { checkRoot, sourceRoot, usable } from './location.ts';
import { validId } from './names.ts';
import { discard, move } from './plain.ts';
import { recoverRestores } from './receipts.ts';
import { recoverFor, unfinished } from './replacement.ts';
import { verifyState } from './runtime.ts';
import { checkedAt, disabledCopy, folderOf, installed, itemAt, itemOf, present, verifyItem } from './stock.ts';
import { saveSwitch, switches } from './switches.ts';
import { retire } from './fate.ts';

/** Why an agent may not change it: it must be installed, of a pin Faber checked and whole. Nothing is repaired or thrown out here, not
 * even what changed while the person was asked. The store is held. */
export async function whyNotSwitchNow(depot: Depot, id: string): Promise<string | undefined> {
  if (!(await usable(depot, depot.root))) return REINSTALL;
  const item = itemOf(depot, id);
  if (!item) return UNKNOWN;
  const commit = (await installed(depot)).get(id);
  if (commit === undefined) return 'The tool is not installed. Install it first.';
  if (!(await usable(depot, await sourceRoot(depot, id))) || (await unfinished(depot, id))) return REINSTALL;
  const [active, disabled] = [await folderOf(depot, item), await disabledCopy(depot, id)];
  const off = await present(disabled);
  const copy = off ? disabled : active;
  const right = !(off && (await present(active))) && (await plainFolder(copy)) && (await checkedAt(depot, copy, item, commit));
  return right ? undefined : REINSTALL;
}
async function change(depot: Depot, id: string, on: boolean, agent: boolean): Promise<void> {
  const known = itemOf(depot, id);
  if (!known) throw new Error('Unknown tool');
  await switches(depot);
  if (!agent) {
    await recoverFor(depot, id);
    await recoverRestores(depot);
  }
  const commit = (await installed(depot)).get(id);
  if (commit === undefined) throw new Error('The tool is not installed');
  const item = itemAt(known, commit);
  const root = await sourceRoot(depot, id);
  await checkRoot(depot, root);
  const saved = await switches(depot);
  const [active, disabled] = [await folderOf(depot, item), await disabledCopy(depot, id)];
  if (on && (await present(disabled)) && !(await verifyItem(depot, disabled, item))) {
    const unknown = item.runtime !== undefined && (await verifyState(disabled, item)) === 'cannotCheck';
    if (!agent && !unknown) await retire(depot, id, root, disabled);
    throw new Error('The disabled tool does not match the catalog');
  }
  const [from, to] = on ? [disabled, active] : [active, disabled];
  const moves = await present(from);
  if (moves) {
    await mkdir(dirname(to), { recursive: true });
    await move(from, to);
  }
  await saveSwitch(depot, saved, id, on).catch(async (e: unknown) => {
    if (moves) await move(to, from).catch(() => {});
    throw e;
  });
  await tell(depot);
}
export async function setEnabled(depot: Depot, id: string, on: boolean, agent: boolean): Promise<void> {
  if (!validId(id)) throw new Error(`Invalid tool id: ${id}`);
  if (agent && on && id === COMPUTER) throw new Error(PERSON_ONLY);
  await locked(depot, async () => {
    const why = agent ? await whyNotSwitchNow(depot, id) : undefined;
    if (why !== undefined) throw new Error(why);
    await change(depot, id, on, agent);
  });
}
