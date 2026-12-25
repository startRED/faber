// What each conversation delivered and spent, in the list and in the two commands that answer it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Message } from '../../../src/shared/model.ts';
import { libraryWorld } from './library/world.ts';

const asked: Message = { id: 'u1', role: 'user', text: 'Fix it', at: 1 };
const edited = (usd: number): Message => ({
  id: 'r2', role: 'assistant', text: 'Done.', at: 2, status: 'done', vendor: 'claude', took: 2000, costUsd: usd,
  tools: [{ id: 'e', name: 'Edit', input: { file_path: 'a.rs' }, ok: true }],
});

test('the list and the results commands carry what each conversation delivered, the most spent first and one project at a time', async () => {
  const w = await libraryWorld([{ id: 'p', name: 'P', path: 'C:/p' }, { id: 'q', name: 'Q', path: 'C:/q' }]);
  for (const [id, projectId, messages] of [['big', 'p', [asked, edited(3)]], ['small', 'p', [asked, edited(0.5)]], ['empty', 'p', []], ['elsewhere', 'q', [asked, edited(9)]]] as const) {
    w.services.conversations.create({ id, area: 'project', projectId, title: id, messages: structuredClone([...messages]) });
    await w.services.conversations.saved(id);
  }
  const listed = w.store.conversations.list();
  assert.equal(listed.find((row) => row.id === 'big')?.results?.delivered.files, 1);
  assert.equal(listed.find((row) => row.id === 'empty')?.results, undefined);
  const one = (await w.run('results', { id: 'small' }))!;
  assert.ok(Math.abs(one.cost.usd - 0.5) < 1e-9);
  assert.equal(await w.run('results', { id: 'empty' }), null);
  const project = await w.run('project_results', { projectId: 'p' });
  assert.deepEqual(project.conversations.map((c) => c.id), ['big', 'small']);
  assert.ok(Math.abs(project.total.cost.usd - 3.5) < 1e-9);
  assert.equal(project.total.delivered.edits, 2);
});
