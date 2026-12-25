import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { eventBus } from '../../src/lib/bus.ts';
import { systemClock, testClock } from '../../src/lib/clock.ts';
import { coalesced } from '../../src/lib/coalesce.ts';
import { appendBounded, type Disk, readJson, realDisk, replaceFile, replaceForeign, retryBusy, retryHeld } from '../../src/lib/files.ts';
import { newEpoch, newId, revision, validId } from '../../src/lib/ids.ts';
import { lineCutter, parseLine } from '../../src/lib/jsonl.ts';
import { keyedMutex } from '../../src/lib/mutex.ts';
import { boundedQueue, Lagged } from '../../src/lib/queue.ts';
import * as text from '../../src/lib/text.ts';
import { workers } from '../../src/lib/workers.ts';
import { settings } from '../../src/shared/codec/model.ts';
import { Fail } from '../../src/shared/failure.ts';
import { temporaryFolder } from './temp.ts';

const folder = temporaryFolder('lib');
const key = (k: string) => (e: unknown) => e instanceof Fail && e.key === k;
const broken = (code: string): Error => Object.assign(new Error(code), { code });

test('a replaced file is whole, and nothing is left beside it', async () => {
  const path = join(folder, 'settings.json');
  await replaceFile(realDisk, path, '{"a":1}');
  await replaceFile(realDisk, path, '{}');
  assert.equal(await readFile(path, 'utf8'), '{}');
  assert.deepEqual((await readdir(folder)).filter((n) => n.includes('.tmp')), []);
});

test('a full disk keeps the old file, says so and removes the half-written one', async () => {
  const removed: string[] = [];
  const full: Disk = { write: async () => { throw broken('ENOSPC'); }, rename: async () => assert.fail('it moved a file that was not written'), flush: async () => {}, remove: async (p) => { removed.push(p); } };
  await assert.rejects(replaceFile(full, 'x.json', '{}'), key('error.store.full'));
  assert.equal(removed.length, 1);
  assert.match(removed[0]!, /^x\.json\.[0-9a-f]{12}\.tmp$/);
});

test('a busy file is tried again on Windows alone, and at most nine times', async () => {
  let tries = 0;
  const waits: number[] = [];
  const wait = async (ms: number): Promise<void> => { waits.push(ms); };
  assert.equal(await retryBusy(async () => { if (++tries < 3) throw broken('EPERM'); return 'ok'; }, { windows: true, wait }), 'ok');
  assert.deepEqual(waits, [25, 50]);
  tries = 0;
  await assert.rejects(retryBusy(async () => { tries++; throw broken('EPERM'); }, { windows: true, wait }));
  assert.equal(tries, 9);
  tries = 0;
  await assert.rejects(retryBusy(async () => { tries++; throw broken('ENOENT'); }, { windows: true, wait }));
  await assert.rejects(retryBusy(async () => { tries++; throw broken('EPERM'); }, { windows: false, wait }));
  assert.equal(tries, 2);
});

test('a file another program holds is busy whatever code the native call gives, and only that is waited for when asked', async () => {
  // Counted: 32 is a file open elsewhere, 33 a part of it locked, 5 one that may never be read.
  const tries = async (work: typeof retryBusy | typeof retryHeld, osCode: number): Promise<number> => {
    let n = 0;
    const once = async (): Promise<string> => {
      if (++n < 3) throw Object.assign(new Error('held'), { code: osCode === 5 ? 'PermissionDenied' : 'Uncategorized', osCode });
      return 'ok';
    };
    await work(once, { windows: true, wait: async () => {} }).catch(() => {});
    return n;
  };
  assert.deepEqual([await tries(retryBusy, 32), await tries(retryBusy, 33), await tries(retryBusy, 5), await tries(retryBusy, 2)], [3, 3, 3, 1]);
  assert.deepEqual([await tries(retryHeld, 32), await tries(retryHeld, 33), await tries(retryHeld, 5)], [3, 3, 1]);
  let calls = 0;
  await retryHeld(async () => {
    if (++calls === 1) throw Object.assign(new Error('held'), { code: 'EBUSY' });
  }, { windows: true, wait: async () => {} });
  assert.equal(calls, 2);
});

