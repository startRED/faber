// A restore cut at each of its steps, as the disk is then: what the next start makes of it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, ftruncateSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { type HeldFile, type ProtectedRoot, type SwapStage, openRoot, swapPaths } from '../../../../src/native/index.ts';
import { FILE_LIMIT, FOLDER_LIMIT } from '../../../../src/projects/rewind/budget.ts';
import { CONVERSATION, Desk, json } from './support.ts';

const blob = (bytes: string): string => createHash('sha256').update(`blob ${bytes.length}\0${bytes}`).digest('hex');
const identityOf = async (s: Desk, name: string): Promise<number[]> => {
  const root = await openRoot(s.folder);
  const file = await root.openFile(name);
  const identity = [...(await file.identity())];
  file.close();
  root.close();
  return identity;
};
const start = async (): Promise<Desk> => {
  const s = await Desk.start();
  s.write('file', 'before');
  s.git.names = ['file'];
  await s.capture('m1', 1);
  s.write('file', 'after');
  await s.seal(2);
  return s;
};
const leftovers = (s: Desk): string[] => readdirSync(s.folder).filter((name) => name.startsWith('.faber-rewind-'));

test('a start after a cut at every step of a swap keeps each version, and undoing still works', async () => {
  const cuts: [stage: number, foreign?: string][] = [[0], [1], [2], [3], [4], [0, ''], [0, 'unexpected temporary bytes']];
  for (const [stage, foreign] of cuts) {
    const s = await start();
    const durable = structuredClone(s.saved);
    const { id } = await s.restore('m1', 'both', 3);
    const path = join(s.store, 'journals', `${id}.json`);
    const journal = json(path);
    const { prepared, displaced } = swapPaths('file', `.faber-rewind-${id}-0`);
    s.write('file', 'after');
    s.write(prepared, foreign ?? 'before');
    const [temporary, old] = [foreign === undefined ? await identityOf(s, prepared) : null, await identityOf(s, 'file')];
    if (stage >= 2) renameSync(s.path('file'), s.path(displaced));
    if (stage === 4) renameSync(s.path(prepared), s.path('file'));
    Object.assign(journal, { files_done: false, conversation_done: false });
    Object.assign(journal.operations[0], {
      applied: false, after_identity: null, temporary: { path: prepared, identity: temporary }, displaced: stage >= 1 ? { path: displaced, identity: old } : null, installing: stage >= 3,
    });
    writeFileSync(path, JSON.stringify(journal));
    s.saved = durable;
    await s.reopen(4);
    await s.recover();
    await s.recover();
    if (foreign) assert.ok(json(path).retained.some(([name, image]: [string, { oid: string }]) => name === prepared && image.oid === blob(foreign)), 'bytes nobody knows are saved before they go');
    assert.equal(s.read('file'), stage === 4 ? 'before' : 'after', `step ${stage}`);
    assert.deepEqual(leftovers(s), []);
    await s.history.acknowledge(id);
    await s.redo(id, 5, ['file']);
    assert.equal(s.read('file'), 'after', `undone after step ${stage}`);
  }
});

