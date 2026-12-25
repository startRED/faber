import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { projectSummary } from '../../../src/engine/project_summary.ts';
import type { Message } from '../../../src/shared/model.ts';
import { keyOf, openDesk } from './support/desk.ts';

const deskOf = async (t: TestContext) => {
  const folder = await mkdtemp(join(process.env['FABER_TEST_TMP'] ?? tmpdir(), 'summary-'));
  const desk = await openDesk({ folder });
  t.after(async () => {
    await desk.engine.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });
  await desk.s.store.projects.change((all) => [...all, { ...all[0]!, id: 'other', name: 'Other' }]);
  const { id: from } = desk.s.conversations.create({
    area: 'project', projectId: 'p',
    messages: [
      { id: 'original', role: 'user', text: 'Private source text', at: 1, attachments: ['source.pdf'] },
      { id: 'answer', role: 'assistant', text: 'Private too', at: 2, status: 'streaming' },
    ] as Message[],
  });
  const asked = { sourceId: from, sourceMessage: 'original', projectId: 'other', summary: ' Approved ', choice: { vendor: 'claude' } } as const;
  const go = async (more: object = {}): Promise<string> => (await projectSummary(desk.s).handlers?.continue_project_summary?.({ ...asked, ...more } as never, { outside: false, checkRevoked: () => {} })) as string;
  return { desk, from, go };
};

test('the other project gets only the summary, with a link to the message it came from', async (t) => {
  const { desk, from, go } = await deskOf(t);
  const id = await go();
  const saved = desk.disk.get(id);
  assert.deepEqual([saved?.projectId, saved?.branchOf, saved?.summaryOrigin], ['other', undefined, { conversationId: from, messageId: 'original' }]);
  assert.deepEqual([saved?.messages[0]?.text, saved?.messages[0]?.attachments ?? []], ['Approved', []]);
  assert.ok(!JSON.stringify(saved).includes('Private'));
});

test('a summary that cannot go is refused, and leaves no conversation behind', async (t) => {
  const { desk, go } = await deskOf(t);
  const count = (): number => [...desk.s.conversations.loaded()].length;
  const before = count();
  const { id: chat } = desk.s.conversations.create({ area: 'chat', messages: [{ id: 'original', role: 'user', text: 'x', at: 1 }] as Message[] });
  const refused: Record<string, object> = {
    empty: { summary: '  ' },
    'a command of the CLI': { summary: '/clear' },
    'too long, in bytes': { summary: 'é'.repeat(2_001) },
    'the same project': { projectId: 'p' },
    'a message still being written': { sourceMessage: 'answer' },
    'no such message': { sourceMessage: 'gone' },
    'a chat': { sourceId: chat },
  };
  for (const [what, more] of Object.entries(refused)) assert.equal(await keyOf(go(more)), 'error.session.refused', what);
  assert.equal(await keyOf(go({ sourceId: 'gone' })), 'error.conversationGone');
  await desk.s.projects.edit('other', (p) => ({ ...p, paused: true }));
  assert.equal(await keyOf(go()), 'reason.project.paused');
  await desk.s.projects.edit('other', (p) => ({ ...p, paused: false }));
  // The first save fails: the conversation made for it goes too.
  desk.failing.saves = true;
  assert.equal(await keyOf(go()), 'error.chat.saveFailed');
  assert.equal(count(), before + 1);
  assert.equal(await go({ summary: 'é'.repeat(2_000) }).catch(() => 'refused'), 'refused');
  desk.failing.saves = false;
  assert.notEqual(await go({ summary: 'é'.repeat(2_000) }), '');
});
