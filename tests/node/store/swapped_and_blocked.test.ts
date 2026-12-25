// What the store says of a folder somebody put a link over, and of one it cannot read.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { openMemoryDirectory } from '../../../src/native/index.ts';
import { Project, REFUSED } from '../../../src/store/project_memory/folder.ts';
import { measure } from '../../../src/store/storage.ts';
import { transcriptStore } from '../../../src/store/transcript.ts';
import { temporaryFolder } from '../temp.ts';

test('a journal folder replaced by a link is not followed: there may be more, and no revision is told', async () => {
  const base = temporaryFolder('journal-link');
  const [root, other] = [join(base, 'journal'), join(base, 'other')];
  mkdirSync(join(root, 'c2'), { recursive: true });
  mkdirSync(other);
  symlinkSync(other, join(root, 'c1'), 'junction');
  symlinkSync(other, join(root, 'c2', 'helper'), 'junction');
  const store = transcriptStore(root);
  assert.equal(await store.hasMore('c2'), true);
  for (const id of ['c1', 'c2']) assert.equal(await store.recoveryRevision(id), undefined, id);
});

test('a folder that cannot be read makes its kind unknown, and the others are still measured', async (t) => {
  const data = temporaryFolder('measure-blocked');
  mkdirSync(join(data, 'tools', 'blocked'), { recursive: true });
  writeFileSync(join(data, 'tools', 'blocked', 'file'), '12345678');
  writeFileSync(join(data, 'settings.json'), '123');
  const real = fs.readdir;
  t.mock.method(fs, 'readdir', (async (path: string, options: never) => {
    if (path.endsWith('blocked')) throw Object.assign(new Error('denied'), { code: 'EACCES' });
    return real(path, options);
  }) as never);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const { byKind, totalBytes } = await measure(data, () => undefined);
  assert.equal(byKind.tools, null);
  assert.equal(byKind.rest, 3);
  assert.equal(byKind.reports, 0);
  assert.equal(totalBytes, null);
});

test('a project opened by a short name is refused once the disk says its long name is a private place', async (t) => {
  const base = temporaryFolder('memory-short');
  // The volume of a test may keep no short names: the disk's answer for the held folder is stood in for.
  const [alias, long] = [join(base, 'MEMORY~1'), join(base, 'MEMORY-PROJECT-LONG-FOLDER')];
  mkdirSync(alias);
  mkdirSync(long);
  using held = await openMemoryDirectory(alias);
  t.mock.method(Object.getPrototypeOf(held) as typeof held, 'resolvedPath', async () => long);
  await assert.rejects(Project.open(alias, [long]), { key: REFUSED });
  await assert.rejects(Project.open(alias, [join(long, 'AGENTS.override.md'), long]), { key: REFUSED });
  (await Project.open(alias, [join(base, 'elsewhere')])).close();
});
