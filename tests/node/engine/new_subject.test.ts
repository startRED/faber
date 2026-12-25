// The name Faber gave a conversation follows its subject, by the router's own read of a later message; a name the person gave
// stays. The real routing, turns and conversations. Ported from `title_follows_a_clearly_new_subject_only_while_it_is_fabers_own`.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { SideQuestion } from '../../../src/contract/ports.ts';
import { temporaryFolder } from '../temp.ts';
import { settled, until } from './support/desk.ts';
import { quotaDesk, type QuotaDesk } from './support/quota_desk.ts';

const READ = { kind: 'chat', difficulty: 'medium', check: 'glance', scope: 'tight', confidence: 0.95, size: 'small', risk: 'low' };
/** A chat about a login page, named by Faber, whose second message the router reads as this. */
const chat = async (): Promise<{ d: QuotaDesk; id: string; next: (text: string, read: object) => Promise<string | undefined> }> => {
  const d = await quotaDesk(temporaryFolder('new-subject'));
  for (const name of ['title', 'readDraft']) d.around.automatic.add(name);
  let said: object = { ...READ, title: 'Fix the login page' };
  let reads = 0;
  Object.assign(d.s.sessions, { ask: async (question: SideQuestion) => (question.part === 'title' ? null : ((reads += 1), JSON.stringify(said))) });
  const id = d.chat({ choice: { vendor: 'auto' } });
  const next = async (text: string, read: object): Promise<string | undefined> => {
    said = { ...READ, ...read };
    // A later message waits for nobody: it is read while the person types it.
    const before = reads;
    await d.call('route_draft', { req: { conversationId: id, area: 'chat', projectId: null, choice: { vendor: 'auto' } }, text } as never);
    await until(() => reads > before);
    await settled();
    await d.send(id, text, 'auto');
    // An end said before its session answers the turn would be nobody's.
    await until(() => d.live.has(id) && d.s.turns.current(id)?.sid === d.live.get(id)?.sid);
    d.done(id);
    await until(() => d.s.turns.current(id) === undefined);
    await settled();
    return d.s.conversations.get(id)?.title;
  };
  assert.equal(await next('Please make the login page work again', { title: '"Fix the login page"', new_subject: true }), 'Fix the login page');
  return { d, id, next };
};

test('a message about something else renames the conversation, and one that goes on does not', async () => {
  const { d, id, next } = await chat();
  assert.equal(await next('And its password field too, with the same rules', { title: 'Password field rules', new_subject: false }), 'Fix the login page');
  assert.equal(await next('Plan my trip to Lisbon, four days in the spring', { title: '"Plan a Lisbon trip"', new_subject: true }), 'Plan a Lisbon trip');
  assert.equal(await next('Now write a poem about the sea for my mother', { new_subject: true }), 'Plan a Lisbon trip', 'the read gave no name');
  d.around.automatic.delete('title');
  assert.equal(await next('Explain how a bicycle stays up when it moves', { title: 'Bicycles', new_subject: true }), 'Plan a Lisbon trip', 'turned off');
  assert.equal(d.s.conversations.get(id)?.titledByFaber, true);
});

test('a name the person gave stays', async () => {
  const { d, id, next } = await chat();
  await d.call('rename', { id, title: 'My own name' });
  assert.equal(await next('Plan my trip to Lisbon, four days in the spring', { title: 'Plan a Lisbon trip', new_subject: true }), 'My own name');
});
