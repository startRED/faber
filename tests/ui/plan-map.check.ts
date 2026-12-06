import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Message, type Plan } from '../../ui/api.ts';
import { DetailsPane } from '../../ui/Details.tsx';
import { heardViews } from '../../ui/LivingViews.tsx';
import { Thread } from '../../ui/Thread.tsx';
import { statusOf } from '../../ui/livework.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const picture = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const shared = (): Plan => {
  const at = Date.now();
  return { at, steps: [{ text: 'Internal work', state: 'active' }], parts: [
    { id: 'search', area: 'Busca', name: 'Digitar na busca', state: 'done', removed: false, since: at - 9 * 60_000, pictures: ['old', 'new'], evidence: 'Typed pizza, list showed 3 results' },
    { id: 'open', area: 'Busca', name: 'Abrir a conversa', state: 'now', removed: false, since: at - 2 * 60_000, pictures: [], example: '"pizza" → looked at 40, found 3' },
    { id: 'back', area: 'Busca', name: 'Voltar sem perder a busca', state: 'missing', removed: false, since: at, pictures: [] },
  ] };
};

function mount(initial: Plan, running = false, onPlanComparison?: (selection: { before: string; after: string }) => void) {
  const root = document.createElement('div');
  document.body.append(root);
  const [plan, setPlan] = createSignal(initial);
  const messages: Message[] = [
    { id: 'u1', role: 'user', text: 'Improve search', at: 1 },
    { id: 'a1', role: 'assistant', text: 'Search update.', at: 2, ...(running ? { status: 'streaming' } : {}) },
  ];
  const dispose = render(() => createComponent(Thread, {
    messages, area: 'project', conversationId: 'plan-map-test', from: 0, options: [], onBranch: () => {},
    get plan() { return plan(); }, onPlanComparison,
  }), root);
  return { root, setPlan, close: () => { dispose(); root.remove(); } };
}

check('plan-map: the newest reply shows current work, missing work and proof in one click', async () => {
  const original = api.sitePicture;
  const requested: string[] = [];
  api.sitePicture = async (_id, call) => { requested.push(call); return picture; };
  const comparisons: Array<{ before: string; after: string }> = [];
  heardViews('plan-map-test', [{
    id: 'search-status', messageId: 'a1', at: Date.now(),
    root: { kind: 'Piece', data: { type: 'checklist', title: 'Search update', items: ['Search works'] } },
  }]);
  const view = mount(shared(), true, (comparison) => comparisons.push(comparison));
  try {
    equal(view.root.querySelector('.plan-map-part[data-state="now"] strong')?.textContent, 'Abrir a conversa');
    equal(view.root.querySelector('.plan-map-part[data-state="missing"] strong')?.textContent, 'Voltar sem perder a busca');
    ok(view.root.querySelector('.plan-map-live')?.textContent?.includes('9 min'), 'last time a part started working');
    const list = view.root.querySelector('.reply-plan');
    ok(list && view.root.querySelector('.plan-map')!.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING, 'the steps follow the map');
    equal(list?.querySelector('.plan-head')?.getAttribute('aria-expanded'), 'false', 'the steps are one folded line');
    ok(list?.querySelector('.plan-head')?.textContent?.includes('Internal work'));
    equal(list.querySelector('li'), null, 'internal plan steps start folded');
    const living = view.root.querySelector('.living-view');
    ok(living && living.textContent?.includes('Search works'), 'the living view remains under the same reply');
    ok(list.compareDocumentPosition(living) & Node.DOCUMENT_POSITION_FOLLOWING, 'the living view follows the folded steps');
    view.root.querySelector<HTMLButtonElement>('.plan-map-proof-toggle')!.click();
    equal(view.root.querySelector('.plan-map-proof p')?.textContent, 'Typed pizza, list showed 3 results');
    await Promise.resolve();
    await Promise.resolve();
    equal(view.root.querySelector<HTMLImageElement>('.plan-map-proof img')?.src, picture);
    equal(requested.join(','), 'new', 'proof and thumbnail share the newest picture');
    equal(document.activeElement, view.root.querySelector('.plan-map-proof'), 'the proof is in keyboard focus');
    view.root.querySelector<HTMLButtonElement>('.plan-map-compare')!.click();
    equal(comparisons[0]?.before, 'old');
    equal(comparisons[0]?.after, 'new');
    const plan = shared();
    view.setPlan({ ...plan, parts: plan.parts!.map((part) => ({ ...part, pictures: part.id === 'search' ? ['old', 'old-s0'] : [] })) });
    equal(view.root.querySelector('.plan-map-compare'), null, 'sizes of one capture cannot open a comparison');
    view.setPlan({ ...plan, parts: plan.parts!.map((part) => ({ ...part, before: 'earlier', pictures: part.id === 'search' ? ['new'] : [] })) });
    view.root.querySelector<HTMLButtonElement>('.plan-map-compare')!.click();
    equal(comparisons[1]?.before, 'earlier');
    equal(comparisons[1]?.after, 'new');
  } finally {
    view.close();
    heardViews('plan-map-test', []);
    api.sitePicture = original;
  }
});

