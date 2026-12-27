// When each account is read, that a reading never costs anything, and what the person's own commands about the quota answer.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { EngineEvent } from '../../../src/contract/driver.ts';
import { CODEX_GAP, CLAUDE_GAP, FAST_FOR, TICK } from '../../../src/core/cadence.ts';
import { probeIsFree, readsFast } from '../../../src/engine/quota_watch.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { newAccount, record, worked } from '../../../src/store/ledger.ts';
import { DAY, NOW, type RoutingDesk, routingDesk, settle } from './support/routing_desk.ts';

const PERSON = { outside: false, checkRevoked: () => {} };
const TEXT = 'You are currently using your subscription to power your Claude Code usage\n\nCurrent session: 10% used · resets Oct 10, 10:10am\nCurrent week (all models): 36% used · resets Oct 16, 8:00am';
const usage = (text = TEXT, turns = 0): string =>
  JSON.stringify({ is_error: false, num_turns: turns, total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, result: text });
const reads = (d: RoutingDesk, what = '/usage'): number => d.ran.filter((r) => r.args.includes(what)).length;
const claude = (d: RoutingDesk) => d.disk.ledger.claude;
const focus = async (d: RoutingDesk, visible = true, focused = true): Promise<void> => {
  await d.module.handlers.quota_attention?.({ visible, focused }, PERSON);
  await settle();
};
const used = (d: RoutingDesk, window: string): number | undefined => d.port.snap('claude').windows.find(([name]) => name === window)?.[1].used;

test('Claude is read by its own usage command, and the reading is evidence that no model ran', async () => {
  const d = await routingDesk({ installed: ['claude'], prints: () => usage() });
  await settle();
  assert.deepEqual([used(d, 'five_hour'), used(d, 'seven_day')], [0.1, 0.36]);
  assert.deepEqual(claude(d).zero_turn_readings, claude(d).readings);
  assert.deepEqual([claude(d).spans.length, Object.keys(claude(d).own_spend).length], [0, 0], 'a reading is no request');
  assert.equal(reads(d), 1);
});

test('a usage command that asked a model is never run again', async () => {
  const d = await routingDesk({ installed: ['claude'], prints: () => usage(TEXT, 1) });
  await settle();
  assert.deepEqual(claude(d).readings, {}, 'nothing it says is believed');
  d.clock.tick(3600_000);
  await focus(d);
  assert.equal(reads(d), 1);
});

const NO_WINDOWS = usage('You are currently using your subscription to power your Claude Code usage');
const iso = (at: number): string => new Date(at * 1000).toISOString();
const controls = (message: unknown): readonly unknown[] => {
  const { request_id, request } = message as { request_id: string; request: { subtype: string } };
  const window = (utilization: number, at: number): object => ({ utilization, resets_at: iso(at) });
  const response = request.subtype === 'initialize' ? {} : { session: { total_cost_usd: 0, model_usage: {} }, rate_limits_available: true, rate_limits: { model_scoped: [], five_hour: window(22, NOW + 7000), seven_day: window(31, NOW + 400_000), extra_usage: { is_enabled: false } } };
  return [{ type: 'control_response', response: { subtype: 'success', request_id, response } }];
};
test('an answer without percentages is read by control requests, before any request to a model', async () => {
  const d = await routingDesk({ installed: ['claude'], prints: () => NO_WINDOWS, answers: controls });
  await settle();
  assert.deepEqual([used(d, 'five_hour'), used(d, 'seven_day')], [0.22, 0.31]);
  assert.equal(Object.keys(claude(d).zero_turn_readings).length, 2);
  assert.equal(reads(d, 'Reply ok.'), 0);
});

test('the control request comes first, and the slow usage command only when it told nothing', async () => {
  const d = await routingDesk({ installed: ['claude'], prints: () => usage(), answers: controls });
  await settle();
  assert.equal(used(d, 'seven_day'), 0.31);
  assert.equal(reads(d), 0);
});

