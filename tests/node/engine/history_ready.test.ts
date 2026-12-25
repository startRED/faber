// The history of changes opens while the person types in a project, so the first message does not wait for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleFactory } from '../../../src/contract/ports.ts';
import { changesWith } from '../../../src/engine/changes.ts';
import { type OpenHistory, openHistory } from '../../../src/engine/rewind/history.ts';
import { Listing, newFolder } from '../projects/rewind/support.ts';
import { openDesk, settled, until } from './support/desk.ts';
import { both } from './support/start_world.ts';

test('typing in a project opens the history of changes, and typing in a chat does not', both(async (w) => {
  let opened = 0;
  Object.assign(w.d.s.changes, { ready: () => void (opened += 1) });
  await w.d.call('warm', { req: { area: 'chat', choice: { vendor: 'claude' } } } as never);
  assert.equal(opened, 0);
  await w.d.call('warm', { req: { area: 'project', projectId: 'p', choice: { vendor: 'claude' } } } as never);
  assert.equal(opened, 1);
}, ['claude']));

test('the history opened ahead is the one the first message uses', async () => {
  const git = new Listing();
  let opens = 0;
  const open: OpenHistory = (options) => ((opens += 1), openHistory(options));
  const changes: ModuleFactory<'changes'> = (s) => changesWith(open)(Object.create(s, { git: { value: { ...git.executor, missing: () => false } } }));
  const desk = await openDesk({ folder: newFolder('ready'), replaced: { changes } });
  (desk.s.changes as unknown as { ready(): void }).ready();
  await until(() => opens === 1);
  const { id } = await desk.working('project');
  await settled();
  await until(() => desk.s.conversations.get(id)?.messages.some((m) => m.rewind));
  assert.equal(opens, 1);
  await desk.engine.stop();
});
