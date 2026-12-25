// Several conversations on one server: what happens to one of them must never reach another, and what happens to the server
// must reach all of them, once, and only after everything that could still write is confirmed gone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Inbox } from '../../../src/drivers/codex/inbox.ts';
import type { CommandOutput, CommandRunner } from '../../../src/drivers/codex/runner.ts';
import { CodexServer } from '../../../src/drivers/codex/server.ts';
import { SHARED_SERVICE_STOPPED } from '../../../src/drivers/codex/timers.ts';
import { threadOf } from './codex-rules.ts';
import { bench, conversation, delta, FakeServer, FakeTree, flush, greet, Heard, optionsWith, recording, replay, TestClock, turnEnded, work } from './codex-wire.ts';
import type { Bench, Conversation, Message } from './codex-wire.ts';

test('the inbox releases consumed entries and discards unread output on close', () => {
  const inbox = new Inbox(new TestClock());
  inbox.hear({ kind: 'line', line: 'old output' });
  inbox.tell({ kind: 'session', key: 1, command: { kind: 'send', turn: { text: 'old prompt' } } });
  inbox.hear({ kind: 'line', line: 'pending output' });
  inbox.take(false);
  inbox.take(false);
  assert.doesNotMatch(JSON.stringify(inbox), /old output|old prompt/);
  inbox.close('error.driverStopped');
  assert.equal(inbox.take(false), undefined);
});

test('the server releases unread lines on exit and never holds late lines', async () => {
  const wire = new FakeServer();
  const events: string[] = [];
  let say = (_line: string): void => {};
  wire.onLine = (listener) => {
    say = listener;
  };
  Object.assign(wire, {
    holdLine(line: string) {
      events.push(line);
      return () => events.push('released');
    },
  });
  const server = CodexServer.start(optionsWith(() => wire, new TestClock()));
  wire.close();
  say('queued');
  await server.ended;
  say('late');
  assert.deepEqual(events, ['queued', 'released']);
});

const PROBE = 'thread/loaded/list';
const STOP_UNCONFIRMED = 'error.cli.stopUnconfirmed';
const approval = (id: string, thread: string): Message => ({
  id,
  method: 'item/commandExecution/requestApproval',
  params: { threadId: thread, turnId: thread, itemId: `${id}-command`, command: 'echo ok', cwd: '.' },
});
const question = (id: string, thread: string): Message => ({
  id,
  method: 'item/tool/requestUserInput',
  params: { threadId: thread, turnId: thread, itemId: 'q', questions: [{ id: 'color', question: 'Which color?' }] },
});
const stepOf = (thread: string, type: string, method = 'item/started', more: object = {}): Message => ({
  method,
  params: { threadId: thread, turnId: thread, item: { type, id: 'tool', status: 'inProgress', ...more } },
});

/** A greeted server with these conversations open; the ones in `working` have a turn of their own name. */
const shared = async (names: readonly string[], working: readonly string[] = names, tree?: FakeTree) => {
  const b = bench({ area: 'project' }, tree);
  await greet(b.wire);
  const all: Record<string, Conversation> = {};
  for (const name of names) {
    const one = await conversation(b, name, threadOf());
    all[name] = one;
    if (working.includes(name)) await work(b.wire, one, name);
  }
  return { ...b, of: (name: string): Conversation => all[name] as Conversation };
};
type Shared = Awaited<ReturnType<typeof shared>>;
const askStop = async ({ wire, of }: Pick<Shared, 'wire' | 'of'>, name: string): Promise<Message> => {
  of(name).session.interrupt();
  const stop = await wire.expect('turn/interrupt');
  assert.equal(stop['params'].threadId, name);
  return stop;
};

// ---------------------------------------------------------------------------------------------------- one of them misbehaves

