// Recorded Codex sessions played through the driver: what the person gets must be what the recording holds.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineEvent, Session } from '../../../src/drivers/codex/contract.ts';
import { CodexServer } from '../../../src/drivers/codex/server.ts';
import type { CodexThread } from '../../../src/drivers/codex/rules.ts';
import { threadOf } from './codex-rules.ts';
import { firstWords, flush, Heard, optionsWith, play, recording, replay, TestClock } from './codex-wire.ts';
import type { Entry, Message } from './codex-wire.ts';

type React = (event: EngineEvent, session: Session) => boolean;
const run = (entries: readonly Entry[], react: React, more: Partial<CodexThread> = {}, first = firstWords(entries)) =>
  play(entries, (server, sink) => server.open(threadOf('ask', more), sink), first, react);
const untilDone: React = (event) => event.type === 'done';
const isAsk = ({ input, msg }: Entry): boolean => !input && msg['method'] === 'item/commandExecution/requestApproval';
/** A copy with one entry's message changed. */
const edited = (entries: Entry[], at: number, change: (message: Message) => void): Entry[] => {
  const copy = structuredClone(entries);
  assert.ok(copy[at]);
  change(copy[at].msg);
  return copy;
};
const itemOf = (entry: Entry | undefined): Message => (entry?.msg['params']?.item ?? {}) as Message;

// ------------------------------------------------------------------------------------------------------------ plain turns

const checkChat = async (entries: Entry[]): Promise<void> => {
  const expected = entries
    .filter(({ msg }) => msg['method'] === 'item/completed' && msg['params'].item.type === 'agentMessage')
    .map(({ msg }) => msg['params'].item.text as string)
    .join('');
  let dones = 0;
  const { heard, mismatches } = await run(entries, (event, session) => {
    if (event.type === 'done' && ++dones === 1) session.send({ text: 'Reply with just the word: pong' });
    return dones === 2;
  });
  assert.deepEqual(mismatches, []);
  assert.deepEqual(heard.events[0], { type: 'started', sessionId: '01a12513-0e42-7b63-9a21-c8698f522c12', model: 'gpt-6-luna' });
  assert.equal(heard.text, expected);
  assert.ok(heard.of('quota').some(({ window, used }) => window === 'seven_day' && Math.abs(used - 0.47) < 1e-9));
  assert.ok(heard.of('done').every(({ ok, inputTokens, outputTokens }) => ok && inputTokens > 0 && outputTokens > 0));
};

test('a chat of two turns gives its text, model, quota and tokens', () => checkChat(recording('chat')));

test('a renamed field in a recorded session turns the check red', async () => {
  const renamed = (method: string, from: string, to: string): Entry[] => {
    const entries = recording('chat');
    for (const { msg } of entries) {
      if (msg['method'] !== method) continue;
      msg['params'][to] = msg['params'][from];
      delete msg['params'][from];
    }
    return entries;
  };
  await assert.rejects(checkChat(renamed('item/agentMessage/delta', 'delta', 'text')));
  await assert.rejects(checkChat(renamed('turn/completed', 'turn', 'finished')));
  await assert.rejects(checkChat(renamed('thread/tokenUsage/updated', 'tokenUsage', 'usage')));
  await assert.rejects(checkChat(renamed('account/rateLimits/updated', 'rateLimits', 'limits')));
});

test('a pause in the recorded answer changes nothing of it', async () => {
  const entries = recording('chat-held');
  const { heard, mismatches } = await run(entries, untilDone);
  assert.deepEqual(mismatches, []);
  assert.notEqual(heard.text, '');
});

test('a stop ends the turn and the thread takes the next one', async () => {
  let [deltas, dones] = [0, 0];
  const { heard, mismatches } = await run(recording('interrupt'), (event, session) => {
    if (event.type === 'text' && ++deltas === 5) session.interrupt();
    if (event.type === 'done' && ++dones === 1) session.send({ text: 'Reply with just the word: pong' });
    return dones === 2;
  });
  assert.deepEqual(mismatches, []);
  assert.deepEqual(heard.of('done').map(({ ok, reason }) => [ok, ok ? '' : reason]), [[false, 'interrupted'], [true, '']]);
});

