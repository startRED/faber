import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { around, sentTexts, serverPart } from '../../../src/engine/sent.ts';
import { joins } from '../../../src/engine/turns/queue.ts';
import { researchQuestion } from '../../../src/engine/turns/research.ts';

test('only what Faber added around the words is kept', () => {
  assert.deepEqual(around('fix the bug', '[Faber action plan]\n\nfix the bug\n\nAttached files: - a.pdf'), [
    { kind: 'before', text: '[Faber action plan]' },
    { kind: 'after', text: 'Attached files: - a.pdf' },
  ]);
  assert.deepEqual(around('fix the bug', 'fix the bug'), []);
  assert.deepEqual(around(undefined, 'Go ahead with the plan.'), [{ kind: 'byFaber', text: 'Go ahead with the plan.' }]);
  assert.deepEqual(around('/research why is it slow', 'why is it slow'), []);
});

test('words a note repeats leave the whole message', () => {
  const sent = "ok\n\nAnswer in the person's language: ok";
  assert.deepEqual(around('ok', sent), [{ kind: 'message', text: sent }]);
});

test('a server is told by name and program or host alone', () => {
  const launch = { name: 'own-docs', command: 'C:/tools/node.exe', args: ['--token=s3cret'], env: { KEY: 's3cret' } };
  assert.deepEqual(serverPart(launch), { kind: 'server', name: 'own-docs', text: 'node.exe' });
  const remote = { url: 'https://user:s3cret@example.test/mcp/s3cret?key=s3cret', headers: { Authorization: 's3cret' } };
  assert.deepEqual(serverPart({ ...launch, remote }), { kind: 'server', name: 'own-docs', text: 'example.test' });
});

test('texts are files named by their content, cut at a character, copied with a branch and gone with the conversation', async (t) => {
  const dir = await mkdtemp(join(process.env['FABER_TEST_TMP'] ?? tmpdir(), 'sent-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const texts = sentTexts(dir);
  const long = 'é'.repeat(40_000);
  const parts = await texts.keep('one', [{ kind: 'before', text: 'note' }, { kind: 'mode', name: 'ask' }, { kind: 'message', text: long }, { kind: 'after', text: 'note' }]);
  assert.deepEqual(parts.map(({ kind, name, cut }) => ({ kind, name, cut })), [
    { kind: 'before', name: undefined, cut: undefined },
    { kind: 'mode', name: 'ask', cut: undefined },
    { kind: 'message', name: undefined, cut: true },
    { kind: 'after', name: undefined, cut: undefined },
  ]);
  assert.equal((await readdir(join(dir, 'sent', 'one'))).length, 2);
  assert.equal(await texts.read('one', parts[2]!.text!), long.slice(0, 32 * 1024));
  await texts.copy('one', 'two', [{ sent: parts } as never]);
  await texts.forget('one');
  await assert.rejects(texts.read('one', parts[0]!.text!), { key: 'error.sent.gone' });
  assert.equal(await texts.read('two', parts[0]!.text!), 'note');
  for (const [id, text] of [['..', parts[0]!.text!], ['two', '../two/x'], ['', 'x']] as const) await assert.rejects(texts.read(id, text), { key: 'error.sent.gone' });
  assert.deepEqual(await texts.keep('../out', [{ kind: 'before', text: 'x' }]), []);
});

test('a research question is told from its command, and never joins a running turn', () => {
  assert.equal(researchQuestion('/research  why'), 'why');
  assert.equal(researchQuestion('/research'), '');
  assert.equal(researchQuestion('/researcher'), undefined);
  const live = { vendor: 'claude', model: 'claude-opus-5-6', effort: 'medium' } as never;
  const queued = (text: string) => ({ id: 'q', text, at: 0, choice: { vendor: 'claude' as const } });
  const c = { messages: [], queued: [] } as never;
  assert.equal(joins(c, queued('why'), live), true);
  assert.equal(joins(c, queued('/research why'), live), false);
});