test('an ignored stop sets only its own thread aside, and the running peer goes on', async () => {
  const { spawn, mismatches, wires } = replay(recording('policy-shared-stop', 'projects'));
  const clock = new TestClock();
  const server = CodexServer.start(optionsWith(spawn, clock));
  const [a, b] = [new Heard(), new Heard()];
  const first = server.open(threadOf(), a.sink);
  const second = server.open(threadOf(), b.sink);
  first.send({ text: 'a' });
  second.send({ text: 'b' });
  await flush();
  assert.equal(b.of('permission').length, 1);
  first.interrupt();
  await clock.advance(10_000);
  assert.deepEqual(a.fatal, [STOP_UNCONFIRMED]);
  assert.ok(server.isAlive, "a thread's own timeout never ends the shared server");
  first.send({ text: 'must not dispatch' });
  assert.equal(await second.answer('approval-b', true).value, 'delivered');
  await flush();
  assert.deepEqual([b.of('done').map(({ ok }) => ok), b.fatal], [[true], []]);
  assert.equal(wires[0]?.messages.filter(({ method }) => method === 'turn/start').length, 2, 'the set aside thread sent nothing');
  assert.deepEqual(mismatches, []);
});

test('closing one conversation answers its calls and drains it while its peer keeps the server', async () => {
  const b = bench({ area: 'project' });
  await greet(b.wire);
  const owner = await conversation(b, 'owner', threadOf('ask', { progress: true }));
  const peer = await conversation(b, 'peer', threadOf());
  await work(b.wire, owner, 'owner');
  await work(b.wire, peer, 'peer');
  b.wire.emit({ id: 990, method: 'item/tool/call', params: { threadId: 'owner', turnId: 'owner', callId: 'web', tool: 'quota', arguments: {} } });
  await flush();
  assert.deepEqual(owner.heard.of('toolboxCall').map(({ id, tool }) => [id, tool]), [['web', 'Quota']]);
  owner.session.helperReply('web', true, 'Saved on disk.');
  owner.session.interrupt();
  owner.session.close();
  const reply = await b.wire.nextMessage();
  assert.deepEqual([reply['id'], reply['result'].success], [990, true], 'the result goes out before the stop');
  b.wire.reply(await b.wire.expect('turn/interrupt'), {});
  await flush();
  assert.deepEqual(owner.heard.exits, [], 'not before its turn ended');
  b.wire.emit(turnEnded('owner', 'owner', 'interrupted'));
  await flush();
  assert.deepEqual([owner.heard.exits, peer.heard.exits], [[true], []]);
  assert.ok(b.server.isAlive);
  owner.heard.clear();
  b.wire.emit(delta('owner', 'owner', 'late words'));
  b.wire.emit(delta('peer', 'peer', 'Still usable'));
  await flush();
  assert.deepEqual([owner.heard.events, peer.heard.text], [[], 'Still usable'], 'a late event reaches nobody');
});

// ------------------------------------------------------------------------------------------------------- the server is over

test('a server that dies while two conversations share it tells each one once, with its last words', async () => {
  const { wire, of, server } = await shared(['a', 'b']);
  wire.error = 'panic: out of memory\n';
  wire.close();
  await server.ended;
  for (const name of ['a', 'b']) {
    const { heard } = of(name);
    assert.deepEqual(heard.fatal, ['Codex stopped (exit 0). panic: out of memory']);
    assert.equal(heard.exits.length, 1);
  }
  assert.equal(server.isAlive, false);
  assert.equal(await of('a').session.answer('x', true).value, undefined, 'nobody waits on a dead server');
  assert.ok(wire.kills > 0);
});

test('a torn first line ends the server for whoever waits', async () => {
  const wire = new FakeServer();
  wire.tearNext(10);
  const b = bench({ spawn: () => wire });
  const one = b.open(threadOf());
  await b.server.ended;
  assert.equal(wire.bytes.length, 10);
  assert.deepEqual([one.heard.exits.length, one.heard.of('started').length, b.server.isAlive], [1, 0, false]);
});

const withHelperCall = async () => {
  const b = bench({ area: 'project' });
  await greet(b.wire);
  const owner = await conversation(b, 'owner', threadOf('ask', { helper: 'offers' }));
  const peer = await conversation(b, 'peer', threadOf());
  await work(b.wire, owner, 'owner');
  b.wire.emit({ id: 990, method: 'item/tool/call', params: { threadId: 'owner', turnId: 'owner', callId: 'call', tool: 'helper', arguments: { task: 'x' } } });
  await flush();
  assert.equal(owner.heard.of('helperCall')[0]?.id, 'call');
  await b.wire.unread();
  return { ...b, owner, peer };
};

