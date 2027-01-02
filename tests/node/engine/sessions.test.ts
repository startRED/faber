import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { type EngineEvent, type IdleThreadRelease, type ServerKey, sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory, Services } from '../../../src/contract/ports.ts';
import { BRIDGE_CLOSED } from '../../../src/drivers/agy/driver.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { SERVER } from '../../../src/engine/computer.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { heldBy } from '../../../src/engine/auto/held.ts';
import { settle } from '../drivers/replay.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { BackgroundList, Conversation } from '../../../src/shared/model.ts';
import type { ModelInstruction } from '../../../src/shared/store.ts';
import { quietChanges, quietWaits } from './support/quiet.ts';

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
const withSession = async (ceiled = false, turns: object = {}, vendor: 'claude' | 'codex' = 'claude', command = 'c') => {
  let now = 0;
  const timers = new Set<{ at: number; then: () => void }>();
  const clock = { now: () => now, steady: () => now, after: (ms: number, then: () => void) => (timers.add({ at: now + ms, then }), () => [...timers].forEach((one) => one.then === then && timers.delete(one))) };
  const pass = (ms: number): void => {
    now += ms;
    for (const one of [...timers]) if (one.at <= now && timers.delete(one)) one.then();
  };
  const done: string[] = [];
  const releases: IdleThreadRelease[] = [];
  let sink: (event: EngineEvent) => void = () => {};
  const sinks: ((event: EngineEvent) => void)[] = [];
  let opened = 0;
  let probes = 0;
  const driver = { probe: async () => void (probes += 1), runs: (mode: string) => mode, open: (start: SessionOpen) => {
    const of = opened++ ? ` ${opened}` : '';
    sinks.push((sink = start.sink));
    return sessionFrom((command) => {
      if (command.kind === 'stopBackground') command.ack.send('delivered');
      if (command.kind === 'releaseIdle') releases.push(command.release);
      if (command.kind !== 'contextUsage') done.push(`${command.kind}${of}`);
    });
  }, close: async () => {} };
  const checks: { tools: Record<string, { version: string }> } = { tools: {} };
  const toolChecks = { now: () => checks, change: async (change: (now: typeof checks) => typeof checks) => Object.assign(checks, change(checks)) };
  const record = { id: 'x', area: 'chat', title: '', messages: [{ id: 'r', role: 'assistant', text: '', at: 0, status: 'done' }], sessions: {} };
  const port = (made: object) => (() => ({ port: made })) as never;
  const { services, handlers } = buildModules(
    { news: eventBus<EngineNews>(() => {}), clock, newId: () => 'row', log: () => {}, tell: () => {}, launcher: { cli: () => ({ command, prefix: [] }) }, drivers: { claude: driver, codex: driver }, store: { settings: { now: () => ({}) }, groups: { now: () => [] }, modelInstructions: { now: () => [] }, toolChecks } } as never,
    {
      sessions,
      routing: port({ codexModels: () => [], vendors: () => [], whyNot: () => 'error.notConnected' }),
      plans: port({ economy: () => false }),
      copies: port({ guarded: () => null }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: () => {} }),
      approvals: port({ mode: () => 'ask' }),
      tools: port({ working: () => false, tuning: async () => ({}), own: async () => undefined, standing: async () => ({ all: '' }), delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], release: () => {} }) }),
      turns: port({ busy: () => false, current: () => undefined, heard: () => {}, looked: () => {}, ...turns }),
      checks: port({ running: () => false }),
      helpers: port({ running: () => [] }),
      projects: port({ paused: () => false, asksToPublish: () => false, neverTouch: async () => [], get: () => undefined, changing: async () => () => {} }),
      waits: port({ ...quietWaits, waitingCommand: () => null, ceiled: () => ceiled }),
      changes: port({ ...quietChanges, writers: () => {}, blocked: () => false }),
    },
  );
  const start = () => services.sessions.start('x', { vendor, model: null, effort: null, reason: '' } as never, 'current' in turns ? 'turn' : 'prepare');
  await start();
  return { record, start, probes: () => probes, done, releases, pass, say: (event: EngineEvent) => sink(event), sinks, checks, services, handlers };
};

test('a CLI updated in its place is asked again what it can do, before the next start', async () => {
  const program = join(temporaryFolder('sessions-cli'), 'claude.exe');
  writeFileSync(program, 'one');
  const { start, probes } = await withSession(false, {}, 'claude', program);
  await start();
  assert.equal(probes(), 1);
  writeFileSync(program, 'another');
  await start();
  await start();
  assert.equal(probes(), 2);
});

test('the next message of Auto asks for the model as before, whatever spelling the CLI answered, and stays in its process', async () => {
  const at = await withSession(false, { current: () => undefined });
  const pick = { vendor: 'claude', model: 'claude-sonnet-5-6', effort: 'high', reason: '', pace: null } as const;
  await at.services.sessions.start('x', pick, 'turn');
  const opened = at.sinks.length;
  at.say({ type: 'started', sessionId: 's', model: 'claude-sonnet-5-6[1m]' });
  const live = at.services.sessions.live('x');
  assert.equal(live?.model, 'claude-sonnet-5-6[1m]', 'the reply shows what runs');
  const held = heldBy([{ id: 'a', role: 'assistant', text: 'Hi', at: 1, vendor: 'claude', model: 'claude-sonnet-5-6[1m]', effort: 'high' }], live);
  assert.deepEqual([held?.model, held?.effort], ['claude-sonnet-5-6', 'high']);
  await at.services.sessions.start('x', { ...pick, ...held }, 'turn');
  assert.equal(at.sinks.length, opened);
});

test('a CLI updated in its place ends what only got ready with the old one, and never what already talked', async () => {
  for (const vendor of ['claude', 'codex'] as const) for (const talked of [false, true]) {
    const program = join(temporaryFolder('sessions-old-cli'), 'cli.exe');
    writeFileSync(program, 'one');
    const { start, done, sinks, services } = await withSession(false, {}, vendor, program);
    if (talked) services.sessions.first('x', 'Hello', []);
    await start();
    assert.deepEqual([done, sinks.length], [[], 1], 'the same program keeps it');
    writeFileSync(program, 'another');
    await start();
    // Codex's threads share a process: they stay on it, as in the first engine.
    const ends = vendor === 'claude' && !talked;
    assert.deepEqual([done, sinks.length], ends ? [['close'], 2] : [[], 1], `${vendor}, talked: ${talked}`);
  }
});

test('the commands a CLI names are known to every new chat, whatever becomes of the conversation that heard them', async () => {
  const { say, services, pass } = await withSession();
  say({ type: 'commands', commands: [{ name: 'review', skill: false }] } as unknown as EngineEvent);
  pass(120_000);
  assert.deepEqual([...services.sessions.advertised], [['claude', [{ name: 'review', skill: false }]]]);
});

