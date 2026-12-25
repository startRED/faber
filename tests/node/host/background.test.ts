// The commands a CLI left running, through the engine's own sessions and the rules of who may stop one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type EngineEvent, type Session, sessionFrom, type SessionOpen } from '../../../src/contract/driver.ts';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { reading } from '../../../src/engine/siblings/reading.ts';
import { sessions } from '../../../src/engine/sessions.ts';
import { accessOf, accessParts, loadedFirst } from '../../../src/host/access.ts';
import { agentCommands } from '../../../src/host/agent_commands.ts';
import { askBook } from '../../../src/host/asks.ts';
import { dispatcher } from '../../../src/host/dispatch.ts';
import { Fail } from '../../../src/shared/failure.ts';
import type { BackgroundList, PermissionMode } from '../../../src/shared/model.ts';
import { openDesk, until } from '../engine/support/desk.ts';
import { temporaryFolder } from '../temp.ts';

/** Two agents at work, each with a command that runs, and the table, dispatcher and rules of the app over them. */
const office = async (level: PermissionMode) => {
  const said: SessionOpen['sink'][] = [];
  const stopped: string[] = [];
  const open = ({ sink }: SessionOpen): Session => {
    const at = said.push(sink) - 1;
    return sessionFrom((command) => {
      if (command.kind !== 'stopBackground') return;
      stopped.push(`${at}:${command.id}`);
      command.ack.send('delivered');
    });
  };
  const driver = { probe: async () => {}, runs: (mode: string) => mode, canFork: () => false, open, close: async () => {} };
  const tools = (() => ({
    port: {
      busy: () => false, working: () => false, tuning: async () => ({}), own: async () => undefined, standing: async () => ({ all: '' }), servers: () => {},
      delivery: async () => ({ servers: [], own: { servers: [] }, disabledServers: [], guide: { kind: 'off' }, release: () => {} }),
    },
  })) as unknown as ModuleFactory<'tools'>;
  const desk = await openDesk({ folder: temporaryFolder('background'), settings: { permissions: level }, replaced: { sessions, tools }, world: { drivers: { claude: driver } } as never });
  const { s, engine } = desk;
  const asks = askBook(() => 0, () => 'ask');
  const run = loadedFirst(s, dispatcher({ handlers: engine.handlers, asks, access: accessOf(s, accessParts(s, engine.handlers)), announce: () => {}, crashed: (name, e) => assert.fail(`${name}: ${String(e)}`) }));
  const commands = agentCommands(run);
  const agent = async (): Promise<string> => {
    const before = said.length;
    const { id } = await desk.working('project');
    await until(() => said.length > before);
    said.at(-1)?.({ type: 'background', update: { kind: 'start', id: `native ${said.length}`, command: 'npm run dev', stoppable: true, turnEnded: false } } as EngineEvent);
    return id;
  };
  const [mine, theirs] = [await agent(), await agent()];
  const list = async (): Promise<BackgroundList> => (await run({ kind: 'screen' }, 'background_commands', {})) as BackgroundList;
  return {
    desk, asks, stopped, mine, theirs, list, run,
    hears: (at: number, event: EngineEvent): void => said[at]?.(event),
    says: (at: number, update: object): void => said[at]?.({ type: 'background', update } as EngineEvent),
    idOf: async (conversation: string) => (await list()).items.find((item) => item.conversationId === conversation)?.id,
    stops: (id: string | undefined) => commands.run(mine, 'stop_background', { id }, { readOnly: false, project: true }).then(() => 'stopped', (e: unknown) => (e instanceof Fail ? e.key : String(e))),
  };
};

test('an agent in Full access stops its own command with no card, and one of another agent only when the person says so', async () => {
  const o = await office('dontAsk');
  assert.equal(await o.stops(await o.idOf(o.mine)), 'stopped');
  assert.deepEqual([o.stopped, o.asks.pending()], [['0:native 1'], []]);
  assert.equal(await o.stops(await o.idOf(o.theirs)), 'error.reach.ask');
  assert.deepEqual([o.stopped.length, o.asks.pending().length], [1, 1]);
});

test('an agent reads what its own command printed and how it ended, and what still runs', async () => {
  const o = await office('dontAsk');
  const results = (runningOnly: boolean): Promise<string> => reading(o.desk.s).commandResults(o.mine, { type: 'commandResults', id: null, tool: null, limit: 10, runningOnly });
  assert.match(await results(true), /npm run dev/);
  assert.doesNotMatch(await results(false), /npm run dev/);
  o.says(0, { kind: 'output', id: 'native 1', text: 'ready on 5173', capture: 'delta', sourceTruncated: false });
  o.says(0, { kind: 'end', id: 'native 1', state: 'failed' });
  assert.match(await results(false), /npm run dev[^]*failed|failed[^]*npm run dev/);
  assert.doesNotMatch(await results(true), /npm run dev/);
  assert.equal((await o.list()).items.length, 2, 'the row stands until the reply ends');
  o.hears(0, { type: 'done', ok: true, reason: '', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0, incomplete: false });
  assert.deepEqual((await o.list()).items.map((item) => item.conversationId), [o.theirs]);
  assert.match(await results(false), /failed/, 'its result stays');
  // The same as a command, asked by the agent itself and by one that did not start it.
  const read = (conversation: string, args: object) => o.run({ kind: 'agent', conversation }, 'conversation_command_results', args);
  const { id, scope, items } = (await read(o.mine, {})) as { id: string; scope: string; items: { label: string; state: string }[] };
  assert.deepEqual([id, scope, items.map(({ label, state }) => [label, state])], [o.mine, 'recentInThisFaberRun', [['npm run dev', 'failed']]]);
  await assert.rejects(read(o.theirs, { id: o.mine }), { key: 'error.session.refused' });
});

test('below Full access its own command asks the person too', async () => {
  const o = await office('ask');
  assert.equal(await o.stops(await o.idOf(o.mine)), 'error.reach.ask');
  assert.deepEqual(o.stopped, []);
});
