// While a conversation's separate copy is being made nothing starts in the project's folder, whatever the person does.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const asks = (text: string, conversationId?: string): SendRequest => ({ area: 'project', projectId: 'p', text, images: [], files: [], choice: { vendor: 'claude' }, ...(conversationId ? { conversationId } : {}) }) as SendRequest;

/** A desk whose copies are made only when the test says so. */
const slow = async () => {
  const made = Promise.withResolvers<null>();
  const asked: (boolean | undefined)[] = [];
  const d = await openDesk({
    folder: temporaryFolder('copy-pending'),
    replaced: {
      copies: (s: Services) => ({ port: { ready: (id: string) => (asked.push(s.conversations.get(id)?.projectStartPending), made.promise), due: () => true, guarded: () => null, folder: () => null, storage: () => null, release: async () => ({ stands: () => true, drop: () => {} }), branched: async () => assert.fail('no branch'), sweep: () => {}, sweeping: () => false } as never }),
    },
  });
  const agents = () => d.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));
  const ready = async (): Promise<void> => {
    made.resolve(null);
    await settled();
    await settled();
  };
  const begin = async (text: string, conversationId?: string): Promise<string> => {
    void d.s.turns.send(asks(text, conversationId)).then((id) => void (first ||= id));
    await settled();
    return first || [...d.s.conversations.loaded()][0]!.id;
  };
  let first = '';
  return { d, asked, agents, ready, begin };
};

test('a first message stopped while its copy is made starts no agent when the copy comes', async () => {
  const w = await slow();
  const id = await w.begin('Fix the login page');
  w.d.s.turns.interrupt(id, true);
  assert.equal(w.d.lastOf(id).status, 'stopped');
  await w.ready();
  assert.deepEqual(w.agents(), []);
});

test('a message written after that Stop waits for the same copy, and only one agent starts', async () => {
  const w = await slow();
  const id = await w.begin('Fix the login page');
  w.d.s.turns.interrupt(id, true);
  await w.begin('Go on', id);
  assert.deepEqual(w.agents(), [], 'the copy is not there yet');
  await w.ready();
  assert.equal(w.agents().length, 1);
  assert.match(w.agents()[0]!, /Go on/);
});

test('a queued message sent now after a Stop never starts before the copy is there', async () => {
  const w = await slow();
  const id = await w.begin('Fix the login page');
  await w.d.s.turns.send(asks('And the footer', id));
  const item = w.d.s.conversations.get(id)!.queued![0]!.id;
  w.d.s.turns.interrupt(id, true);
  void w.d.call('send_queued', { id, turnId: item, cut: false });
  await settled();
  assert.deepEqual(w.agents(), []);
  await w.ready();
  assert.equal(w.agents().length, 1);
  assert.match(w.agents()[0]!, /And the footer/);
});

test('a moved chat asks for its project copy at its first automatic turn, and at a send the screen still labels as Chat', async () => {
  for (const how of ['by itself', 'stale send'] as const) {
    const w = await slow();
    const { id } = w.d.s.conversations.create({ area: 'project', projectId: 'p', projectStartPending: true, choice: { vendor: 'claude' }, messages: [{ id: 'q', role: 'user', text: 'Earlier', at: 1 }, { id: 'a', role: 'assistant', text: 'Yes.', at: 2, status: 'done', vendor: 'claude' }] });
    if (how === 'by itself') void w.d.s.turns.sendByItself(id, 'Keep going.', { why: 'wake.asked' });
    else void w.d.s.turns.send({ conversationId: id, area: 'chat', text: 'Sent before the move ended', images: [], files: [], choice: { vendor: 'claude' } } as never);
    await settled();
    assert.deepEqual([w.asked, w.agents()], [[true], []], how);
    await w.ready();
    assert.equal(w.agents().length, 1);
    assert.equal(w.d.s.conversations.get(id)!.projectStartPending, undefined);
  }
});
