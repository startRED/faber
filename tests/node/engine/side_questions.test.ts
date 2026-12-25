// What Faber asks a model on the side: who reads for the router and who names a conversation, on what, and how closed in.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SideQuestion } from '../../../src/contract/ports.ts';
import { naming } from '../../../src/engine/turns/naming.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';
import { recordedStart } from './support/recorded_start.ts';

test("the Codex router runs in a process of its own, isolated, whatever mode the conversations follow", async () => {
  const { d, opened } = await recordedStart('codex', { area: 'chat', settings: { permissions: 'dontAsk' } });
  await until(() => opened.length > 0);
  const stop = new AbortController();
  void d.s.sessions.ask({ vendor: 'codex', model: 'gpt-6-luna', effort: 'low', instructions: 'Route.', text: 'why', part: 'router', withinMs: 1000, stop: stop.signal });
  await until(() => opened.length > 1);
  stop.abort();
  assert.deepEqual(opened.map((o) => [o.launch.permissions, o.launch.instructions]), [['dontAsk', undefined], ['isolated', 'Route.']]);
});

test('a conversation is named by the cheapest model that may be asked, at low effort, and its spend is for the title', async () => {
  for (const [vendor, model] of [['codex', 'gpt-6-luna'], ['claude', 'claude-haiku-5-5']] as const) {
    const d = await openDesk({ folder: temporaryFolder('title'), vendor });
    const asked: SideQuestion[] = [];
    d.around.automatic.add('title');
    Object.assign(d.s.routing, { vendors: () => [vendor], codexModels: () => [{ id: 'gpt-6-luna' }, { id: 'gpt-6.1-sol' }] });
    Object.assign(d.s.sessions, { ask: async (question: SideQuestion) => (asked.push(question), '"Blue sky"') });
    const { id } = d.s.conversations.create({ area: 'chat', title: 'Why is the sky', titledByFaber: true, messages: [{ id: 'q', role: 'user', text: 'Why is the sky blue?', at: 1 }, { id: 'a', role: 'assistant', text: 'Scattering.', at: 2, status: 'done', vendor }] });
    const names = naming(d.s);
    names.watch(id, 'Why is the sky');
    names.answered(id, true);
    await settled();
    assert.deepEqual(asked.map((q) => [q.vendor, q.model, q.effort, q.part, q.conversation]), [[vendor, model, 'low', 'title', id]]);
    assert.equal(d.s.conversations.get(id)!.title, 'Blue sky');
  }
});
