// pick_up.rs: a session started in a terminal becomes one project conversation that resumes it, and its first Auto message
// goes to its own CLI.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownCli, pickUpPart } from '../../../../src/engine/pick_up.ts';
import type { Services } from '../../../../src/contract/ports.ts';
import type { CliSession } from '../../../../src/shared/model.ts';
import { libraryWorld } from './world.ts';

const session: CliSession = { vendor: 'codex', id: 'thread-1', title: 'a'.repeat(80), model: 'gone-model', updatedAt: 5 };

test('a picked up session is one conversation, with a model the account still offers', async () => {
  const w = await libraryWorld([{ id: 'site', name: 'Site', path: 'x' }]);
  const services = Object.assign(Object.create(w.services) as Services, {
    projects: { paused: () => false, folder: async () => 'x' },
    routing: { codexModels: () => [{ id: 'new-model', label: 'New', isDefault: true }] },
    launcher: { cli: () => ({ command: 'codex', prefix: [] }) },
  });
  const { handlers } = pickUpPart(services);
  const call = { outside: false, checkRevoked: () => {} };
  const id = await handlers.pick_up!({ projectId: 'site', session }, call);
  assert.equal(await handlers.pick_up!({ projectId: 'site', session }, call), id, 'the same session opens the same conversation');
  const c = w.services.conversations.get(id as string)!;
  assert.equal(c.title, 'a'.repeat(60));
  assert.deepEqual(c.sessions, { codex: 'thread-1' });
  assert.deepEqual(c.choice, { vendor: 'codex', model: 'new-model' });
  const sent = ownCli(services, { conversationId: id as string, area: 'project', text: 'go on', choice: { vendor: 'auto' } } as never);
  assert.deepEqual(sent.choice, { vendor: 'codex', model: 'new-model' });
  await assert.rejects(handlers.pick_up!({ projectId: 'none', session }, call) as Promise<unknown>, { key: 'error.projectGone' });
});
