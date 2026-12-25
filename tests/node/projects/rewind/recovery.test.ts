// A restore cut at each of its steps, as the disk is then: what the next start makes of it.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { closeSync, ftruncateSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { type HeldFile, type ProtectedRoot, type SwapStage, openRoot, swapPaths } from '../../../../src/native/index.ts';
import { FILE_LIMIT, FOLDER_LIMIT, RETENTION } from '../../../../src/projects/rewind/budget.ts';
import type { RewindSavedConversation } from '../../../../src/shared/projects.ts';
import { CONVERSATION, Desk, json, message, newFolder } from './support.ts';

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
const kindOf = async (folder: string): Promise<ProtectedRoot> => {
  const root = await openRoot(folder);
  root.close();
  return Object.getPrototypeOf(root) as ProtectedRoot;
};
const kind = await kindOf(newFolder('kind'));
/** A record of the history without the wait until the disk has it, which only a power cut could tell from the real one. */
const quickly = async (root: ProtectedRoot, ...[name, , { bytes }]: Parameters<ProtectedRoot['replaceOwned']>): Promise<void> => writeFileSync(join(root.path, name), bytes);
/** The process ends once this step of the first swap, or of the file's, has its word in the journal. Answers what starts the next one. */
const endsAt = (t: TestContext, at: SwapStage, of?: string): (() => void) => {
  let ended = false;
  const { mutate } = kind;
  const mocks = [
    t.mock.method(kind, 'mutate', function (this: ProtectedRoot, ...[path, expected, desired, name, said]: Parameters<ProtectedRoot['mutate']>) {
      return ended ? Promise.reject(new Error('the process ended')) : mutate.call(this, path, expected, desired, name, async (stage: SwapStage, file: HeldFile) => {
        await said(stage, file);
        if (stage !== at || (of !== undefined && of !== path)) return;
        ended = true;
        throw new Error('the process ended');
      });
    }),
    ...(['replaceOwned', 'openRemovable', 'renameNew', 'removePreserved', 'finishSwap'] as const).map((name) => {
      const real = kind[name] as (...args: unknown[]) => Promise<unknown>;
      return t.mock.method(kind, name, function (this: ProtectedRoot, ...args: unknown[]) {
        return ended ? Promise.reject(new Error('the process ended')) : real.apply(this, args);
      } as never);
    }),
  ];
  return () => {
    for (const mock of mocks) mock.mock.restore();
    assert.ok(ended);
  };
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
          if (way === 'redo') assert.equal(now(), made, `${label}: the start goes on with it`);
          assert.deepEqual(leftovers(s), [], label);
          await s.history.acknowledge(result.id);
          assert.equal(s.history.recoveryFor(CONVERSATION), false);
        }
      }
    }
  }
});

/** Two files and two messages, gone back and written down as done. */
const wentBack = async (): Promise<{ s: Desk; id: string; whole: RewindSavedConversation }> => {
  const s = await Desk.start();
  s.git.names = ['a', 'b'];
  for (const name of s.git.names) s.write(name, `${name} before`);
  await s.capture('m1', 1);
  for (const name of s.git.names) s.write(name, `${name} after`);
  await s.seal(2);
  s.saved.messages.push(message('r1', { role: 'assistant', at: 2 }));
  const whole = structuredClone(s.saved);
  const { id } = await s.restore('m1', 'both', 3);
  await s.history.acknowledge(id);
  return { s, id, whole };
};
const files = (s: Desk): string[] => ['a', 'b'].map((name) => s.read(name));
const LATER = ['a after', 'b after'];

