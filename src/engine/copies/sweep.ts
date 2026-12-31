// Copies nobody needs any more, in idle time: those of deleted conversations, and those that are idle, clean and merged into
// the person's branch. Then room is made in the copies that stay, and git tidies each project's repository.
import { existsSync } from 'node:fs';
import type { Services } from '../../contract/ports.ts';
import type { WorkCopy } from '../../shared/model.ts';
import { BUILD_KEEP, accepted, cleanup, cutShort, deletionsBegun, found, hasAny, home, merged, orphan, readyBranch, remove, setAside, unsaved } from '../../projects/project/copy.ts';
import type { Erase, EraseWithin } from '../../projects/project/copy/tree.ts';
import type { Executor } from '../../projects/project/git.ts';
import { tidy } from '../../projects/project/maintenance.ts';
import { WINDOWS, join } from '../../store/permissions/path.ts';
import { removeFolder, removeWithin } from '../../store/removal.ts';
import type { CopyNeeds } from './needs.ts';
import type { Storage } from './storage.ts';

/** How many stopped copies of one project keep their build folders for `BUILD_KEEP`: the ones used most recently. */
const KEEP_BUILT = 2;
/** How long any other stopped copy keeps them, and every stopped copy on a drive short of room. */
export const PRESSED_WAIT = 60 * 60_000;
/** Below this many bytes free on its drive a copy is not given build folders, and the stopped ones give theirs up soon. */
export const KEEP_FREE = 10 * 1024 ** 3;

/** A conversation's copy, whether anything is at work or about to be, and a mark that changes with every message. */
export interface CopyState {
  readonly copy: WorkCopy;
  readonly busy: boolean;
  readonly messages: number;
  readonly updatedAt: number;
}
const sameCopy = (a: WorkCopy, b: WorkCopy): boolean => (['path', 'branch', 'root', 'sub', 'base'] as const).every((field) => a[field] === b[field]);
/** Nothing runs there, and nothing was said since. */
const unchanged = (before: CopyState, now: CopyState): boolean =>
  !now.busy && now.messages === before.messages && now.updatedAt === before.updatedAt && sameCopy(now.copy, before.copy);

/** How long each stopped copy keeps its build folders, for copies given from the most recently used, each with its project's
 * folder and whether its drive has room. */
export function buildWaits(stopped: readonly { readonly root: string; readonly room: boolean }[]): number[] {
  const built = new Map<string, number>();
  return stopped.map(({ root, room }) => {
    // One project however its folder is spelled: Windows ignores case and takes either slash.
    const project = WINDOWS ? root.toLowerCase().replaceAll('\\', '/') : root;
    const nth = (built.get(project) ?? 0) + 1;
    built.set(project, nth);
    return nth <= KEEP_BUILT && room ? BUILD_KEEP : PRESSED_WAIT;
  });
}

/** A copy can be gigabytes of packages: they go behind everything else for the processor and the disk. */
export const quietly: Erase = (path) => removeFolder(path, 0, true);
export const quietlyWithin: EraseWithin = (root, inside) => removeWithin(root, inside, 0, true);

export interface Sweeping {
  readonly erase: Erase;
  readonly eraseWithin: EraseWithin;
  readonly s: Services;
  readonly git: Executor;
  readonly needs: CopyNeeds;
  readonly storage: Storage;
  /** Nothing is installed, copied or checked now, and Faber is not closing. */
  allowed(): boolean;
  /** A copy is being made for it. */
  making(id: string): boolean;
  state(id: string): CopyState | null;
}
interface Stopped {
  readonly data: string;
  readonly id: string;
  readonly state: CopyState;
  readonly age: number;
}
type Outcome = 'retired' | 'unmerged' | 'busy' | null;

/** A rewind point is being closed there: its files are being read. */
export const sealingIn = ({ changes }: Pick<Services, 'changes'>, folder: string): boolean => changes.sealingIn(folder);

/** What the sweep knows of a copy kept in `data`. Everything that writes there counts, also outside the conversation's own
 * session. The conversation has to be in memory. */
function stateIn({ s, needs, storage, state }: Sweeping, id: string, data: string): CopyState | null {
  const now = state(id);
  if (!now || storage.of(id, now.copy) !== data) return null;
  const busy = now.busy || s.sessions.live(id) !== undefined || s.turns.busy(id) || s.changes.blocked(id) || sealingIn(s, now.copy.path) || (needs.inUse?.(id, now.copy.path) ?? false);
  return { ...now, busy };
}
/** Does the work with the conversation in memory; null when it cannot be read. */
async function inMemory<T>({ s }: Sweeping, id: string, work: () => Promise<T>): Promise<T | null> {
  if (!(await s.conversations.open(id).catch(() => null))) return null;
  const release = s.conversations.hold(id);
  try {
    return await work();
  } finally {
    release();
  }
}