test('a helper result torn on its way ends the server for the peer too', async () => {
  const { owner, peer, wire, server } = await withHelperCall();
  const before = wire.bytes.length;
  wire.tearNext(10);
  assert.notEqual(await owner.session.helperReplyDelivered('call', true, 'result').value, 'delivered');
  await server.ended;
  assert.equal(wire.bytes.length, before + 10, 'nothing follows the partial line');
  assert.equal(peer.heard.exits.length, 1);
});

test('a helper result nobody waits for any more is never sent', async () => {
  const { owner, wire, server } = await withHelperCall();
  owner.session.helperReplyDelivered('call', true, 'CANCELLED').cancel();
  assert.equal(await owner.session.answer('missing', false).value, 'unknown');
  assert.ok(!wire.bytes.includes('CANCELLED'));
  assert.ok(server.isAlive);
});

test('a helper result given up on in the middle of its write ends the server', async () => {
  const { owner, peer, wire, server } = await withHelperCall();
  wire.stall();
  const delivered = owner.session.helperReplyDelivered('call', true, 'x'.repeat(1000));
  await flush();
  delivered.cancel();
  await server.ended;
  assert.equal(peer.heard.exits.length, 1);
});

// ------------------------------------------------------------------------------------------------------- is it still there

const stalled = async (b: Shared, names: readonly string[]): Promise<void> => {
  await b.clock.advance(6000);
  for (const name of names) assert.deepEqual(b.of(name).heard.fatal, [SHARED_SERVICE_STOPPED], name);
  assert.equal(b.server.isAlive, false);
  await b.wire.quiet('no turn is sent again');
};

for (const [what, names, working, acknowledged] of [
  ['with two turns running', ['a', 'b'], ['a', 'b'], false],
  ['with an idle peer', ['a', 'b'], ['a'], false],
  ['alone', ['a'], ['a'], false],
  ['that accepted the stop', ['a', 'b'], ['a'], true],
] as const) {
  test(`a server ${what} that stops answering is given up on, and nothing is replayed`, async () => {
    const b = await shared(names, working);
    const stop = await askStop(b, 'a');
    if (acknowledged) {
      b.wire.reply(stop, {});
      b.wire.emit({ method: 'thread/status/changed', params: { threadId: 'a', status: { type: 'idle' } } });
    }
    await b.clock.advance(5001);
    await b.wire.expect(PROBE);
    b.wire.raw('unexpected startup output');
    b.wire.raw('{"level":"info"}');
    await stalled(b, names);
  });
}

for (const refused of [false, true]) {
  test(`a server that ${refused ? 'refuses' : 'answers'} the probe is alive: only the stopped thread is set aside`, async () => {
    const b = await shared(['a', 'b'], ['a']);
    await askStop(b, 'a');
    await b.clock.advance(5001);
    const probe = await b.wire.expect(PROBE);
    if (refused) b.wire.refuse(probe, 'Method not found', -32601);
    else b.wire.reply(probe, { data: ['a'] });
    await flush();
    assert.deepEqual(b.of('a').heard.fatal, [], 'the end of the turn gets a little longer');
    await b.clock.advance(5001);
    assert.deepEqual(b.of('a').heard.fatal, [STOP_UNCONFIRMED]);
    await b.wire.quiet('one probe is enough');
    await work(b.wire, b.of('b'), 'b');
    b.wire.emit(turnEnded('b', 'b'));
    await flush();
    assert.deepEqual([b.of('b').heard.of('done').length, b.of('b').heard.fatal], [1, []]);
    assert.ok(b.server.isAlive);
  });
}

