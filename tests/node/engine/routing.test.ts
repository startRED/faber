// What a send asks of the routing: who may answer, on which model, and that nobody's money is spent without their word.
import assert from 'node:assert/strict';
import type { Signals } from '../../../src/contract/driver.ts';
import type { Services } from '../../../src/contract/ports.ts';
import { accountsOf } from '../../../src/engine/routing/books.ts';
import { testClock } from '../../../src/lib/clock.ts';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Message } from '../../../src/shared/model.ts';
import test from 'node:test';
import { Fail } from '../../../src/shared/failure.ts';
import { newLedger, of, newBooks } from '../../../src/store/ledger.ts';
import { load, startUnbounded } from '../../../src/store/project_budget.ts';
import { PROFILES, type Profile } from '../../../src/core/route.ts';
import { ROUTE_BUDGET } from '../../../src/engine/auto/guess.ts';
import { CODEX, DAY, NOW, routingDesk, settle, until } from './support/routing_desk.ts';

const AUTO = { vendor: 'auto' } as const;
const verdict = (kind: string, difficulty: string): string => JSON.stringify({ kind, difficulty, check: 'glance', scope: 'tight', confidence: 0.9 });
const keyOf = (work: () => unknown): string => {
  try {
    work();
    return 'ok';
  } catch (e) {
    return e instanceof Fail ? e.key : String(e);
  }
};

test('the person\'s choice is what runs, with its own model and effort', async () => {
  const d = await routingDesk();
  const pick = d.port.fallback({ vendor: 'codex', model: 'gpt-odd', effort: 'low' }, 'project');
  assert.deepEqual([pick.vendor, pick.model, pick.effort, pick.reason], ['codex', 'gpt-odd', 'low', 'reason.chosen']);
  assert.equal(keyOf(() => d.port.fallback({ vendor: 'local', model: 'mine' }, 'chat')), 'error.localModel.gone');
  assert.equal(keyOf(() => d.port.fallback({ vendor: 'nobody' as never }, 'chat')), 'error.noSubscription');
});

test('with no CLI installed nobody answers', async () => {
  const d = await routingDesk({ installed: [] });
  assert.equal(keyOf(() => d.port.fallback(AUTO, 'chat')), 'error.noSubscription');
  assert.deepEqual(d.port.vendors(), []);
});

test('Auto starts on the usual row of the area, on an account it may spend on', async () => {
  const d = await routingDesk({ status: '{"loggedIn":true}' });
  d.subscribe('codex');
  const pick = d.port.fallback(AUTO, 'project', 'p');
  assert.equal(pick.reason, 'reason.autoImmediate');
  assert.equal(pick.vendor, 'codex', 'nobody confirmed how Claude is billed');
  d.subscribe('claude');
  d.port.quota('codex', { window: 'seven_day', used: 0.995, resetsAt: NOW + DAY });
  assert.equal(d.port.fallback(AUTO, 'project', 'p').vendor, 'claude', 'Codex has no room left');
});

test('a row of the table is priced on what its account and its model cost now', async () => {
  const ledger = newLedger();
  const row = PROFILES.find((p) => p.vendor === 'codex') as Profile;
  of(newBooks(ledger), 'codex').saved.weights.w[row.model] = 1.5;
  const d = await routingDesk({ ledger });
  d.subscribe('codex', 0);
  const early = d.port.factor(row);
  assert.deepEqual([early.w, early.stepOk, early.read], [1.5, true, 0]);
  d.port.quota('codex', { window: 'seven_day', used: 0.96, resetsAt: NOW + 3 * DAY });
  const late = d.port.factor(row);
  assert.ok(late.m > early.m, 'a week nearly spent costs more');
  assert.equal(late.stepOk, false);
});

test('a reading of an earlier run is shown from the start, until its window is over', async () => {
  const ledger = newLedger();
  const reading = { used: 0.4, read_at: NOW - 600 };
  of(newBooks(ledger), 'codex').saved.readings = { seven_day: { ...reading, resets_at: NOW + DAY }, five_hour: { ...reading, resets_at: NOW - 1 } } as never;
  const d = await routingDesk({ ledger });
  assert.deepEqual(d.port.quotas(), [{ vendor: 'codex', window: 'seven_day', used: 0.4, resetsAt: NOW + DAY }]);
  d.port.quota('claude', { window: 'five_hour', used: 0.1, resetsAt: NOW + DAY });
  assert.deepEqual(d.port.quotas().map((one) => one.vendor), ['claude', 'codex']);
});

