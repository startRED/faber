// Ported from testkit/src/screen/app.rs: a creative comparison's private drafts stay out of the work log.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../driver/app.ts';
import { ensure, equal, noCli, type Scenario, seedConversation, seedProject, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const ID = 'creative-worklog';
const TITLE = 'Synthetic draft comparison';
const PRIVATE = ['SYNTHETIC_PRIVATE_FIRST_7e13', 'SYNTHETIC_PRIVATE_SECOND_9b42'];
const BUDGET_MB = 500;

async function worklog(ctx: Ctx, language: string): Promise<void> {
  startSettings(ctx, language);
  seedProject(ctx, 'Demo');
  seedConversation(ctx, ID, TITLE, 'demo', 1_790_000_000_000);
  const file = path.join(ctx.sandbox.data, 'conversations', `${ID}.json`);
  const conversation = JSON.parse(readFileSync(file, 'utf8')) as { messages: Array<Record<string, unknown>> };
  (conversation.messages[1] as Record<string, unknown>).tools = [{
    id: 'comparison', name: 'CreativeJudge', ok: true,
    input: { request: 'Compare two synthetic headings', rubric: 'Clarity', first: PRIVATE[0], second: PRIVATE[1] },
    output: 'Synthetic scores: 8 and 6. Receipt: synthetic-review.',
  }];
  writeFileSync(file, JSON.stringify(conversation));
  const app = await ctx.launch(noCli());
  const { page } = app;
  const before = await ctx.memoryMb(app);
  const cpu = await ctx.cpuMs(app);
  await page.click((await page.named('button', 'area.projects')).exact());
  await page.click(css('.prow .item').hasText('Demo'));
  await page.click(css('.proj-chats .item').hasText(TITLE));
  await page.waitVisible(css('article.ai .steps.one .step-line'));
  await page.click(css('article.ai .steps.one .step-line'));
  const label = await page.textOf('tool.creativeJudge');
  let peak = before;
  for (const width of [720, 1028, 1280]) {
    await setSize(page, width, 800);
    await page.waitVisible(css('article.ai .steps.one').hasText(label));
    const text = await page.innerText(css('article.ai'));
    ensure(PRIVATE.every((draft) => !text.includes(draft)), `${language}/${width}: private draft shown in the answer`);
    equal(await page.eval('document.documentElement.scrollWidth <= innerWidth'), true, `${language}/${width}: the page overflows`);
    peak = Math.max(peak, await ctx.screenMemoryMb(app));
    await ctx.shot(app, `creative-worklog-${language}-${width}`);
  }
  ctx.notes.push(`Creative comparison record (${language}): ${before.toFixed(1)} MB before opening, ${peak.toFixed(1)} MB largest reading; ${((await ctx.cpuMs(app)) - cpu).toFixed(0)} ms CPU`);
  ensure(peak <= BUDGET_MB, `${language}: ${peak.toFixed(1)} MB exceeds ${BUDGET_MB} MB`);
  equal(ctx.records().length, 0, 'reading the saved comparison started a CLI');
  await ctx.close(app);
}

export const scenarios: Scenario[] = [['English', 'en'], ['Portuguese', 'pt-BR'], ['German', 'de']].map(([name, language]) => ({
  name: `creative comparisons: ${name} private drafts stay out of the work log within the memory budget`,
  run: (ctx: Ctx) => worklog(ctx, language as string),
}));
