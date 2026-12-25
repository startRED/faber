// A project whose folder is past 260 characters, where Git for Windows cannot start. Ported from
// `engine/tests/project_paths.rs`; git is a script.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { type CopyPort, copiesWith } from '../../../src/engine/copies.ts';
import type { Copies } from '../../../src/contract/ports.ts';
import { Fail } from '../../../src/shared/failure.ts';
import { repository } from '../projects/repo.ts';
import { temporaryFolder } from '../temp.ts';
import { conversation, world } from './git_support.ts';

const base = realpathSync.native(temporaryFolder('long'));

test('a project past 260 characters gets a copy, git starting in the nearest short folder, and never uses an outer repository for one of its own', { skip: process.platform !== 'win32' }, async () => {
  const [data, outer] = [join(base, 'data'), join(base, 'outer')];
  const root = join(outer, 'a'.repeat(90), 'b'.repeat(90), 'c'.repeat(90), "Meu Projeto (final) d'água ação");
  for (const folder of [data, root]) mkdirSync(folder, { recursive: true });
  assert.ok(root.length > 260);
  const git = repository(outer);
  const w = world(data, git);
  w.projects.set('p', { id: 'p', name: 'Project', path: root, separateCopies: true });
  const { port } = copiesWith(() => ({}))(w.services);
  const own = port as Copies as CopyPort;
  const started: number[] = [];
  const { execute } = w.services.git;
  Object.assign(w.services.git, { execute: (invocation: { args: readonly string[]; cwd: string }) => (started.push(invocation.cwd.length),
    // The repository keeps the folder.
    invocation.args.includes('--show-prefix') ? Promise.resolve({ success: true, stdout: Buffer.from(`${outer}\n${relative(outer, invocation.cwd).replaceAll('\\', '/')}/\n`) }) : invocation.args.includes('ls-tree') ? Promise.resolve({ success: true, stdout: Buffer.from(`${invocation.args.at(-1)}\n`) }) : execute(invocation as never)) });
  conversation(w, 'one');
  const copy = await own.ready('one', 'one-a');
  assert.equal(copy?.sub, root.slice(outer.length + 1).replaceAll('\\', '/'), 'the agent works in the same folder inside its copy');
  assert.ok(started.length > 0 && started.every((length) => length < 260), String(Math.max(...started)));
  mkdirSync(join(root, '.git'));
  conversation(w, 'two');
  await assert.rejects(own.ready('two', 'two-a'), (e) => e instanceof Fail && e.key === 'error.copy.failed');
});
