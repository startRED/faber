// The shared Codex server's process tree: who it answers to, and what waits for it to empty.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askStop, drained, interruptTurn, newThread } from '../../../src/drivers/codex/thread.ts';
import { turnState } from '../../../src/drivers/codex/turn-state.ts';
import { TurnWatch, INTERRUPT_WAIT } from '../../../src/drivers/turn_watch.ts';
import { threadOf } from './codex-rules.ts';
import { bench, conversation, FakeTree, flush, greet, turnEnded, turnStarted, work } from './codex-wire.ts';

test('every conversation of one Codex server reports that server’s process tree', async () => {
  const tree = new FakeTree();
  const b = bench({ area: 'project' }, tree);
  const [one, two] = [b.open(threadOf()), b.open(threadOf())];
  assert.equal(b.server.tree, tree);
  assert.equal(one.session.tree, tree);
  assert.equal(two.session.tree, tree);
});

test('Codex rechecks a console after either completion without holding another conversation', async () => {
  for (const child of [false, true]) {
    const tree = new FakeTree();
    const b = bench({ area: 'project' }, tree);
    const naming = Promise.withResolvers<void>();
    Object.assign(b.wire, { named: () => naming.promise });
    await greet(b.wire);
    const a = await conversation(b, 'a', threadOf());
    const peer = await conversation(b, 'peer', threadOf());
    await work(b.wire, a, 'a');
    if (child) {
      const item = { type: 'subAgentActivity', kind: 'started', id: 'helper-call', agentThreadId: 'child' };
      b.wire.emit({ method: 'item/started', params: { threadId: 'a', turnId: 'a', item } });
    }
    tree.workers = 1;
    b.wire.emit(turnEnded(child ? 'child' : 'a', 'a'));
    await flush();
    const recheck = a.heard.of('writers').at(-1)?.recheck;
    assert.ok(recheck);
    const checked = recheck();
    await work(b.wire, peer, 'peer');
    tree.workers = 0;
    naming.resolve();
    await checked;
    assert.deepEqual(a.heard.of('writers').at(-1)?.active, child ? ['turn:a'] : []);
    assert.equal(a.heard.of('writers').at(-1)?.unknown, false);
  }
});

test('a late Codex recheck wakes the tree poll after it went idle', async () => {
  const tree = new FakeTree();
  const b = bench({ area: 'project' }, tree);
  const naming = Promise.withResolvers<void>();
  Object.assign(b.wire, { named: () => naming.promise });
  await greet(b.wire);
  const a = await conversation(b, 'a', threadOf());
  assert.ok(a.heard.of('writers').at(-1)?.recheck, 'a warm thread can already have hooks');
  await work(b.wire, a, 'a');
  tree.workers = 1;
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  const last = () => a.heard.of('writers').at(-1);
  const checked = last()?.recheck?.();
  assert.ok(checked);
  tree.workers = 0;
  await b.clock.advance(1_001);
  assert.equal(last()?.unknown, false);
  tree.workers = 1;
  naming.resolve();
  await checked;
  assert.equal(last()?.unknown, true);
  tree.workers = 0;
  await b.clock.advance(1_001);
  assert.equal(last()?.unknown, false);
  assert.ok(last()?.recheck);
});

test('a second interrupt never pushes back the five seconds a turn has to stop', () => {
  const watch = new TurnWatch();
  watch.begin();
  watch.interrupt(1000);
  watch.interrupt(5000);
  assert.equal(watch.deadline, 1000 + INTERRUPT_WAIT);
  watch.finish();
  assert.deepEqual([watch.stopping, watch.deadline], [false, undefined]);
  const thread = newThread({ key: 1, sink: () => {}, params: threadOf(), reading: turnState(false) });
  askStop(thread.turn, 1000);
  const first = thread.turn.stopBy;
  askStop(thread.turn, 5000);
  assert.equal(thread.turn.stopBy, first);
});

