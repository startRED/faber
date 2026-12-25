// The end of a turn and the message that waits behind it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SendRequest } from '../../../src/shared/engine.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

const asks = (text: string, conversationId?: string): SendRequest =>
  ({ area: 'chat', text, images: [], files: [], choice: { vendor: 'claude' }, ...(conversationId && { conversationId }) }) as SendRequest;

test('the end of a turn sends the waiting message once when there is nothing to check, also if the end is said twice', async () => {
  const d = await openDesk({ folder: temporaryFolder('queue-drains'), settings: { permissions: 'ask' } });
  const id = await d.s.turns.send(asks('Start'));
  await until(() => d.s.turns.current(id)?.sid);
  await settled();
  // A message left waiting behind the running turn, as one is when the CLI takes nothing between steps.
  d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'queued', text: 'Follow up', choice: { vendor: 'claude' }, at: 1 }] as never));
  assert.equal(d.s.conversations.get(id)?.queued?.length, 1);
  const sent = () => d.commands.flatMap(({ command }) => (command.kind === 'send' || command.kind === 'steer' ? [command.turn.text] : []));
  const followed = () => sent().filter((text) => text.includes('Follow up'));
  d.done(id);
  await until(() => followed().length > 0);
  await settled();
  d.done(id);
  await settled();
  assert.equal(followed().length, 1);
  assert.equal(d.s.conversations.get(id)?.queued?.length ?? 0, 0);
  assert.equal(d.s.conversations.get(id)?.messages.filter((m) => m.role === 'user' && m.text === 'Follow up').length, 1);
  await d.engine.stop();
});
