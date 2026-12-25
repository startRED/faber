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
