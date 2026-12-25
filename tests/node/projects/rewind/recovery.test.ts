// A restore cut at each of its steps, as the disk is then: what the next start makes of it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, ftruncateSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openRoot, swapPaths } from '../../../../src/native/index.ts';
import { FILE_LIMIT, FOLDER_LIMIT, RETENTION } from '../../../../src/projects/rewind/budget.ts';
import { LATER, during, endsAt, endsAtWrite, filesOf, leftovers, quickly, wentBack } from './cuts.ts';
import { CONVERSATION, Desk, json, key, message } from './support.ts';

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

test('a process that ends before or after the word of any step loses no version, whatever the change', () => during(quickly, async () => {
  const cases: (() => Promise<void>)[] = [];
  for (const change of ['replace', 'recreate', 'remove'] as const) {
    for (const way of ['restore', 'redo'] as const) {
      for (const stage of ['prepared', 'beforeDisplace', 'displaced', 'beforeInstall'] as const) {
        for (const after of [false, true]) {
          // Each case takes the disk half a second: the ways that differ least are proved once.
          if (change !== 'replace' && (after || way === 'redo')) continue;
          cases.push(async () => {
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
            const { done: result } = await endsAt(stage, () => (way === 'restore' ? s.restore('m1', 'files', 4) : s.redo(id, 4)), { before: !after });
            assert.ok(result);
            const label = `${change} ${way} ${stage} ${after ? 'after' : 'before'}`;
            // A change without this step was simply done.
            if (!result.recovery) {
              assert.equal(now(), way === 'restore' ? old : made, label);
              return;
            }
            await s.reopen(5);
            assert.ok(s.history.recoveryFor(CONVERSATION), label);
            await s.recover();
            assert.ok([old, made].includes(now()), `${label}: ${now()}`);
            if (way === 'redo') assert.equal(now(), made, `${label}: the start goes on with it`);
            assert.deepEqual(leftovers(s), [], label);
            await s.history.acknowledge(result.id);
            assert.equal(s.history.recoveryFor(CONVERSATION), false);
          });
        }
      }
    }
  }
  // They mostly wait for the disk.
  while (cases.length > 0) await Promise.all(cases.splice(0, 4).map((one) => one()));
}));

test('a redo stays offered for the file it could not give back, also after a restart and another message', async () => {
  const { s, id, whole } = await wentBack();
  const root = await openRoot(s.folder);
  const held = await root.openRemovable('b');
  const first = await s.redo(id, 4);
  assert.deepEqual([first.restored, first.failed, first.partial, first.recovery], [['a'], ['b'], true, false]);
  await s.history.acknowledge(id);
  held.close();
  root.close();
  assert.deepEqual([filesOf(s), s.saved.messages], [['a after', 'b before'], whole.messages]);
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
  assert.deepEqual([filesOf(s), s.saved.messages.map((m) => m.id)], [LATER, ['m1', 'r1', 'm2']], 'what was said since stays');
  assert.deepEqual(s.history.redos(s.conversation, 7), []);
});

test('the messages of a redo that Faber 2.0 closed without them can still be had, and only from the newest record', async () => {
  const { s, id, whole } = await wentBack();
  const cut = structuredClone(s.saved);
  assert.equal((await s.redo(id, 4)).partial, false);
  s.history.close();
  // 2.0 finds the files back and no word of it: it keeps the conversation as it is and closes the record.
  const path = join(s.store, 'journals', `${id}.json`);
  writeFileSync(path, JSON.stringify({ ...json(path), files_done: true, conversation_done: true }));
  s.saved = cut;
  await s.reopen(5);
  const [offer, ...others] = s.history.redos(s.conversation, 6);
  assert.deepEqual([offer?.id, offer?.mode, offer?.recovery, others], [id, 'both', false, []]);
  const preview = await s.history.previewRedo({ conversationId: CONVERSATION, id, savedVersions: [] }, s.conversation, 6);
  assert.deepEqual([preview.messages, preview.files], [2, []]);
  assert.deepEqual([(await s.redo(id, 6)).recovery, s.saved.messages, filesOf(s)], [false, whole.messages, LATER]);
  await s.history.acknowledge(id);
  assert.deepEqual(s.history.redos(s.conversation, 7), []);
  // Undone once more, the conversation is again as the first restore left it: the messages are those of the second.
  s.saved.messages.push(message('m2', { at: 7 }));
  const again = await s.restore('m1', 'both', 8);
  await s.history.acknowledge(again.id);
  assert.deepEqual(s.history.redos(s.conversation, 9).map((one) => one.id), [again.id]);
  await assert.rejects(s.redo(id, 9), key('unavailable'));
  await s.redo(again.id, 9);
  await s.history.acknowledge(again.id);
  assert.deepEqual([s.saved.messages.map((m) => m.id), s.history.redos(s.conversation, 10)], [['m1', 'r1', 'm2'], []]);
});

