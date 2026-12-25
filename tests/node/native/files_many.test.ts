// Many files opened and read in one trip, against the same files asked for one at a time: the same answers, errors and bytes.
import assert from 'node:assert/strict';
import { closeSync, ftruncateSync, linkSync, mkdirSync, openSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { openRoot } from '../../../src/native/index.ts';
import type { ManyFiles, NativeFailure, ProtectedRoot } from '../../../src/native/types.ts';
import { atEnd, folder, windows } from './helpers.ts';

const KEEP = 256 * 1024;
const limits = { keep: KEEP, within: 60_000 };
async function rooted(t: TestContext): Promise<{ dir: string; root: ProtectedRoot; write: (name: string, bytes: string | Uint8Array) => void }> {
  const dir = realpathSync.native(folder(t));
  const root = await openRoot(dir);
  atEnd(t, () => { root.close(); });
  return { dir, root, write: (name, bytes) => { mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); writeFileSync(path.join(dir, name), bytes); } };
}
const failed = (error: unknown): unknown => {
  const { name, code, osCode, message } = error as NativeFailure & Error;
  assert.equal(name, 'NativeError', String(error));
  return { code, osCode, message };
};
const hex = (bytes: Uint8Array | null): string | null => (bytes ? Buffer.from(bytes).toString('hex') : null);
type Between = (name: string) => void;
/** Everything there is to know of each file, asked one at a time. */
async function alone(root: ProtectedRoot, names: readonly string[], between: Between): Promise<unknown[]> {
  const all: unknown[] = [];
  for (const name of names) {
    try {
      using file = (await root.openCaptured(name)).file;
      const { fingerprint, token, size } = await file.capture();
      const about = { fingerprint: hex(fingerprint), token: hex(token), size, protection: hex(await file.protection()), place: await file.resolvedPath() };
      between(name);
      const bytes = size > KEEP ? null : await file.readStable(fingerprint, size + 1).catch(failed);
      all.push({ ...about, bytes });
    } catch (error) {
      all.push(failed(error));
    }
  }
  return all;
}
async function together(root: ProtectedRoot, names: readonly string[], between: Between): Promise<unknown[]> {
  using many = await root.openMany(names, limits);
  names.forEach(between);
  const small = many.files.flatMap((file, at) => (file.found === 'open' && file.size <= KEEP ? [at] : []));
  const read = await many.read(small);
  return Promise.all(many.files.map(async (file, at) => {
    if (file.found === 'late') return 'late';
    if (file.found === 'failed') return failed(file.error);
    const one = read[small.indexOf(at)];
    return {
      fingerprint: hex(file.fingerprint), token: hex(file.token), size: file.size, protection: hex(file.protection), place: await file.resolvedPath(),
      bytes: !one ? null : 'bytes' in one ? one.bytes : failed(one.error),
    };
  }));
}

test('many files at once answer what each answers alone: links, second names, held, changed, long, large and missing ones', async (t) => {
  const { dir, root, write } = await rooted(t);
  const outside = folder(t);
  writeFileSync(path.join(outside, 'theirs'), 'not of this project');
  const names: string[] = [];
  const add = (name: string, bytes: string | Uint8Array): void => { write(name, bytes); names.push(name); };
  for (let i = 0; i < 300; i++) add(`src/part${i % 7}/file${i}.js`, Buffer.alloc(i * 13, `${i} `));
  add('empty', '');
  add('Ünïcödé 文件.txt', 'names');
  add('a file with a long name.txt', 'long');
  add('kept', Buffer.alloc(KEEP, 'k'));
  add('large', Buffer.alloc(KEEP + 1, 'l'));
  add(`${'a folder with a long name/'.repeat(12)}deep.txt`, 'deep');
  write('huge', '');
  const huge = openSync(path.join(dir, 'huge'), 'r+');
  ftruncateSync(huge, 64 * 1024 * 1024);
  closeSync(huge);
  symlinkSync(outside, path.join(dir, 'link'), 'junction');
  add('twice', 'twice');
  linkSync(path.join(dir, 'twice'), path.join(dir, 'again'));
  add('touched', 'its time changes between the look and the read');
  add('written', 'another program has it open to write');
  const writer = openSync(path.join(dir, 'written'), 'r+');
  atEnd(t, () => closeSync(writer));
  // Short names, where the volume still gives them, lead to the long one.
  names.push('huge', 'again', 'link/theirs', 'link', 'src', 'missing', 'missing/below', 'empty/below', '', '../outside', 'src/../empty', 'AFILEW~1.TXT', 'SRC/PART0/FILE0.JS', ...(windows ? ['empty:stream', 'C:/Windows/win.ini'] : []));

  let clock = 1_000_000;
  const between: Between = (name) => { if (name === 'touched') utimesSync(path.join(dir, name), clock, clock++); };
  const same = names.filter((name) => name !== 'touched');
  const [one, all] = [await alone(root, same, between), await together(root, same, between)];
  assert.equal(all.length, same.length);
  same.forEach((name, at) => assert.deepEqual(all[at], one[at], name));
  const of = (name: string): any => all[same.indexOf(name)];
  assert.deepEqual([of('src/part1/file295.js').bytes.length, of('kept').bytes.length, of('large').bytes, of('huge').size], [295 * 13, KEEP, null, 64 * 1024 * 1024]);
  assert.deepEqual(['again', 'link/theirs', 'missing', ''].map((name) => of(name).code), ['PermissionDenied', windows ? 'PermissionDenied' : of('link/theirs').code, 'NotFound', 'InvalidInput']);
  if (windows) assert.equal(of('written').osCode, 32, 'a file that is being written is not read');
  // Its fingerprint is another one each time, so only what is said of the change can be the same.
  for (const ask of [alone, together]) assert.equal(((await ask(root, ['touched'], between))[0] as { bytes: { code: string } }).bytes.code, 'WouldBlock');
});

test('a file is held open only while it may still be read, and never one that is large', { skip: windows ? false : 'only Windows refuses a writer' }, async (t) => {
  const { dir, root, write } = await rooted(t);
  const names = ['one', 'two', 'three', 'large'];
  for (const name of names) write(name, name === 'large' ? Buffer.alloc(KEEP + 1) : name);
  const free = (): string[] => names.filter((name) => { try { closeSync(openSync(path.join(dir, name), 'r+')); return true; } catch { return false; } });
  const many: ManyFiles = await root.openMany(names, limits);
  assert.deepEqual(free(), ['large']);
  many.keepOnly([0, 1]);
  assert.deepEqual(free(), ['three', 'large']);
  const read = await many.read([1, 2, 3, 9]);
  assert.deepEqual(read.map((one) => ('bytes' in one ? one.bytes.toString() : (one.error as NativeFailure).code)), ['two', 'InvalidInput', 'InvalidInput', 'InvalidInput']);
  assert.deepEqual(free(), ['two', 'three', 'large']);
  many.close();
  assert.deepEqual(free(), names);
  assert.deepEqual((await many.read([0])).map((one) => 'error' in one), [true], 'what was let go of is not opened again');
});

test('what has not begun when the time is over is not opened, and nothing asked for is an answer too', async (t) => {
  const { root, write } = await rooted(t);
  write('file', 'bytes');
  using late = await root.openMany(['file', 'missing'], { keep: KEEP, within: 0 });
  assert.deepEqual(late.files, [{ found: 'late' }, { found: 'late' }]);
  using none = await root.openMany([], limits);
  assert.deepEqual([none.files, await none.read([])], [[], []]);
  root.close();
  await assert.rejects(root.openMany(['file'], limits), { code: 'Closed' });
});
