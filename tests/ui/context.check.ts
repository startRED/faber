import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { ContextMeter } from '../../ui/Context.tsx';
import { api, type ContextFill } from '../../ui/api.ts';
import { heardParts, NEAR, near, percentOf, share } from '../../ui/context.ts';
import { catalogName, t, useLanguage } from '../../ui/i18n.ts';
import themes from '../../assets/themes.json';
import { appWith, settle as wait } from './app-with.ts';
import { check, equal, ok } from './check.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

check('context: the share is the tokens held over the window, capped, and amber starts at the point the CLI compacts near', () => {
  equal(percentOf({ used: 150_000, window: 300_000 }), 50);
  equal(percentOf({ used: 15_002, window: 1_000_000 }), 2);
  equal(share({ used: 400_000, window: 300_000 }), 1, 'never beyond full');
  equal(share({ used: 5, window: 0 }), 1, 'a window of nothing counts as full, not as empty');
  ok(!near({ used: 254_000, window: 300_000 }), 'quiet below 85%');
  ok(near({ used: 255_000, window: 300_000 }), 'amber from 85%');
  equal(NEAR, 0.85);
});

check('context: the meter says the percent, keeps the tokens in its tooltip and turns amber only near the end', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [fill, setFill] = createSignal<ContextFill>({ used: 150_000, window: 300_000 });
  const dispose = render(() => createComponent(ContextMeter, { id: 'c1', busy: false, onFail: () => {}, get fill() { return fill(); } }), root);
  try {
    await settle();
    const meter = () => root.querySelector<HTMLElement>('[data-testid=context]')!;
    equal(meter().textContent?.trim(), t('ctx.share', { pct: 50 }), 'the word beside the number, not only in the tooltip');
    equal(meter().title, `${t('ctx.tip', { used: '150,000', window: '300,000' })} ${t('ctx.tipTools')}`, 'the tokens held and the window');
    equal(meter().getAttribute('aria-label'), meter().title, 'read out the same way');
    ok(!meter().classList.contains('near'), 'half full is quiet (C002)');
    equal(meter().querySelector<HTMLElement>('.ctx-track > span')?.style.width, '50%', 'the bar is the same share');
    setFill({ used: 270_000, window: 300_000 });
    await settle();
    ok(meter().classList.contains('near'), 'near the point where it compacts itself, it turns amber');
    equal(meter().textContent?.trim(), t('ctx.share', { pct: 90 }));
    useLanguage('de');
    await settle();
    equal(meter().title, `${t('ctx.tip', { used: '270.000', window: '300.000' })} ${t('ctx.tipTools')}`, 'in the language of the screen');
    equal(meter().textContent?.trim(), t('ctx.share', { pct: 90 }));
  } finally {
    useLanguage('en');
    dispose();
    root.remove();
  }
});

check('context: a click opens what fills the context, part by part, and Compact now waits while the AI works', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [busy, setBusy] = createSignal(true);
  const dispose = render(
    () => createComponent(ContextMeter, { id: 'c2', fill: { used: 59_000, window: 150_000 }, onFail: () => {}, get busy() { return busy(); } }),
    root,
  );
  try {
    await settle();
    equal(root.querySelector('.ctx-panel'), null, 'closed until asked');
    const meter = root.querySelector<HTMLButtonElement>('[data-testid=context]')!;
    meter.click();
    await settle();
    const panel = root.querySelector('.ctx-panel')!;
    equal(meter.getAttribute('aria-expanded'), 'true');
    equal(panel.querySelector('.ctx-parts'), null, 'no parts before the CLI counted them');
    heardParts('c2', [{ key: 'ctx.part.system', tokens: 3500 }, { key: 'ctx.part.conversation', tokens: 40_000 }]);
    heardParts('other', [{ key: 'ctx.part.tools', tokens: 1 }]);
    await settle();
    equal(panel.querySelector('.ctx-parts'), null, 'parts of another conversation are not these');
    heardParts('c2', [{ key: 'ctx.part.system', tokens: 3500 }, { key: 'ctx.part.conversation', tokens: 40_000 }]);
    await settle();
    equal([...panel.querySelectorAll('.ctx-parts dt')].map((d) => d.textContent).join('|'), [t('ctx.part.system'), t('ctx.part.conversation')].join('|'));
    const compact = panel.querySelector<HTMLButtonElement>('.ctx-act button')!;
    equal(compact.textContent?.trim(), t('ctx.compact'));
    ok(compact.disabled, 'not while the AI works');
    equal(panel.querySelector('.ctx-hint')?.textContent, t('ctx.compactBusy'));
    setBusy(false);
    await settle();
    ok(!compact.disabled);
    equal(panel.querySelector('.ctx-hint')?.textContent, t('ctx.compactHint'));
    // Esc closes it and gives focus back to the meter.
    compact.focus();
    compact.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle();
    equal(meter.getAttribute('aria-expanded'), 'false');
    equal(document.activeElement, meter);
  } finally {
    dispose();
    root.remove();
  }
});

