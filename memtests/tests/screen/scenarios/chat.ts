// Ported from testkit/src/screen/app.rs: a recorded answer, streamed by the fake CLI.
import { css } from '../driver/page.ts';
import { ask, claudeChat, ensure, invoke, QUESTION, type Scenario, startSettings } from '../driver/helpers.ts';

export const scenarios: Scenario[] = [
  {
    name: 'a chat streams an answer with the model and the reason, and lands in the sidebar',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      let subscribed = false;
      for (const deadline = Date.now() + 15_000; !subscribed && Date.now() < deadline;) {
        const state = await invoke<{ usage?: Array<{ vendor: string; billingUnknown?: boolean; billedPerUse?: boolean }> }>(page, 'state');
        subscribed = state.usage?.some((u) => u.vendor === 'claude' && !u.billingUnknown && !u.billedPerUse) ?? false;
      }
      ensure(subscribed, 'the synthetic chat subscription never showed');
      await page.click(css('.composer .model-chip'));
      await page.waitVisible(css('.model-menu'));
      await page.waitVisible(css('.model-menu .model-group.gemini').hasText(await page.textOf('setup.notInstalled')));
      await page.press('Escape');
      await ask(page, QUESTION);
      const answer = await page.named('article', 'answer.label');
      await page.waitVisible(answer.css('.actions'));
      await page.waitFor('the completed answer text to render',
        "(() => { const answer = document.querySelector('article.ai'); return answer?.checkVisibility({ contentVisibilityAuto: true }) && answer.querySelector('.md')?.innerText.trim().length > 0; })()");
      const text = await page.innerText(answer);
      ensure(text.includes('Rayleigh'), `the answer should explain the sky: ${text}`);
      ensure(text.includes('Haiku 5.5'), `the answer should name its model: ${text}`);
      // A first send nobody routed while typing asks the router (R567); this fake router gives no verdict, so the everyday
      // row answers and both the header and the Faber row say why.
      const reason = await page.textOf('reason.autoImmediate');
      // The finished row can show before the CLI's result, which carries the cost, has arrived.
      await page.waitVisible(css('article.ai .actions .cost'));
      const tips = await page.eval<{ header?: string; cost?: string }>("(() => ({ header: document.querySelector('article.ai .model')?.title, cost: document.querySelector('article.ai .actions .cost')?.title }))()");
      ensure(tips.header?.includes(reason), `the header's tooltip should say why Auto chose it: ${JSON.stringify(tips)}`);
      ensure(tips.cost?.includes('in API value'), `the cost's tooltip should show the price note: ${JSON.stringify(tips)}`);
      // The Faber line is closed and says no reason (R593); one click opens its row, which says why.
      await page.click(css('article.ai details.faber-act-group > summary'));
      await page.waitVisible(css('article.ai details.faber-act-group .faber-act'));
      const row = await page.innerText(css('article.ai details.faber-act-group'));
      ensure(row.includes(await page.textOf('act.why.routerTimeout')), `the Faber row should say the router gave no verdict: ${row}`);
      ensure(!text.includes(await page.textOf('act.choosing')), `the live choosing row is gone once the model is chosen: ${text}`);
      ensure(!text.includes('in API value'), `the price note stays in the cost's tooltip: ${text}`);
      await page.waitVisible(css('.list .item').hasText(QUESTION));
      await ctx.shot(app, 'chat');
    },
  },
];