test('an idle process closes after two minutes', async () => {
  const { done, pass, services } = await withSession();
  pass(119_000);
  assert.deepEqual(done, []);
  pass(1_000);
  assert.deepEqual(done, ['close']);
  assert.equal(services.sessions.live('x'), undefined);
});

test('an idle process stays while the conversation is on Keep going', async () => {
  const { done, pass, record, services } = await withSession();
  Object.assign(record, { keepGoing: { turns: 1 } });
  pass(600_000);
  assert.deepEqual(done, []);
  Object.assign(record, { keepGoing: undefined });
  services.news.say('work', { conversation: 'x' });
  pass(120_000);
  assert.deepEqual(done, ['close']);
});

/** An idle Codex session whose thread is saved, two minutes later. */
const idleCodex = async (record: object = {}) => {
  let busy = false;
  const at = await withSession(false, { current: () => undefined, busy: () => busy }, 'codex');
  Object.assign(at.record, { sessions: { codex: 'thread' } }, record);
  const work = (): void => at.services.news.say('work', { conversation: 'x' });
  work();
  at.pass(120_000);
  return { ...at, work, open: () => at.services.sessions.live('x') !== undefined, turn: (on: boolean) => ((busy = on), work()) };
};

test('an idle Codex thread closes only once Codex says that nothing of it goes on, and its driver lets go of it', async () => {
  const at = await idleCodex();
  assert.deepEqual([at.done, at.releases[0]?.thread, at.open()], [['releaseIdle'], 'thread', true]);
  assert.equal(at.releases[0]?.accept(), true);
  assert.deepEqual([at.done, at.open()], [['releaseIdle'], false], 'closing would interrupt what the driver watches');
});

test('a Codex thread that Codex says nothing sure about is asked for once more, and then left open', async () => {
  const at = await idleCodex();
  at.releases[0]?.retry();
  at.pass(9_000);
  assert.equal(at.releases.length, 1);
  at.pass(1_000);
  assert.equal(at.releases.length, 2);
  at.releases[1]?.retry();
  at.pass(600_000);
  assert.deepEqual([at.releases.length, at.done, at.open()], [2, ['releaseIdle', 'releaseIdle'], true]);
  at.work();
  at.pass(120_000);
  assert.equal(at.releases.length, 3, 'work that ends begins it again');
});

test('an idle session that changed settings left behind closes after the same while, unasked', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const at = await withSession(false, { current: () => undefined }, vendor);
    Object.assign(at.record, { sessions: { codex: 'thread' } });
    at.services.news.say('work', { conversation: 'x' });
    at.services.news.say('settings', { before: {}, after: { webSearch: 'off' } } as never);
    assert.deepEqual(at.done, [], 'its goal may be about to go on');
    at.pass(120_000);
    assert.deepEqual([at.done, at.services.sessions.live('x')], [['close'], undefined], vendor);
  }
});

test('a Codex thread left open with a goal closes once the person changes a setting, or when a chat that shares its process leaves it', async () => {
  for (const [why, change] of [
    ['the setting', (at) => at.services.news.say('settings', { before: {}, after: { webSearch: 'off' } } as never)],
    ['its peer', async (at) => {
      const start = () => at.services.sessions.start('y', { vendor: 'codex', model: null, effort: null, reason: '' } as never, 'turn');
      await start();
      Object.assign(at.record, { messages: [{ id: 'q', role: 'user', text: '/research x', at: 0 }, { id: 'p', role: 'user', text: '', at: 0, wake: { why: 'wake.approvedPlan' } }] });
      await start();
    }],
  ] as [string, (at: Awaited<ReturnType<typeof idleCodex>>) => unknown][]) {
    const at = await idleCodex();
    at.releases[0]?.retry();
    at.pass(10_000);
    at.releases[1]?.retry();
    at.pass(600_000);
    assert.ok(at.open(), 'nobody asks any more');
    await change(at);
    assert.ok(at.open(), why);
    at.pass(120_000);
    assert.equal(at.open(), false, why);
  }
});

test('a Codex thread is let go of on its old process before another takes it up, unless something of it still works there', async () => {
  for (const [vendor, working, end] of [['codex', false, 'close'], ['codex', true, 'retire'], ['claude', false, 'retire']] as const) {
    const at = await withSession(false, { current: () => undefined }, vendor);
    if (working) at.say({ type: 'writers', active: ['native-command:1'], unknown: false });
    Object.assign(at.services.approvals, { mode: () => 'plan' });
    await at.start();
    assert.deepEqual(at.done, [end], vendor);
  }
});

test('a Codex thread used again before the answer stays, whatever the answer is', async () => {
  const at = await idleCodex();
  at.turn(true);
  assert.equal(at.releases[0]?.accept(), false);
  assert.ok(at.open());
  at.turn(false);
  assert.equal(at.open(), true);
  at.pass(120_000);
  assert.equal(at.releases[1]?.accept(), true);
});

test('a Codex thread that cannot be taken up again is never asked to rest', async () => {
  for (const record of [{ temporary: true }, { sessions: {} }]) {
    const at = await idleCodex(record);
    at.pass(600_000);
    assert.deepEqual([at.done, at.open()], [[], true], JSON.stringify(record));
  }
});

test("the process its peers share does not keep an idle Codex thread, a writer of its own does", async () => {
  const at = await idleCodex();
  at.say({ type: 'writers', active: ['native-command:1', 'process-tree'], unknown: true });
  at.pass(120_000);
  assert.equal(at.releases.length, 1);
  at.say({ type: 'writers', active: ['process-tree'], unknown: true });
  at.pass(120_000);
  assert.equal(at.releases.length, 2);
});

test('what an AI left at work counts for an update, a shared process and tool servers at rest do not', async () => {
  const at = await idleCodex();
  const left = (active: readonly string[], more: object = {}): boolean => {
    at.say({ type: 'writers', active, unknown: false, ...more } as never);
    return at.services.sessions.leftRunning();
  };
  assert.equal(left([]), false);
  assert.equal(left(['process-tree']), false, 'shared with its peers');
  assert.equal(left(['process-tree:7']), true, 'a process it let loose');
  assert.equal(left(['process-tree:7'], { onlyServers: true }), false);
  assert.equal(left(['process-tree:7']), true);
  assert.equal(left([]), false);
});

test('a Codex session that is to go closes beside the work of its peers, and not while something of its own runs', async () => {
  const ways: readonly ((at: Awaited<ReturnType<typeof idleCodex>>) => void)[] = [
    (at) => {
      Object.assign(at.services.sessions.live('x') as object, { given: [{ kind: 'server', name: 'files' }] });
      takenBack(at).serverGone('files');
    },
    (at) => at.say({ type: 'reason', key: BRIDGE_CLOSED }),
  ];
  for (const goes of ways) {
    const at = await idleCodex();
    at.say({ type: 'writers', active: ['native-command:1', 'process-tree'], unknown: true });
    goes(at);
    assert.equal(at.open(), true);
    at.say({ type: 'writers', active: ['process-tree'], unknown: true });
    assert.deepEqual([at.open(), at.done.at(-1)], [false, 'close']);
  }
});