check('plan-map: folded areas and removed parts can be opened in a narrow conversation', () => {
  const plan = shared();
  const finished = { ...plan.parts![0]!, pictures: [] };
  const view = mount({ ...plan, parts: [
    ...Array.from({ length: 7 }, (_, n) => ({ ...finished, id: `a${n}`, area: `Finished ${n}` })),
    ...plan.parts!.slice(1),
    { ...finished, id: 'removed', area: 'Busca', removed: true, why: 'The request changed' },
  ] });
  view.root.style.width = '350px';
  try {
    equal(view.root.querySelector('.plan-map-panel h3')?.textContent, 'Inside Busca');
    equal(view.root.querySelectorAll('.plan-map-areas .plan-map-area').length, 2);
    equal(getComputedStyle(view.root.querySelector('.plan-map-blocks')!).gridAutoFlow, 'row', 'the blocks stack');
    ok(view.root.scrollWidth <= view.root.clientWidth, 'the map fits the available width');
    equal(view.root.querySelector('.plan-map-part[data-state="removed"]'), null);
    view.root.querySelector<HTMLButtonElement>('.plan-map-more')!.click();
    ok(view.root.querySelector('.plan-map-part[data-state="removed"]')?.textContent?.includes('The request changed'));
    view.root.querySelector<HTMLButtonElement>('.plan-map-area-pile')!.click();
    view.root.querySelector<HTMLButtonElement>('.plan-map-folded button')!.click();
    equal(view.root.querySelector('.plan-map-panel h3')?.textContent, 'Inside Finished 0');
  } finally { view.close(); }
});

check('plan-map: the internal plan can still be read in Technical details', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => createComponent(DetailsPane, {
    conversationId: 'plan-map-details-test', messages: [], background: [], plan: shared(),
    changes: { id: 'plan-map-details-test', files: [], loading: false },
    onBack: () => {}, onClose: () => {},
  }), root);
  try {
    ok(root.querySelector('.plan li')?.textContent?.includes('Internal work'));
    equal(root.querySelector('.plan-head'), null, 'opening Technical details is enough to show the steps');
  } finally { dispose(); root.remove(); }
});

check('plan-map: the person still sees a risk notice with no technical steps', () => {
  const view = mount({ ...shared(), steps: [], size: 'risky', raisedBecause: 'publish' }, true);
  try {
    ok([...view.root.querySelectorAll('[role="status"]')].some((node) => node.textContent?.includes('publishes or changes shared history')));
    ok(view.root.querySelector('.plan-map'));
  } finally { view.close(); }
});

check('plan-map: a parts-only update shows why working search came back', () => {
  const plan = shared();
  const view = mount(plan, true);
  try {
    view.setPlan({ ...plan, steps: [], parts: plan.parts!.map((part) => part.id === 'search'
      ? { ...part, state: 'redo', why: 'Total was wrong going from 1 to 2' }
      : part) });
    ok(view.root.querySelector('.plan-map-part[data-state="redo"]')?.textContent?.includes('Worked · being redone'));
    ok(view.root.querySelector('.plan-map-hanging')?.textContent?.includes('Total was wrong going from 1 to 2'));
  } finally { view.close(); }
});

