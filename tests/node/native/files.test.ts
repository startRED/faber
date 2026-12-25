import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import {
  createCloned, lockFile, openCatalogFile, openMemoryDirectory, openPlainFile, openRegular, openRoot, privateDir, removeTree, removeTreeNow, renameNew, swapPaths, unlinked, writeUserOnly,
} from '../../../src/native/index.ts';
import type { ExpectedFile, ProtectedRoot, SwapStage } from '../../../src/native/types.ts';
import { atEnd, eventually, folder, node, pause, until, windows } from './helpers.ts';

const run = promisify(execFile);

async function rooted(t: TestContext): Promise<{ dir: string; root: ProtectedRoot }> {
  const dir = folder(t);
  const root = await openRoot(dir);
  atEnd(t, () => { root.close(); });
  return { dir, root };
}

async function now(root: ProtectedRoot, name: string): Promise<ExpectedFile & { protection: Buffer }> {
  const { file, fingerprint, size, protection } = await root.openCaptured(name);
  try { return { fingerprint, protection, bytes: await file.readStable(fingerprint, size + 1) }; } finally { file.close(); }
}

/** Who may use `file`, as Windows lists it: one entry per line. */
async function access(file: string): Promise<string[]> {
  const { stdout } = await run('icacls.exe', [file], { windowsHide: true });
  return stdout.replace(file, '').split(/\r?\n/).map((line) => line.trim()).filter((line) => /:\(/.test(line));
}

test('nothing under a protected root is reached through a link or a second name', async (t) => {
  const { dir, root } = await rooted(t);
  const outside = folder(t);
  writeFileSync(path.join(outside, 'secret'), 'secret');
  symlinkSync(outside, path.join(dir, 'link'), 'junction');
  mkdirSync(path.join(dir, 'sub'));
  writeFileSync(path.join(dir, 'sub', 'plain'), 'plain');
  writeFileSync(path.join(dir, 'twice'), 'twice');
  linkSync(path.join(dir, 'twice'), path.join(dir, 'again'));

  using plain = await root.openFile('sub/plain');
  assert.equal((await plain.read(0, 100)).toString(), 'plain');
  assert.equal(plain.singleName(), true);
  await assert.rejects(root.openFile('link/secret'), { code: windows ? 'PermissionDenied' : /./ });
  await assert.rejects(openPlainFile(dir, 'link/secret'));
  await assert.rejects(root.openFile('twice'), { code: 'PermissionDenied' });
  for (const bad of ['../secret', 'sub/../../secret', '', path.join(outside, 'secret'), ...(windows ? ['sub/plain:stream'] : [])]) {
    await assert.rejects(root.openFile(bad), { code: 'InvalidInput' }, bad);
  }
  await assert.rejects(root.openFile('missing'), { code: 'NotFound' });
  await assert.rejects(openRegular(path.join(dir, 'link')));

  using shared = await openCatalogFile(dir, 'twice');
  assert.equal((await shared.read(0, 100)).toString(), 'twice');
  assert.equal(shared.singleName(), false);
  assert.equal(await unlinked(path.join(dir, 'twice')), false);
  assert.equal(await unlinked(path.join(dir, 'sub', 'plain')), true);
});

test('a held file reads, writes and describes itself, and says so once closed', async (t) => {
  const { dir, root } = await rooted(t);
  assert.ok(await root.availableSpace() > 0);
  const file = await root.privateCreate('data');
  const bytes = Buffer.alloc((2 << 20) + 5, 'abc');
  await file.write(0, bytes);
  await file.write(3, Buffer.from('XYZ'));
  await file.sync();
  bytes.write('XYZ', 3);
  assert.ok((await file.read(0, 1 << 30)).equals(bytes));
  assert.equal((await file.read(bytes.length - 2, 100)).length, 2);
  assert.equal((await file.read(bytes.length + 10, 100)).length, 0);
  assert.ok(await file.allocated() >= bytes.length);
  assert.ok(Math.abs(await file.changedAtMs() - Date.now()) < 60_000);
  assert.equal(path.basename(await file.resolvedPath() ?? ''), 'data');
  const time = 1_700_000_000_123_456_700n;
  await file.setModified(time);
  const meta = await file.metadata();
  assert.deepEqual([meta.size, meta.modifiedNs, meta.readOnly], [bytes.length, time, false]);
  await file.setReadOnly(true);
  assert.equal((await file.metadata()).readOnly, true);
  await file.setReadOnly(false);
  await assert.rejects(root.privateCreate('data'), { code: 'AlreadyExists' });
  file.close();
  file.close();
  await assert.rejects(file.read(0, 1), { code: 'Closed' });

  const before = await now(root, 'data');
  assert.equal(before.bytes.length, bytes.length);
  writeFileSync(path.join(dir, 'data'), 'changed');
  using held = await root.openFile('data');
  await assert.rejects(held.readStable(before.fingerprint, 100), { code: 'WouldBlock' });
  const capture = await held.capture();
  assert.equal(capture.size, 7);
  assert.ok(!capture.fingerprint.equals(before.fingerprint as Buffer));
  if (capture.token) assert.ok(capture.token.length > capture.fingerprint.length);
});

test('private files and folders open to the signed-in user alone', { skip: !windows }, async (t) => {
  const { dir, root } = await rooted(t);
  await writeUserOnly(path.join(dir, 'secret'), Buffer.from('s'));
  await assert.rejects(writeUserOnly(path.join(dir, 'secret'), Buffer.from('s')), { code: 'AlreadyExists' });
  await privateDir(path.join(dir, 'private'));
  mkdirSync(path.join(dir, 'open'));
  // Tightening an existing folder needs full control of it, which a data drive's own list may not give.
  await run('icacls.exe', [path.join(dir, 'open'), '/grant', `${process.env.USERNAME ?? ''}:F`], { windowsHide: true });
  // What an elevated administrator makes belongs to the Administrators, and a folder of somebody else's is refused.
  await run('icacls.exe', [path.join(dir, 'open'), '/setowner', process.env.USERNAME ?? ''], { windowsHide: true });
  await privateDir(path.join(dir, 'open'));
  await root.privateWrite('private/file', Buffer.from('p'));
  const user = `${process.env.USERNAME ?? ''}:`.toLowerCase();
  await Promise.all(['secret', 'private', 'open', 'private/file'].map(async (name) => {
    const entries = await access(path.join(dir, ...name.split('/')));
    assert.equal(entries.length, 1, `${name}: ${entries.join(' | ')}`);
    assert.ok(entries[0]?.toLowerCase().includes(user) && entries[0].endsWith('(F)'), entries.join(' | '));
  }));
});

test('renaming never replaces, and a clone or a copy holds the same bytes', async (t) => {
  const { dir, root } = await rooted(t);
  const at = (name: string): string => path.join(dir, name);
  writeFileSync(at('a'), 'a');
  writeFileSync(at('b'), 'b');
  await assert.rejects(renameNew(at('a'), at('b')), { code: 'AlreadyExists' });
  await assert.rejects(root.renameNew('a', 'b'), { code: 'AlreadyExists' });
  await root.renameNew('a', 'c');
  await renameNew(at('c'), at('d'));
  assert.deepEqual(readdirSync(dir).sort(), ['b', 'd']);

  const input = await openRegular(at('d'));
  const { file, cloned } = await createCloned(input, at('copy'));
  if (!cloned) assert.equal(await input.copyTo(file, 100), 1);
  await assert.rejects(createCloned(input, at('b')), { code: 'AlreadyExists' });
  input.close();
  file.close();
  assert.equal(readFileSync(at('copy'), 'utf8'), 'a');
});

test('a swap waits for its journal at every step and leaves the displaced file beside it', { skip: !windows }, async (t) => {
  const { dir, root } = await rooted(t);
  writeFileSync(path.join(dir, 'file'), 'old');
  const expected = await now(root, 'file');
  const temporary = '.faber-rewind-test-0';
  const { prepared, displaced } = swapPaths('file', temporary);
  const steps: [SwapStage, string][] = [];
  await root.mutate('file', expected, { bytes: Buffer.from('new'), protection: expected.protection }, temporary, async (stage, file) => {
    // The journal is on disk before the step happens, so it needs the same thread pool the swap must not hold.
    await writeFile(path.join(dir, 'journal'), stage);
    steps.push([stage, readdirSync(dir).filter((name) => name !== 'journal').sort().join(' ')]);
    if (stage === 'displaced') assert.equal((await file.read(0, 10)).toString(), 'old');
  });
  assert.deepEqual(steps, [
    ['prepared', `${prepared} file`],
    ['beforeDisplace', `${prepared} file`],
    ['displaced', `${prepared} ${displaced}`],
    ['beforeInstall', `${prepared} ${displaced}`],
  ]);
  assert.equal(readFileSync(path.join(dir, 'file'), 'utf8'), 'new');
  assert.equal(readFileSync(path.join(dir, displaced), 'utf8'), 'old');
  const held = await root.openRemovable(displaced);
  assert.equal(await root.removePreserved(displaced, held), null);
  held.close();
  assert.equal(existsSync(path.join(dir, displaced)), false);
  assert.deepEqual(await root.recoverCleanupTree(), []);

  // What is there now is not what was expected any more.
  await assert.rejects(root.mutate('file', expected, null, temporary, () => {}), { code: 'WouldBlock' });
  assert.equal(readFileSync(path.join(dir, 'file'), 'utf8'), 'new');
  await assert.rejects(root.mutate('file', null, null, 'wrong-name', () => {}), { code: 'InvalidInput' });
});

test('a journal that fails stops the swap with its own error, before the file is touched', { skip: !windows }, async (t) => {
  const { dir, root } = await rooted(t);
  writeFileSync(path.join(dir, 'file'), 'old');
  const expected = await now(root, 'file');
  const broken = new Error('disk full');
  const stopped = root.mutate('file', expected, { bytes: Buffer.from('new'), protection: expected.protection }, '.faber-rewind-test-1', (stage) => {
    if (stage === 'beforeDisplace') throw broken;
  });
  await assert.rejects(stopped, (error) => error === broken);
  assert.deepEqual(readdirSync(dir), ['file']);
  assert.equal(readFileSync(path.join(dir, 'file'), 'utf8'), 'old');
});

test('more swaps at once than the thread pool has threads, each journaling through that pool', { skip: !windows }, async (t) => {
  const { dir, root } = await rooted(t);
  const { protection } = await (async () => { writeFileSync(path.join(dir, 'model'), ''); return now(root, 'model'); })();
  await Promise.all(Array.from({ length: 12 }, (_, i) => root.mutate(`made-${i}`, null, { bytes: Buffer.from(String(i)), protection }, `.faber-rewind-many-${i}`, async (stage) => {
    const file = await open(path.join(dir, `journal-${i}`), 'w');
    try { await file.writeFile(stage); await file.sync(); } finally { await file.close(); }
  })));
  for (let i = 0; i < 12; i++) assert.equal(readFileSync(path.join(dir, `made-${i}`), 'utf8'), String(i));
});

test('private history files are replaced only while they are as expected', async (t) => {
  const { dir, root } = await rooted(t);
  await root.privateWrite('state', Buffer.from('1'));
  const first = await now(root, 'state');
  await root.replaceOwned('state', first, { bytes: Buffer.from('2'), protection: first.protection });
  assert.equal(readFileSync(path.join(dir, 'state'), 'utf8'), '2');
  await assert.rejects(root.replaceOwned('state', first, { bytes: Buffer.from('3'), protection: first.protection }), { code: 'WouldBlock' });
  await root.removeOwned('state');
  assert.deepEqual(readdirSync(dir), []);
});

test('a memory folder replaces, publishes, discards and moves through held handles', { skip: !windows }, async (t) => {
  const dir = folder(t);
  using data = await openMemoryDirectory(path.join(dir, 'one', 'data'), { create: true });
  using parent = await openMemoryDirectory(dir, { relative: 'one' });
  assert.equal(await parent.resolvedPath(), path.join(`\\\\?\\${realpathSync.native(dir)}`, 'one'));
  const write = async (name: string, text: string): Promise<void> => {
    using file = await data.file(name, true);
    await file.write(0, Buffer.from(text));
    await file.sync();
  };
  const read = async (name: string): Promise<string> => {
    using file = await data.file(name, false);
    return (await file.read(0, 100)).toString();
  };
  await write('note', 'first');
  {
    using next = await data.file('next.tmp', true);
    await next.write(0, Buffer.from('second'));
    await assert.rejects(data.publish(next, 'note'), { code: 'AlreadyExists' });
    using guard = await data.replacementFile('note');
    assert.equal((await guard.read(0, 10)).toString(), 'first');
    await data.replace(next, 'note');
  }
  assert.equal(await read('note'), 'second');
  assert.deepEqual(await data.names(10), ['note']);
  await write('other', 'x');
  assert.deepEqual((await data.namesBounded(1)).incomplete, true);
  {
    using gone = await data.removalFile('other');
    await data.discard(gone);
  }
  assert.deepEqual(await data.names(10), ['note']);
  await assert.rejects(data.file('../note', false), { code: 'PermissionDenied' });

  using made = await data.createUnder('leaf');
  const identity = await made.identity();
  assert.match(identity, /^[0-9a-f]+-[0-9a-f]+-[0-9a-f]+$/);
  made.close();
  await assert.rejects(data.relocateDirectory('leaf', parent, 'moved', '0-0-0'), { code: 'PermissionDenied' });
  await data.relocateDirectory('leaf', parent, 'moved', identity);
  using moved = await parent.under('moved');
  assert.equal(await moved.identity(), identity);

  symlinkSync(folder(t), path.join(dir, 'link'), 'junction');
  await assert.rejects(openMemoryDirectory(path.join(dir, 'link', 'data'), { create: true }), (error: { code: string; refusal?: unknown }) => {
    assert.equal(error.code, 'PermissionDenied');
    assert.deepEqual(error.refusal, { why: 'link', path: path.join(dir, 'link') });
    return true;
  });
});

test('a held memory folder cannot be renamed away until it is closed', { skip: !windows }, async (t) => {
  const dir = folder(t);
  const held = await openMemoryDirectory(path.join(dir, 'held'), { create: true });
  await assert.rejects(renameNew(path.join(dir, 'held'), path.join(dir, 'away')));
  held.close();
  await renameNew(path.join(dir, 'held'), path.join(dir, 'away'));
  assert.ok(statSync(path.join(dir, 'away')).isDirectory());
});

// `mkdtemp`, `rm` and `chmodSync` keep a read-only leftover from failing the cleanup above on a crashed run.
test('a read-only file opened by its folder still says it is read-only', async (t) => {
  const made = await mkdtemp(path.join(folder(t), 'ro-'));
  const file = path.join(made, 'file');
  await writeFile(file, 'x');
  chmodSync(file, 0o444);
  {
    using held = await openPlainFile(made, 'file');
    assert.equal((await held.metadata()).readOnly, true);
  }
  chmodSync(file, 0o644);
  await rm(file);
});

test('a journal that fails late leaves the file under its aside name, for the recovery to put back', { skip: !windows }, async (t) => {
  for (const failing of ['displaced', 'beforeInstall'] as const) {
    const { dir, root } = await rooted(t);
    writeFileSync(path.join(dir, 'file'), 'old');
    const expected = await now(root, 'file');
    const temporary = '.faber-rewind-late-0';
    const { displaced } = swapPaths('file', temporary);
    const full = new Error('the journal disk is full');
    await assert.rejects(root.mutate('file', expected, { bytes: Buffer.from('new'), protection: expected.protection }, temporary, (stage) => {
      if (stage === failing) throw full;
    }), (error) => error === full, failing);
    assert.equal(existsSync(path.join(dir, 'file')), false, failing);
    assert.equal(readFileSync(path.join(dir, displaced), 'utf8'), 'old', failing);
    await root.renameNew(displaced, 'file');
    assert.equal(readFileSync(path.join(dir, 'file'), 'utf8'), 'old', failing);
  }
});

test('a swap whose worker ended lets the folder go', { skip: !windows }, async (t) => {
  const outer = folder(t);
  const dir = path.join(outer, 'project');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'file'), 'old');
  const worker = new Worker(`
    import(${JSON.stringify(new URL('../../../src/native/index.ts', import.meta.url).href)}).then(async ({ openRoot }) => {
      const root = await openRoot(${JSON.stringify(dir)});
      const { file, fingerprint, protection } = await root.openCaptured('file');
      file.close();
      const old = { fingerprint, bytes: Buffer.from('old') };
      root.mutate('file', old, { bytes: Buffer.from('new'), protection }, '.faber-rewind-worker-0', () => {});
      for (;;); // The swap's first question stays in the queue.
    });`, { eval: true });
  await eventually(() => readdirSync(dir).length === 2, 'the swap reaches its first step');
  await pause(50);
  await worker.terminate();
  await eventually(() => { try { renameSync(dir, path.join(outer, 'moved')); return true; } catch { return false; } }, 'the folder can be renamed');
  assert.equal(readFileSync(path.join(outer, 'moved', 'file'), 'utf8'), 'old');
});