test('a Codex thread that was only opened to compact, or whose conversation has work, is not asked to rest', async () => {
  type At = Awaited<ReturnType<typeof withSession>>;
  const ways: readonly [string, object, (at: At) => unknown][] = [
    ['to compact', {}, (at) => (at.services.sessions.retire('x', true), at.services.sessions.start('x', { vendor: 'codex', model: null, effort: null, reason: '' } as never, 'compact'))],
    ['a command', { current: () => undefined }, (at) => at.say(STARTED)],
    ['Keep going', { current: () => undefined }, (at) => void Object.assign(at.record, { keepGoing: { turns: 1 } })],
  ];
  for (const [why, turns, has] of ways) {
    const at = await withSession(false, turns, 'codex');
    Object.assign(at.record, { sessions: { codex: 'thread' } });
    await has(at);
    at.services.news.say('work', { conversation: 'x' });
    at.pass(600_000);
    assert.deepEqual([at.releases.length, at.services.sessions.live('x') !== undefined], [0, true], why);
  }
  const late = await idleCodex();
  Object.assign(late.record, { keepGoing: { turns: 1 } });
  assert.deepEqual([late.releases[0]?.accept(), late.open()], [false, true], 'it came while Codex was asked');
});

test('reply style and language close idle sessions immediately', async () => {
  for (const after of [{ replyStyle: 'explained' }, { replyStyleText: 'Brief' }, { language: 'pt' }]) {
    const at = await withSession(false, { current: () => undefined });
    at.services.news.say('settings', { before: {}, after } as never);
    assert.deepEqual(at.done, ['close']);
  }
});

test('a session that changed settings left behind has two minutes from the first change, whatever else changes', async () => {
  for (const vendor of ['claude', 'codex'] as const) {
    const at = await withSession(false, { current: () => undefined }, vendor);
    Object.assign(at.record, { sessions: { codex: 'thread' } });
    at.services.news.say('work', { conversation: 'x' });
    const change = () => at.services.news.say('settings', { before: {}, after: { webSearch: 'off' } } as never);
    const open = () => at.services.sessions.live('x') !== undefined;
    at.pass(119_000);
    change();
    at.pass(60_000);
    assert.ok(open(), `${vendor}: the while it was idle before does not count`);
    change();
    at.pass(60_000);
    assert.equal(open(), false, vendor);
  }
});

test('a session leaves for a change of its own area, and Codex threads only for the research of one that shares their process', async () => {
  const at = await withSession(false, { current: () => undefined }, 'codex');
  const records: Record<string, object> = { x: at.record };
  for (const [id, area] of [['same', 'chat'], ['level', 'chat'], ['area', 'project']] as const) records[id] = { ...at.record, id, area };
  Object.assign(at.services.conversations, { get: (id: string) => records[id] });
  Object.assign(at.services.approvals, { mode: (id: string) => (id === 'level' ? 'acceptEdits' : 'ask') });
  const start = (id: string) => at.services.sessions.start(id, { vendor: 'codex', model: null, effort: null, reason: '' } as never, 'turn');
  for (const id of ['same', 'level', 'area']) await start(id);
  const left = () => Object.keys(records).filter((id) => (at.services.sessions.live(id) as unknown as { retiring: boolean }).retiring);
  assert.deepEqual(left(), []);
  records['x'] = { ...at.record, messages: [{ id: 'q', role: 'user', text: '/research x', at: 0 }, { id: 'p', role: 'user', text: '', at: 0, wake: { why: 'wake.approvedPlan' } }] };
  await start('x');
  assert.deepEqual(left(), ['same']);
  at.services.news.say('settings', { before: {}, after: { userHooks: true } } as never);
  assert.deepEqual(left(), ['same', 'area'], 'the hooks of the person run only in Projects');
});

test('a Codex session that is to go waits for all that runs in it, and not for Keep going', async () => {
  type At = Awaited<ReturnType<typeof withSession>>;
  let current: object | undefined;
  const ways: Readonly<Record<string, readonly [(at: At) => void, (at: At) => void]>> = {
    'a turn': [() => void (current = {}), () => void (current = undefined)],
    'a reply that begins': [(at) => void (at.record.messages[0]!.status = 'streaming'), (at) => void (at.record.messages[0]!.status = 'done')],
    'a compaction': [(at) => void Object.assign(at.record, { compacting: true }), (at) => void Object.assign(at.record, { compacting: false })],
    'a command': [(at) => at.say(STARTED), (at) => (at.say(ENDED), at.services.sessions.commands.turnOver('x', at.services.sessions.live('x')?.sid ?? 0))],
    'the checks': [(at) => void Object.assign(at.services.checks, { running: () => true }), (at) => void Object.assign(at.services.checks, { running: () => false })],
    'what the person clicked in a drawn app': [(at) => void Object.assign(at.services.tools, { working: () => true }), (at) => void Object.assign(at.services.tools, { working: () => false })],
    'a command the reply waits for': [(at) => void Object.assign(at.services.waits, { waitingCommand: () => 'npm test' }), (at) => void Object.assign(at.services.waits, { waitingCommand: () => null })],
  };
  for (const [name, [begins, ends]] of Object.entries(ways)) {
    const at = await withSession(false, { current: () => current }, 'codex');
    Object.assign(at.record, { sessions: { codex: 'thread' }, keepGoing: { turns: 1 } });
    begins(at);
    takenBack(at).wider('x');
    at.services.news.say('work', { conversation: 'x' });
    assert.notEqual(at.services.sessions.live('x'), undefined, name);
    ends(at);
    at.services.news.say('work', { conversation: 'x' });
    assert.equal(at.services.sessions.live('x'), undefined, name);
  }
});

const takenBack = (at: { services: Services }) => at.services.sessions;
/** A conversation of a project whose session has these paths nobody may touch; `now` is what the person says. */
const guarded = async () => {
  const at = await withSession(false, { current: () => undefined });
  const project = { paths: ['F:/one'] };
  Object.assign(at.record, { projectId: 'p' });
  Object.assign(at.services.projects, { neverTouch: async () => project.paths });
  Object.assign(at.services.tools, { tuning: async () => ({ protected: project.paths }) });
  await at.start();
  return { at, project, has: () => (at.services.sessions.live('x') as unknown as { tuning: { protected: string[] } }).tuning.protected };
};
/** The next answers of this question wait, from the `nth` on. */
const holds = (port: object, name: string, nth: number, answer: unknown) => {
  const [asked, go] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let times = 0;
  Object.assign(port, { [name]: async () => {
    times += 1;
    if (times === nth) asked.resolve();
    if (times >= nth) await go.promise;
    return answer;
  } });
  return { asked: asked.promise, go: go.resolve };
};