test('a missing file is told apart from a damaged one', async () => {
  const path = join(folder, 'read.json');
  assert.equal(await readJson(path, settings), undefined);
  for (const bad of ['{', '\uFEFF{}', '[]', Buffer.from([0x22, 0xff, 0x22])]) {
    await writeFile(path, bad);
    await assert.rejects(readJson(path, settings), key('error.store.corrupt'));
  }
  await writeFile(path, '{"language":"pt"}');
  assert.deepEqual(await readJson(path, settings), { language: 'pt' });
});

test('a file outside Faber is replaced through a name nobody can guess', async () => {
  const path = join(folder, 'theme.json');
  await writeFile(`${path}.tmp`, 'mine');
  await replaceForeign(path, 'new');
  assert.equal(await readFile(path, 'utf8'), 'new');
  assert.equal(await readFile(`${path}.tmp`, 'utf8'), 'mine');
});

test('a log stops at its limit', async () => {
  const path = join(folder, 'log.jsonl');
  for (let i = 0; i < 5; i++) await appendBounded(path, 20, { i });
  assert.equal(await readFile(path, 'utf8'), '{"i":0}\n{"i":1}\n{"i":2}\n');
});

test('lines survive any cut of the bytes, and an endless one is dropped', () => {
  const bytes = Buffer.from('{"a":"é😀"}\r\nplain\nlast');
  for (let size = 1; size < 8; size++) {
    const cutter = lineCutter(100);
    const out: string[] = [];
    for (let at = 0; at < bytes.length; at += size) out.push(...cutter.push(bytes.subarray(at, at + size)));
    assert.deepEqual([...out, ...cutter.end()], ['{"a":"é😀"}', 'plain', 'last']);
  }
  // Letters that Node's readline takes for a line's end, and JSON does not.
  assert.deepEqual(lineCutter(100).push(Buffer.from('a\u2028b\u2029c\u0085d\n')), ['a\u2028b\u2029c\u0085d']);
  let long = 0;
  const cutter = lineCutter(4, () => long++);
  assert.deepEqual(cutter.push(Buffer.from('123')), []);
  assert.deepEqual(cutter.push(Buffer.from('456789\nok\n')), ['ok']);
  assert.equal(long, 1);
  assert.equal(parseLine('not json'), undefined);
});

test('text is cut and trimmed as Rust did', () => {
  assert.equal(text.trim('\u0085 a\uFEFF \n'), 'a\uFEFF');
  assert.equal(text.trimEnd(`${' '.repeat(50_000)}a`).length, 50_001);
  assert.deepEqual(text.words('  a\u00A0b\n c '), ['a', 'b', 'c']);
  assert.deepEqual(text.lines('a\r\nb\n\nc'), ['a', 'b', '', 'c']);
  assert.deepEqual(text.lines('a\n'), ['a']);
  assert.deepEqual(text.lines(''), []);
  assert.equal(text.charCount('a😀é'), 3);
  assert.equal(text.takeChars('a😀é', 2), 'a😀');
  assert.equal(text.lastChars('a😀é', 2), '😀é');
  assert.equal(text.cutBytes('aé😀b', 6), 'aé');
  assert.equal(text.cutBytes('aé😀b', 7), 'aé😀');
  assert.equal(text.lastBytes('aé😀b', 4), 'b');
  assert.equal(text.lastBytes('aé😀b', 5), '😀b');
  assert.equal(text.cutUnits('a😀', 2), 'a');
  assert.equal(text.asciiLower('ÀBC'), 'Àbc');
  assert.ok(text.isAlphanumeric('é') && text.isAlphanumeric('½') && !text.isAlphanumeric('_'));
});

