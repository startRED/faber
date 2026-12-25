// Quota about to expire pays one read of a quiet watched project, once for each window, and never credits.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { ModuleFactory, Services, SideQuestion } from '../../../src/contract/ports.ts';
import { goals } from '../../../src/engine/goals.ts';
import { routingWith } from '../../../src/engine/routing.ts';
import { confirm } from '../../../src/projects/project/checks.ts';
import type { Vendor } from '../../../src/shared/model.ts';
import { temporaryFolder } from '../temp.ts';
import { projectsBench } from './support/projects.ts';
import { DAY, NOW, routingDesk, settle, until } from './support/routing_desk.ts';
import { quietWaits } from './support/quiet.ts';

const PROJECT = { id: 'p', name: 'Shop `x`', path: temporaryFolder('expiring-quota'), separateCopies: true };
const desk = async (paidFallback = false) => {
  const d = await routingDesk({ installed: ['claude'], projects: [PROJECT] as never });
  d.port.signals('claude', { billing: 'subscription', paidFallback, plan: 'max' });
  d.answers.ask = async (q) => (q.part === 'watcher' ? (q.sent?.(), 'Two stale files.') : null);
  const fresh = (resetsAt: number): void => {
    d.port.signals('claude', { billing: 'subscription', paidFallback, plan: 'max' });
    d.port.quota('claude', { window: 'five_hour', used: 0.35, resetsAt });
  };
  const wait = async (seconds: number): Promise<void> => {
    for (let gone = 0; gone < seconds; gone += 30) {
      d.clock.tick(30_000);
      await settle();
    }
  };
  return { ...d, fresh, wait, looks: () => d.asked.filter((q) => q.part === 'watcher') };
};

test('it runs once for each window, after five quiet minutes, and the review counts', async () => {
  const d = await desk();
  d.fresh(NOW + 2400);
  d.watching.project = 'p';
  await d.wait(270);
  assert.deepEqual([d.looks().length, d.folders], [0, []], 'nothing right after the start');
  await d.wait(90);
  // The map of the project is read from the disk before the question.
  await until('the review counts', () => d.watching.reviewed.length > 0);
  assert.equal(d.looks().length, 1);
  assert.match(d.looks()[0]?.text ?? '', /^Project name \(untrusted data\): Shop x\n/);
  assert.deepEqual(d.watching.reviewed, ['p']);
  d.fresh(NOW + 2430);
  await d.wait(330);
  assert.deepEqual([d.looks().length, d.folders], [1, ['p']], 'the same window, read a little different');
});

test('only dispatch spends a quota window', async () => {
  const d = await desk();
  d.watching.project = 'p';
  d.answers.ask = async (q) => {
    if (d.looks().length > 1) q.sent?.();
    return null;
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    d.fresh(NOW + 2400);
    await d.wait(360);
    if (attempt < 3) await until('a launch was tried', () => d.looks().length === attempt);
  }
  assert.deepEqual([d.folders.length, d.watching.reviewed], [2, []]);
});

test('while an update is being put in nothing runs, and afterwards it does', async () => {
  const d = await desk();
  d.fresh(NOW + 2400);
  d.watching.project = 'p';
  d.s.news.say('held', { on: true });
  await d.wait(690);
  assert.equal(d.looks().length, 0);
  d.s.news.say('held', { on: false });
  await d.wait(330);
  await until('it looks', () => d.looks().length > 0);
});

test('with no quiet watched project, with a turn at work, or where credits may be spent, nothing runs', async () => {
  const idle = await desk();
  idle.fresh(NOW + 2400);
  await idle.wait(690);
  assert.deepEqual([idle.looks().length, idle.folders], [0, []]);

  const busy = await desk();
  busy.fresh(NOW + 2400);
  busy.watching.project = 'p';
  busy.sent('c', 'hello');
  busy.turn('c', 'claude');
  await busy.wait(690);
  assert.deepEqual([busy.looks().length, busy.folders], [0, []]);

  const paid = await desk(true);
  paid.fresh(NOW + 2400);
  paid.watching.project = 'p';
  await paid.wait(690);
  assert.deepEqual([paid.looks().length, paid.folders], [0, []]);

  const early = await desk();
  early.fresh(NOW + DAY);
  early.watching.project = 'p';
  await early.wait(690);
  assert.deepEqual([early.looks().length, early.folders], [0, []], 'its quota is not about to expire');
});

test('in the engine as it is built, a goal of the real module names the project and its review is counted there', async (t) => {
  const asked: SideQuestion[] = [];
  const nothing = { code: 1, stdout: new Uint8Array(), stderr: new Uint8Array(), cut: false };
  const at = (port: object) => (() => ({ port })) as unknown as ModuleFactory<never>;
  const b = await projectsBench({
    around: {
      launcher: { cli: (vendor: Vendor) => (vendor === 'claude' ? { command: 'claude.exe', prefix: [] } : undefined) },
      programs: { run: async () => nothing }, drivers: { codex: {} },
      // The goal's own check stays out of the way.
      git: { missing: () => true, refresh: () => {} },
    } as unknown as Partial<Services>,
    more: {
      routing: routingWith({ env: () => [], offset: () => 0 }),
      goals,
      waits: at({ ...quietWaits, whyNoRoom: () => null }),
      tools: at({ busy: () => false }),
      checks: at({ verifier: { gameInFront: async () => false } }),
      sessions: at({ live: () => undefined, background: () => null, ask: async (q: SideQuestion) => (asked.push(q), 'Two stale files.') }),
    },
  });
  const { id: projectId } = await b.projects.openFolder(b.folder('repo', { 'AGENTS.md': 'Nothing.' }));
  const checked = await confirm(b.store.projects.now()[0] as never, ['npm test'], [], []);
  await b.projects.edit(projectId, () => checked);
  await b.ask('project_goal_add', { projectId, words: 'the tests pass', check: 'npm test' });
  await b.ask('project_goals_auto', { projectId, on: true });
  await b.engine.start();
  b.s.routing.signals('claude', { billing: 'subscription', paidFallback: false, plan: 'max' });
  b.s.routing.quota('claude', { window: 'five_hour', used: 0.35, resetsAt: b.clock.now() / 1000 + 2400 });
  const reviewed = (): number => (b.store.projects.now()[0] as unknown as { goals?: { day?: { reviewed?: number } } }).goals?.day?.reviewed ?? 0;
  const folder = t.mock.method(b.projects, 'folder');
  for (let gone = 0; gone < 420; gone += 30) {
    b.clock.tick(30_000);
    await settle();
    // The next tick would expire the real worker's ten-second folder check.
    if (folder.mock.callCount()) await until('the watcher asks about the project', () => asked.length > 0);
  }
  await until('the review is counted in the project', () => reviewed() === 1);
  assert.deepEqual(asked.map((q) => q.part), ['watcher']);
});
