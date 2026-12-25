// A PC with no git: a project turn runs where the project is and the screen is told why. Ported from
// `engine/tests/project_git.rs`; finding a git installed meanwhile is in `quota_watch.test.ts`.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { app } from '../../../src/engine/app.ts';
import { type CopyPort, copiesWith } from '../../../src/engine/copies.ts';
import type { Copies } from '../../../src/contract/ports.ts';
import { newLedger } from '../../../src/store/ledger.ts';
import { repository } from '../projects/repo.ts';
import { temporaryFolder } from '../temp.ts';
import { conversation, world } from './git_support.ts';
import { openDesk } from './support/desk.ts';

const base = realpathSync.native(temporaryFolder('git-missing'));

test('with no git a project turn starts in the project folder itself, with no copy and no error, and stays there once git is found', async () => {
  const [data, root] = [join(base, 'data'), join(base, 'project')];
  for (const folder of [data, root]) mkdirSync(folder, { recursive: true });
  const git = repository(root);
  const w = world(data, git);
  w.projects.set('p', { id: 'p', name: 'Project', path: root, separateCopies: true });
  const { port } = copiesWith(() => ({}))(w.services);
  const own = port as Copies as CopyPort;
  w.state.gitMissing = true;
  const record = conversation(w, 'one');
  assert.equal(await own.ready('one', 'one-a'), null);
  assert.deepEqual([record.copy, git.said()], [undefined, []]);
  w.state.gitMissing = false;
  record.messages.push({ id: 'q2', role: 'user', text: 'more', at: 2 }, { id: 'r2', role: 'assistant', text: '', at: 2, status: 'streaming' });
  record.messages.push({ id: 'q3', role: 'user', text: 'more', at: 3 }, { id: 'r3', role: 'assistant', text: '', at: 3, status: 'streaming' });
  delete record.projectStartPending;
  assert.equal(await own.ready('one', 'r3'), null);
  assert.equal(record.copy, undefined);
});

test('the screen is told that git is missing for as long as it is', async () => {
  let missing = true;
  const d = await openDesk({ folder: join(base, 'desk'), world: { git: { missing: () => missing } } as never });
  Object.assign(d.s.store, { ledger: { now: newLedger }, localModels: { now: () => ({ models: [] }) } });
  const read = app(d.s).handlers?.app_control_state;
  assert.ok(read);
  const reason = async () => ((await read({ by: null } as never, { outside: false, checkRevoked: () => {} })) as { gitReason?: string }).gitReason;
  assert.equal(await reason(), 'reason.git_missing');
  missing = false;
  assert.equal(await reason(), undefined);
});
