// Moves installed tools from Faber's data folder to the storage the person chose, as Faber starts and before anything opens the
// store: no session, kit or install can meet a tool on its way.
//
// One tool at a time. It is copied beside the destination and flushed, then renamed into its place. The source is read again by
// content, then the copy where it lies. The original is set aside, and only then is its record in `tools/locations/` written:
// that record is the switch. A journal names what is in flight, so the next start can put right a move cut at any step.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, rename, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { retryBusy } from '../../lib/files.ts';
import { renameNew } from '../../native/index.ts';
import { encode } from '../../shared/codec/json.ts';
import { storageMoveJournal } from '../../shared/codec/projects.ts';
import type { StorageMoveJournal, StorageMoveLeft, StorageMoveOutcome, StorageMoving } from '../../shared/projects.ts';
import { removeFolder } from '../../store/removal.ts';
import { isReal, realPath } from '../project/lease.ts';
import { linked, plainFolder } from '../tool_inventory.ts';
import { smallFile } from './kits/files.ts';
import { external, locationUnavailable, type Place, record, recordOf, sourceRoot } from './location.ts';
import { FOLDER, HELD, JOURNAL, OLD, PAYLOADS, placeIn, recover, STAGING } from './moving/recovery.ts';
import { mayDelete, setAside } from './fate.ts';
import { settledReceipt } from './replacement.ts';
import { copyTree, exists, hashFile, makeDirs, type Manifest, type MoveDisk, moveDisk, mustBePlainRoot, readTree, removeDurable, removeTree, sameTree, type Tick, treeBytes, writeDurable } from './moving/tree.ts';
import { isPin, validId } from './names.ts';
import { listed, mustBePlain } from './plain.ts';
import { writtenLedger } from './stock.ts';

export { FOLDER, recover } from './moving/recovery.ts';
export type { MoveDisk } from './moving/tree.ts';

/** Room kept free on the destination beyond the tool being copied. */
export const MARGIN = 256 * 1024 * 1024;
/** Kept originals on their way out: renamed first, so a removal cut halfway is finished by the next one. */
const REMOVING = '.removing-';
const SPACE = 'error.storage.moveSpace';
const UNREACHABLE = 'error.storage.unreachable';
const [CHANGED, IN_USE, FAILED] = ['reason.storage.moveChanged', 'reason.storage.moveInUse', 'reason.storage.moveFailed'] as const;

/** Where a move is, for its progress. */
export type MoveStep =
  /** A tool starts: its number from 1, of how many, and its size. */
  | { readonly at: 'item'; readonly id: string; readonly number: number; readonly total: number; readonly bytes: number }
  /** Bytes of the tool copied so far. */
  | { readonly at: 'copied'; readonly bytes: number }
  /** A piece of the source or of the copy was read again. */
  | { readonly at: 'checking' }
  /** Copied whole; in its place; the original set aside; the record names the new folder. */
  | { readonly at: 'staged' | 'published' | 'retired' | 'switched'; readonly id: string };
/** An error it throws ends the run at once with nothing undone, as a crash would; while checking, it is ignored. */
export type OnStep = (step: MoveStep) => void | Promise<void>;
export interface PlannedMove {
  readonly id: string;
  /** Its folder under a `tools` folder, with `/` between the parts. */
  readonly folder: string;
  readonly bytes: number;
}

const onAnyShelf = async (tools: string, id: string): Promise<boolean> => (await Promise.all(PAYLOADS.map((parent) => exists(join(tools, parent, id))))).some(Boolean);
/** A replacement that was cut: what stands there may not be the whole tool. A finished or undone one holds nothing back. */
const unfinished = async (tools: string, id: string): Promise<boolean> => {
  const receipt = join(tools, 'replacements', id);
  return (await exists(receipt)) && !(await settledReceipt(receipt));
};
/** The installed tools of Faber's data folder that can move to `target`, a `Faber-storage` folder. One with an unfinished
 * replacement, in two places, or whose place there is taken stays out: a move never deletes what it did not make. */
export async function plan(data: string, target?: string): Promise<PlannedMove[]> {
  const place = placeIn(data);
  const tools = place.root;
  await realPath(tools);
  if (!(await exists(tools))) return [];
  await mustBePlainRoot(tools);
  const planned: PlannedMove[] = [];
  for (const id of Object.keys(await writtenLedger(place)).sort()) {
    if (!validId(id) || (await sourceRoot(place, id)) !== tools || (await unfinished(tools, id))) continue;
    const found: string[] = [];
    for (const parent of PAYLOADS) if (await exists(join(tools, parent, id))) found.push(`${parent}/${id}`);
    const [folder] = found;
    // A copy of it on any shelf there counts, one that is off too: once moved, the two could not be told apart.
    if (folder === undefined || found.length > 1 || (target !== undefined && (await onAnyShelf(join(target, 'tools'), id)))) continue;
    const bytes = await treeBytes(tools, join(tools, folder)).catch(() => undefined);
    if (bytes !== undefined) planned.push({ id, folder, bytes });
  }
  return planned;
}

