// Ported from testkit/src/screen/first_run.rs: the first run's one screen, the tutorial that follows, and what stays out
// of the way once it is over.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { type Ctx, fixtures, type Opened } from '../driver/app.ts';
import { resize, saved, settingsFile } from '../driver/elements.ts';
import { claudeChat, ensure, equal, noCli, pause, type Scenario } from '../driver/helpers.ts';
import { css, type Page } from '../driver/page.ts';

const profile = (id: string) => css(`.profiles [data-profile='${id}']`);

/** The primary button of the footer must be inside the window, at 1440x900 and at the smallest window. */
async function buttonInView(page: Page): Promise<void> {
  for (const [width, height] of [[1440, 900], [720, 480]] as const) {
    await resize(page, width, height);
    equal(await page.eval("(() => { const r = document.querySelector('.first-foot .btn.primary').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })()"),
      true, `the primary button inside a ${width}x${height} window`);
    equal(await page.eval("(() => { const foot = document.querySelector('.first-foot').getBoundingClientRect(); const picks = [...document.querySelectorAll('.profiles .pick')]; return picks.length === 3 && picks.every((pick) => { const r = pick.getBoundingClientRect(); return r.top >= 0 && r.bottom <= foot.top && r.left >= 0 && r.right <= innerWidth; }); })()"),
      true, `the three profiles visible above the footer in a ${width}x${height} window`);
  }
  await resize(page, 1440, 900);
}

/** A screenshot once the screen has stopped moving: cards fade in and the ring travels for about half a second. */
async function shot(ctx: Ctx, app: Opened, name: string): Promise<void> {
  await pause(0.7);
  await ctx.shot(app, name);
}

const focusOnNext = async (page: Page) =>
  ensure(await page.eval("document.activeElement === document.querySelector('.coach .btn.primary')"), "focus should start on the card's Next button");
const focusInCard = async (page: Page, message: string) =>
  ensure(await page.eval("!!document.activeElement && !!document.activeElement.closest('.coach')"), message);
const card = (page: Page, n: string) => page.waitFor(`card ${n}`, `document.querySelector('.coach .coach-n')?.textContent === '${n}'`);

async function skipTour(page: Page): Promise<void> {
  await page.waitVisible(css('.coach'));
  await page.press('Escape');
  await page.waitGone(css('.tour'));
}

