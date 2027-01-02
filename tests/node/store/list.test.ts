// The sidebar's rows, what a start recovers from the files and the pages of a saved conversation that agents read.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, renameSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { decode } from '../../../src/shared/codec/json.ts';
import { conversation as codec } from '../../../src/shared/codec/model.ts';
import { listFile, listRow } from '../../../src/shared/codec/store.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { savedState } from '../../../src/core/conversation_state.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { keyedMutex } from '../../../src/lib/mutex.ts';
import { MOVE_LOCK } from '../../../src/store/conversations.ts';
import { isFault } from '../../../src/store/fault.ts';
import { pageOf, said } from '../../../src/store/history.ts';
import { type Archive, openArchive } from '../../../src/store/archive.ts';
import { buildOf } from '../../../src/store/list.ts';
import { STORE_JOBS } from '../../../src/store/jobs.ts';
import { ROW_VERSION } from '../../../src/store/row.ts';
import { pagePositions } from '../../../src/store/transcript.ts';
import { temporaryFolder } from '../temp.ts';
import { long, recorded, step } from './support.ts';

const from = (fields: Record<string, unknown>): Conversation =>
  decode(codec, JSON.stringify({ title: 'Saved', area: 'project', projectId: 'local', createdAt: 1, updatedAt: 2, messages: [], ...fields }));
const fileOf = (root: string, id: string): string => join(root, 'conversations', `${id}.json`);
test('temporary attachment checks leave the move lock free', async () => {
  const locks = keyedMutex();
  const store = openArchive(temporaryFolder('move'), { locks });
  await store.saveChecked(from({ id: 'temp', temporary: true }));
  let checked = false;
  await store.removeTemporaryChecked('temp', async () => {
    assert.equal(locks.busy(MOVE_LOCK), false);
    checked = true;
    return [];
  });
  assert.ok(checked);
});

const put = (root: string, id: string, value: unknown): void => writeFileSync(fileOf(root, id), typeof value === 'string' ? value : JSON.stringify(value));
/** Other bytes under the length and the time the file had: only who does not open it is fooled. */
const blank = (path: string): void => {
  const { size, atime, mtime } = statSync(path);
  writeFileSync(path, ' '.repeat(size));
  utimesSync(path, atime, mtime);
};
const titles = async (store: Archive): Promise<string[]> => (await store.list()).map((r) => r.title);
const plain = (id: string, title: string): unknown => ({ ...recorded(), id, title });

