// Ported from testkit/src/screen/homes.rs: the two homes (the new conversation of Chat and the first screen of a project):
// how they look, what moves while the person does nothing, and that nothing moves with reduced motion or while hidden.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { processes } from '../../../src/native/index.ts';
import type { Ctx, Opened } from '../driver/app.ts';
import { resize } from '../driver/elements.ts';
import { gitProject } from '../driver/git.ts';
import { claudeChat, ensure, equal, focus, invoke, pause, type Scenario, setSize, systemMotion } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';
import { type Proc, same, tree } from '../driver/processes.ts';

/** The owner's own first screens: a name, two projects and some conversations to pick up. */
async function start(ctx: Ctx, idleProbe = false): Promise<Opened> {
  ctx.writeSettings({ language: 'pt-BR', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, userName: 'Erick' });
  const git = gitProject(ctx);
  const projects = path.join(ctx.sandbox.data, 'projects.json');
  const list = JSON.parse(readFileSync(projects, 'utf8')) as object[];
  const iridium = path.join(ctx.sandbox.data, 'iridium');
  mkdirSync(iridium, { recursive: true });
  list.push({ id: 'iridium', name: 'Iridium', path: iridium });
  writeFileSync(projects, JSON.stringify(list));
  const folder = path.join(ctx.sandbox.data, 'conversations');
  mkdirSync(folder, { recursive: true });
  const now = Date.now();
  ([
    ['Quero que você faça uma reformulação completa do Iridium', 'project', 'iridium'],
    ['Configure o projeto para atualizar no momento certo', 'project', 'iridium'],
    ['Olá', 'project', 'demo'],
    ['Explique a cota do Codex em palavras simples', 'chat', undefined],
  ] as const).forEach(([title, area, projectId], i) => {
    const at = now - 3_600_000 * (i + 1);
    writeFileSync(path.join(folder, `c${i}.json`), JSON.stringify({
      id: `c${i}`, title, area, sessions: {}, createdAt: at, updatedAt: at, messages: [{ id: `m${i}`, role: 'user', text: title, at }],
      ...(projectId ? { projectId } : {}),
      // The second was started by the first one's agent, so the sidebar shows it under it.
      ...(i === 1 ? { startedBy: 'c0' } : {}),
    }));
  });
  return ctx.launch({ ...claudeChat(), ...git.launch, idleProbe });
}

/** What is alive on the screen now: the idle composer, how many animations run, the motion level and whether it is hidden.
 * The dust, the glow and the black hole move on timers of their own, not as CSS animations. */
const LIFE = `(() => ({
  ghost: !!document.querySelector('.composer .idle-box'),
  hints: document.querySelectorAll('.composer .g-hint').length,
  carets: document.querySelectorAll('.composer .g-caret').length,
  running: document.getAnimations().filter((a) => a.playState === 'running').length,
  timers: document.querySelectorAll('.dust[data-live=on], canvas.amb-hole[data-live=on]').length,
  level: document.documentElement.dataset.motion,
  hidden: document.hidden,
  visibility: document.visibilityState,
  focused: document.hasFocus(),
  paused: document.documentElement.classList.contains('hidden-win'),
  projectLight: !!document.querySelector('.ambient.project'),
  chatLight: !!document.querySelector('.ambient:not(.project):not(:has(.amb-hole))'),
}))()`;

type Life = { ghost: boolean; hints: number; carets: number; running: number; timers: number; hidden: boolean; visibility: string; focused: boolean; paused: boolean; projectLight: boolean; chatLight: boolean };
const life = (page: Page) => page.eval<Life>(LIFE);
const said = (state: Life) => JSON.stringify(state);
const moves = (s: Life) => s.running + s.timers > 0;
const still = (s: Life) => !s.ghost && s.carets === 0 && s.running === 0 && s.timers === 0;
/** Nothing runs: no animation and no timer of an effect. */
const calm = (s: Life) => s.running === 0 && s.timers === 0;

async function openProject(page: Page): Promise<void> {
  await page.click((await page.named('button', 'area.projects')).exact());
  await page.click(css('.prow .item').hasText('Demo'));
  await page.waitVisible(css('.welcome-grid .hello').hasText('Demo'));
}

/** Dark Room's homes are still, as the boards draw them; Oficina has effects of its own, for what needs something to move. */
async function lively(page: Page): Promise<void> {
  await invoke(page, 'save_settings', { patch: { appearance: { base: 'oficina' } } });
  await page.reload();
  await page.waitVisible(css('.hello'));
  await focus(page, true);
  await pause(1.5);
}