test('a stop before the turn has its id also cancels its commands, and keeps them as writers until they are seen to end', () => {
  const thread = newThread({ key: 1, sink: () => {}, params: threadOf(), reading: turnState(false) });
  thread.turn.running = true;
  let cancelled = 0;
  thread.writers.commands.set('"command"', { cancel: () => void cancelled++, running: true });
  assert.equal(interruptTurn(thread, 0), undefined, 'there is no turn to name yet');
  assert.deepEqual([cancelled, thread.turn.stopOwed, thread.writers.commands.size, drained(thread, new Map())], [1, true, 1, false]);
});

test('idle conversations held by a child nobody announced are freed when the tree empties, by one look for all of them', async () => {
  const tree = new FakeTree();
  let looks = 0;
  const descendants = tree.descendants.bind(tree);
  tree.descendants = () => (looks++, descendants());
  const b = bench({ area: 'project' }, tree);
  await greet(b.wire);
  const all = [];
  for (const name of ['owner', 'peer', 'other']) all.push(await conversation(b, name, threadOf()));
  for (const [at, name] of ['owner', 'peer', 'other'].entries()) await work(b.wire, all[at]!, name);
  tree.workers = 1;
  for (const name of ['owner', 'peer', 'other']) b.wire.emit(turnEnded(name, name));
  await flush();
  for (const { heard } of all) assert.equal(heard.of('writers').at(-1)?.unknown, true);
  tree.workers = 0;
  const before = looks;
  await b.clock.advance(1001);
  for (const { heard } of all) assert.deepEqual([heard.of('writers').at(-1)?.unknown, heard.of('writers').at(-1)?.active], [false, []]);
  assert.equal(looks - before, 1);
});

test('closing an idle conversation asks Codex to unload its thread while the shared tree still has members', async () => {
  const tree = new FakeTree();
  const b = bench({ area: 'project' }, tree);
  // A version that can unload a thread.
  await greet(b.wire, 'faber/0.166.0');
  const a = await conversation(b, 'a', threadOf());
  await conversation(b, 'b', threadOf());
  await work(b.wire, a, 'a');
  tree.workers = 1;
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  a.session.close();
  const asked = await b.wire.expect('thread/unsubscribe');
  assert.equal(asked['params'].threadId, 'a');
  assert.deepEqual(a.heard.exits, []);
});

test('a conversation alone in its server lets its thread go while a tool server keeps the process, closed or retired', async () => {
  for (const end of ['close', 'retire'] as const) {
    const tree = new FakeTree();
    const b = bench({ area: 'project' }, tree);
    await greet(b.wire, 'faber/0.166.0');
    const a = await conversation(b, 'a', threadOf());
    await work(b.wire, a, 'a');
    tree.workers = 1;
    if (end === 'retire') a.session.retire();
    await flush();
    const letGo = async (): Promise<boolean> => (await b.wire.unread()).some(({ method }) => method === 'thread/unsubscribe');
    assert.ok(!(await letGo()), 'its turn is still going');
    b.wire.emit(turnEnded('a', 'a'));
    await flush();
    if (end === 'close') a.session.close();
    assert.equal((await b.wire.expect('thread/unsubscribe'))['params'].threadId, 'a', end);
  }
});

test('a compaction asked for just before the access level changed ends before its thread is let go of', async () => {
  const tree = new FakeTree();
  tree.workers = 1;
  const b = bench({ area: 'project' }, tree);
  await greet(b.wire, 'faber/0.166.0');
  const a = await conversation(b, 'a', threadOf());
  a.session.compact();
  const asked = await b.wire.expect('thread/compact/start');
  a.session.retire();
  await flush();
  assert.ok(!(await b.wire.unread()).some(({ method }) => method === 'thread/unsubscribe'));
  b.wire.reply(asked, {});
  b.wire.emit(turnStarted('a', 'c'));
  b.wire.emit({ method: 'item/completed', params: { threadId: 'a', turnId: 'c', item: { type: 'contextCompaction', id: 'i' } } });
  b.wire.emit(turnEnded('a', 'c'));
  assert.equal((await b.wire.expect('thread/unsubscribe'))['params'].threadId, 'a');
});
