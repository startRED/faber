// What is installed from the Catalog never costs a message a second, cold process: the one made ready while the person
// typed takes it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EngineNews } from '../../../src/contract/news.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { eventBus } from '../../../src/lib/bus.ts';
import type { Conversation } from '../../../src/shared/model.ts';
import { quietChanges, quietWaits } from './support/quiet.ts';

const port = (made: object) => (() => ({ port: made })) as unknown as ModuleFactory<never>;

const opened = async (vendor: 'claude' | 'codex', identity: () => string) => {
  let starts = 0;
  const driver = { probe: async () => {}, runs: (mode: string) => mode, canFork: () => true, open: () => ((starts += 1), { close: () => {}, retire: () => {} }), retireServer: () => {}, close: async () => {} };
  const record = { id: 'x', area: 'chat', title: '', messages: [], sessions: {} } as unknown as Conversation;
  const { services } = buildModules(
    { news: eventBus<EngineNews>(() => {}), clock: { now: () => 0, steady: () => 0, after: () => () => {} }, log: () => {}, tell: () => {}, launcher: { cli: () => ({ command: 'c', prefix: [] }) }, drivers: { claude: driver, codex: driver }, store: { settings: { now: () => ({ userHooks: false }) }, groups: { now: () => [] }, modelInstructions: { now: () => [] } } } as never,
    {
      sessions,
      routing: port({ codexModels: () => [], vendors: () => [], whyNot: () => null }),
      plans: port({ economy: () => false }),
      conversations: port({ get: () => record, folder: async () => 'F:/x', hold: () => () => {}, edit: (_: string, __: string, change: (c: Conversation) => void) => change(record) }),
      approvals: port({ mode: () => 'ask' }),
      projects: port({ paused: () => false, asksToPublish: () => false }),
      tools: port({ tuning: async () => ({}), own: async () => undefined, standing: async () => ({ own: undefined, all: '' }), delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], guide: { kind: 'off' }, projectSkills: { uncovered: false }, catalogReady: true, kit: { ids: ['debug', 'design'], identity: identity() }, release: () => {} }), computer: { due: async () => false } }),
      turns: port({ busy: () => false, current: () => undefined, heard: () => {}, compacting: { betweenSteps: () => false } }),
      changes: port({ ...quietChanges, writers: () => {}, blocked: () => false }),
      copies: port({ guarded: () => null }),
      waits: port({ ...quietWaits, waitingCommand: () => null, ceiled: () => false }),
      helpers: port({ running: () => [] }),
      checks: port({ running: () => false }),
    },
  );
  const start = (mode: 'turn' | 'prepare') => services.sessions.start('x', { vendor, model: null, effort: null, reason: '' } as never, mode);
  return { start, starts: () => starts };
};

test('a message takes the process that was made ready with the installed skills, unless they changed', async () => {
  // Codex's threads share one server process: only Claude Code pays a process for each start.
  for (const vendor of ['claude'] as const) {
    for (const [now, processes] of [['same', 1], ['changed', 2]] as const) {
      let identity = 'same';
      const at = await opened(vendor, () => identity);
      await at.start('prepare');
      assert.equal(at.starts(), 1, 'installed items never keep a process from being made ready');
      identity = now;
      await at.start('turn');
      assert.equal(at.starts(), processes, `${vendor}: ${now}`);
    }
  }
});
