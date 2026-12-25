// The turns of one conversation: who began them, the stop that races them, refusals, compactions and tool calls.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CodexThread } from '../../../src/drivers/codex/rules.ts';
import { threadOf } from './codex-rules.ts';
import { bench, conversation, delta, flush, greet, openAs, turnEnded, turnStarted, work } from './codex-wire.ts';
import type { Conversation, FakeServer, Heard, Message } from './codex-wire.ts';

const FULL = { permissions: 'dontAsk', area: 'project' } as const;
const opened = async (permissions: 'ask' | 'dontAsk' = 'dontAsk', more: Partial<CodexThread> = {}) => {
  const b = bench({ ...FULL, permissions });
  await greet(b.wire);
  return { ...b, ...(await conversation(b, 't', threadOf(permissions, more))) };
};
const lastError = (heard: Heard) => heard.of('error').at(-1);
const oks = (heard: Heard): boolean[] => heard.of('done').map(({ ok }) => ok);

// ------------------------------------------------------------------------------------------------- a turn Codex began itself

test("Codex's own continuation is delivered once, and a stop reaches its real turn", async () => {
  const { session, heard, wire } = await opened();
  session.send({ text: 'start the work' });
  const asked = await wire.expect('turn/start');
  wire.emit(turnStarted('t', 'first'));
  wire.emit(turnEnded('t', 'first'));
  await flush();
  assert.deepEqual([oks(heard), heard.of('ownTurn').length], [[true], 0], 'Faber sent the first turn');
  heard.clear();
  wire.emit(turnStarted('t', 'continuation'));
  wire.emit(turnStarted('t', 'continuation'));
  // Older servers answer with a submission id, even after the turn already ended.
  wire.reply(asked, { turn: { id: 'submission' } });
  wire.emit(delta('t', 'continuation', 'Working'));
  await flush();
  const news = heard.events.map(({ type }) => type).filter((type) => type !== 'writers');
  assert.deepEqual(news, ['ownTurn', 'turnStarted', 'text'], 'the reply opens once, before its text');
  session.send({ text: 'a follow-up' });
  wire.reply(await wire.expect('turn/start'), { turn: { id: 'follow-up-submission' } });
  wire.emit(delta('t', 'continuation', ' on'));
  await flush();
  assert.equal(heard.text, 'Working on');
  session.interrupt();
  const stop = await wire.expect('turn/interrupt');
  assert.deepEqual(stop['params'], { threadId: 't', turnId: 'continuation' });
  wire.reply(stop, {});
  wire.emit(turnEnded('t', 'continuation', 'interrupted'));
  await flush();
  assert.deepEqual(oks(heard), [false]);

  // A continuation racing with the stop is interrupted too, and opens no reply.
  heard.clear();
  wire.emit(turnStarted('t', 'late'));
  const again = await wire.expect('turn/interrupt');
  assert.deepEqual(again['params'], { threadId: 't', turnId: 'late' });
  wire.reply(again, {});
  const params = { threadId: 't', turnId: 'late', itemId: 'cmd', command: 'echo late', cwd: '.' };
  wire.emit({ id: 'late-approval', method: 'item/commandExecution/requestApproval', params });
  assert.deepEqual(await wire.nextMessage(), { id: 'late-approval', result: { decision: 'decline' } });
  wire.emit(delta('t', 'late', 'no'));
  wire.emit(turnEnded('t', 'late', 'interrupted'));
  await flush();
  assert.deepEqual([...new Set(heard.events.map(({ type }) => type))], ['writers', 'cursor']);
  const names = heard.of('writers').map(({ active }) => active.join());
  assert.ok(names.includes('turn:late'));
  assert.equal(names.at(-1), '');
});

// ------------------------------------------------------------------------------------------------------------- the stop

