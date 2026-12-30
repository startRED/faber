// Ported from testkit/src/screen/app.rs: long threads, long replies, large changes and many commands stay within the budget.
import { ask, claudeChat, ensure, equal, pause, QUESTION, type Scenario, startSettings } from '../driver/helpers.ts';
import { longRecording } from './opening.ts';

/** R630. How much the reply may grow by is the limit that stays. */
const BUDGET_MB = 500;

export const scenarios: Scenario[] = [
  {
    name: "a long answer streaming hundreds of steps keeps the screen's memory flat",
    async run(ctx) {
      const STEPS = 600;
      /** What the app may grow by once the reply streams at full pace: the steps themselves take a few MB on screen. */
      const GROWTH_MB = 40;
      /** Readings of 3 s before it does: the engine opens its worker thread (src/lib/workers.ts) in the first ones, 40 to 60 MB
       * that a longer reply does not add to. Three quarters of the steps come after it. */
      const SETTLED = 4;
      startSettings(ctx, 'en');
      const app = await ctx.launch({ ...claudeChat(), recording: longRecording(ctx, STEPS, 2500) });
      const { page } = app;
      await ask(page, QUESTION);
      // Read once the message is sent, before the reply streams: the screen is drawn and the CLI has started.
      const before = await ctx.memoryMb(app);
      const started = Date.now();
      const samples: string[] = [];
      let peak = before;
      let settled = 0;
      for (;;) {
        await pause(3);
        const mb = await ctx.memoryMb(app);
        peak = Math.max(peak, mb);
        samples.push(mb.toFixed(0));
        if (samples.length === SETTLED) settled = mb;
        if (await page.eval<boolean>("!!document.querySelector('article.ai .actions')")) break;
        ensure(Date.now() - started < 150_000, `the reply did not end in 150 s; MB: ${samples.join(' ')}`);
      }
      ctx.notes.push(`${STEPS} steps in ${Math.round((Date.now() - started) / 1000)} s: ${before.toFixed(0)} MB before, peak ${peak.toFixed(0)} MB (every 3 s: ${samples.join(' ')})`);
      await page.eval(`document.querySelectorAll('article.ai .steps-head[aria-expanded="false"]').forEach(button => button.click())`);
      const shown = await page.eval<{ n: number; first?: string; last?: string }>(
        "(() => { const rows = [...document.querySelectorAll('article.ai .steps .step:not(.thought)')]; return { n: rows.length, first: rows[0]?.textContent, last: rows.at(-1)?.textContent }; })()");
      equal(shown.n, STEPS, 'steps on screen');
      ensure(shown.first?.includes('src/part_0.rs'), `the first step: ${JSON.stringify(shown)}`);
      ensure(shown.last?.includes(`src/part_${STEPS - 1}.rs`), `the last step: ${JSON.stringify(shown)}`);
      ensure(samples.length > SETTLED * 2, `the reply ended too soon to tell growth; MB: ${samples.join(' ')}`);
      ensure(peak - settled <= GROWTH_MB, `the app grew ${(peak - settled).toFixed(0)} MB while the reply streamed (from ${settled.toFixed(0)} to ${peak.toFixed(0)} MB)`);
      ensure(peak <= BUDGET_MB, `${peak.toFixed(0)} MB is over the ${BUDGET_MB} MB budget`);
    },
  },
];
