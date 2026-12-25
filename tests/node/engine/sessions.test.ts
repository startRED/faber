import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineEvent, SessionOpen } from '../../../src/contract/driver.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { eventBus } from '../../../src/lib/bus.ts';

test('forgetting a session drops its saved and its unproven id, and leaves the other vendors theirs', () => {
  const record = { sessions: { claude: 'a', codex: 'b' }, tentative: { claude: 'c', codex: 'd' } };
  const owners: string[] = [];
  const conversations = (() => ({ port: { edit: (_id: string, owner: string, change: (c: typeof record) => void) => (owners.push(owner), change(record)) } })) as unknown as ModuleFactory<'conversations'>;
  const { services } = buildModules({ news: eventBus<EngineNews>(() => {}) }, { conversations, sessions });
  services.sessions.forget('x', 'claude');
  assert.deepEqual(record, { sessions: { codex: 'b' }, tentative: { codex: 'd' } });
  assert.deepEqual(owners, ['sessions']);
});

/** A conversation with one session open, a clock moved by hand and the session's own sink. */
const withSession = async () => {
  let now = 0;
  const timers = new Set<{ at: number; then: () => void }>();
  const clock = { now: () => now, steady: () => now, after: (ms: number, then: () => void) => (timers.add({ at: now + ms, then }), () => [...timers].forEach((one) => one.then === then && timers.delete(one))) };
  const pass = (ms: number): void => {
    now += ms;
    for (const one of [...timers]) if (one.at <= now && timers.delete(one)) one.then();
  };
  const done: string[] = [];
  let sink: (event: EngineEvent) => void = () => {};
  const driver = { probe: async () => {}, runs: (mode: string) => mode, open: (start: SessionOpen) => ((sink = start.sink), { close: () => done.push('close'), retire: () => done.push('retire') }), close: async () => {} };
  const record = { id: 'x', area: 'chat', title: '', messages: [], sessions: {} };
  const port = (made: object) => (() => ({ port: made })) as never;
  const { services } = buildModules(
    { news: eventBus<EngineNews>(() => {}), clock, log: () => {}, tell: () => {}, launcher: { cli: () => ({ command: 'c', prefix: [] }) }, drivers: { claude: driver }, store: { settings: { now: () => ({}) }, groups: { now: () => [] } } } as never,
    {
      sessions,
      routing: port({ codexModels: () => [] }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: () => {} }),
      approvals: port({ mode: () => 'ask' }),
      tools: port({ tuning: async () => ({}), delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], release: () => {} }) }),
      turns: port({ busy: () => false, current: () => undefined, heard: () => {} }),
      checks: port({ running: () => false }),
      helpers: port({ running: () => [] }),
      waits: port({ waitingCommand: () => null }),
      changes: port({ writers: () => {}, blocked: () => false }),
    },
  );
  await services.sessions.start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'prepare');
  return { done, pass, say: (event: EngineEvent) => sink(event), services };
};

test('an idle process closes after two minutes', async () => {
  const { done, pass, services } = await withSession();
  pass(119_000);
  assert.deepEqual(done, []);
  pass(1_000);
  assert.deepEqual(done, ['close']);
  assert.equal(services.sessions.live('x'), undefined);
});

test('a background command keeps its process, and the two minutes start when it ends', async () => {
  const { done, pass, say } = await withSession();
  say({ type: 'writers', active: ['task:1'], unknown: false });
  pass(600_000);
  assert.deepEqual(done, [], 'closing it would cut the command');
  say({ type: 'writers', active: [], unknown: false });
  pass(119_000);
  assert.deepEqual(done, []);
  pass(1_000);
  assert.deepEqual(done, ['close']);
});

