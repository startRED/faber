// The last words of a project's reply wait while they may be a closing block: a reply cut short still shows them.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('held-words');

test('a reply that a fatal error cuts keeps the words that were held back', async () => {
  const d = await openDesk({ folder: join(root, 'desk') });
  const { id } = await d.working('project');
  d.says(id, { type: 'text', text: 'Earlier <' });
  d.says(id, { type: 'error', message: 'error.driverStopped', fatal: true });
  await settled();
  assert.equal(d.s.conversations.get(id)?.messages.at(-1)?.text, 'Earlier <');
});

test('they are kept too when another agent goes on with the reply, and when Faber ends it', async (t) => {
  const d = await openDesk({ folder: join(root, 'moves') });
  t.after(() => d.engine.stop());
  const text = (id: string): string | undefined => d.s.conversations.get(id)?.messages.at(-1)?.text;
  Object.assign(d.s.routing, { recover: async () => true });
  const { id } = await d.working('project');
  d.says(id, { type: 'text', text: 'Earlier <|faber-wrap-up|>the answer itself' });
  assert.equal(text(id), 'Earlier ', 'held back');
  d.says(id, { type: 'error', message: "You've hit your limit · resets 3pm", fatal: true });
  assert.match(text(id) ?? '', /^Earlier .*the answer itself$/);

  const other = await d.working('project');
  d.says(other.id, { type: 'text', text: 'Earlier <' });
  d.s.turns.fail({ conversation: other.id, reply: d.lastOf(other.id).id }, 'error.driverStopped');
  assert.equal(text(other.id), 'Earlier <');
});
