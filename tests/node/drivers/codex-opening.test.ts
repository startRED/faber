// How a conversation opens on the shared server: new, resumed, forked or cut, and what becomes of one that never opens.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDLE_RESUME_UNCONFIRMED } from '../../../src/drivers/codex/opening.ts';
import { type CodexThread, NO_DELIVERY } from '../../../src/drivers/codex/rules.ts';
import type { NativeGoalOpen, ThreadIdentity } from '../../../src/drivers/codex/thread.ts';
import { threadOf } from './codex-rules.ts';
import { bench, conversation, flush, greet, Heard, openAs, turnEnded, turnStarted, work } from './codex-wire.ts';
import type { Bench, FakeServer, Message } from './codex-wire.ts';
import { Fail } from '../../../src/shared/failure.ts';

const identified = (nativeGoal: NativeGoalOpen, id = 'test', token?: string): ThreadIdentity & { revoked: number } => {
  const one = { nativeGoal, revoked: 0, identity: { id, ...(token === undefined ? {} : { token }), revoke: () => void (one.revoked += 1) } };
  return one;
};
const openIdentified = (b: Bench, thread: CodexThread, identity: ThreadIdentity) => {
  const heard = new Heard();
  return { heard, session: b.server.openIdentified({ thread, sink: heard.sink, identity }) };
};
const interrupted = (heard: Heard): boolean => heard.of('done').some(({ ok, reason }) => !ok && reason === 'interrupted');

// ------------------------------------------------------------------------------------------------------- waiting for Codex

test('conversations opened before Codex is ready wait for it, then open in order', async () => {
  const b = bench({ area: 'project' });
  const initialize = await b.wire.expect('initialize');
  const all = ['a', 'b'].map((id) => ({ id, ...b.open(threadOf()) }));
  for (const { id, session } of all) session.send({ text: id });
  await b.clock.advance(29_000);
  await b.wire.quiet('no work goes out before the greeting');
  b.wire.reply(initialize, {});
  await b.wire.expect('initialized');
  for (const { id } of all) await openAs(b.wire, id);
  for (const { id } of all) {
    const turn = await b.wire.expect('turn/start');
    assert.deepEqual([turn['params'].threadId, turn['params'].input[0].text], [id, id]);
  }
  await b.clock.advance(5000);
  assert.ok(b.server.isAlive, 'a finished greeting disarms the startup deadline');
});

test('a Codex that never greets lets go of everyone, each told its writers are gone first', async () => {
  const b = bench({ area: 'project' });
  await b.wire.expect('initialize');
  const all = [b.open(threadOf()), b.open(threadOf())];
  await b.clock.advance(30_001);
  for (const { heard } of all) {
    assert.deepEqual(heard.events.slice(-2), [
      { type: 'writerExit', confirmed: true },
      { type: 'error', message: 'reason.codexStartupTimeout', fatal: true },
    ]);
    assert.equal(heard.of('started').length, 0);
  }
  assert.equal(b.server.isAlive, false);
  await b.wire.quiet();
});

test('a Codex start refused with a key says only the key', async () => {
  const b = bench({
    spawn: () => {
      throw new Fail('error.notConnected');
    },
  });
  const waiting = b.open(threadOf());
  await b.server.ended;
  assert.deepEqual(waiting.heard.fatal, ['error.notConnected']);
});

test('a Codex that cannot start is told to every waiting conversation, and the next one gets no silent wait', async () => {
  const b = bench({
    spawn: () => {
      throw new Error('not found');
    },
  });
  const waiting = b.open(threadOf());
  await b.server.ended;
  assert.deepEqual(waiting.heard.fatal, ['Codex could not start: not found']);
  assert.equal(b.server.isAlive, false);
  assert.equal(b.server.tryOpen({ thread: threadOf(), sink: () => {} }), undefined, 'the caller can take another server');
  const late = b.open(threadOf());
  assert.deepEqual(late.heard.events, [], 'the caller is never entered again from its own call');
  await flush();
  assert.deepEqual(late.heard.fatal, ['error.driverStopped']);
  assert.equal(await late.session.answer('x', true).value, undefined);
});

// ------------------------------------------------------------------------------------------------- what the opening asks for

