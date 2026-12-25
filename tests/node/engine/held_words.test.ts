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

test('they are kept too when Faber closes, and a block that is whole still never shows', async () => {
  const closed: unknown[] = [];
  const d = await openDesk({ folder: join(root, 'closing') });
  Object.assign(d.s.plans, { closed: (...args: unknown[]) => void closed.push(args) });
  const written = async (text: string): Promise<string> => {
    const { id } = await d.working('project');
    d.says(id, { type: 'text', text });
    return id;
  };
  const quoted = await written('The mark looks like this:\n```\n<|faber-wrap-up|>\n```\nand the reply goes on.');
  const between = await written('<|faber-wrap-up|>The whole answer.');
  const block = await written('Done.\n<|faber-wrap-up|>\n{"outcome":"done"}\n<|/faber-wrap-up|>');
  await d.engine.stop();
  const kept = (id: string) => [d.lastOf(id).text, d.lastOf(id).status, d.lastOf(id).closed];
  assert.deepEqual(kept(quoted), ['The mark looks like this:\n```\n<|faber-wrap-up|>\n```\nand the reply goes on.', 'stopped', true]);
  assert.match(d.lastOf(between).text, /The whole answer\./);
  assert.deepEqual(kept(block), ['Done.\n', 'stopped', true]);
  assert.deepEqual(closed, [], 'a reply that was cut concludes nothing');
});