describe('the list', () => {
  test('row rules cover optional fields too', () => {
    const fields: string[] = [];
    const watch = (value: Record<string, unknown>): object => new Proxy(value, {
      get(target, name: string) {
        fields.push(name);
        return target[name];
      },
    });
    listRow.read(watch({
      file: 'one.json', len: 1, temporary: false,
      index: watch({
        row: watch({ id: 'one', title: 'One', area: 'project', updatedAt: 1 }),
        agent: watch({ state: 'concluded', latest_reply: watch({ position: 0, count: 1, id: 'a' }) }),
      }),
    }), '');
    assert.equal([ROW_VERSION, ...fields].join(' '),
      '3 file len modified temporary index row followUps id reason title area projectId branch updatedAt keepGoing archived pinnedAt startedBy sideOf waitingOn childState childChoice childLine ended state replyState plan results stuck agent state copy_path pages latest_reply position count id child_on_start message_count follows_pr');
  });

  test('unchanged row rules survive a new package', async () => {
    const root = temporaryFolder('row-rules');
    const first = openArchive(root);
    put(root, 'one', from({ id: 'one' }));
    await first.list();
    const saved = decode(listFile, readFileSync(join(root, 'conversation-list.json'), 'utf8'));
    assert.equal(saved.build, `rows-${ROW_VERSION}`);
    const next = openArchive(root, { jobs: { ...STORE_JOBS, rowOf: async () => assert.fail('opened the chat') } });
    assert.deepEqual(await titles(next), ['Saved']);
    // The first row format could contain unchecked summaries under the file's current stamp.
    saved.build = 'rows-1';
    saved.rows[0]!.index.row = { ...saved.rows[0]!.index.row, title: 'Unchecked', keepGoing: true };
    writeFileSync(join(root, 'conversation-list.json'), JSON.stringify(saved));
    assert.deepEqual(await titles(openArchive(root)), ['Saved']);
  });

  test('only unread rows need another look after an interrupted upgrade', async () => {
    const root = temporaryFolder('row-upgrade');
    const first = openArchive(root, { build: '2.0.0-1234-5678' });
    for (const id of ['a', 'b', 'c']) put(root, id, from({ id }));
    await first.list();
    const file = join(root, 'conversation-list.json');
    const saved = decode(listFile, readFileSync(file, 'utf8'));
    for (const { index } of saved.rows) Object.assign(index.row, { title: 'Old', keepGoing: true, startedBy: 'wrong' });
    writeFileSync(file, JSON.stringify(saved));
    put(root, 'c', from({ id: 'c', title: 'Changed file' }));
    const read: string[] = [];
    const jobs = { ...STORE_JOBS, rowOf: (dir: string, id: string) => {
      const stopped = id === 'a' && !read.includes(id);
      read.push(id);
      if (stopped) throw new Error('worker stopped');
      return STORE_JOBS.rowOf(dir, id);
    } };
    const next = openArchive(root, { jobs });
    assert.deepEqual((await titles(next)).sort(), ['Changed file', 'Saved']);
    assert.deepEqual(read.sort(), ['a', 'b', 'c']);
    assert.deepEqual(next.rows.now().map((r) => r.id).sort(), ['b', 'c']);
    assert.equal(await next.rows.current('a'), undefined);
    assert.ok(next.rows.unsure());
    await next.keepList(true);
    assert.equal(decode(listFile, readFileSync(file, 'utf8')).rows.length, 2);
    const last = openArchive(root, { jobs });
    assert.deepEqual((await titles(last)).sort(), ['Changed file', 'Saved', 'Saved']);
    assert.deepEqual(read, ['a', 'b', 'c', 'a']);
    assert.deepEqual(await last.startScan(), { startedBy: [], waitingOn: [], keepGoing: [] });
  });

  test('a row tells who follows a pull request, and one an older Faber wrote is read once', async () => {
    const root = temporaryFolder('row-follows');
    const told = (state: string): unknown => ({ role: 'assistant', id: 'r', text: '', at: 1, status: 'done', follow: { repo: 'acme/app', number: 9, url: 'https://github.com/acme/app/pull/9', state, since: 1 } });
    const first = openArchive(root);
    for (const [id, state] of [['open', 'pending'], ['green', 'passing'], ['over', 'merged']] as const) await first.saveChecked(from({ id, messages: [told(state)] }));
    await first.saveChecked(from({ id: 'none' }));
    await first.list();
    await first.keepList(true);
    const read: string[] = [];
    const jobs = { ...STORE_JOBS, rowOf: (dir: string, id: string) => (read.push(id), STORE_JOBS.rowOf(dir, id)) };
    const ask = async (store: Archive): Promise<boolean[]> => Promise.all(['open', 'green', 'over', 'none', 'gone'].map((id) => store.followsPr(id)));
    const next = openArchive(root, { jobs });
    await next.list();
    assert.deepEqual(await ask(next), [true, true, false, false, false]);
    assert.deepEqual(read, [], 'the rows say it');

    const file = join(root, 'conversation-list.json');
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    for (const { index } of saved.rows) delete index.follows_pr;
    writeFileSync(file, JSON.stringify(saved));
    const older = openArchive(root, { jobs });
    await older.list();
    assert.deepEqual(await ask(older), [true, true, false, false, false]);
    assert.deepEqual(read.splice(0).sort(), ['green', 'none', 'open', 'over']);
    await older.keepList(true);
    const last = openArchive(root, { jobs });
    await last.list();
    assert.deepEqual(await ask(last), [true, true, false, false, false]);
    assert.deepEqual(read, [], 'what was read is kept');
  });

  test('two readers take the largest files first without waiting for a batch', { timeout: 10_000 }, async () => {
    const root = temporaryFolder('row-order');
    const read: string[] = [];
    const release = Promise.withResolvers<void>();
    let active = 0;
    let peak = 0;
    const store = openArchive(root, { jobs: { ...STORE_JOBS, async rowOf(dir, id) {
      read.push(id);
      peak = Math.max(peak, ++active);
      if (id === 'z') await release.promise;
      if (id === 'a') release.resolve();
      const row = await STORE_JOBS.rowOf(dir, id);
      active--;
      return row;
    } } });
    const ids = [...'abcdefghijklmnopqz'];
    ids.forEach((id, i) => put(root, id, from({ id, title: 'x'.repeat(10 * i + 1) })));
    assert.equal((await store.list()).length, ids.length);
    assert.deepEqual(read, ids.reverse());
    assert.equal(peak, 2);
  });

  test('a timed out worker leaves other rows readable and can be retried', async () => {
    const root = temporaryFolder('row-timeout');
    const clock = testClock();
    const stopped: boolean[] = [];
    const store = openArchive(root, { clock, jobs: { ...STORE_JOBS, rowOf(dir, id, signal) {
      if (id === 'slow' && !stopped.length) {
        clock.tick(19_999);
        stopped.push(signal!.aborted);
        clock.tick(1);
        stopped.push(signal!.aborted);
        return Promise.withResolvers<never>().promise;
      }
      return STORE_JOBS.rowOf(dir, id);
    } } });
    for (const id of ['a', 'slow', 'b']) put(root, id, from({ id, title: id }));
    const rows = await store.list();
    assert.deepEqual(rows.filter((r) => !r.reason).map((r) => r.title).sort(), ['a', 'b']);
    assert.equal(rows.find((r) => r.id === 'slow')?.reason, 'reason.conversation_unreadable');
    assert.deepEqual(stopped, [false, true]);
    assert.ok(store.rows.unsure());
    assert.deepEqual((await titles(store)).sort(), ['a', 'b', 'slow']);
    assert.ok(!store.rows.unsure());
    assert.ok(!existsSync(`${fileOf(root, 'slow')}.damaged`));
  });

  test('a file replaced while the worker reads it is read again', async () => {
    const root = temporaryFolder('row-changed');
    let reads = 0;
    const store = openArchive(root, { jobs: { ...STORE_JOBS, async rowOf(dir, id) {
      const old = await STORE_JOBS.rowOf(dir, id);
      if (++reads === 1) put(root, id, from({ id, title: 'Changed on disk' }));
      return old;
    } } });
    put(root, 'one', from({ id: 'one' }));
    assert.deepEqual(await titles(store), ['Changed on disk']);
    assert.equal(reads, 2);
    assert.deepEqual(await titles(openArchive(root)), ['Changed on disk']);
  });

  test('a save during a row check wins', async () => {
    const root = temporaryFolder('row-save');
    const before = openArchive(root, { build: 'node-123-456' });
    put(root, 'one', from({ id: 'one' }));
    await before.list();
    const next: Archive = openArchive(root, { jobs: { ...STORE_JOBS, async rowOf(dir, id) {
      const old = await STORE_JOBS.rowOf(dir, id);
      await next.saveChecked(from({ id, title: 'Newer' }));
      return old;
    } } });
    assert.deepEqual(await titles(next), ['Newer']);
    assert.equal(next.rows.known('one')?.index.row.title, 'Newer');
  });

  test('a failed scan retains rows and requests another look', async () => {
    const root = temporaryFolder('missing-list');
    const store = openArchive(root);
    put(root, 'c1', plain('c1', 'First'));
    assert.deepEqual(await titles(store), ['First']);
    const dir = join(root, 'conversations');
    renameSync(dir, dir + '-away');
    assert.deepEqual(await titles(store), ['First']);
    assert.ok(store.rows.unsure());
    renameSync(dir + '-away', dir);
    put(root, 'c1', plain('c1', 'Restored'));
    assert.deepEqual(await titles(store), ['Restored']);
    assert.ok(!store.rows.unsure());
  });

  test('a repeated disk refusal is never evidence of damage', async (t) => {
    const root = temporaryFolder('row-refused');
    const store = openArchive(root);
    put(root, 'one', from({ id: 'one' }));
    await store.rows.ready();
    const denied = t.mock.method(fs, 'readFile', async () => { throw Object.assign(new Error('locked'), { code: 'EACCES' }); });
    syncBuiltinESMExports();
    try {
      assert.deepEqual(await store.list(), []);
      assert.deepEqual(await store.list(), []);
      assert.equal(denied.mock.callCount(), 2);
      assert.ok(store.rows.has('one'));
      assert.ok(store.rows.unsure());
      assert.ok(!existsSync(`${fileOf(root, 'one')}.damaged`));
    } finally {
      denied.mock.restore();
      syncBuiltinESMExports();
    }
    assert.deepEqual(await titles(store), ['Saved']);
    assert.ok(!store.rows.unsure());
  });

  test('a failed stat does not erase a known row and requests another look', async (t) => {
    const root = temporaryFolder('row-stat');
    const store = openArchive(root);
    put(root, 'one', from({ id: 'one' }));
    await store.list();
    const denied = t.mock.method(fs, 'stat', async () => { throw Object.assign(new Error('locked'), { code: 'EBUSY' }); });
    syncBuiltinESMExports();
    try {
      assert.deepEqual(await titles(store), ['Saved']);
      assert.ok(store.rows.unsure());
    } finally {
      denied.mock.restore();
      syncBuiltinESMExports();
    }
    put(root, 'one', from({ id: 'one', title: 'Restored' }));
    assert.deepEqual(await titles(store), ['Restored']);
    assert.ok(!store.rows.unsure());
  });

  test('reads a file again only when it changed', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    put(root, 'c1', plain('c1', 'First title'));
    utimesSync(fileOf(root, 'c1'), 1_000_000, 1_000_000);
    assert.deepEqual(await titles(store), ['First title']);
    blank(fileOf(root, 'c1'));
    assert.deepEqual(await titles(store), ['First title']);
    put(root, 'c1', plain('c1', 'Second title'));
    assert.deepEqual(await titles(store), ['Second title']);
  });

  test('shows a save and a removal', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    put(root, 'c1', plain('c1', 'Kept'));
    put(root, 'c2', plain('c2', 'Removed'));
    assert.equal((await store.list()).length, 2);
    const c = (await store.get('c1'))!;
    c.title = 'Renamed';
    await store.saveChecked(c);
    await store.removeChecked('c2');
    assert.deepEqual(await titles(store), ['Renamed']);
  });

  test('names a file that fails twice, keeps its first copy and drops the mark once it reads', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    const file = fileOf(root, 'x');
    put(root, 'x', '{"id":');
    assert.deepEqual(await store.list(), [], 'one failure can be a passing lock');
    const [row] = await store.list();
    assert.deepEqual([row!.id, row!.reason], ['x', 'reason.conversation_damaged']);
    assert.equal(readFileSync(`${file}.damaged`, 'utf8'), '{"id":');
    put(root, 'x', '{"title":');
    assert.equal((await store.list()).length, 1);
    assert.equal(readFileSync(`${file}.damaged`, 'utf8'), '{"id":');
    put(root, 'x', plain('x', 'Recovered'));
    const [again] = await store.list();
    assert.deepEqual([again!.title, again!.reason], ['Recovered', undefined]);
  });

  test('lets the person remove a damaged copy, never the file, and takes no path for an id', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    const file = fileOf(root, 'x');
    put(root, 'x', '{');
    await store.list();
    await store.list();
    assert.equal(await store.damaged('x'), `${file}.damaged`);
    for (const id of ['', '../x', 'x/../x', 'x\\..\\x', 'C:x']) {
      await assert.rejects(async () => store.damaged(id));
      await assert.rejects(async () => store.removeDamaged(id));
    }
    await store.removeDamaged('x');
    assert.equal(readFileSync(file, 'utf8'), '{');
    assert.ok(!existsSync(`${file}.damaged`));
    assert.deepEqual(await store.list(), [], 'dismissed for this run');
    assert.ok(!existsSync(`${file}.damaged`));
    put(root, 'x', plain('x', 'Recovered'));
    assert.deepEqual(await titles(store), ['Recovered']);
  });

  test('counts failures again after a good read or save', async () => {
    for (const save of [false, true]) {
      const root = temporaryFolder('store');
      const store = openArchive(root);
      put(root, 'x', '{');
      assert.deepEqual(await store.list(), []);
      if (save) await store.saveChecked(recorded({ id: 'x' }));
      else {
        put(root, 'x', plain('x', 'Readable'));
        assert.ok(await store.get('x'));
      }
      put(root, 'x', '{');
      assert.deepEqual(await store.list(), []);
      assert.ok(!existsSync(`${fileOf(root, 'x')}.damaged`));
      assert.equal((await store.list()).length, 1);
    }
  });

  test('is kept on the disk for the next start, which reads only what changed', async () => {
    const root = temporaryFolder('store');
    const chat = (id: string, title: string, temporary = false): Conversation => from({ id, title, area: 'chat', projectId: undefined, temporary });
    const store = openArchive(root, { build: 'one' });
    for (const c of [chat('kept', 'Kept'), chat('changed', 'Before'), chat('private', 'Private', true)]) await store.saveChecked(c);
    for (const id of ['kept', 'changed', 'private']) utimesSync(fileOf(root, id), 1_000_000, 1_000_000);
    assert.deepEqual((await titles(store)).sort(), ['Before', 'Kept'], 'a temporary one is not listed');
    await store.keepList(true);
    blank(fileOf(root, 'kept'));
    await openArchive(root, { build: 'one' }).saveChecked(chat('changed', 'After'));
    assert.deepEqual((await titles(openArchive(root, { build: 'one' }))).sort(), ['After', 'Kept']);
    assert.ok(!(await titles(openArchive(root, { build: 'two' }))).includes('Kept'), 'rows another build kept are not believed');
    const list = join(root, 'conversation-list.json');
    const written = JSON.parse(readFileSync(list, 'utf8')) as { rows: { modified: unknown }[] };
    for (const row of written.rows) row.modified = [Number.MAX_SAFE_INTEGER, 999_999_999];
    writeFileSync(list, JSON.stringify(written));
    assert.ok(!(await titles(openArchive(root, { build: 'one' }))).includes('Kept'), 'nor a time no file can have');
    writeFileSync(list, '{');
    assert.deepEqual(await titles(openArchive(root, { build: 'one' })), ['After'], 'a damaged list only costs the reading');
  });

  test('inside a package belongs to the package, whose files have a new time at every start', () => {
    const packed = join(temporaryFolder('store'), 'app.asar');
    writeFileSync(packed, 'one');
    utimesSync(packed, 1_000_000, 1_000_000);
    const first = buildOf(join(packed, 'src/store/list.js'));
    assert.match(first, /^node-3-1000000000000000$/);
    assert.equal(buildOf(join(packed, 'src/other.js')), first);
    writeFileSync(packed, 'another');
    assert.notEqual(buildOf(join(packed, 'src/store/list.js')), first);
  });
});

