// A report comes back to an account Faber may not spend on by itself: what the person wrote behind it is theirs to pay, and goes on.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { openDesk, settled } from './support/desk.ts';

const root = temporaryFolder('refused-report');
const behind = async (t: TestContext, name: string, refused: (byHand: boolean) => string | null) => {
  const d = await openDesk({ folder: join(root, name) });
  t.after(() => d.engine.stop());
  const { id } = await d.working();
  Object.assign(d.s.routing, { whyNot: (_vendor: unknown, _model: unknown, byHand: boolean) => refused(byHand) });
  await d.s.turns.sendByItself(id, 'The helper is done.', { why: 'wake.childDone' });
  // Another model than the one at work: it waits for a turn of its own.
  await d.s.turns.send({ area: 'chat', text: 'And this from me.', conversationId: id, images: [], files: [], choice: { vendor: 'claude', model: 'claude-opus-5-6' } } as never);
  assert.equal(d.s.conversations.get(id)?.queued?.length, 2);
  d.done(id);
  await settled();
  const c = d.s.conversations.get(id);
  return { said: c?.messages.map((m) => (m.role === 'user' ? m.text : [m.status, m.error])).slice(2), queued: c?.queued?.map((q) => [q.text, q.held ?? false]) ?? [] };
};

test('a report that an account billed by use refuses does not hold the message of the person behind it', async (t) => {
  for (const why of ['error.billedPerUse', 'error.billingUnknown']) {
    const { said, queued } = await behind(t, why, (byHand) => (byHand ? null : why));
    assert.deepEqual([said, queued], [['The helper is done.', ['error', why], 'And this from me.', ['streaming', undefined]], []], why);
  }
});

test('the message of the person still waits for them behind any other failure', async (t) => {
  const { said, queued } = await behind(t, 'other', (byHand) => (byHand ? null : 'error.notConnected'));
  assert.deepEqual([said, queued], [['The helper is done.', ['error', 'error.notConnected']], [['And this from me.', true]]]);
});
