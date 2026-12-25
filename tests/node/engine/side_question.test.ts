// A question on the side, such as a judge's: its answer is bounded, its call is paid for once, and an account that stops
// being covered ends it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type EngineEvent, sessionFrom } from '../../../src/contract/driver.ts';
import type { Services, SideQuestion } from '../../../src/contract/ports.ts';
import { heldBy } from '../../../src/engine/auto/held.ts';
import { asker } from '../../../src/engine/sessions/ask.ts';
import type { Message } from '../../../src/shared/model.ts';

const judged = (watcher = false) => {
  const spent: { costUsd?: number }[] = [];
  const conversation: number[] = [];
  let [closed, covered, unbounded] = [0, true, 0];
  let timeUp = (): void => {};
  let sink: (event: EngineEvent) => void = () => {};
  const services = {
    news: { on: () => {} }, clock: { now: () => 0, after: (ms: number, then: () => void) => ((ms === 1000 && (timeUp = then)), () => {}) }, log: () => {}, dataDir: 'F:/x', launcher: { cli: () => ({}) },
    drivers: { claude: { open: (start: { sink: typeof sink }) => ((sink = start.sink), sessionFrom((c) => void (c.kind === 'close' && (closed += 1)))) } },
    routing: { whyNot: () => (covered ? null : 'billing'), signals: () => void (covered = false), quota: () => {}, paying: () => ((unbounded += 1), () => void (unbounded -= 1)), spent: (row: { costUsd?: number }) => void spent.push(row) },
    conversations: { get: () => ({}) }, plans: { spend: (_: string, usd: number) => void conversation.push(usd) },
  } as unknown as Services;
  const port = asker(services, async () => {}, () => () => {}, 5000);
  const question: SideQuestion = { vendor: 'claude', model: 'claude-sonnet-5-6', effort: 'medium', instructions: '', text: 'Compare.', withinMs: 1000, part: watcher ? 'watcher' : 'creativeJudge', ...(!watcher && { conversation: 'x' }) };
  return { answer: port.ask(question), say: (event: object) => sink(event as EngineEvent), spent, conversation, closed: () => closed, unbounded: () => unbounded, timeUp: () => timeUp() };
};
const done = { type: 'done', ok: true, reason: 'done', costTotalUsd: 0.25, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false };

test('a watcher stops above 2048 bytes without a conversation', async () => {
  const at = judged(true);
  await new Promise((next) => setImmediate(next));
  at.say({ type: 'text', text: 'é'.repeat(1024) });
  assert.equal(at.closed(), 0);
  at.say({ type: 'text', text: 'x' });
  assert.equal(at.closed(), 1);
  assert.equal(await at.answer, null);
});

test('an answer longer than a judge may give ends the question, and the price that still comes is added once', async () => {
  const at = judged();
  await new Promise((next) => setImmediate(next));
  at.say({ type: 'text', text: 'é'.repeat(2048) });
  assert.equal(at.closed(), 0, 'exactly the bound is taken');
  at.say({ type: 'text', text: 'x' });
  at.say({ type: 'text', text: 'ignored' });
  assert.equal(await at.answer, null);
  assert.equal(at.closed(), 1);
  at.say(done);
  at.say(done);
  assert.deepEqual(at.conversation, [0.25]);
  assert.deepEqual(at.spent.flatMap((row) => row.costUsd ?? []), [0.25]);
});

test('news that the account is no longer covered closes the question and gives no answer', async () => {
  const at = judged();
  await new Promise((next) => setImmediate(next));
  at.say({ type: 'signals', signals: { billing: 'usageBilled' } });
  assert.equal(await at.answer, null);
  assert.equal(at.closed(), 1);
});

test('a judge that takes too long is closed, gives no answer and holds no count of a cost still unknown', async () => {
  const at = judged();
  await new Promise((next) => setImmediate(next));
  assert.equal(at.unbounded(), 1);
  at.timeUp();
  assert.equal(await at.answer, null);
  assert.deepEqual([at.closed(), at.unbounded()], [1, 0]);
});

test('Auto asks again for what the live process was asked for, also when that was the default', () => {
  const reply = { id: 'a', role: 'assistant', text: '', at: 1, vendor: 'claude', model: 'the-name-the-cli-reported', effort: 'medium', status: 'done' } as Message;
  const live = (model: string | null) => ({ vendor: 'claude', model, effort: 'medium' }) as never;
  const of = (process: never | undefined) => heldBy([reply] as never, process)?.model;
  assert.deepEqual([of(live(null)), of(live('asked')), of(undefined)], [null, 'asked', 'the-name-the-cli-reported']);
});
