// The worker of the work nobody waits for: behind everything else, with its file calls on its own thread.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { background, closeBackground } from '../../../src/lib/background.ts';
import { workers, type Workers } from '../../../src/lib/workers.ts';
import { hostStore } from '../../../src/host/store.ts';
import { STORE_JOBS } from '../../../src/store/jobs.ts';
import { measure } from '../../../src/store/storage.ts';
import { oldBytes, plan } from '../../../src/projects/tools/moving.ts';

const at = (file: string): string => JSON.stringify(new URL(`../../../src/${file}`, import.meta.url).href);
/** The real worker with an ear on it: how often its thread left a file call to the shared threads, and its own priority. */
const LISTENED = `
  const { createHook } = require('node:async_hooks');
  const { parentPort } = require('node:worker_threads');
  (async () => {
    const { threadPriority } = await import(${at('native/index.ts')});
    const before = threadPriority();
    let shared = 0;
    // Before the worker's own ear, which knows no such job and says so after.
    parentPort.on('message', (m) => m.name === 'look' && parentPort.postMessage({ shared, before, now: threadPriority() }));
    await import(${at('worker/background.ts')});
    createHook({ init: (_, type) => void (type.startsWith('FSREQ') && shared++) }).enable();
    parentPort.postMessage('ready');
  })();
`;
const seeded = async (t: TestContext): Promise<string> => {
  const data = await realpath(await mkdtemp(join(tmpdir(), 'faber-background-')));
  t.after(() => rm(data, { recursive: true, force: true }));
  await mkdir(join(data, 'conversations'));
  await mkdir(join(data, 'copies', 'one'), { recursive: true });
  await writeFile(join(data, 'copies', 'one', 'file.txt'), 'x'.repeat(1234));
  const messages = [{ id: 'm', role: 'user', text: 'zebra crossing', at: 1 }];
  await writeFile(join(data, 'conversations', 'one.json'), JSON.stringify({ id: 'one', title: 'One', area: 'project', projectId: 'p', sessions: {}, createdAt: 1, updatedAt: 1, messages }));
  return data;
};

test('its thread is behind the others and leaves no file call to the shared threads', async (t) => {
  const data = await seeded(t);
  const worker = new Worker(LISTENED, { eval: true });
  t.after(() => worker.terminate());
  const next = (): Promise<never> => new Promise((done, fail) => worker.once('message', done).once('error', fail));
  await next();
  const ask = (message: unknown): Promise<{ ok?: unknown; error?: unknown; shared: number; before: number; now: number }> => {
    const answer = next();
    worker.postMessage(message);
    return answer;
  };
  const jobs: [string, ...unknown[]][] = [['wordsOf', join(data, 'conversations'), 'one'], ['measureStorage', data, new Map()], ['plannedMove', data], ['oldToolBytes', data], ['removeOldTools', data], ['removeTree', join(data, 'copies')]];
  for (const [name, ...args] of jobs) assert.equal((await ask({ id: 1, name, args })).error, undefined, name);
  const { shared, before, now } = await ask({ id: 2, name: 'look', args: [] });
  assert.equal(shared, 0);
  await assert.rejects(readdir(join(data, 'copies')), { code: 'ENOENT' });
  if (process.platform === 'win32') assert.ok(now < before, `${now} is not below ${before}`);
});

test('it answers what the same work answers on the main thread', async (t) => {
  const data = await seeded(t);
  const conversations = join(data, 'conversations');
  t.after(closeBackground);
  assert.deepEqual(await background('index').run('wordsOf', conversations, 'one'), await STORE_JOBS.wordsOf(conversations, 'one'));
  assert.equal(await background('index').run('wordsOf', conversations, 'none'), undefined);
  const { freeBytes: _, ...found } = await background('storage').run('measureStorage', data, new Map());
  const { freeBytes: __, ...expected } = await measure(data, () => undefined);
  assert.deepEqual(found, expected);
  assert.equal(found.copiesByProject.p, 1234);
  assert.equal((await background('storage').run('measureStorage', data, new Map([['one', 'q']]))).copiesByProject.q, 1234);
  assert.deepEqual(await background('storage').run('plannedMove', data), await plan(data));
  assert.equal(await background('storage').run('oldToolBytes', data), await oldBytes(data));
  assert.equal(await readFile(join(data, 'copies', 'one', 'file.txt'), 'utf8'), 'x'.repeat(1234));
  await background('sweep').run('removeTree', join(data, 'copies'));
  await assert.rejects(background('sweep').run('removeTree', join(data, 'copies')), { code: 'NotFound' });
});

test('the search index is made there, and what the person searches is not', async (t) => {
  const data = await seeded(t);
  const asked: string[] = [];
  const own = workers();
  const pool: Workers = { run: (name, ...args) => (asked.push(name), own.run(name, ...args)), close: () => own.close() };
  const store = await hostStore(data, pool);
  t.after(async () => {
    await store.close();
    await Promise.all([pool.close(), closeBackground()]);
  });
  await store.search.start();
  assert.equal((await store.search.query('zebra', 'project')).hits.length, 1);
  assert.deepEqual(asked.filter((name) => name === 'wordsOf' || name === 'hitIn'), ['hitIn']);
});