test('ids are safe in a file name', () => {
  assert.ok(validId(newId()));
  assert.match(newEpoch(), /^[0-9a-f]{64}$/);
  for (const bad of ['', '../x', 'a.b', 'a\n', 'é', 'a'.repeat(65)]) assert.equal(validId(bad), false, JSON.stringify(bad));
  assert.equal(revision(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

test('work on one key waits its turn, also after a failure; another key does not wait', async () => {
  const mutex = keyedMutex();
  const seen: string[] = [];
  let release = (): void => {};
  const first = mutex.run('a', async () => { await new Promise<void>((go) => (release = go)); seen.push('a1'); throw new Error('x'); });
  const second = mutex.run('a', () => { seen.push('a2'); });
  await mutex.run('b', () => { seen.push('b'); });
  assert.deepEqual(seen, ['b']);
  release();
  await assert.rejects(first);
  await second;
  assert.deepEqual(seen, ['b', 'a1', 'a2']);
  await new Promise(setImmediate);
  assert.equal(mutex.busy('a'), false);
});

test('marks that come together save once, and a mark during a save makes one more', async () => {
  const clock = testClock();
  const saved: string[] = [];
  const ends: (() => void)[] = [];
  const saves = coalesced(clock, 100, (k) => { saved.push(k); return new Promise((go) => ends.push(go)); }, () => assert.fail());
  saves.mark('c');
  saves.mark('c');
  clock.tick(99);
  await Promise.resolve();
  assert.deepEqual(saved, []);
  clock.tick(1);
  await new Promise(setImmediate);
  assert.deepEqual(saved, ['c']);
  saves.mark('c');
  const flushed = saves.flush('c');
  await new Promise(setImmediate);
  assert.equal(saved.length, 1, 'never two saves of one key at once');
  ends[0]!();
  await new Promise(setImmediate);
  assert.equal(saved.length, 2);
  ends[1]!();
  await flushed;
  assert.equal(saves.pending('c'), false);
});

test('however long a key is marked while its saves are slow, who asks waits for the running save and one more', async () => {
  for (const fails of [false, true]) {
    const clock = testClock();
    let written = 0;
    let now = 0;
    let end = (): void => {};
    let begun = 0;
    const running = { now: 0, most: 0 };
    const saves = coalesced(clock, 100, async () => {
      const taken = now;
      begun += 1;
      running.most = Math.max(running.most, (running.now += 1));
      await new Promise<void>((go) => (end = go));
      running.now -= 1;
      if (fails) throw new Fail('error.store.write');
      written = taken;
    }, () => {});
    // A reply that writes on: thirty waits run out while the first save is still at the disk.
    for (let n = 0; n < 30; n += 1) {
      now += 1;
      saves.mark('c');
      clock.tick(100);
      await new Promise(setImmediate);
    }
    now += 1;
    saves.mark('c');
    let answered = false;
    const mine = now;
    const asked = saves.flush('c').catch(() => {}).then(() => (answered = true));
    for (const save of [1, 2]) {
      assert.deepEqual([begun, answered], [save, false]);
      end();
      await new Promise(setImmediate);
      await new Promise(setImmediate);
    }
    assert.deepEqual([answered, begun, running.most], [true, 2, 1]);
    if (!fails) assert.equal(written, mine);
    assert.equal(saves.pending('c'), fails, 'a save that failed is still due');
    await asked;
  }
});

test('a mark that may wait never holds back one that may not, nor is held by it', async () => {
  const clock = testClock();
  let saved = 0;
  const saves = coalesced(clock, 100, async () => void (saved += 1), () => assert.fail());
  const after = async (ms: number): Promise<number> => {
    clock.tick(ms);
    await new Promise(setImmediate);
    return saved;
  };
  saves.mark('c', 2_000);
  assert.equal(await after(1_500), 0);
  // More of the same does not put it off.
  saves.mark('c', 2_000);
  assert.equal(await after(499), 0);
  assert.equal(await after(1), 1);
  saves.mark('c', 2_000);
  saves.mark('c');
  saves.mark('c', 2_000);
  assert.equal(await after(100), 2);
  assert.equal(await after(5_000), 2, 'one save took both');
});

test('a save that failed is tried again, and shutdown hears of it', async () => {
  let fails = true;
  const saves = coalesced(testClock(), 100, async () => { if (fails) throw new Fail('error.store.full'); }, () => {});
  saves.mark('c');
  await assert.rejects(saves.flushAll(), key('error.store.full'));
  assert.equal(saves.pending('c'), true);
  fails = false;
  await saves.flushAll();
  assert.equal(saves.pending('c'), false);
});

test('a slow reader is told how much it missed', async () => {
  const queue = boundedQueue<number>(2);
  for (const n of [1, 2, 3, 4]) queue.push(n);
  queue.close();
  const seen: unknown[] = [];
  for await (const item of queue) seen.push(item instanceof Lagged ? `missed ${item.missed}` : item);
  assert.deepEqual(seen, ['missed 2', 3, 4]);
});

test('a listener that throws does not stop the others', () => {
  const failed: string[] = [];
  const bus = eventBus<{ said: number }>((name) => failed.push(name));
  const seen: number[] = [];
  bus.on('said', () => { throw new Error('x'); });
  const stop = bus.on('said', (n) => seen.push(n));
  bus.say('said', 1);
  stop();
  bus.say('said', 2);
  assert.deepEqual([seen, failed], [[1], ['said', 'said']]);
});

test('a wait longer than Node’s timer does not fire at once', async () => {
  const cancel = systemClock.after(3_000_000_000, () => assert.fail('it fired'));
  await new Promise((go) => setTimeout(go, 20));
  cancel();
});

test('search and project startup run without loading specialist jobs', async (t) => {
  const entry = new URL('../../src/worker/entry.ts', import.meta.url);
  const source = `
    import { registerHooks } from 'node:module';
    registerHooks({ resolve(name, context, next) {
      if (name === './jobs.ts' && context.parentURL === '${entry.href}') throw new Error('specialist jobs');
      return next(name, context);
    } });
    await import('${entry.href}');`;
  const pool = workers(new URL(`data:text/javascript,${encodeURIComponent(source)}`));
  t.after(() => pool.close());
  const root = temporaryFolder('ready');
  assert.deepEqual(await pool.run('localAbout', []), {});
  assert.equal(await pool.run('wordsOf', root, 'missing'), undefined);
  assert.equal((await pool.run('searchNotes', root, [], {}, 'query')).total, 0);
  assert.deepEqual(await pool.run('rooms', root, [], {}), []);
  await pool.run('projectNotes', root, [], {});
  await assert.rejects(pool.run('stringify', {}), /specialist jobs/);
});

test('a failed send releases a lone worker and spares pending jobs', async (t) => {
  const { mock } = t.mock.method(Worker.prototype, 'terminate');
  const pool = workers();
  t.after(() => pool.close());
  const pending = pool.run('stringify', 1);
  await assert.rejects(pool.run('stringify', () => {}), { name: 'DataCloneError' });
  assert.equal(mock.callCount(), 0);
  assert.equal(await pending, '1');
  await assert.rejects(pool.run('stringify', () => {}), { name: 'DataCloneError' });
  assert.equal(mock.callCount(), 1);
  assert.equal(await pool.run('stringify', 2), '2');
});

test('heavy work runs in a worker, which fails alone', async () => {
  const pool = workers();
  const path = join(folder, 'hash');
  await writeFile(path, '');
  assert.equal(await pool.run('hashFile', path), revision(''));
  assert.equal(await pool.run('stringify', { a: [1] }), '{"a":[1]}');
  await assert.rejects(pool.run('hashFile', join(folder, 'none')), { code: 'ENOENT' });
  await pool.close();
});
