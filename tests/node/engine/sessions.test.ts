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
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: () => {} }),
      approvals: port({ mode: () => 'ask' }),
      tools: port({ tuning: async () => ({}), delivery: async () => ({ release: () => {} }) }),
      turns: port({ busy: () => false, current: () => undefined, heard: () => {} }),
      checks: port({ running: () => false }),
      helpers: port({ running: () => [] }),
      waits: port({ waitingCommand: () => null }),
      changes: port({ writers: () => {} }),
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
