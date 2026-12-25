import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdirSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { startHost } from '../../../src/host/run.ts';
import { folder } from './support/chosen.ts';

test('a new person short of space is asked where storage goes, though the start writes in the data folder', async () => {
  const { root } = folder('firstrun');
  const data = join(root, 'New');
  mkdirSync(join(root, 'home'));
  // No CLI of this PC is found or started, and nothing of the person's is read.
  Object.assign(process.env, { PATH: '', USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home'), HOME: join(root, 'home'), LOCALAPPDATA: join(root, 'home') });
  const real = fs.promises.statfs;
  fs.promises.statfs = (async () => ({ bavail: 1, bsize: 4096 })) as unknown as typeof real;
  syncBuiltinESMExports();
  try {
    const host = await startHost({ dataDir: data, test: false, version: '0.0.0', installedDataDir: null }, { claude: { definitions: () => [], shorten: async () => undefined, originalSkills: [] } }, { shell: (async () => false) as never, tell: () => {}, show: () => {} });
    const choice = (await host.dispatch({ kind: 'screen' }, 'storage_choice', {})) as { ask: boolean };
    await host.stop();
    assert.equal(choice.ask, true);
  } finally {
    fs.promises.statfs = real;
    syncBuiltinESMExports();
  }
});