test('Antigravity stays out of Auto where publishing waits for the person', async () => {
  const guarded = { id: 'p', name: 'P', path: 'P', separateCopies: true, limits: { requirePublishApproval: true } };
  const free = { id: 'q', name: 'Q', path: 'Q', separateCopies: true };
  const d = await routingDesk({ installed: ['gemini'], projects: [guarded, free] as never, settings: { permissions: 'dontAsk' } });
  d.subscribe('gemini');
  assert.equal(keyOf(() => d.port.fallback(AUTO, 'project', 'p')), 'error.antigravity.publishApproval');
  assert.equal(keyOf(() => d.port.fallback(AUTO, 'project', 'gone')), 'error.antigravity.publishApproval', 'a project nobody finds may ask');
  assert.equal(keyOf(() => d.port.fallback(AUTO, 'project')), 'error.antigravity.publishApproval', 'without the project, any that asks counts');
  assert.equal(d.port.fallback(AUTO, 'project', 'q').vendor, 'gemini');
  assert.equal(d.port.fallback(AUTO, 'chat').vendor, 'gemini');
});

test('a person coming back gets one check of the Antigravity that is installed, and a first run none', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'faber-routing-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  // The check keeps its empty session in a folder of Faber's own.
  const checked = join(dataDir, 'agy-check');
  await routingDesk({ installed: ['gemini'], dataDir });
  assert.equal(existsSync(checked), false, 'the first-run cards ask for themselves');
  await routingDesk({ installed: ['gemini'], dataDir, settings: { setup: {} as never } });
  await until('the check of a person coming back', () => existsSync(checked));
});

test('the gate names why an account may not serve', async () => {
  const d = await routingDesk({ status: 'not json' });
  assert.equal(d.port.whyNot('claude', undefined, false, 'turn'), 'error.billingUnknown');
  assert.equal(d.port.whyNot('claude', undefined, true, 'turn'), null, 'the person picked it');
  d.port.signals('codex', { billing: 'usageBilled', paidFallback: false });
  assert.equal(d.port.whyNot('codex', undefined, false, 'turn'), 'error.billedPerUse');
  assert.equal(d.port.whyNot('codex', undefined, false, 'background'), 'error.billedPerUse');
  d.subscribe('claude', 0.95);
  assert.equal(d.port.whyNot('claude', undefined, true, 'turn'), null);
  d.port.signals('claude', { paidFallback: true });
  assert.equal(d.port.whyNot('claude', undefined, true, 'turn'), 'error.quotaOut', 'the CLI may go on to paid credits by itself');
  assert.equal(d.port.whyNot('local', 'mine', false, 'turn'), null);
});

test('a key in the environment makes Claude billed per use, whatever its status says', async () => {
  const d = await routingDesk({ env: [['ANTHROPIC_API_KEY', '']] });
  assert.equal(d.port.whyNot('claude', undefined, false, 'turn'), 'error.billedPerUse');
  assert.equal(d.port.usage().find((u) => u.vendor === 'claude')?.billedPerUse, true);
});

test('a check of Claude that names no plan counts as one missing, unless the CLI is billed per use', () => {
  const missing = (key: boolean, found: Signals): boolean => {
    const s = { clock: testClock(1_800_000_000_000), log: () => {}, store: { ledger: { now: newLedger } } };
    const accounts = accountsOf(s as unknown as Services, { env: () => (key ? [['ANTHROPIC_API_KEY', 'x']] : []), offset: () => 0 });
    accounts.claudePlan(found);
    return accounts.account('claude').live.nameless;
  };
  for (const key of [false, true]) {
    assert.equal(missing(key, { billing: 'unknown' }), true);
    assert.equal(missing(key, { billing: 'usageBilled' }), false);
    assert.equal(missing(key, { billing: 'subscription', plan: 'max' }), false);
  }
  assert.deepEqual([false, true].map((key) => missing(key, { billing: 'subscription' })), [true, false], 'the key in the environment pays');
});

