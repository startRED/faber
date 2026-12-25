// What a job counts around Keep going: the cost of conversations it started and of side questions, the AI an agent picks for
// one of them, and a correction after a done box. Ported from `engine/tests/keep_going.rs`.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Plans } from '../../../src/contract/ports.ts';
import { resultKind } from '../../../src/core/conversation_state.ts';
import { newMessage } from '../../../src/core/model.ts';
import { plans } from '../../../src/engine/plans.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { counts } from '../../../src/store/method_log.ts';
import type { Conversation, Message, WrapUp } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, type DeskOptions, keyOf, openDesk, settled, until } from './support/desk.ts';
import { crewDesk } from './support/helpers.ts';

const root = temporaryFolder('keep-going-jobs');
let count = 0;
const desk = async (t: TestContext, more: Partial<DeskOptions> = {}): Promise<Desk> => {
  const d = await openDesk({ folder: join(root, `${(count += 1)}`), ...more, replaced: { plans, ...more.replaced } });
  t.after(() => d.engine.stop());
  return d;
};
const estimate = { cents: 100, base: 0, economy: false };
const port = (d: Desk): Plans => d.s.plans;
const saved = (more: Partial<Conversation>): Conversation => ({ id: 'lead', area: 'project', projectId: 'p', title: 'Work', choice: { vendor: 'claude' }, createdAt: 1, updatedAt: 1, messages: [], ...more }) as Conversation;

test('the cost of a started conversation reaches a lead that is only on disk', async (t) => {
  const d = await desk(t, { disk: new Map([['lead', saved({ estimate })]]) });
  const { id } = await d.working('project');
  d.s.conversations.edit(id, 'siblings', (r) => void (r.startedBy = 'lead'));
  assert.equal(d.s.conversations.get('lead'), undefined, 'the lead is only on disk');
  port(d).spend(id, 1.4);
  await until(() => d.s.conversations.get('lead')?.spentUsd === 1.4);
});

test('an estimate saved before economy mode loads with it off, and a conversation without one has none', async (t) => {
  const d = await desk(t, { disk: new Map([['lead', saved({ estimate: { cents: 100, base: 0 } as never })], ['bare', saved({ id: 'bare' })]]) });
  await d.s.conversations.open('lead');
  await d.s.conversations.open('bare');
  assert.deepEqual([port(d).economy('lead'), port(d).economy('bare')], [false, false]);
  port(d).spend('lead', 1.6);
  port(d).spend('bare', 1.6);
  assert.deepEqual([port(d).economy('lead'), port(d).economy('bare'), d.s.conversations.get('bare')?.estimate], [true, false, undefined]);
});

test('a question on the side adds its cost to the job and can pass its estimate', async (t) => {
  const d = await crewDesk(t, { replaced: { plans } });
  d.around.vendors = ['claude', 'codex'];
  const done: Message = { ...newMessage('r1', 'assistant', 'It is fixed.', 2), vendor: 'codex', status: 'done' };
  const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'codex' }, estimate, messages: [newMessage('q1', 'user', 'Fix it.', 1), done] });
  await d.call('ask_aside', { id, question: 'Why that file?' });
  d.opened[0]?.says({ type: 'text', text: 'It holds the limit.' });
  d.opened[0]?.done(1.6);
  await settled();
  const c = d.s.conversations.get(id);
  assert.deepEqual([c?.spentUsd, c?.estimate?.economy], [1.6, true]);
});

test('a done box does not conclude a request whose plan still has a step to do', () => {
  const reply: Message = { ...newMessage('r', 'assistant', 'Done.', 2), status: 'done', wrapUp: { recap: 'x', outcome: 'done', done: true } as WrapUp };
  const c = (state: 'pending' | 'done') => saved({ messages: [newMessage('q', 'user', 'Fix it.', 1), reply], plan: { at: 1, steps: [{ text: 'Check login', state }] } });
  assert.equal(resultKind(c('pending')), 'unconcluded');
  assert.equal(resultKind(c('done')), 'done');
});

test('a message right after a done box counts one correction, and a send that was refused counts none', async (t) => {
  const d = await desk(t);
  const { id } = await d.working('project');
  d.s.conversations.message(id, d.lastOf(id).id, (m) => void (m.wrapUp = { recap: 'x', outcome: 'done', done: true } as WrapUp));
  d.says(id, { type: 'text', text: 'All fixed.' });
  d.done(id);
  await settled();
  const follow = (files: unknown[]) => d.s.turns.send({ conversationId: id, area: 'project', projectId: null, text: 'The button is still wrong', images: [], files, choice: { vendor: 'claude' } } as never);
  // The count is kept only for a project on the list.
  writeFileSync(join(d.dataDir, 'projects.json'), JSON.stringify([{ id: 'p' }]));
  const count = () => counts(d.dataDir, 'p');
  assert.equal(await keyOf(follow([{ name: '.npmrc', base64: 'c3ludGhldGlj' }])), 'error.projectSandbox');
  await settled();
  assert.equal((await count()).corrected, 0);
  await follow([]);
  let now = await count();
  for (let i = 0; i < 200 && now.corrected === 0; i += 1) {
    await new Promise((next) => setTimeout(next, 5));
    now = await count();
  }
  assert.equal(now.corrected, 1);
});

test('the AI an agent names runs the conversation it starts, auto stays Auto and unnamed is the lead’s own', async (t) => {
  const d = await desk(t, { replaced: { siblings } });
  d.around.vendors = ['claude', 'codex'];
  const { id } = await d.working('project', { choice: { vendor: 'claude' } });
  const start = async (title: string, more: Record<string, string>) => {
    const before = d.commands.length;
    d.says(id, { type: 'conversationCall', id: `call-${before}`, input: { title, brief: 'Read the notes', ...more } });
    await until(() => d.commands.slice(before).some(({ command }) => command.kind === 'helperReply'));
    return [...d.s.conversations.loaded()].find((c) => c.title === title)?.choice?.vendor;
  };
  assert.equal(await start('Review', { ai: 'codex' }), 'codex');
  assert.equal(await start('Docs', { ai: 'auto' }), 'auto');
  assert.equal(await start('Notes', {}), 'claude');
  assert.equal(d.s.conversations.get(id)?.choice?.vendor, 'claude');
});
