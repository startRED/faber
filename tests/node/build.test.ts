import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandList, specOf } from '../../src/contract/info.ts';
import type { CommandsOf, ModuleName } from '../../src/contract/commands.ts';
import { buildModules } from '../../src/engine/build.ts';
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