for (const [named, late, provisional] of [
  ['reply', false, false],
  ['notice', false, false],
  ['reply', true, false],
  ['reply', true, true],
] as const) {
  const when = late ? 'after the stop was given up on' : 'before the turn has an id';
  test(`a stop ${when} reaches the turn its ${provisional ? 'provisional reply, then its notice,' : named} names`, async () => {
    const b = bench();
    await greet(b.wire);
    const { session, heard } = await conversation(b, 't', threadOf());
    const { wire, clock } = b;
    // The process it runs in is seen to be gone, as a real one is.
    wire.killConfirms = late;
    session.send({ text: 'ordinary message' });
    const start = await wire.expect('turn/start');
    session.interrupt();
    assert.equal(await session.answer('missing', false).value, 'unknown');
    if (late) {
      await clock.advance(6000);
      assert.deepEqual(heard.fatal, ['error.cli.stopUnconfirmed']);
      session.close();
      assert.equal(await session.answer('missing', false).value, 'unknown');
      wire.emit({ method: 'account/updated', params: {} });
    }
    const first = provisional ? 'submission' : 'one';
    const reply = (): void => wire.reply(start, { turn: { id: first } });
    const notice = (): void => wire.emit(turnStarted('t', 'one'));
    (named === 'notice' ? notice : reply)();
    const stop = await wire.expect('turn/interrupt');
    assert.deepEqual(stop['params'], { threadId: 't', turnId: named === 'notice' ? 'one' : first });
    (named === 'notice' ? reply : notice)();
    if (provisional) assert.deepEqual((await wire.expect('turn/interrupt'))['params'], { threadId: 't', turnId: 'one' });
    await wire.quiet('one stop is asked once');
    wire.emit(turnEnded('t', 'one', 'interrupted'));
    await flush();
    if (late) {
      await b.server.ended;
      assert.deepEqual(heard.exits, [true], 'the closed conversation leaves once its turn ended');
    } else {
      assert.deepEqual([oks(heard), heard.fatal], [[false], []]);
    }
  });
}

test('a message sent before the stop is confirmed waits for the end of the turn', async () => {
  const one = await opened('ask');
  await work(one.wire, one, 't', 'one');
  one.session.interrupt();
  await one.wire.expect('turn/interrupt');
  one.session.send({ text: 'second' });
  await one.wire.quiet();
  one.wire.emit(turnEnded('t', 'one', 'interrupted'));
  assert.equal((await one.wire.expect('turn/start'))['params'].input[0].text, 'second');
});

test('a stop reaches the compaction that starts after a racing goal turn', async () => {
  const { session, heard, wire } = await opened();
  session.compact();
  wire.reply(await wire.expect('thread/compact/start'), {});
  wire.emit(turnStarted('t', 'goal'));
  wire.emit(delta('t', 'goal', 'Resumed'));
  await flush();
  assert.equal(heard.text, 'Resumed');
  heard.clear();
  session.interrupt();
  for (const turn of ['goal', 'compact']) {
    if (turn === 'compact') wire.emit(turnStarted('t', turn));
    const stop = await wire.expect('turn/interrupt');
    assert.equal(stop['params'].turnId, turn);
    wire.reply(stop, {});
    if (turn === 'compact') {
      wire.emit({ method: 'item/started', params: { threadId: 't', turnId: turn, item: { id: 'c', type: 'contextCompaction' } } });
    }
    wire.emit(turnEnded('t', turn, 'interrupted'));
    await flush();
  }
  assert.deepEqual(oks(heard), [false]);
  assert.deepEqual(heard.of('compactFinished').map(({ outcome }) => outcome), ['failed']);
  assert.equal(heard.of('ownTurn').length, 0);
});

// -------------------------------------------------------------------------------------------------------- a turn is refused