for (const afterProbe of [false, true]) {
  test(`a stop acknowledged ${afterProbe ? 'after' : 'instead of'} the probe's answer still ends well`, async () => {
    const b = await shared(['a', 'b'], ['a']);
    const stop = await askStop(b, 'a');
    await b.clock.advance(5001);
    const probe = await b.wire.expect(PROBE);
    if (afterProbe) b.wire.reply(probe, { data: ['a'] });
    b.wire.reply(stop, {});
    await b.clock.advance(250);
    await b.wire.quiet('the server already answered');
    b.wire.emit(turnEnded('a', 'a', 'interrupted'));
    await flush();
    assert.deepEqual([b.of('a').heard.of('done').map(({ reason }) => reason), b.of('a').heard.fatal], [['interrupted'], []]);
  });
}

test('two stops are checked at the first deadline', async () => {
  const b = await shared(['a', 'b']);
  b.wire.reply(await askStop(b, 'a'), {});
  await b.clock.advance(2000);
  b.wire.reply(await askStop(b, 'b'), {});
  await b.clock.advance(3001);
  await b.wire.expect(PROBE);
  await stalled(b, ['a', 'b']);
});

for (const [kind, ask, answer] of [
  ['approval', approval, { decision: 'decline' }],
  ['question', question, { answers: {} }],
] as const) {
  test(`a peer's open ${kind} keeps the server: a person may take as long as they like`, async () => {
    const b = await shared(['a', 'b']);
    b.wire.emit(ask('asked', 'b'));
    await flush();
    assert.equal(b.of('b').heard.of('permission')[0]?.requestId, 'asked');
    await askStop(b, 'a');
    await b.clock.advance(11_000);
    await b.wire.quiet();
    assert.equal(await b.of('b').session.answer('asked', false).value, 'delivered');
    assert.deepEqual(await b.wire.nextMessage(), { id: 'asked', result: answer });
    assert.ok(b.server.isAlive);
  });
}

test('a stop gives up on its own open approval', async () => {
  const b = await shared(['a', 'b'], ['a']);
  b.wire.emit(approval('own', 'a'));
  await flush();
  b.of('a').session.interrupt();
  const sent = await b.wire.unread();
  for (const one of sent) if (one['method'] === 'turn/interrupt') b.wire.reply(one, {});
  await b.clock.advance(5001);
  await b.wire.expect(PROBE);
  await stalled(b, ['a', 'b']);
});

for (const [type, quiet] of [['mcpToolCall', 900], ['commandExecution', 1800]] as const) {
  test(`one reply inside a ${type} is left alone for ${quiet} seconds, then the server is asked`, async () => {
    const b = await shared(['a']);
    b.wire.emit(stepOf('a', type));
    await b.clock.advance((quiet - 1) * 1000);
    await b.wire.quiet('not too early');
    await b.clock.advance(1000);
    b.wire.reply(await b.wire.expect(PROBE), { data: ['a'] });
    await b.clock.advance((quiet - 1) * 1000);
    await b.wire.quiet();
    await b.clock.advance(1000);
    b.wire.reply(await b.wire.expect(PROBE), { data: ['a'] });
    b.wire.emit(stepOf('a', type, 'item/completed', { status: 'completed', exitCode: 0 }));
    await b.clock.advance((quiet + 1) * 1000);
    await b.wire.quiet('a finished step is not waited on');
    b.wire.emit(turnEnded('a', 'a'));
    await flush();
    assert.deepEqual([b.of('a').heard.of('done').length, b.server.isAlive], [1, true]);
  });
}

test('two silent replies are asked about after ten minutes, unless a third waits for its person', async () => {
  const b = await shared(['a', 'b', 'c']);
  b.wire.emit(stepOf('a', 'mcpToolCall'));
  b.wire.emit(approval('asked', 'c'));
  await b.clock.advance(611_000);
  await b.wire.quiet();
  assert.equal(await b.of('c').session.answer('asked', false).value, 'delivered');
  await b.wire.nextMessage();
  await b.clock.advance(599_000);
  await b.wire.quiet('the answer starts a fresh quiet time');
  await b.clock.advance(1001);
  await b.wire.expect(PROBE);
});