test('a zero byte never cuts a name short', async (t) => {
  const dir = folder(t);
  const at = (name: string): string => path.join(dir, name);
  writeFileSync(at('a'), 'a');
  await assert.rejects(renameNew(at('a'), at('b\0x')), { code: 'InvalidInput' });
  await assert.rejects(renameNew(at('a\0x'), at('b')), { code: 'InvalidInput' });
  await assert.rejects(writeUserOnly(at('c\0x'), Buffer.from('c')), { code: 'InvalidInput' });
  assert.deepEqual(readdirSync(dir), ['a']);
});

// Exchanges each folder of the tree for a junction as soon as its removal began, when its files are listed and partly gone.
const exchanging = `
  const fs = require('node:fs'), path = require('node:path');
  const { workerData: { dir, away, outside, last }, parentPort } = require('node:worker_threads');
  parentPort.once('message', () => {
    const until = performance.now() + 500;
    let done = 0;
    for (const name of ['c0', 'c1', 'c2', 'c3']) {
      const at = path.join(dir, name);
      while (performance.now() < until && fs.existsSync(path.join(at, 'f0')) && fs.existsSync(path.join(at, last)));
      for (let tries = 0; tries < 200; tries++) {
        try {
          fs.renameSync(at, path.join(away, name));
          fs.symlinkSync(outside, at, 'junction');
          done++;
          break;
        } catch (error) { if (error.code === 'ENOENT') break; }
      }
    }
    parentPort.postMessage(done);
  });
  parentPort.postMessage('ready');`;

