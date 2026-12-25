// Settings > General > Storage, "Move tools here". The screen saves a request; the move itself runs at the next start, before
// the engine exists, so nothing that uses a tool runs while it moves. The result stays for Storage to show, and the originals
// stay until the person removes them.
import { lstat, mkdir, readFile, rm } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { realDisk, replaceFile } from '../../lib/files.ts';
import { keyedMutex } from '../../lib/mutex.ts';
import { background } from '../../lib/background.ts';
import { realPath } from '../../projects/project/lease.ts';
import { claimFolder } from '../../store/budget.ts';
import { heldBytes, type OnStep, oldBytes, plan, type PlannedMove, recover, removeOld as removeOriginals, run, Stopped } from '../../projects/tools/moving.ts';
import { storageMoveOutcome } from '../../shared/codec/projects.ts';
import { decode, encode } from '../../shared/codec/json.ts';
import { Fail } from '../../shared/failure.ts';
import type { StorageMove, StorageMoveProgress } from '../../shared/host.ts';
import type { StorageMoveOutcome } from '../../shared/projects.ts';
import { insideAProject, validate, type Choice } from '../storage_choice.ts';
import type { Hold } from './hold.ts';
export type { Hold } from './hold.ts';

/** `moving::FOLDER`. */
export const FOLDER = 'storage-move';
const REQUEST = 'request.json';
const RESULT = 'result.json';
const MOVES = [REQUEST, 'journal.json'];
const PENDING = [...MOVES, 'leftovers.json'];
const LIMIT = 64 * 1024;
const PROJECTS_LIMIT = 16 * 1024 * 1024;
/** The chosen folder is not the one asked for, or no longer passes the checks a choice must pass. */
const TARGET = 'error.storage.moveTarget';
const INTERRUPTED = 'error.storage.moveInterrupted';
/** Recovery itself could not finish: nothing may be said to be back in place. */
const UNRECOVERED = 'error.storage.moveUnrecovered';
/** The move failed and left nothing half done: nothing was interrupted, and nothing waits for a later start. */
const STOPPED = 'error.storage.moveStopped';
const LOCK = 'start.lock';
const WAIT_MS = 120_000;

export interface Mover {
  plan(data: string, target: string): Promise<readonly PlannedMove[]>;
  /** Puts right a move a crash cut; undefined when there was none. Throws when it cannot. */
  recover(data: string): Promise<StorageMoveOutcome | undefined>;
  run(data: string, target: string, step: OnStep): Promise<StorageMoveOutcome>;
  oldBytes(data: string): Promise<number | undefined>;
  heldBytes(data: string): Promise<number | undefined>;
  removeOld(data: string): Promise<void>;
}
/** The first engine's own steps (src/projects/tools/moving.ts). */
export const realMover: Mover = { plan, recover, run, oldBytes, heldBytes, removeOld: removeOriginals };
/** The same, with what only looks and what deletes old copies in the background. The move itself has the person waiting. */
const quietMover: Mover = {
  ...realMover,
  plan: (data, target) => background('storage').run('plannedMove', data, target),
  oldBytes: (data) => background('storage').run('oldToolBytes', data),
  heldBytes: (data) => background('storage').run('heldToolBytes', data),
  removeOld: (data) => background('storage').run('removeOldTools', data),
};

/** What shows a move as it happens. */
export interface MoveShell {
  storageMove(progress: StorageMoveProgress): void;
}
/** Only a shell that shows the move while Faber starts moves tools: the desktop, which runs the engine as its utility process. */
export const underDesktop = (): boolean => (process as { parentPort?: unknown }).parentPort !== undefined;

const folder = (data: string): string => join(data, FOLDER);
const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

async function readSmall(path: string, limit: number): Promise<string | undefined> {
  let meta;
  try {
    meta = await lstat(path);
  } catch (e) {
    if ((e as { code?: string }).code === 'ENOENT') return undefined;
    throw e;
  }
  if (!meta.isFile() || meta.size > limit) throw new Error('not a small file');
  return readFile(path, 'utf8');
}
async function writeSmall(path: string, text: string): Promise<void> {
  await realPath(dirname(path));
  await mkdir(dirname(path), { recursive: true });
  await replaceFile(realDisk, path, text);
}
const remove = (path: string): Promise<void> => rm(path, { force: true });

export const lastOutcome = async (data: string): Promise<StorageMoveOutcome | null> => {
  try {
    const text = await readSmall(join(folder(data), RESULT), LIMIT);
    return text === undefined ? null : decode(storageMoveOutcome, text);
  } catch {
    return null;
  }
};
const saveResult = (data: string, outcome: StorageMoveOutcome): Promise<void> => writeSmall(join(folder(data), RESULT), encode(storageMoveOutcome, outcome)).catch(() => {});
const stopped = (why: string): StorageMoveOutcome => ({ moved: [], bytes: 0, left: [], stopped: why });

