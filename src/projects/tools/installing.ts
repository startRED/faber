// Installs a tool the store holds nothing of: downloaded and made ready outside the store's lock, which can take minutes, then
// looked at again and put in place inside it. Whatever fails, the store is as it was.
import { lstat, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Fail } from '../../shared/failure.ts';
import type { ReplacementPlan, ToolItem } from '../../shared/projects.ts';
import { ALREADY, BUSY, PERSON_ONLY, REINSTALL, REMOVED, SWITCHED_OFF } from '../toolbox/changes.ts';
import { checkShelves, type Depot, enabled, fetchItem, lacksNode, locked, tell, writeManifest } from './depot.ts';
import { type Downloaded, downloadRoot, occupied, type Sources } from './download.ts';
import { type Installer, InstallRefused, type Refused } from './kits/installer.ts';
import { isComputer } from './kits/store.ts';
import { checkRoot, fileRoots, record, sourceRoot } from './location.ts';
import { validId } from './names.ts';
import { move } from './plain.ts';
import { recoverFor, replaceFrom } from './replacement.ts';
import { fingerprint } from './replacement/fingerprint.ts';
import { stage } from './stage.ts';
import { folderAt, hasFiles, installed, itemAt, ledger, pluginOf, present, removedCopy, SHELVES, writeLedger, writtenLedger } from './stock.ts';
import { switches } from './switches.ts';
import { forgottenOn, retire, setAside } from './fate.ts';

/** Why an agent may not install it: Faber holds something of it. */
export async function held(depot: Depot, item: ToolItem): Promise<Refused | undefined> {
  const commit = (await installed(depot)).get(item.id);
  if (commit !== undefined) {
    if (depot.hooks?.statusOf(item.id) !== undefined || itemAt(item, commit).commit !== commit) return { ok: false, text: REINSTALL };
    return (await enabled(depot, item.id)) ? { ok: true, text: ALREADY } : { ok: false, text: SWITCHED_OFF };
  }
  if (validId(item.id) && (await present(await removedCopy(depot, item.id)))) return { ok: false, text: REMOVED };
  // A copy no ledger lists, or one that cannot be seen now.
  const copy = await checkRoot(depot, await sourceRoot(depot, item.id)).then(() => hasFiles(depot, item)).catch(() => true);
  return copy ? { ok: false, text: REINSTALL } : undefined;
}
const confirm = (): Error => new Error('The stored copy needs confirmation in Catalog');
/** A first install never takes the place of a copy, nor of one kept for Undo. */
async function admit(depot: Depot, item: ToolItem, agent: boolean): Promise<void> {
  await recoverFor(depot, item.id);
  const why = agent ? await held(depot, item) : undefined;
  if (why) throw new InstallRefused('held', why.text);
  // A copy of one removed while its drive was away goes aside before the new one looks for its place.
  for (const root of await fileRoots(depot)) {
    if (!(await forgottenOn(depot, item.id, root))) continue;
    for (const shelf of SHELVES) if (await present(join(root, shelf, item.id))) await setAside(root, join(root, shelf, item.id), item.id);
  }
  if (await occupied(depot, item)) throw confirm();
}
async function publish(depot: Depot, item: ToolItem, root: string, made: string, agent: boolean, digest: string | undefined): Promise<void> {
  await admit(depot, item, agent);
  const saved = await ledger(depot);
  const { disabled } = await switches(depot);
  await checkShelves(depot, 'runtimes', 'plugin/.claude-plugin');
  await checkRoot(depot, root);
  const first = !Object.hasOwn(saved, item.id);
  const dest = disabled.includes(item.id) ? join(root, 'disabled', item.id) : folderAt(depot, root, item);
  if ((!first && (await sourceRoot(depot, item.id)) !== root) || (await lstat(dest).then(() => true, () => false))) throw confirm();
  await mkdir(dirname(dest), { recursive: true });
  if (!pluginOf(depot, item.id) && !item.server && !item.runtime) await writeManifest(depot);
  await record(depot, item.id, root);
  // One that does not finish forgets its drive too, so a later install is not held to a drive that never got the files.
  const forget = async (): Promise<void> => {
    if (first) await record(depot, item.id, depot.root).catch(() => {});
  };
  await move(made, dest).catch(async (e: unknown) => {
    await forget();
    throw new Error(`Could not publish catalog files: ${String(e)}`, { cause: e });
  });
  await writeLedger(depot, { ...saved, [item.id]: item.commit }).catch(async (e: unknown) => {
    // A directory flush can fail after the ledger rename already published this install.
    const still = first ? await writtenLedger(depot).catch(() => undefined) : undefined;
    if (!still || !Object.hasOwn(still, item.id)) {
      const retired = await retire(depot, item.id, root, dest, first && digest ? { digest } : undefined).then(() => true, () => false);
      if (retired && still) await forget();
    }
    throw new Error(`Could not publish the catalog ledger: ${String(e)}`, { cause: e });
  });
  await tell(depot, true);
}
/** Installs from files that were already brought. */
export async function installFrom(depot: Depot, item: ToolItem, sources: Sources, agent = false): Promise<void> {
  if (!validId(item.id)) throw new Error(`Invalid skill id: ${item.id}`);
  await locked(depot, async () => {
    await admit(depot, item, agent);
    await ledger(depot);
  });
  const root = await downloadRoot(depot, item);
  const made = await stage(depot, root, item, sources);
  try {
    const digest = await fingerprint(made.path).catch(() => undefined);
    await locked(depot, () => publish(depot, item, root, made.path, agent, digest));
  } finally {
    await made.done();
  }
}

/** What is being installed or replaced now, by its place: a second try is refused, not queued behind the first. */
const running = new Set<string>();
function slot({ root }: Depot, id: string): () => void {
  const key = join(root, id);
  if (running.has(key)) throw new InstallRefused('held', BUSY);
  running.add(key);
  return () => void running.delete(key);
}
/** A key the screen can show, or a detail that is only ever logged. */
const refused = (e: unknown): InstallRefused => (e instanceof InstallRefused ? e : new InstallRefused('failed', e instanceof Fail ? e.key : e instanceof Error ? e.message : String(e)));

async function bring(depot: Depot, item: ToolItem, agent: boolean): Promise<void> {
  if (await lacksNode(depot, item)) throw new InstallRefused('node');
  const downloaded = await fetchItem(depot, item);
  try {
    await installFrom(depot, item, downloaded, agent);
  } finally {
    await downloaded.done();
  }
}
/** The one way in, for the Catalog screen and for an agent: the same checks, hosts, digests and limits. */
export async function install(depot: Depot, item: ToolItem, by: 'person' | 'agent'): Promise<void> {
  const agent = by === 'agent';
  if (agent && isComputer(item)) throw new InstallRefused('held', PERSON_ONLY);
  const free = agent ? slot(depot, item.id) : () => {};
  try {
    await bring(depot, item, agent);
  } catch (e) {
    throw refused(e);
  } finally {
    free();
  }
}
/** Brings what a confirmed replacement needs. Whoever asks calls `discard` in the end. */
export async function downloadReplacement(depot: Depot, plan: ReplacementPlan): ReturnType<Installer['download']> {
  const free = slot(depot, plan.item.id);
  let downloaded: Downloaded;
  try {
    if (await lacksNode(depot, plan.item)) throw new InstallRefused('node');
    downloaded = await fetchItem(depot, plan.item);
  } catch (e) {
    free();
    throw refused(e);
  }
  return {
    replace: (authorized) => replaceFrom(depot, plan, downloaded, authorized),
    async discard() {
      await downloaded.done();
      free();
    },
  };
}
