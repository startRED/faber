// A CLI changed under a session whose commands and helper agents still run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type EngineEvent, type IdleThreadRelease, sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import type { EngineNews } from '../../../src/contract/news.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { quietChanges, quietWaits } from './support/quiet.ts';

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
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: () => {} }),
      approvals: port({ mode: () => 'ask' }),
      tools: port({ tuning: async () => ({}), own: async () => undefined, standing: async () => ({ all: '' }), delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], release: () => {} }) }),
      turns: port({ busy: () => false, current: () => undefined, heard: () => {}, ...turns }),
      checks: port({ running: () => false }),
      helpers: port({ running: () => [] }),
      waits: port({ ...quietWaits, waitingCommand: () => null, ceiled: () => ceiled }),
      changes: port({ ...quietChanges, writers: () => {}, blocked: () => false }),
      copies: port({ guarded: () => null }),
    },
  );
  const start = () => services.sessions.start('x', { vendor, model: null, effort: null, reason: '' } as never, 'current' in turns ? 'turn' : 'prepare');
  await start();
  return { record, start, probes: () => probes, done, releases, pass, say: (event: EngineEvent) => sink(event), sinks, checks, services, handlers };
};

test('a changed CLI and an idle hour close no process while its command and helper agent still run', async () => {
  const at = await withSession();
  at.say({ type: 'background', update: { kind: 'start', id: 'render', command: 'hyperframes render .', stoppable: true, turnEnded: false } } as EngineEvent);
  at.say({ type: 'writers', active: ['task:render', 'task:helper'], unknown: false });
  at.services.news.say('clis', { vendors: ['claude'] });
  at.pass(3_600_000);
  assert.deepEqual(at.done, [], 'closing it would kill both');
  at.say({ type: 'background', update: { kind: 'end', id: 'render', state: 'done' } } as EngineEvent);
  at.say({ type: 'writers', active: [], unknown: false });
  at.pass(120_000);
  assert.deepEqual(at.done, ['close'], 'the replaced process leaves once its work ended');
});
