// The one step up after a first message starts a new process: it waits only for work that process would never hear the end of.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { busyOf } from '../../../src/engine/auto/held.ts';
import { temporaryFolder } from '../temp.ts';
import { openDesk } from './support/desk.ts';

const root = temporaryFolder('step-up');

test('servers left on never hold a step up, and a build or a helper agent does', async () => {
  const d = await openDesk({ folder: join(root, 'one') });
  const { id } = await d.working('project');
  const busy = busyOf(d.s);
  const left = (commands: readonly string[], agents = 0): void =>
    void d.around.work.set(id, { commands: commands.length, agents, label: commands[0] ?? '', since: d.clock.now(), running: commands.map((command) => ({ command, started: d.clock.now() })) } as never);
  assert.equal(busy.toLose(id), false);
  left(['npm run dev', 'vite']);
  assert.equal(busy.toLose(id), false, 'two servers');
  left(['npm run dev', 'cargo build']);
  assert.equal(busy.toLose(id), true, 'a build beside a server');
  left([], 1);
  assert.equal(busy.toLose(id), true, 'a helper agent');
});
