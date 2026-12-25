// Ported from testkit/src/screen/settings.rs: a look is a draft until "Use this look", and the account cards come and go
// without losing it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BASE, isDisabled, openSection, openSettings } from '../driver/elements.ts';
import { claudeChat, ensure, equal, eventually, pause, type Scenario, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

/** The background the preview panel draws with. */
const PREVIEW_BG = "getComputedStyle(document.querySelector('.pvbox .mini')).getPropertyValue('--bg').trim()";

export const scenarios: Scenario[] = [
  {
    name: 'a click waits for the target\'s rendered layout before sending one pointer click',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(claudeChat());
      await page.eval("(() => { const b = document.createElement('button'); b.id = 'layout-target'; b.style.cssText = 'position:fixed;left:300px;top:300px;width:80px;height:40px;z-index:9999'; b.onclick = () => window.__targetClicks = (window.__targetClicks ?? 0) + 1; b.scrollIntoView = () => requestAnimationFrame(() => { b.style.left = '600px'; }); document.body.append(b); window.__targetClicks = 0; })()");
      await page.click(css('#layout-target'));
      equal(await page.eval('window.__targetClicks'), 1, 'exactly one click reaches the target after its layout changes');
      await page.eval("(() => { const b=document.querySelector('#layout-target'); b.style.left='300px'; b.scrollIntoView=()=>{}; b.onpointerenter=()=>{if(!window.__hoverMoved){window.__hoverMoved=true;b.style.left='600px'}}; window.__targetClicks=0; })()");
      await page.click(css('#layout-target'));
      equal(await page.eval('window.__targetClicks'), 1, 'one click reaches the target after pointer entry changes its layout');
    },
  },
  {
    name: 'a look is a draft: the page wears it only after Use this look, and Back to default undoes it',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(claudeChat());
      await openSettings(page);
      await openSection(page, 'set.appearance');
      await page.waitFor('the preview to wear Dark Room', `${PREVIEW_BG} === '#0e0e10'`);
      const apply = await page.named('button', 'set.use');
      equal(await isDisabled(page, apply), true, 'Use this look with nothing to use');
      const [pending, applied] = [await page.textOf('set.previewPending'), await page.textOf('set.previewApplied')];
      equal(await page.innerText(css('.s-prev .ph small')), applied, 'the preview of the look on the page');

      // Morning: the preview wears it, the page does not.
      const morning = await page.named('button', 'look.manha.name');
      await page.click(morning);
      await page.waitFor('the preview to wear Morning', `${PREVIEW_BG} === '#f3f5f0'`);
      equal(await page.eval(BASE), 'sala', 'the page while the look is a draft');
      equal(await page.eval("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()"), '#0e0e10', "the page's background");
      equal(await page.innerText(css('.s-prev .ph small')), pending, 'the preview says it is not applied');
      equal(await isDisabled(page, apply), false, 'Use this look with a draft');

      // Back to default undoes the draft.
      await page.click(await page.named('button', 'set.reset'));
      await page.waitFor('the preview to wear Dark Room', `${PREVIEW_BG} === '#0e0e10'`);
      equal(await page.attr(await page.named('button', 'look.sala.name'), 'aria-pressed'), 'true', 'Dark Room is chosen again');
      equal(await isDisabled(page, apply), true, 'Use this look after Back to default');

      // Morning again, this time used.
      await page.click(morning);
      await page.waitFor('the preview to wear Morning', `${PREVIEW_BG} === '#f3f5f0'`);
      await page.click(apply);
      await page.waitFor('the page to wear Morning', `${BASE} === 'manha'`);
      await page.waitFor('the preview to say it is applied', `document.querySelector('.s-prev .ph small').textContent === ${JSON.stringify(applied)}`);
      equal(await isDisabled(page, apply), true, 'Use this look once it is used');
      const file = path.join(ctx.sandbox.data, 'settings.json');
      await eventually('the look to reach settings.json', 15_000, () => readFileSync(file, 'utf8').includes('"base": "manha"'));
    },
  },
  {
    name: 'an accent too close to a meaning colour is refused in words, and the draft goes back',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await openSettings(page);
      await openSection(page, 'set.appearance');
      await page.waitFor('the preview to wear Dark Room', `${PREVIEW_BG} === '#0e0e10'`);
      const hex = await page.labelled('set.hexLabel');
      const value = "document.querySelector('.hex').value";
      const before = JSON.stringify(await page.eval(value));

      // Amber means "needs you": an accent next to it is refused, and the draft is what it was.
      await page.fill(hex, '#f0a030');
      await page.pressOn(hex, 'Enter');
      await page.waitVisible(css('.ap-msg').hasText(await page.textOf('error.look.nearAmber')));
      await page.waitFor('the field to go back', `${value} === ${before}`);
      equal(await isDisabled(page, await page.named('button', 'set.use')), true, 'Use this look after a refused accent');
      equal(await page.eval(BASE), 'sala', 'the page after a refused accent');
      await pause(0.4);
      await ctx.shot(app, 'settings-accent-refused');

      // Something that is not a colour gets its own sentence.
      await page.fill(hex, 'banana');
      await page.pressOn(hex, 'Enter');
      await page.waitVisible(css('.ap-msg').hasText(await page.textOf('set.hexInvalid')));
      await page.waitFor('the field to go back', `${value} === ${before}`);

      // A colour in the short form is read, drawn, and can be used.
      await page.fill(hex, '36C');
      await page.pressOn(hex, 'Enter');
      await page.waitFor('the field to show the colour', `${value} === '#3366cc'`);
      await page.waitFor('Use this look to be allowed', "!document.querySelector('.ap-bar .btn.primary').disabled");
      ensure((await page.innerText(css('.ap-msg'))) === '', 'the sentence of the refusal should be gone');
    },
  },
  {
    name: 'the account cards open from Settings, and Close brings Settings back with the look not yet used',
    async run(ctx) {
      startSettings(ctx, 'en');
      const { page } = await ctx.launch(claudeChat());
      await openSettings(page);
      await openSection(page, 'set.appearance');
      const morning = await page.named('button', 'look.manha.name');
      await page.click(morning);
      await page.waitFor('the preview to wear Morning', `${PREVIEW_BG} === '#f3f5f0'`);
      await openSection(page, 'set.subscriptions');
      // Manage accounts sits inside the opened account (board 6-22 keeps the rows bare).
      await page.eval("document.querySelector('.acct[data-vendor=claude] .acct-head button[aria-expanded=false]').click()");
      await page.click(await page.named('button', 'set.openSetup'));
      const cards = await page.named('heading', 'setup.title');
      await page.waitVisible(cards);
      equal(await page.count(css('.settings')), 0, 'Settings while the cards are open');
      // The window's own Close button has the same name, so the one asked for is looked for inside the dialog.
      await page.click(css('.fr-stage').role('button', await page.textOf('setup.close')).exact());
      // Settings is back on the section it left, with the look still a draft.
      await page.waitVisible(await page.named('heading', 'set.subscriptions'));
      // Focus goes back to the account Manage accounts was opened from (its View account; the account is drawn closed again).
      await page.waitFor("focus on the account's View account", "document.activeElement?.dataset.restore === 'acct-claude'");
      equal(await page.eval(BASE), 'sala', 'the page after the cards');
      await openSection(page, 'set.appearance');
      equal(await page.attr(morning, 'aria-pressed'), 'true', 'the draft after the cards');
      await page.waitFor('the preview to wear Morning', `${PREVIEW_BG} === '#f3f5f0'`);
      equal(await isDisabled(page, await page.named('button', 'set.use')), false, 'Use this look after the cards');
      // Esc leaves Settings and drops the draft.
      await page.press('Escape');
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      equal(await page.eval(BASE), 'sala', 'the page after leaving Settings');
    },
  },
];
