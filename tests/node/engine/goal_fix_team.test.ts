// What a fix Faber started may ask of other conversations, and what happens once the day's money for fixes is gone.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { plans } from '../../../src/engine/plans.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { newMessage } from '../../../src/core/model.ts';
import { temporaryFolder } from '../temp.ts';
import { type Desk, openDesk, settled, until } from './support/desk.ts';
import { crewDesk } from './support/helpers.ts';

const open = async (t: TestContext) => {
  const money = { out: false };
  const capped: string[] = [];
  const goals = (_s: Services) => ({ port: { watched: () => null, reviewed: () => {}, spent: () => {}, goalRunning: () => false, outOfMoney: () => money.out, capped: (id: string) => void capped.push(id) } as never });
  const d = await openDesk({ folder: temporaryFolder('goal-team'), replaced: { siblings, plans, goals } });
  t.after(() => d.engine.stop());
  d.around.automatic.add('siblings');
  return { d, money, capped };
};
const calls = async (d: Desk, id: string, input: unknown): Promise<{ ok: boolean; text: string }> => {
  const before = d.commands.length;
  d.says(id, { type: 'conversationCall', id: `call-${before}`, input });
  const answer = () => d.commands.slice(before).find(({ command }) => command.kind === 'helperReply')?.command;
  await until(answer);
  return answer() as { ok: boolean; text: string };
};
const childOf = (d: Desk, lead: string) => [...d.s.conversations.loaded()].find((c) => c.startedBy === lead)!;

test('a fix asks only the conversations it started, and what it starts is held to the same money', async (t) => {
  const { d } = await open(t);
  const other = d.s.conversations.create({ area: 'project', projectId: 'p', title: 'Mine', choice: { vendor: 'claude' }, messages: [newMessage('q', 'user', 'hello', 1)] }).id;
  const { id } = await d.working('project', { goalFix: 'p' });
  const refused = await calls(d, id, { action: 'ask', id: other, message: 'please work on this' });
  assert.ok(!refused.ok && refused.text.includes('only the conversations it started'), refused.text);
  const started = await calls(d, id, { title: 'Docs', brief: 'Write the docs.' });
  assert.ok(started.ok, started.text);
  const child = childOf(d, id);
  assert.equal(child.goalFix, 'p');
  const own = await calls(d, id, { action: 'ask', id: child.id, message: 'how far are you?' });
  assert.ok(own.ok, own.text);
});

test('once the money is gone a fix starts no conversation, and its agent is told the limit', async (t) => {
  const { d, money } = await open(t);
  const { id } = await d.working('project', { goalFix: 'p' });
  money.out = true;
  const refused = await calls(d, id, { title: 'Docs', brief: 'Write the docs.' });
  assert.ok(!refused.ok && refused.text.includes('limit'), refused.text);
  assert.equal(childOf(d, id), undefined);
});

test("a child's report that the cap refuses leaves the parent's reply the reason, and sends its agent nothing", async (t) => {
  const { d, money, capped } = await open(t);
  const { id } = await d.working('project', { goalFix: 'p' });
  await calls(d, id, { title: 'Docs', brief: 'Write the docs.' });
  const child = childOf(d, id);
  await until(() => d.s.turns.current(child.id)?.sid);
  d.done(id);
  await settled();
  money.out = true;
  const sent = d.commands.filter(({ command }) => command.kind === 'send').length;
  d.says(child.id, { type: 'text', text: 'The docs are written.' });
  d.done(child.id);
  await until(() => capped.length > 0);
  assert.deepEqual(capped, [id]);
  assert.equal(d.commands.filter(({ command }) => command.kind === 'send').length, sent);
});

test('once the money is gone a fix starts no helper either', async (t) => {
  let out = false;
  const d = await crewDesk(t, { replaced: { goals: () => ({ port: { watched: () => null, reviewed: () => {}, spent: () => {}, goalRunning: () => false, outOfMoney: () => out } as never }) } });
  const { id } = await d.working('project', { goalFix: 'p', plan: { at: 1, steps: [] } as never });
  out = true;
  d.asks(id, 'h0', d.piece(0));
  await until(() => d.replies().length > 0);
  assert.equal(d.opened.length, 0);
  assert.match(d.replies()[0]![2], /limit/);
});
