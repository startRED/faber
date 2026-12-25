// A list of recent folders that cannot be written says so and keeps the old file. Ported from `engine/tests/recents.rs`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { realDisk } from '../../../src/lib/files.ts';
import { projectsBench, refusal } from './support/projects.ts';

test('a failed write of the recent folders is reported, the old file stays as it was, and it saves once the disk lets it', async () => {
  let full = false;
  const b = await projectsBench({ disk: { ...realDisk, write: async (path, bytes) => (full && path.includes('recents.json') ? Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })) : realDisk.write(path, bytes)) } });
  const [one, two] = [b.folder('one'), b.folder('two')];
  await b.projects.openFolder(one);
  const file = join(b.data, 'recents.json');
  const before = readFileSync(file, 'utf8');
  full = true;
  assert.equal(await refusal(b.ask('save_environment', { name: 'Both', folders: [one, two] })), 'error.recents.saveFailed');
  assert.equal(await refusal(b.ask('forget_recent', { path: one })), 'error.recents.saveFailed');
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual((await b.ask('recents', {})).environments, []);
  full = false;
  await b.ask('save_environment', { name: 'Both', folders: [one, two] });
  assert.equal((await b.ask('recents', {})).environments.length, 1);
});