type CpuSample = { at: number; rows: Proc[] };

/** The cost of standing still, in percent of one processor core, over `seconds` with nobody touching the window. */
async function cpu(ctx: Ctx, app: Opened, seconds: number, samples?: CpuSample[]): Promise<number> {
  const before = await ctx.processTree(app);
  const start = performance.now();
  samples?.push({ at: Date.now(), rows: before });
  // Keep the original two Windows readings for the budget. The native snapshot skips PowerShell and command lines.
  if (samples) {
    for (let i = 1; i < seconds; i++) {
      const remaining = i - (performance.now() - start) / 1000;
      if (remaining <= 0) continue;
      await pause(remaining);
      const list = await Promise.race([processes(), pause(1)]);
      if (!list) continue;
      const rows = tree(list.map((p) => ({
        // CIM's creation time has microsecond precision, the native clock has 100 ns ticks.
        pid: p.pid, parent: p.parent, born: Number(p.created - p.created % 10n), name: p.name, cpuMs: p.cpu / 10_000,
        privateMb: p.privateBytes / 1048576, renderer: false, role: p.name,
      })), app.pid);
      samples.push({ at: Date.now(), rows });
    }
  }
  await pause(Math.max(0, seconds - (performance.now() - start) / 1000));
  const after = await ctx.processTree(app);
  samples?.push({ at: Date.now(), rows: after });
  const total = (rows: Proc[]) => rows.reduce((sum, p) => sum + p.cpuMs, 0);
  return (total(after) - total(before)) / 1000 / seconds * 100;
}

export function deltas(samples: CpuSample[]) {
  const known = [...samples[0]!.rows, ...samples.at(-1)!.rows];
  return samples.slice(1).map(({ at, rows }, i) => {
    const previous = samples[i]!.rows;
    const cpuMs = rows.map((p) => {
      const old = previous.find((q) => same(p, q));
      const role = known.find((q) => same(p, q))?.role ?? p.name;
      return `${role}#${p.pid}:${old ? (p.cpuMs - old.cpuMs).toFixed(1) : 'new'}`;
    });
    for (const p of previous) if (!rows.some((q) => same(p, q))) cpuMs.push(`${p.name}#${p.pid}:exit`);
    return { elapsedMs: at - samples[0]!.at, cpuMs };
  });
}

/** What the safety rows look like at the owner's common window size. */
const ROWS = `(() => {
  const lines = (el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || '20'));
  const rows = [...document.querySelectorAll('.p-status, .p-resume .rrow .t, .p-sheet p')].map((el) => ({ text: el.textContent.trim().slice(0, 40), lines: lines(el) }));
  const meta = document.querySelector('.p-meta');
  return { rows, meta: meta ? meta.textContent.trim() : '', title: meta?.title ?? '', scrolls: document.querySelector('.projects-stage')?.scrollHeight > document.querySelector('.projects-stage')?.clientHeight };
})()`;