test('the account check keeps the plan and the billing, and nothing that names the person', async () => {
  const d = await routingDesk();
  assert.deepEqual(d.ran.find((r) => r.args.includes('auth'))?.args, ['cli.js', 'auth', 'status']);
  assert.equal(d.port.whyNot('claude', undefined, false, 'turn'), null);
  assert.equal(d.port.usage().find((u) => u.vendor === 'claude')?.plan, 'max');
  assert.doesNotMatch(JSON.stringify([d.disk, d.told, d.logged]), /somebody@/);
});

test('Auto and background questions never run a Codex model the account does not list', async () => {
  const d = await routingDesk();
  d.subscribe('codex');
  const [known] = d.port.codexModels();
  assert.equal(d.port.whyNot('codex', known?.id, false, 'background'), null);
  assert.equal(d.port.whyNot('codex', 'gpt-odd', false, 'background'), 'error.noSubscription');
  assert.equal(d.port.whyNot('codex', 'gpt-odd', false, 'turn'), 'error.noSubscription');
  assert.equal(d.port.whyNot('codex', 'gpt-odd', true, 'turn'), null, 'the person\'s own choice is asked of the CLI');
  const unread = await routingDesk({ codexModels: [] });
  unread.subscribe('codex');
  assert.equal(unread.port.whyNot('codex', known?.id, false, 'background'), 'error.noSubscription', 'a list nobody read lists nothing');
});

test('work that needs the models of Codex right after the start waits for their first reading, and not for ever', async () => {
  let answer = (): void => {};
  const d = await routingDesk({
    async codexModels() {
      await new Promise<void>((done) => (answer = done));
      return CODEX;
    },
  });
  const seen: number[] = [];
  const ask = (): void => void d.port.modelsListed().then(() => seen.push(d.port.codexModels().length));
  ask();
  await settle();
  assert.deepEqual(seen, []);
  d.clock.tick(20_000);
  await settle();
  assert.deepEqual(seen, [0], 'an account that does not answer holds nobody');
  ask();
  await settle();
  assert.deepEqual(seen, [0, 0], 'and never twice in one run');
  answer();
  await settle();
  ask();
  await settle();
  assert.deepEqual(seen, [0, 0, CODEX.length]);
});

test('a first reading that came back empty does not hide the next one under way', async () => {
  const answers: ((list: typeof CODEX) => void)[] = [];
  const d = await routingDesk({ codexModels: () => new Promise((done) => void answers.push(done)) });
  let listed = -1;
  const ask = (): void => void d.port.modelsListed().then(() => (listed = d.port.codexModels().length));
  answers[0]?.([]);
  await settle();
  ask();
  await settle();
  assert.equal(listed, 0, 'an empty answer with nothing under way holds nobody');
  listed = -1;
  d.s.news.say('clis', { vendors: ['codex'] });
  await settle();
  ask();
  await settle();
  assert.equal(listed, -1);
  answers[1]?.(CODEX);
  await settle();
  assert.equal(listed, CODEX.length);
});

test('Codex installed and signed in while Faber runs starts three servers of its own, and checking again starts none', async () => {
  const installed: ('claude' | 'codex')[] = ['claude'];
  let [servers, signedIn] = [0, false];
  let answer = (): void => {};
  const d = await routingDesk({
    installed,
    codexAccount: async () => ((servers += 1), []),
    async codexModels() {
      servers += 1;
      const list = signedIn ? CODEX : [];
      await new Promise<void>((done) => (answer = done));
      return list;
    },
  });
  const answered = async (): Promise<void> => (answer(), settle());
  installed.push('codex');
  d.s.news.say('clis', { vendors: ['codex'] });
  await settle();
  assert.equal(servers, 1, 'the server of the models tells the account too');
  await answered();
  signedIn = true;
  await d.port.checkPlans();
  d.port.renewModels();
  d.port.renewModels();
  assert.equal(servers, 3, 'one asking under way answers for the next');
  await answered();
  d.clock.tick(600_000);
  const before = servers;
  d.port.renewModels();
  assert.deepEqual([servers - before, d.port.codexModels().length], [0, CODEX.length]);
  d.clock.tick(1000);
  const old = servers;
  d.port.renewModels();
  assert.equal(servers - old, 1, 'a list read long ago is asked for again');
  await answered();
});

