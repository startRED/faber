// The copies as the running engine has them: what the goals, the projects and the chosen drive give them. Git is a script.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { ModuleFactory, Services } from '../../../src/contract/ports.ts';
import { copies } from '../../../src/engine/copies.ts';
import { given } from '../../../src/engine/copies/needs.ts';
import type { ProjectsPlus } from '../../../src/engine/projects.ts';
import type { Message, Plan } from '../../../src/shared/model.ts';
import { type Repo, repository } from '../projects/repo.ts';
import { type ProjectsBench, projectsBench, refusal } from './support/projects.ts';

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
    more: { copies, goals: (() => ({ port: { startAt: () => goal.at, goalRunning: () => goal.runs } })) as unknown as ModuleFactory<'goals'>, ...options?.more },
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

test('the first copy waits for Git before choosing the project folder', async () => {
  const b = await bench();
  const id = b.sent();
  const lookup = Promise.withResolvers<void>();
  let waiting = false;
  b.s.git.missing = () => undefined;
  b.s.git.refresh = () => {
    waiting = true;
    return lookup.promise;
  };
  const copy = b.s.copies.ready(id, 'reply');
  assert.ok(waiting);
  b.s.git.missing = () => true;
  lookup.resolve();
  assert.equal(await copy, null);
  assert.equal(b.s.conversations.get(id)?.copy, undefined);
});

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

test('a copy nobody uses gives up its build folders, and the step it does knows its branch', async () => {
  const b = await bench({ more: { tools: (() => ({ port: { busy: () => false } })) as unknown as ModuleFactory<'tools'>, checks: (() => ({ port: { verifier: null } })) as unknown as ModuleFactory<'checks'> } });
  // A conversation of the year 1970 has no time.
  b.clock.tick(1);
  const lead = b.s.conversations.create({ area: 'project', projectId: b.project, title: 'Lead' }).id;
  const id = b.s.conversations.create({ area: 'project', projectId: b.project, title: 'Step', startedBy: lead, messages: [{ id: 'asked', role: 'user', text: 'Fix it', at: 1 }, { id: 'reply', role: 'assistant', text: '', at: 1, status: 'streaming' }] }).id;
  b.s.conversations.edit(lead, 'plans', (c) => void (c.plan = { steps: [{ id: 's1', text: 'Step', state: 'active', worker: { conversation: id } }] } as unknown as Plan));
  const copy = await b.s.copies.ready(id, 'reply');
  assert.ok(copy);
  assert.equal(b.s.conversations.get(lead)?.plan?.steps[0]?.worker?.branch, copy.branch);
  await (b.projects as ProjectsPlus).seeds.idle();
  mkdirSync(join(copy.path, 'target'), { recursive: true });
  b.s.conversations.message(id, 'reply', (m) => void (m.status = 'done'));
  Object.assign(b.git, { held: false, ignored: true });
  // Eight days without a word: longer than any stopped copy keeps them.
  b.clock.tick(8 * 24 * 3_600_000);
  b.s.copies.sweep();
  for (const end = Date.now() + 5_000; existsSync(join(copy.path, 'target')) && Date.now() < end; ) await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual([existsSync(join(copy.path, 'target')), existsSync(copy.path)], [false, true], b.logged.join('\n'));
});

/** A drive of the test's own with the folder the person chose. It may stand in no repository, so not under the checkout. */
function drive(): { readonly chosen: string; readonly root: string } {
  const outside = process.platform !== 'win32' ? homedir() : existsSync('F:/wt/ts-tmp') ? 'F:\\wt\\ts-tmp' : tmpdir();
  const chosen = realpathSync.native(mkdtempSync(join(outside, '.faber-drive-')));
  after(() => rmSync(chosen, { recursive: true, force: true, maxRetries: 5 }));
  return { chosen, root: join(chosen, 'Faber-storage') };
}
/** The engine of a person who chose that drive in an earlier run. */
const onDrive = ({ chosen, root }: ReturnType<typeof drive>): Promise<Bench> =>
  bench({
    test: false,
    seed(data, base) {
      mkdirSync(root);
      writeFileSync(join(root, '.faber-owner'), data);
      writeFileSync(join(base, 'Faber-storage.json'), JSON.stringify({ folder: chosen, roots: [root] }));
    },
  });

test('new copies go to the drive the person chose, and a deleted conversation takes its copy from there', async () => {
  const at = drive();
  const b = await onDrive(at);
  const id = b.sent();
  const copy = await b.s.copies.ready(id, 'reply');
  assert.equal(copy?.path, join(at.root, 'copies', id));
  assert.equal(existsSync(join(b.data, 'copies', id)), false);
  b.git.held = true;
  b.s.conversations.message(id, 'reply', (m) => void (m.status = 'done'));
  await b.s.conversations.remove(id);
  for (const end = Date.now() + 5_000; existsSync(copy.path) && Date.now() < end; ) await new Promise((done) => setTimeout(done, 5));
  assert.equal(existsSync(copy.path), false);
});

test('while the chosen drive is away, a conversation with a copy there gets no second one and says why', async () => {
  const at = drive();
  const b = await onDrive(at);
  const id = b.sent();
  const copy = await b.s.copies.ready(id, 'reply');
  const adds = (): number => b.git.said().filter((line) => line.startsWith('worktree add')).length;
  assert.equal(adds(), 1);
  await (b.projects as ProjectsPlus).seeds.idle();
  renameSync(at.root, `${at.root}-away`);
  assert.equal(await refusal(b.s.copies.ready(id, 'reply')), 'error.storage.unreachable');
  assert.deepEqual([adds(), existsSync(copy?.path ?? ''), existsSync(join(b.data, 'copies', id))], [1, false, false]);
  assert.equal(b.s.conversations.get(id)?.copy?.path, copy?.path);
  renameSync(`${at.root}-away`, at.root);
  assert.equal((await b.s.copies.ready(id, 'reply'))?.path, copy?.path);
});