test('a redo that ended at any write is finished by the next start, files and messages', async (t) => {
  // Counted first, so that no write is left out.
  for (let at = 1, last = false; !last; at++) {
    const { s, id, whole } = await wentBack();
    const root = await openRoot(s.folder);
    const kind = Object.getPrototypeOf(root) as ProtectedRoot;
    root.close();
    let writes = 0;
    const names = ['replaceOwned', 'mutate', 'openRemovable', 'renameNew', 'removePreserved', 'privateCreate', 'removeOwned'] as const;
    const mocks = names.map((name) => {
      const real = kind[name] as (...args: unknown[]) => Promise<unknown>;
      return t.mock.method(kind, name, function (this: ProtectedRoot, ...args: unknown[]) {
        return ++writes >= at ? Promise.reject(new Error('the process ended')) : real.apply(this, args);
      } as never);
    });
    const cut = await s.redo(id, 4).catch(() => null);
    for (const mock of mocks) mock.mock.restore();
    last = writes < at;
    if (last) assert.ok(at > 10 && cut && !cut.partial);
    await s.reopen(5);
    // Before its first word reached the disk nothing had begun, and it is still offered as it was.
    if (s.history.recoveryFor(CONVERSATION)) await s.recover();
    else if (!last) assert.equal((await s.redo(id, 6)).partial, false, `write ${at}`);
    await s.history.acknowledge(id);
    assert.deepEqual([files(s), s.saved.messages, leftovers(s)], [LATER, whole.messages, []], `write ${at}`);
    assert.deepEqual(s.history.redos(s.conversation, 7), [], `write ${at}: nothing is left to give back`);
  }
});

test('a redo stays offered for the file it could not give back, also after a restart and another message', async () => {
  const { s, id, whole } = await wentBack();
  const root = await openRoot(s.folder);
  const held = await root.openRemovable('b');
  const first = await s.redo(id, 4);
  assert.deepEqual([first.restored, first.failed, first.partial, first.recovery], [['a'], ['b'], true, false]);
  await s.history.acknowledge(id);
  held.close();
  root.close();
  assert.deepEqual([files(s), s.saved.messages], [['a after', 'b before'], whole.messages]);
  await s.reopen(5);
  s.saved.messages.push(message('m2', { at: 5 }));
  const [offer] = s.history.redos(s.conversation, 6);
  assert.deepEqual([offer?.id, offer?.mode, offer?.recovery], [id, 'files', false]);
  const request = { conversationId: CONVERSATION, id, savedVersions: [] };
  const preview = await s.history.previewRedo(request, s.conversation, 6);
  assert.deepEqual([preview.files.map(({ path, conflict }) => [path, conflict]), preview.messages], [[['b', false]], 0]);
  const second = await s.redo(id, 6);
  assert.deepEqual([second.restored, second.partial], [['b'], false]);
  await s.history.acknowledge(id);
  assert.deepEqual([files(s), s.saved.messages.map((m) => m.id)], [LATER, ['m1', 'r1', 'm2']], 'what was said since stays');
  assert.deepEqual(s.history.redos(s.conversation, 7), []);
});

