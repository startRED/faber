// Ported from testkit/src/screen/app.rs: the lockup in the title bar, and Curioso only in a project's empty states.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { claudeChat, ensure, equal, type Scenario, startSettings } from '../driver/helpers.ts';
import { css, type Page, role } from '../driver/page.ts';

const COLOUR_OF = '(name) => { const p = document.createElement(\'i\'); p.style.color = `var(${name})`; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; }';
/** The drawings of Curioso on the stage: how many, how big, and the colour each is drawn in. */
const PEEKS = `(() => { const colour = ${COLOUR_OF}; return { ink: colour('--ink'), ink3: colour('--ink-3'), found: [...document.querySelectorAll('.empty .peek > svg:not(.scene), .welcome-grid .peek > svg:not(.scene)')].map((s) => { const r = s.getBoundingClientRect(); return { w: r.width, h: r.height, fill: getComputedStyle(s.querySelector('path')).fill }; }) }; })()`;
type Peeks = { ink: string; ink3: string; found: Array<{ w: number; h: number; fill: string }> };
const peeks = (page: Page) => page.eval<Peeks>(PEEKS);

export const scenarios: Scenario[] = [
  {
    name: 'the title bar shows the lockup in ink, and Curioso peeks only into the empty states of a project',
    async run(ctx) {
      startSettings(ctx, 'en');
      // One project with no conversations, so the screen can show the second empty state.
      const folder = path.join(ctx.sandbox.data, 'demo');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(ctx.sandbox.data, 'projects.json'), JSON.stringify([{ id: 'demo', name: 'Demo', path: folder }]));
      const app = await ctx.launch(claudeChat());
      const { page } = app;
      await page.waitVisible(await page.named('heading', 'empty.chatTitle'));
      // The title bar: Curioso at 17 px in the look's ink, and the word "Faber" beside him (board 2-04).
      const brand = await page.eval<{ word: string; h: number; fill: string; ink: string }>(
        `(() => { const colour = ${COLOUR_OF}; const s = document.querySelector('header.top .brand svg'); return { word: document.querySelector('header.top .brand b').textContent, h: s.getBoundingClientRect().height, fill: getComputedStyle(s.querySelector('path')).fill, ink: colour('--ink') }; })()`);
      equal(brand.word, 'Faber', 'the word beside Curioso in the title bar');
      equal(brand.h, 17, "Curioso's height in the title bar");
      equal(brand.fill, brand.ink, 'Curioso is drawn in ink');
      // The new conversation has no Curioso.
      equal((await peeks(page)).found.length, 0, 'drawings of Curioso on the new conversation');
      // The empty states of the Projects area have one, 64 px, in the third ink.
      await page.click((await page.named('button', 'area.projects')).exact());
      await page.waitVisible(await page.named('heading', 'empty.openProjectTitle'));
      const seen = await peeks(page);
      equal(seen.found.length, 1, 'drawings of Curioso on no project open');
      const only = seen.found[0] as Peeks['found'][number];
      ensure(Math.abs(only.w - 64) < 0.01 && Math.abs(only.h - 64) < 0.01, `his size: ${only.w}x${only.h}`);
      equal(only.fill, seen.ink3, 'his colour');
      await ctx.shot(app, 'peek-no-project');
      await page.click(css('.prow .item').hasText('Demo'));
      await page.waitVisible(role('heading', 'Demo'));
      // The project home follows the board: the name has no mascot beside it.
      equal((await peeks(page)).found.length, 0, 'drawings of Curioso on a project home');
      await ctx.shot(app, 'peek-project');
    },
  },
];