check('context: the panel names the catalog tools the conversation has now, why each was picked, and opens its Catalog detail', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;top:50px;right:24px';
  document.body.append(root);
  const real = api.toolsInUse;
  const realUsed = api.toolsUsed;
  api.toolsUsed = async () => [[], []];
  const [busy, setBusy] = createSignal(true);
  const asked: string[] = [];
  let kit: [string, string, boolean][] = [['systematic-debugging', 'debugging', true], ['design-taste-frontend', 'design', false]];
  api.toolsInUse = async (id) => { asked.push(id); return kit; };
  const opened: string[] = [];
  const dispose = render(
    () => createComponent(ContextMeter, { id: 'c3', fill: { used: 9_000, window: 150_000 }, get busy() { return busy(); }, onFail: () => {}, onCatalog: (id: string) => opened.push(id) }),
    root,
  );
  try {
    await settle();
    equal(asked.length, 0, 'nothing is read before the panel opens');
    const meter = root.querySelector<HTMLButtonElement>('[data-testid=context]')!;
    meter.click();
    await settle();
    const panel = () => root.querySelector('.ctx-panel')!;
    equal(panel().querySelector('#ctx-tools-head')?.textContent, t('ctx.tools'));
    const links = [...panel().querySelectorAll<HTMLButtonElement>('.ctx-kit .ctx-tool')];
    equal(links.map((b) => b.textContent?.trim()).join('|'), [catalogName('systematic-debugging'), catalogName('design-taste-frontend')].join('|'), 'the Catalog names');
    equal([...panel().querySelectorAll('.ctx-why')].map((s) => s.textContent).join('|'), ['Used in this conversation · ' + t('catalog.job.debugging'), 'Selected for this session · ' + t('catalog.job.design')].join('|'), 'a recorded use differs from a selection');
    equal(links[0].title, t('ctx.toolsOpen', { name: catalogName('systematic-debugging') }));
    await settle();
    equal(asked.join(','), 'c3', 'read once when it opens: no polling');
    links[1].click();
    await settle();
    equal(opened.join(','), 'design-taste-frontend', 'a name opens its Catalog detail');
    equal(meter.getAttribute('aria-expanded'), 'false', 'and the panel closes');
    kit = [];
    meter.click();
    await settle();
    equal(asked.join(','), 'c3,c3', 'each opening reads the tools again');
    equal(panel().querySelector('.ctx-kit'), null);
    equal(panel().querySelector('#ctx-tools-head'), null, 'no Catalog part when it has nothing to say');
    equal(panel().querySelector('.ctx-none')?.textContent, t('ctx.usedNone'), 'a calm line when no tool was used');
    useLanguage('pt-BR');
    await settle();
    equal(panel().querySelector('.ctx-none')?.textContent, 'A IA ainda não usou nenhuma ferramenta aqui.', 'in the language of the screen');
    kit = Array.from({ length: 30 }, (_, i) => ['unknown-' + i, '', true]);
    setBusy(false);
    await settle();
    equal(panel().querySelectorAll('.ctx-tool').length, 30, 'refresh when work ends with the panel open');
    ok(panel().getBoundingClientRect().bottom <= innerHeight, 'a long list remains in the window');
    meter.click();
    api.toolsInUse = async () => { throw new Error('offline'); };
    meter.click();
    await settle();
    equal(panel().querySelector('#ctx-tools-head ~ .ctx-none')?.textContent, 'Não deu pra consultar o Catálogo. Abra o painel de novo pra tentar.', 'failure is not an empty list');
  } finally {
    useLanguage('en');
    api.toolsInUse = real;
    api.toolsUsed = realUsed;
    dispose();
    root.remove();
  }
});