test('a CLI that has only an old copy is not asked for it in words; a free request reads the windows', async () => {
  const none = (message: unknown): readonly unknown[] => {
    const { request_id, request } = message as { request_id: string; request: { subtype: string } };
    const response = request.subtype === 'initialize' ? {} : { session: { total_cost_usd: 0, model_usage: {} }, rate_limits_available: true, rate_limits: null };
    return [{ type: 'control_response', response: { subtype: 'success', request_id, response } }];
  };
  const d = await routingDesk({ installed: ['claude'], prints: (args) => (args.includes('/usage') ? usage() : PROBE), answers: none });
  await settle();
  assert.equal(used(d, 'seven_day'), undefined);
  d.port.signals('claude', { paidFallback: false });
  d.clock.tick(CLAUDE_GAP * 1000);
  await focus(d);
  assert.deepEqual([reads(d), reads(d, 'Reply ok.'), used(d, 'seven_day')], [0, 1, 0.15]);
});

test('a reading that told nothing is not asked again before the timer', async () => {
  const d = await routingDesk({ installed: ['claude'], prints: () => NO_WINDOWS });
  await settle();
  d.clock.tick(CLAUDE_GAP * 1000);
  await focus(d);
  assert.equal(reads(d), 1, 'the vendor limits how often an account may ask');
  for (let at = CLAUDE_GAP; at < 15 * 60; at += TICK) d.clock.tick(TICK * 1000);
  await settle();
  assert.equal(reads(d), 1, 'the look at focus used up the slot');
  for (let at = 0; at < 5 * 60; at += TICK) d.clock.tick(TICK * 1000);
  await settle();
  assert.equal(reads(d), 2);
  assert.equal(d.logged.filter((line) => line.includes('no quota window')).length, 1, 'said once');
});

const PROBE = [
  { type: 'rate_limit_event', rate_limit_info: { overageStatus: 'rejected', unifiedWindows: { five_hour: { utilization: 0, resetsAt: NOW + 7000 }, seven_day: { utilization: 0.15, resetsAt: NOW + 400_000 } } } },
  { type: 'result', is_error: false, total_cost_usd: 0.0001 },
].map((line) => JSON.stringify(line)).join('\n');
test('a real request reads the windows only where nothing can be charged for it', async () => {
  const prints = (args: readonly string[]): string => (args.includes('/usage') ? NO_WINDOWS : PROBE);
  const d = await routingDesk({ installed: ['claude'], prints });
  await settle();
  assert.equal(reads(d, 'Reply ok.'), 0, 'nobody said that extra usage is off');
  d.port.signals('claude', { paidFallback: false });
  d.clock.tick(CLAUDE_GAP * 1000);
  await focus(d);
  assert.equal(reads(d, 'Reply ok.'), 1);
  assert.equal(used(d, 'seven_day'), 0.15);
  assert.deepEqual(claude(d).zero_turn_readings, {}, 'a probe is a model turn');
});

test('focus and the end of a turn read again after the pause; a window that is only shown does not', async () => {
  const d = await routingDesk({ installed: ['claude'], prints: () => usage() });
  await settle();
  d.clock.tick(40_000);
  await focus(d, false, false);
  await focus(d, true, false);
  await focus(d);
  assert.equal(reads(d), 1, 'read less than five minutes ago');
  d.clock.tick(CLAUDE_GAP * 1000);
  await focus(d, true, false);
  assert.equal(reads(d), 1);
  await focus(d);
  await focus(d);
  assert.equal(reads(d), 2);
  d.clock.tick(CLAUDE_GAP * 1000 + 1000);
  d.s.news.say('turnEnded', { conversation: 'c', reply: 'r', sid: 1, ok: true, stopped: false, end: 'done' as never });
  await settle();
  assert.equal(reads(d), 3);
});

test('with nothing happening it is read every quarter of an hour, and a failure keeps nobody unread', async () => {
  let says = 'not json';
  const d = await routingDesk({ installed: ['claude'], prints: () => says });
  await settle();
  assert.equal(used(d, 'five_hour'), undefined);
  says = usage();
  for (let at = 0; at < 14 * 60; at += TICK) d.clock.tick(TICK * 1000);
  await settle();
  assert.equal(reads(d), 1);
  for (let at = 0; at < 2 * 60; at += TICK) d.clock.tick(TICK * 1000);
  await settle();
  assert.equal(reads(d), 2);
  assert.equal(used(d, 'five_hour'), 0.1);
});