test('a new process continues the same thread', async () => {
  const resume = '01a1251a-252b-7031-bcb9-dd0b0adfc7ce';
  const { heard, mismatches } = await run(recording('resume'), untilDone, { resume });
  assert.deepEqual(mismatches, []);
  // The recording's CLI warns before it answers; that is shown, not dropped.
  const first = heard.events.find((event) => event.type !== 'native');
  assert.ok(first?.type === 'started' && first.sessionId === resume);
  assert.equal(heard.text.trim(), 'pong');
});

test('one process serves two conversations at once and keeps their answers apart', async () => {
  const { spawn, mismatches, args } = replay(recording('two'));
  const server = CodexServer.start(optionsWith(spawn, new TestClock()));
  const [a, b] = [new Heard(), new Heard()];
  const sessions = [a, b].map((heard) => server.open(threadOf('ask', { effort: 'medium' }), heard.sink));
  sessions[0]?.send({ text: 'In one word: what color is the sky on a clear day?' });
  sessions[1]?.send({ text: 'In one word: what color is fresh grass?' });
  for (let i = 0; i < 20 && (a.of('done').length === 0 || b.of('done').length === 0); i += 1) await flush();
  for (const session of sessions) session.close();
  await flush();
  assert.deepEqual(mismatches, []);
  assert.equal(args.length, 1, 'both conversations share one process');
  assert.deepEqual([a.text.trim(), b.text.trim()], ['Blue', 'Green']);
  assert.notEqual(a.of('started')[0]?.sessionId, b.of('started')[0]?.sessionId);
});

// -------------------------------------------------------------------------------------------------------------- approvals

const TWO_FILES = 'Create a.txt containing one. Then create b.txt containing two. Make each file in a separate step.';

test('the first command is allowed and the second declined, which is no failure', async () => {
  const asks: string[] = [];
  const { heard, mismatches } = await run(recording('tools'), (event, session) => {
    if (event.type === 'permission') {
      asks.push(event.tool);
      session.answer(event.requestId, asks.length === 1);
    }
    return event.type === 'done';
  }, {}, TWO_FILES);
  assert.deepEqual(mismatches, []);
  assert.deepEqual(asks, ['command', 'command']);
  assert.deepEqual(heard.of('toolResult').map(({ ok, declined }) => [ok, declined]), [[true, false], [false, true]]);
});

test('a command run inside a credential folder is refused without a card', async () => {
  const recorded = recording('tools');
  const at = recorded.findIndex(isAsk);
  const asked = edited(recorded, at, ({ params }) => Object.assign(params, { cwd: 'C:\\Users\\me\\.codex', command: 'type auth.json' }));
  const entries = edited(asked, at + 1, ({ result }) => (result.decision = 'decline'));
  const asks: string[] = [];
  const { mismatches } = await run(entries, (event, session) => {
    if (event.type === 'permission') {
      asks.push(JSON.stringify(event.input));
      session.answer(event.requestId, false);
    }
    return event.type === 'done';
  }, {}, TWO_FILES);
  assert.deepEqual(mismatches, []);
  assert.equal(asks.length, 1, 'only the second command is asked');
  assert.ok(!asks[0]?.includes('auth.json'));
});

/** A recorded session stopped at its first approval. */
const atApproval = async () => {
  const played = replay(recording('tools'));
  const heard = new Heard();
  const session = CodexServer.start(optionsWith(played.spawn, new TestClock())).open(threadOf(), heard.sink);
  session.send({ text: TWO_FILES });
  await flush();
  const wire = played.wires[0];
  const requestId = heard.of('permission')[0]?.requestId;
  assert.ok(wire);
  assert.equal(requestId, '0', 'Codex numbers its requests from 0 in each server');
  const decisions = (): number => wire.messages.filter(({ result }) => result?.decision !== undefined).length;
  return { ...played, heard, session, wire, requestId, decisions };
};

