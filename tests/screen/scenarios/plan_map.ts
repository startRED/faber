// Ported from testkit/src/screen/plan_map.rs: long one-word area titles stay whole at 1280 and 720 wide in the light and
// the dark look, a working part keeps its green edge, and the folded step line follows the map.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ensure, invoke, type Scenario, setSize } from '../driver/helpers.ts';
import { css } from '../driver/page.ts';

/** The words of titles drawn on more than one line, whether the step line follows the map, and the edge of a working part. */
const LAYOUT = `(() => {
  const broken = [...document.querySelectorAll('.plan-map-area strong, .plan-map-pile strong')].flatMap((title) => {
    const text = title.lastChild;
    return [...text.textContent.matchAll(/\\S+/g)].filter((word) => {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      return range.getClientRects().length !== 1;
    }).map((word) => word[0]);
  });
  const edge = getComputedStyle(document.querySelector('.plan-map-part[data-state="done"] > .plan-map-card')).borderTopStyle;
  const map = document.querySelector('.plan-map'), steps = document.querySelector('section.plan');
  return { broken, edge, follows: !!(map && steps && map.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING) };
})()`;

function conversation(now: number): object {
  const parts: object[] = ['Configurações', 'Personalização', 'Janela', 'Internacionalização'].flatMap((area, a) =>
    [0, 1, 2].map((i) => ({
      id: `p${a}-${i}`, area, name: `Parte ${i + 1}`, state: a === 2 && i === 1 ? 'now' : a === 2 && i === 2 ? 'missing' : 'done',
      evidence: 'Abriu e funcionou', since: now - 60_000 * (30 - (a * 3 + i)), removed: false, pictures: [],
    })));
  parts.push({ id: 'w', area: 'Janela', name: 'Botões da janela', state: 'done', evidence: 'ok', since: now - 3_600_000, removed: false, pictures: [] });
  return {
    id: 'plan-map', title: 'Mapa do pedido', area: 'chat', createdAt: now - 7_200_000, updatedAt: now, sessions: {}, queued: [],
    messages: [
      { id: 'q1', role: 'user', text: 'Melhore as configurações e a janela.', at: now - 7_200_000 },
      { id: 'a1', role: 'assistant', text: 'Seguindo com a janela.', at: now - 7_100_000, status: 'done', vendor: 'claude',
        tools: [{ id: 'view-plan', name: 'ShowView', ok: true, at: 22, input: { id: 'plan', title: 'Plano', source: 'plan' } }] },
    ],
    plan: { at: now - 60_000, partsAt: now - 60_000, earlier: 15, parts,
      steps: [{ text: 'Ajustar os botões da janela', state: 'done', evidence: 'ok' }, { text: 'Conferir o mapa', state: 'active' }, { text: 'Fechar', state: 'pending' }] },
  };
}

export const scenarios: Scenario[] = [
  {
    name: 'plan map: area titles stay whole and the steps follow the map',
    async run(ctx) {
      const folder = path.join(ctx.sandbox.data, 'conversations');
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'plan-map.json'), JSON.stringify(conversation(Date.now())));
      ctx.writeSettings({ language: 'pt-BR', setup: 'done', tutorialDone: true, appearance: { base: 'manha', motion: 'none' } });
      const app = await ctx.launch();
      const { page } = app;
      for (const look of ['manha', 'sala']) {
        // Saved, then read on reload: a second launch would keep the first look.
        await invoke(page, 'save_settings', { patch: { appearance: { base: look } } });
        await setSize(page, 1280, 900);
        await page.reload();
        await page.waitFor('the look', `document.documentElement.dataset.base === '${look}'`);
        await page.click(css('.list .item').hasText('Mapa do pedido'));
        for (const width of [1280, 720]) {
          await setSize(page, width, 900);
          await page.waitVisible(css('.plan-map-areas'));
          await page.eval("document.querySelector('.plan-map').scrollIntoView({ block: 'start' })");
          const layout = await page.eval<{ broken: string[]; edge: string; follows: boolean }>(LAYOUT);
          ensure(layout.broken.length === 0, `${look} ${width}: titles broken inside a word: ${JSON.stringify(layout)}`);
          ensure(layout.edge === 'solid', `${look} ${width}: a working part has no green edge: ${JSON.stringify(layout)}`);
          ensure(layout.follows, `${look} ${width}: the step line does not follow the map`);
          await ctx.shot(app, `plan-map-${look}-${width}`);
        }
      }
      await ctx.close(app);
    },
  },
];