test('what is taken back in the last moment of a start is not in the session that opens', async () => {
  for (const way of ['path', 'server'] as const) {
    const { at, project, has } = await guarded();
    at.services.sessions.retire('x', true);
    const last = holds(at.services.tools, 'standing', 2, { all: '' });
    const starting = at.start();
    await last.asked;
    project.paths = ['F:/one', 'F:/two'];
    if (way === 'path') await takenBack(at).neverTouch('p', async () => {});
    else takenBack(at).serverGone('files');
    last.go();
    await starting;
    assert.deepEqual(has(), ['F:/one', 'F:/two'], way);
  }
});

test('notes written while a session starts begin it again only when a rule of its own project is another one', async () => {
  const { at, project, has } = await guarded();
  at.services.sessions.retire('x', true);
  const { tools } = at.services;
  const { delivery } = tools;
  const asked = { delivery: 0, standing: 0 };
  Object.assign(tools, {
    delivery: (...args: Parameters<typeof delivery>) => ((asked.delivery += 1), delivery(...args)),
    // At the first look and at the last ones, more often than a start may begin again.
    standing: async () => {
      asked.standing += 1;
      if (asked.standing > 8) return { all: '' };
      takenBack(at).serverGone('files', 'other');
      await Promise.all([takenBack(at).neverTouch('other', async () => {}), takenBack(at).neverTouch('p', async () => {})]);
      if (asked.standing === 8) project.paths = ['F:/one', 'F:/two'];
      return { all: '' };
    },
  });
  await at.start();
  assert.deepEqual([asked.delivery, has()], [2, ['F:/one', 'F:/two']], 'once for the rule, never for a note');
});

test('a server gone from every project begins the start of a project and of a chat again, one of a project only its own', async () => {
  for (const [of, gone, times] of [['p', undefined, 2], ['p', 'p', 2], ['p', 'other', 1], [undefined, undefined, 2], [undefined, 'p', 1]] as const) {
    const { at } = await guarded();
    at.services.sessions.retire('x', true);
    Object.assign(at.record, { projectId: of });
    const { tools } = at.services;
    const { delivery } = tools;
    let asked = 0;
    Object.assign(tools, { delivery: (...args: Parameters<typeof delivery>) => {
      asked += 1;
      if (asked === 1) takenBack(at).serverGone('files', gone);
      return delivery(...args);
    } });
    await at.start();
    assert.equal(asked, times, `${of} ${gone}`);
  }
});

test('a save that spends the deadline narrows a session even with cached paths', async () => {
  const { at } = await guarded();
  await takenBack(at).neverTouch('p', async () => at.pass(10_000));
  assert.equal(at.services.sessions.live('x'), undefined);
});

test('helpers hear of a changed rule while the open conversations are still being looked at, and nothing of a server that was only replaced', async () => {
  const { at, project } = await guarded();
  const told: unknown[][] = [];
  Object.assign(at.services.helpers, { serverGone: (...what: unknown[]) => void told.push(what), neverTouch: async (...what: unknown[]) => void told.push(what) });
  const look = holds(at.services.projects, 'neverTouch', 1, project.paths);
  const taking = takenBack(at).neverTouch('p', async () => {});
  await look.asked;
  assert.deepEqual(told, [['p', 10_000]]);
  look.go();
  await taking;
  Object.assign(at.services.sessions.live('x') as object, { given: [{ kind: 'server', name: 'files' }] });
  takenBack(at).serverGone('files', undefined, 'replaced');
  assert.equal(told.length, 1);
  assert.equal(at.services.sessions.live('x'), undefined, 'the conversation gets the new copy with its next turn');
});

test('a path added while a message is on its way to the open session has it go to another one', async () => {
  const { at, project, has } = await guarded();
  const last = holds(at.services.tools, 'own', 1, undefined);
  const starting = at.start();
  await last.asked;
  project.paths = ['F:/one', 'F:/two'];
  const look = holds(at.services.projects, 'neverTouch', 1, project.paths);
  const taking = takenBack(at).neverTouch('p', async () => {});
  await look.asked;
  last.go();
  await starting;
  assert.deepEqual(has(), ['F:/one', 'F:/two']);
  look.go();
  await taking;
});

test('a start while the notes are being saved waits for the end of it, and has the rules of then', async () => {
  for (const [when, open] of [['from the start', true], ['from the start', false], ['at its first look', true], ['at its first look', false], ['at its last look', false]] as const) {
    const { at, project, has } = await guarded();
    if (!open) at.services.sessions.retire('x', true);
    const saved = Promise.withResolvers<void>();
    let taking: Promise<void> | undefined;
    const save = () => void (taking ??= takenBack(at).neverTouch('p', () => saved.promise));
    const { tools } = at.services;
    let looks = 0;
    if (when === 'from the start') save();
    else if (open) Object.assign(tools, { own: async () => save() });
    else Object.assign(tools, { standing: async () => ((looks += 1) === (when === 'at its first look' ? 1 : 2) && save(), { all: '' }) });
    const opened = at.sinks.length;
    let ready = false;
    const starting = at.start().then(() => (ready = true));
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    assert.deepEqual([ready, at.sinks.length], [false, opened], `${when}, open: ${open}`);
    project.paths = ['F:/one', 'F:/two'];
    saved.resolve();
    await Promise.all([starting, taking]);
    assert.deepEqual([has(), at.sinks.length], [['F:/one', 'F:/two'], opened + 1], `${when}, open: ${open}`);
  }
});

test('a new save at every look makes no start fail, and all of them together keep one waiting for the time of one', async () => {
  const { at, project, has } = await guarded();
  at.services.sessions.retire('x', true);
  let [saves, saved] = [0, Promise.withResolvers<void>()];
  const taking: Promise<void>[] = [];
  Object.assign(at.services.tools, { own: async () => {}, standing: async () => {
    if ((saves += 1) <= 8) taking.push(takenBack(at).neverTouch('p', () => saved.promise));
    return { all: '' };
  } });
  const starting = at.start();
  for (let n = 1; n <= 8; n++) {
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    assert.equal(taking.length, n);
    project.paths = ['F:/one', `F:/${n}`];
    const { resolve } = saved;
    saved = Promise.withResolvers<void>();
    resolve();
  }
  await starting;
  assert.deepEqual(has(), ['F:/one', 'F:/8']);
  await Promise.all(taking);

  // Each begins just before the last one ends.
  at.services.sessions.retire('x', true);
  let next = Promise.withResolvers<void>();
  const more = [takenBack(at).neverTouch('p', () => next.promise)];
  let ready = false;
  const late = at.start().then(() => (ready = true));
  // The per-conversation queue starts the save timer on its next turn.
  await settle();
  for (const [ms, done] of [[6_000, false], [3_999, false], [1, true]] as const) {
    at.pass(ms);
    const { resolve } = next;
    next = Promise.withResolvers<void>();
    more.push(takenBack(at).neverTouch('p', () => next.promise));
    resolve();
    for (let i = 0; i < 40; i++) await new Promise(setImmediate);
    assert.equal(ready, done, String(ms));
  }
  next.resolve();
  await Promise.all([late, ...more]);
});