/** The interpreter record a runtime names, by its own hash. */
async function pinOf(tools: string, runtime: string): Promise<string | undefined> {
  const path = join(runtime, 'interpreter.json');
  if (!(await exists(path))) return undefined;
  const digest = (await smallFile(path))?.toString('latin1') ?? '';
  if (!isPin(digest) || (await hashFile(join(tools, 'runtime-pins', digest))).digest !== digest) throw new Error('The runtime has no valid interpreter record');
  return digest;
}
/** Copies a pin beside the runtimes of the destination. One that is there with the right bytes is the same pin. */
async function placePin(tools: string, to: string, digest: string, disk: MoveDisk): Promise<void> {
  const pin = join(to, 'runtime-pins', digest);
  const right = ({ digest: read }: { digest: string }): void => {
    if (read !== digest) throw new Error('The interpreter record is not the one named');
  };
  if (await exists(pin)) return right(await hashFile(pin));
  await makeDirs(dirname(pin), disk);
  // Short: a pin's own name is already 64 characters.
  const made = join(dirname(pin), `.${randomUUID().slice(0, 8)}.tmp`);
  try {
    const output = await open(made, 'wx');
    try {
      right(await hashFile(join(tools, 'runtime-pins', digest), { to: output }));
      await output.sync();
    } finally {
      await output.close();
    }
    await renameNew(made, pin);
  } finally {
    await removeTree(made).catch(() => {});
  }
  await disk.flush(dirname(pin));
}

/** Why one tool stayed, and whether the whole move ends with it. */
class Refusal extends Error {
  readonly reason: string;
  readonly stops: boolean;
  constructor(reason: string, stops: boolean) {
    super(reason);
    this.reason = reason;
    this.stops = stops;
  }
}
interface Run {
  readonly place: Place;
  /** The chosen storage folder, and its `tools`. */
  readonly target: string;
  readonly to: string;
  readonly attempt: string;
  readonly disk: MoveDisk;
  readonly step: OnStep;
}
/** Thrown by `OnStep` to end a move where it is, as a cut would: nothing is undone here, and recovery puts it right. */
export class Stopped extends Error {}
/** Runs a step of a move. When it fails, `undo` puts back what was done and answers why the tool stays. */
async function guarded<T>(work: () => Promise<T>, undo: () => Promise<Refusal>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof Stopped) throw e;
    throw await undo();
  }
}
const must = (right: boolean): void => {
  if (!right) throw new Error('The copy is not what was read');
};

