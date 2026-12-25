import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { hostStore } from '../../../src/host/store.ts';
import { workers, type Workers } from '../../../src/lib/workers.ts';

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
  await store.search.start();
  assert.equal((await store.search.query('zebra', 'chat')).hits.length, 1);
  assert.deepEqual(asked.filter((name) => name === 'wordsOf' || name === 'hitIn'), ['wordsOf', 'hitIn']);
});
