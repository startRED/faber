// The copies as the running engine has them: what the goals, the projects and the chosen drive give them. Git is a script.
import assert from 'node:assert/strict';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ModuleFactory, Services } from '../../../src/contract/ports.ts';
import { copies } from '../../../src/engine/copies.ts';
import { given } from '../../../src/engine/copies/needs.ts';
import type { ProjectsPlus } from '../../../src/engine/projects.ts';
import type { Message } from '../../../src/shared/model.ts';
import { type Repo, repository } from '../projects/repo.ts';
import { type ProjectsBench, projectsBench } from './support/projects.ts';

const CRASHED = 'a'.repeat(40);
const LOCK = '{"lockfileVersion": 3}\n';

interface Bench extends ProjectsBench {
  readonly git: Repo;
  readonly goal: { runs: boolean; at: string | undefined };
  readonly project: string;
  /** A conversation of the project whose first message was just sent. */
  sent(): string;
}
async function bench(options: Parameters<typeof projectsBench>[0] = {}): Promise<Bench> {
  const goal: Bench['goal'] = { runs: false, at: undefined };
  const git = repository('');
  const b = await projectsBench({
    ...options,
    around: {
      git: {
        ...git, missing: () => false, refresh: () => {},
        execute: async (asked: { readonly args: readonly string[] }, ...more: never[]) =>
          asked.args.at(-1) === `${CRASHED}^{commit}` ? { success: true, stdout: Buffer.from(`${CRASHED}\n`) } : (git.execute as (...all: unknown[]) => unknown)(asked, ...more),
      } as unknown as Services['git'],
    },
    more: { copies, goals: (() => ({ port: { startAt: () => goal.at, goalRunning: () => goal.runs } })) as unknown as ModuleFactory<'goals'> },
  });
  git.root = realpathSync.native(b.folder('repo', { 'package.json': '{}\n', 'package-lock.json': LOCK, 'node_modules/left-pad/index.js': 'module.exports = 1;\n' }));
  await b.engine.start();
  const { id: project } = await b.projects.openFolder(git.root);
  return {
    ...b, git, goal, project,
    sent() {
      const messages: Message[] = [{ id: 'asked', role: 'user', text: 'Fix it', at: 1 }, { id: 'reply', role: 'assistant', text: '', at: 1, status: 'streaming' }];
      return b.s.conversations.create({ area: 'project', projectId: project, title: 'Fix the login page', messages }).id;
    },
  };
}

test('a new copy starts at the commit its goal says and from the build folders of its project', async () => {
  const b = await bench();
  b.goal.at = CRASHED;
  const id = b.sent();
  // What git checks out there.
  b.git.onAdd = () => {
    for (const [name, text] of [['package.json', '{}\n'], ['package-lock.json', LOCK]] as const) writeFileSync(join(b.data, 'copies', id, name), text);
  };
  const copy = await b.s.copies.ready(id, 'reply');
  assert.ok(copy);
  assert.ok(b.git.said().find((line) => line.startsWith('worktree add'))?.endsWith(` ${CRASHED}`), b.git.said().join('\n'));
  const { seeds } = b.projects as ProjectsPlus;
  assert.equal(seeds.seeding(copy.path), true);
  await seeds.idle();
  assert.equal(seeds.seeding(copy.path), false);
  assert.ok(existsSync(join(copy.path, 'node_modules/left-pad/index.js')));
});

test('the sweep of the copies hears of a goal at work, whichever was built first', async () => {
  const b = await bench();
  const { goalRunning } = given(b.s);
  assert.equal(goalRunning?.(), false);
  b.goal.runs = true;
  assert.equal(goalRunning?.(), true);
});
