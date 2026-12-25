// The reads of finished conversations: the queues of the fast ones, versions across a family, deliveries and the commands.
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { latestOnly, promptReads } from '../../../../src/engine/library/latest.ts';
import { candidates } from '../../../../src/engine/library/deliveries.ts';
import { versionsAmong } from '../../../../src/engine/versions.ts';
import type { Message } from '../../../../src/shared/model.ts';
import { temporaryFolder } from '../../temp.ts';
import { libraryWorld } from './world.ts';

test('one scan runs and only the newest query waits; the one that runs is told to stop', async () => {
  const search = latestOnly(true);
  let release: () => void = () => {};
  const signals: AbortSignal[] = [];
  const first = search('none', (signal) => {
    signals.push(signal);
    return new Promise<string>((done) => (release = () => done('first')));
  });
  await new Promise((next) => setImmediate(next));
  const second = search('replaced', async () => assert.fail('a replaced query never scans'));
  const third = search('none', async (signal) => (signal.aborted ? 'stopped' : 'third'));
  assert.equal(await second, 'replaced');
  assert.equal(signals[0]?.aborted, true);
  release();
  assert.deepEqual(await Promise.all([first, third]), ['first', 'third']);
});

test('a blur cancels its own read, even before it starts, and remembers only recent requests', () => {
  const reads = promptReads();
  const first = reads.start('first');
  const second = reads.start('second');
  assert.equal(first?.aborted, true);
  reads.cancel('first');
  assert.equal(second?.aborted, false);
  reads.cancel('second');
  assert.equal(second?.aborted, true);
  for (let id = 0; id < 40; id++) reads.cancel(String(id));
  assert.equal(reads.start('39'), undefined);
  assert.ok(reads.start('0'), 'old requests are forgotten');
});

test('the versions of a message are the family members that hold the same start', () => {
  const said = (id: string, at: number, role: 'user' | 'assistant' = 'user') => ({ id, at, role });
  const original = { id: 'a', createdAt: 1, messages: [said('m1', 10), said('r1', 11, 'assistant'), said('m2', 20)] };
  const edited = { id: 'b', createdAt: 2, messages: [said('m1', 10), said('r1', 11, 'assistant'), said('m3', 30)] };
  const found = versionsAmong([original, edited], 'b');
  assert.deepEqual(found, [{ messageId: 'm3', at: 1, list: [{ conversationId: 'a', messageId: 'm2' }, { conversationId: 'b', messageId: 'm3' }] }]);
  assert.deepEqual(versionsAmong([original], 'a'), []);
});

const output = (id: string, text: string, at: number, more: Partial<Message> = {}): Message => ({ id, role: 'assistant', text, at, status: 'done', finishedAt: at + 1000, ...more });

test('mentions check folders independently of the store worker', async () => {
  const path = temporaryFolder('isolated');
  mkdirSync(join(path, 'src'));
  writeFileSync(join(path, 'src', 'price.js'), '');
  const w = await libraryWorld([{ id: 'site', name: 'Site', path }]);
  Object.assign(w.services, { workers: { run: async () => assert.fail('store worker') } });
  assert.ok((await w.run('mentions', { id: null, projectId: 'site', query: 'pri' })).length);
});

test('mentions respect a folder refused by the worker', async () => {
  const path = temporaryFolder('refused');
  mkdirSync(join(path, 'src'));
  writeFileSync(join(path, 'src', 'price.js'), '');
  const w = await libraryWorld([{ id: 'site', name: 'Site', path }]);
  Object.assign(w.services, { folderWorker: { run: async () => null } });
  assert.deepEqual(await w.run('mentions', { id: null, projectId: 'site', query: 'pri' }), []);
});

test('deliveries and mentions use the project subfolder in the copy', async () => {
  const w = await libraryWorld([{ id: 'site', name: 'Site', path: temporaryFolder('site') }]);
  const path = join(w.dataDir, 'copies', 'work');
  const folder = join(path, 'apps', 'web');
  mkdirSync(join(folder, 'src'), { recursive: true });
  writeFileSync(join(folder, 'src', 'price.js'), '');
  const at = Date.now() + 10_000;
  const report = join(folder, 'report.pdf');
  writeFileSync(report, '');
  utimesSync(report, new Date(at + 200), new Date(at + 200));
  w.services.conversations.create({
    id: 'work', area: 'project', projectId: 'site', copy: { path, branch: 'b', sub: 'apps/web' },
    messages: [{ id: 'asked', role: 'user', text: 'Report', at }, output('answer', '[Report](report.pdf)', at)],
  });
  assert.deepEqual(await w.run('mentions', { id: 'work', projectId: 'site', query: 'pri' }), [{ path: 'src/price.js', dir: false }]);
  assert.equal((await w.run('request_deliveries', { id: 'work', request: 'asked' }))[0]?.state, 'current');
});