/** The projects as `projects.json` lists them, read without the engine; undefined when the file is there but unreadable. */
async function projectPaths(data: string): Promise<string[] | undefined> {
  try {
    const text = await readSmall(join(data, 'projects.json'), PROJECTS_LIMIT);
    if (text === undefined) return [];
    const list = JSON.parse(text) as unknown;
    if (!Array.isArray(list)) return undefined;
    const paths = list.map((p) => (p as { path?: unknown }).path);
    return paths.every((p): p is string => typeof p === 'string') ? paths : undefined;
  } catch {
    return undefined;
  }
}

/** The chosen folder, checked again now as a new choice is: and inside no project (one added since the choice counts). */
export async function moveTarget(data: string, choice: Choice): Promise<string | undefined> {
  const status = choice.status();
  const picked = choice.picked();
  if (picked === null || !status.custom || status.locked || status.folder === data) return undefined;
  const root = await validate(picked, data, choice.configuration().roots, false);
  const projects = root === undefined ? undefined : await projectPaths(data);
  if (root === undefined || projects === undefined) return undefined;
  // `Faber-storage` itself counts: a project added on it since would get the tools inside it.
  if ([dirname(root), picked, root].some((path) => insideAProject(path, projects))) return undefined;
  return root === status.folder ? root : undefined;
}

async function runMove(data: string, root: string, shell: MoveShell, mover: Mover, quit: AbortSignal | undefined, journalled: () => Promise<void>): Promise<StorageMoveOutcome> {
  let progress: StorageMoveProgress = { number: 0, total: 0, copied: 0, bytes: 0, done: false };
  let shown = performance.now();
  const say = (): void => {
    shown = performance.now();
    shell.storageMove({ ...progress });
  };
  let outcome: StorageMoveOutcome;
  try {
    outcome = await mover.run(data, root, (step) => {
      // Faber is closing: the move ends here, as a cut would, and is put right at once.
      if (quit?.aborted) throw new Stopped('Faber is closing');
      if (step.at === 'item') {
        progress = { number: step.number, total: step.total, copied: 0, bytes: step.bytes, done: false };
        say();
        return journalled().catch(() => {
          throw new Stopped('The request cannot be removed');
        });
      }
      if (step.at === 'copied') progress.copied = step.bytes;
      // Copying and reading back alike keep the line coming, so a screen that starts listening late still shows it.
      if (performance.now() - shown >= 250) say();
    });
  } catch {
    // An error the move could not undo by itself: the same recovery as after a crash, now or at the next start.
    outcome = await mover.recover(data).then((cut) => cut ?? stopped(STOPPED), () => stopped(UNRECOVERED));
  }
  shell.storageMove({ ...progress, done: true });
  return outcome;
}

async function startMove(data: string, choice: Choice, shell: MoveShell | undefined, mover: Mover, quit: AbortSignal | undefined): Promise<void> {
  const request = join(folder(data), REQUEST);
  let cut: StorageMoveOutcome | undefined;
  try {
    cut = await mover.recover(data);
  } catch {
    // Left for the next start, and said in Storage; nothing new moves meanwhile.
    return saveResult(data, stopped(UNRECOVERED));
  }
  if (cut) {
    await remove(request).catch(() => {});
    return saveResult(data, cut);
  }
  // A shell that could not show the move leaves the request for one that can.
  if (!shell || quit?.aborted) return;
  const text = await readSmall(request, LIMIT).catch(() => undefined);
  if (text === undefined) return;
  let asked: unknown;
  try {
    asked = (JSON.parse(text) as { target?: unknown }).target;
  } catch {
    asked = undefined;
  }
  const root = await moveTarget(data, choice);
  // The request goes once the move's first journal is written, so another Faber finds one of the two; and it goes however
  // the move ends, so one that keeps failing is never tried again by itself.
  const forget = (): Promise<void> => remove(request);
  const outcome = root !== undefined && asked === root ? await runMove(data, root, shell, mover, quit, forget) : stopped(TARGET);
  await forget().catch(() => {});
  await saveResult(data, outcome);
}

const moveWaits = async (data: string, names = PENDING): Promise<boolean> => (await Promise.all(names.map((name) => exists(join(folder(data), name))))).some(Boolean);

/** How long a start waits for an engine that still has the folder: with a move pending it is the one that asked for the restart.
 * What a move left on a drive that is away asks for no restart, and may stay for months. */
