// Ported from testkit/src/screen/first_run.rs: the tutorial card inside the window, and the grouped pages of Settings.
import { BASE, resize } from '../driver/elements.ts';
import { claudeChat, equal, pause, type Scenario, seedProject, startSettings, systemMotion } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';
import type { Ctx, Opened } from '../driver/app.ts';

async function shot(ctx: Ctx, app: Opened, name: string): Promise<void> {
  await pause(0.7);
  await ctx.shot(app, name);
}

const CENTRED = `(() => { const c = document.querySelector('.coach'); const r = c.getBoundingClientRect();
  return c.getAttribute('data-side') === null && document.querySelectorAll('.tour-ring').length === 0
    && Math.abs(r.x + r.width / 2 - innerWidth / 2) <= 1.5 && Math.abs(r.y + r.height / 2 - innerHeight / 2) <= 1.5; })()`;
const BESIDE = `(() => { const c = document.querySelector('.coach'); const b = document.querySelector('[data-tour=run]').getBoundingClientRect();
  const r = c.getBoundingClientRect(); const side = c.getAttribute('data-side');
  if (side === 'bottom') return r.bottom <= b.top + 0.5 && r.x <= b.right && r.right >= b.left;
  if (side === 'left') return r.left >= b.right - 0.5 && r.y <= b.bottom && r.bottom >= b.top; return false; })()`;
const INSIDE = "(() => { const r = document.querySelector('.coach').getBoundingClientRect(); return r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.width > 0; })()";

export const scenarios: Scenario[] = [
  {
    name: 'first run, tutorial: the card stays inside the window from 720 to 1440 wide',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: false });
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await systemMotion(page, false);
      await page.waitVisible(css('.coach'));
      await page.waitFor('full motion after viewport settling', "document.documentElement.dataset.motion === 'full' && !document.documentElement.classList.contains('resizing')");
      // The window's own buttons stay reachable: the dim does not cover the title bar, and the ring moves with a transform only.
      await page.waitFor('the title bar above the dim', "(() => { const e = document.elementFromPoint(innerWidth - 20, 14); return !!e && !!e.closest('.top'); })()");
      await page.waitFor('the ring', "document.querySelectorAll('.tour-ring').length === 1");
      const moves = "getComputedStyle(document.querySelector('.tour-ring')).transitionProperty";
      equal(await page.eval(moves), 'transform', 'what the ring animates');
      await systemMotion(page, true);
      equal(await page.eval(moves), 'none', 'reduced motion disables ring transitions');
      await systemMotion(page, false);
      for (let step = 0; step < 3; step++) {
        for (const [width, height] of [[1440, 900], [1100, 700], [899, 700], [800, 600], [720, 480]] as const) {
          await resize(page, width, height);
          await page.waitFor(`card ${step + 1} inside the ${width}x${height} window`, INSIDE);
          // Below 900 the sidebar is behind its button, so there is nothing to point at: the card is centred, with no ring.
          if (step === 1 && width < 900) await page.waitFor(`the Projects card centred, with no pointer, at ${width} px`, CENTRED);
          // Where the running tray shows, the card sits above it or beside it with its pointer on it; else it is centred.
          if (step === 2) await page.waitFor(`the Follow along card ${width < 900 ? 'centred' : 'beside the running tray'} at ${width} px`, width < 900 ? CENTRED : BESIDE);
          if (step === 1 && (width === 1100 || width === 720)) await shot(ctx, app, `b7-tour-2-at-${width}`);
        }
        if (step < 2) {
          await page.click(css('.coach .btn.primary'));
          await page.waitFor('the next card', `document.querySelector('.coach .coach-n')?.textContent === '${step + 2} of 3'`);
        }
      }
      await ctx.close(app);
    },
  },
  {
    name: 'settings redesign: the grouped pages, desktop and narrow appearance',
    async run(ctx) {
      startSettings(ctx, 'pt-BR');
      seedProject(ctx, 'Demo');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await resize(page, 1440, 900);
      await page.click((await page.named('button', 'settings.open')).exact());
      for (const [key, control, name] of [
        ['set.general', '[data-opt=set-language]', 'settings-redesign-general'],
        ['set.nav.browser', '#blocked-host', 'settings-redesign-browser'],
        ['set.subscriptions', '.acct', 'settings-redesign-models'],
        ['set.projects', '.pset-head', 'settings-redesign-projects'],
        ['set.appearance', '.s-prev', 'settings-redesign-appearance'],
      ] as const) {
        await page.click((await page.named('button', key)).exact());
        await page.waitVisible((await page.named('heading', key)).exact());
        await page.waitVisible(css(control));
        equal(await page.count(css('.s-main[data-motion-list]')), 0, 'the settings page is not animated');
        await shot(ctx, app, name);
      }
      // General scrolled to its end: the Storage group and the data folder row (the disk space fold is in About).
      await page.click((await page.named('button', 'set.general')).exact());
      await page.waitVisible(css('[data-opt=set-language]'));
      await page.eval("(() => { const s = document.querySelector('.s-main'); s.scrollTop = s.scrollHeight; })()");
      await page.waitVisible(css('[data-opt=set-storage-location]'));
      await shot(ctx, app, 'settings-redesign-general-storage');
      // A default model with effort levels brings the default effort row, offering the levels the model menu offers.
      await page.click((await page.named('button', 'set.subscriptions')).exact());
      await page.click(css('[data-opt=set-default-model] .model-chip'));
      await page.click(css('.model-menu .model-option').hasText('Haiku'));
      await page.waitVisible(css('[data-opt=set-default-effort]'));
      equal(await page.count(css('[data-opt=set-default-effort] option')), 3, 'the default effort offers the three levels of the model menu');
      await shot(ctx, app, 'settings-redesign-models-effort');
      await page.click((await page.named('button', 'set.appearance')).exact());
      await page.waitVisible(css('.s-prev'));
      await resize(page, 720, 700);
      await page.click((await page.named('button', 'look.manha.name')).exact());
      await page.click((await page.named('button', 'set.use')).exact());
      await page.waitFor('the light look', `${BASE} === 'manha'`);
      equal(await page.eval("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.s-main').scrollWidth <= document.querySelector('.s-main').clientWidth"),
        true, '720 px appearance has no horizontal overflow');
      await shot(ctx, app, 'settings-redesign-appearance-light-720');
      await page.press('Escape');
      await page.waitGone(css('.settings'));
      await ctx.close(app);
    },
  },
];
