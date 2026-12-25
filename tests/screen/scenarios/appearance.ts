// Ported from testkit/src/screen/app.rs: the name, the language and the look a person chose.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { css, label } from '../driver/page.ts';
import { claudeChat, ensure, equal, eventually, openAppearance, pickLook, type Scenario, startSettings, useLook } from '../driver/helpers.ts';

export const scenarios: Scenario[] = [
  {
    name: 'the sidebar footer shows the name the person gave, above the accounts',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: true, userName: 'Erick' });
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      // The name left the sidebar footer and the home title (board 2-04); Settings, General, keeps it.
      await page.waitVisible(css('h1.hello').hasText('What shall we build today?'));
      equal(await page.count(css('h1.hello').hasText('Erick')), 0, 'the home title names the person');
      equal(await page.count(css('.side-foot .who')), 0, 'the sidebar footer names the person');
      await ctx.shot(app, 'sidebar-name');
      await page.click(css('.side-foot').role('button', await page.textOf('settings.open')).exact());
      await page.waitFor('the name in Settings',
        "[...document.querySelectorAll('input.field')].some((i) => i.value === 'Erick' && i.getAttribute('aria-labelledby') === 'set-name-name')");
    },
  },
  {
    name: 'the screen speaks the chosen language and switches at once',
    async run(ctx) {
      startSettings(ctx, 'pt-BR');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.waitVisible(await page.named('heading', 'empty.chatTitle', 'pt-BR'));
      equal(await page.eval('document.documentElement.lang'), 'pt-BR', 'the page language');
      await ctx.shot(app, 'home-pt-BR');
      await page.click((await page.named('button', 'settings.open', 'pt-BR')).exact());
      await page.selectOption(label(await page.textOf('set.language', 'pt-BR')), 'es');
      await page.waitVisible(await page.named('heading', 'set.general', 'es'));
      equal(await page.eval('document.documentElement.lang'), 'es', 'the page language after the switch');
    },
  },
  {
    name: 'an appearance saved by an older Faber starts on Dark Room, and Settings can still change the look',
    async run(ctx) {
      // What the Mono design saved: none of these fields exist in the new shape, so the whole value is unusable.
      ctx.writeSettings({
        language: 'en', setup: 'done', tutorialDone: true,
        appearance: { mode: 'dark', accent: 'mono', ui: 'geistmono', read: 'geist', density: 'comfortable', corners: 'round' },
      });
      const { page } = await ctx.launch(claudeChat());
      // The screen starts in the default look and asks nothing: the first run is done.
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      equal(await page.eval('document.documentElement.dataset.base'), 'sala', 'the look of an old appearance');
      await openAppearance(page);
      // A card keeps the density, which an old value would have carried into the save and had refused.
      await pickLook(page, 'oficina');
      await page.click(await page.named('button', 'set.densityCompact'));
      await useLook(page);
      await page.waitFor('compact density', "parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dens')) === 0.8");
      // Reduced motion keeps short fades only: no thumb travel and no fade longer than 120 ms.
      await page.click(await page.named('button', 'look.motion.reduced'));
      await useLook(page);
      await page.waitFor('reduced motion', "document.documentElement.dataset.motion === 'reduced'");
      // The effect switches sit in the closed Advanced fold.
      await page.click(await page.named('button', 'set.advanced'));
      await page.waitVisible(css('.sw2'));
      const seen = await page.eval<{ travels: boolean; longest: number }>(`(() => {
        const thumb = getComputedStyle(document.querySelector('.sw2'), '::after');
        const longest = (e) => Math.max(...getComputedStyle(e).transitionDuration.split(', ').map(parseFloat));
        return { travels: thumb.transitionProperty.includes('transform') || thumb.transitionProperty === 'all', longest: Math.max(longest(document.querySelector('.sw2')), longest(document.querySelector('.preset .thumb')), longest(document.querySelector('.btn, .item')), parseFloat(thumb.transitionDuration)) };
      })()`);
      equal(seen.travels, false, 'the switch thumb travels in reduced motion');
      ensure(seen.longest <= 0.12 + 1e-9, `a fade lasts longer than 120 ms: ${seen.longest}`);
      const file = path.join(ctx.sandbox.data, 'settings.json');
      await eventually('the choices to reach settings.json', 15_000, () => {
        const text = readFileSync(file, 'utf8');
        return ['"base": "oficina"', '"density": 0.8', '"motion": "reduced"'].every((part) => text.includes(part));
      });
    },
  },
];
