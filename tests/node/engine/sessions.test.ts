import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineEvent, SessionOpen } from '../../../src/contract/driver.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import type { WithFirst } from '../../../src/engine/sessions.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import type { Conversation } from '../../../src/shared/model.ts';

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
      tools: port({ tuning: async () => ({}), standing: async () => ({ all: '' }), delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], release: () => {} }) }),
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
const starting = async (vendor: string, rules: { mode?: () => string; paused?: boolean; blocked?: boolean; toPublish?: boolean; uncovered?: boolean; hooks?: boolean; codexPlan?: boolean; meanwhile?: () => void; own?: string; switches?: string; tuning?: object; delivery?: object; record?: object; first?: 'prepare'; canFork?: boolean }) => {
  const opened: SessionOpen['launch'][] = [];
  const starts: SessionOpen[] = [];
  let [delivered, released] = [0, 0];
  const driver = { probe: async () => {}, runs: (mode: string) => mode, canFork: () => rules.canFork ?? true, open: (start: SessionOpen) => (opened.push(start.launch), starts.push(start), { close: () => {}, retire: () => {} }), close: async () => {} };
  const record = { id: 'x', area: 'project', projectId: 'p', title: '', messages: [], sessions: {}, codexPlan: rules.codexPlan, ...rules.record } as unknown as Conversation;
  const port = (made: object) => (() => ({ port: made })) as never;
  const delivery = async (): Promise<object> => {
    delivered += 1;
    await Promise.resolve();
    rules.meanwhile?.();
    return { servers: [], own: { servers: [] }, disabledServers: [], guide: { kind: 'off' }, projectSkills: { uncovered: rules.uncovered ?? false }, ...rules.delivery, release: () => (released += 1) };
  };
  const { services } = buildModules(
    { news: eventBus<EngineNews>(() => {}), clock: { now: () => 0, steady: () => 0, after: () => () => {} }, log: () => {}, tell: () => {}, launcher: { cli: () => ({ command: 'c', prefix: [] }) }, drivers: { claude: driver, codex: driver, gemini: driver }, store: { settings: { now: () => ({ userHooks: rules.hooks ?? false }) }, groups: { now: () => [] } } } as never,
    {
      sessions,
      routing: port({ codexModels: () => [] }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: (_: string, __: string, change: (c: Conversation) => void) => change(record) }),
      approvals: port({ mode: rules.mode ?? (() => 'ask') }),
      projects: port({ paused: () => rules.paused ?? false, asksToPublish: () => rules.toPublish ?? false }),
      tools: port({ tuning: async () => ({ ...rules.tuning }), standing: async () => ({ own: rules.own, all: `${rules.own} ${rules.switches}` }), delivery }),
      turns: port({ busy: () => true, current: () => undefined, heard: () => {}, compacting: { betweenSteps: () => false } }),
      changes: port({ writers: () => {}, blocked: () => rules.blocked ?? false }),
    },
  );
  const start = (mode: 'turn' | 'prepare' = 'turn'): Promise<string | undefined> => services.sessions.start('x', { vendor, model: null, effort: null, reason: '' } as never, mode).then(() => undefined, (e: { key?: string }) => e.key ?? String(e));
  const say = (event: object): void => starts.at(-1)?.sink(event as EngineEvent);
  return { error: await start(rules.first), opened, starts, start, record, say, services, delivered: () => delivered, kept: () => delivered - released };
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

test('an own server switched off, edited or removed ends the session that has it', async () => {
  const rules: { own?: string } = { own: 'docs@1' };
  const { opened, start, kept } = await starting('claude', rules);
  await start();
  assert.equal(opened.length, 1, 'nothing changed');
  rules.own = 'docs@2';
  await start();
  delete rules.own;
  await start();
  assert.deepEqual([opened.length, kept()], [3, 1]);
});

test('what the person takes back while a session starts is not handed over', async () => {
  for (const change of [{ switches: 'off' }, { tuning: { projectSettings: false } }, { own: 'docs@2' }]) {
    const rules: { own?: string; switches?: string; tuning?: object; meanwhile?: () => void } = { own: 'docs@1', switches: 'on', tuning: { projectSettings: true } };
    rules.meanwhile = () => {
      delete rules.meanwhile;
      Object.assign(rules, change);
    };
    const { error, opened, delivered, kept } = await starting('claude', rules);
    assert.deepEqual([error, opened.length, delivered(), kept()], [undefined, 1, 2, 1], 'the first delivery was let go, and the start asked again');
    if ('tuning' in change) assert.equal(opened[0]?.tuning.projectSettings, false);
  }
});

const told = { catalogReady: true, skillInstructions: 'skill words', guideNote: 'the guide', kit: { ids: ['a'], identity: 'one' } };
const first = (services: { sessions: unknown }, text: string): string => {
  const { ahead, body } = (services.sessions as WithFirst).first('x', text, []);
  return ahead + body;
};

