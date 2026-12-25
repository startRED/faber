// Ported from testkit/src/screen/app.rs: with Auto, the answer names its model at once and keeps the name.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Ctx, fixtures } from '../driver/app.ts';
import { ask, ensure, equal, QUESTION, type Scenario, setSize, startSettings } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

/** The answer header's name slot and its height: what the person reads and where the line below sits. */
const HEADER = "(() => { const h = document.querySelector('article.ai .model'); return h && { name: h.querySelector('b').innerText, height: Math.round(h.getBoundingClientRect().height * 10) / 10 }; })()";

/** A cold send asks the router, then names the model before the first word, keeps the name and the height to the end, and
 * reads the same when the conversation is opened again. The recording is held until the scenario lets it go on. */
async function names(ctx: Ctx, vendor: 'claude' | 'codex', firstWords: string, name: string): Promise<void> {
  startSettings(ctx, 'en');
  const launch = (recording: string) => {
    const file = path.join(fixtures, vendor, `${recording}.jsonl`);
    return vendor === 'claude' ? { claude: 'fake' as const, recording: file } : { codex: 'fake' as const, recording: file };
  };
  let app = await ctx.launch(launch('chat-held'));
  let { page } = app;
  await page.waitFor('the synthetic chat subscription', `window.__faberInvoke('state').then(s=>s.usage?.some(u=>u.vendor==='${vendor}' && !u.billingUnknown && !u.billedPerUse))`);
  await ask(page, QUESTION);
  // The answer is held before its first word (Codex) or just after it (Claude): the name is there either way.
  await page.waitFor("the model's name in the header",
    `(() => { const h = document.querySelector('article.ai .model'); return h?.querySelector('b')?.innerText === ${JSON.stringify(name)} && (${JSON.stringify(firstWords)} === '' || [...document.querySelectorAll('article.ai .md')].some(p => p.innerText.includes(${JSON.stringify(firstWords)}))); })()`, 60_000);
  if (!firstWords) {
    equal(await page.eval("[...document.querySelectorAll('article.ai .md')].map(p => p.innerText).join('').trim()"), '', 'the name appears before the first word');
    for (const width of [1280, 720]) {
      await setSize(page, width, 800);
      await page.waitVisible(css('article.ai .live-line'));
      await ctx.shot(app, `instant-feedback-${width}`);
    }
    await setSize(page, 1280, 800);
  }
  type Header = { name: string; height: number };
  const during = await page.eval<Header>(HEADER);
  // No model list means no Codex routing candidates, so the sole subscription's reason stays.
  const reason = await page.textOf(vendor === 'claude' ? 'reason.autoImmediate' : 'reason.autoOnly');
  const tip = (await page.attr(css('article.ai .model'), 'title')) ?? '';
  ensure(tip.includes(reason), `the streaming header should explain Auto's direct choice: ${tip}`);
  writeFileSync(path.join(ctx.sandbox.state, 'release'), '');
  await page.waitVisible((await page.named('article', 'answer.label')).css('.actions'));
  const same = (now: Header, what: string) => ensure(now.name === during.name && now.height === during.height, `${what}: ${JSON.stringify(now)} was ${JSON.stringify(during)}`);
  same(await page.eval<Header>(HEADER), 'the header at the end of the answer');
  // A message saved and opened again reads the same.
  await ctx.close(app);
  app = await ctx.launch(launch('chat'));
  page = app.page;
  if (!firstWords) await setSize(page, 1280, 800);
  await page.click(css('.list .item').hasText(QUESTION));
  await page.waitVisible(css('article.ai .actions'));
  same(await page.eval<Header>(HEADER), 'the header after reopening the conversation');
}

export const scenarios: Scenario[] = [
  { name: 'with Auto, the answer names its model as soon as it starts, keeps the name to the end and after reopening', run: (ctx) => names(ctx, 'claude', 'Sunlight', 'Haiku 5.5') },
  { name: 'with Auto on Codex, the answer names the model the CLI reports before the first word and keeps it to the end', run: (ctx) => names(ctx, 'codex', '', 'GPT-6 Luna') },
];