test('a tree is removed without going through a link that appears while it runs', { skip: !windows }, async (t) => {
  const outer = folder(t);
  const names = Array.from({ length: 200 }, (_, i) => `f${i}`);
  let exchanged = 0;
  for (let round = 0; round < 6; round++) {
    const [outside, dir, away] = ['outside', 'tree', 'away'].map((name) => path.join(outer, `${name}${round}`)) as [string, string, string];
    mkdirSync(away);
    // The same names on both sides: a name read in the tree must not be removed through the link.
    for (const place of [outside, ...['c0', 'c1', 'c2', 'c3'].map((name) => path.join(dir, name))]) {
      mkdirSync(place, { recursive: true });
      for (const name of names) writeFileSync(path.join(place, name), 'x');
    }
    const worker = new Worker(exchanging, { eval: true, workerData: { dir, away, outside, last: names.at(-1) } });
    const next = (): Promise<unknown> => new Promise((resolve, reject) => { worker.once('message', resolve).once('error', reject); });
    await next();
    const done = next();
    worker.postMessage('go');
    const keepRoot = round % 2 === 1;
    // The exchange may get in the way of the removal; what counts is what it never reaches.
    await removeTree(dir, { keepRoot }).catch(() => {});
    exchanged += Number(await done);
    await worker.terminate();
    assert.equal(readdirSync(outside).length, names.length, `round ${round}`);
    await removeTree(dir, { keepRoot }).catch((error: { code: string }) => { assert.equal(error.code, 'NotFound'); });
    assert.equal(readdirSync(outside).length, names.length, `round ${round}`);
    assert.equal(existsSync(dir) && readdirSync(dir).length > 0, false);
  }
  assert.ok(exchanged >= 6, `${exchanged} folders were exchanged`);
});