check('plan-map: a reopened parts-only conversation still shows the map when all parts work', () => {
  const plan = shared();
  const view = mount({ ...plan, steps: [], parts: plan.parts!.map((part) => ({ ...part, state: 'done', pictures: [], evidence: 'Search works' })) });
  try {
    equal(view.root.querySelector('.plan-map-summary')?.textContent, '3 of 3 parts working');
    equal(view.root.querySelector('.plan-map-areas'), null, 'one area has no strip');
    equal(view.root.querySelector('.plan-map-live'), null, 'a reopened idle reply has no running clock');
    view.root.querySelector<HTMLButtonElement>('.plan-map-pile button')!.click();
    equal(view.root.querySelectorAll('.plan-map-list .plan-map-part').length, 2, 'see the two parts folded behind the latest');
  } finally { view.close(); }
});

check('plan-map: failed checks show on the part under way and their count in the finished part', async () => {
  const original = api.sitePicture;
  api.sitePicture = async () => picture;
  const plan = shared();
  const view = mount({ ...plan, parts: plan.parts!.map((part) => part.id === 'open' ? { ...part, tries: 2 } : part) }, true);
  try {
    ok(view.root.querySelector('.plan-map-live strong')?.textContent?.endsWith(' · 2 tries failed, fixing'), 'the live line says the part is being fixed');
    view.root.querySelector<HTMLButtonElement>('.plan-map-proof-toggle')!.click();
    equal(view.root.querySelector('.plan-map-tries'), null, 'a part that passed first time shows no count');
    view.root.querySelector<HTMLButtonElement>('.plan-map-proof-toggle')!.click();
    view.setPlan({ ...plan, parts: plan.parts!.map((part) => part.id === 'open' ? { ...part, tries: 1 } : part) });
    ok(view.root.querySelector('.plan-map-live strong')?.textContent?.endsWith(' · 1 try failed, fixing'), 'one try uses the singular');
    view.setPlan({ ...plan, parts: plan.parts!.map((part) => part.id === 'open' ? { ...part, tries: 1, tries_passed: true } : part) });
    ok(view.root.querySelector('.plan-map-live strong')?.textContent?.endsWith(' · 1 check failed before it passed'), 'approval ends the fixing message while the part is still now');
    view.setPlan({ ...plan, parts: plan.parts!.map((part) =>
      part.id === 'open' ? { ...part, state: 'redo', why: 'Search changed', tries: 2 } : part) });
    ok(view.root.querySelector('.plan-map-live strong')?.textContent?.endsWith(' · 2 tries failed, fixing'), 'redo shows its count on the live line');
    view.setPlan({ ...plan, parts: plan.parts!.map((part) => part.id === 'search' ? { ...part, tries: 1 } : part) });
    equal(view.root.querySelector('.plan-map-live strong')?.textContent?.includes('failed'), false, 'no count without failures');
    equal(view.root.querySelector('.plan-map-part[data-state="done"]')?.textContent?.includes('failed'), false, 'the block itself names no failures');
    view.root.querySelector<HTMLButtonElement>('.plan-map-proof-toggle')!.click();
    equal(view.root.querySelector('.plan-map-tries')?.textContent, '1 check failed');
    view.setPlan({ ...plan, parts: plan.parts!.map((part) => part.id === 'search' ? { ...part, tries: 2, tries_passed: true } : part) });
    equal(view.root.querySelector('.plan-map-tries')?.textContent, '2 checks failed before it passed');
  } finally {
    view.close();
    api.sitePicture = original;
  }
});

check('plan-map: with no part under way the live line is neutral and says how old the map is', () => {
  const plan = shared();
  const partsAt = Date.now() - 6 * 3_600_000;
  const view = mount({ ...plan, parts: plan.parts!.map((part) => ({ ...part, state: part.state === 'now' ? 'missing' as const : part.state, since: partsAt })), partsAt }, true);
  try {
    const line = view.root.querySelector('.plan-map-live')!;
    equal(line.hasAttribute('data-quiet'), true);
    equal(line.textContent, 'Map updated 6 h ago · it may be behind the work');
    equal(getComputedStyle(line).backgroundColor === getComputedStyle(view.root.querySelector('.plan-map-panel')!).backgroundColor, true, 'not amber');
    view.setPlan(shared());
    equal(view.root.querySelector('.plan-map-live')!.hasAttribute('data-quiet'), false, 'amber again with a part under way');
  } finally { view.close(); }
});