test('a reading that cannot be real is neither shown nor learned', async () => {
  const d = await routingDesk();
  const before = d.told.length;
  d.port.quota('claude', { window: 'five_hour', used: 7, resetsAt: NOW + 60 });
  d.port.quota('claude', { window: 'five_hour', used: Number.NaN, resetsAt: NOW + 60 });
  assert.equal(d.told.length, before);
  assert.deepEqual(d.port.snap('claude').windows, []);
  d.port.quota('claude', { window: 'five_hour', used: 0.4, resetsAt: NOW + 60 });
  assert.ok(d.told.some((e) => e.type === 'quota' && e.used === 0.4));
  assert.equal(d.port.snap('claude').windows[0]?.[1].used, 0.4);
});

test('a limit takes out the account, or only the family it names', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  d.port.limited('claude', "You've hit your Opus limit");
  assert.equal(d.port.whyNot('claude', 'claude-opus-5-1', true, 'turn'), 'error.quotaOut');
  assert.equal(d.port.whyNot('claude', 'claude-sonnet-5-6', true, 'turn'), null);
  d.port.limited('claude', 'usage limit reached');
  assert.equal(d.port.whyNot('claude', 'claude-sonnet-5-6', true, 'turn'), 'error.quotaOut');
  d.port.signals('gemini', { billing: 'subscription', plan: 'Pro', paidFallback: false });
  d.port.limited('gemini', 'reason.fail.limit');
  assert.equal(d.port.whyNot('gemini', undefined, true, 'turn'), 'error.quotaOut');
  d.clock.tick(3_601_000);
  assert.equal(d.port.whyNot('gemini', undefined, true, 'turn'), null, 'Antigravity names no reset: it is tried again in an hour');
});

test('an answer is counted while it runs, and its cost when it ends', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  d.sent('c', 'Fix it.');
  d.turn('c', 'claude');
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 1);
  assert.equal(d.port.snap('claude').counting, true, 'a reading taken now is only a floor');
  d.port.spent({ part: 'main', conversation: 'c', vendor: 'claude', model: 'claude-sonnet-5-6', startedAt: 2, costUsd: 0.5, incomplete: false });
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 0);
  assert.equal(d.port.usage().find((u) => u.vendor === 'claude')?.ownSpendUsd, 0.5);
});

test('what another conversation paid does not settle the answer that still runs', async () => {
  const d = await routingDesk();
  d.sent('c', 'Fix it.');
  d.turn('c', 'claude');
  d.port.spent({ part: 'main', conversation: 'other', vendor: 'claude', model: 'claude-sonnet-5-6', startedAt: 3, costUsd: 0.5, incomplete: false });
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 1);
});

test('what a turn cost counts from when it began, not from when its reply was asked for', async () => {
  const d = await routingDesk();
  d.sent('c', 'Fix it.');
  d.clock.tick(3_600_000);
  d.turn('c', 'claude');
  const began = d.clock.now();
  d.clock.tick(5000);
  d.port.spent({ part: 'main', conversation: 'c', vendor: 'claude', model: 'claude-sonnet-5-6', startedAt: d.last('c').at, costUsd: 0.5, incomplete: false });
  await settle();
  assert.deepEqual(of(newBooks(d.disk.ledger), 'claude').saved.spans.map((span) => span.start), [began / 1000]);
});

test('what another AI cost does not settle the answer that still runs', async () => {
  const d = await routingDesk();
  d.sent('c', 'Fix it.');
  d.turn('c', 'claude');
  d.port.spent({ part: 'main', conversation: 'c', vendor: 'codex', model: 'gpt-6-luna', startedAt: 3, costUsd: 0.01, incomplete: false });
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 1);
  d.port.spent({ part: 'main', conversation: 'c', vendor: 'claude', model: 'claude-sonnet-5-6', startedAt: 3, costUsd: 0.01, incomplete: false });
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 0, 'its own cost still does');
});

test('a question on the side does not settle the answer that still runs', async () => {
  const d = await routingDesk();
  d.sent('c', 'Fix it.');
  d.turn('c', 'claude');
  d.port.spent({ part: 'title', vendor: 'claude', model: 'claude-haiku-5-5', startedAt: 3, costUsd: 0.01, incomplete: false });
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 1);
});