test('a tree goes whole, a link given as the tree goes alone, and inexact paths are refused', { skip: !windows }, async (t) => {
  const outer = folder(t);
  const outside = path.join(outer, 'outside');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'kept'), 'x');
  const link = path.join(outer, 'link');
  symlinkSync(outside, link, 'junction');
  await assert.rejects(removeTree(link, { keepRoot: true }), { code: 'NotADirectory' });
  await removeTree(link);
  assert.equal(existsSync(link), false);

  type Way = (dir: string, options: { keepRoot: boolean }) => Promise<void>;
  const now: Way = async (dir, options) => { removeTreeNow(dir, options); };
  for (const [way, keepRoot] of [[removeTree, true], [removeTree, false], [now, true], [now, false]] as const satisfies [Way, boolean][]) {
    const dir = path.join(outer, 'tree');
    mkdirSync(path.join(dir, 'a', 'b'), { recursive: true });
    writeFileSync(path.join(dir, 'a', 'b', 'read-only'), 'x');
    chmodSync(path.join(dir, 'a', 'b', 'read-only'), 0o444);
    writeFileSync(path.join(dir, 'file'), 'x');
    symlinkSync(outside, path.join(dir, 'a', 'link'), 'junction');
    symlinkSync(outside, path.join(dir, 'link'), 'junction');
    await way(dir, { keepRoot });
    assert.deepEqual(readdirSync(outer).sort(), keepRoot ? ['outside', 'tree'] : ['outside']);
    if (keepRoot) assert.deepEqual(readdirSync(dir), []);
  }
  await assert.rejects(removeTree(path.join(outer, 'nothing')), { code: 'NotFound' });
  assert.throws(() => { removeTreeNow(path.join(outer, 'nothing')); }, { code: 'NotFound' });
  assert.throws(() => { removeTreeNow(`${outside}.`); }, { code: 'InvalidInput' });
  await assert.rejects(removeTree(path.join(outside, 'kept')), { code: 'NotADirectory' });
  // Windows reads each of these as `outside`, or as a whole drive.
  for (const inexact of [`${outside}.`, `${outside} `, `${outer}\\x\\..\\outside`, 'outside', path.parse(outer).root, `${outside}\0x`]) {
    for (const keepRoot of [true, false]) await assert.rejects(removeTree(inexact, { keepRoot }), { code: 'InvalidInput' }, JSON.stringify(inexact));
  }
  assert.deepEqual(readdirSync(outside), ['kept']);
});

