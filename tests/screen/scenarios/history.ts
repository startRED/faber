// Ported from testkit/src/screen/agent_history.rs: kept helper history, from synthetic fixtures; no model request.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx, Opened } from '../driver/app.ts';
import { ensure, equal, noCli, type Scenario, seedProject, setSize } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const CONVERSATION = '5f1c0000-0000-4000-8000-0000000000e2';
const PAGES = 10;
const PARENT = '01a6c0e4a07bb987aa9be7151cef03163104788687b1ce5a5c05f4d6345ff87a';
const CHILD = 'eb801554942f00daa2f1a3d2888c6cbbab86d35ce27c86be3e38d1fe5b9f5a97';

const file = (ctx: Ctx) => path.join(ctx.sandbox.data, 'conversations', `${CONVERSATION}.json`);
const said = (words: string) => css('#running .side-said').hasText(words);
const step = css('article .agents .agent').hasText('Review the synthetic history');
const handoff = css('#running .agent-handoff').hasText('Inspect the nested history');

function seed(ctx: Ctx): void {
  ctx.writeSettings({ language: 'en', setup: 'done', tutorialDone: true, appearance: { base: 'sala', motion: 'none', effects: { ambient: false, texture: false, glow: false } } });
  const tool = (id: string, extra: object, description: string, prompt: string, output: string, started: number, word: string) => ({
    id, name: 'Agent', ...extra, ok: true, input: { description, subagent_type: 'Explore', prompt }, output, started, ended: started + 10,
    words: [{ at: 0, text: word }], transcript: { pages: PAGES, failed: false }, facts: { checks: 0, failed: 0 },
  });
  const tools = [
    tool('parent-call', {}, 'Review the synthetic history', 'Read the synthetic fixture only.', 'Subagent hand-back: Parent final report.', 1_790_000_000_010, 'A short legacy preview before the paged transcript is opened.'),
    tool('child-call', { parent: 'parent-call' }, 'Inspect the nested history', 'Read the child history fixture only.', 'Subagent hand-back: Child final report.', 1_790_000_000_030, 'A short child preview.'),
  ];
  mkdirSync(path.dirname(file(ctx)), { recursive: true });
  writeFileSync(file(ctx), JSON.stringify({
    id: CONVERSATION, title: 'Synthetic nested history', area: 'chat', createdAt: 1_790_000_000_000, updatedAt: 1_790_000_000_050, sessions: {}, queued: [],
    messages: [
      { id: 'history-question', role: 'user', text: 'Inspect the synthetic nested history.', at: 1_790_000_000_000 },
      { id: 'history-answer', role: 'assistant', text: 'The fixture has a parent helper and a nested helper.', at: 1_790_000_000_050, vendor: 'claude', model: 'synthetic', status: 'done', tools },
    ],
  }));
  for (const [call, directory] of [['parent-call', PARENT], ['child-call', CHILD]] as const) {
    const folder = path.join(ctx.sandbox.data, 'child-transcripts', CONVERSATION, directory);
    mkdirSync(folder, { recursive: true });
    const who = call === 'parent-call' ? 'Parent' : 'Child';
    for (let page = 0; page < PAGES; page++) {
      const entries: object[] = [{ at: page, kind: 'text', text: `${who} history page ${String(page + 1).padStart(2, '0')}: synthetic archived detail for pagination and restart checks.` }];
      // Three ~6.8 KiB paragraphs make each page about 20 KiB, a realistic long reader.
      const paragraph = 'A synthetic archived paragraph stays readable when a person moves between helper sessions. ';
      for (let i = 0; i < 3; i++) entries.push({ at: page, kind: 'text', text: paragraph.repeat(76) });
      if (call === 'parent-call' && page === 0) entries.push({ at: 0, kind: 'tool', tool: 'child-call', text: '' });
      if (page === PAGES - 1) entries.push({ at: page, kind: 'result', tool: call, text: `Subagent hand-back: ${who} final report.` });
      writeFileSync(path.join(folder, `${String(page).padStart(20, '0')}.json`), JSON.stringify({ version: 1, entries }));
    }
  }
}

