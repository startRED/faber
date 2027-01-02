// Folders and Stores for the permission tests.
import { mkdirSync, mkdtempSync, readdirSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { realOr } from '../../../src/store/permissions/disk.ts';
import { connectStoreRoots, type StoreRoots } from '../../../src/store/permissions/ports.ts';

export const WINDOWS: boolean = process.platform === 'win32';
export const windows: { skip: boolean } = { skip: !WINDOWS };
/** Without the `\\?\` the checks add. */
export const plain = (at: string): string => at.replace('\\\\?\\', '');

/** Deletes a folder, and any link in it as a link: Node's own `rm` would empty what some links lead to. */
function clear(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory() && !entry.isSymbolicLink()) clear(at);
    else {
      try {
        unlinkSync(at);
      } catch {
        rmdirSync(at);
      }
    }
  }
  rmdirSync(dir);
}
/** A new folder, by its real name; it goes when the test ends. */
export function folder(t: TestContext): string {
  const dir = plain(realOr(mkdtempSync(path.join(process.env.FABER_TEST_TMP ?? tmpdir(), 'faber-may-'))));
  t.after(() => clear(dir));
  return dir;
}
export const make = (...parts: string[]): string => {
  const dir = path.join(...parts);
  mkdirSync(dir, { recursive: true });
  return dir;
};
export const put = (at: string, text = ''): string => {
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
  return at;
};
export const link = (to: string, at: string): void => symlinkSync(to, at, 'junction');
/** A name with half a character in it, which Windows keeps and Node reads as another: only its bytes reach it. */
export const halfName = (dir: string): Buffer => Buffer.concat([Buffer.from(`${dir}\\x`), Buffer.from([0xed, 0xa0, 0x80])]);

/** Tells the checks that these Stores are open, until the test ends. */
export function stores(t: TestContext, { profiles = [], external = [] }: { profiles?: string[]; external?: string[] } = {}): void {
  const roots: StoreRoots = {
    dataRoots: () => [...profiles, ...profiles.map(realOr), ...external],
    profileDataRoots: () => profiles,
    externalDataRoots: () => external,
  };
  const before = connectStoreRoots(roots);
  t.after(() => connectStoreRoots(before));
}

/** What `work` answers, and the longest it kept the main loop to itself, in milliseconds of this thread's own work. */
export async function held<T>(work: () => Promise<T>): Promise<{ answer: T; most: number }> {
  const used = (): number => {
    const { user, system } = process.threadCpuUsage();
    return (user + system) / 1000;
  };
  let [most, going, since] = [0, true, used()];
  const turns = (async () => {
    while (going) {
      // A look a millisecond, not at every turn, which would keep a core busy while the worker judges. What ran between two looks
      // counts as one piece, so no piece is ever measured shorter.
      await new Promise((done) => void setTimeout(done, 1));
      const now = used();
      [most, since] = [Math.max(most, now - since), now];
    }
  })();
  const answer = await work().finally(() => void (going = false));
  await turns;
  return { answer, most };
}