test('an answer that fails to write keeps the approval, and the retry is written once', async () => {
  const { session, wire, requestId, decisions, mismatches } = await atApproval();
  wire.refuseNext(1);
  assert.equal(await session.answer(requestId, true).value, 'writeFailed');
  assert.equal(decisions(), 0, 'the refused write left nothing on the wire');
  assert.equal(await session.answer(requestId, true).value, 'delivered');
  assert.equal(decisions(), 1);
  // One the thread never held, and one it already delivered, write nothing.
  assert.equal(await session.answer('7', true).value, 'unknown');
  assert.equal(await session.answer(requestId, true).value, 'unknown');
  assert.equal(decisions(), 1);
  assert.deepEqual(mismatches, []);
});

test('an answer that may be half written is never written again, and the shared process ends', async () => {
  const { session, wire, requestId, heard } = await atApproval();
  const before = wire.bytes.length;
  wire.tearNext(10);
  assert.equal(await session.answer(requestId, true).value, 'writeFailed');
  const after = wire.bytes.length;
  assert.ok(after > before, 'the first attempt put bytes on the wire');
  assert.notEqual(await session.answer(requestId, true).value, 'delivered');
  await flush();
  assert.equal(wire.bytes.length, after, 'nothing was written again');
  assert.equal(heard.fatal.length, 1);
  assert.equal(wire.kills > 0, true);
});

// -------------------------------------------------------------------------------------------------------------- questions

test('a question is the question card, and its answer goes back by id', async () => {
  const cards: unknown[] = [];
  const { heard, mismatches } = await run(recording('question'), (event, session) => {
    if (event.type === 'permission') {
      cards.push([event.tool, event.input]);
      const { questions } = event.input as { questions: { question: string }[] };
      session.answer(event.requestId, true, { [questions[0]?.question ?? '']: 'Português' });
    }
    return event.type === 'done';
  });
  assert.deepEqual(mismatches, []);
  const options = [
    { label: 'English', description: 'Write the note in English.' },
    { label: 'Português', description: 'Escreva a nota em português.' },
  ];
  const question = { question: 'Should the note be in English or Portuguese?', header: 'Idioma', multiSelect: false, options };
  assert.deepEqual(cards, [['AskUserQuestion', { questions: [question] }]]);
  assert.ok(heard.text.includes('em português'));
});

const questionAt = (entries: Entry[]): number => entries.findIndex(({ msg }) => msg['method'] === 'item/tool/requestUserInput');

test('a skipped question goes back unanswered', async () => {
  const recorded = recording('question');
  const entries = edited(recorded, questionAt(recorded) + 1, ({ result }) => (result.answers = {}));
  const { heard, mismatches } = await run(entries, (event, session) => {
    if (event.type === 'permission') session.answer(event.requestId, false);
    return event.type === 'done';
  });
  assert.deepEqual(mismatches, []);
  assert.equal(heard.of('permission').length, 1);
});

test('a request Codex resolved itself takes its card away and gets no answer', async () => {
  const recorded = recording('question');
  const at = questionAt(recorded);
  const { id: requestId, params } = recorded[at]?.msg as Message;
  const entries = structuredClone(recorded);
  entries[at + 1] = { input: false, msg: { method: 'serverRequest/resolved', params: { threadId: params.threadId, requestId } } };
  const { heard, mismatches } = await run(entries, untilDone);
  assert.deepEqual(mismatches, []);
  assert.equal(heard.of('permission').length, 1);
  assert.deepEqual(heard.of('permissionWithdrawn').map((event) => event.requestId), heard.of('permission').map((event) => event.requestId));
});

test('a secret question is never shown and goes back unanswered', async () => {
  const recorded = recording('question');
  const at = questionAt(recorded);
  const secret = edited(recorded, at, ({ params }) => (params.questions[0].isSecret = true));
  const { heard, mismatches } = await run(edited(secret, at + 1, ({ result }) => (result.answers = {})), untilDone);
  assert.deepEqual(mismatches, []);
  assert.equal(heard.of('permission').length, 0);
});

// -------------------------------------------------------------------------------------------------------------- subagents

