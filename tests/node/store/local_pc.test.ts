import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  BUILD,
  engineFiles,
  fit,
  type InstallDeps,
  installEngine,
  ownEngine,
  pcFrom,
  SERVER,
} from '../../../src/store/local_models/pc.ts';

const engines = (data: string) => path.join(data, 'faber-trust', 'local-engine');
async function folder(run: (data: string) => Promise<void>): Promise<void> {
  const data = await mkdtemp(path.join(os.tmpdir(), 'pc-'));
  try {
    await run(data);
  } finally {
    await rm(data, { recursive: true, force: true });
  }
}
async function put(data: string, name: string, server = true): Promise<string> {
  const at = path.join(engines(data), name);
  await mkdir(at, { recursive: true });
  if (server) await writeFile(path.join(at, SERVER), '');
  return at;
}

test('a mixture of experts may wait in normal memory and another model may not', () => {
  const pc = { memory: 36_000, graphics: 8_151, cuda: true };
  assert.equal(fit(21_600, true, pc), 'good');
  assert.equal(fit(30_000, true, pc), 'tight');
  assert.equal(fit(40_000, true, pc), 'no');
  assert.equal(fit(5_000, false, pc), 'good');
  assert.equal(fit(9_000, false, pc), 'tight');
  assert.equal(fit(60_000, false, pc), 'no');
  assert.equal(fit(21_600, true, { memory: 32_000, graphics: 0, cuda: false }), 'tight');
});

test('the PC is its memory in whole MB and its best card', () => {
  const card = (nvidia: boolean, driver: number, totalMb: number) => ({ nvidia, driver, totalMb });
  assert.deepEqual(pcFrom(3 * 1024 * 1024 + 5, []), { memory: 3, graphics: 0, cuda: false });
  assert.deepEqual(pcFrom(0, [card(false, 60_000, 4_000), card(true, 58_000, 2_000)]), { memory: 0, graphics: 4_000, cuda: true });
  assert.equal(pcFrom(0, [card(true, 57_999, 1)]).cuda, false);
});

test('the files of the engine depend on the card, and only Windows x64 gets them', () => {
  const pc = { memory: 1, graphics: 1, cuda: true };
  const cuda = engineFiles('d', pc, 'win32', 'x64');
  assert.equal(cuda?.files.length, 2);
  assert.ok(cuda?.folder.endsWith(`b${BUILD}-cuda`));
  assert.equal(engineFiles('d', { ...pc, cuda: false }, 'win32', 'x64')?.files.length, 1);
  assert.equal(engineFiles('d', pc, 'linux', 'x64'), undefined);
  assert.equal(engineFiles('d', pc, 'win32', 'arm64'), undefined);
});

test('the newest engine Faber brought wins and an older one asks for the update', () =>
  folder(async (data) => {
    assert.equal(ownEngine(data), undefined);
    await put(data, 'b9999-cuda');
    await put(data, 'b99999-cuda', false);
    assert.equal(ownEngine(data)?.current, false);
    const now = await put(data, `b${BUILD}-cuda`);
    assert.deepEqual(ownEngine(data), { runner: { program: path.join(now, SERVER), libraries: [now] }, current: true });
  }));

test('an engine is whole or it is not there', () =>
  folder(async (data) => {
    // An "archive" here is a file whose name is the one file it unpacks to.
    const archive = async (name: string) => {
      const at = path.join(data, `${name}.zip`);
      await writeFile(at, 'x');
      return at;
    };
    const logged: string[] = [];
    const deps: InstallDeps = {
      extract: (zip, into) => writeFile(path.join(into, path.basename(zip, '.zip')), 'x'),
      wait: async () => {},
      log: (line) => logged.push(line),
    };
    const target = path.join(engines(data), 'b2-cuda');
    const older = await put(data, 'b1-cuda', false);
    await assert.rejects(installEngine([await archive('cudart.dll')], target, deps), { key: 'error.localModel.engineInstall' });
    assert.ok(!existsSync(target) && existsSync(older) && !existsSync(path.join(engines(data), '.staging')));
    const broken = { ...deps, extract: () => Promise.reject(new Error('bad zip')) };
    await assert.rejects(installEngine([await archive(SERVER)], target, broken), { key: 'error.localModel.engineInstall' });
    assert.equal(logged.length, 1);
    const archives = [await archive(SERVER), await archive('cudart.dll')];
    await installEngine(archives, target, deps);
    assert.ok(existsSync(path.join(target, SERVER)) && existsSync(path.join(target, 'cudart.dll')));
    assert.ok(!existsSync(archives[0] as string) && !existsSync(older));
  }));
