import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandList, specOf } from '../../src/contract/info.ts';
import type { CommandsOf, ModuleName } from '../../src/contract/commands.ts';
import type { CallEvent } from '../../src/contract/driver.ts';
import { type Engine, buildModules } from '../../src/engine/build.ts';
import { testClock } from '../../src/lib/clock.ts';
import { Fail } from '../../src/shared/failure.ts';
import { readdirSync } from 'node:fs';

test('a port that is not written yet is named when something is asked of it', () => {
  const { services } = buildModules({}, {});
  assert.throws(() => services.turns.current('c'), { key: 'error.host.notPorted', detail: 'turns.current' });
});

test('a module sees the others once all are built, whatever the order', async () => {
  const engine = buildModules({}, {
    conversations: (services) => ({ port: { state: (id: string) => (services.turns.busy(id) ? 'working' : null) } as never }),
    turns: () => ({ port: { busy: (id: string) => id === 'a' } as never }),
  });
  assert.equal(engine.services.conversations.state('a'), 'working');
  assert.equal(engine.services.conversations.state('b'), null);
});

test('two modules may not answer the same tool', () => {
  const tools = { quota: () => {} };
  assert.throws(() => buildModules({}, { plans: () => ({ port: {} as never, tools }), routing: () => ({ port: {} as never, tools }) }), /the tool quota/);
});

const TURN = { conversation: 'c', reply: 'r', sid: 1 };
/** Asks the built engine's own door, and gives everything the agent was answered. */
const asked = async (engine: Engine, call: Pick<CallEvent, 'type' | 'tool'>): Promise<unknown[][]> => {
  const said: unknown[][] = [];
  await engine.services.answer(TURN, { id: '1', input: {}, ...call }, (...words) => void said.push(words));
  return said;
};

test('an agent\'s call reaches the module that answers it, by the tool\'s own name when it has one', async () => {
  const engine = buildModules({}, {
    plans: () => ({ port: {} as never, tools: { plan_step: (turn, call, answer) => answer(true, `${turn.reply} ${call.id}`) } }),
    tools: () => ({ port: {} as never, calls: { toolboxCall: (_turn, call, answer) => answer(true, `the rest: ${call.tool}`), mapCall: (_turn, _call, answer) => answer(true, 'map', ['p']) } }),
  });
  assert.deepEqual(await asked(engine, { type: 'progressCall', tool: 'plan_step' }), [[true, 'r 1']]);
  assert.deepEqual(await asked(engine, { type: 'toolboxCall', tool: 'find' }), [[true, 'the rest: find']]);
  assert.deepEqual(await asked(engine, { type: 'mapCall' }), [[true, 'map', ['p']]]);
});

test('a call nobody answers is refused, also one named like a part of every object', async () => {
  const refused = [[false, 'This tool is not available in this version of Faber.']];
  const engine = buildModules({}, {});
  assert.deepEqual(await asked(engine, { type: 'reviewCall' }), refused);
  assert.deepEqual(await asked(engine, { type: 'progressCall', tool: 'constructor' }), refused);
});

test('a call is answered once, and one that breaks is refused and logged without hurting the engine', async () => {
  const lines: string[] = [];
  const engine = buildModules({ log: (line) => void lines.push(line) }, {
    plans: () => ({
      port: {} as never,
      calls: {
        verifyCall: async (_turn, _call, answer) => {
          answer(true, 'done');
          answer(true, 'again');
          throw new Error('late');
        },
        mapCall: async () => {
          throw new Error('broken');
        },
        faberCall: () => {
          throw new Fail('error.goal.missing');
        },
      },
    }),
  });
  assert.deepEqual(await asked(engine, { type: 'verifyCall' }), [[true, 'done']]);
  assert.deepEqual(await asked(engine, { type: 'mapCall' }), [[false, 'This tool failed inside Faber.']]);
  assert.deepEqual(await asked(engine, { type: 'faberCall' }), [[false, 'error.goal.missing']]);
  assert.equal(lines.length, 2);
  assert.ok(lines[1]?.includes('broken'));
});

test('modules stop in the opposite order, and one that fails does not keep the rest from stopping', async () => {
  const order: string[] = [];
  const engine = buildModules({}, {
    conversations: () => ({ port: {} as never, stop: async () => void order.push('conversations') }),
    turns: () => ({
      port: {} as never,
      stop: async () => {
        order.push('turns');
        throw new Error('no');
      },
    }),
  });
  await assert.rejects(engine.stop(), /no/);
  assert.deepEqual(order, ['turns', 'conversations']);
});

test('a module that never stops is left behind and named, and the last saves still run well before the desktop ends the engine', async () => {
  const clock = testClock();
  const lines: string[] = [];
  const order: string[] = [];
  const never = new Promise<never>(() => {});
  const late = Promise.withResolvers<void>();
  const engine = buildModules({ clock, log: (line) => void lines.push(line) }, {
    conversations: () => ({ port: {} as never, stop: async () => void order.push('stopped'), last: async () => void order.push('saved') }),
    sessions: () => ({ port: {} as never, stop: () => never }),
    turns: () => ({ port: {} as never, stop: () => late.promise }),
    goals: () => ({ port: {} as never, last: () => never }),
  });
  const stopped = engine.stop().then(() => void order.push('closed'));
  const pass = async (ms: number): Promise<void> => {
    clock.tick(ms);
    await new Promise(setImmediate);
  };
  await pass(15_000);
  assert.deepEqual(order, ['stopped'], 'one that is only slow gets its time');
  await pass(5_000);
  assert.deepEqual(order, ['stopped', 'saved']);
  await pass(10_000);
  await stopped;
  assert.ok(clock.now() <= 30_000);
  assert.deepEqual(lines.map((line) => line.split(' ')[0]).sort(), ['goals', 'sessions', 'turns']);
  late.reject(new Error('too late to matter'));
  await new Promise(setImmediate);
});

test('every command names a module that has a file in src/engine', () => {
  const files = readdirSync(new URL('../../src/engine/', import.meta.url));
  const missing = commandList().map((c) => specOf(c.name)?.module).filter((m) => m !== undefined && !files.includes(`${m}.ts`));
  assert.deepEqual([...new Set(missing)], []);
});

test('the compiler knows the commands of each module', () => {
  // Types only: these lines stop compiling when a module's name is read as any text, and handlers go unchecked with it.
  const open: 'open' extends CommandsOf<'conversations'> ? true : never = true;
  const other: 'open' extends CommandsOf<'turns'> ? never : true = true;
  const known: string extends ModuleName ? never : true = true;
  assert.ok(open && other && known);
});