test('a redo stays offered for the file the person changed, until they choose it', async () => {
  const { s, id } = await wentBack();
  s.write('b', 'mine');
  assert.deepEqual((await s.redo(id, 4)).kept, ['b']);
  await s.history.acknowledge(id);
  assert.deepEqual(files(s), ['a after', 'mine']);
  assert.equal(s.history.redos(s.conversation, 5).length, 1);
  assert.deepEqual((await s.redo(id, 5)).kept, ['b'], 'asking again takes nothing by itself');
  await s.history.acknowledge(id);
  assert.deepEqual((await s.redo(id, 6, ['b'])).restored, ['b']);
  assert.deepEqual(files(s), LATER);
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

test('a file and a folder that change places lose nothing at any write the process ends at', { timeout: 240_000 }, async (t) => {
  const sides = { thing: ['thing'], folder: ['thing/deep/two', 'thing/one'] };
  // Several cases at once, each with its own count: they mostly wait for the disk.
  const cut = new AsyncLocalStorage<{ writes: number; readonly at: number }>();
  for (const name of ['mutate', 'openRemovable', 'renameNew', 'removePreserved', 'privateCreate', 'removeOwned', 'replaceOwned'] as const) {
    const real = kind[name] as (...args: unknown[]) => Promise<unknown>;
    t.mock.method(kind, name, function (this: ProtectedRoot, ...args: unknown[]) {
      const now = cut.getStore();
      if (now && ++now.writes >= now.at) return Promise.reject(new Error('the process ended'));
      return name === 'replaceOwned' ? quickly(this, ...(args as Parameters<ProtectedRoot['replaceOwned']>)) : real.apply(this, args);
    } as never);
  }
  /** Answers whether the process got to the end. */
  const one = async (had: readonly string[], has: readonly string[], step: 'restore' | 'redo', at: number): Promise<boolean> => {
    const s = await Desk.start();
    for (const name of had) s.write(name, `before ${name}`);
    s.git.names = [...had];
    await s.capture('m1', 1);
    rmSync(s.path('thing'), { recursive: true });
    for (const name of has) s.write(name, `after ${name}`);
    s.git.names = [...has];
    await s.seal(2);
    if (step === 'redo') await s.history.acknowledge((await s.restore('m1', 'both', 3)).id);
    const saved = structuredClone(s.saved);
    const [offered] = s.history.redos(s.conversation, 3);
    const count = { writes: 0, at };
    const done = await cut.run(count, () => (step === 'restore' ? s.restore('m1', 'both', 3) : s.redo(offered?.id ?? '', 4))).catch(() => null);
    const whole = count.writes < at;
    if (!whole) s.saved = saved;
    else assert.ok(at > 5 && done && !done.partial);
    await s.reopen(5);
    if (s.history.recoveryFor(CONVERSATION)) await s.recover();
    for (const journal of s.history.pending(CONVERSATION)) await s.history.acknowledge(journal.id);
    // Whatever was reached, undoing brings what the turn left, unless nothing had begun.
    for (const { id } of s.history.redos(s.conversation, 6)) {
      await s.redo(id, 6, [...had, ...has]);
      await s.history.acknowledge(id);
    }
    const there = readdirSync(s.folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;
    assert.deepEqual([has.map((name) => s.has(name) && s.read(name)), there], [has.map((name) => `after ${name}`), has.length], `${had[0]}, ${step}, write ${at}`);
    return whole;
  };
  for (const [had, has] of [[sides.thing, sides.folder], [sides.folder, sides.thing]] as const) {
    for (const step of ['restore', 'redo'] as const) {
      for (let at = 1, over = false; !over; at += 4) over = (await Promise.all([0, 1, 2, 3].map((more) => one(had, has, step, at + more)))).includes(true);
    }
  }
});

test('a file that took the name of a folder after the cut does not keep the restore open', async (t) => {
  for (const at of ['prepared', 'beforeInstall'] as const) {
    const s = await Desk.start();
    s.write('d/x', 'before');
    s.git.names = ['d/x'];
    await s.capture('m1', 1);
    s.write('d/x', 'after');
    await s.seal(2);
    const undo = endsAt(t, at);
    const saved = structuredClone(s.saved);
    await s.restore('m1', 'both', 3).catch(() => {});
    undo();
    s.saved = saved;
    rmSync(s.path('d'), { recursive: true });
    s.write('d', 'of the person');
    await s.reopen(4);
    assert.equal(s.history.recoveryFor(CONVERSATION), true);
    await s.recover();
    for (const journal of s.history.pending(CONVERSATION)) await s.history.acknowledge(journal.id);
    assert.equal(s.history.recoveryFor(CONVERSATION), false);
    assert.deepEqual([readdirSync(s.folder), s.read('d')], [['d'], 'of the person']);
  }
});

test('a file that a cut left under another name is put right however late its folder returns, by a start or by the next message', async (t) => {
  for (const by of ['start', 'message'] as const) {
    const s = await Desk.start();
    for (const name of ['one', 'two']) s.write(name, 'before');
    s.git.names = ['one', 'two'];
    await s.capture('m1', 1);
    for (const name of ['one', 'two']) s.write(name, 'after');
    await s.seal(2);
    const undo = endsAt(t, 'beforeInstall');
    await s.restore('m1', 'both', 3).catch(() => {});
    undo();
    assert.deepEqual([s.has('one'), leftovers(s).length > 0], [false, true]);
    const away = `${s.folder}-away`;
    s.history.close();
    renameSync(s.folder, away);
    await s.reopen(4);
    assert.equal(await s.history.lostFolder(CONVERSATION), true);
    await s.history.setApart(CONVERSATION);
    const late = 3 + 2 * RETENTION;
    if (by === 'start') {
      await s.reopen(late);
      renameSync(away, s.folder);
      await s.history.cleanupProject(s.folder);
    } else {
      renameSync(away, s.folder);
      s.git.names = ['one', 'two'];
      const point = await s.capture('m2', 5);
      assert.equal(point.coverage.saved, 2, 'the point has the file under its own name');
    }
    assert.deepEqual([s.read('one'), s.read('two'), leftovers(s)], ['after', 'after', []], by);
    // Put right, it goes like any other.
    await s.reopen(late + 1);
    assert.equal([...s.history.journals.values()].length, 0);
  }
});

test('a cut redo that is finished whole says nothing of a file that the restore had kept', async (t) => {
  const s = await Desk.start();
  for (const name of ['mine', 'file']) s.write(name, 'before');
  s.git.names = ['mine', 'file'];
  await s.capture('m1', 1);
  for (const name of ['mine', 'file']) s.write(name, 'after');
  await s.seal(2);
  s.write('mine', 'of the person');
  const { id, kept } = await s.restore('m1', 'both', 3);
  assert.deepEqual(kept, ['mine']);
  await s.history.acknowledge(id);
  const undo = endsAt(t, 'beforeInstall');
  await s.redo(id, 4).catch(() => {});
  undo();
  await s.reopen(5);
  assert.equal(s.history.recoveryFor(CONVERSATION), true);
  assert.equal(await s.recover(), false);
  assert.deepEqual([s.read('mine'), s.read('file')], ['of the person', 'after']);
});

test('a file that was back and then saved over, or held, before the restore ends stays offered to be undone', async (t) => {
  for (const how of ['saved', 'held', 'saved after a cut', 'made anew after a cut'] as const) {
    const s = await Desk.start();
    for (const name of ['a', 'b']) s.write(name, 'before');
    s.git.names = ['a', 'b'];
    await s.capture('m1', 1);
    for (const name of ['a', 'b']) s.write(name, 'after');
    await s.seal(2);
    const theirs = 'of the person';
    let id: string;
    if (how === 'saved' || how === 'held') {
      const { mutate, openFile } = kind;
      let held = false;
      const mocks = [
        t.mock.method(kind, 'mutate', async function (this: ProtectedRoot, ...asked: Parameters<ProtectedRoot['mutate']>) {
          await mutate.apply(this, asked);
          if (asked[0] !== 'b') return;
          if (how === 'saved') s.write('a', theirs);
          else held = true;
        }),
        t.mock.method(kind, 'openFile', function (this: ProtectedRoot, path: string) {
          return held && path === 'a' ? Promise.reject(Object.assign(new Error('held by another program'), { code: 'WouldBlock' })) : openFile.call(this, path);
        }),
      ];
      const result = await s.restore('m1', 'both', 3);
      for (const mock of mocks) mock.mock.restore();
      assert.deepEqual([result.restored, result.partial, result.recovery], [['a', 'b'], how === 'held', false]);
      ({ id } = result);
    } else {
      const undo = endsAt(t, how === 'saved after a cut' ? 'prepared' : 'beforeInstall', how === 'saved after a cut' ? 'b' : 'a');
      await s.restore('m1', 'both', 3).catch(() => {});
      undo();
      s.write('a', theirs);
      await s.reopen(4);
      assert.equal(await s.recover(), true);
      [{ id }] = s.history.pending(CONVERSATION) as [{ id: string }];
    }
    await s.history.acknowledge(id);
    const { files } = await s.history.previewRedo({ conversationId: CONVERSATION, id, savedVersions: [] }, s.conversation, 5);
    const now = s.read('a');
    assert.deepEqual(files.find(({ path }) => path === 'a'), { path: 'a', action: 'replace', conflict: how !== 'held', unavailable: false }, how);
    // It never goes back unasked over what the person wrote, and does when chosen.
    if (how !== 'held') {
      assert.deepEqual((await s.redo(id, 6)).kept, ['a']);
      assert.equal(s.read('a'), now);
      await s.history.acknowledge(id);
    }
    assert.deepEqual((await s.redo(id, 7, ['a'])).restored.includes('a'), true, how);
    assert.equal(s.read('a'), 'after');
  }
});

test('of a conversation that is gone, a version left aside goes only where the restore\'s own file is in its place', async (t) => {
  const texts = { 'made by the person': ['of the person', 'after'], nothing: ['after'], 'the restored file': ['before'] };
  for (const [there, expected] of Object.entries(texts)) {
    const s = await Desk.start();
    for (const name of ['a', 'b']) s.write(name, 'before');
    s.git.names = ['a', 'b'];
    await s.capture('m1', 1);
    for (const name of ['a', 'b']) s.write(name, 'after');
    await s.seal(2);
    const undo = endsAt(t, 'beforeInstall', 'a');
    await s.restore('m1', 'both', 3).catch(() => {});
    undo();
    if (there === 'made by the person') s.write('a', 'of the person');
    if (there === 'the restored file') s.write('a', 'before');
    await s.reopen(4);
    await s.history.setApart(CONVERSATION);
    s.git.names = readdirSync(s.folder);
    await s.capture('m2', 5);
    const late = 3 + 2 * RETENTION;
    await s.reopen(late);
    await s.capture('m3', late);
    const now = readdirSync(s.folder).filter((name) => name !== 'b').map((name) => s.read(name)).sort();
    assert.deepEqual(now, [...expected].sort(), there);
    if (there !== 'made by the person') {
      assert.deepEqual(readdirSync(s.folder), ['a', 'b'], there);
      continue;
    }
    // Once the name is free again it goes back to it.
    renameSync(s.path('a'), s.path('kept'));
    await s.capture('m4', late + 1);
    assert.deepEqual([readdirSync(s.folder), s.read('a'), s.read('kept')], [['a', 'b', 'kept'], 'after', 'of the person']);
  }
});

test('a cut restore that is finished after a month can still be undone for a month', async (t) => {
  const s = await Desk.start();
  for (const name of ['a', 'b']) s.write(name, 'before');
  s.git.names = ['a', 'b'];
  await s.capture('m1', 1);
  for (const name of ['a', 'b']) s.write(name, 'after');
  await s.seal(2);
  const undo = endsAt(t, 'prepared', 'b');
  await s.restore('m1', 'both', 3).catch(() => {});
  undo();
  const late = 3 + RETENTION + 1;
  await s.reopen(late);
  assert.equal(await s.recover(late), true);
  const [{ id }] = s.history.pending(CONVERSATION) as [{ id: string }];
  await s.history.acknowledge(id);
  const last = late + RETENTION - 1;
  await s.reopen(last);
  assert.deepEqual(s.history.redos(s.conversation, last).map((redo) => redo.id), [id]);
  // Nobody noted which file it became, so it has to be chosen.
  assert.equal((await s.redo(id, last, ['a'])).recovery, false);
  assert.deepEqual([s.read('a'), s.read('b')], ['after', 'after']);
});