async function openParent(ctx: Ctx, waitForHistory: boolean): Promise<Opened> {
  seed(ctx);
  const app = await ctx.launch(noCli());
  const { page } = app;
  await setSize(page, 1280, 800);
  await page.click(css('.side .crow .item'));
  await page.waitVisible(step);
  await page.click(step);
  await page.waitVisible(css('#running .side-body'));
  if (waitForHistory) {
    await page.waitVisible(css('#running .agent-pages'));
    await page.waitVisible(said('Parent history page 10'));
  } else {
    await page.waitFor('the same seeded helper preview to render on old and new builds',
      "(() => {const s=document.querySelector('#running .side-body')?.innerText||'';return s.includes('Parent history page 10')||s.includes('A short legacy preview');})()");
  }
  return app;
}

export const scenarios: Scenario[] = [
  {
    name: 'subagent history: baseline-compatible helper preview screenshot',
    async run(ctx) {
      const app = await openParent(ctx, false);
      // This checkpoint intentionally makes no assertion about paged-history controls.
      await ctx.shot(app, 'agent-history-baseline-preview-1280');
    },
  },
  {
    name: 'subagent history: nested sessions navigate, reopen and stay within the memory budget',
    async run(ctx) {
      const app = await openParent(ctx, true);
      const { page } = app;
      const started = Date.now();
      const firstCpuStart = await ctx.cpuMs(app);
      let peak = 0;
      const memory = async (on: Opened) => {
        peak = Math.max(peak, await ctx.screenMemoryMb(on));
        ensure(peak <= 500, `synthetic helper history sampled peak ${peak.toFixed(1)} MB exceeds 500 MB`);
      };
      await memory(app);
      const older = css('#running [data-history=older]');
      await page.waitEnabled(older);
      await page.click(older);
      await page.waitVisible(said('Parent history page 01'));
      await page.waitVisible(handoff);
      ensure(await page.isDisabled(older), 'the oldest page should disable Older');
      await ctx.shot(app, 'agent-history-parent-oldest-1280');
      // The child session is independently clickable from its parent's transcript.
      await page.click(handoff);
      await page.waitVisible(css('#running .agent-pages'));
      await page.waitVisible(said('Child history page 10'));
      await page.pressOn(older, 'Enter');
      await page.waitVisible(said('Child history page 01'));
      await page.click(css('#running [data-history=newer]'));
      await page.waitVisible(said('Child history page 10'));
      const latest = css('#running [data-history=latest]');
      await page.click(latest);
      await page.waitGone(latest);
      await ctx.shot(app, 'agent-history-child-latest-1280');
      // Full-stage expand and collapse works from the keyboard too.
      const widen = css('#running .agent-wide');
      await page.pressOn(widen, 'Enter');
      await page.waitVisible(css('.runcol.wide'));
      await ctx.shot(app, 'agent-history-child-full-1280');
      await page.pressOn(widen, 'Space');
      await page.waitGone(css('.runcol.wide'));
      for (const [width, height] of [[720, 800], [1280, 800], [1920, 1080]] as const) {
        await setSize(page, width, height);
        await page.waitVisible(said('Child history page 10'));
        await ctx.shot(app, `agent-history-child-${width}`);
        await memory(app);
      }
      // The back button follows the helper tree: child -> parent, which opens its latest page again.
      await page.pressOn(css('#running .back'), 'Enter');
      await page.waitVisible(said('Parent history page 10'));
      await page.waitVisible(css('#running .agent-pages'));
      await ctx.shot(app, 'agent-history-parent-after-child-1920');
      const firstCpu = (await ctx.cpuMs(app)) - firstCpuStart;
      const firstWall = Date.now() - started;
      await memory(app);
      await ctx.close(app);
      await ctx.gone();

      // Restart from the same disk fixture: history pages remain available after the app and its renderer close.
      const reopened = await ctx.launch(noCli());
      const next = reopened.page;
      const secondStarted = Date.now();
      await setSize(next, 1280, 800);
      const secondCpuStart = await ctx.cpuMs(reopened);
      await next.click(css('.side .crow .item'));
      await next.waitVisible(step);
      await next.click(step);
      await next.waitVisible(css('#running .agent-pages'));
      await next.waitVisible(said('Parent history page 10'));
      await next.click(older);
      await next.waitVisible(handoff);
      await next.click(handoff);
      await next.waitVisible(said('Child history page 10'));
      await ctx.shot(reopened, 'agent-history-after-restart-1280');
      await memory(reopened);
      const secondCpu = (await ctx.cpuMs(reopened)) - secondCpuStart;
      ctx.notes.push(`two processes reopened 20 synthetic pages; tree peak ${peak.toFixed(1)} MB; first flow ${firstCpu.toFixed(0)} ms CPU over ${firstWall} ms; restart ${secondCpu.toFixed(0)} ms CPU over ${Date.now() - secondStarted} ms`);
      await ctx.close(reopened);
    },
  },
  {
    name: 'subagent history: project conversation opens parent and nested retained pages',
    async run(ctx) {
      seed(ctx);
      seedProject(ctx, 'History project');
      writeFileSync(file(ctx), JSON.stringify({ ...JSON.parse(readFileSync(file(ctx), 'utf8')), area: 'project', projectId: 'demo' }));
      const app = await ctx.launch(noCli());
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.click(css('.prow .item').hasText('History project'));
      await page.click(css('.proj-chats .item').hasText('Synthetic nested history'));
      await page.click(step);
      await page.waitVisible(said('Parent history page 10'));
      await page.click(css('#running [data-history=older]'));
      await page.waitVisible(said('Parent history page 01'));
      await page.click(handoff);
      await page.waitVisible(said('Child history page 10'));
      await page.pressOn(css('#running [data-history=older]'), 'Enter');
      await page.waitVisible(said('Child history page 01'));
      await ctx.shot(app, 'agent-history-project-child-1280');
      await page.pressOn(css('#running .back'), 'Enter');
      await page.waitVisible(said('Parent history page 10'));
      equal(ctx.records().length, 0, 'the project history fixture started a CLI');
      await ctx.close(app);
    },
  },
  {
    name: 'subagent history: a corrupt retained page recovers through keyboard Retry without reopening',
    async run(ctx) {
      seed(ctx);
      const pagePath = path.join(ctx.sandbox.data, 'child-transcripts', CONVERSATION, PARENT, '00000000000000000009.json');
      const original = readFileSync(pagePath);
      // Corrupt only this scenario's own fixture; the real reader must surface the store's decoding failure.
      writeFileSync(pagePath, '{');
      const app = await ctx.launch(noCli());
      const { page } = app;
      await setSize(page, 1280, 800);
      await page.click(css('.side .crow .item'));
      await page.click(step);
      const alert = css('#running .side-body [role=alert]').hasText(await page.textOf('error.store.corrupt'));
      await page.waitVisible(alert);
      const retry = css('#running [data-history=retry]');
      await page.waitVisible(retry);
      const recovered = said('Parent history page 10');
      ensure(!(await page.isVisible(recovered)), 'the corrupt page was shown before recovery');
      await ctx.shot(app, 'agent-history-corrupt-page-error');
      writeFileSync(pagePath, original);
      await page.pressOn(retry, 'Enter');
      await page.waitVisible(recovered);
      await page.waitGone(alert);
      await page.waitGone(retry);
      await page.waitVisible(css('#running .side-head h2').hasText('Review the synthetic history'));
      equal(ctx.records().length, 0, 'retrying retained history started a CLI');
      await ctx.shot(app, 'agent-history-corrupt-page-recovered');
      await ctx.close(app);
    },
  },
];
