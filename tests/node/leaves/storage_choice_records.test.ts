// What becomes of the saved choice of storage: a folder that left, a record that cannot be read, and who is asked at all.
import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openChoice, validate } from '../../../src/host/storage_choice.ts';
import { atStart, FOLDER, lastOutcome, type Mover } from '../../../src/host/storage_choice/storage_move.ts';
import { CHOICE_FILE } from '../../../src/store/storage.ts';
import { folder } from './support/chosen.ts';

const profile = () => {
  const { root, data, chosen } = folder('records');
  return { root, data, chosen, file: join(root, CHOICE_FILE) };
};
/** The disk answers this much free space, or fails when null. */
const space = (t: TestContext, bytes: number | null): void => {
  t.mock.method(fs.promises, 'statfs', (async () => {
    if (bytes === null) throw new Error('unknown');
    return { bavail: bytes, bsize: 1 };
  }) as never);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
};

test('a chosen folder that is gone, or a file now, falls back to the data folder and says so', async () => {
  const { root, data, file } = profile();
  const gone = join(root, 'gone');
  writeFileSync(file, JSON.stringify({ folder: gone, roots: [join(gone, 'Faber-storage')] }));
  const check = async (): Promise<void> => {
    const { folder: used, custom, notice } = (await openChoice(data, false)).status();
    assert.deepEqual([used, custom, notice], [data, true, 'reason.storage.default']);
  };
  await check();
  writeFileSync(gone, 'not a folder');
  await check();
});

for (const [bytes, asked] of [[9_999_999_999, true], [10_000_000_000, false], [null, false]] as const) {
  test(`a new person is asked where storage goes only below ten gigabytes that are known: ${bytes}`, async (t) => {
    const { root } = profile();
    space(t, bytes);
    assert.equal((await openChoice(join(root, 'New'), false)).status().ask, asked);
  });
}

test('only a new profile is asked about storage', async (t) => {
  const { root } = profile();
  space(t, 1);
  const data = join(root, 'Old');
  mkdirSync(data);
  assert.equal((await openChoice(data, false)).status().ask, true, 'an empty folder is still new');
  for (const name of ['settings.json', 'projects.json', 'startup.log']) {
    writeFileSync(join(data, name), '');
    assert.equal((await openChoice(data, false)).status().ask, false, name);
    rmSync(join(data, name));
  }
  mkdirSync(join(data, 'conversations'));
  assert.equal((await openChoice(data, false)).status().ask, false);
});

test('a record that cannot be read is kept as it is, and saving works again once it can be read', async () => {
  const { root, data, file } = profile();
  mkdirSync(file);
  const locked = await openChoice(data, false);
  assert.equal(locked.status().notice, 'reason.storage.unreadable');
  await assert.rejects(locked.save(null), { key: 'error.storage.unreadable' });
  assert.ok(existsSync(file));
  rmSync(file, { recursive: true });
  writeFileSync(file, '{ malformed');
  const corrupted = await openChoice(data, false);
  await assert.rejects(corrupted.save(null), { key: 'error.storage.unreadable' });
  assert.equal(readFileSync(file, 'utf8'), '{ malformed');
  const place = join(root, 'Faber-storage');
  writeFileSync(file, JSON.stringify({ folder: null, roots: [place] }));
  assert.equal((await corrupted.save(null)).folder, data);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).roots, [place]);
  writeFileSync(file, 'broken since the start');
  await assert.rejects(corrupted.save(null), { key: 'error.storage.unreadable' });
  assert.equal(readFileSync(file, 'utf8'), 'broken since the start');
});

test('a storage folder that holds only tools comes back from their location records, protected and not used for new items', async () => {
  const { root, data, file } = profile();
  const tools = join(root, 'tools-only', 'Faber-storage');
  const locations = join(data, 'tools', 'locations');
  mkdirSync(locations, { recursive: true });
  writeFileSync(join(locations, 'runtime.json'), JSON.stringify(join(tools, 'tools')));
  writeFileSync(join(locations, 'odd.json'), JSON.stringify(join(tools, 'other')));
  writeFileSync(file, 'malformed');
  const choice = await openChoice(data, false);
  assert.deepEqual(choice.configuration(), { fresh: null, roots: [tools] });
});

test('a folder inside a repository or inside another storage folder is refused, and nothing is made in it', async () => {
  const { root, data } = profile();
  const [repo, worktree, nested, plain] = ['project/inner', 'worktree', 'other/Faber-storage/copies/x', 'plain'].map((name) => join(root, name)) as [string, string, string, string];
  for (const made of [repo, worktree, nested, plain]) mkdirSync(made, { recursive: true });
  mkdirSync(join(dirname(repo), '.git'));
  writeFileSync(join(worktree, '.git'), 'gitdir: elsewhere');
  for (const refused of [dirname(repo), repo, worktree, nested]) {
    assert.equal(await validate(refused, data, [], true), undefined, refused);
    assert.ok(!existsSync(join(refused, 'Faber-storage')), refused);
  }
  assert.equal(await validate(plain, data, [], true), join(plain, 'Faber-storage'));
});

test('a move asked for one folder does nothing once another was chosen, and the request is used up', async () => {
  const { root, data, chosen } = profile();
  const choice = await openChoice(data, false);
  const elsewhere = join(root, 'Elsewhere');
  mkdirSync(elsewhere);
  const asked = (await choice.save(elsewhere)).folder;
  await choice.save(chosen);
  const moved: string[] = [];
  const mover = { recover: async () => undefined, run: async (_: string, target: string) => (moved.push(target), { moved: [], bytes: 0, left: [], stopped: null }) } as unknown as Mover;
  const request = join(data, FOLDER, 'request.json');
  mkdirSync(dirname(request), { recursive: true });
  writeFileSync(request, JSON.stringify({ target: asked }));
  (await atStart(data, choice, { storageMove: () => {} }, async () => ({ close: () => {} }), mover)).close();
  assert.deepEqual([moved, (await lastOutcome(data))?.stopped, existsSync(request)], [[], 'error.storage.moveTarget', false]);
});
