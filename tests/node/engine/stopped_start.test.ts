// Stop, a new level and the end of the server while a session starts or is summed up: the real conversations, turns, sessions and
// driver of the agent, for the person's own account and for a model of this PC, whose agents and server are only pipes.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Services } from '../../../src/contract/ports.ts';
import { claudeDriver } from '../../../src/drivers/claude/open.ts';
import { WORDS } from '../../../src/drivers/persona.ts';
import { type Compaction, contextOf } from '../../../src/engine/compact.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import type { Message, Vendor } from '../../../src/shared/model.ts';
import { server } from '../drivers/agy_support.ts';
import { launcherOf, NOTHING } from '../drivers/open_support.ts';
import { FakeProcess, settle } from '../drivers/replay.ts';
import { keyOf, openDesk, settled } from './support/desk.ts';
import { type LocalDesk, until, withDesk } from './support/local_desk.ts';
import { standIns } from './support/modules.ts';

const BOTH = ['claude', 'local'] as const;
const LOADED = '0.24.428.961 I srv  server_run_i: model loaded';
const nothing = async () => ({ code: 0, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false });
const world = async (desk: LocalDesk, vendor: Vendor) => {
  const agents: FakeProcess[] = [];
  const launcher = launcherOf(() => {
    const agent = new FakeProcess();
    agents.push(agent);
    return agent;
  });
  const driver = (own: 'claude' | 'local') => claudeDriver(own, {
    launcher, server, words: WORDS, programs: { run: nothing }, shorten: async () => undefined, dataRoots: () => [], dataDir: desk.dir, originalSkills: [],
    localEnvironment: (asked) => desk.port.environment(asked),
  });
  const { id: model } = desk.model('first');
  /** What each wait of a start does besides answering. */
  const during = { settings: async () => {}, tools: async () => {} };
  const settings = { now: {} as object };
  const d = await openDesk({
    folder: join(desk.dir, 'engine'), vendor,
    replaced: {
      sessions: (s) => sessions(Object.assign(s, { launcher, drivers: { claude: driver('claude'), local: driver('local') } as unknown as Services['drivers'] })),
      local: () => ({ port: desk.port }),
      tools: () => ({ port: { busy: () => false, servers: () => {}, tuning: async () => (await during.settings(), settings.now), standing: async () => ({ all: '' }), delivery: async () => (await during.tools(), NOTHING) } as never }),
      routing: (s) => {
        const made = standIns.routing!(s);
        return { port: { ...made.port, vendors: () => [vendor], fallback: () => ({ vendor, model: vendor === 'local' ? model : 'claude-sonnet-5-6', effort: 'medium', reason: 'reason.chosen', pace: null }) } };
      },
    },
  });
  // The models of this PC ask the real modules who uses them.
  Object.assign(desk.services, { conversations: d.s.conversations, turns: d.s.turns, sessions: d.s.sessions });
  d.s.news.on('sessionStarted', (e) => desk.services.news.say('sessionStarted', e));
  const { id } = d.s.conversations.create({ area: 'chat', choice: { vendor, model } });
  const send = async (text: string): Promise<string> => keyOf(d.s.turns.send({ conversationId: id, area: 'chat', text, images: [], files: [], choice: { vendor, model } } as never));
  /** The questions each agent was asked, in order. */
  const asked = (): string[][] => agents.map((agent) => agent.written.filter((line) => line.type === 'user').map((line) => JSON.stringify(line.message.content)));
  return { d, id, model, agents, launcher, during, settings, send, asked, last: () => d.lastOf(id) };
};
type World = Awaited<ReturnType<typeof world>>;
const both = (run: (w: World, desk: LocalDesk, vendor: Vendor) => Promise<void>, vendors: readonly Vendor[] = BOTH) => async (): Promise<void> => {
  for (const vendor of vendors) {
    await withDesk({}, async (desk) => {
      const w = await world(desk, vendor);
      try {
        await run(w, desk, vendor);
      } finally {
        w.d.s.sessions.retire(w.id, true);
        for (const agent of w.agents) agent.exit();
        await settle();
        await w.d.engine.stop();
      }
    })();
  }
};
const said = (vendor: Vendor): Message[] => [
  { id: 'u0', role: 'user', text: 'my name is Ana', at: 1 },
  { id: 'a0', role: 'assistant', text: 'Hello Ana', at: 2, status: 'done', vendor, model: 'm' },
] as Message[];
/** Holds the next look at `what` until the answer is called. */
const held = (w: World, what: 'settings' | 'tools'): { readonly reached: () => boolean; readonly go: () => void } => {
  let go = (): void => {};
  let reached = false;
  const wait = new Promise<void>((resolve) => void (go = resolve));
  w.during[what] = () => ((reached = true), wait);
  return { reached: () => reached, go: () => { w.during[what] = async () => {}; go(); } };
};

