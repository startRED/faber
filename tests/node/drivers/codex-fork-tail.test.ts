// A fork of a Codex thread is used only after its last turn is the one asked for. Ported from
// `engine/tests/native_branch.rs`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationIdentity } from '../../../src/drivers/contract.ts';
import { threadOf } from './codex-rules.ts';
import { bench, conversation, flush, greet, Heard } from './codex-wire.ts';
import type { Message } from './codex-wire.ts';

const identity: ConversationIdentity = { id: 'branch', token: 'synthetic-branch-key', revoke: () => {} };
/** A fork of turn `kept` of thread `source`, asked for with a message already waiting. */
const forking = async () => {
  const b = bench({ area: 'project' });
  await greet(b.wire, 'faber/0.166.0');
  // Another conversation on the same server: it stays up, so the fork must be let go of by name.
  await conversation(b, 'peer', threadOf('ask'));
  const heard = new Heard();
  const session = b.server.openRequest({ thread: threadOf('ask'), sink: heard.sink, identity: { identity, nativeGoal: 'ordinary' }, nativeFork: { session: 'source', cursor: { entry: null, turn: 'kept' } } });
  session.send({ text: 'Never sent to a fork that is not checked' });
  const asked = await b.wire.expect('thread/fork');
  assert.deepEqual([asked['params'].threadId, asked['params'].lastTurnId], ['source', 'kept']);
  return { ...b, heard, session, asked };
};
const sent = async (b: { wire: { unread(): Promise<Message[]> } }): Promise<string[]> => (await b.wire.unread()).map(({ method }) => String(method)).filter((method) => method !== 'skills/list');

test('the tail of a fork is read before any turn, and only the exact turn lets the message go, to the fork', async () => {
  for (const tail of ['exact', 'later', 'none', 'running', 'source', 'unsupported'] as const) {
    const b = await forking();
    if (tail === 'unsupported') b.wire.refuse(b.asked, 'unsupported', -32601);
    else b.wire.reply(b.asked, { thread: { id: tail === 'source' ? 'source' : 'forked' } });
    if (tail !== 'unsupported' && tail !== 'source') {
      const list = await b.wire.expect('thread/turns/list');
      assert.deepEqual([list['params'].threadId, list['params'].limit, list['params'].itemsView], ['forked', 1, 'summary']);
      const data = { exact: [{ id: 'kept', status: 'completed' }], later: [{ id: 'later', status: 'completed' }], none: [], running: [{ id: 'kept', status: 'inProgress' }] }[tail];
      b.wire.reply(list, { data });
    }
    await flush();
    assert.equal(b.heard.of('started')[0]?.sessionId, tail === 'exact' ? 'forked' : undefined, tail);
    if (tail === 'exact') assert.equal((await b.wire.expect('turn/start'))['params'].threadId, 'forked');
    else {
      assert.ok(b.heard.fatal.length > 0, tail);
      assert.ok(!(await sent(b)).includes('turn/start'), tail);
    }
  }
});

for (const closes of [false, true]) {
  test(`a fork whose tail ${closes ? 'is still read when it is closed is let go at once' : 'is never told is retired, with the reason'}`, async () => {
    const b = await forking();
    b.wire.reply(b.asked, { thread: { id: 'forked' } });
    await b.wire.expect('thread/turns/list');
    if (closes) b.session.close();
    else {
      await b.clock.advance(95_000);
      assert.deepEqual(b.heard.fatal, ['reason.codexThreadOpenTimeout']);
    }
    await flush();
    const cleanup = await b.wire.expect('thread/unsubscribe');
    assert.equal(cleanup['params'].threadId, 'forked');
    assert.deepEqual([b.heard.of('started'), b.heard.of('turnStarted')], [[], []]);
  });
}