check('context: before the first count the tools are a click away, with no made-up percent', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(ContextMeter, { id: 'c5', busy: false, onFail: () => {} }), root);
  try {
    const meter = root.querySelector<HTMLButtonElement>('[data-testid=context]')!;
    equal(meter.textContent, t('ctx.face'));
    equal(meter.title, t('ctx.tipTools'));
    meter.click();
    await settle();
    ok(root.querySelector('#ctx-used-head'), 'the panel opens on the tools');
    ok(!root.querySelector('.ctx-sum'), 'nothing is said of the room');
  } finally {
    dispose();
    root.remove();
  }
});

check('context: the panel says which tools the AI used, how often and why in its own words, and which of its maker are on', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;top:50px;right:24px';
  document.body.append(root);
  const [real, realUsed] = [api.toolsInUse, api.toolsUsed];
  api.toolsInUse = async () => [];
  let answer: Awaited<ReturnType<typeof api.toolsUsed>> = [[
    ['Bash', '', 14, 1, ['Agora eu rodo os testes e vejo o que mudou.', 'Now I run the tests.', 'First I look at what changed.']],
    ['Artifact', '', 1, 0, ['The report goes out as a page.']],
    ['Skill', 'faber:pdf', 1, 0, []],
    ['Artifact', 'list', 1, 0, []],
    ...Array.from({ length: 4 }, (_, i): [string, string, number, number, string[]] => [`mcp__server${i}__do_it`, '', 1, 0, ['x'.repeat(240)]]),
  ], ['pages', 'web', 'not-known-here']];
  api.toolsUsed = async () => answer;
  const dispose = render(() => createComponent(ContextMeter, { id: 'c4', fill: { used: 9_000, window: 150_000 }, busy: false, onFail: () => {} }), root);
  try {
    const meter = root.querySelector<HTMLButtonElement>('[data-testid=context]')!;
    meter.click();
    await settle();
    const panel = root.querySelector<HTMLElement>('.ctx-panel')!;
    const rows = [...panel.querySelectorAll('.ctx-used > li')];
    equal(rows.length, 8);
    equal(panel.querySelectorAll('.ctx-tools > .ctx-used > li').length, 6, 'the rest is one click away');
    equal(rows[0].querySelector('b')?.textContent, t('step.command'));
    equal(rows[0].querySelector('.ctx-used-times')?.textContent, '14 times · 1 failed');
    equal(rows[0].querySelector('.ctx-why')?.textContent, 'Now I run the tests.');
    equal(rows[0].querySelector('summary')?.textContent, '2 more reasons');
    equal(rows[1].querySelector('b')?.textContent, 'Made a private page');
    ok(rows[3].querySelector('b')?.textContent !== 'Made a private page', 'looking at the pages made none');
    equal(rows[2].querySelector('button')?.textContent, t('catalog.name.pdf'), 'a Catalog skill opens its page');
    equal(rows[2].querySelector('i')?.textContent, t('tools.kind.catalog'));
    equal(rows[2].querySelector('.ctx-why')?.textContent, t('ctx.usedNoWhy'), 'no reason is made up');
    equal(panel.querySelector('.ctx-on')?.textContent, 'On for the AI in this conversation Pages with a private link · Web search');
    ok(panel.scrollWidth <= panel.clientWidth, 'long words stay inside the panel');
    meter.click();
    api.toolsUsed = async () => { throw new Error('offline'); };
    meter.click();
    await settle();
    equal(root.querySelector('#ctx-used-head ~ .ctx-none')?.textContent, t('ctx.usedError'), 'failure is not an empty list');
  } finally {
    api.toolsInUse = real;
    api.toolsUsed = realUsed;
    dispose();
    root.remove();
  }
});

