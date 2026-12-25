// Ported from testkit/src/screen/settings.rs: each choice is kept, and survives reopening.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../driver/app.ts';
import { openSection, openSettings, resize, saved, settingsFile } from '../driver/elements.ts';
import { spawnApp, gone, stop } from '../driver/spawn.ts';
import { claudeChat, equal, ensure, eventually, noCli, pause, type Scenario, seedProject, startSettings } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

/** A project whose AGENTS.md names one proof command. */
function preferencesFixture(ctx: Ctx): void {
  const folder = seedProject(ctx, 'Preferences fixture');
  writeFileSync(path.join(folder, 'AGENTS.md'), '# Synthetic project\n\n## Proof commands\n\n```bash\nnpm test\n```\n');
}

async function openProjectPreferences(page: Page): Promise<void> {
  await page.click((await page.named('button', 'settings.open')).exact());
  await page.waitVisible(css('.settings'));
  await openSection(page, 'set.projects');
  await page.click(css('.pset-head'));
}

export const scenarios: Scenario[] = [
  {
    name: 'system toggles persist independently and survive reopening Settings',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await openSettings(page);
      const awake = await page.named('switch', 'set.keepAwake');
      const autostart = await page.named('switch', 'set.autostart');
      for (const [keepAwake, start] of [[false, true], [true, false]] as const) {
        await page.click(awake);
        await page.click(autostart);
        await saved(ctx, 'system preferences to reach settings.json', (s) => s.keepAwake === keepAwake && s.autostart === start);
        await page.reload();
        await openSettings(page);
        equal(await page.isChecked(awake), keepAwake, 'keep-awake after reload');
        equal(await page.isChecked(autostart), start, 'autostart after reload');
      }
      await ctx.close(app);
    },
  },
  {
    name: 'receive previews starts off, saves on its own and survives reopening Settings',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await openSettings(page);
      const previews = await page.named('switch', 'set.previews');
      for (const on of [true, false]) {
        await page.click(previews);
        await saved(ctx, 'the previews choice to reach settings.json', (s) => s.previews === on);
        await page.reload();
        await openSettings(page);
        equal(await page.isChecked(previews), on, 'previews after reload');
      }
      await ctx.close(app);
    },
  },
  {
    name: 'control journey: project preferences and edited checks survive reopening and restart',
    async run(ctx) {
      startSettings(ctx, 'en');
      preferencesFixture(ctx);
      const app = await ctx.launch(noCli());
      const { page } = app;
      await openProjectPreferences(page);
      const copies = css('#pset-demo-copies-switch');
      equal(await page.isChecked(copies), true, 'separate copies initially enabled');
      await page.pressOn(copies, 'Space');
      equal(await page.isChecked(copies), false, "keyboard toggles this project's copies");
      await page.waitVisible(css('[data-testid=proof-edit]'));
      await page.click(css('[data-testid=proof-edit]'));
      await page.fill(css('[data-testid=proof-draft]'), 'npm run synthetic-proof');
      await page.pressOn(css('[data-testid=proof-save]'), 'Enter');
      await page.waitFor('confirmed controls', "!document.querySelector('[data-testid=proof-save]') && !document.querySelector('[data-testid=proof-confirm]')");
      await page.press('Escape');
      await page.waitFor('Settings removed', "!document.querySelector('.settings')");
      await openProjectPreferences(page);
      equal(await page.isChecked(copies), false, 'saved copies preference survives reopening');
      await ctx.close(app);
      const again = await ctx.launch(noCli());
      await openProjectPreferences(again.page);
      equal(await again.page.isChecked(copies), false, 'saved copies preference survives a real restart');
      await again.page.waitVisible(css('[data-testid=proof-edit]'));
      await again.page.click(css('[data-testid=proof-edit]'));
      equal(await again.page.eval("document.querySelector('[data-testid=proof-draft]').value"), 'npm run synthetic-proof', 'confirmed commands survive a real restart');
      await ctx.shot(again, 'project-preferences-restarted');
      ensure(ctx.records().length === 0, 'editing preferences unexpectedly launched a CLI');
      await ctx.close(again);
    },
  },
  {
    name: 'settings default model persists and starts a fresh Chat draft',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await openSettings(page);
      // The default model sits with the accounts, in "AIs and models".
      await openSection(page, 'set.subscriptions');
      const model = css('[data-opt=set-default-model] .model-chip');
      await page.click(model);
      await page.waitVisible(css('.model-menu'));
      await ctx.shot(app, 'settings-default-model-desktop');
      await page.click(css('.model-menu .model-option').hasText('Claude Sonnet'));
      await saved(ctx, 'the default model to reach settings.json', () => {
        const chosen = settingsFile(ctx).defaultModel as { vendor?: string; model?: string } | undefined;
        return chosen?.vendor === 'claude' && chosen.model === 'sonnet' && Object.keys(chosen).length === 2;
      });
      await page.reload();
      await page.waitFor('the default model in a fresh draft', "!!document.querySelector('.composer .model-chip .mk.claude')");
      await openSettings(page);
      await openSection(page, 'set.subscriptions');
      await page.waitFor('the default model in Settings after reload', "!!document.querySelector('[data-opt=set-default-model] .model-chip .mk.claude')");
      await resize(page, 390, 844);
      await page.waitFor('the Settings panel has room on a phone', "document.querySelector('.s-main')?.clientWidth >= 320");
      await page.click(model);
      await page.waitVisible(css('.model-menu'));
      await ctx.shot(app, 'settings-default-model-phone');
      await ctx.close(app);
    },
  },
  {
    name: 'Settings closed with focus inside it is not kept alive by the page',
    async run(ctx) {
      startSettings(ctx, 'en');
      // The Projects area with no project open has no composer to take the focus when Settings closes, so the page's record
      // of the focus is what could keep the closed Settings alive.
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.click((await page.named('button', 'area.projects')).exact());
      const open = await page.named('heading', 'empty.openProjectTitle');
      await page.waitVisible(open);
      await openSettings(page);
      await openSection(page, 'set.appearance');
      await page.waitFor('the six looks to be drawn', "document.querySelectorAll('.preset .thumb .mini[style]').length === 6");
      // Back takes the focus when it is clicked, and the whole of Settings leaves the page with it.
      const back = await page.named('button', 'set.back');
      await page.eval("window.__settings = new WeakRef(document.querySelector('.settings'))");
      await page.click(back);
      await page.waitVisible(open);
      let freed = false;
      for (let i = 0; i < 8 && !freed; i++) {
        await page.cdp.call('HeapProfiler.collectGarbage');
        await pause(0.3);
        freed = (await page.eval('window.__settings.deref() === undefined')) === true;
      }
      ensure(freed, 'the page still holds the Settings it closed');
      await ctx.close(app);
    },
  },
  {
    name: 'autostart begins in the tray without creating a webview window',
    async run(ctx) {
      startSettings(ctx, 'en');
      const out = path.join(ctx.sandbox.data, 'startup.json');
      const app = spawnApp(ctx, { ...claudeChat(), args: ['--autostart'] }, { FABER_CHECKS_OUT: out });
      try {
        // The file is created before it is written: wait for a whole report, not for the file.
        const report = () => {
          try {
            return JSON.parse(readFileSync(out, 'utf8')) as { windowCount?: number };
          } catch {
            return undefined;
          }
        };
        await eventually('autostart setup to finish', 90_000, () => report() !== undefined);
        equal(report()?.windowCount, 0, 'autostart webview windows');
        ensure(!gone(app.child), 'autostart exited instead of staying in the tray');
      } finally {
        await stop(app);
      }
    },
  },
];
