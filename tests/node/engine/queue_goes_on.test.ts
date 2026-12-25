// What goes on with a reply that was cut goes before the messages that wait; anything else Faber says stands behind them.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('queue-goes-on');
let desks = 0;

test('after an update or a crash the cut reply goes on before the waiting message; anything else waits behind it', async () => {
  for (const why of ['wake.updated', 'wake.resumed', 'wake.asked'] as const) {
    const d = await openDesk({ folder: join(root, String((desks += 1))) });
    const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor: 'claude' } });
    d.s.conversations.edit(id, 'turns', (c) => void (c.queued = [{ id: 'mine', text: 'My next request', choice: { vendor: 'claude' }, at: 1 }]));
    await d.s.turns.sendByItself(id, 'Go on.', { why });
    await settled();
    const sent = d.s.conversations.get(id)?.messages.filter((m) => m.role === 'user').map((m) => m.wake?.why ?? m.id) ?? [];
    assert.equal(sent[0], why === 'wake.asked' ? 'mine' : why, why);
  }
});