test('a resume leaves the saved turns out only where Codex can', async () => {
  for (const [version, permissions, lean] of [
    ['faber/0.165.0', 'ask', false],
    ['faber/0.166.0-alpha.1', 'ask', false],
    ['faber/0.166.0', 'ask', true],
    ['faber/0.166.0', 'isolated', true],
  ] as const) {
    const b = bench({ permissions, area: 'project', windows: true });
    await greet(b.wire, version);
    const { session, heard } = b.open(threadOf(permissions, { resume: 'saved' }));
    session.send({ text: 'Continue here' });
    const { params } = await openAs(b.wire, 'saved', 'thread/resume');
    assert.deepEqual([params.threadId, params.excludeTurns], ['saved', lean ? true : undefined], `${version} ${permissions}`);
    const turn = await b.wire.expect('turn/start');
    assert.equal(turn['params'].input[0].text, 'Continue here');
    assert.deepEqual(heard.of('started'), [{ type: 'started', sessionId: 'saved', model: 'test' }]);
  }
});

test('guarded Windows threads take the new sandbox only after a checked greeting', async () => {
  for (const [windows, agent, expected] of [
    [true, 'faber/0.166.0 (Windows 10.0.26200)', true],
    [true, 'faber/0.166.1', true],
    [true, 'faber/0.166.0-alpha.1', false],
    [true, 'faber/0.166.0.1', false],
    [true, 'faber/0.165.9', false],
    [true, 'faber/+0.166.0', false],
    [true, 'unrecognized', false],
    [false, 'faber/0.166.0 (Linux)', false],
  ] as const) {
    for (const [area, resume, mode] of [
      ['chat', undefined, 'ask'],
      ['project', 'saved', 'acceptEdits'],
      ['project', undefined, 'plan'],
      ['project', undefined, 'dontAsk'],
    ] as const) {
      const b = bench({ permissions: mode, area, windows });
      b.open(threadOf(mode, resume ? { resume } : {}));
      await greet(b.wire, agent);
      const { params } = await b.wire.expect(resume ? 'thread/resume' : 'thread/start');
      const chosen = expected && mode !== 'dontAsk' ? 'mxc' : undefined;
      assert.equal(params.config?.['windows.sandbox'], chosen, `${windows} ${agent} ${mode}`);
    }
  }
});

test("an isolated thread turns the person's own tool servers off by name, and copies nothing of them", async () => {
  for (const area of ['chat', 'project'] as const) {
    for (const resume of [undefined, 'thread']) {
      const b = bench({ permissions: 'isolated', area, windows: true });
      b.wire.has = { config: 'ask', skills: { data: [{ skills: [{ scope: 'user', path: 'p/SKILL.md' }, { scope: 'repo', path: 'r/SKILL.md' }, { scope: 'system', path: 's/SKILL.md' }] }] }, hooks: 'ask' };
      const { heard } = b.open(threadOf('isolated', resume ? { resume } : {}));
      await greet(b.wire);
      const read = await b.wire.expect('config/read');
      b.wire.reply(read, { config: { mcp_servers: { 'github.push': { env: { TOKEN: 'synthetic-do-not-copy' } } } } });
      const { params } = await openAs(b.wire, 'thread', resume ? 'thread/resume' : 'thread/start');
      assert.deepEqual(params.config.mcp_servers['github.push'], { enabled: false });
      assert.deepEqual(params.config['skills.config'], [{ path: 'p/SKILL.md', enabled: false }]);
      assert.ok(!b.wire.bytes.includes('synthetic-do-not-copy'));
      assert.equal(heard.of('started').length, 1);
    }
  }
});

test('without the isolation read only the conversation that asked is let go', async () => {
  const b = bench({ permissions: 'isolated', area: 'project' });
  await greet(b.wire);
  const peer = b.open(threadOf('isolated'));
  await openAs(b.wire, 'peer');
  b.wire.has.config = 'ask';
  await work(b.wire, peer, 'peer');
  for (const [action, reason] of [
    ['timeout', 'reason.codexConfigTimeout'],
    ['refuse', 'error.projectSandbox'],
    ['close', undefined],
    ['stop', 'reason.codexConfigTimeout'],
  ] as const) {
    const stalled = b.open(threadOf('isolated'));
    stalled.session.send({ text: 'Do not deliver without isolation' });
    const read = await b.wire.expect('config/read');
    if (action === 'refuse') b.wire.refuse(read, 'unavailable', -32603);
    if (action === 'close') stalled.session.close();
    if (action === 'stop') stalled.session.interrupt();
    await b.clock.advance(action === 'refuse' || action === 'close' ? 1000 : 31_000);
    assert.deepEqual(stalled.heard.fatal, reason ? [reason] : [], action);
    assert.deepEqual(stalled.heard.exits, [true], action);
    assert.equal(interrupted(stalled.heard), action === 'stop');
    b.wire.reply(read, { config: {} });
    await b.wire.quiet('a late configuration opens no thread');
  }
  b.wire.emit(turnEnded('peer', 'peer'));
  await flush();
  assert.deepEqual([peer.heard.of('done').map(({ ok }) => ok), peer.heard.fatal], [[true], []]);
  await work(b.wire, peer, 'peer', 'next');
});