test('what is asked on the side is in flight until its cost is counted, whatever turns do', async () => {
  const d = await routingDesk();
  d.sent('c', 'Fix it.');
  d.turn('c', 'claude');
  const [one, two] = [d.port.paying?.('claude'), d.port.paying?.('claude')];
  await settle();
  const inFlight = () => load(d.disk.ledger).unbounded.claude;
  assert.equal(inFlight(), 3, 'a Faber that dies now knows at its next start that they may have cost something');
  one?.();
  one?.();
  await settle();
  assert.equal(inFlight(), 2, 'each ends once');
  d.port.spent({ part: 'main', conversation: 'c', vendor: 'claude', model: 'm', startedAt: 2, costUsd: 0.1, incomplete: false });
  two?.();
  await settle();
  assert.equal(inFlight(), 0);
});

test('a price that comes after its call was cut adds the money, and no second call', async () => {
  const d = await routingDesk();
  d.port.spent({ part: 'title', vendor: 'claude', model: 'claude-haiku-5-5', startedAt: 2, incomplete: true });
  await settle();
  const kept = d.saves.ledger;
  d.port.spent({ part: 'title', vendor: 'claude', model: 'claude-haiku-5-5', startedAt: 2, costUsd: 0.5, incomplete: false, late: true });
  await settle();
  assert.equal(d.saves.ledger, kept + 1);
  const { saved } = of(newBooks(d.disk.ledger), 'claude');
  assert.equal(d.port.usage().find((u) => u.vendor === 'claude')?.ownSpendUsd, 0.5);
  assert.deepEqual([saved.spans.length, saved.unmetered], [1, { [Math.floor(NOW / DAY)]: 1 }]);
});

test('a turn that ends without a price counts as one of unknown cost', async () => {
  const d = await routingDesk();
  d.sent('c', 'Fix it.');
  d.turn('c', 'claude');
  d.s.news.say('turnEnded', { conversation: 'c', reply: d.last('c').id, sid: 1, ok: false, stopped: true, end: null });
  await settle();
  assert.equal(load(d.disk.ledger).unbounded.claude, 0);
  assert.equal(d.port.usage().find((u) => u.vendor === 'claude')?.unmetered, 1);
});

test('what a dead Faber left in flight is spending of unknown cost at the next start', async () => {
  const ledger = newLedger();
  startUnbounded(ledger, 'claude', NOW - 60);
  const d = await routingDesk({ ledger });
  assert.equal(load(d.disk.ledger).unbounded.claude, 0);
  assert.equal(of(newBooks(d.disk.ledger), 'claude').saved.unmetered[Math.floor(NOW / DAY)], 1);
});

test('readings reach the disk at most every half minute, and a failed write is tried again', async () => {
  const d = await routingDesk();
  await d.module.stop?.();
  const start = d.saves.ledger;
  const read = async (used: number): Promise<void> => {
    d.port.quota('claude', { window: 'five_hour', used, resetsAt: NOW + 9000 });
    await settle();
  };
  await read(0.1);
  await read(0.2);
  assert.equal(d.saves.ledger, start);
  d.saves.fails = true;
  d.clock.tick(31_000);
  await read(0.3);
  d.saves.fails = false;
  await read(0.4);
  assert.equal(d.saves.ledger, start + 1);
  await read(0.5);
  await d.module.stop?.();
  assert.equal(d.disk.ledger.claude.readings.five_hour?.used, 0.5, 'closing leaves nothing behind');
});

test('a turn that starts to spend credits nobody approved ends at once', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  d.sent('c', 'Fix it.');
  d.last('c').reason = 'reason.chosen';
  d.turn('c', 'claude');
  d.port.signals('claude', { creditBalance: 10 });
  assert.equal(d.heard.length, 0);
  d.port.signals('claude', { creditBalance: 9 });
  assert.deepEqual(d.heard.map(({ event }) => event.type), ['reason', 'done']);
  assert.deepEqual(d.heard[0]?.event, { type: 'reason', key: 'error.quotaOut' });
  assert.deepEqual(d.retired, ['c']);
  assert.equal(d.port.whyNot('claude', undefined, true, 'turn'), 'error.quotaOut');
});

