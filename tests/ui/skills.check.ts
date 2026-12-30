import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api } from '../../ui/api.ts';
import { Catalog, forgetCatalogView } from '../../ui/Catalog.tsx';
import { catalogName, t } from '../../ui/i18n.ts';
import { check, equal, ok } from './check.ts';

async function catalog(subject: string) {
  const clearRemoved = api.toolsClearRemoved;
  api.toolsClearRemoved = async () => {};
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  document.body.append(root);
  forgetCatalogView();
  const dispose = render(() => createComponent(Catalog, { projects: [], vendors: [] }), root);
  // The real list came after more than 2 s on a slow macOS runner, and a later check there took 33.9 s (run 39730300698); `tools_list` takes no lock, so the cause is not known.
  for (const start = Date.now(); !root.querySelector('.catalog-subjects [data-catalog-view]') && Date.now() - start < 45_000; ) await new Promise((resolve) => setTimeout(resolve, 50));
  root.querySelector<HTMLButtonElement>(`.catalog-subjects [data-catalog-view=${subject}]`)!.click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  return { root, close: () => { dispose(); root.remove(); api.toolsClearRemoved = clearRemoved; } };
}

check('skills: the shipped catalog has translated descriptions, licences and an install action for each skill', async () => {
  const view = await catalog('code');
  try {
    const cards = [...view.root.querySelectorAll<HTMLButtonElement>('[data-catalog-card]')];
    ok(cards.length >= 8, `the shipped catalog lists its skills (${cards.length})`);
    const shipped = await api.toolsList();
    for (const card of cards) {
      const row = shipped.find((one) => one.id === card.dataset.catalogCard);
      if (row?.server || row?.runtime) continue;
      ok(/^(?:MIT|Apache-2\.0|BSD-3-Clause)$/.test(row?.license ?? ''), `an open licence: ${card.textContent}`);
      const description = card.querySelector('.catalog-description')?.textContent ?? '';
      ok(description && description !== card.dataset.catalogCard && !description.includes('tools.'), `translated description: ${description}`);
      ok(card.parentElement?.textContent?.includes(t('catalog.install')), 'a fresh test profile has nothing installed, so each can be');
    }
    const debugging = cards.find((card) => card.dataset.catalogCard === 'systematic-debugging');
    ok(debugging); debugging.click();
    equal(view.root.querySelector('.catalog-page h1')?.textContent, catalogName('systematic-debugging'));
    ok(view.root.querySelector('.catalog-page')?.textContent?.includes('MIT'), 'its page says the licence');
    ok([...view.root.querySelectorAll('button')].some((el) => el.textContent === t('catalog.install')));
    equal(view.root.querySelector('.skill-modes, [role=switch]'), null, 'installing and enabling are separate actions');
  } finally { view.close(); }
});

check('skills: every server and program is in a subject, and a server page shows its pinned source and licence', async () => {
  const view = await catalog('code');
  try {
    const shipped = (await api.toolsList()).filter((item) => item.tier !== 'retired' && (item.server || item.runtime));
    ok(shipped.length > 0, 'the shipped catalog has a server');
    const input = view.root.querySelector<HTMLInputElement>('input[type=search]')!;
    const find = async (words: string) => { input.value = words; input.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((resolve) => setTimeout(resolve, 10)); };
    for (const row of shipped) { await find(row.id); ok(view.root.querySelector(`[data-catalog-card="${row.id}"]`), `${row.id} is found`); }
    await find('chrome-devtools');
    view.root.querySelector<HTMLButtonElement>('[data-catalog-card="chrome-devtools"]')!.click();
    ok(view.root.querySelector('.catalog-facts')?.textContent?.includes('Apache-2.0'));
    equal(view.root.querySelector('.catalog-version')?.textContent, shipped.find((item) => item.id === 'chrome-devtools')?.version);
  } finally { view.close(); }
});