test('plain folder deliveries are scoped to the request, and proof expires when the file changes', async () => {
  const folder = temporaryFolder('deliveries');
  const at = Date.now() + 10_000;
  const touch = (path: string, ms: number): void => {
    writeFileSync(join(folder, path), '');
    utimesSync(join(folder, path), new Date(ms), new Date(ms));
  };
  for (const [path, offset] of [['report.pdf', 200], ['sources.md', 300], ['clip.mp4', 400], ['unrelated.txt', 500]] as const) touch(path, at + offset);
  const first = output('first', '[Report](report.pdf) [Sources](sources.md) [Clip](clip.mp4) [Outside](../secret)', at, {
    tools: [{ id: 'inspect', name: 'Read', input: { file_path: 'report.pdf' }, ok: true, started: at + 700, ended: at + 800 }],
  });
  const later = { id: 'later', role: 'user', text: 'Another request', at: at + 2000 } as Message;
  const messages = [first, later, output('other', '[Unrelated](unrelated.txt)', at + 3000)];
  const w = await libraryWorld([{ id: 'site', name: 'Site', path: folder }]);
  w.services.conversations.create({ id: 'work', area: 'project', projectId: 'site', messages: [{ id: 'asked', role: 'user', text: 'Report', at }, ...messages] });
  const read = () => w.run('request_deliveries', { id: 'work', request: 'asked' });
  let rows = await read();
  assert.deepEqual(rows.map((r) => r.path), ['clip.mp4', 'report.pdf', 'sources.md']);
  assert.ok(rows.every((r) => r.state === 'current'));
  assert.equal(rows[1]!.proof?.toolId, 'inspect');
  assert.equal(rows[0]!.proof, null);
  touch('report.pdf', at + 900);
  assert.equal((await read())[1]!.proof, null, 'the read came before the last write');
  touch('report.pdf', at + 4000);
  assert.equal((await read())[1]!.state, 'changed');
  touch('report.pdf', at + 3500);
  const revised = [first, later, output('other', '[Revised](report.pdf)', at + 3000)];
  assert.equal(candidates(folder, revised)[1]!.newer, undefined, 'linking to an older file proves no replacement');
  revised[2]!.tools = [{ id: 'rewrite', name: 'Write', input: { file_path: 'report.pdf' }, ok: true, ended: at + 3600 }];
  w.services.conversations.create({ id: 'again', area: 'project', projectId: 'site', messages: [{ id: 'asked', role: 'user', text: 'Report', at }, ...revised] });
  rows = await w.run('request_deliveries', { id: 'again', request: 'asked' });
  assert.equal(rows[1]!.state, 'superseded');
  assert.equal(rows[1]!.newerMessageId, 'other');
  assert.equal(rows[1]!.proof, null);
  await assert.rejects(w.run('request_deliveries', { id: 'again', request: 'other' }), { key: 'error.messageGone' });
});

test('results, visual pieces and a saved value, commands and mentions', async () => {
  const folder = temporaryFolder('mentions');
  mkdirSync(join(folder, 'src'));
  writeFileSync(join(folder, 'src', 'price.js'), '');
  const w = await libraryWorld([{ id: 'site', name: 'Site', path: folder }]);
  assert.equal(await w.run('results', { id: 'missing' }), null);
  assert.deepEqual(await w.run('mentions', { id: null, projectId: 'site', query: 'pri' }), [{ path: 'src/price.js', dir: false }]);
  assert.deepEqual(await w.run('mentions', { id: null, projectId: null, query: 'pri' }), []);
  w.services.conversations.create({ id: 'c', area: 'chat', messages: [{ id: 'a', role: 'assistant', text: 'Hi', at: 1 }] });
  w.services.conversations.edit('c', 'sessions', (c) => void (c.commands = { codex: [{ name: 'review', skill: false } as never] }));
  assert.deepEqual(await w.run('commands', { id: 'c', vendor: null }), [{ name: 'review', skill: false, vendor: 'codex' }]);
  assert.deepEqual(await w.run('commands', { id: null, vendor: 'claude' }), []);
  // A new chat offers what that AI said last anywhere, though no conversation in memory has it any more.
  Object.assign(w.services.sessions, { advertised: new Map([['claude', [{ name: 'compact', skill: false }]]]) });
  assert.deepEqual(await w.run('commands', { id: null, vendor: null }), [{ name: 'compact', skill: false, vendor: 'claude' }]);
  assert.deepEqual(await w.run('commands', { id: 'c', vendor: null }), [{ name: 'compact', skill: false, vendor: 'claude' }, { name: 'review', skill: false, vendor: 'codex' }]);
  await assert.rejects(w.run('save_piece_value', { id: 'c', messageId: 'a', block: 0, value: 1 }), { key: 'error.messageGone' });
});