test('a conversation never opens with what Codex has of its own because the names could not be read', async () => {
  const answers: readonly [string, (wire: FakeServer, read: Message) => void][] = [
    ['reason.codexConfigTimeout', () => {}],
    ['reason.codexServersUnread', (wire, read) => wire.refuse(read, 'no such method')],
    ['reason.codexServersUnread', (wire, read) => wire.reply(read, { config: { mcp_servers: 'maps' } })],
    ['reason.codexServersUnread', (wire, read) => wire.reply(read, {})],
  ];
  for (const [reason, answer] of answers) {
    const b = bench({ permissions: 'ask', area: 'project' });
    b.wire.has.config = 'ask';
    await greet(b.wire);
    const heard = new Heard();
    b.server.openWithTools(threadOf('ask'), heard.sink, NO_DELIVERY);
    const read = await b.wire.expect('config/read');
    answer(b.wire, read);
    await b.clock.advance(31_000);
    assert.deepEqual([heard.fatal, heard.exits], [[reason], [true]]);
    b.wire.reply(read, { config: { mcp_servers: { maps: {} } } });
    assert.deepEqual((await b.wire.unread()).filter(({ method }) => method.startsWith('thread/')), [], 'nothing opened, then or later');
  }
});

// ---------------------------------------------------------------------------------------------------------------- the title

test('a conversation title names its thread once, and a Codex that cannot do it says nothing', async () => {
  const title = `Conversa em português ${'🦀é'.repeat(40)}`;
  for (const resume of [undefined, 't']) {
    for (const [given, instructions, fails] of [
      [title, undefined, false],
      [title, undefined, true],
      ['Internal title', 'Route.', false],
      [undefined, undefined, false],
    ] as const) {
      const b = bench();
      const more = { ...(resume ? { resume } : {}), ...(given ? { title: given } : {}), ...(instructions ? { instructions } : {}) };
      const { session, heard } = b.open(threadOf('ask', more));
      await greet(b.wire);
      const open = await b.wire.expect(resume ? 'thread/resume' : 'thread/start');
      session.send({ text: 'first' });
      b.wire.reply(open, { thread: { id: 't', model: 'test' } });
      if (given && !instructions) {
        const named = await b.wire.nextMessage();
        assert.equal(named['method'], 'thread/name/set');
        assert.deepEqual(named['params'], { threadId: 't', name: [...given].slice(0, 60).join('') });
        if (fails) b.wire.refuse(named, 'Method not found', -32601);
        else b.wire.reply(named, {});
      }
      assert.equal((await b.wire.nextMessage())['method'], 'skills/list', 'internal and untitled threads are never named');
      const first = await b.wire.nextMessage();
      assert.deepEqual([first['method'], first['params'].input[0].text], ['turn/start', 'first']);
      b.wire.reply(first, { turn: { id: 'one' } });
      b.wire.emit(turnEnded('t', 'one'));
      await flush();
      assert.equal(heard.of('error').length, 0);
      assert.equal(heard.of('done')[0]?.ok, true);
      session.send({ text: 'second' });
      assert.equal((await b.wire.nextMessage())['method'], 'turn/start', 'naming is never repeated');
    }
  }
});

// --------------------------------------------------------------------------------------------------- a stop while it opens

test('a stop before the thread opens cancels the message, not the next one', async () => {
  for (const leavePlan of [true, false]) {
    const b = bench();
    const { session, heard } = b.open(threadOf('ask', { resume: 't', leavePlan }));
    await greet(b.wire);
    const resume = await b.wire.expect('thread/resume');
    session.send({ text: 'Go ahead' });
    session.interrupt();
    assert.equal(await session.answer('missing', false).value, 'unknown');
    b.wire.reply(resume, { thread: { id: 't', model: 'test' } });
    await b.wire.quiet('stopped work is never sent');
    assert.ok(interrupted(heard), 'a cancelled turn that never started still ends the reply');
    assert.equal(heard.of('done')[0]?.inputTokens, 0);
    session.send({ text: 'after Stop' });
    assert.equal((await b.wire.expect('turn/start'))['params'].input[0].text, 'after Stop');
  }
});