/** A conversation is deleted only once its copy is saved or the person said so: what is left of it is removed. One a program
 * still used was left half removed, and only Faber's own note says whose it was: a folder with neither that note nor a
 * repository could be anybody's, and stays. Without the note nobody said so: the conversation's file may have been lost (an
 * old backup, a sync tool), and what is found nowhere else keeps the copy. */
async function removeOrphan({ s, git, allowed, erase }: Sweeping, data: string, id: string, known: () => boolean): Promise<void> {
  const agreed = await accepted(data, id);
  const copy = agreed ?? (await orphan(git, data, id));
  const begun = deletionsBegun();
  // One made ahead that Faber ended in the middle of has no message and no work, but looks like one whose files were deleted.
  const half = copy?.branch === readyBranch(id) && (await cutShort(copy.path));
  if (!copy || (!agreed && !half && (hasAny(await unsaved(git, copy)) || deletionsBegun() !== begun))) return;
  if (allowed() && !known()) await remove(git, data, id, copy, () => sealingIn(s, copy.path), erase).catch(() => {});
}

/** One copy: it retires when its work is merged and nothing moved while git looked. */
async function sweepOne(sweeping: Sweeping, data: string, id: string, stopped: Stopped[]): Promise<Outcome> {
  const { s, git, allowed, erase } = sweeping;
  const before = stateIn(sweeping, id, data);
  if (!before) return null;
  if (before.busy) return 'busy';
  const done = await merged(git, before.copy);
  if (!allowed()) return null;
  // The last look and the rename happen in one go: a message sent from here on waits for the end and makes the copy again.
  const now = stateIn(sweeping, id, data);
  if (!now) return null;
  if (!unchanged(before, now)) return 'busy';
  if (done) {
    const retirement = setAside(data, id, now.copy);
    return retirement ? retirement.finish(git, erase).then(() => 'retired' as const, () => 'busy' as const) : 'busy';
  }
  if (now.updatedAt !== 0) stopped.push({ data, id, state: now, age: Math.max(0, s.clock.now() - now.updatedAt) });
  return 'unmerged';
}

/** The build folders of stopped copies: the project's most recently used ones keep theirs for a week, the rest and every one
 * on a drive short of room give them up after an hour (R600). */
async function makeRoom(sweeping: Sweeping, stopped: Stopped[]): Promise<void> {
  const { git, needs, allowed, eraseWithin } = sweeping;
  if (!needs.inUse) return;
  stopped.sort((a, b) => a.age - b.age);
  const rooms = new Map<string, boolean>();
  for (const { data } of stopped) if (!rooms.has(data)) rooms.set(data, ((await needs.room(data)) ?? 0) >= KEEP_FREE);
  const waits = buildWaits(stopped.map(({ data, state }) => ({ root: state.copy.root ?? '', room: rooms.get(data) ?? false })));
  for (const [i, { data, id, state, age }] of stopped.entries()) {
    if (!allowed()) return;
    await inMemory(sweeping, id, () => cleanup(git, {
      data, id, copy: state.copy, idle: age, wait: waits[i] ?? BUILD_KEEP, running: false, erase: eraseWithin,
      whileIdle: (act) => {
        const now = allowed() ? stateIn(sweeping, id, data) : null;
        if (now && unchanged(state, now)) act();
      },
    }));
  }
}

export async function sweepAll(sweeping: Sweeping): Promise<void> {
  const { s, git, needs, storage, allowed, making, erase } = sweeping;
  // Reading every copy would slow a game down: the next sweep looks again.
  if (!allowed() || (await needs.playing())) return;
  const counts = { retired: 0, unmerged: 0, busy: 0 };
  const stopped: Stopped[] = [];
  for (const data of [s.dataDir, ...needs.storage().roots].filter(storage.available)) {
    await needs.seed.sweepLeftovers(data, erase);
    for (const id of await found(git, data, allowed, erase)) {
      if (!allowed() || (await needs.playing())) break;
      // A copy whose build folders are being copied in stays as it is until that ends.
      if (needs.seed.seeding(join(home(data), id))) continue;
      // The file counts whatever is in it: a conversation that cannot be read has not been deleted.
      const saved = join(s.dataDir, `conversations/${id}.json`);
      const known = (): boolean => making(id) || s.conversations.get(id) !== undefined || existsSync(saved);
      const outcome = known() ? await inMemory(sweeping, id, () => sweepOne(sweeping, data, id, stopped)) : await removeOrphan(sweeping, data, id, known);
      if (outcome) counts[outcome]++;
    }
  }
  if (!(await needs.playing())) await makeRoom(sweeping, stopped);
  const idle = (): boolean => allowed() && !needs.goalRunning() && [...s.conversations.loaded()].every(({ id }) => !s.turns.busy(id));
  if (idle()) await tidy(git, s.store.projects.now().map(({ path }) => path), async () => !(await needs.playing()) && idle());
  s.log(`copy sweep retired ${counts.retired}, kept ${counts.unmerged} without a confirmed merge, kept ${counts.busy} busy`);
}