const COPIER = 'call_abd8fed50e4141a6b7feaebc0a02089c';
const allowAll: React = (event, session) => {
  if (event.type === 'permission') session.answer(event.requestId, true);
  return event.type === 'done';
};

test('a subagent is a step of the reply, and its approval is the conversation\'s', async () => {
  const { heard, mismatches } = await run(recording('subagent'), allowAll);
  assert.deepEqual(mismatches, []);
  assert.deepEqual(heard.of('permission').map(({ tool }) => tool), ['command']);
  const tools = heard.of('tool');
  assert.deepEqual(tools.map(({ name, parent }) => [name, parent]), [['Agent', undefined], ['commandExecution', COPIER]]);
  assert.equal(tools[0]?.id, COPIER);
  assert.equal((tools[0]?.input as Message)['description'], 'copier');
  assert.ok(heard.of('toolResult').some(({ id, ok, text }) => id === COPIER && ok && text === 'done'), 'its last words settle its step');
  assert.equal(heard.text, 'done', "the subagent's own words never join the answer");
  // Codex counts the subagent's thread on its own; the reply's usage holds both.
  const done = heard.of('done')[0];
  assert.deepEqual([done?.inputTokens, done?.outputTokens], [129_470, 199]);
  assert.notEqual(done?.costTotalUsd, undefined);
});

test("a subagent's words reach its step in order with its commands", async () => {
  const entries = recording('subagent');
  const at = entries.findIndex((entry) => entry.msg['method'] === 'item/started' && itemOf(entry)['type'] === 'commandExecution');
  const item = { type: 'agentMessage', id: 'm1', text: 'I will copy the file first.', phase: 'commentary' };
  const threadId = entries[at]?.msg['params'].threadId;
  entries.splice(at, 0, { input: false, msg: { method: 'item/completed', params: { threadId, item } } });
  const { heard, mismatches } = await run(entries, allowAll);
  assert.deepEqual(mismatches, []);
  const seen = heard.events.flatMap((event) => {
    if (event.type === 'childWords') return [`words ${event.parent} ${event.text}`];
    return event.type === 'tool' && event.parent !== undefined ? [`tool ${event.parent} ${event.name}`] : [];
  });
  assert.deepEqual(seen, [`words ${COPIER} I will copy the file first.`, `tool ${COPIER} commandExecution`]);
  assert.equal(heard.text, 'done');
});

for (const late of [false, true]) {
  test(`a subagent's approval ${late ? 'after' : 'open at'} the end of its turn is refused`, async () => {
    const recorded = recording('subagent');
    const ask = recorded.findIndex(isAsk);
    const parent = recorded.find(({ msg }) => msg['result']?.thread?.id !== undefined)?.msg['result'].thread.id;
    const end = recorded.findLastIndex(({ input, msg }) => !input && msg['method'] === 'turn/completed' && msg['params'].threadId === parent);
    const command = recorded.findLastIndex((entry, at) => at < ask && itemOf(entry)['type'] === 'commandExecution');
    const order = late ? [end, command, ask] : [ask, end];
    const entries = [...recorded.slice(0, late ? command : ask), ...order.map((at) => recorded[at] as Entry)];
    const { spawn, wires, mismatches } = replay([...entries, { input: true, msg: { id: 0, result: { decision: 'decline' } } }]);
    const heard = new Heard();
    const session = CodexServer.start(optionsWith(spawn, new TestClock())).open(threadOf(), heard.sink);
    session.send({ text: firstWords(recorded) });
    await flush();
    await flush();
    const decisions = wires[0]?.messages.flatMap(({ result }) => (result?.decision === undefined ? [] : [result.decision]));
    assert.deepEqual(decisions, ['decline']);
    assert.equal(heard.of('done')[0]?.incomplete, true, "a subagent still at work leaves the reply's usage incomplete");
    assert.equal(heard.of('permission').length, late ? 0 : 1);
    const after = heard.events.slice(heard.events.findIndex((event) => event.type === 'done'));
    assert.ok(!after.some((event) => event.type === 'tool'), "a subagent's late step reaches no reply");
    assert.deepEqual(mismatches, []);
    session.close();
  });
}