test('a turn Auto started ends when the account turns out to be billed per use; the person\'s own goes on', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  for (const [id, reason] of [['auto', 'reason.autoImmediate'], ['mine', 'reason.chosen']] as const) {
    d.sent(id, 'Fix it.');
    d.last(id).reason = reason;
    d.turn(id, 'claude');
  }
  d.port.signals('claude', { billing: 'usageBilled' });
  assert.deepEqual(d.retired, ['auto']);
  assert.deepEqual(d.heard[0]?.event, { type: 'reason', key: 'error.billedPerUse' });
});

test('a conversation an agent started spends no money by use on its brief, and does once the person writes there', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  const chosen = { reason: 'reason.chosen' };
  const earlier = [{ role: 'user', text: 'The brief.' }, chosen] as const;
  d.sent('brief', 'Fix it.', { startedBy: 'lead' });
  d.sent('person', 'And this too.', { startedBy: 'lead' }, earlier);
  // The person's words went into the brief's own turn: it is still the agent's.
  d.sent('joined', 'And this too.', { startedBy: 'lead' }, earlier);
  const { messages = [] } = d.records.get('joined') ?? {};
  (messages.at(-2) as Message).joins = true;
  d.sent('mine', 'Fix it.');
  for (const id of ['brief', 'person', 'joined', 'mine']) {
    d.last(id).reason = 'reason.chosen';
    d.turn(id, 'claude');
  }
  d.port.signals('claude', { billing: 'usageBilled' });
  assert.deepEqual(d.retired, ['brief', 'joined']);
  assert.deepEqual(d.heard.flatMap(({ event }) => (event.type === 'reason' ? [event.key] : [])), ['error.billedPerUse', 'error.billedPerUse']);
});

test('a first message is read once and the table picks for what it says', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  d.subscribe('codex');
  d.answers.ask = async () => verdict('code', 'hard');
  d.sent('c', 'Rewrite the scheduler so it never drops a job.');
  const pick = await d.route('c', 'Rewrite the scheduler so it never drops a job.');
  assert.equal(pick?.reason, 'reason.route.code.hard');
  assert.equal(d.asked.length, 1);
  assert.equal(d.asked[0]?.part, 'router');
  const act = d.last('c').acts?.[0];
  assert.deepEqual([act?.kind, act?.actor.who, act?.params?.kind, act?.params?.difficulty, act?.change], ['route', 'ai', 'code', 'hard', 'composerModel']);
  assert.equal(d.last('c').vendor, pick?.vendor);
});

test('the read of a request is there for the reply that answers it, and for no later one', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  d.answers.ask = async () => JSON.stringify({ kind: 'code', difficulty: 'easy', check: 'machine', scope: 'tight', confidence: 1, size: 'small', risk: 'low' });
  d.sent('c', 'Rename the button on the settings page to Done.');
  assert.equal(d.port.lastRead('c'), undefined, 'nothing read it yet');
  await d.route('c', 'Rename the button on the settings page to Done.');
  const read = d.port.lastRead('c');
  assert.deepEqual([read?.risk, read?.size], ['low', 'small']);
  // The next one goes on a model picked by hand, so nobody reads it.
  d.records.get('c')?.messages.push({ id: 'q2', role: 'user', text: 'Now rewrite the payments.', at: 2 }, { id: 'r2', role: 'assistant', text: '', at: 2, status: 'streaming' });
  assert.equal(d.port.lastRead('c'), undefined);
});

test('a router that is late is not waited for, and its verdict counts for the next message', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  const answer = Promise.withResolvers<string | null>();
  d.answers.ask = () => answer.promise;
  d.sent('c', 'Please rework how the queue of the engine recovers after a crash.');
  const routing = d.route('c', 'Please rework how the queue of the engine recovers after a crash.');
  await settle();
  d.clock.tick(ROUTE_BUDGET);
  const pick = await routing;
  assert.equal(pick?.reason, 'reason.autoImmediate');
  assert.equal(d.last('c').acts?.[0]?.why, 'act.why.routerTimeout');
  answer.resolve(JSON.stringify({ kind: 'code', difficulty: 'hard', check: 'blind', scope: 'open', confidence: 1 }));
  await settle();
  const before = { ...d.last('c'), status: 'done' as const, effort: pick?.effort ?? 'medium' };
  d.sent('c', 'And add a line to the readme about it please.', { sessions: { claude: 'kept' } }, [before]);
  const second = await d.route('c', 'And add a line to the readme about it please.');
  assert.equal(second?.reason, 'reason.autoLate');
  assert.equal(second?.vendor, 'claude');
  assert.equal(d.asked.length, 1, 'a later message waits for no router');
});