// ---------------------------------------------------------------------------------------------- unsubscribe before a resume

/** A resume of a thread whose goal matters: it is let go of first, so it takes this conversation's settings. */
const beforeResume = async (nativeGoal: NativeGoalOpen) => {
  const b = bench({ permissions: 'dontAsk', area: 'project' });
  const one = openIdentified(b, threadOf('dontAsk', { resume: 't' }), identified(nativeGoal));
  await greet(b.wire);
  return { ...b, ...one, asked: await b.wire.expect('thread/unsubscribe') };
};
const goalAsked = async (nativeGoal: NativeGoalOpen) => {
  const one = await beforeResume(nativeGoal);
  one.wire.reply(one.asked, { status: 'unsubscribed' });
  return { ...one, asked: await one.wire.expect('thread/goal/get') };
};

test('a lost unsubscribe answer cannot leave a protected resume waiting, and its peer goes on', async () => {
  const b = await beforeResume('checkStopped');
  b.session.send({ text: 'Keep waiting' });
  const peer = await conversation(b, 'peer', threadOf('dontAsk'));
  await b.clock.advance(35_000);
  assert.deepEqual([b.heard.fatal, b.heard.exits, b.heard.of('started').length], [['reason.codexThreadOpenTimeout'], [true], 0]);
  assert.ok(b.server.isAlive);
  b.wire.reply(b.asked, { status: 'unsubscribed' });
  peer.session.send({ text: 'Peer continues' });
  const { params } = await b.wire.expect('turn/start');
  assert.deepEqual([params.threadId, params.input[0].text], ['peer', 'Peer continues']);
});

test('a stop during a goal rearm holds the goal, even with another message', async () => {
  const b = await goalAsked('rearm');
  b.session.send({ text: 'Rearm the work' });
  b.session.interrupt();
  b.session.send({ text: 'Answer a manual question' });
  assert.equal(await b.session.answer('missing', false).value, 'unknown');
  b.wire.reply(b.asked, { goal: { status: 'active' } });
  const open = await b.wire.expect('thread/resume');
  assert.equal(open['params'].config['features.goals'], false);
  b.wire.reply(open, { thread: { id: 't', model: 'test' } });
  assert.equal((await b.wire.expect('turn/start'))['params'].input[0].text, 'Answer a manual question');
});

test('a goal lookup without an answer opens after five seconds and keeps the message', async () => {
  for (const nativeGoal of ['checkStopped', 'rearm'] as const) {
    const b = await goalAsked(nativeGoal);
    b.session.send({ text: 'Ordinary request' });
    await b.clock.advance(4999);
    await b.wire.quiet();
    await b.clock.advance(1);
    const open = await b.wire.expect('thread/resume');
    assert.equal(open['params'].config?.['features.goals'], nativeGoal === 'checkStopped' ? false : undefined);
    b.wire.reply(b.asked, { goal: { status: 'active' } });
    b.wire.reply(open, { thread: { id: 't', model: 'test' } });
    assert.equal((await b.wire.expect('turn/start'))['params'].input[0].text, 'Ordinary request');
    const cleared = b.heard.of('nativeGoalHoldCleared').some(({ afterRearm }) => afterRearm);
    assert.equal(cleared, nativeGoal === 'rearm', 'a reopen that worked does not keep retrying the rearm');
  }
});

test('closing during the goal lookup drops the opening and the empty server ends', async () => {
  const b = await goalAsked('checkStopped');
  b.session.close();
  await b.clock.advance(1000);
  assert.deepEqual(b.heard.exits, [true]);
  await b.server.ended;
  await b.wire.quiet();
  assert.ok(b.wire.kills > 0);
});

// ------------------------------------------------------------------------------------------- an opening that is abandoned

