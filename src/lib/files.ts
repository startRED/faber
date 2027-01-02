// Files that must survive a crash, as the first engine wrote them: a neighbour written and flushed, then moved over the
// target. Every operation is asynchronous: nothing here blocks the engine's loop.
import { constants } from 'node:fs';
import { appendFile, type FileHandle, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { type Codec, DecodeError } from '../shared/codec/codec.ts';
import { decode, valueText } from '../shared/codec/json.ts';
import { Fail } from '../shared/failure.ts';
import { newEpoch } from './ids.ts';

/** Why a file could not be saved or read, as the key the screen translates. */
export type FaultKey = 'error.store.full' | 'error.store.write' | 'error.store.read' | 'error.store.corrupt';
export const codeOf = (error: unknown): string | undefined => {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  return typeof code === 'string' ? code : undefined;
};
/** Whether the names of a folder are those of a Python or of an environment of it: what is below them are packages, not the project's work. */
export const isPythonHome = (names: readonly string[]): boolean => names.includes('pyvenv.cfg') || (names.includes('python.exe') && names.includes('Lib'));
export const missing = (error: unknown): boolean => codeOf(error) === 'ENOENT' || codeOf(error) === 'NotFound';
/** The fault of a failed write or folder creation. */
export const writeFault = (error: unknown): Fail => new Fail(['ENOSPC', 'EDQUOT', 'StorageFull'].includes(codeOf(error) ?? '') ? 'error.store.full' : 'error.store.write');

/** What a file will hold: whole, or the pieces of it in their order. */
export type FileBytes = string | Uint8Array | readonly Uint8Array[];

/** The operations a safe replacement needs. Tests pass one that fails like a full disk. */
export interface Disk {
  /** Creates or truncates `path`, writes everything and flushes it to the disk. */
  write(path: string, bytes: FileBytes): Promise<void>;
  /** Moves `from` over `to`, replacing it. */
  rename(from: string, to: string): Promise<void>;
  /** Flushes a folder's entries after a rename. Windows cannot, and needs not: each file is flushed before its rename. */
  flush(folder: string): Promise<void>;
  /** Removes a file; one that is not there is fine. */
  remove(path: string): Promise<void>;
}

/** Pieces go to the disk through a buffer of this size, never joined: a long conversation is thousands of small ones. */
const CHUNK = 256 * 1024;
const writePieces = async (file: FileHandle, pieces: readonly Uint8Array[]): Promise<void> => {
  const chunk = Buffer.allocUnsafeSlow(Math.min(CHUNK, pieces.reduce((sum, piece) => sum + piece.length, 0)));
  let used = 0;
  for (const piece of pieces) {
    for (let at = 0; at < piece.length; ) {
      const some = piece.subarray(at, at + chunk.length - used);
      chunk.set(some, used);
      used += some.length;
      at += some.length;
      if (used < chunk.length) continue;
      await file.writeFile(chunk);
      used = 0;
    }
  }
  if (used) await file.writeFile(chunk.subarray(0, used));
};
const writeFlushed = async (path: string, flags: string | number, bytes: FileBytes): Promise<void> => {
  const file = await open(path, flags);
  try {
    await (typeof bytes === 'string' || bytes instanceof Uint8Array ? file.writeFile(bytes) : writePieces(file, bytes));
    await file.sync();
  } finally {
    await file.close();
  }
};
export const realDisk: Disk = {
  write: (path, bytes) => writeFlushed(path, 'w', bytes),
  rename,
  async flush(folder) {
    if (process.platform === 'win32') return;
    const handle = await open(folder, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  remove: (path) => rm(path, { force: true }),
};

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY', 'PermissionDenied', 'ResourceBusy']);
/** Another program has the file open: Windows' own number, which the native calls carry beside a code of theirs. */
const held = (e: unknown): boolean => codeOf(e) === 'EBUSY' || (typeof e === 'object' && e !== null && 'osCode' in e && (e.osCode === 32 || e.osCode === 33));
const busy = (e: unknown): boolean => BUSY.has(codeOf(e) ?? '') || held(e);
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
/**
 * Runs a file operation again while Windows reports the file busy: an antivirus or indexer may hold a file it has just seen
 * for a few milliseconds. Gives up after about 0.9 s with the last error, which is never hidden; 12 `waits` are about 2 s.
 * `retryHeld` waits only for a file another program has open, so that one nobody may read costs no wait.
 */
export const retryBusy = async <T>(work: () => Promise<T>, { windows = process.platform === 'win32', wait = sleep, when = busy, waits = 8 } = {}): Promise<T> => {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (e) {
      if (!windows || attempt >= waits || !when(e)) throw e;
      await wait(25 * (attempt + 1));
    }
  }
};

export const retryHeld = <T>(work: () => Promise<T>, options: Parameters<typeof retryBusy>[1] = {}): Promise<T> => retryBusy(work, { ...options, when: held });

/** A name beside `path` for what is to replace it, never the same twice: two programs that write one file do not share it. */
export const temporaryBeside = (path: string): string => `${path}.${newEpoch().slice(0, 12)}.tmp`;
/** One of those, left by a program that was cut. */
export const isTemporary = (name: string): boolean => /\.[0-9a-f]{12}\.tmp$/.test(name);

/**
 * Writes `bytes` beside `path` (`temporaryBeside`), flushes them and moves the result over it: a full disk or a crash halfway
 * leaves the file that was there. Two replacements of one path must not run at once: the caller holds its key
 * (`keyedMutex`). `patient` false does not wait for a busy rename. Throws `Fail` with a store key.
 */
export const replaceFile = async (disk: Disk, path: string, bytes: FileBytes, patient = true): Promise<void> => {
  const temporary = temporaryBeside(path);
  const move = (): Promise<void> => disk.rename(temporary, path);
  try {
    await disk.write(temporary, bytes);
    await (patient ? retryBusy(move) : move());
    await disk.flush(dirname(path));
  } catch (e) {
    await disk.remove(temporary).catch(() => {});
    throw writeFault(e);
  }
};

/**
 * Replaces a file in a folder that is not Faber's own (an export, a theme). The neighbour has a name nobody can guess and
 * must be new, so no link that waits there is ever written through. Throws the system's error.
 */
export const replaceForeign = async (path: string, bytes: string | Uint8Array): Promise<void> => {
  const temporary = join(dirname(path), `.faber-${newEpoch().slice(0, 12)}`);
  try {
    await writeFlushed(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, bytes);
    await rename(temporary, path);
  } catch (e) {
    // Its own file only: when the name was taken, what stands there is not ours.
    if (codeOf(e) !== 'EEXIST') await rm(temporary, { force: true }).catch(() => {});
    throw e;
  }
};

/** Text that must be real UTF-8, a byte order mark kept: serde refused both a broken byte and a mark. */
const strictText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/**
 * Reads a JSON file: undefined when it does not exist, `error.store.read` when it cannot be read and `error.store.corrupt`
 * when it is not what it should be. The caller decides what a damaged file means; nothing here replaces it by a default.
 */
export const readJson = async <T>(path: string, codec: Codec<T>): Promise<T | undefined> => {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (e) {
    if (missing(e)) return undefined;
    throw new Fail('error.store.read');
  }
  try {
    return decode(codec, strictText.decode(bytes));
  } catch (e) {
    if (e instanceof SyntaxError || e instanceof DecodeError || e instanceof TypeError) throw new Fail('error.store.corrupt', basename(path));
    throw e;
  }
};

/** Adds a line to a local log until it reaches `max` bytes. A log can never break a turn: a failed write is ignored. */
export const appendBounded = async (path: string, max: number, line: unknown): Promise<void> => {
  try {
    const size = await stat(path).then(
      (s) => s.size,
      () => 0,
    );
    if (size < max) await appendFile(path, `${valueText(line)}\n`);
  } catch {
    // Ignored on purpose.
  }
};
