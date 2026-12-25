// The slash commands offered: the conversation's own list for an AI, else the list that AI last announced elsewhere.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { libraryWorld } from './world.ts';

test('each AI offers the conversation’s own commands, else its last announced list, and an announced empty list stays empty', async () => {
  const w = await libraryWorld();
  const chats = w.services.conversations;
  const talk = (id: string, commands: Record<string, string[]>) => {
    chats.create({ id, area: 'chat', messages: [] });
    chats.edit(id, 'sessions', (c) => void (c.commands = Object.fromEntries(Object.entries(commands).map(([vendor, names]) => [vendor, names.map((name) => ({ name, skill: true }))]))));
  };
  // What the sessions of each AI last announced, in whichever conversation.
  Object.assign(w.services.sessions, { advertised: new Map([['codex', [{ name: 'other-ai', skill: true }]], ['claude', [{ name: 'latest', skill: true }]]]) });
  talk('mine', { claude: ['own'] });
  const names = async (id: string | null, vendor: 'claude' | 'codex' | null = null) => (await w.run('commands', { id, vendor })).map((c) => `${c.vendor}:${c.name}`);
  assert.deepEqual(await names('mine'), ['claude:own', 'codex:other-ai']);
  assert.deepEqual(await names('mine', 'codex'), ['codex:other-ai']);
  chats.edit('mine', 'sessions', (c) => void (c.commands = { claude: [] }));
  assert.deepEqual(await names('mine'), ['codex:other-ai']);
  assert.deepEqual(await names('mine', 'claude'), []);
});
