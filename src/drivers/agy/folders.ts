// The folders one Antigravity process has to itself inside Faber's own `antigravity` folder: `tmp`, its temp folder, and
// `temporary`, the whole profile of a temporary chat, where the CLI keeps the conversation. Both go with the process; what a
// Faber that was killed left goes when the next one starts.
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { missing } from '../../lib/files.ts';
import { openFolder } from './paths.ts';

const ROOT = 'antigravity';
export type Kind = 'tmp' | 'temporary';
const KINDS: readonly Kind[] = ['tmp', 'temporary'];
/** The names Faber gives them (its process, then a new id). Nothing else is ever removed. */
const OURS = /^\d+-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Faber's own `antigravity` folder in its data. */
export const agyFolder = (data: string): Promise<string> => openFolder(data, ROOT);

/** Removes one of them. A program may still hold a file for a moment after its process ended (the antivirus does). */
const remove = (folder: string): Promise<void> =>
  rm(folder, { recursive: true, force: true, maxRetries: 10 }).catch((error: unknown) => {
    // The path alone: it names no chat and holds no words of it.
    console.error(`faber: a folder of Antigravity could not be removed now, so the next start of Faber removes it: ${folder}`, (error as { code?: unknown }).code);
  });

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

/**
 * Removes the folders of the Faber that ran before. It runs once, before this Faber makes any: the data folder is claimed by
 * one Faber at a time, so all that is there was left behind, whatever process has its number now.
 */
export const sweep = async (data: string): Promise<void> => {
  const root = join(data, ROOT);
  for (const kind of KINDS) {
    try {
      // Nothing is made for somebody who never used it, and a link there would lead elsewhere.
      await lstat(join(root, kind));
      const folder = await openFolder(await agyFolder(data), kind);
      for (const name of await readdir(folder)) if (OURS.test(name)) await remove(join(folder, name));
    } catch (error) {
      if (!missing(error)) console.error('faber: the folders Antigravity left behind could not be looked at:', (error as { code?: unknown }).code);
    }
  }
};