test('a queued start gets its full wait for notes on admission', async () => {
  const { at } = await guarded();
  const hold = holds(at.services.tools, 'own', 1, undefined);
  const first = at.start();
  await hold.asked;
  let ready = false;
  const second = at.start().then(() => (ready = true));
  at.pass(10_000);
  const saved = Promise.withResolvers<void>();
  const taking = takenBack(at).neverTouch('p', () => saved.promise);
  hold.go();
  await first;
  await new Promise(setImmediate);
  assert.equal(ready, false);
  saved.resolve();
  await Promise.all([second, taking]);
});

test('a start waits for the notes of its own project only, and gives way to a Stop', async () => {
  const { at } = await guarded();
  const saved = Promise.withResolvers<void>();
  const other = takenBack(at).neverTouch('other', () => saved.promise);
  await at.start();
  const own = takenBack(at).neverTouch('p', () => saved.promise);
  let stands = true;
  let looked = 0;
  Object.assign(at.services.conversations, { folder: async () => ((looked += 1), 'F:/x') });
  const starting = at.services.sessions.start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'turn', () => stands);
  stands = false;
  saved.resolve();
  assert.deepEqual([await starting, looked], [null, 0], 'a stopped one looks at nothing');
  await Promise.all([other, own]);
});

test('nothing begins by itself while a path is being added, and a session that opened meanwhile is looked at too', async () => {
  const { at, project } = await guarded();
  const live = () => at.services.sessions.live('x') as unknown as { looks?: number; narrowed?: boolean };
  const saved = Promise.withResolvers<string>();
  const taking = takenBack(at).neverTouch('p', () => saved.promise);
  assert.equal(live().looks, 1);
  at.services.sessions.retire('x', true);
  const starting = at.start();
  // A save that hangs keeps nobody waiting for ever: the rules of before it hold until it is over.
  at.pass(9_999);
  await new Promise(setImmediate);
  assert.equal(live(), undefined);
  at.pass(1);
  await starting;
  assert.equal(live().narrowed, undefined);
  project.paths = ['F:/one', 'F:/two'];
  saved.resolve('kept');
  assert.equal(await taking, 'kept');
  assert.equal(live(), undefined, 'nothing runs in it, so it goes at once');

  const failed = takenBack(at).neverTouch('p', () => Promise.reject(new Fail('error.memory.write')));
  await assert.rejects(failed, { key: 'error.memory.write' });
});

test('the project knows of a save from before it is written until it is over, and only then are the rules read again', async () => {
  for (const [fails, open] of [[false, true], [true, true], [false, false]] as const) {
    const { at } = await guarded();
    if (!open) at.services.sessions.retire('x', true);
    const order: string[] = [];
    Object.assign(at.services.projects, {
      changing: async (id: string) => (await new Promise(setImmediate), order.push(`changing ${id}`), () => void order.push('over')),
      neverTouch: async () => (order.push('read'), ['F:/one']),
    });
    const taking = takenBack(at).neverTouch('p', async () => {
      order.push('save');
      if (fails) throw new Fail('error.memory.write');
    });
    await (fails ? assert.rejects(taking, { key: 'error.memory.write' }) : taking);
    assert.deepEqual(order, ['changing p', 'save', 'over', ...(open ? ['read'] : [])]);
  }
});

test('helpers at work are told of what is taken back once it is, and one that cannot be told stops nothing', async () => {
  for (const broken of [false, true]) {
    const { at, project } = await guarded();
    const told: unknown[] = [];
    const tell = (...what: unknown[]) => {
      told.push([...what, project.paths.length]);
      if (broken) throw new Error('broken');
    };
    Object.assign(at.services.helpers, { serverGone: tell, neverTouch: async (...what: unknown[]) => tell(...what) });
    takenBack(at).serverGone('files', 'p');
    await takenBack(at).neverTouch('p', async () => void (project.paths = ['F:/one', 'F:/two']));
    assert.deepEqual(told, [['files', 'p', 1], ['p', 10_000, 2]]);
    assert.equal(at.services.sessions.live('x'), undefined);
  }
});