check('context: an Antigravity conversation offers no Sum up now, which can only fail there, and says to start a new one', async () => {
  for (const [vendor, connected] of [['gemini', ['gemini']], ['claude', ['gemini', 'claude']]] as const) {
    const app = await appWith([...connected], {
      id: `full-${vendor}`, title: 'Full', area: 'chat', createdAt: 1, updatedAt: 1, sessions: {}, queued: [], context: { used: 140_000, window: 150_000 },
      messages: [{ id: 'q', role: 'user', text: 'Hello', at: 0 }, { id: 'a', role: 'assistant', text: 'Hello.', at: 1, status: 'done', vendor }],
    });
    try {
      app.host.querySelector<HTMLButtonElement>('[data-testid=context]')!.click();
      await wait();
      const panel = app.host.querySelector('.ctx-panel')!;
      const tokens = { used: '140,000', window: '150,000' };
      if (vendor === 'gemini') {
        equal(panel.querySelector('.ctx-act'), null, 'no button that can only fail');
        equal(panel.querySelector('.ctx-sum')?.textContent, t('ctx.tipNoSum' as Parameters<typeof t>[0], tokens), 'it says what to do when full');
      } else {
        equal(panel.querySelector('.ctx-act button')?.textContent?.trim(), t('ctx.compact'), 'Claude keeps it');
        equal(panel.querySelector('.ctx-sum')?.textContent, t('ctx.tip', tokens));
      }
    } finally { app.close(); }
  }
});

check('context: the whole window moves on with no conversation open, and one that used a tool shows them before any count', async () => {
  const empty = await appWith(['claude']);
  try {
    const areas = [...empty.host.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent?.trim() === t('area.projects'));
    equal(areas.length, 1);
    areas[0]!.click();
    await wait();
    ok(!empty.host.querySelector('[data-testid=context]'), 'nothing to say yet');
    ok(empty.host.textContent?.includes(t('empty.openProjectTitle')), 'Projects opened');
  } finally { empty.close(); }
  const app = await appWith(['claude'], {
    id: 'used-1', title: 'Used', area: 'chat', createdAt: 1, updatedAt: 1, sessions: {}, queued: [],
    messages: [{ id: 'q', role: 'user', text: 'Hello', at: 0 }, { id: 'a', role: 'assistant', text: 'Hello.', at: 1, status: 'done', vendor: 'claude', tools: [{ id: 't', name: 'Read', input: {}, ok: true }] }],
  });
  try { equal(app.host.querySelector('[data-testid=context]')?.textContent, t('ctx.face')); } finally { app.close(); }
});

// The boards' system values (7-24): amber is only for what waits for the person, rows are 10px, a switch moves in 150ms.
check('system values: a near-full meter is not amber, the row radius is 10px and a switch takes 150ms', () => {
  const host = document.createElement('div');
  host.style.cssText = '--danger: rgb(1, 2, 3); --amber-ink: rgb(4, 5, 6)';
  host.innerHTML = '<span class="ctx near">1</span><input type="checkbox" class="sw2">';
  document.body.append(host);
  try {
    equal(getComputedStyle(host.querySelector('.ctx')!).color, 'rgb(1, 2, 3)', 'near the end the meter is the danger colour, never the amber of "waits for you"');
    equal(getComputedStyle(host.querySelector('.sw2')!, '::after').transitionDuration.split(',')[0], '0.15s', 'the mark of a switch moves in 150ms');
    equal(themes.css.base['r-md'], '10px', 'a row is 10px');
  } finally {
    host.remove();
  }
});