test('one reading at a time, of any account, and none once Faber closes', async () => {
  for (const close of [false, true]) {
    let release = (): void => {};
    const held = new Promise<void>((done) => void (release = done));
    let codex = 0;
    const d = await routingDesk({ prints: async () => (await held, usage()), codexAccount: async () => ((codex += 1), []) });
    await settle();
    d.clock.tick(1200_000);
    await focus(d);
    assert.deepEqual([reads(d), codex], [1, 0]);
    if (close) await d.module.stop?.();
    release();
    await settle();
    assert.equal(codex, close ? 0 : 1);
  }
});

test('what was read before the PC slept is old, and the jump after it is nobody\'s', async () => {
  let says = usage();
  let release: (() => void) | undefined;
  const d = await routingDesk({ installed: ['claude'], prints: async () => (release === undefined ? says : new Promise((done) => void (release = () => done(says)))) });
  await settle();
  says = usage(TEXT.replace('36%', '86%'));
  release = () => {};
  // The clock jumps without a look in between.
  const woke = 8 * 3600_000;
  const { now } = d.clock;
  d.clock.now = () => now() + woke;
  d.clock.tick(TICK * 1000);
  await settle();
  assert.equal(reads(d), 2);
  assert.ok(Object.values(claude(d).readings).every((r) => r.read_at < NOW + 2 * 3600));
  assert.deepEqual(claude(d).zero_turn_readings, {});
  release();
  await settle();
  assert.equal(used(d, 'seven_day'), 0.86);
  assert.equal(d.port.usage()[0]?.foreignUse, false);
});

test('the first question to Codex names its models and its account, and one that told nothing counts for no failure', async () => {
  for (const [plan, events] of [[null, []], [null, [{ type: 'signals', signals: { billing: 'subscription' } }]], ['plus', [{ type: 'signals', signals: { billing: 'subscription', plan: 'plus' } }]]] as [string | null, EngineEvent[]][]) {
    const d = await routingDesk({ installed: ['codex'], codexSays: events });
    await settle();
    const of = d.port.usage().find((u) => u.vendor === 'codex');
    assert.deepEqual([of?.plan ?? null, d.port.codexModels().length > 0], [plan, true]);
    const shown = d.told.findLast((e) => e.type === 'usage');
    if (events.length > 0) assert.deepEqual(shown?.type === 'usage' && shown.vendors.find((u) => u.vendor === 'codex'), of, 'the screen hears it too');
  }
  const says: EngineEvent[] = [];
  const d = await routingDesk({ installed: ['codex'], codexSays: says });
  await settle();
  d.clock.tick(601_000);
  await settle();
  d.told.length = 0;
  d.port.renewModels();
  await settle();
  assert.deepEqual(d.told.map((e) => e.type).filter((type) => type === 'usage'), [], 'nothing was said of the account');
  d.clock.tick(601_000);
  await settle();
  says.push({ type: 'signals', signals: { billing: 'subscription' } });
  d.told.length = 0;
  d.port.renewModels();
  await settle();
  const shown = d.told.findLast((e) => e.type === 'usage');
  assert.deepEqual(shown?.type === 'usage' && shown.vendors, [...d.port.usage()], 'and that it names no plan');
});

test('Codex is read by its server; three failures in a row ask for the plan, but not three in a minute', async () => {
  let says: readonly EngineEvent[] = [];
  const d = await routingDesk({ installed: ['codex'], codexAccount: async () => says });
  await settle();
  const failed = (): number => d.port.usage().filter((u) => u.askForPlan).length;
  d.port.signals('codex', { billing: 'subscription' });
  for (let i = 0; i < 3; i += 1) {
    d.clock.tick(CODEX_GAP * 1000);
    await focus(d);
  }
  assert.equal(failed(), 0);
  for (let i = 0; i < 2; i += 1) {
    d.clock.tick(15 * 60_000);
    await focus(d);
  }
  assert.equal(failed(), 1);
  says = [{ type: 'signals', signals: { plan: 'plus', billing: 'subscription' } }, { type: 'quota', window: 'seven_day', used: 0.44, resetsAt: NOW + 4 * DAY }];
  d.clock.tick(CODEX_GAP * 1000);
  await focus(d);
  assert.equal(failed(), 0);
  assert.equal(d.disk.ledger.codex.readings.seven_day?.used, 0.44);
});