/** One start in a project, with the answers its rules give. What was opened and what was let go stay visible. */
const starting = async (vendor: string, rules: { mode?: () => string; paused?: boolean; blocked?: boolean; toPublish?: boolean; uncovered?: boolean; hooks?: boolean; codexPlan?: boolean; meanwhile?: () => void }) => {
  const opened: SessionOpen['launch'][] = [];
  let [delivered, released] = [0, 0];
  const driver = { probe: async () => {}, runs: (mode: string) => mode, open: (start: SessionOpen) => (opened.push(start.launch), { close: () => {}, retire: () => {} }), close: async () => {} };
  const record = { id: 'x', area: 'project', projectId: 'p', title: '', messages: [], sessions: {}, codexPlan: rules.codexPlan };
  const port = (made: object) => (() => ({ port: made })) as never;
  const delivery = async (): Promise<object> => {
    delivered += 1;
    await Promise.resolve();
    rules.meanwhile?.();
    return { servers: [], own: { servers: [] }, disabledServers: [], guide: { kind: 'off' }, projectSkills: { uncovered: rules.uncovered ?? false }, release: () => (released += 1) };
  };
  const { services } = buildModules(
    { news: eventBus<EngineNews>(() => {}), clock: { now: () => 0, steady: () => 0, after: () => () => {} }, log: () => {}, tell: () => {}, launcher: { cli: () => ({ command: 'c', prefix: [] }) }, drivers: { claude: driver, codex: driver, gemini: driver }, store: { settings: { now: () => ({ userHooks: rules.hooks ?? false }) }, groups: { now: () => [] } } } as never,
    {
      sessions,
      routing: port({ codexModels: () => [] }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: () => {} }),
      approvals: port({ mode: rules.mode ?? (() => 'ask') }),
      projects: port({ paused: () => rules.paused ?? false, asksToPublish: () => rules.toPublish ?? false }),
      tools: port({ tuning: async () => ({}), delivery }),
      turns: port({ busy: () => true, current: () => undefined, heard: () => {} }),
      changes: port({ writers: () => {}, blocked: () => rules.blocked ?? false }),
    },
  );
  const start = (): Promise<string | undefined> => services.sessions.start('x', { vendor, model: null, effort: null, reason: '' } as never, 'turn').then(() => undefined, (e: { key?: string }) => e.key ?? String(e));
  return { error: await start(), opened, start, kept: () => delivered - released };
};

test('a start the rules forbid opens nothing and keeps nothing', async () => {
  const refused = [
    ['claude', { paused: true }, 'reason.project.paused'],
    ['claude', { blocked: true }, 'error.rewind.busy'],
    ['gemini', { toPublish: true }, 'error.antigravity.publishApproval'],
    ['gemini', { mode: () => 'plan' }, 'error.antigravity.permissions'],
    ['gemini', { mode: () => 'acceptEdits' }, 'error.antigravity.permissions'],
    ['codex', { uncovered: true }, 'error.skills.uncovered'],
  ] as const;
  for (const [vendor, rules, why] of refused) {
    const { error, opened, kept } = await starting(vendor, rules);
    assert.deepEqual([error, opened.length, kept()], [why, 0, 0], why);
  }
  assert.equal((await starting('claude', { uncovered: true })).error, undefined, 'Claude Code reads no such folder by itself');
});

test("the person's hooks run only while asking, and never where publishing waits for the person", async () => {
  const hooks = async (rules: object): Promise<boolean | undefined> => (await starting('claude', { hooks: true, ...rules })).opened[0]?.userHooks;
  assert.deepEqual([await hooks({}), await hooks({ mode: () => 'dontAsk' }), await hooks({ toPublish: true })], [true, false, false]);
});

test('hooks turned off or on take a new process: the one that runs keeps what it was started with', async () => {
  const rules = { hooks: true };
  const { opened, start } = await starting('claude', rules);
  await start();
  assert.deepEqual(opened.map(({ userHooks }) => userHooks), [true], 'nothing changed');
  rules.hooks = false;
  await start();
  assert.deepEqual(opened.map(({ userHooks }) => userHooks), [true, false]);
});

test('a Codex thread that planned is told to leave Plan once its plan was approved', async () => {
  const leaves = async (rules: object): Promise<boolean | undefined> => (await starting('codex', rules)).opened[0]?.leavePlan;
  assert.deepEqual([await leaves({ codexPlan: true }), await leaves({ codexPlan: true, mode: () => 'plan' }), await leaves({})], [true, false, false]);
});

test('a stricter level chosen while a session starts is the one it opens at', async () => {
  let level = 'dontAsk';
  const { error, opened, kept } = await starting('claude', { mode: () => level, meanwhile: () => (level = 'plan') });
  assert.equal(error, undefined);
  assert.deepEqual(opened.map(({ permissions }) => permissions), ['plan']);
  assert.equal(kept(), 1, 'what was prepared for the old level was let go once');
});

test('a project paused while a session starts keeps it from opening', async () => {
  const rules: { paused?: boolean; meanwhile?: () => void } = {};
  rules.meanwhile = () => (rules.paused = true);
  const { error, opened, kept } = await starting('claude', rules);
  assert.deepEqual([error, opened.length, kept()], ['reason.project.paused', 0, 0]);
});

test('forgetting every session leaves nothing a new folder could go on from', () => {
  const record: object = { sessions: { claude: 'a', codex: 'b' }, tentative: { gemini: 'c' }, costBase: { claude: { session: 'a', usd: 1 } }, title: 't' };
  const conversations = (() => ({ port: { edit: (_id: string, _owner: string, change: (c: object) => void) => change(record) } })) as unknown as ModuleFactory<'conversations'>;
  buildModules({ news: eventBus<EngineNews>(() => {}) }, { conversations, sessions }).services.sessions.forgetAll('x');
  assert.deepEqual(record, { sessions: {}, tentative: {}, costBase: {}, title: 't' });
});