test('an old redo is not offered in the place of a newer restore, whatever the clock says or when nobody can read that one', async () => {
  const { s, id } = await wentBack();
  await s.redo(id, 4);
  await s.history.acknowledge(id);
  s.saved.messages.push(message('m2', { at: 5 }));
  // The clock was set back.
  const newer = await s.restore('m1', 'both', 2);
  await s.history.acknowledge(newer.id);
  assert.deepEqual(s.history.redos(s.conversation, 6).map((one) => one.id), [newer.id]);
  await assert.rejects(s.redo(id, 6), key('unavailable'));
  writeFileSync(join(s.store, 'journals', `${newer.id}.json`), '{"cut in ha');
  await s.reopen(7);
  assert.deepEqual(s.history.redos(s.conversation, 8), []);
  await s.history.putDamagedApart();
  assert.deepEqual(s.history.redos(s.conversation, 8), []);
});
test('an earlier restore to the same message does not hide the messages of a cut redo that only its record has', async () => {
  const { s, id } = await wentBack();
  s.saved.messages.push(message('m2', { at: 4 }));
  const second = await s.restore('m2', 'conversation', 5);
  await s.history.acknowledge(second.id);
  // A restore of only messages is kept beside the project's own history folder, and random names give their order.
  const path = readdirSync(join(s.data, 'rewind')).map((folder) => join(s.data, 'rewind', folder, 'journals', `${second.id}.json`)).find((one) => existsSync(one));
  assert.ok(path);
  // As Faber 2.0 closes a redo that was cut.
  writeFileSync(path, JSON.stringify({ ...json(path), redo: true, files_done: true, conversation_done: true }));
  await s.reopen(6);
  assert.deepEqual(s.history.redos(s.conversation, 7).map((one) => one.id), [second.id, id]);
  writeFileSync(path, JSON.stringify({ ...json(path), at: 2 }));
  await s.reopen(8);
  assert.deepEqual(s.history.redos(s.conversation, 9).map((one) => one.id), [id, second.id], 'the clock was set back');
});

test('two shorter rewinds never revive a completed redo', async () => {
  const s = await Desk.start();
  s.saved.messages.push(message('m1'), message('m2'));
  const first = await s.restore('m1', 'conversation', 8);
  await s.history.acknowledge(first.id);
  await s.redo(first.id, 9);
  await s.history.acknowledge(first.id);
  const second = await s.restore('m2', 'conversation', 4);
  await s.history.acknowledge(second.id);
  const last = await s.restore('m1', 'conversation', 5);
  await s.history.acknowledge(last.id);
  await s.reopen(6);
  assert.deepEqual(s.history.redos(s.conversation, 6).map((one) => one.id), [last.id]);
  await assert.rejects(s.redo(first.id, 6), key('unavailable'));
});

test('a cut redo survives an identical completed redo with a later clock', async () => {
  const { s, id } = await wentBack();
  await s.redo(id, 4);
  await s.history.acknowledge(id);
  const next = await s.restore('m1', 'conversation', 2);
  await s.history.acknowledge(next.id);
  const path = join(s.store, 'journals', `${next.id}.json`);
  writeFileSync(path, JSON.stringify({ ...json(path), redo: true }));
  await s.reopen(5);
  assert.deepEqual(s.history.redos(s.conversation, 5).map((one) => one.id), [next.id]);
});

test('retrying a file after another rewind leaves the messages alone', async () => {
  const { s, id } = await wentBack();
  s.write('b', 'mine');
  await s.redo(id, 4);
  await s.history.acknowledge(id);
  const next = await s.restore('m1', 'conversation', 5);
  await s.history.acknowledge(next.id);
  await s.reopen(6);
  assert.equal(s.history.redos(s.conversation, 6).find((one) => one.id === id)?.mode, 'files');
  assert.equal((await s.history.previewRedo({ conversationId: CONVERSATION, id, savedVersions: ['b'] }, s.conversation, 6)).messages, 0);
  await s.redo(id, 6, ['b']);
  assert.deepEqual(s.saved.messages, []);
});

