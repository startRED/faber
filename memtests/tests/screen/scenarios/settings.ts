// Ported from testkit/src/screen/app.rs: a setting the disk refuses to keep.
import { chmodSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { css } from '../driver/page.ts';
import { claudeChat, ensure, equal, openAppearance, pause, type Scenario, startSettings, useLook } from '../driver/helpers.ts';

export const scenarios: Scenario[] = [
  {
    name: 'a settings save that fails changes nothing, says why, and works again once the disk does',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await openAppearance(page);
      const base = 'document.documentElement.dataset.base';
      equal(await page.eval(base), 'sala', 'the first look');
      // Windows refuses a rename over a read-only file, so every save of settings.json fails while the old file stays valid,
      // whatever the engine calls its temporary file.
      const file = path.join(ctx.sandbox.data, 'settings.json');
      chmodSync(file, 0o444);
      const morning = await page.named('button', 'look.manha.name');
      await page.click(morning);
      // Choosing a look saves nothing, so there is nothing to refuse yet: the alert comes with "Use this look".
      equal(await page.count(css('.toast')), 0, 'an alert before anything was saved');
      await useLook(page);
      const toast = css('.toast[role=alert]');
      await page.waitVisible(toast);
      const sentence = await page.textOf('error.settings.saveFailed');
      ensure((await page.innerText(toast)).includes(sentence), `the alert should say ${sentence}`);
      equal(await page.eval(base), 'sala', 'the look after a failed save');
      // The draft stays, so the person can try again.
      equal(await page.attr(morning, 'aria-pressed'), 'true', 'the card of the look that was not saved');
      await pause(0.6);
      await ctx.shot(app, 'settings-save-failed');
      // A switch moves before its save is answered; a refused save puts it back.
      await page.click(await page.named('button', 'set.nav.notifications'));
      const notify = await page.named('switch', 'set.notifyMe');
      const before = await page.isChecked(notify);
      await page.click(notify);
      await page.waitFor('the switch to be put back', `document.querySelector('#set-notify-switch').checked === ${before}`);
      const written = readFileSync(file, 'utf8');
      ensure(!written.includes('manha') && !written.includes(`"notifications": ${!before}`), `settings.json should be as it was: ${written}`);
      // Once the disk works again the same draft saves, and the alert goes away.
      chmodSync(file, 0o666);
      await page.click(await page.named('button', 'set.appearance'));
      equal(await page.attr(morning, 'aria-pressed'), 'true', 'the draft after a visit to another section');
      await useLook(page);
      await page.waitFor('the Morning look', `${base} === 'manha'`);
      await page.waitFor('the alert to go', "!document.querySelector('.toast')");
    },
  },
];