test('a command nobody can see the end of is not called stopped', async () => {
  const b = await shared(['a']);
  b.wire.emit(stepOf('a', 'commandExecution'));
  await b.clock.advance(1_800_001);
  await b.wire.expect(PROBE);
  await b.clock.advance(6000);
  const { heard } = b.of('a');
  assert.deepEqual(heard.exits, [false], 'no process stands behind this server to ask');
  assert.deepEqual(heard.of('error').map(({ message, fatal }) => [message, fatal]), [['error.rewind.stopUnconfirmed', false]]);
  assert.equal(b.server.isAlive, false);
});

// ------------------------------------------------------------------------------------------------- what its processes still do

test('workers that outlive the stop are waited for before anybody hears the folder is free', async () => {
  const tree = new FakeTree();
  tree.workers = 1;
  const b = await shared(['a', 'b'], ['a'], tree);
  b.wire.killConfirms = false;
  await askStop(b, 'a');
  await b.clock.advance(5001);
  await b.wire.expect(PROBE);
  await b.clock.advance(8000);
  for (const name of ['a', 'b']) assert.ok(!b.of(name).heard.exits.includes(true), `${name} was released while a worker ran`);
  tree.workers = 0;
  tree.stopped = true;
  await b.clock.advance(1001);
  for (const name of ['a', 'b']) {
    const { heard } = b.of(name);
    assert.deepEqual(heard.exits, [false, true]);
    assert.deepEqual(heard.fatal, [SHARED_SERVICE_STOPPED], 'told once');
    const [exit, error] = [heard.events.findLastIndex(({ type }) => type === 'writerExit'), heard.events.findLastIndex((e) => e.type === 'error' && e.fatal)];
    assert.ok(exit < error, 'recovery follows the confirmation');
  }
  assert.equal(b.wire.kills, 1, 'a tree that emptied is never ended again: its number may belong to another program');
});

test('a closed conversation leaves only once the shared tree holds nothing of it', async () => {
  const tree = new FakeTree();
  const b = await shared(['a', 'b'], ['a'], tree);
  tree.workers = 1;
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  b.of('a').session.close();
  await b.clock.advance(5000);
  assert.deepEqual(b.of('a').heard.exits, []);
  assert.equal(b.of('a').heard.of('writers').at(-1)?.unknown, true);
  tree.unreadable = true;
  await b.clock.advance(2000);
  assert.deepEqual(b.of('a').heard.exits, [], 'a list that cannot be read is not an empty one');
  tree.unreadable = false;
  tree.workers = 0;
  await b.clock.advance(1001);
  assert.deepEqual([b.of('a').heard.exits, b.of('b').heard.exits], [[true], []]);
  assert.ok(b.server.isAlive);
});

test('the last conversation takes the server with it, and whoever comes later is sent to another', async () => {
  const b = await shared(['a'], []);
  b.of('a').session.close();
  await b.server.ended;
  assert.deepEqual([b.of('a').heard.exits, b.wire.kills > 0, b.server.isAlive], [[true], true, false]);
  assert.equal(b.server.tryOpen({ thread: threadOf(), sink: () => {} }), undefined);
});

test('a conversation opened in the same moment the last one closes keeps the server', async () => {
  const b = await shared(['a'], []);
  b.of('a').session.close();
  const next = b.open(threadOf());
  await flush();
  const opened = b.server.isAlive;
  if (opened) b.wire.reply(await b.wire.expect('thread/start'), { thread: { id: 'next', model: 'test' } });
  await flush();
  assert.equal(next.heard.of('started').length + next.heard.fatal.length, 1, 'it opens or hears at once that it did not');
  assert.ok(opened, 'the idle stop gives way to work already in the queue');
});

test('a retired server stays for the conversations it has', async () => {
  const b = await shared(['a'], []);
  b.server.retire();
  await flush();
  assert.equal(b.wire.kills, 0);
  await work(b.wire, b.of('a'), 'a');
  b.wire.emit(turnEnded('a', 'a'));
  await flush();
  assert.equal(b.of('a').heard.of('done').length, 1);
  b.of('a').session.close();
  await b.server.ended;
  assert.deepEqual(b.of('a').heard.exits, [true]);
});

