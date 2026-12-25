// Makes the store hold exactly what was checked. An install that was cut, a file an agent with full access planted, a tool that
// no longer matches its pin: all of it leaves the folders sessions read. The store is held.
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isTemporary } from '../../lib/files.ts';
import type { ToolItem } from '../../shared/projects.ts';
import { plainFolder } from '../tool_inventory.ts';
import { checkShelves, type Depot, MANIFEST, writeManifest } from './depot.ts';
import { holdsExactly, smallFile, sweepCopies } from './kits/files.ts';
import { checkRoot, fileRoots, forgottenOf, isAway, record, recordedRoot, sameStore } from './location.ts';
import { discard, listed, move } from './plain.ts';
import { recoverRestores } from './receipts.ts';
import { recoverAt } from './replacement.ts';
import { verifyState } from './runtime.ts';
import { disabledCopy, folderAt, itemOf, present, relist, shelfOf, standing, taken, verifyItem, writtenLedger } from './stock.ts';

const SHELVES = ['plugin/skills', 'servers', 'plugins', 'runtimes', 'disabled'] as const;
type Verdict = 'keep' | 'leave' | 'out';

/** What becomes of one folder: kept as checked, left alone, or thrown out. */
async function judge(depot: Depot, root: string, shelf: string, name: string, ledger: ReadonlyMap<string, string>, listedOnly: (id: string) => boolean): Promise<Verdict> {
  const off = shelf === 'disabled';
  const known = itemOf(depot, name);
  const home = known && (await recordedRoot(depot, name));
  // Its record cannot be read now: this may be its only copy.
  if (known && home === undefined) return 'leave';
  // Its record names a place that cannot be used: a copy found anywhere else may be all there is in reach.
  if (known && isAway(depot, home!) && listedOnly(name)) return 'leave';
  // Listed, with nothing at home and no record naming this drive: the record was lost, and this may be the only copy.
  if (known && root !== depot.root && home === depot.root && listedOnly(name) && !(await atHome(depot, known))) return 'leave';
  const item: ToolItem | undefined = known && (off || shelfOf(depot, known) === shelf) && home !== undefined && (await sameStore(home, root)) ? known : undefined;
  const commit = ledger.get(name);
  // Only the person's own replacement may take the place of an older pin, or of its copy.
  if (item && commit !== undefined && commit !== item.commit) return 'leave';
  if (off) return commit === undefined ? 'out' : 'leave';
  if (!item) return 'out';
  const folder = join(root, shelf, name);
  if (item.runtime) {
    const state = await verifyState(folder, item);
    if (state === 'cannotCheck') return 'leave';
    if (state === 'tampered') return 'out';
  } else if (!(await verifyItem(depot, folder, item))) return 'out';
  return commit !== undefined && !(await present(await disabledCopy(depot, name))) ? 'keep' : 'out';
}
const atHome = async (depot: Depot, item: ToolItem): Promise<boolean> => (await taken(folderAt(depot, depot.root, item))) || taken(join(depot.root, 'disabled', item.id));
/** A listed tool absent at home and found on another drive, off or whole, gets its record back. */
async function adopt(depot: Depot, roots: readonly string[], item: ToolItem): Promise<void> {
  if ((await recordedRoot(depot, item.id)) !== depot.root || (await atHome(depot, item))) return;
  for (const root of roots) {
    if (root === depot.root) continue;
    const folder = folderAt(depot, root, item);
    const whole = (await plainFolder(folder)) && (item.runtime ? !['cannotCheck', 'tampered'].includes(await verifyState(folder, item)) : await verifyItem(depot, folder, item));
    if (whole || (await plainFolder(join(root, 'disabled', item.id)))) return record(depot, item.id, root);
  }
}
/** Into `forgotten` of its drive, under a name nothing there has yet. */
async function setAside(root: string, path: string, name: string): Promise<void> {
  let to = join(root, 'forgotten', name);
  for (let next = 2; await taken(to); next++) to = join(root, 'forgotten', `${name}-${next}`);
  await mkdir(dirname(to), { recursive: true });
  await move(path, to);
}
/** Nothing but the skills and the right manifest may lie in the folder Claude Code loads as a plugin. */
async function cleanPlugin(depot: Depot): Promise<void> {
  const plugin = join(depot.root, 'plugin');
  const names = await listed(plugin);
  if (!names) throw new Error('The plugin folder cannot be read');
  for (const name of names) if (name !== 'skills' && name !== '.claude-plugin') await discard(depot.root, join(plugin, name));
  const folder = join(plugin, '.claude-plugin');
  const right = (await holdsExactly(folder, ['plugin.json'])) && (await smallFile(join(folder, 'plugin.json')))?.equals(Buffer.from(MANIFEST));
  if (right || !(await taken(plugin))) return;
  await discard(depot.root, folder);
  await writeManifest(depot);
}
/** The items whose files were read and are right. Nothing when something wrong could not leave, or a folder could not be read
 * whole: a session could load it, so it gets nothing. */
export async function prune(depot: Depot): Promise<Set<string> | undefined> {
  const checked = new Set<string>();
  let clean = true;
  const out = async (root: string, path: string): Promise<void> => discard(root, path).catch(() => void (clean = false));
  try {
    await checkShelves(depot, 'runtimes');
    const stuck = await recoverRestores(depot);
    await relist(depot);
    // One that cannot be read throws: taken for an empty one, it would cost the person every tool.
    const written = await writtenLedger(depot);
    const roots = await fileRoots(depot);
    for (const item of depot.items) if (Object.hasOwn(written, item.id)) await adopt(depot, roots, item);
    const ledger = await standing(depot, written);
    for (const root of roots) {
      await checkRoot(depot, root);
      if (root !== depot.root) {
        const failed = await recoverAt(depot, root).catch(() => undefined);
        if (!failed) continue;
        for (const id of failed.keys()) stuck.add(id);
      }
      for (const shelf of SHELVES) {
        const names = await listed(join(root, shelf));
        if (!names) return undefined;
        for (const name of names) {
          // Its replacement was cut and cannot be undone yet: what is there may be all that is left.
          if (stuck.has(name)) continue;
          const path = join(root, shelf, name);
          // Removed while this drive was away: out of the shelves now that it is back, and never deleted.
          if (root !== depot.root && !Object.hasOwn(written, name) && (await taken(forgottenOf(depot, name)))) {
            await setAside(root, path, name);
            continue;
          }
          // A link in the place of a tool's folder would be followed and read as if it were the folder.
          const verdict = (await plainFolder(path)) ? await judge(depot, root, shelf, name, ledger, (id) => Object.hasOwn(written, id)) : 'out';
          if (verdict === 'keep') checked.add(name);
          if (verdict === 'out') await out(root, path);
        }
      }
    }
    await cleanPlugin(depot);
    for (const root of roots) await sweepCopies(root);
    // What a write that was cut left beside its file.
    for (const folder of [depot.root, join(depot.root, 'locations'), join(depot.data, 'storage-move')]) {
      for (const name of (await listed(folder)) ?? []) {
        if (isTemporary(name) || (folder === depot.root && name.startsWith('.ledger-'))) await rm(join(folder, name), { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {
    return undefined;
  }
  return clean ? checked : undefined;
}
