// A step whose conversation was started and then could not get its copy is free again, and its lead hears of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { plans } from '../../../src/engine/plans.ts';
import { siblings } from '../../../src/engine/siblings.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled, until } from './support/desk.ts';

test('a step whose copy could not be made is free again, and the leader hears it', async (t) => {
  const lead: string[] = [];
  const git = Promise.withResolvers<null>();
  const d = await openDesk({
    folder: temporaryFolder('step-copy'),
    replaced: {
      siblings,
      plans,
      // Only the lead's conversation gets a copy: the child's cannot be made.
      copies: (s: Services) => ({ port: { ready: async (id: string) => (lead.includes(id) ? null : git.promise), due: () => true, guarded: () => null, folder: () => null, storage: () => null, release: async () => ({ stands: () => true, drop: () => {} }), branched: async () => assert.fail('no branch'), sweep: () => {}, sweeping: () => false } as never }),
    },
  });
  t.after(() => d.engine.stop());
  d.around.automatic.add('siblings');
  const { id } = d.s.conversations.create({ area: 'project', projectId: 'p', choice: { vendor: 'claude' }, plan: { at: 1, steps: [{ id: 'a', text: 'Model', state: 'pending', files: ['a.ts'] }] } });
  lead.push(id);
  await d.s.turns.sendByItself(id, 'Delegate it.', { why: 'wake.asked' });
  await settled();
  d.says(id, { type: 'conversationCall', id: 'call', input: { title: 'Model', brief: 'Do it', step: 'a' } });
  await until(() => d.commands.some(({ command }) => command.kind === 'helperReply'));
  assert.equal(d.s.conversations.get(id)!.plan!.steps[0]!.state, 'active', 'the call was accepted');
  git.reject(new Fail('error.copy.failed'));
  await until(() => [...d.s.conversations.loaded()].some((c) => c.startedBy === id && c.messages.at(-1)?.status === 'error'));
  await settled();
  const step = d.s.conversations.get(id)!.plan!.steps[0]!;
  assert.deepEqual([step.state, step.worker], ['pending', undefined]);
  d.done(id);
  const heard = () => [...d.s.conversations.get(id)!.messages, ...(d.s.conversations.get(id)!.queued ?? [])].filter((m) => m.wake?.why === 'wake.childDone');
  await until(() => heard().length > 0 || d.around.reports.length > 0);
  assert.match(heard()[0]?.text ?? '', /Model/);
});
