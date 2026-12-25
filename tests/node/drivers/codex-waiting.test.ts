// What a shared Codex server never does to the other conversations, and what it may end once nothing runs under it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bench, conversation, FakeTree, flush, greet, turnEnded, work } from './codex-wire.ts';
import type { Conversation, Message } from './codex-wire.ts';
import { threadOf } from './codex-rules.ts';

const PROBE = 'thread/loaded/list';
const tool = (thread: string): Message => ({ method: 'item/started', params: { threadId: thread, turnId: thread, item: { type: 'mcpToolCall', id: 'tool', status: 'inProgress' } } });
const shared = async (names: readonly string[], working: readonly string[] = names, tree?: FakeTree) => {
  const b = bench({ area: 'project' }, tree);
  await greet(b.wire, 'faber/0.166.0');
  const all: Record<string, Conversation> = {};
  for (const name of names) {
    all[name] = await conversation(b, name, threadOf());
    if (working.includes(name)) await work(b.wire, all[name]!, name);
  }
  return { ...b, of: (name: string): Conversation => all[name]! };
};

for (const [what, asks] of [
  ['question', { id: 'ask', method: 'item/tool/requestUserInput', params: { threadId: 'b', turnId: 'b', itemId: 'q', questions: [{ id: 'color', question: 'Which color?' }] } }],
  ['approval', { id: 'ask', method: 'item/commandExecution/requestApproval', params: { threadId: 'b', turnId: 'b', itemId: 'c', command: 'echo ok', cwd: '.' } }],
] as const) {
  test(`a connector tool left open and silent cancels nothing while a peer waits for its person on a ${what}`, async () => {
    const b = await shared(['a', 'b']);
    b.wire.emit(tool('a'));
    b.wire.emit(asks);
    await b.clock.advance(2_000_000);
    await b.wire.quiet();
    assert.ok(b.server.isAlive);
    assert.deepEqual([b.of('a').heard.fatal, b.of('b').heard.fatal], [[], []]);
    assert.equal(await b.of('b').session.answer('ask', false).value, 'delivered');
  });
}

test('a late reply to a configuration read does not disturb a server that answers the check', async () => {
  const b = await shared(['a']);
  b.wire.emit(tool('a'));
  await b.clock.advance(900_000);
  b.wire.reply(await b.wire.expect(PROBE), { data: ['a'] });
  b.wire.emit({ id: 424242, result: { config: {} } });
  await b.clock.advance(6000);
  assert.ok(b.server.isAlive);
  assert.deepEqual([b.of('a').heard.fatal, b.of('a').heard.exits], [[], []]);
});

test('Stop on a finished reply while a peer works sends no cancel, invents no writer and leaves the peer', async () => {
  const b = await shared(['a', 'b']);
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  b.of('a').heard.clear();
  b.of('a').session.interrupt();
  await flush();
  await b.wire.quiet();
  assert.ok(!b.of('a').heard.of('writers').some((w) => w.active.length > 0 || w.unknown));
  assert.ok(b.server.isAlive);
  assert.deepEqual(b.of('b').heard.exits, []);
});

test('Stop on an idle sole conversation ends the whole server, a native writer it cannot vouch for included', async () => {
  const tree = new FakeTree();
  tree.workers = 1;
  const b = await shared(['a'], ['a'], tree);
  b.wire.emit({ method: 'item/completed', params: { threadId: 'a', turnId: 'a', item: { id: 'shell', type: 'commandExecution', status: 'completed', exitCode: 0, processId: '7' } } });
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  assert.ok(b.server.isAlive);
  assert.ok(b.of('a').heard.of('writers').at(-1)?.active.includes('process-tree'), 'an exit code releases nothing while the tree has it');
  b.of('a').session.interrupt();
  tree.workers = 0;
  tree.stopped = true;
  await b.clock.advance(2000);
  assert.equal(b.server.isAlive, false);
  assert.ok(b.wire.kills > 0);
});

test('an idle release waits while programs nobody accounts for run under the server, and ends an empty one after its recheck', async () => {
  const tree = new FakeTree();
  tree.workers = 1;
  const b = await shared(['a'], ['a'], tree);
  b.wire.emit({ method: 'item/completed', params: { threadId: 'a', turnId: 'a', item: { id: 'shell', type: 'commandExecution', status: 'completed', exitCode: 0 } } });
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  const release = () => b.of('a').session.releaseIdle('a', (ready) => ready);
  release();
  await flush();
  await b.wire.quiet('nothing is let go of while a program runs under it');
  tree.workers = 0;
  await b.clock.advance(1001);
  release();
  b.wire.reply(await b.wire.expect('thread/goal/get'), { goal: { status: 'complete' } });
  b.wire.reply(await b.wire.expect('thread/unsubscribe'), { status: 'unsubscribed' });
  await b.clock.advance(15_000);
  b.wire.reply(await b.wire.expect('thread/unsubscribe'), { status: 'notSubscribed' });
  await b.clock.advance(2000);
  assert.equal(b.server.isAlive, false);
});