describe('a start', () => {
  test('finds what to go on with in the kept rows and reads the files that changed', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root, { build: 'one' });
    const passive = { id: 'passive', title: 'Passive', area: 'chat', createdAt: 0, updatedAt: 1, messages: [], extra: { keepGoing: {}, startedBy: 'another', waitingOn: {} } };
    put(root, 'passive', passive);
    put(root, 'active', { id: 'active', title: 'Active', area: 'project', createdAt: 0, updatedAt: 1, messages: [], keepGoing: { turns: 0, failed: 0 }, startedBy: 'parent', waitingOn: { since: 1, until: 2 } });
    await store.list();
    await store.keepList(true);
    assert.deepEqual(await openArchive(root, { build: 'one' }).startScan(), { keepGoing: ['active'], startedBy: ['active'], waitingOn: ['active'] });
    const { extra: _, ...rest } = passive;
    put(root, 'passive', { ...rest, waitingOn: { since: 1, until: 2, note: 'Check again after the conversation changes' } });
    const scan = await openArchive(root, { build: 'one' }).startScan();
    assert.deepEqual([scan.keepGoing, scan.startedBy, scan.waitingOn.sort()], [['active'], ['active'], ['active', 'passive']]);
  });

  test('reads a helper again when its record changed since the row', async () => {
    const root = temporaryFolder('store');
    const first = openArchive(root, { build: 'one' });
    const record = { id: 'member', title: 'Worker', area: 'project', createdAt: 0, updatedAt: 1, messages: [], startedBy: 'lead', keepGoing: { turns: 0, failed: 0 } };
    put(root, 'member', record);
    await first.list();
    await first.keepList(true);
    const store = openArchive(root, { build: 'one' });
    assert.deepEqual((await store.startScan()).startedBy, ['member']);
    assert.deepEqual(await store.childOnStart('member'), ['lead', 'active']);
    put(root, 'member', { ...record, startedBy: 'another-lead', pendingParentReport: true });
    assert.deepEqual(await store.childOnStart('member'), ['another-lead', 'owesReport']);
  });

  test('knows the branches, the temporary ones and who mentions a word, past a damaged file', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    await store.saveChecked(from({ id: 'root', messages: [{ id: 'm', role: 'user', text: 'the needle', at: 1 }] }));
    await store.saveChecked(from({ id: 'branch', branchOf: { conversationId: 'root', messageId: 'm' } }));
    await store.saveChecked(from({ id: 'private', temporary: true }));
    await store.saveChecked(long(5));
    put(root, 'broken', '{"branchOf": "temporary"');
    assert.deepEqual(await store.branchLinks(), [['branch', 'root']]);
    assert.deepEqual(await store.temporaryIds(), ['private']);
    assert.deepEqual(await store.mentioning('needle'), ['root']);
    assert.deepEqual(await store.mentioning('"m0"'), ['long'], 'the earlier messages of a long one count');
  });
});