test('a vendor is read fast only while its own recent work is not in the reading', () => {
  const read = (at: number) => {
    const account = newAccount();
    account.live.lag = 600;
    record(account, 'five_hour', 0.1, NOW + 10_000, at, 0);
    return account;
  };
  const after = (account: ReturnType<typeof read>, finished: number) => (worked(account, { start: finished - 60, finished, model: 'm', cost: null, incomplete: false }, finished), account);
  assert.equal(readsFast(read(NOW - 600), false, 300, NOW), false);
  assert.equal(readsFast(after(read(NOW - 300), NOW - 100), false, 300, NOW), true);
  assert.equal(readsFast(after(read(NOW - 299), NOW - 100), false, 300, NOW), false);
  assert.equal(readsFast(read(NOW - 300), true, 300, NOW), true, 'a turn runs and nothing refreshed the reading');
  assert.equal(readsFast(read(NOW - 10), true, 300, NOW), false);
  const stuck = after(read(NOW - 4000), NOW - FAST_FOR);
  assert.equal(readsFast(stuck, false, 300, NOW), true);
  assert.equal(readsFast(stuck, false, 300, NOW + 1), false, 'readings that keep failing are not tried fast for good');
  assert.equal(readsFast(after(newAccount(), NOW - 100), true, 300, NOW), false, 'never read: the timer\'s turn');
});

test('a probe runs only where it cannot be charged', () => {
  const said = (at: number, off: boolean | null = false) => newAccount({ paid_fallback: off, paid_fallback_at: at });
  const never = Number.NEGATIVE_INFINITY;
  assert.equal(probeIsFree(newAccount(), 'subscription', NOW, never), false, 'nothing known');
  assert.equal(probeIsFree(said(NOW - 600), 'subscription', NOW, never), true);
  assert.equal(probeIsFree(said(NOW - 7200), 'subscription', NOW, never), false, 'said too long ago');
  assert.equal(probeIsFree(said(NOW + 600), 'subscription', NOW, never), false, 'a clock set back');
  assert.equal(probeIsFree(said(NOW - 600, true), 'subscription', NOW, never), false);
  assert.equal(probeIsFree(said(NOW - 600, null), 'subscription', NOW, never), false);
  assert.equal(probeIsFree(said(NOW - 600), 'usageBilled', NOW, never), false);
  const extra = said(NOW - 600);
  extra.live.overageActive = true;
  assert.equal(probeIsFree(extra, 'subscription', NOW, never), false);
  assert.equal(probeIsFree(said(NOW - 600), 'subscription', NOW, NOW - 300), false, 'a probe gave no clean reading since');
  assert.equal(probeIsFree(said(NOW - 600), 'subscription', NOW, NOW - 600), true);
});

// ---- The person's commands ----

test('the quota command answers the readings as their CLI said them, and the usage', async () => {
  const d = await routingDesk();
  d.port.quota('codex', { window: 'seven_day', used: 0.4, resetsAt: NOW + DAY });
  d.port.quota('claude', { window: 'seven_day', used: 0.2, resetsAt: NOW + DAY });
  d.port.quota('claude', { window: 'five_hour', used: 0.123_456, resetsAt: NOW + 60 });
  const said = (await d.module.handlers.quota?.({}, PERSON)) as { quotas: { vendor: string; window: string; used: number }[]; usage: unknown[] };
  assert.deepEqual(said.quotas.map((q) => [q.vendor, q.window, q.used]), [['claude', 'five_hour', 0.123_456], ['claude', 'seven_day', 0.2], ['codex', 'seven_day', 0.4]]);
  assert.equal(said.usage.length, 2);
});

test('the plan the person names is shown and kept, and changes nothing about billing', async () => {
  const d = await routingDesk({ status: '{"loggedIn":true}' });
  await d.module.handlers.answer_plan?.({ vendor: 'claude', plan: '  Max 20x! ' }, PERSON);
  await settle();
  assert.equal(claude(d).typed_plan, 'max20x');
  assert.equal(d.port.usage()[0]?.plan, 'max20x');
  assert.equal(d.port.whyNot('claude', undefined, false, 'turn'), 'error.billingUnknown');
  await d.module.handlers.answer_plan?.({ vendor: 'claude', plan: '!!' }, PERSON);
  assert.equal(claude(d).typed_plan, 'max20x');
});