test('removeTreeNow does its work on a thread in background mode, before it returns', { skip: !windows }, async (t) => {
  const outer = folder(t);
  const trees = ['whole', 'kept'].map((name) => path.join(outer, name));
  for (const tree of trees) {
    mkdirSync(path.join(tree, 'a', 'b'), { recursive: true });
    writeFileSync(path.join(tree, 'a', 'b', 'file'), 'x');
  }
  const worker = new Worker(`
    const { parentPort, workerData: [whole, kept] } = require('node:worker_threads');
    const { existsSync, readdirSync } = require('node:fs');
    import(${JSON.stringify(new URL('../../../src/native/index.ts', import.meta.url).href)}).then((native) => {
      const normal = native.threadPriority();
      native.backgroundThread();
      const background = native.threadPriority();
      native.removeTreeNow(whole);
      native.removeTreeNow(kept, { keepRoot: true });
      let code;
      try { native.removeTreeNow(whole); } catch (error) { code = error.code; }
      parentPort.postMessage({ lower: background < normal, same: native.threadPriority() === background, whole: existsSync(whole), kept: readdirSync(kept), code });
    });`, { eval: true, workerData: trees });
  atEnd(t, async () => { await worker.terminate(); });
  const said = await new Promise((resolve, reject) => { worker.once('message', resolve).once('error', reject); });
  assert.deepEqual(said, { lower: true, same: true, whole: false, kept: [], code: 'NotFound' });
});

