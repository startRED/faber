// Ported from testkit/src/screen/settings.rs: what Settings says about the accounts and the usage limits.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { chatWithCli, chatWithFutureResets, OPEN_ACCOUNTS, openSection, openSettings, QUOTA_SHOWN, resize } from '../driver/elements.ts';
import { ask, equal, pause, QUESTION, type Scenario, startSettings } from '../driver/helpers.ts';
import { css, role } from '../driver/page.ts';

/** What the card of Claude in Accounts and limits says about the account. */
const CLAUDE_STATE = "document.querySelector('.acct[data-vendor=claude]')?.dataset.state";
const SHARES = "[...document.querySelectorAll('.acct[data-vendor=claude] .urow .share')].map((e) => e.childNodes[0].textContent).join(' ')";

export const scenarios: Scenario[] = [
  {
    name: 'an installed CLI that is signed out is not a connected account, and the section asks again each time it opens',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(chatWithCli(ctx, false));
      const { page } = app;
      await openSettings(page);
      await openSection(page, 'set.subscriptions');
      // The CLI is installed, and says nobody is signed in.
      await page.waitFor('Claude to be not connected', `(${CLAUDE_STATE}) === 'notConnected'`);
      // Signing in somewhere else; the section asks again the next time it opens.
      writeFileSync(path.join(ctx.sandbox.state, 'claude.signed-in'), 'true');
      await openSection(page, 'set.privacy');
      await openSection(page, 'set.subscriptions');
      await page.waitFor('Claude to be connected', `(${CLAUDE_STATE}) === 'connected'`);
      await ctx.close(app);
    },
  },
  {
    name: 'the quota in the sidebar opens Settings on the usage limits, and a reload shows the same figures',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(chatWithFutureResets(ctx));
      await ask(page, QUESTION);
      const actions = (await page.named('article', 'answer.label')).css('.actions');
      await page.waitVisible(actions);
      await page.waitFor('the quota to show', QUOTA_SHOWN);
      await page.click(css('.usage .vendor').hasText('Claude'));
      await page.waitVisible(await page.named('heading', 'set.subscriptions'));
      await page.eval(OPEN_ACCOUNTS);
      await page.waitFor('the usage rows', "document.querySelectorAll('.acct[data-vendor=claude] .urow').length > 0");
      equal(await page.eval(SHARES), '7% 47%', 'the figures at the usage limits');
      // A screen that loads again asks the engine and shows the same readings.
      await page.reload();
      await page.waitFor('the quota after a reload', QUOTA_SHOWN);
      // Quota is seeded before the remembered conversation's asynchronous snapshot has rendered.
      await page.waitVisible(actions);
      // DOM readiness can precede the new document's native pointer hit-test frame.
      await page.eval('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await openSettings(page);
      await openSection(page, 'set.subscriptions');
      await page.eval(OPEN_ACCOUNTS);
      await page.waitFor('the same figures', `(${SHARES}) === '7% 47%'`);
    },
  },
  {
    name: 'every section of Settings says its part: the accounts, the usage limits and what stays on this PC',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(chatWithCli(ctx, true));
      const { page } = app;
      await ask(page, QUESTION);
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      await page.waitFor('the quota to show', QUOTA_SHOWN);
      await openSettings(page);

      // General: language and system defaults.
      await page.waitVisible(await page.labelled('set.language'));
      equal(await page.count(role('switch')), 4, 'switches on General');
      equal(await page.isChecked(await page.named('switch', 'set.keepAwake')), true, 'keep awake defaults on');
      equal(await page.isChecked(await page.named('switch', 'set.autostart')), false, 'autostart defaults off');
      equal(await page.isChecked(await page.named('switch', 'set.previews')), false, 'previews default off');
      await ctx.shot(app, 'settings-general');

      // Notifications keep their defaults on their own page.
      await openSection(page, 'set.nav.notifications');
      for (const key of ['set.notifyMe', 'set.playSound']) equal(await page.isChecked(await page.named('switch', key)), true, 'notification defaults on');

      // Appearance: the six looks are drawn before the picture is taken.
      await openSection(page, 'set.appearance');
      await page.waitFor('the six looks to be drawn', "document.querySelectorAll('.preset .thumb .mini[style]').length === 6");
      await page.waitFor('the preview to wear the look', "getComputedStyle(document.querySelector('.pvbox .mini')).getPropertyValue('--bg').trim() === '#0e0e10'");
      await pause(0.8);
      await ctx.shot(app, 'settings-appearance');
      // The section scrolls in a 800 px window; a taller one shows all of it in one picture.
      await resize(page, 1280, 1160);
      await pause(0.5);
      await ctx.shot(app, 'settings-appearance-tall');
      // A narrow window stacks the preview under the controls: nothing sticks out sideways, and the bar of actions is there.
      await resize(page, 900, 700);
      await pause(0.5);
      equal(await page.eval("(() => { const m = document.querySelector('.s-main'); const p = document.querySelector('.s-prev').getBoundingClientRect(); const c = document.querySelector('.ap-main').getBoundingClientRect(); return document.documentElement.scrollWidth <= innerWidth && m.scrollWidth <= m.clientWidth && p.top >= c.bottom - 1; })()"),
        true, 'Appearance at 900 px wide: no sideways scroll, and the preview under the controls');
      await ctx.shot(app, 'settings-appearance-narrow');
      await page.cdp.call('Emulation.clearDeviceMetricsOverride');

      // Accounts and limits: one card per AI, Antigravity's too without agy. Claude is connected, Codex is not.
      await openSection(page, 'set.subscriptions');
      equal(await page.count(css('.acct')), 3, 'the accounts listed');
      await page.waitFor('Claude to be connected', `(${CLAUDE_STATE}) === 'connected'`);
      equal(await page.eval("document.querySelector('.acct[data-vendor=codex]').dataset.state"), 'notConnected', 'Codex is not connected');
      await page.eval(OPEN_ACCOUNTS);
      await page.waitFor('the usage rows', "document.querySelectorAll('.acct[data-vendor=claude] .urow').length > 0");
      equal(await page.eval(`JSON.stringify([...document.querySelectorAll('.acct[data-vendor=claude] .urow .share')].map((e) => e.childNodes[0].textContent))`),
        '["7%","47%"]', 'the shares of the two windows');
      equal(await page.eval(`JSON.stringify([...document.querySelectorAll('.acct[data-vendor=claude] .urow .uname')].map((e) => e.childNodes[0].textContent))`),
        '["5-hour limit","7-day limit"]', 'the windows');
      equal(await page.count(css('.acct[data-vendor=claude] [data-restore=manage-claude]')), 1, 'Manage accounts once, inside the open account');
      await ctx.shot(app, 'settings-accounts');

      // Privacy: three plain statements.
      await openSection(page, 'set.privacy');
      for (const id of ['telemetry', 'history', 'logins']) await page.waitVisible(css('.facts li').hasText(await page.textOf(`set.privacy.${id}`)));
      equal(await page.count(css('.facts li')), 3, 'the statements');
      await ctx.shot(app, 'settings-privacy');
    },
  },
];
