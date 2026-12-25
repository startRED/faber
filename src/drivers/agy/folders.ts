// The folders one Antigravity process has to itself inside Faber's own `antigravity` folder: `tmp`, its temp folder, and
// `temporary`, the whole profile of a temporary chat, where the CLI keeps the conversation. Both go with the process; what a
// Faber that was killed left goes when the next one starts.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { codeOf, missing } from '../../lib/files.ts';
import { removeWithin } from '../../store/removal.ts';
import { openFolder } from './paths.ts';

const ROOT = 'antigravity';
export type Kind = 'tmp' | 'temporary';
/** What a person said goes first. */
const KINDS: readonly Kind[] = ['temporary', 'tmp'];
/** The names Faber gives them (its process, then a new id). Nothing else is ever removed. */
const OURS = /^\d+-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Faber 2.0's temp folders: its process, then the time in nanoseconds. */
const OLD = /^\d{1,10}-1\d{18}$/;

/** Faber's own `antigravity` folder in its data. */
export const agyFolder = (data: string): Promise<string> => openFolder(data, ROOT);

/** `folder` is one of `antigravity/<kind>` in Faber's data. */
const remove = (folder: string): Promise<void> => {
  const kind = dirname(folder);
  return removeWithin(dirname(dirname(kind)), [ROOT, basename(kind), basename(folder)].join('/')).catch((error: unknown) => {
    // The path alone: it names no chat and holds no words of it.
    console.error(`faber: a folder of Antigravity could not be removed now, so the next start of Faber removes it: ${folder}`, codeOf(error));
  });
};

export interface OwnFolder {
  readonly path: string;
  remove(): Promise<void>;
}
/** A new folder for one process. */
export const ownFolder = async (root: string, kind: Kind): Promise<OwnFolder> => {
  const path = join(await openFolder(root, kind), `${process.pid}-${randomUUID()}`);
  await mkdir(path);
  return { path, remove: () => remove(path) };
};

/** A process with this number runs: also one of another user, or one that only got the number later. */
const runs = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return codeOf(error) !== 'ESRCH';
  }
};
/**
 * Whether the folder `name` was left behind. One Faber at a time has the data folder, and it asks before it makes any, so what
 * has a name of ours is of an earlier run, whatever process has its number now. Not so for Faber 2.0's, which are nobody's only
 * once their process is gone, nor on Linux, where nothing keeps a second Faber out yet.
 */
const leftBehind = (kind: Kind, name: string): boolean => {
  const old = kind === 'tmp' && OLD.test(name);
  if (!old && !OURS.test(name)) return false;
  const pid = Number.parseInt(name, 10);
  return (!old && process.platform !== 'linux') || pid === process.pid || !runs(pid);
};
/** The folders of the Faber that ran before. Asked once, before this one makes any: from then on they are only to be removed. */
export const leftovers = async (data: string): Promise<string[]> => {
  const root = join(data, ROOT);
  const found: string[] = [];
  for (const kind of KINDS) {
    try {
      // Nothing is made for somebody who never used it, and a link there would lead elsewhere.
      await lstat(join(root, kind));
      const folder = await openFolder(await agyFolder(data), kind);
      for (const name of await readdir(folder)) if (leftBehind(kind, name)) found.push(join(folder, name));
    } catch (error) {
      if (!missing(error)) console.error('faber: the folders Antigravity left behind could not be looked at:', codeOf(error));
    }
  }
  return found;
};
/** Removes them, one after the other. What is in use stays for the next start. */
export const sweep = async (folders: readonly string[]): Promise<void> => {
  for (const folder of folders) await remove(folder);
};