test('a locked file is held by one at a time, until it is closed or its process ends', async (t) => {
  const file = path.join(folder(t), 'start.lock');
  writeFileSync(file, 'kept');
  const holder = await node(t, `
    import(${JSON.stringify(new URL('../../../src/native/index.ts', import.meta.url).href)}).then(async ({ lockFile }) => {
      await lockFile(${JSON.stringify(file)});
      require('node:v8').setFlagsFromString('--expose-gc');
      for (let i = 0; i < 5; i++) { require('node:vm').runInNewContext('gc')(); await new Promise((r) => setTimeout(r, 10)); }
      console.log('held');
      setInterval(() => {}, 1000);
    });`);
  await until(holder.stdout, 'held');
  assert.equal(await lockFile(file), null);
  holder.kill();
  await holder.exited;
  let mine: Awaited<ReturnType<typeof lockFile>> = null;
  for (let i = 0; i < 100 && !mine; i++) { mine = await lockFile(file); if (!mine) await pause(20); }
  assert.ok(mine);
  assert.equal(await lockFile(file), null);
  mine.close();
  {
    using again = await lockFile(file);
    assert.ok(again);
  }
  assert.equal(readFileSync(file, 'utf8'), 'kept');
  await assert.rejects(lockFile(path.join(file, 'x')), { code: 'NotFound' });
});