test('only a temporary conversation goes through the removal for temporary ones', async () => {
  const root = temporaryFolder('store');
  const store = openArchive(root);
  await store.saveChecked(from({ id: 'ordinary' }));
  const before = readFileSync(fileOf(root, 'ordinary'));
  await assert.rejects(store.removeTemporaryChecked('ordinary'), (e) => isFault(e, 'corrupt'));
  await store.saveChecked(from({ id: 'temporary', temporary: true }));
  copyFileSync(fileOf(root, 'temporary'), fileOf(root, 'mismatch'));
  await assert.rejects(store.removeTemporaryChecked('mismatch'), (e) => isFault(e, 'corrupt'));
  assert.ok(existsSync(fileOf(root, 'mismatch')));
  await store.removeTemporaryChecked('temporary');
  assert.ok(!existsSync(fileOf(root, 'temporary')));
  assert.deepEqual(readFileSync(fileOf(root, 'ordinary')), before);
});

describe('a saved conversation of a project', () => {
  const replies = (): Conversation =>
    from({
      id: 'saved', updatedAt: 4, archivedAt: 5, compacting: true, stopped: true,
      messages: [
        { id: 'one', role: 'assistant', text: 'Earlier', at: 1 },
        { id: 'two', role: 'assistant', text: 'Latest', at: 2, wrapUp: { recap: 'Recap', done: false, ask: 'Resume?', actions: ['Resume'] } },
        { id: 'three', role: 'user', text: 'Later request', at: 3 },
      ],
    });

  test('tells its newest reply from the row, and all of itself when the row is not enough', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    const saved = replies();
    await store.saveChecked(saved);
    const { history, version } = (await store.projectHistoryRecord('saved', 'local'))!;
    assert.ok(await store.still('saved', version));
    assert.deepEqual(history, { latest: { title: 'Saved', id: 'two', words: said('Latest', saved.messages[1]!.wrapUp), state: savedState(saved) } });
    assert.equal(await store.projectHistoryRecord('saved', 'another'), undefined);
    assert.ok('complete' in (await openArchive(root).projectHistoryRecord('saved', 'local'))!.history, 'a store with no row reads it all');
    await store.transcripts.appendCall('saved', 'two', step('uncounted'));
    const recovered = (await store.projectHistoryRecord('saved', 'local'))!.history;
    assert.ok('complete' in recovered);
    assert.equal(recovered.complete.messages[1]!.tools![0]!.id, 'uncounted');
  });

  test('with a plan that waits for an answer is read whole', async () => {
    const store = openArchive(temporaryFolder('store'));
    await store.saveChecked(
      from({ id: 'plan', messages: [{ id: 'reply', role: 'assistant', text: 'A pending plan', at: 2, status: 'done', permissions: [{ requestId: 'decision', tool: 'ExitPlanMode', input: {} }] }] }),
    );
    const { history } = (await store.projectHistoryRecord('plan', 'local'))!;
    assert.ok('complete' in history);
    assert.equal(history.complete.messages[0]!.permissions![0]!.tool, 'ExitPlanMode');
  });

  test('gives a page with the steps only its journal has, for the messages of that page', async () => {
    const store = openArchive(temporaryFolder('store'));
    const saved = replies();
    await store.saveChecked(saved);
    for (const [message, call] of [['one', 'helper-one'], ['two', 'helper-two']] as const) await store.transcripts.appendCall('saved', message, step(call));
    const page = (await store.historyPage('saved', 1, 1, 'local'))!;
    assert.deepEqual([page.count, page.messages.map((m) => m.id), page.messages[0]!.tools!.map((t) => t.id)], [3, ['two'], ['helper-two']]);
    assert.deepEqual(page.conclusion, { id: 'two', at: 2, closing: { recap: 'Recap', done: false, ask: 'Resume?' } });
    assert.equal(page.lastReply, undefined, 'the last message is the person’s');
    const tail = (await store.historyTail('saved', 2))!;
    assert.deepEqual(tail.messages.map((m) => m.id), ['two', 'three']);
    assert.ok(await store.still('saved', page.savedVersion!));
    saved.projectId = 'different';
    await store.saveChecked(saved);
    assert.ok(!(await store.still('saved', page.savedVersion!)));
    assert.equal(await store.historyPage('saved', 1, 1, 'local'), undefined);
    assert.equal(await store.historyPage('../saved', 0, 1), undefined);
  });

  test('gives the same page from its files, however long, as from memory', async () => {
    const store = openArchive(temporaryFolder('store'));
    const c = long(11);
    c.messages.push({ id: 'end', role: 'assistant', text: 'Working', at: 20, status: 'streaming' });
    c.messages[3] = { id: 'closed', role: 'assistant', text: '', at: 3, status: 'done', wrapUp: { recap: 'Earlier answer', done: true } };
    await store.saveChecked(c);
    for (const [start, limit] of [[0, 2], [4, 3], [9, 40], [100, 10], [0, Infinity]] as const) {
      const { savedVersion, ...page } = (await store.historyPage('long', start, limit))!;
      assert.ok(savedVersion);
      assert.deepEqual(page, pageOf(c, start, limit));
    }
  });

  test('lists its messages without their bodies', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    put(root, 'saved', '{"messages":[{"id":"u","at":1,"role":"user","text":{"ignored":"body"}},{"id":"a","at":2,"role":"assistant","status":"streaming","tools":{"ignored":"journal"}}],"area":"project","title":"Saved","id":"saved","createdAt":1,"updatedAt":2}');
    const { headers } = (await store.historyHeaders('saved', 0, 1, 'assistant'))!;
    assert.deepEqual(headers, { id: 'saved', total: 2, matching: 1, headers: [{ number: 2, id: 'a', role: 'assistant', status: 'stopped', at: 2 }] });
    assert.equal(await store.historyHeaders('saved', 0, 1, undefined, 'local'), undefined);
  });

  test('says nothing when two values stand under one name or the file is cut', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    const start = '{"messages":[{"id":"one","role":"user","text":"Private","at":1}],"area":"project","id":"saved","title":"Old","createdAt":1,"updatedAt":1,"projectId":"local","temporary":false';
    for (const end of [', "projectId":"foreign"}', ', "temporary":true}', ',', '}[]']) {
      put(root, 'saved', start + end);
      assert.equal(await store.historyPage('saved', 0, 1), undefined, end);
    }
    put(root, 'saved', `${start}}`);
    const page = (await store.historyPage('saved', 1000, 10))!;
    assert.deepEqual([page.count, page.messages], [1, []]);
  });

  test('its row is checked again before its state is told, and edits its helpers made later count', async () => {
    const root = temporaryFolder('store');
    const store = openArchive(root);
    const saved = from({
      id: 'saved',
      messages: [{ id: 'reply', role: 'assistant', text: 'Answer', at: 2, tools: [{ id: 'helper', name: 'Helper', input: null, transcript: { pages: 0, failed: false } }] }],
    });
    await store.saveChecked(saved);
    const [row] = await store.list();
    assert.deepEqual(await store.listedProjectDetail(row!, 'local'), { state: 'concluded', copyPath: null });
    assert.equal(await store.listedProjectDetail(row!, 'outside'), undefined);
    assert.equal(await store.listedProjectDetail({ ...row!, title: 'Old title' }, 'local'), undefined);
    assert.equal(await store.listedProjectDetail({ ...row!, updatedAt: 1 }, 'local'), undefined);
    await store.transcripts.appendTool('saved', 'helper', 0, { id: 'edit', name: 'Write', input: { file_path: 'result.md' }, parent: 'helper', ok: true });
    await store.transcripts.appendPage('saved', 'helper', 0, [{ at: 0, kind: 'tool', tool: 'edit', text: '' }]);
    assert.deepEqual(await store.listedProjectDetail(row!, 'local'), { state: 'unconcluded', copyPath: null });
    assert.equal(await store.transcripts.hasMore('saved', pagePositions((await store.get('saved'))!.messages)), false);
    saved.archivedAt = 3;
    await store.saveChecked(saved);
    assert.equal(await store.listedProjectDetail((await store.list())[0]!, 'local'), undefined);
    delete saved.archivedAt;
    saved.temporary = true;
    await store.saveChecked(saved);
    assert.equal(await store.listedProjectDetail(row!, 'local'), undefined);
    saved.temporary = false;
    saved.projectId = 'outside';
    await openArchive(root).saveChecked(saved);
    assert.equal(await store.listedProjectDetail(row!, 'local'), undefined, 'another program moved it');
  });
});
