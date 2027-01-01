// A conversation on a model of this PC, from its start to its first words: the real sessions, the real local models and the real
// driver of their agent, over an engine and an agent that are only pipes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleFactory, PortName } from '../../../src/contract/ports.ts';
import { claudeDriver } from '../../../src/drivers/claude/open.ts';
import { WORDS } from '../../../src/drivers/persona.ts';
import { buildModules } from '../../../src/engine/build.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { connectStoreRoots } from '../../../src/store/permissions.ts';
import { server } from '../drivers/agy_support.ts';
import { launcherOf, NOTHING } from '../drivers/open_support.ts';
import { FakeProcess, settle } from '../drivers/replay.ts';
import { type DeskOptions, keyOf, type LocalDesk, until, withDesk } from './support/local_desk.ts';
import { quietChanges, quietWaits } from './support/quiet.ts';

connectStoreRoots({ dataRoots: () => [], profileDataRoots: () => [], externalDataRoots: () => [] });

interface Played {
  readonly desk: LocalDesk;
  readonly agents: FakeProcess[];
  readonly starts: ReturnType<typeof launcherOf>['starts'];
  /** Starts the agent of a conversation whose reply runs, on this model. */
  start(id: string, model: string): Promise<void>;
  /** A hook between the server and the agent: the tools of the session are read there. */
  between: () => Promise<void>;
  readonly services: ReturnType<typeof buildModules>['services'];
  readonly handlers: ReturnType<typeof buildModules>['handlers'];
}
const played = (options: DeskOptions, run: (played: Played) => Promise<void>) =>
  withDesk(options, async (desk) => {
    const agents: FakeProcess[] = [];
    const launcher = launcherOf(() => {
      const agent = new FakeProcess();
      agents.push(agent);
      return agent;
    });
    const nothing = async () => ({ code: 0, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false });
    const local = claudeDriver('local', {
      launcher, server, words: WORDS, programs: { run: nothing }, shorten: async () => undefined, dataRoots: () => [], dataDir: desk.dir, originalSkills: [],
      localEnvironment: (asked) => desk.port.environment(asked),
    });
    const port = (made: object) => (() => ({ port: made })) as never;
    const at = { between: async () => {} };
    const world = { ...desk.services, launcher, drivers: { local }, store: { ...desk.services.store, settings: { now: () => ({}) }, groups: { now: () => [] }, modelInstructions: { now: () => [] } } };
    const ports: Partial<Record<PortName, unknown>> = {
      sessions,
      local: port(desk.port),
      conversations: port({ get: (id: string) => ({ area: 'chat', title: '', messages: [], sessions: {}, ...desk.records.get(id) }), open: async (id: string) => ({ area: 'chat', ...desk.records.get(id) }), folder: async () => desk.dir, hold: () => () => {}, edit: () => {} }),
      approvals: port({ mode: () => 'ask' }),
      routing: port({ codexModels: () => [], vendors: () => [], whyNot: () => 'error.notConnected', fallback: ({ model }: { model: string }) => ({ vendor: 'local', model, effort: 'medium', reason: '' }) }),
      plans: port({ economy: () => false }),
      tools: port({ tuning: async () => ({}), own: async () => undefined, standing: async () => ({ all: '' }), delivery: async () => (await at.between(), NOTHING) }),
      turns: port({ busy: (id: string) => desk.working.has(id), current: desk.services.turns.current, heard: () => {} }),
      checks: port({ running: () => false }),
      helpers: port({ running: () => [] }),
      waits: port({ ...quietWaits, waitingCommand: () => null }),
      changes: port({ ...quietChanges, writers: () => {}, blocked: () => false }),
      copies: port({ guarded: () => null }),
    };
    const { services, handlers } = buildModules(world as never, ports as { readonly [N in PortName]?: ModuleFactory<N> });
    // The local models ask the real sessions which agents run on them.
    (desk.services as { sessions: unknown }).sessions = services.sessions;
    const all: Played = Object.assign(at, {
      desk, agents, starts: launcher.starts, services, handlers,
      async start(id: string, model: string): Promise<void> {
        desk.records.set(id, { id });
        desk.working.add(id);
        await services.sessions.start(id, { vendor: 'local', model, effort: 'medium', reason: '', pace: null } as never, 'turn');
      },
    });
    try {
      await run(all);
    } finally {
      for (const id of desk.records.keys()) services.sessions.retire(id, true);
      for (const agent of agents) agent.exit();
      await settle();
    }
  });