type End = 'timeout' | 'close' | 'retire' | 'stop';
/** One conversation's opening (or its cut) stays unanswered while a peer works; its answer comes late, or is a refusal. */
const abandoned = async (end: End, late: string | undefined, cut: boolean): Promise<void> => {
  const b = bench({ area: 'project' });
  await greet(b.wire, 'faber/0.166.0');
  const thread = threadOf('ask', cut ? { resume: 'original' } : {});
  const lost = new Heard();
  const request = (heard: Heard) => ({ thread, sink: heard.sink, ...(cut ? { beforeTurn: 'cut' } : {}) });
  const session = b.server.openRequest(request(lost));
  if (cut) await openAs(b.wire, 'original', 'thread/resume');
  const delayed = await b.wire.expect(cut ? 'thread/revert' : 'thread/start');
  if (cut) assert.deepEqual(delayed['params'], { threadId: 'original', beforeTurnId: 'cut' });
  session.send({ text: 'Held input' });
  const peer = await conversation(b, 'peer', threadOf());
  await work(b.wire, peer, 'peer', 'turn');
  if (end === 'stop') {
    session.interrupt();
    await flush();
    assert.ok(interrupted(lost), 'the stop ends the reply before Codex answers');
  }
  b.wire.emit(turnEnded('peer', 'turn'));
  await flush();
  assert.equal(peer.heard.of('done')[0]?.ok, true);

  if (end === 'close') session.close();
  if (end === 'retire') session.retire();
  const closed = end === 'close' || end === 'retire';
  await b.clock.advance(closed ? 1000 : cut ? 95_000 : 35_000);
  assert.equal(lost.of('writers').at(-1)?.unknown, true, 'who writes is unknown without the thread');
  assert.deepEqual(lost.fatal, closed ? [] : ['reason.codexThreadOpenTimeout']);
  assert.deepEqual([lost.exits, lost.of('started').length, lost.of('turnStarted').length], [[], 0, 0]);
  assert.ok(b.server.isAlive);
  if (cut) {
    const second = new Heard();
    b.server.openRequest(request(second));
    await flush();
    assert.deepEqual([second.fatal, second.exits], [['error.sessionLost'], [true]], 'the cut may still be happening');
  }

  if (late === undefined) b.wire.refuse(delayed, 'Invalid params', -32602);
  else b.wire.reply(delayed, { thread: { id: late } });
  await flush();
  const cleanup = late ?? (cut ? 'original' : undefined);
  if (cleanup !== undefined && cleanup !== 'peer') {
    const letGo = await b.wire.expect('thread/unsubscribe');
    assert.equal(letGo['params'].threadId, cleanup);
    assert.deepEqual(lost.exits, []);
    b.wire.reply(letGo, { status: 'notLoaded' });
    await flush();
  }
  assert.deepEqual(lost.exits, late === 'peer' ? [] : [true]);
  assert.deepEqual([lost.of('started').length, lost.of('turnStarted').length], [0, 0]);
  await work(b.wire, peer, 'peer', 'next');
  b.wire.emit(turnEnded('peer', 'next'));
  await flush();
  assert.equal(peer.heard.of('done').length, 2, "the late opening never takes the peer's answers");
};
for (const [end, late, cut] of [
  ['timeout', 'late', false],
  ['timeout', 'peer', false],
  ['close', 'late', false],
  ['close', undefined, false],
  ['stop', 'late', false],
  ['timeout', 'original', true],
  ['close', 'original', true],
  ['timeout', undefined, true],
  ['retire', 'peer', true],
  ['stop', 'original', true],
] as const) {
  const what = `${cut ? 'a cut' : 'an opening'} left by a ${end}, ${late === undefined ? 'then refused' : `then answered as ${late}`}`;
  test(`${what}, reaches no peer and starts no held input`, () => abandoned(end, late, cut));
}

// ------------------------------------------------------------------------------------------------------------ idle release