async function moveOne({ place, target, to, attempt, disk, step }: Run, { id, folder }: PlannedMove, mark: (state: 'publishing' | 'published' | 'unpublished') => Promise<void>): Promise<void> {
  const [tools, locations] = [place.root, dirname(recordOf(place, id))];
  const [source, staged, published] = [join(tools, folder), join(target, STAGING, id), join(to, folder)];
  const aside = join(place.data, FOLDER, OLD, attempt, folder);
  // Before the switch every failure leaves the original where it was and removes what this tool made.
  const undo = (reason: string, made = false) => async (): Promise<Refusal> => {
    await removeTree(staged).catch(() => {});
    try {
      if (made && (await exists(published))) {
        const unchanged = await readTree(to, published, checking).then((tree) => sameTree(tree, expected), (e: unknown) => {
          if (e instanceof Stopped) throw e;
          return false;
        });
        if (unchanged) await removeTree(published);
        else await setAside(to, published, id);
      }
    } catch (e) {
      if (e instanceof Stopped) throw e;
      return new Refusal(UNREACHABLE, true);
    }
    const there = await stat(target).then((own) => own.isDirectory(), () => false);
    return there ? new Refusal(reason, false) : new Refusal(UNREACHABLE, true);
  };
  const restore = async (): Promise<Refusal> => {
    try {
      await retryBusy(() => rename(aside, source));
      await disk.flush(dirname(source));
    } catch {
      // The journal keeps both: the next start decides by the record before the store opens.
      return new Refusal(FAILED, true);
    }
    return undo(FAILED, true)();
  };
  const takeBack = async (): Promise<Refusal> => {
    try {
      await removeDurable(recordOf(place, id), disk);
    } catch {
      return new Refusal(FAILED, true);
    }
    return restore();
  };
  const checking: Tick = async () => {
    try {
      await step({ at: 'checking' });
    } catch (e) {
      if (e instanceof Stopped) throw e;
      // Only its progress was not heard.
    }
  };

  const pin = await guarded(() => pinOf(tools, source), async () => new Refusal(FAILED, false));
  const expected = await copyToStaging();
  await step({ at: 'staged', id });
  await guarded(async () => {
    if (pin !== undefined) await placePin(tools, to, pin, disk);
    await makeDirs(dirname(published), disk);
    await mustBePlainRoot(to);
    // Whatever took the place meanwhile is never replaced nor deleted: the journal does not own it.
    must(!(await exists(published)));
    // Said before it happens, so a cut between the rename and the next note still leaves the copy with an owner.
    await mark('publishing');
    await retryBusy(() => renameNew(staged, published));
  }, async () => {
    // Taken back before the staging copy goes: its absence must never read as a copy published. A note that cannot be
    // written keeps the staging copy, and the move ends here.
    if (!(await mark('unpublished').then(() => true, () => false))) return new Refusal(FAILED, true);
    return undo(FAILED)();
  });
  await guarded(async () => {
    await disk.flush(dirname(published));
    await mark('published');
  }, undo(FAILED, true));
  await step({ at: 'published', id });
  // By content: an edit of the same size with its time put back is still a change.
  await guarded(async () => must(sameTree(await readTree(tools, source, checking), expected)), undo(CHANGED, true));
  await guarded(async () => {
    must(sameTree(await readTree(to, published, checking), expected) && (await isReal(published)));
    await makeDirs(dirname(aside), disk);
    await realPath(aside);
  }, undo(FAILED, true));
  // On Windows a program that holds one of its files open keeps the original where it is.
  await guarded(() => retryBusy(() => rename(source, aside)), undo(IN_USE, true));
  await guarded(async () => {
    await disk.flush(dirname(aside));
    await disk.flush(dirname(source));
  }, restore);
  await step({ at: 'retired', id });
  await guarded(async () => {
    // The folder switched to is the one that was read back, not a link put there since.
    must((await isReal(published)) && (await plainFolder(published)));
    await makeDirs(locations, disk);
  }, restore);
  await guarded(() => record(place, id, to, disk.flush), takeBack);
  await step({ at: 'switched', id });

  async function copyToStaging(): Promise<Manifest> {
    let copied = 0;
    let crash: { readonly error: unknown } | undefined;
    try {
      await makeDirs(dirname(staged), disk);
      return await copyTree(tools, source, staged, disk, async (bytes) => {
        copied += bytes;
        try {
          await step({ at: 'copied', bytes: copied });
        } catch (error) {
          crash = { error };
          throw error;
        }
      });
    } catch {
      if (crash) throw crash.error;
      throw await undo(FAILED)();
    }
  }
}

/** Moves every planned tool to `target`, a `Faber-storage` folder the caller knows is the chosen one. */
export async function run(data: string, target: string, step: OnStep = () => {}, disk: MoveDisk = moveDisk): Promise<StorageMoveOutcome> {
  const place = placeIn(data);
  const to = join(target, 'tools');
  const outcome: StorageMoveOutcome = { moved: [], bytes: 0, left: [], stopped: null };
  if (!(await external(place, to))) return { ...outcome, stopped: UNREACHABLE };
  // What an earlier attempt left there never counts against the room this one needs.
  await removeTree(join(target, STAGING));
  // One kept out by a copy of it already there is said to have stayed, not passed over.
  const planned = await plan(data, target);
  for (const { id } of await plan(data)) {
    if (!planned.some((item) => item.id === id) && (await onAnyShelf(to, id))) outcome.left.push({ id, reason: FAILED });
  }
  if (planned.length === 0) return outcome;
  await makeDirs(to, disk);
  await mustBePlainRoot(to);
  const journal: StorageMoveJournal = { attempt: randomUUID().replaceAll('-', ''), target: to, items: [] };
  const save = (): Promise<void> => writeDurable(join(data, FOLDER, JOURNAL), encode(storageMoveJournal, journal), disk);
  for (const [index, item] of planned.entries()) {
    const { id, folder, bytes } = item;
    const free = await disk.free(target).catch(() => undefined);
    if (free === undefined || free < bytes + MARGIN) {
      outcome.stopped = free === undefined ? UNREACHABLE : SPACE;
      break;
    }
    const moving: StorageMoving = { id, folder, published: false };
    journal.items.push(moving);
    await save();
    await step({ at: 'item', id, number: index + 1, total: planned.length, bytes });
    try {
      await moveOne({ place, target, to, attempt: journal.attempt, disk, step }, item, (state) => {
        if (state === 'publishing') moving.publishing = true;
        else delete moving.publishing;
        if (state === 'published') moving.published = true;
        return save();
      });
      outcome.moved.push(id);
      outcome.bytes += bytes;
    } catch (e) {
      if (!(e instanceof Refusal)) throw e;
      outcome.left.push({ id, reason: (e.stops ? FAILED : e.reason) as StorageMoveLeft['reason'] });
      if (!e.stops) continue;
      outcome.stopped = e.reason;
      break;
    }
  }
  // The same steps as after a crash finish the run: what a tool could not undo by itself is put right now, and only then does
  // the journal go.
  await recover(data, disk);
  return outcome;
}

