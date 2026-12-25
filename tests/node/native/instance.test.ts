// The place Faber 2.0 looks for, against a program that starts as 2.0 does. Every name here is this run's own: the real one
// would reach a Faber installed on this PC.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { holdPlace, sharedWith2 } from '../../../src/desktop/older.ts';
import { holdInstance } from '../../../src/native/index.ts';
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
  await pause(200);
  assert.equal(fronts, 0);
  // Many at once are one.
  for (let i = 0; i < 20; i += 1) await tell('send 1543 20');
  await pause(200);
  assert.ok(fronts >= 1 && fronts <= 5, String(fronts));
  assert.equal(await tell('launch --autostart'), `handed ${process.pid}`);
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
  const place = { id: ID, front: () => {} };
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

test('a name Windows would cut or put elsewhere is refused', only, async () => {
  for (const id of ['', 'a\\b', 'a\0b', 'a'.repeat(201)]) await assert.rejects(holdInstance(id, () => {}), { code: 'InvalidInput' });
});

test('the place is taken for the folder a 2.0 would open, however it is written, and for no other', () => {
  const standard = 'C:\\Users\\ana\\AppData\\Roaming\\Faber';
  for (const same of [standard, 'c:/users/ANA/AppData/Roaming/Faber/', `${standard}\\x\\..`]) assert.ok(sharedWith2('win32', same, standard), same);
  for (const other of [`${standard}2`, `${standard}\\inside`, 'D:\\data']) assert.ok(!sharedWith2('win32', other, standard), other);
  assert.ok(!sharedWith2('linux', standard, standard));
});
