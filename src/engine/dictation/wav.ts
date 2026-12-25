// The short sound files the recogniser reads: written for the signed-in person alone and deleted as soon as it answered.
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { newId } from '../../lib/ids.ts';

export const RATE = 16_000;
export const BYTES_PER_SECOND = 32_000;

/** 16 kHz, one channel, 16-bit PCM. */
export function header(bytes: number): Uint8Array {
  const out = Buffer.alloc(44);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + bytes, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(RATE, 24);
  out.writeUInt32LE(BYTES_PER_SECOND, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(bytes, 40);
  return out;
}

export type WriteUserOnly = (path: string, bytes: Uint8Array) => Promise<void>;

/** The name of the clip and how to delete it. */
export async function writeClip(folder: string, pcm: Uint8Array, write: WriteUserOnly): Promise<{ readonly name: string; remove(): Promise<void> }> {
  const name = `${newId().replaceAll('-', '')}.wav`;
  const path = join(folder, name);
  await write(path, Buffer.concat([header(pcm.length), pcm]));
  return { name, remove: () => rm(path, { force: true }).catch(() => {}) };
}

/** Clips a stopped Faber left. */
export async function sweep(folder: string): Promise<void> {
  const found = await readdir(folder, { withFileTypes: true }).catch(() => []);
  await Promise.all(found.filter((e) => e.isFile() && e.name.endsWith('.wav')).map((e) => rm(join(folder, e.name), { force: true }).catch(() => {})));
}