/** What the folders of `storage-move` that `counted` names take; nothing when they cannot be read. */
async function bytesOf(data: string, counted: (name: string) => boolean): Promise<number | undefined> {
  const sizeOf = async (path: string): Promise<number> => {
    const own = await lstat(path);
    if (await linked(path, own)) return 0;
    if (!own.isDirectory()) return own.size;
    let sum = 0;
    for (const name of await namesIn(path)) sum += await sizeOf(join(path, name));
    return sum;
  };
  try {
    let sum = 0;
    for (const name of await namesIn(join(data, FOLDER))) if (counted(name)) sum += await sizeOf(join(data, FOLDER, name));
    return sum;
  } catch {
    return undefined;
  }
}
/** What the originals kept from earlier moves take, one half removed included. */
export const oldBytes = (data: string): Promise<number | undefined> => bytesOf(data, (name) => name === OLD || name.startsWith(REMOVING));
/** What the originals that could not go back to their place take. */
export const heldBytes = (data: string): Promise<number | undefined> => bytesOf(data, (name) => name === HELD);
async function namesIn(folder: string): Promise<string[]> {
  const found = await listed(folder);
  if (!found) throw new Error('The folder of old copies cannot be read');
  return found;
}
/** An original the rule does not let go (`fate.ts`) leaves the old copies first: held, where each start puts it back. */
async function holdWhatStays(place: Place, old: string): Promise<void> {
  for (const attempt of await namesIn(old)) {
    for (const parent of PAYLOADS) {
      for (const id of await namesIn(join(old, attempt, parent))) {
        const path = join(old, attempt, parent, id);
        if (await mayDelete(place, id, place.root, path)) continue;
        const held = join(place.data, FOLDER, HELD, parent, id);
        if (await exists(held)) {
          await setAside(place.root, path, id);
          continue;
        }
        await mkdir(dirname(held), { recursive: true });
        await retryBusy(() => rename(path, held));
      }
    }
  }
}
/** Deletes the originals earlier moves set aside. No tool resolves to them, so nothing can hold them and no lock is needed.
 * Refused while a move is unfinished: its originals may still be needed. `begun`: only what an earlier removal was still at when
 * Faber closed. */
export async function removeOld(data: string, begun = false): Promise<void> {
  const folder = join(data, FOLDER);
  await realPath(folder);
  if (!(await exists(folder))) return;
  if (begun && !(await namesIn(folder)).some((name) => name.startsWith(REMOVING))) return;
  if (await exists(join(folder, JOURNAL))) throw new Error('A storage move is not finished');
  // While a tool's drive is away, what is kept here may be the only copy in reach.
  // A record left by a tool that is gone from the list holds nothing back. With no list, every record counts.
  const place = placeIn(data);
  const listedNow = (await exists(join(place.root, 'installed.json'))) ? await writtenLedger(place) : undefined;
  for (const name of (await listed(join(place.root, 'locations'))) ?? []) {
    const id = name.endsWith('.json') ? name.slice(0, -'.json'.length) : undefined;
    if (id !== undefined && (!listedNow || Object.hasOwn(listedNow, id)) && (await locationUnavailable(place, id))) throw new Error('A tool is on a drive that is away');
  }
  const old = join(folder, OLD);
  if (!begun && (await exists(old))) {
    await mustBePlain(old, 'folder');
    await holdWhatStays(place, old);
    await retryBusy(() => rename(old, join(folder, `${REMOVING}${randomUUID().replaceAll('-', '')}`)));
  }
  let failed: { readonly error: unknown } | undefined;
  for (const name of await namesIn(folder)) if (name.startsWith(REMOVING)) await removeFolder(join(folder, name), undefined, true).catch((error: unknown) => void (failed = { error }));
  if (failed) throw failed.error;
}