test('a refused first turn ends only its own reply, and an old answer never reaches the next one', async () => {
  const b = bench({ area: 'project' });
  await greet(b.wire);
  const { wire } = b;
  const peer = await conversation(b, 'peer', threadOf());
  peer.session.send({ text: 'Keep working' });
  const early = await wire.expect('turn/start');
  wire.emit(turnStarted('peer', 'working'));
  const refused = await conversation(b, 'refused', threadOf());
  refused.session.send({ text: 'Try once' });
  wire.refuse(await wire.expect('turn/start'), 'Test refusal', -32602);
  await flush();
  assert.equal(refused.heard.fatal.length, 1);
  assert.match(refused.heard.fatal[0] ?? '', /Test refusal/);
  refused.session.close();
  wire.emit(turnEnded('peer', 'working'));
  await flush();
  assert.deepEqual([oks(peer.heard), peer.heard.of('error')], [[true], []]);
  assert.ok(b.server.isAlive);

  peer.session.send({ text: 'Another turn' });
  const next = await wire.expect('turn/start');
  wire.refuse(early, 'Late error', -32602);
  wire.reply(next, { turn: { id: 'next' } });
  wire.emit(turnEnded('peer', 'next'));
  await flush();
  assert.deepEqual([oks(peer.heard), peer.heard.of('error')], [[true, true], []]);

  peer.session.send({ text: 'First submission' });
  const first = await wire.expect('turn/start');
  peer.session.send({ text: 'Second submission' });
  const second = await wire.expect('turn/start');
  wire.refuse(first, 'First submission rejected', -32602);
  await flush();
  assert.equal(lastError(peer.heard)?.fatal, false, 'another start still waits for its answer');
  wire.reply(second, { turn: { id: 'second' } });
  wire.emit(turnEnded('peer', 'second'));
  await flush();
  assert.deepEqual([oks(peer.heard), peer.heard.fatal], [[true, true, true], []]);
});

const compactions = (heard: Heard): string[] => heard.of('compactFinished').map(({ outcome }) => outcome);

test('a turn refused while the thread compacts ends its reply and not the session', async () => {
  const { session, heard, wire } = await opened('ask');
  for (const queued of [false, true]) {
    heard.clear();
    let compact: Message | undefined;
    if (!queued) {
      session.compact();
      compact = await wire.expect('thread/compact/start');
    }
    session.send({ text: 'work' });
    const start = await wire.expect('turn/start');
    if (queued) session.compact();
    await flush();
    wire.refuse(start, 'Refused during compaction', -32602);
    await flush();
    assert.deepEqual([lastError(heard)?.fatal, oks(heard)], [false, [false]], `queued: ${queued}`);
    compact ??= await wire.expect('thread/compact/start');
    wire.refuse(compact, 'Fixture compaction ended', -32602);
    await flush();
    assert.deepEqual(compactions(heard), ['failed']);
  }
});

test('a compaction that settles first leaves a refused turn fatal', async () => {
  for (const applied of [false, true]) {
    const { session, heard, wire } = await opened('ask');
    session.compact();
    const compact = await wire.expect('thread/compact/start');
    session.send({ text: 'Let compaction answer first' });
    const start = await wire.expect('turn/start');
    if (applied) {
      wire.reply(compact, {});
      wire.emit(turnStarted('t', 'compact'));
      const item = { id: 'summary', type: 'contextCompaction' };
      wire.emit({ method: 'item/completed', params: { threadId: 't', turnId: 'compact', item } });
      wire.emit(turnEnded('t', 'compact'));
    } else {
      wire.refuse(compact, 'Compaction refused', -32602);
    }
    await flush();
    assert.deepEqual(compactions(heard), [applied ? 'applied' : 'failed']);
    wire.refuse(start, 'Turn refused after compaction', -32602);
    await flush();
    assert.match(heard.fatal[0] ?? '', /Turn refused after compaction/);
  }
});

// ----------------------------------------------------------------------------------------------------- the mode of a turn

test('a plan names the model its thread runs, and an ordinary turn names no mode', async () => {
  for (const mode of ['plan', 'ask'] as const) {
    const b = bench({ permissions: mode });
    await greet(b.wire);
    const { session } = await conversation(b, 't', threadOf(mode, mode === 'plan' ? { effort: 'high' } : {}));
    session.send({ text: 'go' });
    const { collaborationMode } = (await b.wire.expect('turn/start'))['params'];
    if (mode === 'ask') assert.equal(collaborationMode, undefined);
    else assert.deepEqual([collaborationMode.mode, collaborationMode.settings.model, collaborationMode.settings.reasoning_effort], ['plan', 'test', 'high']);
  }
});