test('a plainly small first request in a project starts on a lighter row', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  const text = 'Fix the typo in README.md';
  d.sent('c', text);
  const routing = d.route('c', text);
  await settle();
  d.clock.tick(1000);
  const [pick, usual] = [await routing, d.port.fallback(AUTO, 'project')];
  assert.equal(pick?.reason, 'reason.autoSimple');
  assert.notEqual(`${pick?.model} ${pick?.effort}`, `${usual.model} ${usual.effort}`);
});

test('a later message stays on the model the conversation has', async () => {
  const d = await routingDesk();
  d.subscribe('claude', 0.8);
  d.subscribe('codex', 0.01);
  const old = { vendor: 'claude' as const, model: 'claude-sonnet-5-6', effort: 'high' as const, reason: 'reason.route.code.hard' };
  d.sent('c', 'Now the same for the other page, with its tests.', { sessions: { claude: 'kept' } }, [old]);
  const pick = await d.route('c', 'Now the same for the other page, with its tests.');
  assert.deepEqual([pick?.vendor, pick?.model, pick?.effort], ['claude', 'claude-sonnet-5-6', 'high']);
  assert.equal(d.asked.length, 0);
});

test('a conversation whose model Codex no longer offers goes on with the one it recommends', async () => {
  const d = await routingDesk();
  d.subscribe('codex');
  const old = { vendor: 'codex' as const, model: 'gpt-retired', effort: 'medium' as const, reason: 'reason.route.code.medium' };
  d.sent('c', 'And now the same for the other page.', {}, [old]);
  const pick = await d.route('c', 'And now the same for the other page.');
  assert.deepEqual([pick?.vendor, pick?.model, pick?.effort], ['codex', CODEX[0]?.id, 'medium']);
  assert.equal(d.port.whyNot('codex', pick?.model ?? undefined, false, 'turn'), null, 'its account takes the turn');
});

test('a model the person names in Auto takes the next turn, once the account may run it', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  const old = { vendor: 'claude' as const, model: 'claude-sonnet-5-6', effort: 'medium' as const, reason: 'reason.route.code.medium' };
  d.sent('c', 'use opus for this one', {}, [old]);
  const pick = await d.route('c', 'use opus for this one');
  assert.equal(pick?.reason, 'reason.autoNamed');
  assert.match(pick?.model ?? '', /opus/);
});

test('work a lead already sized is not read again', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  d.subscribe('codex');
  d.sent('c', 'Do your part.', { startedBy: 'lead' });
  d.port.given('c', { kind: 'writing', difficulty: 'easy', check: 'glance', scope: 'tight', confidence: 1 });
  assert.equal((await d.route('c', 'Do your part.'))?.reason, 'reason.route.writing.easy');
  assert.equal(d.asked.length, 0);
});

test('a reply that was stopped while the router read is left alone', async () => {
  const d = await routingDesk();
  d.subscribe('claude');
  d.subscribe('codex');
  const answer = Promise.withResolvers<string | null>();
  d.answers.ask = () => answer.promise;
  d.sent('c', 'Do the work now.');
  const routing = d.route('c', 'Do the work now.');
  await settle();
  d.last('c').status = 'stopped';
  answer.resolve(verdict('code', 'hard'));
  assert.equal(await routing, null);
  assert.equal(d.last('c').acts, undefined);
});

test('what a reply cut by the close spent is in the ledger, though it is counted after the accounts stopped and its first save fails', async () => {
  const d = await routingDesk();
  await d.module.stop?.();
  d.saves.fails = true;
  d.port.spent({ part: 'main', conversation: 'c', vendor: 'claude', model: 'claude-sonnet-5-6', startedAt: 2, incomplete: true });
  await settle();
  const before = d.saves.ledger;
  d.saves.fails = false;
  await d.module.last?.();
  assert.equal(d.saves.ledger, before + 1);
});