test('only three idle processes stay warm; the threads of Codex, which share theirs, are not counted', async () => {
  const left = async (vendor: 'claude' | 'codex'): Promise<number> => {
    const at = await withSession(false, { current: () => undefined }, vendor);
    for (const id of ['a', 'b', 'c', 'd']) await at.services.sessions.start(id, { vendor, model: null, effort: null, reason: '' } as never, 'turn');
    return ['x', 'a', 'b', 'c', 'd'].filter((id) => at.services.sessions.live(id)).length;
  };
  assert.deepEqual([await left('claude'), await left('codex')], [3, 5]);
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

const command = (update: object): EngineEvent => ({ type: 'background', update }) as EngineEvent;
const STARTED = command({ kind: 'start', id: 'native', command: 'npm run dev', stoppable: true, turnEnded: false });
const ENDED = command({ kind: 'end', id: 'native', state: 'done' });
const listed = ({ handlers }: Awaited<ReturnType<typeof withSession>>): readonly string[] => (handlers.background_commands?.({}, { outside: false, checkRevoked: () => {} }) as BackgroundList).items.map(({ command: line, state }) => `${line}: ${state}`);

test('a command the CLI names is listed and keeps its process until it ends', async () => {
  const at = await withSession();
  at.say(STARTED);
  assert.deepEqual([listed(at), at.services.sessions.background('x')?.commands], [['npm run dev: running'], 1]);
  at.pass(600_000);
  assert.deepEqual(at.done, []);
  at.say(ENDED);
  at.services.sessions.commands.turnOver('x', at.services.sessions.live('x')?.sid ?? 0);
  assert.deepEqual([listed(at), at.services.sessions.background('x')], [[], null]);
  at.pass(120_000);
  assert.deepEqual(at.done, ['close']);
});

test('once the wait reached its ceiling, what still runs no longer keeps the process', async () => {
  const at = await withSession(true);
  at.say(STARTED);
  at.pass(120_000);
  assert.deepEqual(at.done, ['close']);
});

test('a conversation that is removed leaves no result behind, one that only went back to its file keeps them', async () => {
  const at = await withSession();
  at.say(STARTED);
  at.say(ENDED);
  const { commands } = at.services.sessions;
  assert.equal(commands.results('x', null, 9).length, 1);
  at.services.news.say('gone', { conversation: 'x', removed: false });
  assert.equal(commands.results('x', null, 9).length, 1);
  at.services.news.say('gone', { conversation: 'x', removed: true });
  assert.deepEqual(commands.results('x', null, 9), []);
});

test('a process another replaced still stops its command and says its end, and once it is gone nothing of it stands', async () => {
  const at = await withSession();
  at.say(STARTED);
  at.services.sessions.retire('x', false);
  await at.services.sessions.start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'prepare');
  await at.handlers.stop_background?.({ id: 'row' }, { outside: false, checkRevoked: () => {} });
  assert.deepEqual(at.done, ['retire', 'stopBackground']);
  at.sinks[0]?.(ENDED);
  assert.deepEqual(listed(at), ['npm run dev: done']);
  at.sinks[0]?.({ type: 'writers', active: ['task:helper'], unknown: false });
  assert.equal(at.services.sessions.background('x')?.agents, 1);
  at.sinks[0]?.({ type: 'writerExit', confirmed: true });
  assert.deepEqual([listed(at), at.services.sessions.background('x')], [[], null]);
  at.sinks[0]?.(STARTED);
  assert.deepEqual(listed(at), [], 'a process that is gone starts nothing');
  at.sinks[0]?.({ type: 'startReport', seen: { vendor: 'claude', version: '2.1.400' } });
  assert.equal(at.checks.tools.claude?.version, '2.1.400', 'what a CLI said it loaded is about the CLI, whichever process said it');
  assert.ok(at.services.sessions.live('x'));
});

const another = (at: Awaited<ReturnType<typeof withSession>>) => {
  at.services.sessions.retire('x', false);
  return at.services.sessions.start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'prepare');
};
test('Stop reaches every process another replaced, until each is known to be gone', async () => {
  const at = await withSession();
  await another(at);
  await another(at);
  const stop = (): void => at.services.sessions.stopReplaced('x');
  at.done.length = 0;
  at.services.sessions.stopReplaced('other');
  stop();
  assert.deepEqual(at.done, ['interrupt', 'interrupt 2'], 'the open one is the turn\'s to stop');
  at.done.length = 0;
  at.sinks[0]?.({ type: 'writerExit', confirmed: false });
  at.sinks[1]?.({ type: 'writerExit', confirmed: true });
  stop();
  assert.deepEqual(at.done, ['interrupt'], 'an exit nobody saw proves nothing');
});

for (const [what, event] of [
  ['its process went without an error', { type: 'writerExit', confirmed: true }],
  ['its process went and nobody saw it go', { type: 'writerExit', confirmed: false }],
  ['the tools of Antigravity went', { type: 'reason', key: 'agy.bridgeClosed' }],
] as const) {
  test(`a session at rest is not used again once ${what}`, async () => {
    const at = await withSession();
    const { sid } = at.services.sessions.live('x') ?? {};
    at.say(event);
    await settle();
    assert.equal(at.services.sessions.live('x'), undefined);
    const next = await at.services.sessions.start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'turn');
    assert.notEqual(next?.live.sid, sid);
  });
}

test('a process that went without a word, with a reply on it: it starts again once, and a stopped one, or one that cannot, ends', async () => {
  const heard: unknown[] = [];
  let again = 0;
  let can = true;
  const at = await withSession(false, {
    current: () => ({ conversation: 'x', reply: 'r', sid: 1 }), busy: () => true,
    startAgain: () => ((again += 1), can),
    heard: (_id: string, _sid: number, event: EngineEvent) => void (event.type === 'error' && heard.push(event.message)),
  });
  const goes = async (): Promise<void> => {
    at.say({ type: 'writerExit', confirmed: true });
    await settle();
  };
  await goes();
  assert.deepEqual([again, heard], [1, []]);
  can = false;
  await goes();
  assert.deepEqual([again, heard, at.services.sessions.live('x')], [2, ['error.driverStopped'], undefined]);

  const stopped = await withSession(false, { current: () => ({ conversation: 'x', reply: 'r', sid: 1 }), startAgain: () => assert.fail('it was stopped'), heard: (_id: string, _sid: number, event: EngineEvent) => void (event.type === 'error' && heard.push(event.message)) });
  Object.assign(stopped.record, { stopped: true });
  stopped.say({ type: 'writerExit', confirmed: true });
  await settle();
  assert.deepEqual(heard, ['error.driverStopped', 'error.cli.interruptTimeout']);
});

test('removing a conversation closes what its replaced processes still run; one that only went back to its file keeps them', async () => {
  const at = await withSession();
  await another(at);
  at.done.length = 0;
  at.services.news.say('gone', { conversation: 'x', removed: false });
  assert.deepEqual(at.done, ['close 2']);
  at.done.length = 0;
  at.services.news.say('gone', { conversation: 'x', removed: true });
  assert.deepEqual(at.done, ['close', 'close 2']);
});

const DATA = temporaryFolder('sessions-');
/** One start in a project, with the answers its rules give. What was opened and what was let go stay visible. */
const starting = async (vendor: string, rules: { mode?: () => string; paused?: boolean; blocked?: boolean; toPublish?: boolean; uncovered?: boolean; hooks?: boolean; codexPlan?: boolean; meanwhile?: () => void; copy?: () => null; own?: string; switches?: string; tuning?: object; delivery?: object; record?: object; first?: 'prepare' | 'compact'; canFork?: boolean; due?: boolean; instructions?: ModelInstruction[] }) => {
  const opened: SessionOpen['launch'][] = [];
  const starts: SessionOpen[] = [];
  let [delivered, released, held] = [0, 0, 0];
  const left: string[] = [];
  const driver = { probe: async () => {}, runs: (mode: string) => mode, canFork: () => rules.canFork ?? true, open: (start: SessionOpen) => (opened.push(start.launch), starts.push(start), { close: () => {}, retire: () => {} }), retireServer: (key: ServerKey) => void left.push(`${key.area} ${key.userHooks} ${key.permissions}`), close: async () => {} };
  const record = { id: 'x', area: 'project', projectId: 'p', title: '', messages: [], sessions: {}, codexPlan: rules.codexPlan, ...rules.record } as unknown as Conversation;
  const port = (made: object) => (() => ({ port: made })) as never;
  const delivery = async (): Promise<object> => {
    delivered += 1;
    await Promise.resolve();
    rules.meanwhile?.();
    return { servers: [], own: { servers: [] }, disabledServers: [], guide: { kind: 'off' }, projectSkills: { uncovered: rules.uncovered ?? false }, ...rules.delivery, release: () => (released += 1) };
  };
  const { services } = buildModules(
    { news: eventBus<EngineNews>(() => {}), clock: { now: () => 0, steady: () => 0, after: () => () => {} }, dataDir: DATA, log: () => {}, tell: () => {}, launcher: { cli: () => ({ command: 'c', prefix: [] }) }, drivers: { claude: driver, codex: driver, gemini: driver }, store: { settings: { now: () => ({ userHooks: rules.hooks ?? false }) }, groups: { now: () => [] }, modelInstructions: { now: () => rules.instructions ?? [] } } } as never,
    {
      sessions,
      routing: port({ codexModels: () => [], vendors: () => [], whyNot: () => 'error.notConnected' }),
      plans: port({ economy: () => false }),
      copies: port({ guarded: rules.copy ?? (() => null) }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => ((held += 1), () => (held -= 1)), edit: (_: string, __: string, change: (c: Conversation) => void) => change(record) }),
      approvals: port({ mode: rules.mode ?? (() => 'ask') }),
      projects: port({ paused: () => rules.paused ?? false, asksToPublish: () => rules.toPublish ?? false }),
      tools: port({ tuning: async () => ({ ...rules.tuning }), own: async () => rules.own, standing: async () => ({ own: rules.own, all: `${rules.own} ${rules.switches}` }), delivery, computer: { due: async () => rules.due ?? false } }),
      turns: port({ busy: () => rules.first !== 'prepare', current: () => undefined, heard: () => {}, compacting: { betweenSteps: () => false } }),
      changes: port({ ...quietChanges, writers: () => {}, blocked: () => rules.blocked ?? false }),
    },
  );
  const start = (mode: 'turn' | 'prepare' | 'compact' = 'turn'): Promise<string | undefined> => services.sessions.start('x', { vendor, model: rules.instructions ? 'm' : null, effort: null, reason: '' } as never, mode).then(() => undefined, (e: { key?: string }) => e.key ?? String(e));
  const say = (event: object): void => starts.at(-1)?.sink(event as EngineEvent);
  return { error: await start(rules.first), opened, starts, left, start, record, say, services, delivered: () => delivered, kept: () => delivered - released, held: () => held };
};

