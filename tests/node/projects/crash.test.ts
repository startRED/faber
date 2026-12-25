// What a crash leaves behind, what a goal reads of it, and how a start finds that the last run did not end by itself.
import assert from 'node:assert/strict';
import fs, { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { clean, CRASHES, crashLine, endRun, installHook, recordCrash, since, startRun, takeUnclean } from '../../../src/projects/crash.ts';
import { temporaryFolder } from '../temp.ts';

const HOME = 'C:\\Users\\Someone';
const crash = { at: 1, version: 'v', commit: 'c', thread: 'main', message: 'boom', location: 'f.ts:1:1', home: '' };
const marker = (dir: string): string => join(dir, 'running.marker');
const kept = (dir: string): Record<string, unknown>[] => (existsSync(join(dir, CRASHES)) ? readFileSync(join(dir, CRASHES), 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>) : []);

test('a line has only the fields of a crash and nothing of the person', () => {
  const line = crashLine({ ...crash, at: 7, message: `cannot open ${HOME}\\Faber\\x\nsecond line: a prompt`, location: `${HOME}\\repo\\src\\a.ts:3:9`, home: HOME });
  assert.deepEqual(line, { at: 7, kind: 'panic', version: 'v', commit: 'c', thread: 'main', message: 'cannot open ', location: '~/repo/src/a.ts:3:9' });
  assert.equal(Array.from(crashLine({ ...crash, message: '😀'.repeat(900) }).message).length, 200, 'cut by characters, never in the middle of one');
  assert.equal(crashLine({ ...crash, message: `Unexpected token 'a', "a secret prompt" is not valid JSON` }).message, 'Unexpected token ');
});

test('a message ends before a quote of any kind and before a path, so no file of the person is named', () => {
  const said = (message: string): string => crashLine({ ...crash, message, home: HOME }).message;
  for (const [message, want] of [
    ["Cannot find module 'F:\\Client\\x'", 'Cannot find module '],
    ['no plan in \u201Cthe client\u201D', 'no plan in '],
    ['cannot open F:\\My Client\\the plan.txt now', 'cannot open '],
    ['cannot open \\\\server\\share\\plan.txt', 'cannot open '],
    ['cannot open /srv/My Client/plan.txt', 'cannot open '],
    ['cannot open Client/plan.txt', 'cannot open '],
    ['cannot import file:///F:/Client/a.ts', 'cannot import '],
    [`cannot open ${HOME}\\x`, 'cannot open '],
    ['x.map is not a function', 'x.map is not a function'],
  ] as const) assert.equal(said(message), want, message);
  assert.equal(said(`${'a '.repeat(97)}Client${'t'.repeat(20)}/plan.txt`), 'a '.repeat(97), 'the slash comes after the cut');
  assert.equal(said('b'.repeat(1_000_000)).length, 200);
});

test('the home folder is found in any case, slash and long form, and a bare root is left alone', () => {
  for (const [text, blind, want] of [
    ['open C:\\Users\\Someone\\x', false, 'open ~\\x'], ['open c:\\users\\SOMEONE\\x', true, 'open ~\\x'], ['open c:\\users\\SOMEONE\\x', false, 'open c:\\users\\SOMEONE\\x'],
    ['open C:/Users/Someone/x', false, 'open ~/x'], ['open \\\\?\\C:\\Users\\Someone\\x', false, 'open ~\\x'], ['open //?/c:/users/someone/x', true, 'open ~/x'],
  ] as const) assert.equal(clean(text, HOME, 200, blind), want, text);
  assert.equal(clean('open \\\\?\\C:\\Users\\Someone\\x', `\\\\?\\${HOME}`, 200, false), 'open ~\\x');
  for (const bare of ['/', '', 'C:', 'C:\\', '/a']) assert.equal(clean('a/b/c', bare, 200, true), 'a/b/c', bare);
});

test('a crash that ends the run is counted once, and one that could not be written leaves the marker', async () => {
  const dir = temporaryFolder('crash');
  assert.equal(await startRun(dir, '1.0.0', 'aaa', 5), false);
  recordCrash(dir, crashLine(crash), false);
  assert.ok(existsSync(marker(dir)), 'a crash the process survives is not the end of the run');
  recordCrash(dir, crashLine({ ...crash, at: 9 }), true);
  assert.ok(!existsSync(marker(dir)));
  assert.equal(await startRun(dir, '1.0.0', 'aaa', 10), false, 'the crash already left its line');
  assert.deepEqual(kept(dir).map((l) => l['kind']), ['panic', 'panic']);
  assert.deepEqual(await takeUnclean(dir), { at: 9, panic: true, panicOnly: true });
  const blocked = temporaryFolder('crash-blocked');
  await startRun(blocked, '1.0.0', 'aaa', 1);
  mkdirSync(join(blocked, CRASHES));
  recordCrash(blocked, crashLine(crash), true);
  assert.ok(existsSync(marker(blocked)), 'the next start still reports it');
  endRun(blocked);
});

test('a locked panic notice still lets the app start', async (t) => {
  const dir = temporaryFolder('locked-notice');
  writeFileSync(join(dir, 'panic.notice'), '9');
  t.mock.method(fs, 'rmSync', () => { throw new Error('locked'); });
  syncBuiltinESMExports();
  try {
    await startRun(dir, '1', 'abc', 10);
    assert.deepEqual(await takeUnclean(dir), { at: 9, panic: true, panicOnly: true });
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    endRun(dir);
  }
});

test('a start after an unclean end says so once, with the build that ended', async () => {
  const dir = temporaryFolder('crash');
  await startRun(dir, '1.0.0', 'aaa', 100);
  assert.equal(await startRun(dir, '1.0.1', 'bbb', 200), true);
  assert.deepEqual(kept(dir), [{ at: 200, kind: 'unclean-exit', version: '1.0.0', commit: 'aaa', started: 100 }]);
  assert.equal(readFileSync(join(dir, CRASHES), 'utf8'), '{"at":200,"commit":"aaa","kind":"unclean-exit","started":100,"version":"1.0.0"}\n', 'the names in the order of the first engine');
  assert.deepEqual(await takeUnclean(dir), { at: 200, started: 100, panic: false, panicOnly: false });
  assert.equal(await takeUnclean(dir), null, 'told once');
  endRun(dir);
  assert.ok(!existsSync(marker(dir)));
  assert.equal(await startRun(dir, '1.0.1', 'bbb', 300), false, 'a clean end leaves nothing to say');
  endRun(dir);
  // A marker no run of this process wrote, with a crash of that run before it.
  writeFileSync(marker(dir), '{"at":300,"version":"1.0.1","commit":"bbb"}');
  appendFileSync(join(dir, CRASHES), `${JSON.stringify(crashLine({ ...crash, at: 350 }))}\n`);
  assert.deepEqual(await takeUnclean(dir, 400), { at: 400, started: 300, panic: true, panicOnly: false });
  assert.ok(!existsSync(marker(dir)));
  assert.equal(await takeUnclean(dir), null);
  writeFileSync(marker(dir), 'torn');
  assert.deepEqual([(await takeUnclean(dir, 500))?.at, kept(dir).at(-1)?.['version']], [500, 'unknown'], 'a marker that cannot be read still counts');
});

test('only new whole lines are read, oldest first, each field cut and cleaned', async () => {
  const dir = temporaryFolder('crash');
  const path = join(dir, CRASHES);
  assert.deepEqual(await since(path, 0, 1000), [], 'no file has no lines');
  const hostile = { at: 900, kind: 'panic', version: 'v', commit: 'c', thread: 'main', message: 'boom\n```\n\u202Ego', location: 'a.ts:1:1', token: 'secret' };
  writeFileSync(path, [JSON.stringify(hostile), JSON.stringify({ at: 100, kind: 'panic' }), JSON.stringify({ at: 500, kind: 'panic', message: 7 }), 'torn {', '{"kind":"panic"}', JSON.stringify({ at: 1000 + 5 * 60_000 + 1 })].join('\n'));
  const none = { version: '', commit: '', thread: '', message: '', location: '' };
  assert.deepEqual(await since(path, 100, 1000), [{ ...none, at: 500, kind: 'panic' }, { at: 900, kind: 'panic', version: 'v', commit: 'c', thread: 'main', message: "boom '''  go", location: 'a.ts:1:1' }]);
  await assert.rejects(since(dir, 0, 1000), 'a folder in its place is an error');
});

test('a full file drops its oldest half and keeps the newest line, and a big one is read from its end', async () => {
  const dir = temporaryFolder('crash');
  const path = join(dir, CRASHES);
  const line = (at: number): string => `${JSON.stringify(crashLine({ ...crash, at, message: 'x'.repeat(100) }))}\n`;
  writeFileSync(path, Array.from({ length: 600 }, (_, i) => line(i + 1)).join(''));
  recordCrash(dir, crashLine({ ...crash, at: 601 }), false);
  const left = kept(dir);
  assert.ok(left.length < 350 && left.length > 200, String(left.length));
  assert.equal(left.at(-1)?.['at'], 601);
  writeFileSync(path, Array.from({ length: 3000 }, (_, i) => line(i + 1)).join(''));
  const seen = await since(path, 0, 10_000);
  assert.ok(seen.length > 1000 && seen.length < 3000);
  assert.equal(seen.at(-1)?.at, 3000);
});

test('the hook refuses a data folder behind a link', () => {
  const dir = temporaryFolder('crash');
  mkdirSync(join(dir, 'real'));
  symlinkSync(join(dir, 'real'), join(dir, 'link'), 'junction');
  assert.throws(() => installHook(join(dir, 'link'), 'v', 'c'));
  const before = process.listenerCount('uncaughtExceptionMonitor');
  const off = installHook(join(dir, 'real'), 'v', 'c');
  assert.equal(process.listenerCount('uncaughtExceptionMonitor'), before + 1);
  process.emit('uncaughtExceptionMonitor', Object.assign(new Error("ENOENT: no such file, open 'C:\\secret'"), { code: 'ENOENT', syscall: 'open' }), 'uncaughtException');
  off();
  assert.equal(process.listenerCount('uncaughtExceptionMonitor'), before);
  const [line] = kept(join(dir, 'real'));
  assert.deepEqual([line?.['message'], line?.['thread']], ['ENOENT: open', 'main']);
  assert.match(String(line?.['location']), /crash\.test\.ts:\d+:\d+$/);
});
