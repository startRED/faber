// The whole host of a run, with no CLI on the PATH: what reads leave alone, who sees a request, and how it ends.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { COMMANDS } from '../../../src/contract/commands.ts';
import { specOf } from '../../../src/contract/info.ts';
import { startHost, toShell } from '../../../src/host/run.ts';
import { folder } from '../leaves/support/chosen.ts';

test('Keep Going sends the halt reason to the tray', () => {
  const sent: unknown[] = [];
  const event = { type: 'halted', conversationId: 'c', title: 'Task', why: 'reason.keepGoing.limit', vendor: null } as const;
  toShell(async (name, args) => { sent.push([name, args]); return undefined as never; }, event);
  assert.deepEqual(sent, [['halted', event]]);
});

const start = async () => {
  const { root } = folder('runninghost');
  const data = join(root, 'New');
  mkdirSync(join(root, 'home'));
  // No CLI of this PC is found or started, and nothing of the person's is read.
  Object.assign(process.env, { PATH: '', USERPROFILE: join(root, 'home'), APPDATA: join(root, 'home'), HOME: join(root, 'home'), LOCALAPPDATA: join(root, 'home') });
  const host = await startHost({ dataDir: data, test: false, version: '0.0.0', commit: 'c', installedDataDir: null }, { claude: { definitions: () => [], shorten: async () => undefined } }, { shell: (async () => false) as never, tell: () => {}, show: () => {} });
  return { host, data };
};
const person = { kind: 'person' } as const;
const screen = { kind: 'screen' } as const;

test('reading the quota and the projects never opens a conversation record', async (t) => {
  const { host, data } = await start();
  const record = join(data, 'conversations', 'invalid.json');
  mkdirSync(join(data, 'conversations'), { recursive: true });
  writeFileSync(record, 'incomplete conversation');
  const touched: string[] = [];
  for (const name of ['open', 'readFile', 'stat', 'lstat', 'copyFile'] as const) {
    const real = fs[name] as (...args: unknown[]) => unknown;
    t.mock.method(fs, name, ((path: unknown, ...rest: unknown[]) => {
      if (String(path).endsWith('invalid.json')) touched.push(name);
      return real(path, ...rest);
    }) as never);
  }
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await host.dispatch(person, 'quota', {});
  await host.dispatch(person, 'projects', {});
  assert.deepEqual(touched, []);
  // The control: opening it is seen here.
  await host.dispatch(person, 'conversation', { id: 'invalid' }).catch(() => {});
  assert.ok(touched.length > 0);
  await host.stop();
});

test('the screen reads the exact request that waits, and another agent reads none of it', async () => {
  const { host } = await start();
  await assert.rejects(async () => host.dispatch({ kind: 'agent', conversation: 'one' }, 'remove_project', { id: 'target' }), { key: 'error.reach.ask' });
  const pending = (await host.dispatch(screen, 'asks', {})) as { command: string; args: unknown }[];
  assert.deepEqual(pending.map(({ command, args }) => [command, args]), [['remove_project', { id: 'target' }]]);
  assert.deepEqual(await host.dispatch({ kind: 'agent', conversation: 'other' }, 'asks', {}), []);
  await host.stop();
});

test('quitting takes the crash marker away at once, before anything slow closes', async () => {
  const { host, data } = await start();
  const marker = join(data, 'running.marker');
  assert.ok(existsSync(marker));
  const stopped = host.stop();
  assert.equal(existsSync(marker), false);
  await stopped;
});

test('every command the screen calls is in the table', () => {
  const source = readFileSync(new URL('../../../ui/api.ts', import.meta.url), 'utf8');
  const called = [...new Set([...source.matchAll(/invoke(?:<[^()]*>)?\('([a-z_0-9]+)'/g)].map(([, name]) => name!))];
  assert.ok(called.length > 100, `the scan found only ${called.length}`);
  assert.deepEqual(called.filter((name) => !specOf(name)), []);
});

test('every declared command has somebody who answers it', async () => {
  const { host } = await start();
  // The test hooks are there only in a run of the tests.
  const missing = Object.keys(COMMANDS).filter((name) => !specOf(name)?.testOnly && !(name in host.engine.handlers));
  await host.stop();
  assert.deepEqual(missing, []);
});
