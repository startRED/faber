// Conversation files written by an older Faber, without fields that came later.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { libraryWorld } from './library/world.ts';

/** No cost base, no cache counters, no acts and no pace. */
const OLD = {
  id: 'old', area: 'chat', title: 'Sky', createdAt: 1, updatedAt: 2, sessions: { claude: 'kept' },
  messages: [
    { id: 'u', role: 'user', text: 'Why is the sky blue?', at: 1 },
    { id: 'a', role: 'assistant', text: 'It scatters.', at: 2, status: 'done', vendor: 'claude', inputTokens: 5, outputTokens: 7 },
  ],
};

test('a conversation saved before the cost base, the cache counters, the acts and the pace existed still opens, and gains none of them', async () => {
  const w = await libraryWorld();
  const first = w.services.conversations.create({ id: 'first', area: 'chat' });
  await w.services.conversations.saved(first.id);
  const file = join(w.dataDir, 'conversations', 'old.json');
  writeFileSync(file, JSON.stringify(OLD));
  await w.store.refresh();
  const open = await w.services.conversations.open('old');
  assert.equal(open.messages.length, 2);
  assert.equal(open.sessions.claude, 'kept');
  assert.equal(open.costBase, undefined);
  for (const message of open.messages) for (const name of ['acts', 'pace', 'cacheReadTokens', 'cacheWriteTokens', 'cacheWrite1hTokens', 'incomplete']) assert.equal(name in message, false, name);
  w.services.conversations.edit('old', 'library', (c) => void ((c as { title: string }).title = 'Renamed'));
  await w.services.conversations.saved('old');
  const saved = readFileSync(file, 'utf8');
  assert.ok(saved.includes('Renamed'));
  for (const name of ['"acts"', '"pace"', '"costBase":{"', '"cacheReadTokens"']) assert.ok(!saved.includes(name), name);
});
