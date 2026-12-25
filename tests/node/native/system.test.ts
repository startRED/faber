import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';
import {
  addonPlaces, availableVramMb, cardUse, endPrograms, frontWindow, fullScreenInFront, graphicsCards, isRemoteDrive, loadAddon, notificationState,
  openBuildBudget, processes, threadPriority, userLanguage,
} from '../../../src/native/index.ts';
import { prebuiltFolder, sourceHash, staleness } from '../../../scripts/native-build.mjs';
import { folder, windows } from './helpers.ts';

const only = { skip: !windows };

test('the committed binary was built from these sources', only, () => {
  assert.equal(staleness(prebuiltFolder('win32-x64')), null);
});

test('the binary names no folder of the PC that built it', only, () => {
  const text = readFileSync(path.join(prebuiltFolder('win32-x64'), 'faber-native.node'), 'latin1');
  assert.deepEqual(text.match(/[A-Z]:[\\/][ -~]{0,120}\.rs/g) ?? [], []);
});

test('the binary is stale after a change that reaches it, and not after a new version number', (t) => {
  const copy = folder(t);
  const root = path.resolve(import.meta.dirname, '..', '..', '..');
  for (const file of ['Cargo.toml', '.cargo/config.toml', 'native/Cargo.toml', 'native/Cargo.lock', 'native/build.rs', 'native/src', 'winproc/Cargo.toml', 'winproc/src']) {
    cpSync(path.join(root, file), path.join(copy, file), { recursive: true });
  }
  const same = sourceHash();
  assert.equal(sourceHash(copy), same);
  const change = (file: string, from: string | RegExp, to: string): boolean => {
    const place = path.join(copy, file);
    const text = readFileSync(place, 'utf8');
    assert.notEqual(text.replace(from, to), text);
    writeFileSync(place, text.replace(from, to));
    const changed = sourceHash(copy) !== same;
    writeFileSync(place, text);
    return changed;
  };
  assert.equal(change('Cargo.toml', /^version = .*$/m, 'version = "9.9.9"'), false);
  assert.equal(change('Cargo.toml', /^edition = .*$/m, 'edition = "2027"'), true);
  for (const file of ['.cargo/config.toml', 'native/Cargo.lock', 'winproc/src/rewind/windows.rs', 'native/src/pty.rs']) assert.equal(change(file, '\n', '\n\n'), true, file);
});

test('a missing addon is one clear key, and the packaged place comes first', (t) => {
  assert.throws(() => loadAddon([path.join(folder(t), 'faber-native.node')]), { code: 'Missing', message: 'error.native.missing' });
  assert.equal(addonPlaces('R:/app/resources')[0], path.join('R:/app/resources', 'faber-native.node'));
});

test('what the PC says of itself', only, async (t) => {
  assert.match(userLanguage() ?? '', /^[a-z]{2,3}(-|$)/);
  assert.equal(isRemoteDrive('C'), false);
  assert.equal(isRemoteDrive(''), false);
  const own = (await processes()).find((one) => one.pid === process.pid);
  assert.ok(own && own.parent === process.ppid && own.privateBytes > 1 << 20 && own.cpu > 0);
  for (const card of await graphicsCards()) assert.ok(card.totalMb > 0 && typeof card.nvidia === 'boolean');
  const free = await availableVramMb();
  assert.ok(free === null || free >= 0);
  assert.equal(await cardUse(process.pid, 20), null);
  assert.equal(typeof fullScreenInFront(), 'boolean');
  assert.ok(notificationState() >= 1);
  const front = frontWindow(process.pid);
  assert.ok(front === null || front.own || front.monitor.right > front.monitor.left);
  assert.equal(await endPrograms([path.join(folder(t), 'nothing.exe')]), 0);
  const budget = openBuildBudget(`faber-native-test-${process.pid}`, 2);
  budget.close();
});

test('a worker thread goes to the background without taking the others along', only, async () => {
  const before = threadPriority();
  const module = new URL('../../../src/native/index.ts', import.meta.url).href;
  const worker = new Worker(`
    import(${JSON.stringify(module)}).then((native) => {
      const before = native.threadPriority();
      native.backgroundThread();
      require('node:worker_threads').parentPort.postMessage([before, native.threadPriority()]);
    });`, { eval: true });
  const [normal, background] = await new Promise<[number, number]>((resolve, reject) => { worker.once('message', resolve).once('error', reject); });
  assert.ok(background < normal, `${background} is below ${normal}`);
  assert.equal(threadPriority(), before);
  await worker.terminate();
});
