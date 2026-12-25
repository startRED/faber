import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { holdLater, holdWith, storageHold } from '../../../src/host/storage_choice/hold.ts';
import { temporaryFolder } from '../temp.ts';

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

test('one holder at a time, let go by close and by the death of its process', async () => {
  const file = join(temporaryFolder('lock'), 'start.lock');
  const first = await storageHold(file, 0);
  assert.ok(first);
  assert.equal(await storageHold(file, 0), undefined);
  first.close();
  (await storageHold(file, 0))!.close();
  const child = spawn(process.execPath, ['--input-type=module', '-e', `const { lockFile } = await import(${JSON.stringify(new URL('../../../src/native/index.ts', import.meta.url).href)}); await lockFile(${JSON.stringify(file)}); console.log('held'); setInterval(() => {}, 1000);`], { env: { SystemRoot: process.env['SystemRoot'] ?? '' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((said) => child.stdout.once('data', said));
  assert.equal(await storageHold(file, 0), undefined);
  const gone = new Promise((done) => child.once('exit', done));
  child.kill();
  await gone;
  const after = await storageHold(file, 2_000);
  assert.ok(after, 'a dead process holds nothing');
  after.close();
});

test('a start that found it held takes it once the other lets go, and never after it was closed', async () => {
  let free = false;
  const holding: string[] = [];
  const hold = holdWith(async () => {
    if (!free) return null;
    holding.push('taken');
    return { close: () => void holding.push('closed') };
  });
  const late = holdLater(hold, 'x', 5);
  await pause(30);
  assert.deepEqual(holding, []);
  free = true;
  await pause(40);
  assert.deepEqual(holding, ['taken']);
  late.close();
  assert.deepEqual(holding, ['taken', 'closed']);
  free = false;
  const never = holdLater(hold, 'x', 5);
  never.close();
  free = true;
  await pause(30);
  assert.deepEqual(holding, ['taken', 'closed']);
});