const wrote = ({ written }: FakeProcess): string => JSON.stringify(written);

test('a message to a model of this PC starts its server, and is told once the model is loaded', played({}, async ({ desk, agents, starts, start, services }) => {
  const model = desk.model('first', { context: 32_768 });
  await start('a', model.id);
  const { session, vendor } = services.sessions.live('a')!;
  session.send({ text: 'HELLO', images: [] });
  await settle();
  const key = desk.starts[0]!.env['LLAMA_API_KEY'];
  assert.deepEqual([vendor, desk.starts.length, starts.length], ['local', 1, 1]);
  assert.deepEqual([starts[0]!.env['ANTHROPIC_BASE_URL'], starts[0]!.env['ANTHROPIC_AUTH_TOKEN']], ['http://127.0.0.1:40000', key]);
  assert.ok(!wrote(agents[0]!).includes('HELLO'), 'it would ask a loading server again and again');
  desk.starts[0]!.log('0.24.428.961 I srv  server_run_i: model loaded');
  await until('the message is told', () => wrote(agents[0]!).includes('HELLO'));

  await start('a', model.id);
  assert.equal(starts.length, 1, 'the same server and the same room: the same agent');
  await desk.call('save_local_model', { model: { ...model, context: 16_384 } });
  await start('a', model.id);
  assert.deepEqual([desk.starts.length, starts.length, starts[1]!.env['ANTHROPIC_BASE_URL']], [2, 2, 'http://127.0.0.1:40001'], 'another room is another agent');
}));

test('nothing takes the model away between its server and its agent', played({}, async (all) => {
  const { desk, starts, start } = all;
  const [first, second] = [desk.model('first'), desk.model('second')];
  let went = (): void => {};
  all.between = () => new Promise<void>((resolve) => void (went = resolve));
  const starting = start('a', first.id);
  await until('the server is up', () => desk.starts.length === 1);
  await settle();
  assert.equal(await keyOf(start('b', second.id)), 'error.localModel.busy');
  assert.equal(await keyOf(Promise.resolve(desk.call('stop_local_model', {}))), 'error.localModel.busy');
  went();
  await starting;
  await settle();
  assert.deepEqual([desk.starts.length, starts.length, desk.starts[0]!.ended], [1, 1, false]);

  // A reply that ended before its agent opened keeps nothing.
  all.between = () => Promise.reject(new Error('the tools could not be read'));
  await assert.rejects(start('c', first.id), /could not be read/);
  desk.working.clear();
  all.between = async () => {};
  await start('b', second.id);
  assert.deepEqual([desk.starts.length, desk.starts[0]!.ended], [2, true]);
}));

test('a server that dies before its agent opened starts no agent', played({}, async (all) => {
  const { desk, starts, start, services } = all;
  const model = desk.model('first');
  all.between = async () => {
    desk.starts[0]!.dies();
    await until('it is seen', () => desk.port.status()?.state === 'failed');
  };
  assert.equal(await keyOf(start('a', model.id)), 'error.localModel.stopped');
  await settle();
  assert.deepEqual([starts.length, services.sessions.live('a')], [0, undefined]);
}));

test('typing starts no server: the memory waits for a message', played({}, async ({ desk, handlers, starts }) => {
  const model = desk.model('first');
  desk.records.set('a', { id: 'a' });
  const req = { area: 'chat', projectId: null, choice: { vendor: 'local', model: model.id }, conversationId: 'a' };
  await (handlers.warm as (args: unknown, call: unknown) => Promise<void>)({ req }, { outside: false, checkRevoked: () => {} });
  assert.deepEqual([desk.starts.length, starts.length], [0, 0]);
}));