test('a plan approved to run leaves plan mode once', async () => {
  const b = bench({ permissions: 'acceptEdits' });
  const { session } = b.open(threadOf('acceptEdits', { resume: 't', leavePlan: true }));
  await greet(b.wire);
  await openAs(b.wire, 't', 'thread/resume');
  const modes: unknown[] = [];
  for (const turn of ['one', 'two']) {
    session.send({ text: turn });
    const asked = await b.wire.expect('turn/start');
    modes.push(asked['params'].collaborationMode?.mode);
    b.wire.reply(asked, { turn: { id: turn } });
    b.wire.emit(turnEnded('t', turn));
    await flush();
  }
  assert.deepEqual(modes, ['default', undefined]);
});

// ---------------------------------------------------------------------------------------------------------- steering a turn

test('a steer goes to the running turn, comes back by its tag, and one that failed is told', async () => {
  const one = await opened();
  await work(one.wire, one, 't', 'one');
  one.session.steer({ text: 'also this' }, 'tag-1');
  const asked = await one.wire.expect('turn/steer');
  assert.deepEqual([asked['params'].threadId, asked['params'].expectedTurnId, asked['params'].clientUserMessageId], ['t', 'one', 'tag-1']);
  one.wire.reply(asked, { turnId: 'one' });
  const item = { type: 'userMessage', id: 'u', clientId: 'tag-1' };
  one.wire.emit({ method: 'item/started', params: { threadId: 't', turnId: 'one', item } });
  one.session.steer({ text: 'too late' }, 'tag-2');
  one.wire.refuse(await one.wire.expect('turn/steer'), 'no active turn');
  await flush();
  assert.deepEqual(one.heard.of('injected').map(({ tag }) => tag), ['tag-1']);
  assert.deepEqual(one.heard.of('steerFailed').map(({ tag }) => tag), ['tag-2']);
  assert.deepEqual(one.heard.fatal, []);
});

test('a steer with no turn running fails at once and writes nothing', async () => {
  const one = await opened();
  one.session.steer({ text: 'nobody works' }, 'tag');
  await flush();
  assert.deepEqual(one.heard.of('steerFailed').map(({ tag }) => tag), ['tag']);
  await one.wire.quiet();
});

// -------------------------------------------------------------------------------------------------- the tools Faber answers

const call = async (wire: FakeServer, tool: string, id = 'rpc', args: unknown = { ask: 'do it' }): Promise<void> => {
  const params = { threadId: 't', turnId: 'one', callId: `call-${id}`, tool, arguments: args };
  wire.emit({ id, method: 'item/tool/call', params });
  await flush();
};
const working = async (): Promise<Conversation & { wire: FakeServer }> => {
  const one = await opened('dontAsk', { helper: 'offers', verify: true });
  await work(one.wire, one, 't', 'one');
  return one;
};

test('a helper call is answered once, by the id of its call', async () => {
  const { session, heard, wire } = await working();
  await call(wire, 'helper');
  assert.deepEqual(heard.of('helperCall').map(({ id, input }) => [id, input]), [['call-rpc', { ask: 'do it' }]]);
  assert.equal(await session.helperReplyDelivered('another', true, 'done').value, undefined);
  assert.equal(await session.helperReplyDelivered('call-rpc', true, 'done').value, 'delivered');
  assert.equal(await session.helperReplyDelivered('call-rpc', true, 'done').value, undefined);
  const answers = await wire.unread();
  assert.deepEqual(answers, [{ id: 'rpc', result: { success: true, contentItems: [{ type: 'inputText', text: 'done' }] } }]);
});

test('a helper result the pipe refused is not called delivered: the engine resumes the caller another way', async () => {
  const { session, wire } = await working();
  await call(wire, 'helper');
  wire.refuseNext(1);
  assert.equal(await session.helperReplyDelivered('call-rpc', true, 'done').value, undefined);
  await wire.quiet('the refused write left nothing');
});

test('a tool Faber does not have, and a request it does not know, are refused without a card', async () => {
  const { heard, wire } = await working();
  await call(wire, 'made_up');
  const refused = await wire.nextMessage();
  assert.equal(refused['id'], 'rpc');
  assert.equal(refused['result']?.success, false);
  wire.emit({ id: 'x', method: 'something/new', params: { threadId: 't' } });
  const unknown = await wire.nextMessage();
  assert.deepEqual([unknown['id'], unknown['result']], ['x', undefined]);
  assert.equal(typeof unknown['error'].code, 'number');
  assert.equal(heard.of('permission').length, 0);
});
