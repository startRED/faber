// Ported from testkit/src/screen/first_run.rs: the one question of the first run, and what it saves.
import { chmodSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { hold, holdFromStart } from '../driver/hold.ts';
import { isDisabled, saved, settingsFile } from '../driver/elements.ts';
import { claudeChat, ensure, equal, pause, type Scenario, seedConversation } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const profile = (id: string) => css(`.profiles [data-profile='${id}']`);

export const scenarios: Scenario[] = [
  {
    name: 'first run: a refused save keeps the question open with the error, and starts no tutorial',
    async run(ctx) {
      ctx.writeSettings({ language: 'en' });
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      const heading = await page.named('heading', 'first.start.title');
      await page.waitVisible(heading);
      await page.click(profile('tools'));
      // Windows refuses a rename over a read-only file, so every save of settings.json fails while the old file stays valid,
      // whatever the engine calls its temporary file.
      const file = path.join(ctx.sandbox.data, 'settings.json');
      const before = readFileSync(file, 'utf8');
      chmodSync(file, 0o444);
      const go = await page.named('button', 'first.continue');
      await page.click(go);
      const toast = css('.toast[role=alert]');
      await page.waitVisible(toast);
      const sentence = await page.textOf('error.settings.saveFailed');
      ensure((await page.innerText(toast)).includes(sentence), `the alert should say ${sentence}`);
      // The question stays open, can be used again, and nothing was saved or started.
      await page.waitVisible(heading);
      await page.waitEnabled(go);
      equal(await page.attr(profile('tools'), 'aria-checked'), 'true', 'the pick stays');
      await pause(0.5);
      equal(await page.count(css('.coach')), 0, 'no tutorial after a refused save');
      const text = readFileSync(file, 'utf8');
      ensure(text === before && !text.includes('tutorialDone') && !text.includes('profile'), `settings.json should be as it was: ${text}`);
      // Once the disk works again, the same Continue saves and the tutorial starts.
      chmodSync(file, 0o666);
      await page.click(go);
      await page.waitGone(heading);
      await page.waitVisible(css('.coach'));
      await saved(ctx, 'the first run to be saved', (s) => s.profile === 'tools' && s.setup === 'done' && s.tutorialDone === false);
      await ctx.close(app);
    },
  },
  {
    name: 'first run: while the save is on its way the profiles and Continue are shut, and the tutorial follows it',
    async run(ctx) {
      ctx.writeSettings({ language: 'en' });
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      const heading = await page.named('heading', 'first.start.title');
      await page.waitVisible(heading);
      await hold(page, 'save_settings', 2500);
      const go = await page.named('button', 'first.continue');
      await page.click(go);
      // The save is on its way: a pick made now would be lost to it, and a second Continue would save twice.
      equal(await isDisabled(page, go), true, 'Continue while the save is on its way');
      equal(await page.eval("document.querySelector('.profiles').inert"), true, 'the profiles');
      await page.waitGone(heading);
      await page.waitVisible(css('.coach'));
      await ctx.close(app);
    },
  },
  {
    name: 'first run, tutorial: a remembered conversation that is still opening never gets the tutorial over it',
    async run(ctx) {
      seedConversation(ctx, 'old', 'An old chat', undefined, 1_790_000_000_000);
      ctx.writeSettings({ language: 'en', setup: 'done', appearance: { base: 'sala' }, tutorialDone: false });
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.waitVisible(css('.coach'));
      // The window remembers the old conversation, and from now on its snapshot takes 8 s to arrive, from the first frame on.
      await page.eval("localStorage.setItem('faber.place', JSON.stringify({ area: 'chat', id: 'old' }))");
      await holdFromStart(page, 'open', 8000);
      await page.reload();
      await page.waitFor('the page to start over with the hold in place', "String(MessagePort.prototype.postMessage).includes('setTimeout')");
      // The check of the account takes a moment; the tutorial must not start while the conversation is still on its way.
      for (let i = 0; i < 25; i++) {
        equal(await page.count(css('.tour')), 0, 'no tutorial over a conversation that is still opening');
        await pause(0.2);
      }
      await page.waitVisible(css('article').hasText('An old chat: the answer'));
      await pause(0.5);
      equal(await page.count(css('.tour')), 0, 'no tutorial over the opened conversation');
      ensure(settingsFile(ctx).tutorialDone === false, 'the tutorial is still to come');
      await ctx.close(app);
    },
  },
];
