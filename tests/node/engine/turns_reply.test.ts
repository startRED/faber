// How what a CLI says lands in the replies: words, thinking and steps in their places, and messages that join a turn under way.
import assert from 'node:assert/strict';
import { mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import { endStep } from '../../../src/engine/turns/reply.ts';
import { decode, encode } from '../../../src/shared/codec/json.ts';
import { message } from '../../../src/shared/codec/model.ts';
import type { SendRequest } from '../../../src/shared/engine.ts';
import type { Message, Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { keyOf, openDesk, settled, until } from './support/desk.ts';

const running = async (_t: TestContext, vendor: Vendor = 'claude') => {
  const desk = await openDesk({ folder: temporaryFolder('reply'), vendor });
  const asks = (text: string, conversationId?: string): SendRequest => ({ area: 'chat', text, images: [], files: [], choice: { vendor }, ...(conversationId ? { conversationId } : {}) }) as SendRequest;
  const id = await desk.s.turns.send(asks('first'));
  await settled();
  const says = (...events: EngineEvent[]): void => events.forEach((event) => desk.says(id, event));
  const messages = (): readonly Message[] => desk.s.conversations.get(id)!.messages;
  const queued = () => desk.s.conversations.get(id)!.queued ?? [];
  /** The person writes while the reply runs and sends it now. */
  const sayNow = async (text: string): Promise<string> => {
    await desk.s.turns.send(asks(text, id));
    const item = queued().find((q) => q.text === text)!.id;
    await desk.call('send_queued', { id, turnId: item, cut: false });
    await settled();
    return item;
  };
  const steered = () => desk.commands.flatMap(({ command }) => (command.kind === 'steer' ? [command.turn.text] : []));
  const sends = () => desk.commands.flatMap(({ command }) => (command.kind === 'send' ? [command.turn.text] : []));
  const done = async (ok = true, reason = ''): Promise<void> => {
    says({ type: 'done', ok, reason, inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
    await settled();
  };
  return { desk, id, says, messages, queued, sayNow, steered, sends, done, asks };
};
const text = (words: string): EngineEvent => ({ type: 'text', text: words });
const step = (stepId: string, name = 'Read', parent?: string): EngineEvent => ({ type: 'tool', id: stepId, name, input: { file_path: 'a.txt' }, ...(parent ? { parent } : {}) });
const result = (stepId: string, words = 'done'): EngineEvent => ({ type: 'toolResult', id: stepId, ok: true, declined: false, text: words, parts: [] });

test('words around a step are split by a blank line, and each step keeps its place among them', async (t) => {
  const w = await running(t);
  w.says(text('🔎 Making a.txt.'), step('one', 'Write'), result('one'), { type: 'break', finalAnswer: false }, text('Now b.txt.'), step('two', 'Write'), result('two'));
  await w.done();
  const reply = w.messages().at(-1)!;
  assert.equal(reply.text, '🔎 Making a.txt.\n\nNow b.txt.');
  assert.deepEqual(reply.textBreaks, ['🔎 Making a.txt.'.length + 2]);
  assert.deepEqual(reply.tools!.map((s) => s.at), ['🔎 Making a.txt.'.length, reply.text.length]);
});

test('a step that wrote a file or opened a picture can be saved, whatever fraction the file’s time has', () => {
  const folder = temporaryFolder('reply-made');
  mkdirSync(join(folder, 'src'));
  for (const name of ['src/uses.ts', 'shot.png']) {
    writeFileSync(join(folder, name), 'x');
    utimesSync(join(folder, name), 1_700_000_000.1237, 1_700_000_000.1237);
  }
  assert.notEqual(statSync(join(folder, 'shot.png')).mtimeMs % 1, 0, 'the disk keeps the fraction');
  const m: Message = {
    id: 'm', role: 'assistant', text: '', at: 1, status: 'streaming',
    tools: [
      { id: 'wrote', name: 'Bash', input: { command: "cat > src/uses.ts <<'E'\nexport const a = 1;\nE\nnpm test" }, started: 1 },
      { id: 'looked', name: 'Read', input: { file_path: join(folder, 'shot.png') }, started: 1 },
    ],
  };
  for (const id of ['wrote', 'looked']) endStep(m, { type: 'toolResult', id, ok: true, declined: false, text: '', parts: [] }, [], folder, 2);
  assert.deepEqual(m.tools!.map((s) => s.made), [1_700_000_000_123, 1_700_000_000_123]);
  assert.deepEqual(decode(message, encode(message, m)).tools!.map((s) => s.made), [1_700_000_000_123, 1_700_000_000_123]);

  utimesSync(join(folder, 'shot.png'), new Date(-5500), new Date(-5500));
  endStep(m, { type: 'toolResult', id: 'looked', ok: true, declined: false, text: '', parts: [] }, [], folder, 2);
  assert.doesNotThrow(() => encode(message, m), 'a picture out of an archive may be dated before 1970');
});

test('several blocks of an answer, with empty ones at the end, keep their words apart and add nothing', async (t) => {
  const w = await running(t);
  w.says({ type: 'break', finalAnswer: false }, text('One.'), { type: 'break', finalAnswer: false }, { type: 'break', finalAnswer: false }, text('Two.'), { type: 'break', finalAnswer: false }, text(''), { type: 'break', finalAnswer: false });
  await w.done();
  const reply = w.messages().at(-1)!;
  assert.deepEqual([reply.text, reply.textBreaks], ['One.\n\nTwo.', [6]]);
});

test('each piece of thinking records where it falls among the words and the steps', async (t) => {
  const w = await running(t);
  w.says({ type: 'thinking', text: 'Look first. ' }, { type: 'thinking', text: 'Then act.' }, step('one'), result('one'), { type: 'thinking', text: 'Now answer.' }, text('Done.'), { type: 'thinking', text: 'Sure.' });
  await w.done();
  assert.deepEqual(w.messages().at(-1)!.thinkingMarks, [
    { from: 0, at: 0, steps: 0 },
    { from: 'Look first. Then act.'.length, at: 0, steps: 1 },
    { from: 'Look first. Then act.Now answer.'.length, at: 5, steps: 1 },
  ]);
});

test('the words of parallel and nested subagents stay on their own call, counted against its own steps', async (t) => {
  const w = await running(t);
  w.says(step('a', 'Agent'), step('b', 'Agent'), { type: 'childWords', parent: 'a', text: 'A starts.' }, { type: 'childWords', parent: 'b', text: 'B starts.' }, step('a1', 'Read', 'a'), { type: 'childWords', parent: 'a', text: 'A after its step.' }, step('inner', 'Agent', 'b'), { type: 'childWords', parent: 'inner', text: 'Deep.' });
  const words = (call: string) => w.messages().at(-1)!.tools!.find((s) => s.id === call)!.words?.map((x) => [x.at, x.text]);
  assert.deepEqual(words('a'), [[0, 'A starts.'], [1, 'A after its step.']]);
  assert.deepEqual(words('b'), [[0, 'B starts.']]);
  assert.deepEqual(words('inner'), [[0, 'Deep.']]);
  assert.equal(w.messages().at(-1)!.text, '');
});

test('two messages sent now during a Claude reply join its turn in order, and each goes to the CLI once', async (t) => {
  const w = await running(t);
  w.says(text('Working.'));
  const second = await w.sayNow('second');
  const third = await w.sayNow('third');
  assert.deepEqual(w.queued().map((q) => [q.text, q.sending]), [['second', true], ['third', true]]);
  w.says({ type: 'injected', tag: second }, text('About the second.'), { type: 'injected', tag: third }, text('About the third.'));
  await w.done();
  assert.deepEqual(w.messages().filter((m) => m.role === 'user').map((m) => m.text), ['first', 'second', 'third']);
  assert.deepEqual(w.queued(), []);
  assert.deepEqual(w.steered(), ['second', 'third']);
  assert.equal(w.sends().length, 1);
});

test('two messages Claude takes in together after its reply ended are both answered by a reply that stands', async (t) => {
  const w = await running(t);
  w.says(text('Working.'));
  const second = await w.sayNow('second');
  const third = await w.sayNow('third');
  w.says({ type: 'done', ok: true } as never);
  assert.deepEqual(w.queued().map((q) => q.text), ['second', 'third'], 'the next turn is theirs by itself');
  w.says({ type: 'ownTurn' }, { type: 'injected', tag: second }, { type: 'injected', tag: third }, text('About both.'));
  assert.deepEqual([w.queued(), w.messages().at(-1)!.text, w.messages().at(-1)!.status], [[], 'About both.', 'streaming']);
  await w.done();
  assert.deepEqual(w.messages().filter((m) => m.role === 'user').map((m) => m.text), ['first', 'second', 'third']);
  assert.equal(w.sends().length, 1);
});

test('a failed open and Stop both clear and resend the opening reply', async (t) => {
  for (const stop of [false, true]) {
    const { desk, id, says } = await running(t);
    const reply = desk.lastOf(id).id;
    desk.s.conversations.message(id, reply, (m) => void (m.openingSession = true));
    const before = desk.told.length;
    if (stop) desk.s.turns.interrupt(id, true);
    else says({ type: 'error', message: 'error.conversationGone', fatal: true });
    assert.equal(desk.lastOf(id).openingSession, undefined);
    assert.ok(desk.told.slice(before).some((e) => e.type === 'message' && e.conversationId === id && e.message.id === reply && !e.message.openingSession));
  }
});

test('a queued message waits for the last running tool', async (t) => {
  const w = await running(t);
  w.says(step('a', 'Bash'), step('b', 'Bash'));
  await w.desk.s.turns.send(w.asks('second', w.id));
  const state = () => [w.steered(), w.queued().map((q) => q.sending ?? false)];
  await settled();
  assert.deepEqual(state(), [[], [false]]);
  w.says(result('a'));
  await settled();
  assert.deepEqual(state(), [[], [false]]);
  w.says(result('b'));
  await settled();
  assert.deepEqual(state(), [['second'], [true]]);
});

test('a message that joins a running reply carries the rules of the model that writes it', async (t) => {
  const w = await running(t);
  const { vendor, asked, model } = w.desk.s.sessions.live(w.id)!;
  await w.desk.s.store.modelInstructions.change(() => [{ id: 'a', name: 'Rules', text: '', rules: 'Test first.', models: [`${vendor}:${asked ?? model ?? 'sonnet'}`], on: true }]);
  w.says(text('Working.'), step('slow'));
  await w.desk.s.turns.send(w.asks('One more thing', w.id));
  await w.desk.call('send_queued', { id: w.id, turnId: w.queued()[0]!.id, cut: false });
  await settled();
  assert.match(w.steered()[0]!, /^One more thing\n\n\[The person's standing rules[^]*\nTest first\.$/);
});

test('a waiting message can be edited until it is on its way, and then no more', async (t) => {
  const w = await running(t);
  w.says(text('Working.'), step('slow'));
  await w.desk.s.turns.send(w.asks('Original words', w.id));
  const item = w.queued()[0]!.id;
  await w.desk.call('edit_queued', { id: w.id, turnId: item, text: 'Edited words\nSecond line' });
  await w.desk.call('send_queued', { id: w.id, turnId: item, cut: false });
  await settled();
  assert.deepEqual(w.steered(), ['Edited words\nSecond line']);
  assert.equal(await keyOf(w.desk.call('edit_queued', { id: w.id, turnId: item, text: 'Too late' })), 'error.queueChanged');
  w.says({ type: 'injected', tag: item });
  assert.equal(await keyOf(w.desk.call('edit_queued', { id: w.id, turnId: item, text: 'Too late' })), 'error.queueChanged');
  assert.equal(w.messages().at(-2)!.text, 'Edited words\nSecond line');
});

test('a message written while helpers work in the background reaches Claude and stops none of them', async (t) => {
  const w = await running(t);
  w.says({ type: 'tool', id: 'agent', name: 'Agent', input: { run_in_background: true } }, result('agent', 'Async agent launched'), text('I started it.'), { type: 'settled' });
  await settled();
  await w.desk.s.turns.send(w.asks('Say kiwi', w.id));
  await settled();
  assert.deepEqual(w.steered(), ['Say kiwi']);
  assert.equal(w.desk.commands.filter((c) => c.command.kind === 'interrupt').length, 0);
  assert.equal(w.messages().at(-1)!.tools![0]!.ok, undefined, 'the helper is still at work');
  assert.deepEqual(w.desk.stopped, []);
});

test('a message Claude had read before a Stop is answered below the stopped reply', async (t) => {
  const w = await running(t);
  w.says(step('slow'));
  const item = await w.sayNow('Say pong');
  w.desk.s.turns.interrupt(w.id, true);
  await w.done(false, 'interrupted');
  w.says({ type: 'ownTurn' }, { type: 'injected', tag: item }, text('Pong'));
  await w.done();
  const all = w.messages();
  assert.deepEqual(all.map((m) => [m.role, m.status ?? null]), [['user', null], ['assistant', 'stopped'], ['user', null], ['assistant', 'done']]);
  assert.deepEqual([all[2]!.text, all[3]!.text], ['Say pong', 'Pong']);
  assert.deepEqual(w.queued(), []);
  assert.deepEqual(w.steered(), ['Say pong']);
});

test('a steer Codex refuses is sent again as the next turn, exactly once', async (t) => {
  const w = await running(t, 'codex');
  w.says(text('Counting.'));
  const item = await w.sayNow('Stop at ten');
  w.says({ type: 'steerFailed', tag: item });
  await settled();
  assert.equal(w.queued()[0]!.sending, undefined, 'it waits for the turn to end');
  assert.equal(w.sends().length, 1);
  await w.done();
  await until(() => w.sends().length > 1);
  assert.deepEqual(w.sends().slice(1), ['Stop at ten']);
  assert.deepEqual(w.steered(), ['Stop at ten']);
  assert.deepEqual(w.queued(), []);
  assert.deepEqual(w.messages().filter((m) => m.role === 'user').map((m) => m.text), ['first', 'Stop at ten']);
});

test('the result of a step that ran across a message joining the turn lands on the earlier reply', async (t) => {
  const w = await running(t, 'codex');
  w.says(step('slow', 'Bash'));
  const item = await w.sayNow('And then?');
  w.says({ type: 'injected', tag: item }, result('slow', 'it ran'));
  await w.done();
  const [, earlier, , later] = w.messages();
  assert.deepEqual([earlier!.tools![0]!.ok, earlier!.tools![0]!.output], [true, 'it ran']);
  assert.deepEqual(later!.tools, []);
});

test('a plan limit after a message joined the turn stops the new reply and leaves the first one done', async (t) => {
  const w = await running(t);
  w.says(text('First part.'));
  const item = await w.sayNow('More');
  w.says({ type: 'injected', tag: item }, text('Second'));
  await w.done(false, "You've hit your usage limit");
  const [, first, , second] = w.messages();
  assert.equal(first!.status, 'done');
  assert.notEqual(second!.status, 'done');
  assert.equal(second!.text, 'Second');
});

test('a dropped connection is not retried while a message of the person waits unread: the message goes instead', async (t) => {
  for (const waits of [false, true]) {
    const w = await running(t);
    const asked: unknown[] = [];
    Object.assign(w.desk.s.routing, { overloaded: (...what: unknown[]) => (asked.push(what), true) });
    w.says(step('slow'), { type: 'reason', key: 'reason.fail.connection' });
    if (waits) await w.sayNow('Do this instead');
    await w.done(false, 'connection lost');
    assert.equal(asked.length, waits ? 0 : 1);
  }
});
