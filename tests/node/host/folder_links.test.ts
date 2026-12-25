import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { localFolder } from '../../../src/host/folder.ts';
import { temporaryFolder } from '../temp.ts';

test('a saved folder that is a link or a junction, or lies below one, is refused without following it', { skip: process.platform !== 'win32' }, async () => {
  const root = temporaryFolder('folder-link');
  const real = join(root, 'real');
  mkdirSync(join(real, 'deeper'), { recursive: true });
  const link = join(root, 'link');
  symlinkSync(real, link, 'junction');
  const local = () => false;
  await assert.rejects(localFolder(link, local), { key: 'error.folder.link' });
  await assert.rejects(localFolder(join(link, 'deeper'), local), { key: 'error.folder.link' });
  assert.equal(await localFolder(join(real, 'deeper'), local), join(real, 'deeper'));
});
