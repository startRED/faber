import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { freshSecret } from '../../../src/channel/secret.ts';
import { type Backend, serveChannel } from '../../../src/channel/server.ts';
import { commandList } from '../../../src/contract/info.ts';
import { systemClock } from '../../../src/lib/clock.ts';
import { temporaryFolder } from '../temp.ts';
import { faber, once, refuse, windows } from './support.ts';

test('open asks the window to show the conversation, and says when there is no window', windows, async () => {
  const opened = await once({ show_conversation: () => null }, ['open', 'c1']);
  assert.deepEqual([opened.code, opened.calls], [0, [['show_conversation', { id: 'c1' }]]]);
  const without = await once({ show_conversation: refuse('error.host.noWindow') }, ['open', 'c1']);
  assert.deepEqual([without.code, without.lines[0].error], [1, 'error.host.noWindow']);
});

test('watch asks to be told of states alone, then reads the conversations it was asked for', windows, async () => {
  const data = temporaryFolder('cli-watch');
  const secret = freshSecret();
  const subscribed: boolean[] = [];
  const calls: [string, unknown][] = [];
  let read!: () => void;
  const asked = new Promise<void>((done) => void (read = done));
  const backend: Backend = {
    version: '1',
    commands: () => [] as never,
    startsTurn: () => false,
    async dispatch(_who, command, args) {
      calls.push([command, args]);
      read();
      return [];
    },
    subscribe(_heard, stateOnly) {
      subscribed.push(stateOnly);
      return () => {};
    },
    missed: () => {},
    watchRunning: () => () => {},
  };
  const serving = await serveChannel(data, { backend, secret, clock: systemClock, log: () => {} });
  const watching = faber(data, ['watch', '--project', 'example']);
  await asked;
  serving.close();
  assert.equal((await watching).code, 3);
  assert.deepEqual(subscribed, [true]);
  assert.deepEqual(calls, [['conversations', { archived: false, projectId: 'example' }]]);
});

test('every command that reads freely is named on the command line’s page of the product', () => {
  const page = readFileSync(new URL('../../../docs/product/cli.md', import.meta.url), 'utf8');
  const free = commandList().filter((command) => command.kind === 'read' && command.reach === 'free');
  assert.ok(free.length > 20);
  for (const { name } of free) assert.ok(page.includes(`\`${name}\``), `the page leaves ${name} out`);
});