/** Lets the swap go on up to one step, then the process is gone: nothing more of it reaches the disk. */
const cutAt = async (t: TestContext, s: Desk, stage: SwapStage, after: boolean): Promise<void> => {
  const root = await openRoot(s.folder);
  const kind = Object.getPrototypeOf(root) as ProtectedRoot;
  root.close();
  const { mutate } = kind;
  let gone = false;
  const own = t.mock.method(kind, 'mutate', function (this: ProtectedRoot, path: string, expected: never, desired: never, temporary: string, journal: (step: SwapStage, file: HeldFile) => Promise<void>) {
    return mutate.call(this, path, expected, desired, temporary, async (step, file) => {
      if (step === stage && !after) gone = true;
      if (!gone) await journal(step, file);
      if (step === stage) gone = true;
      if (gone) throw new Error('the process ended');
    });
  });
  // Neither the journal nor the recovery of the ended process runs.
  const names = ['replaceOwned', 'openRemovable', 'renameNew', 'removePreserved'] as const;
  const others = names.map((name) => {
    const real = kind[name] as (...args: unknown[]) => Promise<unknown>;
    return t.mock.method(kind, name, function (this: ProtectedRoot, ...args: unknown[]) {
      return gone ? Promise.reject(new Error('the process ended')) : real.apply(this, args);
    } as never);
  });
  s.onEnd = () => [own, ...others].forEach((mock) => mock.mock.restore());
};
test('a process that ends before or after the word of any step loses no version, whatever the change', async (t) => {
  for (const change of ['replace', 'recreate', 'remove'] as const) {
    for (const way of ['restore', 'redo'] as const) {
      for (const stage of ['prepared', 'beforeDisplace', 'displaced', 'beforeInstall'] as const) {
        for (const after of [false, true]) {
          // Each case takes the disk half a second: the ways that differ least are proved once.
          if (change !== 'replace' && (after || way === 'redo')) continue;
          const s = await Desk.start();
          s.git.names = ['file'];
          if (change !== 'remove') s.write('file', 'before');
          await s.capture('m1', 1);
          if (change === 'recreate') rmSync(s.path('file'));
          else s.write('file', 'after');
          await s.seal(2);
          const now = (): string | null => (s.has('file') ? s.read('file') : null);
          const [old, made] = [change === 'remove' ? null : 'before', change === 'recreate' ? null : 'after'];
          let id = '';
          if (way === 'redo') {
            ({ id } = await s.restore('m1', 'files', 3));
            await s.history.acknowledge(id);
          }
          await cutAt(t, s, stage, after);
          const result = way === 'restore' ? await s.restore('m1', 'files', 4) : await s.redo(id, 4);
          s.onEnd();
          const label = `${change} ${way} ${stage} ${after ? 'after' : 'before'}`;
          // A change without this step was simply done.
          if (!result.recovery) {
            assert.equal(now(), way === 'restore' ? old : made, label);
            continue;
          }
          await s.reopen(5);
          assert.ok(s.history.recoveryFor(CONVERSATION), label);
          await s.recover();
          assert.ok([old, made].includes(now()), `${label}: ${now()}`);
          assert.deepEqual(leftovers(s), [], label);
          await s.history.acknowledge(result.id);
          assert.equal(s.history.recoveryFor(CONVERSATION), false);
        }
      }
    }
  }
});

test('a version somebody else put aside is saved before it goes back, or goes back unread when it is too large', async () => {
  for (const deleting of [false, true]) {
    for (const external of ['external version B', 'B'.repeat(FILE_LIMIT + 1)]) {
      const s = await start();
      const { id } = await s.restore('m1', 'files', 3);
      const path = join(s.store, 'journals', `${id}.json`);
      const journal = json(path);
      const { displaced } = swapPaths('file', `.faber-rewind-${id}-0`);
      const identity = await identityOf(s, 'file');
      rmSync(s.path('file'));
      s.write(displaced, external);
      Object.assign(journal, { files_done: false, conversation_done: false });
      Object.assign(journal.operations[0], { displaced: { path: displaced, identity }, installing: false, ...(deleting ? { after: null } : {}) });
      writeFileSync(path, JSON.stringify(journal));
      await s.reopen(4);
      await s.recover();
      assert.equal(s.read('file'), external);
      assert.deepEqual(leftovers(s), []);
      const recovered = json(path);
      assert.deepEqual([recovered.operations[0].before, recovered.operations[0].after], [journal.operations[0].before, journal.operations[0].after]);
      const large = external.length > FILE_LIMIT;
      if (large) assert.deepEqual([recovered.partial, recovered.retained], [true, journal.retained]);
      else assert.deepEqual([recovered.retained.length, recovered.retained.at(-1)[0]], [journal.retained.length + 1, displaced]);
      await s.history.acknowledge(id);
      assert.equal(s.history.recoveryFor(CONVERSATION), false);
      assert.equal((await s.history.previewRedo({ conversationId: CONVERSATION, id, savedVersions: [] }, s.conversation, 5)).coverage.incomplete, large);
    }
  }
});

