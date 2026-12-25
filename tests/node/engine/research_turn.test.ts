// `/research` through a whole turn: what the CLI gets, and what happens when it may not run. Ported from `send_admission.rs`
// and `engine/tests/engine.rs`.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { type Desk, keyOf, openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('research-turn');
let desks = 0;
const desk = (): Promise<Desk> => openDesk({ folder: join(root, `${(desks += 1)}`), settings: { permissions: 'dontAsk' } });
const ask = (d: Desk, text: string, conversationId: string | null = null): Promise<unknown> => d.call('send', { req: { conversationId, area: 'chat', projectId: null, text, images: [], files: [], choice: { vendor: 'claude' } }, access: null } as never);
const sent = (d: Desk): string[] => d.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));

test('the question goes to the CLI without its command, in Plan', async () => {
  const d = await desk();
  const id = (await ask(d, '/research Which batteries last longer?')) as string;
  await settled();
  assert.equal(d.s.conversations.get(id)?.messages[0]?.text, '/research Which batteries last longer?', 'the person’s words stay');
  assert.ok(sent(d)[0]?.includes('Which batteries last longer?') && !sent(d)[0]?.includes('/research'));
  assert.equal(d.live.get(id)?.permissions, 'plan');
  assert.equal(d.disk.get(id)?.access?.level, 'plan');
});

test('what may not run is refused before anything starts', async () => {
  const d = await desk();
  assert.equal(await keyOf(ask(d, '/research ')), 'error.research.question');
  await d.s.store.settings.change((now) => ({ ...now, webSearch: 'off' }));
  assert.equal(await keyOf(ask(d, '/research batteries')), 'error.research.searchOff');
  assert.equal(d.live.size, 0);
  assert.equal([...d.s.conversations.loaded()].length, 0);
});

test('a save that fails leaves the level, the grants and the others at work', async () => {
  const d = await desk();
  const other = await d.working('chat', { allowAlways: ['Read'] });
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' }, allowAlways: ['Read'] });
  await d.s.conversations.saved(id);
  d.failing.saves = true;
  assert.notEqual(await keyOf(ask(d, '/research compare the choices', id)), 'ok');
  assert.equal(d.s.approvals.mode(id), 'dontAsk');
  assert.deepEqual(d.s.conversations.get(id)?.allowAlways, ['Read']);
  assert.equal(d.s.conversations.get(id)?.messages.length, 0);
  assert.deepEqual(d.loose, []);
  assert.ok(d.live.has(other.id));
});

test('one that waited while the web was turned off says why on its reply, and halts Keep going', async () => {
  const d = await desk();
  const { id } = await d.working();
  await ask(d, '/research batteries', id);
  const turnId = d.s.conversations.get(id)?.queued?.[0]?.id as string;
  assert.equal(await keyOf(d.call('edit_queued', { id, turnId, text: '/research ' })), 'error.research.question');
  await d.call('send_queued', { id, turnId, cut: false });
  assert.equal(d.s.conversations.get(id)?.queued?.length, 1, 'it never joins the turn under way');
  assert.equal(d.s.approvals.mode(id), 'dontAsk', 'Plan starts with its own turn');
  await d.call('interrupt', { id });
  d.done(id, false);
  await settled();
  await d.s.store.settings.change((now) => ({ ...now, webSearch: 'off' }));
  const starts = sent(d).length;
  if (d.s.conversations.get(id)?.queued?.length) await keyOf(d.call('send_queued', { id, turnId, cut: false }));
  await settled();
  assert.equal(d.lastOf(id).status, 'error');
  assert.equal(d.lastOf(id).error, 'error.research.searchOff');
  assert.equal(d.s.conversations.get(id)?.queued?.length ?? 0, 0);
  assert.equal(sent(d).length, starts, 'no CLI heard of it');
});