test('a message stopped while its agent starts reaches the next one, with all that came before', both(async (w, desk, vendor) => {
  await w.d.s.conversations.appendSaved(w.id, said(vendor));
  const tools = held(w, 'tools');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', tools.reached);
  await w.d.call('interrupt', { id: w.id });
  tools.go();
  assert.equal(await first, 'ok', `${vendor}: a stopped message is no error`);
  assert.deepEqual([w.last().status, w.agents.length, w.d.s.sessions.live(w.id)], ['stopped', 0, undefined], `${vendor}: nothing opens for nobody`);
  assert.equal(await w.send('in blue please'), 'ok');
  desk.starts.at(-1)?.log(LOADED);
  await until('the agent is asked', () => (w.asked().at(-1)?.length ?? 0) > 0);
  const [question = '', ...more] = w.asked().flat();
  assert.deepEqual([more, ['my name is Ana', 'WRITE THE REPORT', 'in blue please'].map((words) => question.split(words).length - 1)], [[], [1, 1, 1]], `${vendor}: ${question}`);
}));

test('an agent that goes on from its own session hears what was stopped before it reached it, once', both(async (w, desk, vendor) => {
  await w.d.s.conversations.appendSaved(w.id, said(vendor));
  w.d.s.conversations.edit(w.id, 'sessions', (c) => void (c.sessions = { [vendor]: '0f0f0f0f-1111-4222-8333-444444444444' }));
  const tools = held(w, 'tools');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', tools.reached);
  await w.d.call('interrupt', { id: w.id });
  tools.go();
  await first;
  await w.send('in blue please');
  desk.starts.at(-1)?.log(LOADED);
  await until('the agent is asked', () => w.asked().flat().length === 1);
  const [question = ''] = w.asked().flat();
  assert.ok(w.launcher.starts[0]?.args.some((arg) => arg.includes('0f0f0f0f')), 'it goes on');
  assert.deepEqual(['Ana', 'WRITE THE REPORT', 'in blue please'].map((words) => question.includes(words)), [false, true, true], `${vendor}: ${question}`);
  // Stopped after it was asked: it knows that one.
  await w.d.call('interrupt', { id: w.id });
  w.agents[0]?.say({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: '0f0f0f0f-1111-4222-8333-444444444444' });
  await until('the turn ends', () => w.d.s.turns.current(w.id) === undefined);
  await w.send('and short');
  await until('the agent is asked again', () => w.asked().flat().length === 2);
  assert.ok(!/REPORT|in blue/.test(w.asked().flat()[1] ?? ''), 'it is told twice');
}));

test('Stop before the server is asked for starts none, and gives nobody else’s model back', both(async (w, desk) => {
  const settings = held(w, 'settings');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', settings.reached);
  await w.d.call('interrupt', { id: w.id });
  settings.go();
  await first;
  await settled();
  assert.deepEqual([desk.starts.length, w.agents.length], [0, 0]);
}, ['local']));

test('the other model takes the server after a Stop: the stopped message ends without an error', both(async (w, desk) => {
  const second = desk.model('second');
  const tools = held(w, 'tools');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', tools.reached);
  await w.d.call('interrupt', { id: w.id });
  await desk.port.serve('other', second.id);
  tools.go();
  assert.deepEqual([await first, w.last().status, w.last().error], ['ok', 'stopped', undefined]);
}, ['local']));

test('settings that change at every look end the start with an error instead of going round for ever', both(async (w) => {
  let n = 0;
  w.during.settings = async () => void (w.settings.now = { replyStyleText: String((n += 1)) });
  assert.equal(await w.send('hello'), 'error.driverStopped');
  assert.ok(n < 20 && w.agents.length === 0, String(n));
  assert.equal(w.last().status, 'error');
}));

test('the server dies while a conversation is summed up: the next step and the waiting message still go out', async () => {
  for (const byAgent of [true, false]) {
    await both(async (w, desk) => {
      await w.send('Fix the login page');
      desk.starts[0]?.log(LOADED);
      await until('the agent is asked', () => w.asked().flat().length === 1);
      const [agent] = w.agents;
      agent?.say({ type: 'system', subtype: 'init', session_id: '0f0f0f0f-1111-4222-8333-444444444444', model: w.model, tools: [] });
      const context = contextOf(w.d.s) as Compaction;
      if (byAgent) assert.ok(context.plan(w.id, 'GO ON WITH THE FOOTER').ok);
      agent?.say({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: '0f0f0f0f-1111-4222-8333-444444444444' });
      await until('the turn ends', () => w.d.s.turns.current(w.id) === undefined);
      if (!byAgent) await w.d.call('compact_now', { id: w.id });
      assert.equal(w.d.s.conversations.get(w.id)?.compacting, true);
      await w.send('ALSO THE SIDEBAR');
      assert.equal(w.d.s.conversations.get(w.id)?.queued?.length, 1);
      desk.starts[0]?.dies();
      await until('another server starts for what waited', () => desk.starts.length === 2);
      desk.starts[1]?.log(LOADED);
      await until('the message goes out', () => w.asked()[1]?.length === 1);
      assert.ok(w.asked()[1]?.[0]?.includes('ALSO THE SIDEBAR'));
      const queued = w.d.s.conversations.get(w.id)?.queued ?? [];
      assert.deepEqual(queued.map((q) => q.text.includes('GO ON WITH THE FOOTER')), byAgent ? [true] : [], 'its own next step waits behind it');
    }, ['local'])();
  }
});

test('a start still under way when Faber closes starts no server after it', both(async (w, desk) => {
  const settings = held(w, 'settings');
  const first = w.send('WRITE THE REPORT');
  await until('the start waits', settings.reached);
  await desk.port.stop();
  settings.go();
  assert.equal(await first, 'error.localModel.stopped');
  assert.equal(desk.starts.length, 0);
}, ['local']));
