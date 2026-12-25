import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { temporaryFolder } from '../temp.ts';
import { type EngineEvent, sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import type { WithAdvertised, WithCommands, WithFirst, WithGoal, WithReplaced, WithReset } from '../../../src/engine/sessions.ts';
import { settle } from '../drivers/replay.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import type { BackgroundList, Conversation } from '../../../src/shared/model.ts';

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
const withSession = async (ceiled = false, turns: object = {}, command = 'c') => {
  let now = 0;
  const timers = new Set<{ at: number; then: () => void }>();
  const clock = { now: () => now, steady: () => now, after: (ms: number, then: () => void) => (timers.add({ at: now + ms, then }), () => [...timers].forEach((one) => one.then === then && timers.delete(one))) };
  const pass = (ms: number): void => {
    now += ms;
    for (const one of [...timers]) if (one.at <= now && timers.delete(one)) one.then();
  };
  const done: string[] = [];
  let sink: (event: EngineEvent) => void = () => {};
  const sinks: ((event: EngineEvent) => void)[] = [];
  let opened = 0;
  let probes = 0;
  const driver = { probe: async () => void (probes += 1), runs: (mode: string) => mode, open: (start: SessionOpen) => {
    const of = opened++ ? ` ${opened}` : '';
    sinks.push((sink = start.sink));
    return sessionFrom((command) => {
      if (command.kind === 'stopBackground') command.ack.send('delivered');
      if (command.kind !== 'contextUsage') done.push(`${command.kind}${of}`);
    });
  }, close: async () => {} };
  const checks: { tools: Record<string, { version: string }> } = { tools: {} };
  const toolChecks = { now: () => checks, change: async (change: (now: typeof checks) => typeof checks) => Object.assign(checks, change(checks)) };
  const record = { id: 'x', area: 'chat', title: '', messages: [{ id: 'r', role: 'assistant', text: '', at: 0, status: 'done' }], sessions: {} };
  const port = (made: object) => (() => ({ port: made })) as never;
  const { services, handlers } = buildModules(
    { news: eventBus<EngineNews>(() => {}), clock, newId: () => 'row', log: () => {}, tell: () => {}, launcher: { cli: () => ({ command, prefix: [] }) }, drivers: { claude: driver }, store: { settings: { now: () => ({}) }, groups: { now: () => [] }, toolChecks } } as never,
    {
      sessions,
      routing: port({ codexModels: () => [], vendors: () => [], whyNot: () => 'error.notConnected' }),
      plans: port({ economy: () => false }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: () => {} }),
      approvals: port({ mode: () => 'ask' }),
      tools: port({ tuning: async () => ({}), own: async () => undefined, standing: async () => ({ all: '' }), delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], release: () => {} }) }),
      turns: port({ busy: () => false, current: () => undefined, heard: () => {}, ...turns }),
      checks: port({ running: () => false }),
      helpers: port({ running: () => [] }),
      waits: port({ waitingCommand: () => null, ceiled: () => ceiled }),
      changes: port({ writers: () => {}, blocked: () => false }),
    },
  );
  const start = () => services.sessions.start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'current' in turns ? 'turn' : 'prepare');
  await start();
  return { record, start, probes: () => probes, done, pass, say: (event: EngineEvent) => sink(event), sinks, checks, services, handlers };
};

test('a CLI updated in its place is asked again what it can do, before the next start', async () => {
  const program = join(temporaryFolder('sessions-cli'), 'claude.exe');
  writeFileSync(program, 'one');
  const { start, probes } = await withSession(false, {}, program);
  await start();
  assert.equal(probes(), 1);
  writeFileSync(program, 'another');
  await start();
  await start();
  assert.equal(probes(), 2);
});

test('the commands a CLI names are known to every new chat, whatever becomes of the conversation that heard them', async () => {
  const { say, services, pass } = await withSession();
  say({ type: 'commands', commands: [{ name: 'review', skill: false }] } as unknown as EngineEvent);
  pass(120_000);
  assert.deepEqual([...(services.sessions as unknown as WithAdvertised).advertised], [['claude', [{ name: 'review', skill: false }]]]);
});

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
  (at.services.sessions as unknown as WithCommands).commands.turnOver('x', at.services.sessions.live('x')?.sid ?? 0);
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
  const { commands } = at.services.sessions as unknown as WithCommands;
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
  const stop = (): void => (at.services.sessions as unknown as WithReplaced).stopReplaced('x');
  at.done.length = 0;
  (at.services.sessions as unknown as WithReplaced).stopReplaced('other');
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
      routing: port({ codexModels: () => [], vendors: () => [], whyNot: () => 'error.notConnected' }),
      plans: port({ economy: () => false }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: (_: string, __: string, change: (c: Conversation) => void) => change(record) }),
      approvals: port({ mode: rules.mode ?? (() => 'ask') }),
      projects: port({ paused: () => rules.paused ?? false, asksToPublish: () => rules.toPublish ?? false }),
      tools: port({ tuning: async () => ({ ...rules.tuning }), own: async () => rules.own, standing: async () => ({ own: rules.own, all: `${rules.own} ${rules.switches}` }), delivery }),
      turns: port({ busy: () => rules.first !== 'prepare', current: () => undefined, heard: () => {}, compacting: { betweenSteps: () => false } }),
      changes: port({ writers: () => {}, blocked: () => rules.blocked ?? false }),
    },
  );
  const start = (mode: 'turn' | 'prepare' = 'turn'): Promise<string | undefined> => services.sessions.start('x', { vendor, model: null, effort: null, reason: '' } as never, mode).then(() => undefined, (e: { key?: string }) => e.key ?? String(e));
  const say = (event: object): void => starts.at(-1)?.sink(event as EngineEvent);
  return { error: await start(rules.first), opened, starts, start, record, say, services, delivered: () => delivered, kept: () => delivered - released };
};

test('a session left for its new start card says so once the turn needs it, and the reply tells of the saved messages', async () => {
  const card = (facts: string): string => `\`\`\`faber-start-card\n${facts}\n\`\`\``;
  const messages = ['q', 'a', 'q2', 'a2'].map((id, at) => ({ id, role: at % 2 ? 'assistant' : 'user', text: id, at, ...(at === 1 ? { vendor: 'claude', status: 'done' } : {}) }));
  const left = async (now: string, first?: 'prepare') => {
    const { opened, record, services } = await starting('claude', { delivery: { startCard: card(now) }, ...(first ? { first } : {}), record: { messages, sessions: { claude: 's1' }, sessionStartCards: { claude: ['s1', card('old')] } } });
    const before = record.rewindNotice;
    const started = await (services.sessions as unknown as WithReset).start('x', { vendor: 'claude', model: null, effort: null, reason: '' } as never, 'turn');
    return [opened[0]?.resume, before, started?.fresh, started?.reset, record.rewindNotice];
  };
  const saved = 'note.rewind.savedMessages';
  assert.deepEqual(await left('new'), [undefined, saved, true, true, saved]);
  assert.deepEqual(await left('new', 'prepare'), [undefined, undefined, true, true, saved], 'typing alone says nothing');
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

test('a goal of a Codex thread that the person stopped does not go on by itself, until nothing of it is left or Keep going is on', async () => {
  const { starts, start, say, record, services } = await starting('codex', { record: { sessions: { codex: 'thread' } } });
  const goals = (): unknown[] => starts.map((s) => s.nativeGoal);
  const { holdGoal, rearmGoal } = services.sessions as unknown as WithGoal;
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
