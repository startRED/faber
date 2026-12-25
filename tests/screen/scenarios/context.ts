// Ported from testkit/src/screen/shell.rs: what fills the context, and compacting it now.
import path from 'node:path';
import { fixtures } from '../driver/app.ts';
import { css } from '../driver/page.ts';
import { ask, ensure, equal, eventually, QUESTION, type Scenario, selectModel, startSettings } from '../driver/helpers.ts';

export const scenarios: Scenario[] = [
  {
    name: 'the context meter opens what fills the context and compacts it now (task 190)',
    async run(ctx) {
      startSettings(ctx, 'en');
      const app = await ctx.launch({ claude: 'fake', recording: path.join(fixtures, 'claude/compact-now.jsonl') });
      const { page } = app;
      await selectModel(page, 'Claude Haiku');
      await ask(page, QUESTION);
      await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
      const meter = css('[data-testid=context]');
      await page.waitVisible(meter);
      // The percent rounds both sizes to 0% of a large window; the tokens in the label tell them apart.
      const before = await page.attr(meter, 'aria-label');
      await page.click(meter);
      const panel = css('.ctx-panel');
      await page.waitVisible(panel);
      // The parts Claude Code counted, in Faber's words; free room is not one of them.
      await page.waitVisible(panel.css('.ctx-parts dt').hasText(await page.textOf('ctx.part.system', 'en')));
      equal(await page.count(panel.css('.ctx-parts dt')), 3, 'the parts are not the system, the tools and the conversation');
      await ctx.shot(app, 'context-panel');
      await page.click(await page.named('button', 'ctx.compact'));
      await page.waitGone(panel);
      // The summary is what the context holds now.
      await eventually(`the meter to stop saying ${before}`, 5000, async () => (await page.attr(meter, 'aria-label')) !== before);
      ensure(!(await page.innerText(css('main'))).includes('/compact'), 'the compaction shows as a message');
    },
  },
];
