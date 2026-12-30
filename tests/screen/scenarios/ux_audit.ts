// Ported from testkit/src/screen/ux_audit.rs, and the Catalog journey of settings.rs: the walkthrough launch, the Catalog
// from the keyboard and links opened from the app.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { ask, claudeChat, ensure, equal, invoke, noCli, pause, QUESTION, type Scenario, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import { type Proc, processes, same, tree } from '../driver/processes.ts';
import type { Launch } from '../driver/sandbox.ts';

const browser = (p: Proc) => /^(chrome|msedge|firefox|brave|opera|vivaldi)\.exe$/i.test(p.name);

/** A new browser process Faber did not start: outside the app's tree, and started by the system's scheduler (an update
 * task), by Firefox's own scheduled agent, or by a browser that was already running or that one of these started. */
function notOurs(row: Proc, rows: Proc[], appTree: Proc[], before: Proc[]): boolean {
  const parent = rows.find((p) => p.pid === row.parent);
  return !appTree.some((p) => same(p, row)) && !!parent && parent.born <= row.born &&
    (/^(svchost|taskhostw|taskeng|services|default-browser-agent)\.exe$/i.test(parent.name) ||
      (browser(parent) && (before.some((p) => same(p, parent)) || (!same(parent, row) && notOurs(parent, rows, appTree, before)))));
}