export const scenarios: Scenario[] = [
  {
    name: 'homes: the Chat home and the Projects home look alive, and stand still with reduced motion',
    async run(ctx) {
      const app = await start(ctx);
      const { page } = app;
      await resize(page, 1920, 1080);
      await systemMotion(page, false);
      await page.waitVisible(css('.hello'));
      // The effects also rest while another app has the focus; the hidden test window never has it on its own.
      await focus(page, true);
      await pause(1.5);
      const chat = await life(page);
      ensure(!chat.hidden, `the test window counts as hidden: ${said(chat)}`);
      ensure(!chat.ghost && chat.hints === 0, `the Chat home has the board placeholder only, no hint: ${said(chat)}`);
      ensure(!chat.chatLight && !chat.projectLight && calm(chat), `Dark Room's Chat home is still, with no light: ${said(chat)}`);
      await ctx.shot(app, 'homes-chat');
      await openProject(page);
      await pause(1.5);
      let project = await life(page);
      ensure(!project.ghost && project.hints === 0, `the Projects home has the board placeholder only, no hint: ${said(project)}`);
      ensure(!project.projectLight && !project.chatLight && calm(project), `Dark Room's Projects home is still, with no light or hole: ${said(project)}`);
      equal(await page.count(css('.welcome-grid .hello')), 1, 'the Projects home has the greeting of a home');
      // One column: no suggestions, and the project's current task on top as one card. Any further conversation waits inside
      // the closed "More from this project" entry, so none is listed loose on the page.
      equal(await page.count(css('.welcome-grid .try')), 0, 'the Projects home shows the Chat suggestions');
      equal(await page.count(css('.welcome-grid .w-main .project-task')), 1, 'task cards on the Projects home');
      equal(await page.count(css('.welcome-grid .w-main .resume .rrow')), 0, 'conversations listed loose under the composer');
      await ctx.shot(app, 'homes-project');
      // A look with effects of its own keeps them on both homes.
      await lively(page);
      project = await life(page);
      ensure(!project.ghost && project.hints === 0, `the Projects home has the board placeholder only, no hint: ${said(project)}`);
      ensure(project.projectLight && !project.chatLight, `the Projects home has its own light: ${said(project)}`);
      ensure(moves(project), `something moves on the Projects home: ${said(project)}`);
      // With reduced motion both homes stand completely still and the fields show their plain placeholders.
      await systemMotion(page, true);
      await pause(0.6);
      let quiet = await life(page);
      ensure(still(quiet), `the Projects home moves with reduced motion: ${said(quiet)}`);
      await ctx.shot(app, 'homes-project-reduced');
      // Iridium's second conversation was started by its first one's agent and never opened, so it folds under it.
      await page.click(css('.prow .item').hasText('Iridium'));
      const fold = css('.helper-fold[data-helpers-of="c0"]');
      await page.waitVisible(fold);
      equal(await page.count(css('.crow.child .item').hasText('Configure o projeto')), 0, 'an unopened helper shows before its fold opens');
      await page.click(fold);
      await page.waitVisible(css('.crow.child .item').hasText('Configure o projeto'));
      await ctx.shot(app, 'homes-nested');
      // Exact: the rows to pick up name their area, and a chat row says "Chat" too.
      await page.click((await page.named('button', 'area.chat')).exact());
      await page.waitVisible(css('.hello'));
      await pause(0.6);
      quiet = await life(page);
      ensure(still(quiet), `the Chat home moves with reduced motion: ${said(quiet)}`);
      await ctx.shot(app, 'homes-chat-reduced');
      // Motion comes back when the preference does.
      await systemMotion(page, false);
      await pause(0.6);
      const again = await life(page);
      ensure(again.chatLight && moves(again), `motion did not come back: ${said(again)}`);
    },
  },
  {
    name: 'homes: idle life costs the processor little, and nothing while the window is hidden',
    async run(ctx) {
      const app = await start(ctx, true);
      const began = Date.now();
      const { page } = app;
      await resize(page, 1920, 1080);
      await systemMotion(page, false);
      await page.waitVisible(css('.hello'));
      await focus(page, true);
      // Dark Room's homes are still, so the cost of effects is measured in a look that has some.
      await lively(page);
      await pause(3);
      const chat = await cpu(ctx, app, 8);
      await openProject(page);
      await pause(3);
      const project = await cpu(ctx, app, 8);
      // The window goes to the tray or is minimized: the page learns it through `visibilitychange`.
      await focus(page, false);
      await page.eval(`Object.defineProperties(document, {
        hidden: { configurable: true, value: true },
        visibilityState: { configurable: true, value: 'hidden' }
      }); document.dispatchEvent(new Event('visibilitychange')); 1`);
      // Some seconds after the last thing done, V8 gives memory back once, in the window and in the engine: what goes on after
      // that is what a hidden window costs.
      await pause(10);
      const state = await life(page);
      ensure(state.hidden && state.visibility === 'hidden' && !state.focused, `minimized window reports visibility or focus: ${said(state)}`);
      ensure(state.paused && still(state), `a hidden window still moves: ${said(state)}`);
      const hiddenSamples: CpuSample[] = [];
      const hidden = await cpu(ctx, app, 8, hiddenSamples);
      await page.eval("Reflect.deleteProperty(document, 'hidden'); Reflect.deleteProperty(document, 'visibilityState'); document.dispatchEvent(new Event('visibilitychange')); 1");
      await focus(page, true);
      await pause(1);
      const back = await life(page);
      ensure(!back.hidden && back.visibility === 'visible' && back.focused, `window visibility or focus did not return: ${said(back)}`);
      ensure(!back.paused && moves(back), `a shown window stays still: ${said(back)}`);
      await systemMotion(page, true);
      await pause(2);
      const reducedSamples: CpuSample[] = [];
      const reduced = await cpu(ctx, app, 8, reducedSamples);
      const root = hiddenSamples[0]!.rows.find((p) => p.pid === app.pid);
      ensure(root, 'the hidden CPU sample includes the app');
      const [tick] = deltas([{ at: 100, rows: [root] }, { at: 1100, rows: [{ ...root, cpuMs: root.cpuMs + 250 }] }]);
      ensure(tick?.elapsedMs === 1000 && tick.cpuMs[0] === `${root.role}#${root.pid}:250.0`, 'idle CPU reports a one-second burst by role and PID');
      ctx.notes.push(`idle CPU, percent of one core: Chat home ${chat.toFixed(1)}, Projects home ${project.toFixed(1)}, hidden ${hidden.toFixed(1)}, reduced motion ${reduced.toFixed(1)}`);
      // A hidden window must not cost more than a still one, give or take the noise of the measurement.
      if (!(hidden <= reduced + 3)) {
        const events = app.output().split(/\r?\n/).filter((line) => line.startsWith('idle '));
        throw new Error(`hidden ${hidden.toFixed(1)}% against still ${reduced.toFixed(1)}% ${JSON.stringify({
          elapsedMs: Date.now() - began, hiddenAt: hiddenSamples[0]!.at, state, hidden: deltas(hiddenSamples),
          reducedAt: reducedSamples[0]!.at, back, reduced: deltas(reducedSamples), events,
        })}`);
      }
    },
  },
  {
    name: 'homes: the project home reads in plain words and few lines at 1280x800, its settings live in Settings',
    async run(ctx) {
      const app = await start(ctx);
      const { page } = app;
      await resize(page, 1280, 800);
      await systemMotion(page, false);
      await page.waitVisible(css('.hello'));
      await pause(1);
      await page.waitVisible(css('.top .crumb').hasText('Chat'));
      await page.waitVisible(css('.home-resume').hasText('Recentes dos projetos'));
      await ctx.shot(app, 'homes-chat-1280');
      await page.click(css('.home-resume-row').hasText('Olá'));
      await page.waitVisible(css('.top .crumb').hasText('Demo'));
      await ctx.shot(app, 'homes-conversation-1280');
      await page.press('Control+b');
      await page.waitFor('the sidebar is folded', "document.querySelector('.side-toggle')?.getAttribute('aria-expanded') === 'false'");
      await page.press('Control+b');
      await page.waitFor('the sidebar is restored', "document.querySelector('.side-toggle')?.getAttribute('aria-expanded') === 'true'");
      await openProject(page);
      await pause(1);
      const state = await page.eval<{ rows: Array<{ text: string; lines: number }>; meta: string; title: string }>(ROWS);
      for (const row of state.rows) ensure(row.lines <= 2, `a row wraps awkwardly at 1280x800: ${JSON.stringify(row)}`);
      ensure(!state.meta.includes('Fixture') && !state.meta.includes('<') && state.meta.split(/\s+/).filter(Boolean).length <= 16, `the home shows raw repository facts: ${state.meta}`);
      ensure(state.title !== '' && state.meta.includes(state.title), `the full path is on hover: ${JSON.stringify(state)}`);
      // Nothing of the project's settings is on its screen: no switches, no choices, no list of commands.
      equal(await page.count(css('.welcome-grid :is(input[role=switch], .seg-ctl, .proof-list, details:not(.home-more))')), 0, 'the project home shows settings');
      await page.waitVisible(css('.home-section').hasText('Nova tarefa'));
      await page.waitVisible(css('.original-project').hasText('Projeto original'));
      await ctx.shot(app, 'homes-project-1280');
      await setSize(page, 720, 480);
      await page.click(css('.top .side-toggle'));
      await page.waitVisible(css('.side.shown'));
      await ctx.shot(app, 'homes-narrow-sidebar-720');
      await page.press('Escape');
      await ctx.shot(app, 'homes-narrow-project-720');
      await setSize(page, 1280, 800);
      // Its settings are one closed entry in Settings, Projects.
      await page.click((await page.named('button', 'settings.open')).exact());
      await page.click(css('.s-nav .item').hasText(await page.textOf('set.projects')));
      await page.click(css('.pset-head').hasText('Demo'));
      await page.waitVisible(css('[data-testid=pset-checks]'));
      await pause(0.6);
      await ctx.shot(app, 'settings-projects');
      await page.press('Escape');
      await invoke(page, 'save_settings', { patch: { appearance: { base: 'manha' } } });
      await page.reload();
      await openProject(page);
      await page.waitFor('the light look', "getComputedStyle(document.documentElement).colorScheme === 'light'");
      await ctx.shot(app, 'homes-light-project-1280');
      await setSize(page, 720, 480);
      await ctx.shot(app, 'homes-light-project-720');
    },
  },
];
