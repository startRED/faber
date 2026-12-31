// What outlives a turn or a conversation: a saved thread somebody still holds, a branch of another one, and subagents and
// commands that go on after the reply they belong to.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConversationIdentity } from '../../../src/drivers/contract.ts';
import { threadOf } from './codex-rules.ts';
import { bench, conversation, FakeTree, flush, greet, Heard, openAs, turnEnded, turnStarted, work } from './codex-wire.ts';
import type { Conversation, Message } from './codex-wire.ts';

const lastWriters = ({ heard }: Conversation): { active: readonly string[]; unknown: boolean } | undefined => {
  const last = heard.of('writers').at(-1);
  return last && { active: last.active, unknown: last.unknown };
};
const HELD = 'thread member already has an active writer';

test('a saved thread another writer still holds is asked for again for some seconds before it fails', async () => {
  const b = bench({ area: 'project', permissions: 'dontAsk' });
  await greet(b.wire, 'faber/0.166.0');
  const { heard, session } = b.open(threadOf('dontAsk', { resume: 'member' }));
  session.send({ text: 'hello' });
  const first = await b.wire.expect('thread/resume');
  b.wire.refuse(first, HELD);
  await b.clock.advance(10_000);
  const again = await b.wire.expect('thread/resume');
  assert.deepEqual([again['params'].threadId, heard.of('error')], ['member', []], 'tried once more before any error');
  b.wire.refuse(again, HELD);
  await b.clock.advance(1000);
  const later = await b.wire.expect('thread/resume');
  assert.deepEqual(heard.of('error'), [], 'the process of another access level takes seconds to let go');
  await b.clock.advance(15_000);
  b.wire.refuse(later, HELD);
  await b.clock.advance(60_000);
  assert.equal(heard.fatal.length, 1);
  assert.ok(heard.fatal[0]?.includes('already has an active writer'), 'the engine reads this to open a fresh thread');
  assert.ok(!(await b.wire.unread()).some(({ method }) => method === 'thread/resume' || method === 'turn/start'), 'never past its time');
});

test('a branch forks its source at the kept turn, under its own identity and the same policy', async () => {
  const opened = async (fork: boolean): Promise<Message> => {
    const b = bench({ area: 'project' });
    await greet(b.wire);
    const identity: ConversationIdentity = { id: 'branch', token: 'synthetic-branch-key', revoke: () => {} };
    b.server.openRequest({
      thread: threadOf('ask', { resume: 'source' }),
      sink: new Heard().sink,
      identity: { identity, nativeGoal: 'ordinary' },
      ...(fork ? { nativeFork: { session: 'source', cursor: { entry: null, turn: 'kept' } } } : {}),
    });
    if (!fork) b.wire.reply(await b.wire.expect('thread/unsubscribe'), { status: 'unsubscribed' });
    return (await b.wire.expect(fork ? 'thread/fork' : 'thread/resume'))['params'];
  };
  const [ordinary, branch] = [await opened(false), await opened(true)];
  assert.deepEqual([branch['threadId'], branch['lastTurnId']], ['source', 'kept']);
  for (const key of ['approvalPolicy', 'sandbox', 'developerInstructions', 'cwd', 'config']) assert.deepEqual(branch[key], ordinary[key], key);
  const env = branch['config']['shell_environment_policy.set'];
  assert.deepEqual([env.FABER_CONVERSATION, env.FABER_AGENT_TOKEN], ['branch', 'synthetic-branch-key']);
  assert.equal('dynamicTools' in branch, false);
});