export const scenarios: Scenario[] = [
  {
    name: 'ux audit: both fake AIs answer through the walkthrough launch',
    async run(ctx) {
      startSettings(ctx, 'en');
      // The marker is a synthetic sign-in, never a credential.
      writeFileSync(path.join(ctx.sandbox.state, 'codex.signed-in'), 'true');
      const codex: Launch = { codex: 'fake', codexRecording: path.join(fixtures, 'setup/codex.setup.json') };
      for (const [launch, vendor, model, words] of [[codex, 'codex', 'GPT-6 Luna', 'scatter'], [claudeChat(), 'claude', 'Haiku 5.5', 'Rayleigh']] as const) {
        const app = await ctx.launch(launch);
        const { page } = app;
        await page.waitFor('the fake AI subscription',
          `window.__faberInvoke('state').then(s=>s.usage?.some(u=>u.vendor==='${vendor}' && !u.billingUnknown && !u.billedPerUse))`);
        await page.click(await page.named('button', 'side.new'));
        await ask(page, QUESTION);
        const answer = await page.named('article', 'answer.label');
        await page.waitVisible(answer.css('.actions'));
        await page.waitVisible(answer.hasText(words));
        const text = await page.innerText(answer);
        ensure(text.includes(model), `${vendor} must answer with its own recorded model: ${text}`);
        await ctx.close(app);
      }
      const records = readFileSync(path.join(ctx.sandbox.state, 'commands.jsonl'), 'utf8').split('\n').filter(Boolean)
        .map((line) => JSON.parse(line) as { vendor?: string; args?: string[] });
      ensure(records.some((r) => r.vendor === 'codex' && r.args?.[0] === 'app-server'), 'the walkthrough never started the fake Codex app server');
    },
  },
  {
    name: 'catalog compact: a focused heading stays below Back and Escape returns to its card',
    async run(ctx) {
      startSettings(ctx, 'fr');
      const app = await ctx.launch(noCli());
      const { page } = app;
      await page.click(css('[data-catalog-tab]'));
      await page.click(css('.catalog-subjects [data-catalog-view="code"]'));
      for (const [width, height] of [[1920, 1080], [1280, 800], [720, 480]] as const) {
        await setSize(page, width, height);
        await page.waitFor('the catalog cards', "!!document.querySelector('[data-catalog-card]')");
        const card = await page.eval<string>("document.querySelector('[data-catalog-card]')?.dataset.catalogCard");
        await page.click(css(`[data-catalog-card=${JSON.stringify(card)}]`));
        await page.waitVisible(css('.catalog-page h1'));
        await ctx.shot(app, `catalog-focused-heading-${width}x${height}`);
        ensure(await page.eval("(() => { const h = document.querySelector('.catalog-page h1'), b = document.querySelector('.catalog-return'); const r = h.getBoundingClientRect(); return document.activeElement === h && r.top >= b.getBoundingClientRect().bottom && r.bottom <= innerHeight; })()"),
          'the focused heading is obscured by Back or outside the compact viewport');
        await page.press('Escape');
        equal(await page.eval('document.activeElement?.dataset.catalogCard'), card, 'Escape returns focus to the original card');
      }
      await ctx.shot(app, 'catalog-compact-returned-card');
    },
  },
  {
    name: 'control journey: Catalog search, keyboard details and selection return without installation',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(noCli());
      const { page } = app;
      await page.click(css('[data-catalog-tab]'));
      await page.click(css('.catalog-subjects [data-catalog-view="code"]'));
      const card = css('.catalog-row').last().css('[data-catalog-card]');
      await page.waitVisible(card);
      const id = await page.attr(card, 'data-catalog-card');
      ensure(id, 'catalog card had no identity');
      await page.pressOn(card, 'Enter');
      await page.waitVisible(css('.catalog-page'));
      await page.waitFor('detail heading has focus', "document.activeElement?.matches('.catalog-page h1')");
      await page.press('Escape');
      await page.waitFor('the original catalog card regains focus', `document.activeElement?.dataset.catalogCard === ${JSON.stringify(id)}`);
      await page.pressOn(css('.catalog-row').last().css('.catalog-pick'), 'Space');
      await page.waitVisible(css('[data-catalog-batch]'));
      await page.press('Escape');
      await page.waitFor('Escape clears the selected cards', "!document.querySelector('[data-catalog-batch]') && !document.querySelector('.catalog-pick:checked')");
      await page.fill(css('.catalog-search input'), 'synthetic-no-such-catalog-entry-84729');
      await page.waitVisible(css('.catalog-empty'));
      equal(await page.count(css('[data-catalog-card]')), 0, 'unmatched search has no stale cards');
      await page.pressOn(css('.catalog-search input'), 'Escape');
      await page.waitVisible(card);
      await ctx.shot(app, 'catalog-keyboard-returned');
      ensure(ctx.records().length === 0, 'browsing catalog unexpectedly launched a CLI');
      await ctx.close(app);
    },
  },
  {
    name: 'ux audit: open-link records URLs in the hidden sandbox without starting a browser',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(noCli());
      const { page } = app;
      const before = await processes();
      const urls = ['https://example.com/a?q=%22test%22#part', 'http://example.org/'];
      for (const url of urls) await invoke(page, 'open_link', { url });
      const log = path.join(ctx.sandbox.data, 'blocked-opens.jsonl');
      const text = readFileSync(log, 'utf8');
      equal(JSON.stringify(text.split('\n').filter(Boolean).map((line) => JSON.parse(line) as string)), JSON.stringify(urls), 'recorded external links');
      for (const url of ['file:///C:/Windows', 'javascript:alert(1)']) {
        equal(await page.eval(`window.__faberInvoke('open_link', {url:${JSON.stringify(url)}}).then(()=>null,e=>e)`), 'error.link.web', 'invalid external link');
      }
      equal(readFileSync(log, 'utf8'), text, 'invalid links leave no record');
      for (let i = 0; i < 10; i++) {
        const rows = await processes();
        const appTree = tree(rows, app.pid);
        const opened = rows.filter((p) => browser(p) && !before.some((old) => same(old, p)) && !notOurs(p, rows, appTree, before));
        ensure(opened.length === 0, `open-link started browser processes: ${JSON.stringify(opened.map((p) => [p, rows.find((q) => q.pid === p.parent)?.name]))}`);
        await pause(0.1);
      }
      await ctx.close(app);
    },
  },
];
