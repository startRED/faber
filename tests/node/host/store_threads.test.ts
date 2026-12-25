import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hostStore } from '../../../src/host/store.ts';
import { workers, type Workers } from '../../../src/lib/workers.ts';
import { temporaryFolder } from '../temp.ts';

test('startup shares two worker threads across the row reads', async (t) => {
  const data = temporaryFolder('row-threads');
  await mkdir(join(data, 'conversations'));
  for (const id of ['a', 'b', 'c']) {
    await writeFile(join(data, 'conversations', `${id}.json`), JSON.stringify({ id, title: id, area: 'chat', createdAt: 1, updatedAt: 2, messages: [] }));
  }
  const pool = workers();
  t.after(() => pool.close());
  let started = 0;
  const count = (): void => void started++;
  process.on('worker', count);
  try {
    const store = await hostStore(data, pool);
    t.after(() => store.close());
    assert.deepEqual(store.conversations.list().map((row) => row.id).sort(), ['a', 'b', 'c']);
    assert.equal(started, 2);
    await writeFile(join(data, 'conversations', 'd.json'), JSON.stringify({ id: 'd', title: 'd', area: 'chat', createdAt: 1, updatedAt: 2, messages: [] }));
    await store.refresh();
    assert.ok(store.conversations.exists('d'));
    assert.equal(started, 2);
  } finally {
    process.off('worker', count);
  }
});

test('the search index is made on the worker that serves the screen, at its priority', async (t) => {
  const data = await realpath(await mkdtemp(join(tmpdir(), 'faber-index-')));
  t.after(() => rm(data, { recursive: true, force: true }));
  await mkdir(join(data, 'conversations'));
  const messages = [{ id: 'm', role: 'user', text: 'zebra crossing', at: 1 }];
  await writeFile(join(data, 'conversations', 'one.json'), JSON.stringify({ id: 'one', title: 'One', area: 'chat', sessions: {}, createdAt: 1, updatedAt: 1, messages }));
  const asked: string[] = [];
  const own = workers();
  const pool: Workers = { run: (name, ...args) => (asked.push(name), own.run(name, ...args)), close: () => own.close() };
  const store = await hostStore(data, pool);
  t.after(async () => {
    await store.close();
    await pool.close();
  });
  assert.deepEqual(asked.filter((name) => name === 'rowOf'), ['rowOf']);
  assert.deepEqual(store.conversations.list().map((row) => row.id), ['one']);
  await store.search.start();
  assert.equal((await store.search.query('zebra', 'chat')).hits.length, 1);
  assert.deepEqual(asked.filter((name) => name === 'wordsOf' || name === 'hitIn'), ['wordsOf', 'hitIn']);
});
