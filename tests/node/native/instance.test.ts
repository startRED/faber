// The place Faber 2.0 looks for, against a program that starts as 2.0 does. Every name here is this run's own: the real one
// would reach a Faber installed on this PC.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { holdPlace, olderGone, sharedWith2 } from '../../../src/desktop/older.ts';
import { folderHeld, holdInstance, programsNamed } from '../../../src/native/index.ts';
import type { Closable } from '../../../src/native/types.ts';
import { atEnd, eventually, garbageCollector, pause, windows } from './helpers.ts';

const only = { skip: !windows };
const ID = `io.github.startred.faber.test-${process.pid}`;

let tell: (order: string) => Promise<string>;
let end = (): void => {};
before(async () => {
  if (!windows) return;
  const powershell = path.join(process.env.SystemRoot ?? '', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const other = spawn(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'second_launch.ps1'), '-Id', ID],
    { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  end = () => { other.kill(); };
  const said = createInterface(other.stdout)[Symbol.asyncIterator]();
  const next = async (): Promise<string> => String((await said.next()).value);
  assert.equal(await next(), 'ready');
  tell = (order) => {
    other.stdin.write(`${order}\n`);
    return next();
  };
});
after(() => end());

test('a 2.0 opened over this Faber hands over and ends, and brings it forward', only, async (t) => {
  assert.equal(await tell('launch'), 'first', 'nobody has the place yet');
  let fronts = 0;
  const place = await holdInstance(ID, () => { fronts += 1; });
  atEnd(t, () => place?.close());
  assert.ok(place);
  assert.equal(await tell('launch'), `handed ${process.pid}`);
  await eventually(() => fronts === 1, 'Faber comes forward');
  // A path it was opened with is no more than a wish to see Faber.
  await pause(300);
  assert.equal(await tell('launch C:\\any\\file.txt'), `handed ${process.pid}`);
  await eventually(() => fronts === 2, 'Faber comes forward again');
  // A start with the system shows no window.
  await pause(300);
  assert.equal(await tell('launch --autostart'), `handed ${process.pid}`);
  await pause(200);
  assert.equal(fronts, 2);
  place.close();
  assert.equal(await tell('launch'), 'first', 'the place is free after closing');
});

test('no message closes the place, and none of the wrong kind or size is heard', only, async (t) => {
  let fronts = 0;
  const place = await holdInstance(ID, () => { fronts += 1; });
  atEnd(t, () => place?.close());
  for (const sent of ['send 7 20', 'send 1543 0', 'send 1543 131073', 'send 1543 8000000']) assert.equal(await tell(sent), 'True', sent);
  assert.equal(await tell('disturb'), 'True');
  assert.equal(await tell('rename'), 'True', 'it keeps the name 2.0 looks for');
  await pause(200);
  assert.equal(fronts, 0);
  // Many at once are one.
  for (let i = 0; i < 20; i += 1) await tell('send 1543 20');
  await pause(200);
  assert.ok(fronts >= 1 && fronts <= 5, String(fronts));
  assert.equal(await tell('launch --autostart'), `handed ${process.pid}`);
});

test('another program that changes what the window keeps does no harm', only, async (t) => {
  // In a process of its own: before, the next launch ended it (0xC000041D).
  const native = pathToFileURL(path.resolve('src/native/index.ts')).href;
  const holder = spawn(process.execPath, ['--input-type=module', '-e', `import { holdInstance } from ${JSON.stringify(native)};
    globalThis.place = await holdInstance(${JSON.stringify(ID)}, () => console.log('front')); console.log('held'); setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  atEnd(t, () => { holder.kill(); });
  const heard = createInterface(holder.stdout)[Symbol.asyncIterator]();
  assert.equal((await heard.next()).value, 'held');
  assert.equal(await tell('poke'), 'True');
  assert.equal(await tell('launch'), `handed ${holder.pid}`);
  assert.equal((await heard.next()).value, 'front');
  assert.equal(holder.exitCode, null);
  const gone = new Promise((done) => { holder.once('exit', done); });
  holder.kill();
  await gone;
});

test('the place stays when nobody keeps the answer', only, async (t) => {
  let place: WeakRef<Closable> | undefined;
  await (async () => { place = new WeakRef((await holdInstance(ID, () => {}))!); })();
  atEnd(t, () => place?.deref()?.close());
  await pause(10);
  garbageCollector()();
  await pause(50);
  assert.equal(await tell('launch --autostart'), `handed ${process.pid}`);
});

test('while a 2.0 has the place this Faber gets none, and gets it when 2.0 closes in time', only, async (t) => {
  assert.equal(await tell('take'), 'True');
  const place = { id: ID, front: () => {}, hears: Promise.resolve() };
  assert.equal(await holdPlace({ ...place, patienceMs: 0 }), null);
  // A refused one leaves no window behind, or a third start would hand over to nobody.
  assert.equal(await tell('launch'), 'opens beside it');
  const waiting = holdPlace({ ...place, patienceMs: 10_000 });
  await pause(150);
  assert.equal(await tell('leave'), 'True');
  const got = await waiting;
  atEnd(t, () => got?.close());
  assert.ok(got);
  assert.equal(await holdInstance(ID, () => {}), null, 'and nobody else does');
  assert.equal(await tell('launch --autostart'), `handed ${process.pid}`);
});

test('a start that hears nothing for longer than its patience still waits for a 2.0 that is closing', async () => {
  const ready = Promise.withResolvers<void>();
  let [asked, taken] = [0, true];
  // As Electron does: the first answer comes when Chromium is ready.
  const hold = async (): Promise<Closable | null> => {
    asked += 1;
    await ready.promise;
    return taken ? null : { close: () => {}, [Symbol.dispose]: () => {} };
  };
  const place = { id: ID, front: () => {}, hears: ready.promise, hold, patienceMs: 400 };
  const waiting = holdPlace(place);
  await pause(600);
  assert.equal(asked, 1);
  ready.resolve();
  await pause(50);
  taken = false;
  assert.ok(await waiting, 'the 2.0 closed after the first answer');
  assert.ok(asked > 1);
  taken = true;
  assert.equal(await holdPlace(place), null, 'and one that stays open is not waited for without end');
});

test('a 2.0 that gave its place back and is still saving is waited for, and told of', only, async (t) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'faber-older-'));
  atEnd(t, () => rmSync(dataDir, { recursive: true, force: true }));
  assert.equal(await folderHeld(dataDir), false);
  assert.equal(await folderHeld(path.join(dataDir, 'not there')), false);
  assert.equal(await tell(`hold ${dataDir}`), 'True');
  assert.equal(await folderHeld(dataDir), true);
  const exe = 'C:\\Apps\\Faber\\faber.exe';
  let programs = ['C:\\Old\\Faber\\faber.exe'];
  let [told, over] = [0, false];
  const wait = olderGone({ dataDir, exe, waiting: () => { told += 1; }, named: async () => programs, tellAfterMs: 200 }).then(() => { over = true; });
  await pause(600);
  assert.deepEqual([told, over], [1, false], 'said once, and still waiting');
  assert.equal(await tell('release'), 'True');
  await wait;
  // The folder alone is a terminal that stands in it; the programs alone, a 2.0 with other data.
  assert.equal(await tell(`hold ${dataDir}`), 'True');
  for (programs of [[], [exe.toUpperCase()], ['C:\\Old\\Faber\\bin\\faber.exe']]) await olderGone({ dataDir, exe, waiting: assert.fail, named: async () => programs });
  assert.equal(await tell('release'), 'True');
  programs = ['C:\\Old\\Faber\\faber.exe'];
  await olderGone({ dataDir, exe, waiting: assert.fail, named: async () => programs });
});

test('other programs of a name are told by their paths', only, async () => {
  assert.ok((await programsNamed('PowerShell.exe')).some((file) => /\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i.test(file)));
  assert.deepEqual(await programsNamed('faber-no-such-program.exe'), []);
});

test('a child tied to this process ends with it, even busy, and what the child started goes on', only, async (t) => {
  const native = pathToFileURL(path.resolve('src/native/index.ts')).href;
  // The parent starts the child, ties it and waits; the child starts its own and then never looks up again.
  const child = `const { spawn } = require('child_process'); const own = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { detached: true, stdio: 'ignore' }); process.stdout.write(own.pid + ' '); setTimeout(() => { for (;;); }, 300)`;
  const parent = spawn(process.execPath, ['--input-type=module', '-e', `import { spawn } from 'node:child_process'; import { endWithThis } from ${JSON.stringify(native)};
    const child = spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: ['ignore', 'pipe', 'ignore'], detached: true });
    await endWithThis(child.pid); child.stdout.on('data', (pid) => console.log(child.pid, String(pid)));`], { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  const [tied = 0, free = 0] = await new Promise<number[]>((resolve) => { parent.stdout.once('data', (text) => resolve(String(text).trim().split(/\s+/).map(Number))); });
  const lives = (pid: number) => { try { return process.kill(pid, 0); } catch { return false; } };
  atEnd(t, () => { for (const pid of [tied, free]) if (lives(pid)) process.kill(pid); });
  await pause(600);
  assert.ok(lives(tied) && lives(free));
  parent.kill();
  await eventually(() => !lives(tied), 'the child ends');
  assert.ok(lives(free));
});

test('a name Windows would cut or put elsewhere is refused', only, async () => {
  for (const id of ['', 'a\\b', 'a\0b', 'a'.repeat(201)]) await assert.rejects(holdInstance(id, () => {}), { code: 'InvalidInput' });
});

test('the place is taken for the folder a 2.0 would open, however it is written, and for no other', () => {
  const standard = 'C:\\Users\\ana\\AppData\\Roaming\\Faber';
  for (const same of [standard, 'c:/users/ANA/AppData/Roaming/Faber/', `${standard}\\x\\..`]) assert.ok(sharedWith2('win32', same, standard), same);
  for (const other of [`${standard}2`, `${standard}\\inside`, 'D:\\data']) assert.ok(!sharedWith2('win32', other, standard), other);
  assert.ok(!sharedWith2('linux', standard, standard));
});