for (const vendor of ['claude', 'codex'] as const) {
  test(`${vendor} saves the delivered start card with its native session`, async () => {
    const startCard = '```faber-start-card\n- Keep the colours warm.\n```';
    const { opened, say, record } = await starting(vendor, { delivery: { startCard } });
    assert.equal(opened[0]?.tools.startCard, startCard);
    say({ type: 'started', sessionId: 's1', model: 'm' });
    say({ type: 'text', text: 'hi' });
    assert.deepEqual(record.sessionStartCards?.[vendor], ['s1', startCard]);
    const resumed = await starting(vendor, { delivery: { startCard }, record });
    assert.equal(resumed.opened[0]?.resume, 's1');
  });
}

test('a session left for its new start card says so once the turn needs it, and the reply tells of the saved messages', async () => {
  const card = (facts: string): string => `\`\`\`faber-start-card\n${facts}\n\`\`\``;
  const messages = ['q', 'a', 'q2', 'a2'].map((id, at) => ({ id, role: at % 2 ? 'assistant' : 'user', text: id, at, ...(at === 1 ? { vendor: 'claude', status: 'done' } : {}) }));
  const left = async (now: string, first?: 'prepare', cards = { claude: ['s1', card('old')] } as object) => {
    const { opened, record, services } = await starting('claude', { delivery: { startCard: card(now) }, ...(first ? { first } : {}), record: { messages, sessions: { claude: 's1' }, sessionStartCards: cards } });
    const before = record.rewindNotice;
    const started = await services.sessions.start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'turn');
    return [opened[0]?.resume, before, started?.fresh, started?.reset, record.rewindNotice];
  };
  const saved = 'note.rewind.savedMessages';
  assert.deepEqual(await left('new'), [undefined, saved, true, true, saved]);
  assert.deepEqual(await left('new', 'prepare'), [undefined, undefined, true, true, saved], 'typing alone says nothing');
  assert.deepEqual(await left('old', undefined, {}), [undefined, saved, true, true, saved], 'nobody noted what that session began with: a saved wait of an older Faber');
  assert.deepEqual(await left('old'), ['s1', undefined, false, undefined, undefined]);
});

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