const rested = async (confirms: boolean): Promise<void> => {
  const b = bench({ area: 'project' });
  await greet(b.wire, 'faber/0.166.0');
  const owner = await conversation(b, 'owner', threadOf());
  assert.equal(owner.heard.of('started').length, 1);
  const asked: boolean[] = [];
  owner.session.releaseIdle('owner', (ready) => (asked.push(ready), ready));
  b.wire.refuse(await b.wire.expect('thread/goal/get'), 'goals feature is disabled');
  b.wire.reply(await b.wire.expect('thread/unsubscribe'), { status: 'unsubscribed' });
  await b.clock.advance(15_000);
  b.wire.reply(await b.wire.expect('thread/unsubscribe'), { status: 'notSubscribed' });
  assert.deepEqual(asked, [true], 'the engine has the last word, once');
  await b.clock.advance(80_000);
  await b.wire.quiet('two looks are enough while nobody needs the thread');
  assert.ok(b.server.isAlive);

  const next = openIdentified(b, threadOf('ask', { resume: 'owner' }), identified('checkStopped', 'successor'));
  const onDemand = await b.wire.expect('thread/unsubscribe');
  assert.equal(onDemand['params'].threadId, 'owner');
  if (!confirms) {
    b.wire.reply(onDemand, { status: 'notSubscribed' });
    await b.clock.advance(91_000);
    assert.deepEqual(next.heard.fatal, [IDLE_RESUME_UNCONFIRMED], "the engine can go on from Faber's own history");
    assert.ok(b.server.isAlive);
    return;
  }
  b.wire.reply(onDemand, { status: 'notLoaded' });
  b.wire.reply(await b.wire.expect('thread/unsubscribe'), { status: 'notLoaded' });
  b.wire.reply(await b.wire.expect('thread/goal/get'), { goal: null });
  assert.equal((await openAs(b.wire, 'owner', 'thread/resume'))['params'].threadId, 'owner');
  assert.equal(next.heard.of('started').length, 1);
};
test('an idle thread is let go of, looked at twice, and looked at again when somebody needs it', () => rested(true));
test('an idle thread that never confirms its unload hands the next message to the saved history', () => rested(false));

test('an idle release the engine refuses, or one of a busy thread, lets go of nothing', async () => {
  const b = bench({ area: 'project' });
  await greet(b.wire, 'faber/0.166.0');
  const one = await conversation(b, 'one', threadOf());
  one.session.releaseIdle('one', () => false);
  b.wire.reply(await b.wire.expect('thread/goal/get'), { goal: null });
  await b.wire.quiet();
  await work(b.wire, one, 'one');
  const asked: boolean[] = [];
  one.session.releaseIdle('one', (ready) => (asked.push(ready), ready));
  await b.wire.quiet();
  assert.deepEqual(asked, [], 'a busy thread is not even asked about');
});

// ------------------------------------------------------------------------------------------------------------ who it is for

test("each conversation's commands carry its own identity, the server none, and the token dies with it", async () => {
  const b = bench({ area: 'project', permissions: 'dontAsk' });
  await greet(b.wire);
  const [mine, other] = [identified('ordinary', 'conv-1', 'fa1.one'), identified('ordinary', 'conv-2', 'fa1.two')];
  const first = openIdentified(b, threadOf('dontAsk'), mine);
  const { params } = await openAs(b.wire, 'a');
  openIdentified(b, threadOf('dontAsk'), other);
  const second = await openAs(b.wire, 'b');
  const env = (asked: Message): Message => {
    const { config } = asked;
    return config['shell_environment_policy.set'] ?? config.shell_environment_policy?.set ?? {};
  };
  assert.deepEqual([env(params).FABER_AGENT_TOKEN, env(params).FABER_CONVERSATION], ['fa1.one', 'conv-1']);
  assert.deepEqual([env(second['params']).FABER_AGENT_TOKEN, env(second['params']).FABER_CONVERSATION], ['fa1.two', 'conv-2']);
  const before = JSON.stringify(b.wire.messages.filter(({ method }) => method !== 'thread/start'));
  assert.ok(!before.includes('fa1.'), 'only the thread itself carries it');
  // A peer that prints it never shows it.
  await work(b.wire, { session: first.session, heard: first.heard }, 'a');
  b.wire.emit({ method: 'item/agentMessage/delta', params: { threadId: 'a', turnId: 'a', itemId: 'x', delta: 'see fa1.two here' } });
  await flush();
  assert.equal(first.heard.text, 'see [redacted] here');
  first.session.close();
  assert.equal(mine.revoked > 0, true);
  assert.equal(other.revoked, 0);
});

test('news for a thread nobody holds is ignored, and a line that is no JSON is told without ending anything', async () => {
  const b = bench();
  await greet(b.wire);
  const one = await conversation(b, 'one', threadOf());
  one.heard.clear();
  b.wire.emit(turnStarted('ghost', 'x'));
  b.wire.emit(turnEnded('ghost', 'x'));
  b.wire.raw('');
  b.wire.raw('[]');
  await flush();
  assert.deepEqual(one.heard.events, []);
  b.wire.raw('not json');
  await flush();
  assert.deepEqual(one.heard.events, [{ type: 'error', message: 'Unexpected output from Codex: not json', fatal: false }]);
  assert.ok(b.server.isAlive);
});
