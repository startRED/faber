// The short servers that answer one question about the account and end: models, limits and the terminal's own sessions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexArgs } from '../../../src/drivers/codex/args.ts';
import { listCodexModels, listCodexThreads, readCodexAccountModels, readCodexLimits } from '../../../src/drivers/codex/control.ts';
import type { ControlOptions } from '../../../src/drivers/codex/control.ts';
import type { ModelInfo } from '../../../src/shared/engine.ts';
import type { EngineEvent } from '../../../src/drivers/contract.ts';
import { rules } from './codex-rules.ts';
import { FakeServer, flush, recording, replay, TestClock } from './codex-wire.ts';
import type { Entry, Message, Replay } from './codex-wire.ts';

const sent = (msg: Message): Entry => ({ input: true, msg });
const said = (msg: Message): Entry => ({ input: false, msg });
const GREETING = [sent({ id: 1, method: 'initialize' }), said({ id: 1, result: {} }), sent({ method: 'initialized' })];
const ISOLATED = codexArgs('chat', false, false, 'isolated');

const over = (entries: readonly Entry[], more: Partial<ControlOptions> = {}): Replay & { options: ControlOptions; clock: TestClock } => {
  const played = replay(entries);
  const clock = new TestClock();
  const options: ControlOptions = { command: 'codex', cwd: '/work/app', windows: false, spawn: played.spawn, timeoutMs: 3000, rules, clock, ...more };
  return { ...played, options, clock };
};

test('the model list comes from the account without hidden models', async () => {
  const { options, mismatches, args, wires } = over(recording('models'));
  const models = await listCodexModels(options);
  assert.deepEqual(mismatches, []);
  assert.deepEqual(models.map(({ id, label, isDefault }) => [id, label, isDefault]), [
    ['gpt-6.1-sol', 'GPT-6.1-Sol', true],
    ['gpt-6-astra', 'GPT-6-Astra', false],
  ]);
  assert.deepEqual(args, [ISOLATED]);
  assert.ok((wires[0]?.kills ?? 0) > 0, 'the server ends with its answer');
});

for (const modelsFirst of [false, true]) {
  test(`account and models share one isolated server, and ${modelsFirst ? 'the limits' : 'the models'} never coming loses nothing else`, async () => {
    const models = said({ id: 4, result: { data: [{ id: 'visible', isDefault: true }, { id: 'hidden', hidden: true }] } });
    const { options, mismatches, args, wires, clock } = over([
      ...GREETING,
      sent({ id: 2, method: 'account/rateLimits/read' }),
      sent({ id: 3, method: 'account/read' }),
      sent({ id: 4, method: 'model/list' }),
      ...(modelsFirst ? [models] : []),
      said({ id: 3, result: { account: { type: 'chatgpt', planType: 'plus', email: 'someone@example.com' } } }),
      ...(modelsFirst ? [] : [said({ id: 2, error: { code: -32601, message: 'missing' } })]),
    ]);
    const published: EngineEvent[][] = [];
    const found: ModelInfo[][] = [];
    const work = readCodexAccountModels({ ...options, timeoutMs: 20_000 }, (events) => void published.push(events)).then((list) => void found.push(list));
    await flush();
    assert.equal(published.length, modelsFirst ? 0 : 1, 'the account arrives before the model deadline');
    assert.equal(found.length, 0);
    await clock.advance(20_000);
    await work;
    assert.equal(published.length, 1);
    assert.ok(published[0]?.some((event) => event.type === 'signals' && event.signals.plan === 'plus'));
    assert.ok(!JSON.stringify(published).includes('someone@example.com'), "the account's address is dropped unread");
    assert.deepEqual(found.map((list) => list.map(({ id, isDefault }) => [id, isDefault])), [modelsFirst ? [['visible', true]] : []]);
    assert.deepEqual([mismatches, args], [[], [ISOLATED]]);
    assert.equal(wires[0]?.messages[3]?.['params'].refreshToken, false);
  });
}

test('the limits reading asks for no models and runs below the person\'s work', async () => {
  const background = replay([
    ...GREETING,
    sent({ id: 2, method: 'account/rateLimits/read' }),
    sent({ id: 3, method: 'account/read' }),
    said({ id: 2, result: { rateLimits: { primary: { usedPercent: 47, windowDurationMins: 10_080, resetsAt: 1_791_900_000 } } } }),
    said({ id: 3, result: { account: { type: 'chatgpt', planType: 'plus' } } }),
  ]);
  const { options, args } = over([], { spawnBackground: background.spawn });
  const events = await readCodexLimits(options);
  assert.ok(events.some((event) => event.type === 'quota' && event.window === 'seven_day' && Math.abs(event.used - 0.47) < 1e-9));
  assert.deepEqual([background.mismatches, background.args, args], [[], [ISOLATED], []]);
});

test("the terminal sessions of a folder come from the CLI's own list", async () => {
  const { options, mismatches, wires } = over(recording('threads'));
  const found = await listCodexThreads(options);
  assert.deepEqual(mismatches, []);
  assert.deepEqual(found, [
    { vendor: 'codex', id: '019a2b3c-0001-7000-8000-000000000001', title: 'Fix the login form', updatedAt: 1_791_623_000_000, model: 'gpt-6.1-sol' },
    { vendor: 'codex', id: '019a2b3c-0002-7000-8000-000000000002', title: 'why does the build fail on windows', updatedAt: 1_791_510_000_000 },
  ]);
  assert.deepEqual(wires[0]?.messages.at(-1)?.['params'], { cwd: '/work/app', limit: 30, sourceKinds: ['cli'] });
});

test('a Codex that never answers, refuses the greeting, ends or cannot start gives empty lists instead of hanging', async () => {
  const silent = over([]);
  const lists = Promise.all([listCodexModels(silent.options), listCodexThreads(silent.options)]);
  await silent.clock.advance(3000);
  assert.deepEqual(await lists, [[], []]);
  assert.ok(silent.wires.every(({ kills }) => kills > 0), 'a silent server is ended, not left behind');

  const refusing = over([sent({ id: 1, method: 'initialize' }), said({ id: 1, error: { code: -32600, message: 'no' } })]);
  assert.deepEqual(await listCodexModels(refusing.options), []);

  const ending = new FakeServer();
  const listed = listCodexModels({ ...silent.options, spawn: () => ending });
  await flush();
  ending.close();
  assert.deepEqual(await listed, []);

  const missing = (): never => {
    throw new Error('not found');
  };
  assert.deepEqual(await listCodexThreads({ ...silent.options, spawn: missing }), []);
});