test('a start that cannot ask which copy it may change opens nothing and keeps nothing', async () => {
  const { error, opened, kept, held } = await starting('claude', { copy: () => { throw new Error('no storage'); } });
  assert.deepEqual([error, opened.length, kept(), held()], ['Error: no storage', 0, 0, 0]);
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

test('the control of the computer switched on in Catalog comes with the next turn, once, and typing starts nothing for it', async () => {
  for (const first of [undefined, 'prepare'] as const) {
    const rules: { due?: boolean; first?: 'prepare' } = first ? { first } : {};
    const { opened, start } = await starting('claude', rules);
    rules.due = true;
    await start('prepare');
    assert.equal(opened.length, 1);
    await start();
    await start();
    assert.equal(opened.length, 2, first ?? 'turn');
    rules.due = false;
    await start();
    assert.equal(opened.length, 2, 'what switches it off ends the session by itself');
  }
});

test('a Codex thread that planned is told to leave Plan once its plan was approved', async () => {
  const leaves = async (rules: object): Promise<boolean | undefined> => (await starting('codex', rules)).opened[0]?.leavePlan;
  assert.deepEqual([await leaves({ codexPlan: true }), await leaves({ codexPlan: true, mode: () => 'plan' }), await leaves({})], [true, false, false]);
});

test('a goal of a Codex thread that the person stopped does not go on by itself, until nothing of it is left or Keep going is on', async () => {
  const { starts, start, say, record, services } = await starting('codex', { record: { sessions: { codex: 'thread' } } });
  const goals = (): unknown[] => starts.map((s) => s.nativeGoal);
  const { holdGoal, rearmGoal } = services.sessions;
  holdGoal('x');
  assert.deepEqual(record.codexGoalIntent, { thread: 'thread', hold: true });
  await start();
  assert.deepEqual(goals(), [undefined, 'checkStopped'], 'the open session could go on with it');
  say({ type: 'nativeGoalHoldCleared', sessionId: 'another', afterRearm: false });
  say({ type: 'nativeGoalHoldCleared', sessionId: 'thread', afterRearm: true });
  assert.ok(record.codexGoalIntent, 'the CLI let another goal go, or an older one');
  say({ type: 'nativeGoalHoldCleared', sessionId: 'thread', afterRearm: false });
  assert.equal(record.codexGoalIntent, undefined);
  await start();
  assert.equal(starts.length, 2, 'and the session goes on');
  holdGoal('x');
  rearmGoal('x');
  await start();
  assert.equal(starts.length, 2, 'it was never held there');
  holdGoal('x');
  await start();
  rearmGoal('x');
  await start();
  assert.deepEqual(goals().slice(2), ['checkStopped', 'rearm']);
});

test('a Codex thread that began anew holds no goal of the one before, and is not left for it', async () => {
  const card = (facts: string): string => `\`\`\`faber-start-card\n${facts}\n\`\`\``;
  const { starts, start, record } = await starting('codex', { delivery: { startCard: card('new') }, record: { sessions: { codex: 'old' }, sessionStartCards: { codex: ['old', card('old')] }, codexGoalIntent: { thread: 'old', hold: true } } });
  assert.deepEqual([starts[0]?.launch.resume, starts[0]?.nativeGoal], [undefined, undefined]);
  record.sessions.codex = 'its-own';
  await start();
  assert.equal(starts.length, 1);
});

test('an updated Codex takes new processes for its threads, those of the questions of Faber too', async () => {
  const { left, services } = await starting('codex', {});
  services.news.say('clis', { vendors: ['claude'] });
  assert.equal(left.length, 0, 'another CLI changed');
  services.news.say('clis', { vendors: ['codex'] });
  assert.equal(new Set(left).size, 24);
  for (const key of ['chat false ask', 'project true dontAsk', 'chat false isolated']) assert.ok(left.includes(key), key);
});

test("changed settings take a new process for Codex's threads as well: a loaded one keeps what it was loaded with", async () => {
  const areas = (left: readonly string[]): readonly string[] => [...new Set(left.map((key) => key.split(' ')[0] as string))];
  for (const [before, after, stale] of [
    [{}, { webSearch: 'off' }, ['chat', 'project']],
    [{ permissions: 'ask' }, { permissions: 'dontAsk' }, ['chat', 'project']],
    [{}, { userHooks: true }, ['project']],
    [{ theme: 'dark' }, { theme: 'light', userHooks: false }, []],
  ] as const) {
    const { left, opened, start, services } = await starting('codex', {});
    services.news.say('settings', { before, after } as never);
    assert.deepEqual(areas(left), stale, JSON.stringify(after));
    if (stale.length > 0) assert.ok(left.includes('project true ask') && left.includes('project false dontAsk'));
    await start();
    assert.equal(opened.length, stale.length > 0 ? 2 : 1, JSON.stringify(after));
  }
});

test('a Codex thread that enters or leaves research leaves the process that has it loaded', async () => {
  const { left, opened, start, record } = await starting('codex', { mode: () => 'plan' });
  await start();
  assert.deepEqual([opened.length, left], [1, []]);
  record.messages = [{ id: 'q', role: 'user', text: '/research What is new?', at: 0 }];
  await start();
  assert.deepEqual([opened.length, left], [2, ['project false plan']]);
  record.messages = [];
  await start();
  assert.deepEqual([opened.length, left], [3, ['project false plan', 'project false plan']]);
  const claude = await starting('claude', { mode: () => 'plan' });
  claude.record.messages = [{ id: 'q', role: 'user', text: '/research What is new?', at: 0 }];
  await claude.start();
  assert.deepEqual([claude.opened.length, claude.left], [2, []]);
});

test('a Codex session that changes for another reason than research leaves the process to its peers', async () => {
  let mode = 'ask';
  const { left, opened, start } = await starting('codex', { mode: () => mode });
  mode = 'acceptEdits';
  await start();
  assert.deepEqual([opened.length, left], [2, []]);
});

test('a prepared session that has the control of the computer already goes on with it', async () => {
  const rules = { mode: () => 'dontAsk', first: 'prepare' as const, due: false, delivery: { servers: [{ name: SERVER, command: 'c', args: [], env: {} }] } };
  const { opened, start } = await starting('claude', rules);
  rules.due = true;
  await start();
  assert.equal(opened.length, 1);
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
const first = (services: Pick<Services, 'sessions'>, text: string): string => {
  const { ahead, body } = services.sessions.first('x', text, []);
  return ahead + body;
};

test('only the launched turn reports its kit once after compaction', async () => {
  const reports: string[] = [];
  const delivery = { report: async () => void reports.push('compact') };
  const at = await starting('claude', { first: 'compact', delivery });
  const started = () => at.services.news.say('turnStarted', { conversation: 'x', sid: at.services.sessions.live('x')!.sid, reply: 'r', vendor: 'claude' });
  started();
  assert.deepEqual<string[]>(reports, []);
  delivery.report = async () => void reports.push('turn');
  await at.start();
  started();
  started();
  assert.deepEqual(reports, ['turn']);
});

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

for (const vendor of ['claude', 'codex'] as const) {
  test(`${vendor} starts with the person's instructions for its model, and one that goes on hears once that they changed`, async () => {
    const instructions: ModelInstruction[] = [{ id: 'a', name: 'How to work', text: 'Test first.', rules: '', models: [`${vendor}:m`], on: true }];
    const { opened, services, say, record, start } = await starting(vendor, { instructions });
    assert.match(opened[0]?.modelInstructions?.text ?? '', /## How to work\n\nTest first\./);
    assert.equal(first(services, 'hello'), 'hello', 'its system prompt has them');
    say({ type: 'started', sessionId: 's1', model: 'm' });
    say({ type: 'text', text: 'hi' });
    await start();
    assert.equal(opened.length, 1, 'nothing changed');
    instructions[0] = { ...instructions[0]!, text: 'Answer first.' };
    await start();
    assert.deepEqual([opened.length, opened[1]?.resume], [2, 's1'], 'the same conversation goes on');
    if (vendor === 'claude') assert.equal(first(services, '/compact'), '/compact', 'a command goes alone');
    assert.match(first(services, 'more'), /^\[The person's standing[^]*replace[^]*Answer first\.\n\nmore$/);
    assert.equal(first(services, 'more'), 'more');
    say({ type: 'started', sessionId: 's1', model: 'm' });
    say({ type: 'text', text: 'hi' });
    // After Faber was closed: known ones are not told again, and switched off they are taken back.
    const saved = { sessions: record.sessions, sessionKits: record.sessionKits, sessionResourceDigests: record.sessionResourceDigests, sessionInstructionDigests: record.sessionInstructionDigests };
    assert.equal(first((await starting(vendor, { instructions, record: saved })).services, 'hello'), 'hello');
    const off = await starting(vendor, { instructions: [{ ...instructions[0]!, on: false }], record: saved });
    assert.equal(off.opened[0]?.modelInstructions, undefined);
    assert.match(first(off.services, 'hello'), /^\[The person switched off[^]*\n\nhello$/);
  });
}

for (const previous of ['a', 'b']) {
  test(`Codex resumes with changed skill text once (${previous} to a)`, async () => {
    const { opened, services } = await starting('codex', {
      delivery: told,
      record: { sessions: { codex: 't1' }, sessionKits: { codex: ['t1', [previous], 'one'] }, sessionResourceDigests: { codex: 'old' } },
    });
    assert.equal(opened[0]?.resume, 't1');
    assert.match(first(services, 'hello'), /skill words\n\nhello$/);
    assert.equal(first(services, 'again'), 'again');
  });
}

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
