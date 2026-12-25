// What becomes of a copy of a tool that is in the way. Every deletion of one asks here, and the rule is one: it goes for
// good only with a readable list and record. A published install can prove its own bytes despite an older removal mark.
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realDisk } from '../../lib/files.ts';
import { smallFile } from './kits/files.ts';
import { forgottenOf, type Place, recordedRoot, sameStore, usable } from './location.ts';
import { validId } from './names.ts';
import { discard, move, mustBePlain } from './plain.ts';
import { fingerprint } from './replacement/fingerprint.ts';
import { listedIds, SHELVES, taken } from './stock.ts';

/** Where what was set aside waits, on the drive it was on. No screen empties it. */
export const ASIDE = 'forgotten';

/** Whether an open move names the tool. A journal that cannot be read names every one. */
async function inAMove({ data }: Place, id: string): Promise<boolean> {
  const path = join(data, 'storage-move', 'journal.json');
  if (!(await taken(path))) return false;
  try {
    const { items } = JSON.parse(((await smallFile(path)) ?? Buffer.of()).toString('utf8')) as { items: { id: string }[] };
    return items.some((item) => item.id === id);
  } catch {
    return true;
  }
}
const stands = async (root: string, id: string): Promise<boolean> => (await Promise.all(SHELVES.map((shelf) => taken(join(root, shelf, id))))).some(Boolean);

/** Removed while its drive was away, and this is not the place its record names. */
export async function forgottenOn(place: Place, id: string, root: string): Promise<boolean> {
  if (!validId(id) || root === place.root || !(await taken(forgottenOf(place, id)))) return false;
  const home = await recordedRoot(place, id);
  return home !== undefined && !(await sameStore(home, root));
}

/** Only the move or install rolling back its own publication can vouch for a shelf copy. */
export async function mayDelete(place: Place, id: string, root: string, path: string, proof?: 'move' | 'removed' | { digest: string }): Promise<boolean> {
  const listed = await listedIds(place);
  const home = await recordedRoot(place, id);
  if (!listed || home === undefined || !(await usable(place, root))) return false;
  if (typeof proof === 'object') return !listed(id) && (await sameStore(home, root)) && (await fingerprint(path).catch(() => undefined)) === proof.digest;
  if (proof !== 'move' && (SHELVES.some((shelf) => path === join(root, shelf, id)) || (await inAMove(place, id)))) return false;
  if (await forgottenOn(place, id, root)) return false;
  if (proof === 'removed') return !listed(id) && path === join(root, 'removed', id) && sameStore(home, root);
  if (!listed(id)) return !(await taken(forgottenOf(place, id)));
  return (!proof || !(await sameStore(home, root))) && (await usable(place, home)) && stands(home, id);
}

/** Moves a copy into `forgotten` of its store, under a name nothing there has yet. */
export async function setAside(root: string, path: string, id: string): Promise<void> {
  const folder = join(root, ASIDE);
  if (!(await taken(folder))) await mkdir(folder, { recursive: true });
  await mustBePlain(folder, 'folder');
  let to = join(folder, id);
  for (let next = 2; await taken(to); next++) to = join(folder, `${id}-${next}`);
  await move(path, to);
}
/** The one way a copy leaves its folder: deleted when the rule allows, set aside when it does not. */
export async function retire(place: Place, id: string, root: string, path: string, proof?: 'move' | 'removed' | { digest: string }): Promise<void> {
  if (!(await taken(path))) return;
  if (await mayDelete(place, id, root, path, proof)) await discard(root, path);
  else await setAside(root, path, id);
  await realDisk.flush(dirname(path)).catch(() => {});
}