test('a session is told of the guide and the catalog once, and saves that only after it read the message', async () => {
  const { services, say, record } = await starting('claude', { delivery: told });
  assert.match(first(services, '/compact'), /^\/compact$/, 'a command goes alone');
  assert.match(first(services, 'hello'), /^the guide\n\n[^]*skill words\n\nhello$/);
  assert.equal(first(services, 'again'), 'again');
  say({ type: 'started', sessionId: 's1', model: 'm' });
  say({ type: 'turnStarted' });
  assert.deepEqual(record.sessionKits, { claude: ['s1', ['a'], 'one'] });
  assert.equal('sessionGuideDigests' in record, false, 'it may not have read it');
  say({ type: 'text', text: 'hi' });
  assert.ok(record.sessionGuideDigests?.claude && record.sessionResourceDigests?.claude);
  // The same conversation after Faber was closed.
  const saved = { sessions: { claude: 's1' }, sessionKits: record.sessionKits, sessionGuideDigests: record.sessionGuideDigests, sessionResourceDigests: record.sessionResourceDigests };
  const later = await starting('claude', { delivery: told, record: saved });
  assert.deepEqual([later.opened[0]?.resume, first(later.services, 'hello')], ['s1', 'hello']);
  const other = await starting('claude', { delivery: { ...told, skillInstructions: 'new words', kit: { ids: ['b'], identity: 'two' } }, record: saved });
  assert.match(first(other.services, 'hello'), /new words\n\nhello$/);
  assert.doesNotMatch(first(other.services, 'hello'), /the guide/);
});

test('after a compaction the next message carries them again', async () => {
  const { services, say, record } = await starting('claude', { delivery: told });
  first(services, 'hello');
  say({ type: 'started', sessionId: 's1', model: 'm' });
  say({ type: 'text', text: 'hi' });
  say({ type: 'compacted' });
  assert.deepEqual([record.sessionGuideDigests, record.sessionResourceDigests], [undefined, undefined]);
  assert.match(first(services, 'go on'), /^the guide\n\n[^]*skill words\n\ngo on$/);
});

test('a prepared session chooses its tools again for the words, and goes on when they are the same', async () => {
  const rules: { delivery: object; first: 'prepare' } = { delivery: told, first: 'prepare' };
  const { opened, start, kept } = await starting('claude', rules);
  await start();
  assert.deepEqual([opened.length, kept()], [1, 1]);
  const others = await starting('claude', rules);
  rules.delivery = { ...told, kit: { ids: ['b'], identity: 'two' } };
  await others.start();
  assert.deepEqual([others.opened.length, others.kept()], [2, 1]);
});

test('a Codex thread whose servers changed starts again with the history', async () => {
  const saved = (now: string) => ({ delivery: { ...told, kit: { ids: ['a'], identity: 'servers:1', saved: { now, merge: () => ['a', 'z'] } } }, record: { sessions: { codex: 't1' }, sessionKits: { codex: ['t1', ['a'], 'servers:1'] } } });
  const same = await starting('codex', saved('servers:1'));
  assert.equal(same.opened[0]?.resume, 't1');
  same.say({ type: 'started', sessionId: 't1', model: 'm' });
  same.say({ type: 'text', text: 'hi' });
  assert.deepEqual(same.record.sessionKits?.codex, ['t1', ['a', 'z'], 'servers:1']);
  const other = saved('servers:1');
  other.delivery.kit.identity = 'servers:2';
  assert.equal((await starting('codex', other)).opened[0]?.resume, undefined);
  const revoked = saved('servers:none');
  const gone = await starting('codex', { ...revoked, delivery: { ...revoked.delivery, catalogReady: false, kit: { ...revoked.delivery.kit, identity: undefined } } });
  assert.equal(gone.opened[0]?.resume, undefined, 'taken back while no copy is there');
});

test('a branch goes on from the point of the CLI’s own session, and from the saved messages when it cannot', async () => {
  const session = '13114353-380b-4dcb-8ee7-4df689be7c1d';
  const point = { session, cursor: { entry: '8d292943-1c7f-49e2-9812-64063b277598', turn: null } };
  const branched = { record: { nativeFork: { vendor: 'claude', point } } };
  const { starts, say, record } = await starting('claude', branched);
  assert.deepEqual([starts[0]?.fork, starts[0]?.launch.resume], [point, session]);
  say({ type: 'started', sessionId: 'its-own', model: 'm' });
  assert.deepEqual([record.nativeFork, record.tentative], [undefined, { claude: 'its-own' }]);
  const old = await starting('claude', { ...branched, canFork: false });
  assert.deepEqual([old.starts[0]?.fork, old.starts[0]?.launch.resume, old.record.nativeFork, old.record.rewindNotice], [undefined, undefined, undefined, 'note.rewind.savedMessages']);
});

test('forgetting every session leaves nothing a new folder could go on from', () => {
  const record: object = { sessions: { claude: 'a', codex: 'b' }, tentative: { gemini: 'c' }, costBase: { claude: { session: 'a', usd: 1 } }, title: 't' };
  const conversations = (() => ({ port: { edit: (_id: string, _owner: string, change: (c: object) => void) => change(record) } })) as unknown as ModuleFactory<'conversations'>;
  buildModules({ news: eventBus<EngineNews>(() => {}) }, { conversations, sessions }).services.sessions.forgetAll('x');
  assert.deepEqual(record, { sessions: {}, tentative: {}, costBase: {}, title: 't' });
});
