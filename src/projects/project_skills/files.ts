// The files of a folder read whole within bounds and following no link, and the one hash Faber knows them by.
import { createHash } from 'node:crypto';
import { lstat, opendir } from 'node:fs/promises';
import { join } from 'node:path';
import { byteOrder } from '../../shared/codec/codec.ts';
import { linked, startOf } from '../tool_inventory.ts';

/** Path with `/` between its parts, and contents, in the order of the paths. */
export type Files = readonly (readonly [string, Uint8Array])[];
export interface Limits {
  readonly files: number;
  readonly bytes: number;
}
/** A skill is a guide with a few references, never a download. */
export const SKILL_LIMITS: Limits = { files: 64, bytes: 1024 * 1024 };

/** Names in a folder, at most `most`. Closed before a file is read, so a concurrent writer never meets an open listing. */
export async function namesIn(folder: string, most: number): Promise<string[]> {
  const names: string[] = [];
  if (most <= 0) return names;
  for await (const entry of await opendir(folder)) {
    names.push(entry.name);
    if (names.length >= most) break;
  }
  return names;
}
/** A name the system could not give as text cannot be told to a tool. */
export const isText = (name: string): boolean => name.isWellFormed() && !name.includes('\ufffd');

/** Every file under a folder. Throws past the limits, at a link and at what cannot be read. */
export async function filesWithin(root: string, limits: Limits): Promise<Files> {
  const out: [string, Buffer][] = [];
  const pending = [''];
  const most = limits.files * 2;
  let seen = 0;
  let total = 0;
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    for (const name of await namesIn(join(root, folder), most + 1)) {
      seen += 1;
      const rel = folder === '' ? name : `${folder}/${name}`;
      const path = join(root, rel);
      const own = await lstat(path);
      if (seen > most || (await linked(path, own))) throw new Error('a link, or too many entries');
      if (own.isDirectory()) {
        pending.push(rel);
        continue;
      }
      if (!own.isFile() || out.length >= limits.files) throw new Error('not a plain file, or too many files');
      const bytes = await startOf(path, limits.bytes);
      total += bytes.length;
      if (total > limits.bytes) throw new Error('too large');
      out.push([rel, bytes]);
    }
  }
  return out.sort(([a], [b]) => byteOrder(a, b));
}

const LF = 10;
const CR = 13;
/** A text whose every line ends the Windows way, with plain line ends; anything else as it is. */
function plainLines(bytes: Uint8Array): Uint8Array {
  let at = bytes.indexOf(LF);
  if (at < 0 || bytes.includes(0)) return bytes;
  for (; at >= 0; at = bytes.indexOf(LF, at + 1)) if (bytes[at - 1] !== CR) return bytes;
  return Buffer.from(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
}

/**
 * The same form as the catalog's folder digest: every file as `path NUL length NUL bytes`, sorted by path. A text file whose
 * every line ends the Windows way counts with plain line ends, so a checkout that turns them all is still the skill that was
 * recorded. One such line among plain ones counts as it is: a single added carriage return can change what a script does.
 */
export function digest(files: Files): string {
  const hash = createHash('sha256');
  for (const [rel, whole] of files) {
    const bytes = plainLines(whole);
    hash.update(`${rel}\0${bytes.length}\0`).update(bytes);
  }
  return hash.digest('hex');
}

export const sameFiles = (a: Files, b: Files): boolean =>
  a.length === b.length && a.every(([rel, bytes], i) => rel === b[i]![0] && Buffer.compare(bytes, b[i]![1]) === 0);
