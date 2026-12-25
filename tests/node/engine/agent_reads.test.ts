import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app } from '../../../src/engine/app.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk } from './support/desk.ts';

test('an agent that opens a conversation leaves the person’s temporary chat, its draft and its queue as they were', async () => {
  const d = await openDesk({ folder: temporaryFolder('agent-reads') });
  const temporary = d.s.conversations.create({ area: 'chat', temporary: true, messages: [{ id: 'draft', role: 'user', text: 'Keep my draft', at: 1 }], queued: [{ id: 'pending', text: 'Keep pending work', choice: { vendor: 'auto' }, at: 1 }] });
  const owner = d.s.conversations.create({ area: 'chat', messages: [{ id: 'm', role: 'user', text: 'Mine', at: 1 }] });
  const open = app(d.s).handlers?.app_control_open;
  assert.ok(open);
  const shown = (await open({ id: owner.id }, { outside: true, checkRevoked: () => {} })) as { messages: unknown[] };
  assert.equal(shown.messages.length, 1);
  const kept = d.s.conversations.get(temporary.id);
  assert.equal(kept?.messages[0]?.text, 'Keep my draft');
  assert.equal(kept?.queued?.[0]?.text, 'Keep pending work');
});
