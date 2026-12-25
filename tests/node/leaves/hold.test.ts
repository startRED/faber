import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { storageHold } from '../../../src/host/storage_choice/hold.ts';
import { temporaryFolder } from '../temp.ts';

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