// ------------------------------------------------------------------------------------- the commands of isolated conversations

/** A runner whose commands end when the test says so. */
const heldRunner = () => {
  const running: { command: unknown; cancelled: number; readonly end: (output: CommandOutput) => void }[] = [];
  const runner: CommandRunner = {
    plan: (_cwd, input) => ((input as Message)['command']?.startsWith('git push') ? undefined : { argv: ['sandbox', String((input as Message)['command'])], prepareTmp: false }),
    start: (plan) => {
      const { promise, resolve } = Promise.withResolvers<CommandOutput>();
      const one = { command: plan.argv[1], cancelled: 0, end: resolve };
      running.push(one);
      return { cancel: () => void (one.cancelled += 1), done: promise };
    },
  };
  return { runner, running };
};
const isolated = async (b: Bench, id: string): Promise<Conversation> => {
  const one = b.open(threadOf('isolated'));
  b.wire.reply(await b.wire.expect('config/read'), { config: {} });
  b.wire.reply(await b.wire.expect('thread/start'), { thread: { id, model: 'test' } });
  await flush();
  return one;
};
const runCommand = async (wire: FakeServer, thread: string, id: string, command: string): Promise<void> => {
  wire.emit({ id, method: 'item/tool/call', params: { threadId: thread, turnId: thread, callId: `c-${id}`, tool: 'run_command', arguments: { command } } });
  await flush();
};

test('an isolated command runs only through the runner, and one the policy declines never starts', async () => {
  const { runner, running } = heldRunner();
  const b = bench({ permissions: 'isolated', area: 'project', runner });
  await greet(b.wire);
  const one = await isolated(b, 'a');
  await work(b.wire, one, 'a');
  await runCommand(b.wire, 'a', 'push', 'git push');
  const declined = await b.wire.nextMessage();
  assert.deepEqual([declined['id'], declined['result'].success, running.length], ['push', false, 0]);
  await runCommand(b.wire, 'a', 'build', 'cargo test');
  assert.deepEqual(running.map(({ command }) => command), ['cargo test']);
  assert.ok(one.heard.of('writers').at(-1)?.active.some((name) => name.startsWith('command:')));
  await b.wire.quiet('the answer waits for the end');
  running[0]?.end({ success: true, exitCode: 0, text: 'build completed', confirmed: true });
  const done = await b.wire.nextMessage();
  assert.deepEqual([done['id'], done['result'].success, done['result'].contentItems[0].text], ['build', true, 'build completed']);
  assert.ok(!one.heard.of('writers').at(-1)?.active.some((name) => name.startsWith('command:')));
});

test("a stop cancels the conversation's own command, and its folder stays taken until the end is confirmed", async () => {
  const { runner, running } = heldRunner();
  const b = bench({ permissions: 'isolated', area: 'project', runner });
  await greet(b.wire);
  const [one, peer] = [await isolated(b, 'a'), await isolated(b, 'b')];
  await work(b.wire, one, 'a');
  await work(b.wire, peer, 'b');
  await runCommand(b.wire, 'a', 'mine', 'cargo test');
  await runCommand(b.wire, 'b', 'theirs', 'cargo build');
  one.session.interrupt();
  await flush();
  assert.deepEqual(running.map(({ cancelled }) => cancelled), [1, 0], "a peer's command goes on");
  b.wire.emit(turnEnded('a', 'a', 'interrupted'));
  one.session.close();
  await flush();
  assert.equal(one.heard.exits.length, 0);
  let retired = 0;
  running[0]?.end({ success: false, text: 'stopped', confirmed: false, unresolved: { retire: async () => ++retired > 0 } });
  await b.clock.advance(100);
  assert.ok(!one.heard.exits.includes(true) || retired > 0, 'an unconfirmed end is no end');
  one.session.interrupt();
  await b.clock.advance(100);
  assert.equal(retired > 0, true, 'a second stop tries again');
  assert.deepEqual(one.heard.exits.at(-1), true);
  assert.deepEqual(peer.heard.exits, []);
});
