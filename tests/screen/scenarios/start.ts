// Ported from testkit/src/screen/app.rs: what a person sees when the app opens.
import { css } from '../driver/page.ts';
import { claudeChat, ensure, equal, noCli, type Scenario, startSettings } from '../driver/helpers.ts';

const hasVersion = /v\d+\.\d+\.\d/;

export const scenarios: Scenario[] = [
  {
    name: 'the app opens on an empty chat and fits the window',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      // The version left the sidebar: it is the tooltip of the Settings button.
      equal(await page.count(css('.version')), 0, 'the sidebar names no version');
      const hint = (await page.attr(css('.side-foot [data-restore=settings]'), 'title')) ?? '';
      ensure(hasVersion.test(hint), `the Settings button should carry the version, it says ${JSON.stringify(hint)}`);
      equal(await page.eval('document.documentElement.scrollHeight > innerHeight'), false, 'the window should not scroll as a whole');
      // No system title bar: the top bar carries the window buttons and drags the window.
      for (const key of ['window.minimize', 'window.maximize', 'window.close']) await page.waitVisible((await page.named('button', key)).exact());
      equal(await page.attr(css('header.top'), 'data-tauri-drag-region'), '', 'the top bar drags the window');
      await ctx.shot(app, 'home');
    },
  },
  {
    name: 'with no AI installed, the app says what to do',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(noCli());
      const title = await page.named('heading', 'empty.noAiTitle');
      await page.waitVisible(title);
      const body = await page.innerText(css('.empty p'));
      equal(body, await page.textOf('empty.noAiBody'), 'the empty state says what to do');
      // The line never names a path through Settings (its sections are renamed over time): the one button goes there.
      ensure(!body.includes('Settings') && !body.includes(await page.textOf('set.subscriptions')), `it should not name a Settings path: ${body}`);
      equal(await page.count(css('.empty button')), 1, 'one button');
      ensure(!['reopen', 'restart', 'relaunch'].some((word) => body.toLowerCase().includes(word)), `it should not ask to restart: ${body}`);
      // There is nothing to type into: no composer, so no permission line or model choice either.
      equal(await page.count(css('.composer')), 0, 'no composer with no AI');
      // Projects says the same, not "Add project folder" for a folder no AI could work in.
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.waitVisible(title);
      equal(await page.count(css('.projects-root')), 0, 'no project picker with no AI');
      equal(await page.count(css('.composer')), 0, 'no composer in Projects with no AI');
    },
  },
];