test('a redo stays offered for the file the person changed, until they choose it', async () => {
  const { s, id } = await wentBack();
  s.write('b', 'mine');
  assert.deepEqual((await s.redo(id, 4)).kept, ['b']);
  await s.history.acknowledge(id);
  assert.deepEqual(filesOf(s), ['a after', 'mine']);
  assert.equal(s.history.redos(s.conversation, 5).length, 1);
  assert.deepEqual((await s.redo(id, 5)).kept, ['b'], 'asking again takes nothing by itself');
  await s.history.acknowledge(id);
  assert.deepEqual((await s.redo(id, 6, ['b'])).restored, ['b']);
  assert.deepEqual(filesOf(s), LATER);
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

test('messages that came after a restore whose end was not saved stay when it is finished', async () => {
  for (const mode of ['both', 'conversation', 'redo'] as const) {
    const s = await start();
    let durable = structuredClone(s.saved);
    const { id } = await s.restore('m1', mode === 'redo' ? 'both' : mode, 3);
    if (mode === 'redo') {
      await s.history.acknowledge(id);
      durable = structuredClone(s.saved);
      await s.redo(id, 4);
    }
    // A Faber that could not read the record let the conversation go on.
    s.saved = { ...durable, messages: [...durable.messages, message('new', { at: 5 })] };
    const now = structuredClone(s.saved.messages);
    await s.reopen(6);
    assert.equal(await s.recover(), mode === 'both', 'the files went back and the messages did not');
    assert.deepEqual(s.saved.messages, now, mode);
    // Any Faber that finishes it once more, without looking, leaves them there too.
    const { before, after } = json(join(s.store, 'journals', `${id}.json`));
    assert.deepEqual([before.messages.length, after.messages.length], [now.length, now.length]);
    await s.history.acknowledge(id);
    if (mode !== 'both') continue;
    assert.deepEqual((await s.redo(id, 7)).restored, ['file']);
    assert.deepEqual([s.saved.messages, s.read('file')], [now, 'after']);
  }
});
test('a restore is finished over a conversation of which the disk had less', async () => {
  const s = await start();
  s.saved.messages.push(message('m2', { at: 3 }));
  const less = structuredClone(s.saved);
  s.saved.messages.push(message('r2', { role: 'assistant', at: 3 }));
  const { id } = await s.restore('m2', 'conversation', 4);
  // The answer was not on the disk yet; the record has it.
  s.saved = less;
  await s.reopen(5);
  assert.equal(await s.recover(), false);
  assert.deepEqual(s.saved.messages.map((one) => one.id), ['m1']);
  await s.history.acknowledge(id);
  await s.redo(id, 6);
  assert.deepEqual(s.saved.messages.map((one) => one.id), ['m1', 'm2', 'r2']);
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

test('a file that changes between the look and the swap is kept', async () => {
  const s = await start();
  const result = await during((name, real, asked) => {
    if (name === 'mutate') s.write('file', 'saved in the editor just now');
    return real(...asked);
  }, () => s.restore('m1', 'both', 3));
  assert.deepEqual([result.failed, result.restored, result.recovery], [['file'], [], false]);
  assert.equal(s.read('file'), 'saved in the editor just now');
  assert.deepEqual(leftovers(s), []);
});

test('a disk that fills up while a version is put back leaves the file as it was', async () => {
  const s = await start();
  const full = (): Promise<never> => Promise.reject(Object.assign(new Error('no room'), { code: 'StorageFull' }));
  const result = await during((name, real, asked) => (name === 'mutate' ? full() : real(...asked)), () => s.restore('m1', 'both', 3));
  assert.deepEqual([result.failed, result.partial, result.recovery], [['file'], true, false]);
  assert.equal(s.read('file'), 'after');
});

test('a file that took the name of a folder after the cut does not keep the restore open', async () => {
  for (const at of ['prepared', 'beforeInstall'] as const) {
    const s = await Desk.start();
    s.write('d/x', 'before');
    s.git.names = ['d/x'];
    await s.capture('m1', 1);
    s.write('d/x', 'after');
    await s.seal(2);
    const saved = structuredClone(s.saved);
    assert.ok((await endsAt(at, () => s.restore('m1', 'both', 3))).ended);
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

test('a file that a cut left under another name is put right however late its folder returns, by a start or by the next message', async () => {
  for (const by of ['start', 'message'] as const) {
    const s = await Desk.start();
    for (const name of ['one', 'two']) s.write(name, 'before');
    s.git.names = ['one', 'two'];
    await s.capture('m1', 1);
    for (const name of ['one', 'two']) s.write(name, 'after');
    await s.seal(2);
    assert.ok((await endsAt('beforeInstall', () => s.restore('m1', 'both', 3))).ended);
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

test('a cut redo that is finished whole says nothing of a file that the restore had kept', async () => {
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
  assert.ok((await endsAt('beforeInstall', () => s.redo(id, 4))).ended);
  await s.reopen(5);
  assert.equal(s.history.recoveryFor(CONVERSATION), true);
  assert.equal(await s.recover(), false);
  assert.deepEqual([s.read('mine'), s.read('file')], ['of the person', 'after']);
});

test('a file that was back and then saved over, or held, before the restore ends stays offered to be undone', async () => {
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
      let held = false;
      const result = await during(async (name, real, asked) => {
        if (held && name === 'openFile' && asked[0] === 'a') throw Object.assign(new Error('held by another program'), { code: 'WouldBlock' });
        const done = await real(...asked);
        if (name === 'mutate' && asked[0] === 'b') {
          if (how === 'saved') s.write('a', theirs);
          else held = true;
        }
        return done;
      }, () => s.restore('m1', 'both', 3));
      assert.deepEqual([result.restored, result.partial, result.recovery], [['a', 'b'], how === 'held', false]);
      ({ id } = result);
    } else {
      const [stage, of] = how === 'saved after a cut' ? (['prepared', 'b'] as const) : (['beforeInstall', 'a'] as const);
      assert.ok((await endsAt(stage, () => s.restore('m1', 'both', 3), { of })).ended);
      s.write('a', theirs);
      await s.reopen(4);
      assert.equal(await s.recover(), true);
      id = s.history.pending(CONVERSATION)[0]?.id ?? '';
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

test('of a conversation that is gone, a version left aside goes only where the restore\'s own file is in its place', async () => {
  const texts = { 'made by the person': ['of the person', 'after'], nothing: ['after'], 'the restored file': ['before'] };
  for (const [there, expected] of Object.entries(texts)) {
    const s = await Desk.start();
    for (const name of ['a', 'b']) s.write(name, 'before');
    s.git.names = ['a', 'b'];
    await s.capture('m1', 1);
    for (const name of ['a', 'b']) s.write(name, 'after');
    await s.seal(2);
    assert.ok((await endsAt('beforeInstall', () => s.restore('m1', 'both', 3), { of: 'a' })).ended);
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

test('a cut restore that is finished after a month can still be undone for a month', async () => {
  const s = await Desk.start();
  for (const name of ['a', 'b']) s.write(name, 'before');
  s.git.names = ['a', 'b'];
  await s.capture('m1', 1);
  for (const name of ['a', 'b']) s.write(name, 'after');
  await s.seal(2);
  assert.ok((await endsAt('prepared', () => s.restore('m1', 'both', 3), { of: 'b' })).ended);
  const late = 3 + RETENTION + 1;
  await s.reopen(late);
  assert.equal(await s.recover(late), true);
  const id = s.history.pending(CONVERSATION)[0]?.id ?? '';
  await s.history.acknowledge(id);
  const last = late + RETENTION - 1;
  await s.reopen(last);
  assert.deepEqual(s.history.redos(s.conversation, last).map((redo) => redo.id), [id]);
  // Nobody noted which file it became, so it has to be chosen.
  assert.equal((await s.redo(id, last, ['a'])).recovery, false);
  assert.deepEqual([s.read('a'), s.read('b')], ['after', 'after']);
});

test('a redo cut at any write offers the version of the person only of a file it did replace, after what is left', async (t) => {
  let [whole, replaced, untouched] = [false, 0, 0];
  for (let at = 1; !whole; at++) await during(quickly, async () => {
    t.signal.throwIfAborted();
    const { s, id } = await wentBack();
    s.write('b', 'b of the person');
    whole = (await endsAtWrite(at, () => s.redo(id, 4, ['b']))).whole;
    await s.reopen(5);
    if (s.history.recoveryFor(CONVERSATION)) await s.recover();
    await s.history.acknowledge(id);
    const mine = s.read('b') === 'b of the person';
    // Before its first word reached the disk the redo had not begun.
    const offers = s.history.redos(s.conversation, 6).map((one) => s.history.journals.get(one.id));
    assert.equal(offers[0]?.id === id, mine, `write ${at}`);
    const theirs = offers.filter((offer) => offer?.id !== id).flatMap((offer) => offer?.operations.map(({ path, before }) => [path, before?.oid]));
    assert.deepEqual(theirs, mine ? [] : [['b', blob('b of the person')]], `write ${at}`);
    if (mine) untouched++;
    else replaced++;
  });
  assert.ok(replaced > 1 && untouched > 3, `${replaced} ${untouched}`);
});

test('a cut before any file moved is not told as files that went back, also when somebody wrote in one since', async () => {
  const s = await start();
  const { ended } = await endsAt('prepared', () => s.restore('m1', 'both', 3));
  assert.ok(ended);
  s.write('file', 'written since');
  await s.reopen(4);
  assert.equal(await s.recover(), false);
  assert.deepEqual([s.read('file'), leftovers(s)], ['written since', []]);
});