export const patience = async (data: string): Promise<number> => ((await moveWaits(data, MOVES)) ? WAIT_MS : 0);

/** The folder's claim, taken before anything moves: a second engine finds it taken from the first step of a move to its last.
 * With a move pending, an engine still closing (the restart that asked for it) is waited for. */
export async function claimData(data: string, quit?: AbortSignal, claim: (data: string) => Promise<FileHandle> = claimFolder, within = WAIT_MS): Promise<FileHandle> {
  const until = performance.now() + ((await moveWaits(data, MOVES)) ? within : 0);
  for (;;) {
    try {
      return await claim(data);
    } catch (e) {
      if (performance.now() >= until || quit?.aborted) throw e;
      await new Promise((next) => setTimeout(next, 100));
    }
  }
}

/** Another Faber holds the move's lock while this one has the folder: the first engine takes it before the folder itself,
 * so it is in the middle of a move. Nothing opens beside it. */
export class AnotherFaber extends Fail {
  constructor() {
    super('error.store.otherFaber');
  }
}

/** Before the engine opens. Answers the lock the host keeps for its life. */
export async function atStart(data: string, choice: Choice, shell: MoveShell | undefined, hold: Hold, mover: Mover = realMover, quit?: AbortSignal): Promise<{ close(): void }> {
  await realPath(folder(data));
  await mkdir(folder(data), { recursive: true });
  const lock = join(folder(data), LOCK);
  let held = await hold(lock, 0);
  if (!held) {
    console.error('faber: waiting for another Faber to close before this one opens');
    held = await hold(lock, WAIT_MS, quit);
  }
  if (!held) throw new AnotherFaber();
  await startMove(data, choice, shell, mover, quit).catch((e: unknown) => {
    held.close();
    throw e;
  });
  return held;
}

const targetNow = (data: string, choice: Choice): string | undefined => {
  const status = choice.status();
  return status.custom && !status.locked && status.folder !== data ? status.folder : undefined;
};

/** `moves`: whether this shell moves tools; without it nothing is offered. */
export async function moveStatus(data: string, choice: Choice, moves: boolean, mover: Mover = quietMover): Promise<StorageMove> {
  const target = moves ? targetNow(data, choice) : undefined;
  const planned = target !== undefined ? await mover.plan(data, target).catch(() => []) : [];
  const held = await mover.heldBytes(data).catch(() => undefined);
  return {
    movable: planned.length,
    movableBytes: planned.reduce((sum, item) => sum + item.bytes, 0),
    pending: await exists(join(folder(data), REQUEST)),
    oldBytes: (await mover.oldBytes(data).catch(() => undefined)) ?? null,
    last: await lastOutcome(data),
    ...(held ? { heldBytes: held } : {}),
  };
}

/** A request and a cancel of one data folder, one at a time: "Don't move" pressed while the request is still measuring counts. */
const asked = keyedMutex();

/** Saves the person's request. The caller restarts Faber when that cuts nothing. */
export const requestMove = (data: string, choice: Choice, moves: boolean, mover: Mover = realMover): Promise<void> => asked.run(data, () => saveRequest(data, choice, moves, mover));
async function saveRequest(data: string, choice: Choice, moves: boolean, mover: Mover): Promise<void> {
  if (!moves) throw new Fail('error.storage.move');
  const target = targetNow(data, choice);
  if (target === undefined) throw new Fail(TARGET);
  const planned = await mover.plan(data, target).catch(() => {
    throw new Fail('error.storage.move');
  });
  if (planned.length === 0) throw new Fail('error.storage.moveNothing');
  await writeSmall(join(folder(data), REQUEST), JSON.stringify({ target })).catch(() => {
    throw new Fail('error.store.write');
  });
  await remove(join(folder(data), RESULT)).catch(() => {});
  // A change of choice that landed meanwhile cancels the request it no longer matches.
  if (targetNow(data, choice) !== target) {
    await remove(join(folder(data), REQUEST)).catch(() => {});
    throw new Fail(TARGET);
  }
}

/** Cancels a move that waits for the next start; a change of choice cancels it too. */
export const cancelMove = (data: string): Promise<void> =>
  asked.run(data, () =>
    remove(join(folder(data), REQUEST)).catch(() => {
      throw new Fail('error.store.write');
    }),
  );

/** "Remove old copies": deletes the originals moves kept. No tool resolves to them. */
export async function removeOld(data: string, mover: Mover = quietMover): Promise<void> {
  await mover.removeOld(data).catch(() => {
    throw new Fail('error.storage.moveRemove');
  });
  await remove(join(folder(data), RESULT)).catch(() => {});
}