test('a subagent that goes on after the reply keeps the folder taken, and a stop reaches it and its command', async () => {
  const b = bench({ area: 'project' });
  await greet(b.wire);
  const one = await conversation(b, 'owner', threadOf());
  await work(b.wire, one, 'owner', 'main');
  const { wire } = b;
  const item = { type: 'subAgentActivity', kind: 'started', id: 'helper-call', agentThreadId: 'child' };
  wire.emit({ method: 'item/started', params: { threadId: 'owner', turnId: 'main', item } });
  wire.emit({ method: 'turn/started', params: { threadId: 'child', turn: { id: 'late', rootTurnId: 'main' } } });
  wire.emit(turnEnded('owner', 'main'));
  await flush();
  const types = one.heard.events.map(({ type }) => type);
  assert.ok(types.indexOf('cursor') !== -1 && types.indexOf('cursor') < types.indexOf('done'), 'the saved cursor precedes completion');
  assert.deepEqual(lastWriters(one), { active: ['helper:child'], unknown: false });

  one.session.interrupt();
  assert.deepEqual((await wire.expect('turn/interrupt'))['params'], { threadId: 'child', turnId: 'late' });
  const command = { type: 'commandExecution', id: 'child-cmd', processId: 'child-terminal', exitCode: null };
  wire.emit({ method: 'item/completed', params: { threadId: 'child', item: command } });
  const native = await wire.expect('thread/backgroundTerminals/terminate');
  assert.deepEqual(native['params'], { threadId: 'child', processId: 'child-terminal' });
  wire.emit(turnEnded('child', 'late', 'interrupted'));
  await flush();
  assert.deepEqual(lastWriters(one), { active: ['helper:child'], unknown: true }, "the helper's turn ending does not settle its command");
  wire.reply(native, { terminated: true });
  const list = await wire.expect('thread/backgroundTerminals/list');
  assert.equal(list['params'].threadId, 'child');
  wire.reply(list, { data: [] });
  await flush();
  assert.deepEqual(lastWriters(one), { active: [], unknown: false });
});

for (const [replacement, early] of [['owner', true], ['owner', false], ['fresh', false]] as const) {
  test(`a command left by a closed session is its own, though ${replacement === 'owner' ? 'its thread' : 'another'} opens again${early ? ' after it ended' : ''}`, async () => {
    const b = bench({ area: 'project' });
    const { wire } = b;
    await greet(wire);
    const owner = await conversation(b, 'owner', threadOf());
    const peer = await conversation(b, 'peer', threadOf());
    const command = (exitCode: number | null): Message => ({
      method: 'item/completed',
      params: { threadId: 'owner', item: { type: 'commandExecution', id: 'cmd', processId: 'terminal', exitCode } },
    });
    wire.emit(turnStarted('owner', 'first'));
    wire.emit(command(null));
    wire.emit(turnEnded('owner', 'first'));
    await flush();
    assert.deepEqual(lastWriters(owner), { active: ['native-command:cmd'], unknown: true });
    owner.session.close();
    const stop = await wire.expect('thread/backgroundTerminals/terminate');
    assert.deepEqual(stop['params'], { threadId: 'owner', processId: 'terminal' });
    wire.refuse(stop, 'still running');
    await flush();
    assert.equal(owner.heard.exits.includes(true), false);

    const next = b.open(threadOf('ask', { effort: 'high', ...(replacement === 'owner' ? { resume: 'owner' } : {}) }));
    const open = await wire.expect(replacement === 'owner' ? 'thread/resume' : 'thread/start');
    if (early) wire.emit(command(0));
    await flush();
    assert.equal(owner.heard.exits.includes(true), early);
    wire.reply(open, { thread: { id: replacement } });
    wire.emit(turnStarted(replacement, 'second'));
    wire.emit(turnEnded(replacement, 'second'));
    await flush();
    assert.deepEqual(lastWriters(next), { active: [], unknown: false }, 'the new session does not inherit the command');
    if (!early) wire.emit(command(0));
    await flush();
    assert.deepEqual(lastWriters(owner)?.active, [], 'only the earlier session confirms its exit');
    assert.deepEqual([next.heard.of('done').length, next.heard.exits, peer.heard.exits, b.server.isAlive], [1, [], [], true]);
  });
}

for (const confirmed of [true, false]) {
  test(`a helper whose Codex died says that its writers' exit ${confirmed ? 'was confirmed' : 'is unconfirmed'}`, async () => {
    const b = bench({ area: 'project' }, new FakeTree());
    b.wire.killConfirms = confirmed;
    await greet(b.wire);
    const { heard, session } = b.open(threadOf('plan', { helper: 'is' }));
    await openAs(b.wire, 'helper');
    session.send({ text: 'Inspect the copy' });
    b.wire.reply(await b.wire.expect('turn/start'), { turn: { id: 'helper-turn' } });
    b.wire.close();
    await b.clock.advance(5000);
    const [text = ''] = heard.fatal;
    assert.ok(text.includes('Codex stopped'), text);
    assert.ok(text.includes(confirmed ? 'writer exit was confirmed' : 'writer exit is unconfirmed'), text);
    assert.equal(/stop cause is unknown/i.test(text), confirmed);
  });
}