test('a full history still gives a version that was put aside its name back', async () => {
  const s = await start();
  const { id } = await s.restore('m1', 'files', 3);
  const path = join(s.store, 'journals', `${id}.json`);
  const journal = json(path);
  const { displaced } = swapPaths('file', `.faber-rewind-${id}-0`);
  const identity = await identityOf(s, 'file');
  rmSync(s.path('file'));
  const external = 'B'.repeat(256 * 1024);
  s.write(displaced, external);
  Object.assign(journal, { files_done: false, conversation_done: false });
  Object.assign(journal.operations[0], { displaced: { path: displaced, identity }, installing: false });
  writeFileSync(path, JSON.stringify(journal));
  // Room for the journal itself is left, not for this version.
  const root = await openRoot(s.store);
  (await root.privateCreate('refs/heads/full-history')).close();
  root.close();
  const filler = openSync(join(s.store, 'refs/heads/full-history'), 'r+');
  ftruncateSync(filler, FOLDER_LIMIT - 192 * 1024);
  closeSync(filler);
  await s.reopen(4);
  await s.recover();
  await s.recover();
  assert.equal(s.read('file'), external);
  assert.deepEqual(leftovers(s), []);
  assert.deepEqual([json(path).partial, json(path).retained], [true, journal.retained]);
  await s.history.acknowledge(id);
  assert.equal(s.history.recoveryFor(CONVERSATION), false);
});

test('a restart finishes the messages of a restore whose files were done', async () => {
  const s = await start();
  const durable = structuredClone(s.saved);
  const { id } = await s.restore('m1', 'both', 3);
  s.saved = durable;
  await s.reopen(4);
  assert.ok(s.history.recoveryFor(CONVERSATION));
  await s.recover();
  assert.equal(s.saved.messages.length, 0);
  assert.equal(s.read('file'), 'before');
  await s.history.acknowledge(id);
  await s.redo(id, 5);
  assert.deepEqual([s.saved.messages[0]?.id, s.read('file')], ['m1', 'after']);
});

test('a restore waits for a folder that is away, and is finished when it returns', async () => {
  const s = await start();
  await s.restore('m1', 'both', 3);
  const held = `${s.folder}-held`;
  renameSync(s.folder, held);
  await s.reopen(4);
  await assert.rejects(s.recover());
  assert.ok(s.history.recoveryFor(CONVERSATION));
  renameSync(held, s.folder);
  await s.recover();
  assert.equal(s.read('file'), 'before');
});

test('a journal that cannot be written leaves the old one, and what only it names', { skip: process.platform !== 'win32' }, async () => {
  const s = await start();
  s.write('file', 'named only by the journal');
  const { id } = await s.restore('m1', 'files', 3, ['file']);
  const path = join(s.store, 'journals', `${id}.json`);
  const root = await openRoot(s.store);
  const lock = await root.openFile(`journals/${id}.json`);
  const durable = readFileSync(path);
  await assert.rejects(s.redo(id, 4));
  assert.ok(readFileSync(path).equals(durable));
  assert.equal(s.read('file'), 'before');
  lock.close();
  root.close();
  await s.reopen(5);
  await s.recover();
  await s.history.acknowledge(id);
  await s.redo(id, 6);
  assert.equal(s.read('file'), 'named only by the journal');
});

test('a file that changes between the look and the swap is kept', async (t) => {
  const s = await start();
  const root = await openRoot(s.folder);
  const kind = Object.getPrototypeOf(root) as ProtectedRoot;
  root.close();
  const { mutate } = kind;
  t.mock.method(kind, 'mutate', function (this: ProtectedRoot, ...args: Parameters<ProtectedRoot['mutate']>) {
    s.write('file', 'saved in the editor just now');
    return mutate.apply(this, args);
  });
  const result = await s.restore('m1', 'both', 3);
  assert.deepEqual([result.failed, result.restored, result.recovery], [['file'], [], false]);
  assert.equal(s.read('file'), 'saved in the editor just now');
  assert.deepEqual(leftovers(s), []);
});

test('a disk that fills up while a version is put back leaves the file as it was', async (t) => {
  const s = await start();
  const root = await openRoot(s.folder);
  const kind = Object.getPrototypeOf(root) as ProtectedRoot;
  root.close();
  t.mock.method(kind, 'mutate', async () => {
    throw Object.assign(new Error('no room'), { code: 'StorageFull' });
  });
  const result = await s.restore('m1', 'both', 3);
  assert.deepEqual([result.failed, result.partial, result.recovery], [['file'], true, false]);
  assert.equal(s.read('file'), 'after');
});
