// Ported from testkit/src/screen/show_view.rs: views the AI draws with `show_view`, at 1280 and 720 wide in the light and
// the dark look. A real click on a button inside a view fills the message box and sends nothing.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ensure, equal, invoke, pause, type Scenario, setSize } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

const html = (name: string) => readFileSync(path.join(import.meta.dirname, 'show_view', `${name}.html`), 'utf8');

const VIEWS: Array<[id: string, title: string, html: string]> = [
  ['flow', 'How an order reaches the kitchen', html('flow')],
  ['speed', 'Load time by screen', html('chart')],
  ['layout', 'Two ways to do the signup', html('compare')],
  ['cakes', 'What is left each month', html('explainer')],
  ['pick', 'Your choice', '<button type="button" style="width:100%;height:64px" onclick="sendPrompt(\'Use option B\')">Use B</button>'],
];

/** The live frame reported its height; a conversation just opened keeps to its end while views grow, so it is brought back. */
const drawn = (id: string) => `(() => { const s = document.querySelector('.show-view[data-view="${id}"] .show-view-stage');
  const at = s?.getBoundingClientRect(); if (at && (at.bottom < 0 || at.top > innerHeight)) s.scrollIntoView({ block: 'center' });
  return !!s && !!s.querySelector('iframe') && s.style.height !== '160px'; })()`;

function conversation(now: number): object {
  const text = 'Here is how it works today, what is slow, and the two ways to fix the signup.';
  const tools = VIEWS.map(([id, title, source]) => ({ id: `call-${id}`, name: 'ShowView', ok: true, at: text.length, input: { id, title, html: source } }));
  return {
    id: 'show-view', title: 'Views', area: 'chat', createdAt: now - 60_000, updatedAt: now, sessions: {}, queued: [],
    messages: [
      { id: 'q1', role: 'user', text: 'Show me how orders work and what to fix.', at: now - 60_000 },
      { id: 'a1', role: 'assistant', text, at: now - 50_000, status: 'done', vendor: 'claude', tools },
    ],
  };
}

export const scenarios: Scenario[] = [
  {
    name: 'show view: the drawings size to their content and a button only fills the message box',
    async run(ctx) {
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'show-view.json'), JSON.stringify(conversation(Date.now())));
      ctx.writeSettings({ language: 'en', setup: 'done', tutorialDone: true, appearance: { base: 'manha', motion: 'none' } });
      // The message box shows only with an AI connected.
      const app = await ctx.launch({ claude: 'fake' });
      const { page } = app;
      for (const look of ['manha', 'sala']) {
        await invoke(page, 'save_settings', { patch: { appearance: { base: look } } });
        await setSize(page, 1280, 900);
        await page.reload();
        await page.waitFor('the look', `document.documentElement.dataset.base === '${look}'`);
        await page.click(css('.list .item').hasText('Views'));
        for (const width of [1280, 720]) {
          await setSize(page, width, 900);
          for (const [id] of VIEWS) {
            await page.waitFor("the view's place", `!!document.querySelector('.show-view[data-view="${id}"]')`);
            await page.eval(`document.querySelector('.show-view[data-view="${id}"]').scrollIntoView({ block: 'center' })`);
            await page.waitFor(`${id} drawn`, drawn(id));
            // The frame paints after it reports; nothing outside an isolated frame can ask it.
            await pause(0.5);
            const live = await page.eval<number>("document.querySelectorAll('.show-view-frame').length");
            ensure(live <= 3, `${look} ${width}: ${live} live frames`);
            await ctx.shot(app, `show-view-${id}-${look}-${width}`);
          }
        }
      }
      // A real click inside the frame only offers its words; the click on Faber's own button puts them in the message box.
      await page.click(css('.show-view[data-view="pick"] iframe'));
      await page.waitVisible(css('.show-view[data-view="pick"] .show-view-use'));
      ensure(await page.eval("document.activeElement?.matches('.show-view[data-view=\"pick\"] iframe')"), 'the page the person pressed lost the keyboard');
      equal(await page.eval("[...document.querySelectorAll('textarea')].some((t) => t.value === 'Use option B')"), false, 'the page filled the message box by itself');
      // New words settle before a click takes them.
      await pause(0.7);
      await page.click(css('.show-view[data-view="pick"] .show-view-use'));
      await page.waitFor('the words in the message box', "[...document.querySelectorAll('textarea')].some((t) => t.value === 'Use option B')");
      equal(await page.eval("document.querySelectorAll('.you').length"), 1, "a view's button sent a message");
      await ctx.close(app);
    },
  },
];