export const scenarios: Scenario[] = [
  {
    name: 'first run: one screen, one question, a focused heading, and no way out but its buttons',
    async run(ctx) {
      ctx.writeSettings({ language: 'en' });
      const app = await ctx.launch(noCli());
      const { page } = app;
      await resize(page, 1440, 900);
      const heading = await page.named('heading', 'first.start.title');
      await page.waitVisible(heading);
      equal(await page.count(css('.stepper, .fr-top')), 0, 'no steps: one screen');
      equal(await page.innerText(css('.top-label')), await page.textOf('first.label'), 'the title bar names the screen');
      equal(await page.count(css('.shell')), 0, 'the first run has no sidebar or shell');
      equal(await page.eval('document.activeElement && document.activeElement.id'), 'fr-title', 'focus starts on the heading');
      equal(await page.count(css('.profiles [role=radio]')), 3, 'the three profiles');
      equal(await page.attr(profile('browser'), 'aria-checked'), 'true', 'Chat and browser starts picked');
      const access = await page.textOf('access.level.dontAsk');
      ensure((await page.innerText(css('.first-foot'))).includes(access), `the foot names the default access, ${access}`);
      const allows = await page.textOf('set.permissions.dontAsk.line');
      ensure((await page.innerText(css('.first-foot'))).includes(allows), `the foot says what it allows, ${allows}`);
      // The account cards are folded, and nothing of them is in the page until opened.
      equal(await page.count(css('.first-install')), 0, 'the cards while folded');
      await buttonInView(page);
      await shot(ctx, app, 'b7-first');
      await page.click(await page.named('button', 'first.customize'));
      await page.waitVisible(css('.first-install .picks'));
      equal(await page.count(css('.first-install .pick')), 3, 'the three AIs inside Customize installation');
      await shot(ctx, app, 'b7-first-customize');
      // Esc and the shell's shortcuts do nothing here: the buttons are the only way on.
      for (const chord of ['Escape', 'Control+n', 'Control+,', 'Control+.']) await page.press(chord);
      await page.waitVisible(heading);
      equal(await page.count(css('.shell, .settings')), 0, 'a shortcut must not open anything behind the first run');
      // Tab never leaves the dialog.
      for (let i = 0; i < 12; i++) {
        await page.press('Tab');
        equal(await page.eval("!!document.activeElement.closest('.fr-stage')"), true, 'Tab stays in the first run');
      }
      equal(settingsFile(ctx).setup ?? null, null, 'nothing is saved before Continue');
      await ctx.close(app);
    },
  },
  {
    name: 'first run, keyboard only: arrows pick a profile, Enter continues, and the receipt names what Faber decided',
    async run(ctx) {
      ctx.writeSettings({ language: 'en' });
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.waitVisible(await page.named('heading', 'first.start.title'));
      // Tab goes from the heading to the picked card; the arrows move the pick, and Enter continues with it.
      await page.press('Tab');
      equal(await page.eval('document.activeElement.dataset.profile'), 'browser', 'Tab lands on the picked card');
      await page.press('ArrowDown');
      equal(await page.attr(profile('tools'), 'aria-checked'), 'true', 'Down picks the next card');
      await page.press('ArrowUp');
      await page.press('ArrowUp');
      equal(await page.attr(profile('chat'), 'aria-checked'), 'true', 'Up twice picks Chat only');
      equal(await page.eval('document.activeElement.dataset.profile'), 'chat', 'focus follows the pick');
      await page.press('Enter');
      await page.waitVisible(css('.coach'));
      await saved(ctx, 'the first run to be saved', (s) => s.setup === 'done' && s.profile === 'chat' && s.tutorialDone === false);
      // The tutorial: Space presses Next, Tab stays on the card, the shortcuts of the shell do nothing, Esc skips.
      await focusOnNext(page);
      await page.press('Space');
      await card(page, '2 of 3');
      await focusOnNext(page);
      await page.press('Shift+Tab');
      await focusInCard(page, 'Shift+Tab left the tutorial card');
      await page.press('Control+n');
      await page.press('Control+,');
      equal(await page.count(css('.settings')), 0, 'Settings stays closed under the tutorial');
      await page.press('Escape');
      await page.waitGone(css('.tour'));
      await page.waitFor('focus back in the composer', "document.activeElement === document.querySelector('.composer textarea')");
      await saved(ctx, "the tutorial's end to be saved", (s) => s.tutorialDone === true);
      await page.waitVisible(css('.first-receipt'));
      const receipt = await page.innerText(css('.first-receipt'));
      // The card says what Faber decided: the profile, the model, the access and the copy per conversation.
      ensure(['Profile', 'Model', 'Auto', 'Access', 'Full access', 'A separate copy per conversation'].every((word) => receipt.includes(word)), `receipt omits what Faber decided: ${receipt}`);
      ensure(receipt.includes('Adjust profile'), `receipt has no way into the profile in Settings: ${receipt}`);
      await page.waitFor('the tutorial card to leave', "!document.querySelector('.motion-exit')");
      await ctx.shot(app, 'first-run-receipt');
      // The profile is in Settings, to change later.
      await page.press('Control+,');
      await page.waitVisible(css('[data-opt=set-profile]'));
      // Board 6-20: the row says the profile in use, and its button changes it.
      equal(await page.eval("document.querySelector('[data-opt=set-profile] .st-hint').textContent"), await page.textOf('first.profile.chat'), 'Settings shows the profile');
      await ctx.close(app);
    },
  },
  {
    name: 'first run, tutorial: a beginner gets three cards, focus stays on the card and finishing is saved',
    async run(ctx) {
      ctx.writeSettings({ language: 'en' });
      let app = await ctx.launch(claudeChat());
      let { page } = app;
      await resize(page, 1440, 900);
      await page.waitVisible(await page.named('heading', 'first.start.title'));
      await page.click(await page.named('button', 'first.continue'));
      await page.waitGone(css("[data-screen='first']"));
      await page.waitVisible(css('.coach'));
      equal(await page.innerText(css('.coach .coach-n')), '1 of 3', "the first card's place");
      const next = await page.named('button', 'tour.next');
      await focusOnNext(page);
      // The screen behind the card is out of reach for the keyboard and for assistive technology.
      equal(await page.eval("document.querySelector('.shell').inert"), true, 'the shell is inert behind the tutorial');
      equal(await page.eval("document.querySelector('.coach').getAttribute('aria-modal')"), 'true', 'a modal dialog');
      for (let i = 0; i < 6; i++) {
        await page.press('Tab');
        await focusInCard(page, 'Tab left the tutorial card');
      }
      await page.press('Shift+Tab');
      await focusInCard(page, 'Shift+Tab left the tutorial card');
      // The shell's own shortcuts do nothing under it.
      await page.press('Control+n');
      await page.press('Control+,');
      equal(await page.count(css('.settings')), 0, 'Settings stays closed under the tutorial');
      equal(await page.count(css('[role=dialog]')), 1, 'the card is the only dialog');
      await shot(ctx, app, 'b7-tour-1');
      await page.click(next);
      await card(page, '2 of 3');
      equal(await page.eval("document.activeElement === document.querySelector('.coach .btn.primary')"), true, 'focus starts on Next again');
      await shot(ctx, app, 'b7-tour-2');
      await page.click(next);
      await card(page, '3 of 3');
      // The last card has Got it and no Skip.
      equal(await page.count(await page.named('button', 'tour.skip')), 0, 'no Skip on the last card');
      await shot(ctx, app, 'b7-tour-3');
      await page.click(await page.named('button', 'tour.finish'));
      await page.waitGone(css('.tour'));
      equal(await page.eval("document.querySelector('.shell').inert"), false, 'the shell is usable again');
      // Focus goes back to a field the person can type in.
      await page.waitFor('focus back in the composer', "document.activeElement === document.querySelector('.composer textarea')");
      await saved(ctx, 'tutorialDone to be saved', (s) => s.tutorialDone === true && s.experience == null);
      await ctx.close(app);

      // The next launch has no tutorial, and no first-run step either.
      app = await ctx.launch(claudeChat());
      page = app.page;
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      await pause(0.5);
      equal(await page.count(css('.tour, .fr-stage')), 0, 'nothing of the first run on the next launch');
      await ctx.close(app);
    },
  },
  {
    name: 'first run, tutorial: someone experienced gets two cards, and Esc skips them',
    async run(ctx) {
      // The answer to "Do you already use AI?" now lives in Settings > General; a first run left to teach reads it.
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, experience: 'experienced', tutorialDone: false });
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.waitVisible(css('.coach'));
      equal(await page.innerText(css('.coach .coach-n')), '1 of 2', "the first card's place");
      const first = await page.innerText(css('.coach'));
      ensure(first.includes(await page.textOf('tour.auto.title')), `an experienced person starts with Auto: ${first}`);
      await shot(ctx, app, 'b7-tour-experienced-1');
      await page.click(await page.named('button', 'tour.next'));
      await card(page, '2 of 2');
      await shot(ctx, app, 'b7-tour-experienced-2');
      // Esc on the last card ends it the same way as the button.
      await page.press('Escape');
      await page.waitGone(css('.tour'));
      await saved(ctx, 'tutorialDone to be saved', (s) => s.tutorialDone === true && s.experience === 'experienced');
      await ctx.close(app);
    },
  },
  {
    name: 'first run, tutorial: waits for an AI, then comes once and never again',
    async run(ctx) {
      // The first run asked for the tutorial, but no AI is connected: nothing teaches the composer yet.
      ctx.writeSettings({ language: 'en', setup: 'skipped', appearance: { base: 'sala' }, tutorialDone: false });
      let app = await ctx.launch(noCli());
      await app.page.waitVisible(await app.page.named('heading', 'empty.noAiTitle'));
      await pause(0.5);
      equal(await app.page.count(css('.tour')), 0, 'no tutorial without an AI');
      await shot(ctx, app, 'b7-no-ai');
      await ctx.close(app);
      // With an AI it begins, and Skip ends it for good.
      app = await ctx.launch(claudeChat());
      await app.page.waitVisible(css('.coach'));
      await app.page.click(await app.page.named('button', 'tour.skip'));
      await app.page.waitGone(css('.tour'));
      await saved(ctx, 'tutorialDone to be saved', (s) => s.tutorialDone === true);
      await ctx.close(app);
      app = await ctx.launch(claudeChat());
      await app.page.waitVisible(await app.page.named('heading', 'empty.chatTitle'));
      await pause(0.5);
      equal(await app.page.count(css('.tour')), 0, 'a skipped tutorial never comes back');
      await ctx.close(app);
    },
  },
  {
    name: 'reconnecting an account later is a plain dialog and restarts nothing of the first run',
    async run(ctx) {
      // A finished first run that asked for the tutorial, with no AI connected.
      const kept = { base: 'oficina', textSize: 16 };
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: kept, experience: 'experienced', tutorialDone: false });
      const app = await ctx.launch(noCli());
      const { page } = app;
      const connect = await page.named('button', 'empty.noAiButton');
      const heading = await page.named('heading', 'setup.title');
      await page.click(connect);
      await page.waitVisible(heading);
      equal(await page.count(css('.top-label')), 0, 'no first-run label outside the first run');
      // The window's own Close button has the same name, so the one asked for is looked for inside the dialog.
      const close = css('.fr-stage').role('button', await page.textOf('setup.close')).exact();
      await page.waitVisible(close);
      await shot(ctx, app, 'b7-manage');
      // Esc closes it, and Close closes it too; neither hands over to the first run.
      await page.press('Escape');
      await page.waitGone(heading);
      // Focus goes back to the button that opened the dialog, whichever way it closed.
      const onConnect = "document.activeElement === document.querySelector('[data-restore=connect]')";
      await page.waitFor('focus back on the Connect button after Esc', onConnect);
      await page.click(connect);
      await page.waitVisible(heading);
      await page.click(close);
      await page.waitGone(heading);
      await page.waitFor('focus back on the Connect button after Close', onConnect);
      await page.waitVisible(await page.named('heading', 'empty.noAiTitle'));
      equal(await page.count(css('.fr-stage')), 0, 'closing must not hand over to the first run');
      // Closing saves the setup choice and nothing else: the look, the answer and the tutorial's state are as they were.
      await saved(ctx, 'the setup choice to be saved', (s) => s.setup === 'done' && isDeepStrictEqual(s.appearance, kept) && s.experience === 'experienced' && s.tutorialDone === false);
      await ctx.close(app);
    },
  },
  {
    name: 'first run, tutorial: an installed CLI that is signed out starts none, and signing in does',
    async run(ctx) {
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: false });
      // Installed, but the CLI says nobody is signed in: there is no marker file yet.
      const app = await ctx.launch({ claude: 'fake', codex: 'off', recording: path.join(fixtures, 'setup', 'claude.setup.json') });
      const { page } = app;
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      await pause(1);
      equal(await page.count(css('.tour')), 0, 'no tutorial for an AI that is signed out');
      ensure(settingsFile(ctx).tutorialDone === false, 'the tutorial is still to come');
      // Signing in elsewhere, then closing Settings: the next look at the account says it is connected.
      writeFileSync(path.join(ctx.sandbox.state, 'claude.signed-in'), 'true');
      await page.press('Control+,');
      await page.waitVisible(css('.settings'));
      await page.press('Escape');
      await skipTour(page);
      await ctx.close(app);
    },
  },
];
