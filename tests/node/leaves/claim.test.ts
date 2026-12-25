import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { startHost } from '../../../src/host/run.ts';
import { claimData, patience } from '../../../src/host/storage_choice/storage_move.ts';
import { claimFolder } from '../../../src/store/budget.ts';
import { folder } from './support/chosen.ts';

const only = { skip: process.platform !== 'win32' };

test('the data folder is this engine\'s before a move runs, and until it closes', only, async (t) => {
  const { root, data } = folder(t.name);
  mkdirSync(join(root, 'home'));
  Object.assign(process.env, { PATH: '', USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home'), HOME: join(root, 'home'), LOCALAPPDATA: join(root, 'home') });
  const second = (): Promise<string> => claimFolder(data).then(async (h) => (await h.close(), 'free'), () => 'taken');
  let during = '';
  const hold = async (): Promise<{ close(): void }> => {
    during ||= await second();
    return { close: () => {} };
  };
  const host = await startHost({ dataDir: data, test: true, version: '0.0.0', commit: 'c', installedDataDir: null }, { claude: { definitions: () => [], shorten: async () => undefined } }, { shell: (async () => false) as never, tell: () => {}, show: () => {}, storage: { hold } });
  const running = await second();
  await host.stop();
  assert.deepEqual([during, running, await second()], ['taken', 'taken', 'free']);
});

test('with a move pending the claim waits for the engine that is closing, and without one it does not', async (t) => {
  const { data } = folder(t.name);
  let tries = 0;
  const claim = async () => {
    if (++tries < 3) throw new Error('taken');
    return { close: async () => {} } as never;
  };
  await assert.rejects(claimData(data, undefined, claim, 2_000));
  // Tools left on a drive that is unplugged, which may be for months: nobody asked for a restart.
  mkdirSync(join(data, 'storage-move'), { recursive: true });
  writeFileSync(join(data, 'storage-move', 'leftovers.json'), '[]');
  tries = 0;
  await assert.rejects(claimData(data, undefined, claim, 2_000));
  assert.deepEqual([tries, await patience(data)], [1, 0]);
  writeFileSync(join(data, 'storage-move', 'request.json'), '{}');
  tries = 0;
  await claimData(data, undefined, claim, 2_000);
  assert.equal(tries, 3);
});

test('another Faber that is open is named, not a folder that cannot be written', only, async (t) => {
  const { root, data } = folder(t.name);
  mkdirSync(join(root, 'home'));
  Object.assign(process.env, { PATH: '', USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home'), HOME: join(root, 'home'), LOCALAPPDATA: join(root, 'home') });
  const theirs = await claimFolder(data);
  const start = startHost({ dataDir: data, test: true, version: '0.0.0', commit: 'c', installedDataDir: null }, { claude: { definitions: () => [], shorten: async () => undefined } }, { shell: (async () => false) as never, tell: () => {}, show: () => {}, storage: { hold: async () => undefined } });
  await assert.rejects(start, { key: 'error.store.otherFaber' });
  await theirs.close();
});