check('plan-map: a map from an earlier request folds into one line, and a fresh map says how many worked before', () => {
  const plan = shared();
  // Last changed before the person's message (at 1 in `mount`).
  const done = plan.parts!.map((part) => ({ ...part, state: 'done' as const, since: 0, evidence: 'ok' }));
  const view = mount({ ...plan, steps: [], parts: done, at: Date.now() }, true);
  try {
    equal(view.root.querySelector('.plan-map'), null, 'an old map is not shown as the current one');
    const fold = view.root.querySelector<HTMLButtonElement>('.plan-map-before')!;
    equal(fold.textContent, 'Before: 3 parts working');
    fold.click();
    ok(view.root.querySelector('.plan-map'), 'it opens');
    equal(view.root.querySelector('.plan-map-live'), null, 'no live line on an old map');
    view.setPlan({ ...plan, earlier: 15 });
    equal(view.root.querySelector('.plan-map-before'), null);
    equal(view.root.querySelector('.plan-map-earlier')?.textContent, 'Before: 15 parts working');
  } finally { view.close(); }
});

/** The words of an element's text that are drawn on more than one line (broken inside). */
function brokenWords(element: Element) {
  const text = element.lastChild!;
  return [...text.textContent!.matchAll(/\S+/g)].filter((word) => {
    const range = document.createRange();
    range.setStart(text, word.index);
    range.setEnd(text, word.index + word[0].length);
    // WebKit splits one line into several rects where a glyph comes from another font, so a break is pieces on different lines.
    const tops = [...range.getClientRects()].filter((r) => r.width > 0).map((r) => r.top);
    return Math.max(...tops) - Math.min(...tops) > 2;
  }).map((word) => word[0]);
}

check('plan-map: an area title never breaks inside a word, and the pile keeps its icon by its count and is as wide as a card', async () => {
  const plan = shared();
  const names = ['Configurações', 'Internacionalização', 'Personalização', 'Janela', 'Busca'];
  const working = { ...plan.parts![0]!, pictures: [] };
  for (const width of [720, 1280]) {
    const view = mount({ ...plan, parts: [
      ...names.slice(0, 4).map((area, n) => ({ ...working, id: `w${n}`, area })),
      ...Array.from({ length: 3 }, (_, n) => ({ ...working, id: `b${n}`, area: 'Busca', since: working.since - n })),
      ...plan.parts!.slice(1),
    ] }, true);
    view.root.style.width = `${width}px`;
    try {
      view.root.getBoundingClientRect();
      await document.fonts.ready;
      for (const title of view.root.querySelectorAll('.plan-map-area strong')) deepEqual(brokenWords(title), [], `${title.textContent} at ${width}`);
      const pile = view.root.querySelector('.plan-map-pile')!;
      const count = pile.querySelector('strong')!;
      deepEqual(brokenWords(count), [], `pile count at ${width}`);
      const icon = pile.querySelector('svg')!;
      ok(icon.getBoundingClientRect().top >= count.getBoundingClientRect().top - 1 && icon.getBoundingClientRect().bottom <= count.getBoundingClientRect().bottom + 1, `icon beside its count at ${width}`);
      ok(pile.scrollWidth <= pile.clientWidth, `pile fits at ${width}`);
      if (width > 700) {
        const card = view.root.querySelector('.plan-map-blocks > .plan-map-part')!;
        ok(Math.abs(pile.getBoundingClientRect().width - card.getBoundingClientRect().width) <= 1, `pile and card share a width at ${width}: ${pile.getBoundingClientRect().width} ${card.getBoundingClientRect().width}`);
      }
      ok(view.root.scrollWidth <= view.root.clientWidth);
    } finally { view.close(); }
  }
});

check('plan-map: an old status says its age and never hides a newer step', () => {
  const at = Date.now();
  const m: Message = { id: 'a', role: 'assistant', text: '', at, now: 'Fixing the login', nowAt: at - 60_000 };
  equal(statusOf(m, at)?.old, undefined, 'a fresh status shows as it is');
  equal(statusOf({ ...m, nowAt: at - 10 * 60_000 }, at)?.old, at - 10 * 60_000, 'an old one carries its time');
  const step = { id: 't', name: 'Edit', input: {}, started: at - 60_000 } as NonNullable<Message['tools']>[number];
  equal(statusOf({ ...m, nowAt: at - 10 * 60_000, tools: [step] }, at), undefined, 'a newer open step wins');
  equal(statusOf({ ...m, tools: [step] }, at)?.text, 'Fixing the login', 'a fresh status is kept beside a step');
});
