// A request that was denied and kept: the person's next message answers it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('parked-next');

test('the next message takes the conversation off the needs-you list and the reply keeps its note', async () => {
  const d = await openDesk({ folder: join(root, 'desk') });
  const { id, turn } = await d.working();
  d.says(id, { type: 'parked', toolUseId: 'a', tool: 'Write', input: { file_path: '/work/a' } });
  d.done(id);
  await settled();
  const running = () => d.s.turns.running().items.filter((item) => item.conversationId === id);
  assert.equal(running()[0]?.state, 'needsYou');
  d.s.conversations.append(id, [{ id: 'later', role: 'user', text: 'go ahead', at: 9 }]);
  d.s.turns.show(id, turn.reply, true);
  d.clock.tick(40);
  assert.deepEqual(running(), []);
  assert.equal(d.s.conversations.get(id)?.messages.find((m) => m.id === turn.reply)?.parked?.length, 1);
});