test('what Auto learned is forgotten, and a forget that was not saved says so', async () => {
  const d = await routingDesk();
  d.disk.learned = { kinds: { code: { marks: [], lifted: true, at: NOW } } };
  d.saves.fails = true;
  await assert.rejects(async () => d.module.handlers.forget_auto_learned?.({}, PERSON), (e) => e instanceof Fail && e.key === 'error.autoLearned.forget');
  assert.deepEqual(d.s.store.learned.now(), { kinds: {} });
  d.saves.fails = false;
  await d.module.handlers.forget_auto_learned?.({}, PERSON);
  assert.deepEqual(d.disk.learned, { kinds: {} });
});

test('an answer the person goes on from was kept; one asked again was not good enough', async () => {
  const d = await routingDesk();
  d.sent('c', 'and now this', {}, [{ role: 'user', text: 'x' }, { reason: 'reason.route.code.medium' }]);
  d.s.news.say('answerKept', { reason: 'reason.route.code.medium' });
  d.turn('c', 'claude');
  await settle();
  assert.deepEqual(d.disk.learned.kinds.code?.marks, ['kept']);
  const answer = { id: 'a', role: 'assistant', text: 'x', at: 1, status: 'done', reason: 'reason.route.code.medium', vendor: 'claude', model: 'claude-opus-5-5', effort: 'high' } as const;
  d.port.redone(answer, true, { vendor: 'auto' });
  d.port.redone(answer, false, { vendor: 'auto' });
  d.port.redone({ ...answer, status: 'stopped' }, true, { vendor: 'auto' });
  d.port.redone({ ...answer, reason: 'reason.chosen' }, true, { vendor: 'auto' });
  await settle();
  assert.deepEqual(d.disk.learned.kinds.code?.marks, ['kept', 'redo']);
});

test('a draft in Auto is read while it is typed; a model picked by hand, or a project whose folder is gone, reads nothing', async () => {
  const d = await routingDesk({ projects: [{ id: 'p', name: 'P', path: 'P', separateCopies: true }] as never });
  d.subscribe('claude');
  d.subscribe('codex');
  const draft = async (text: string, req: object): Promise<number> => {
    await d.module.handlers.route_draft?.({ req: { area: 'project', projectId: 'p', choice: { vendor: 'auto' }, ...req }, text }, PERSON);
    await settle();
    return d.asked.length;
  };
  d.answers.ask = async () => JSON.stringify({ kind: 'code', difficulty: 'medium', check: 'machine', scope: 'tight', confidence: 1 });
  assert.equal(await draft('Write a parser for this file', { choice: { vendor: 'claude' } }), 0);
  assert.equal(await draft('Write a parser for this file', { projectId: 'gone' }), 0);
  assert.equal(await draft('  ', {}), 0);
  assert.equal(await draft('Write a parser for this file', {}), 1);
});

test('focus announces a Git change only after the lookup finishes', async () => {
  const d = await routingDesk({});
  const ready = Promise.withResolvers<void>();
  d.git.seen = false;
  d.s.git.refresh = async () => {
    await ready.promise;
    d.git.seen = true;
  };
  const lists = () => d.told.filter(({ type }) => type === 'list').length;
  const before = lists();
  await focus(d);
  assert.equal(lists(), before);
  ready.resolve();
  await settle();
  assert.equal(lists(), before + 1);
});

test('git installed meanwhile is found when the person comes back, and only then', async () => {
  const d = await routingDesk({});
  Object.assign(d.git, { installed: true, seen: false });
  const lists = (): number => d.told.filter(({ type }) => type === 'list').length;
  const before = lists();
  await focus(d, true, false);
  assert.deepEqual([d.s.git.missing(), lists() - before], [true, 0]);
  await focus(d);
  assert.deepEqual([d.s.git.missing(), lists() - before], [false, 1]);
  await focus(d);
  assert.equal(lists() - before, 1, 'nothing changed: the list is not drawn again');
});

test('only gaining the focus tells the others that the window came to the front', async () => {
  const d = await routingDesk();
  let told = 0;
  d.s.news.on('focused', () => void (told += 1));
  await focus(d, true, false);
  assert.equal(told, 0);
  await focus(d);
  assert.equal(told, 1);
});
