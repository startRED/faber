import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../src-tauri/src/themes.json';
import { api, type AppEvent, type LivingView } from '../../ui/api.ts';
import { t } from '../../ui/i18n.ts';
import { heardViews, LivingViews, viewBlocks, viewName, withoutViews } from '../../ui/LivingViews.tsx';
import { createHold } from '../../ui/quiet.ts';
import { PieceReply } from '../../ui/VisualPiece.tsx';
import { check, deepEqual, equal, ok } from './check.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

const sampleViews = (at: number): LivingView[] => [
  { id: 'map', messageId: 'r1', at, root: { id: 'root', kind: 'Map', parts: [
    { id: 'p1', kind: 'Part', area: 'Site', name: 'Login page', state: 'now' },
    { id: 'p2', kind: 'Part', area: 'Site', name: 'Booking form', state: 'done', why: 'Needs the login first', check: { kind: 'check', id: 'e2e' } },
    { id: 'p3', kind: 'Part', area: 'Data', name: 'Customer list', state: 'done', check: { kind: 'check', id: 'unit' }, files: { kind: 'files', id: 'src/data/**' } },
  ] }, facts: {
    'check:unit': { seen: 'check', passed: true, at: at - 4 * 60_000, changedAfter: false },
    'check:e2e': { seen: 'check', passed: null, at: null, changedAfter: false },
    'files:src/data/**': { seen: 'files', changed: 3 },
  } },
  { id: 'compare', messageId: 'r1', at, root: { id: 'root', kind: 'Compare', title: 'Booking page', before: { kind: 'picture', id: 'p-11' }, after: { kind: 'picture', id: 'latest' }, note: 'The form moved up' },
    facts: { 'picture:latest': { seen: 'picture', call: 'browse-7', at } } },
  { id: 'helpers', messageId: 'r1', at, root: { id: 'root', kind: 'Stack', children: [
    { id: 'crew', kind: 'Team', members: [
      { kind: 'Member', name: 'Reviewer', task: 'Reads the login change', helper: { kind: 'helper', id: 'ada' } },
      { kind: 'Member', name: 'Tester', task: 'Runs the booking checks', helper: { kind: 'helper', id: 'h-9' } },
    ] },
    { id: 'n', kind: 'Piece', data: { type: 'checklist', title: 'Before release', items: ['Sign in works', 'Booking saves'] } },
  ] }, facts: { 'helper:ada': { seen: 'helper', state: 'running', title: 'Login review' } } },
];

function mount(conversationId: string) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:24px;top:0;width:720px;max-height:780px;overflow-y:auto';
  for (const [key, value] of Object.entries(themes.css.base)) host.style.setProperty(`--${key}`, value);
  document.body.append(host);
  const dispose = render(() => createComponent(LivingViews, { conversationId }), host);
  return { host, close: () => { dispose(); host.remove(); heardViews(conversationId, []); } };
}

check('living views: each kind is drawn by Faber under a fixed header, and each fact is what Faber saw, found or not, with no raw id', async () => {
  const sitePicture = api.sitePicture;
  api.sitePicture = async (_id, call) => (call === 'browse-7' ? PIXEL : null);
  const now = Date.now();
  heardViews('lv-kinds', sampleViews(now - 3 * 24 * 3600_000));
  const view = mount('lv-kinds');
  try {
    await settle();
    const cards = view.host.querySelectorAll<HTMLElement>('.living-view');
    equal(cards.length, 3, 'one card per view');
    for (const card of cards) {
      const head = card.querySelector('.living-view-head')!;
      ok(head.textContent!.includes(t('views.byAi')), 'every card says the AI wrote it');
      ok(head.textContent!.includes(t('quota.age.day', { n: 3 })), `an age past a day reads in days: ${head.textContent}`);
      for (const raw of ['e2e', 'unit', 'p-11', 'browse-7', 'ada', 'h-9', 'src/data']) ok(!card.textContent!.includes(raw), `no raw id ${raw}: ${card.textContent}`);
      equal(card.querySelector('a, [style], iframe, script'), null, 'no link, style or authored markup');
      equal([...card.querySelectorAll<HTMLButtonElement>('button:not(.living-view-shot)')].filter((b) => !b.matches(':disabled')).length, 0, 'no action control');
    }
    const [map, compare, team] = [...cards];
    deepEqual([...map!.querySelectorAll('h3')].map((h) => h.textContent), [t('views.name.map')], 'a known name in the person\'s language');
    equal(team!.querySelector('h3')!.textContent, 'helpers', 'any other name as written');
    deepEqual([...map!.querySelectorAll('.living-view-area h4')].map((h) => h.textContent), ['Site', 'Data'], 'parts grouped by area in order');
    const facts = [...map!.querySelectorAll('.living-view-fact')].map((f) => f.textContent);
    deepEqual(facts, [
      `${t('views.seen')}${t('views.check.notRun')}`,
      `${t('views.seen')}${t('views.check.passed')} · ${t('quota.age.day', { n: 3 })}`,
      `${t('views.seen')}${t('views.files', { n: 3 })}`,
    ]);
    const slots = [...compare!.querySelectorAll('.living-view-slot')];
    ok(slots[0]!.textContent!.includes(t('views.notFound')), 'a picture Faber does not hold reads not found');
    equal(slots[1]!.querySelector('img')?.getAttribute('src'), PIXEL, 'the picture Faber kept, drawn');
    const members = [...team!.querySelectorAll('.living-view-member')];
    ok(members[0]!.textContent!.includes(`Login review · ${t('views.helper.running')}`));
    ok(members[1]!.textContent!.includes(t('views.notFound')));
    const [first, second] = members.map((m) => m.querySelector('.living-view-task')!.getBoundingClientRect().left);
    equal(first, second, 'the task column lines up');
    ok(team!.querySelector<HTMLFieldSetElement>('fieldset.living-view-piece')!.disabled, 'a piece is today\'s drawing, its controls off');
  } finally { view.close(); api.sitePicture = sitePicture; }
});

check('living views: done with no check named, a check Faber did not see pass, or files changed since it passed, reads as the AI claim', async () => {
  const at = Date.now();
  const part = (check?: string) => ({ kind: 'Part' as const, area: 'A', name: check ?? 'none', state: 'done' as const, check: check ? { kind: 'check' as const, id: check } : undefined });
  heardViews('lv-claim', [{ id: 'map', messageId: 'r1', at, root: { kind: 'Map', parts: [part('passed'), part('failed'), part('changed'), part('never'), part('gone'), part()] }, facts: {
    'check:passed': { seen: 'check', passed: true, at, changedAfter: false },
    'check:failed': { seen: 'check', passed: false, at, changedAfter: false },
    'check:changed': { seen: 'check', passed: true, at, changedAfter: true },
    'check:never': { seen: 'check', passed: null, at: null, changedAfter: false },
  } }]);
  const view = mount('lv-claim');
  try {
    await settle();
    const states = [...view.host.querySelectorAll('.living-view-state')].map((s) => s.textContent);
    const [done, said, unnamed] = [t('planMap.done'), t('views.unconfirmed'), t('views.unchecked')];
    deepEqual(states, [done, said, said, said, said, unnamed], 'only a passing check with nothing changed since keeps the plain done');
  } finally { view.close(); }
});

check('living views: a patch redraws its card in place, never a second card', async () => {
  const [first] = sampleViews(Date.now());
  heardViews('lv-patch', [first!]);
  const view = mount('lv-patch');
  try {
    await settle();
    const card = view.host.querySelector('.living-view');
    ok(card);
    const patched: LivingView = { ...first!, messageId: 'r2', root: { id: 'root', kind: 'Map', parts: [{ id: 'p1', kind: 'Part', area: 'Site', name: 'Login page', state: 'now' }] } };
    heardViews('lv-patch', [patched]);
    await settle();
    equal(view.host.querySelectorAll('.living-view').length, 1, 'still one card');
    equal(view.host.querySelector('.living-view'), card, 'the same card');
    equal(view.host.querySelector('.living-view-state')!.textContent, t('planMap.now'));
  } finally { view.close(); }
});

check('living views: the block is hidden from the reply, one the engine applied leaves a quiet line, a refused or unfinished one nothing', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const closed = 'Here is the map.\n\n```faber-view map\nroot = Map([p1])\np1 = Part("Site", "Login", now)\n```\n\nAll set.';
  const [text, setText] = createSignal('Working.\n\n```faber-view map\nroot = Map([p1])\np1 = Part("Si');
  const dispose = render(() => createComponent(PieceReply, { get text() { return text(); }, conversationId: 'lv-block', messageId: 'r1', offset: 0, answers: [] }), host);
  try {
    await settle();
    ok(!host.textContent!.includes('root ='), 'a streaming block shows nothing');
    equal(host.querySelector('.living-view-line'), null);
    setText(closed);
    await settle();
    ok(!host.textContent!.includes('root =') && !host.textContent!.includes('faber-view'), host.textContent!);
    ok(host.textContent!.includes('Here is the map.') && host.textContent!.includes('All set.'));
    equal(host.querySelector('.living-view-line'), null, 'no line until the engine says the patch changed the view');
    heardViews('lv-block', [{ id: 'map', messageId: 'r1', at: Date.now(), changedBy: ['r0'] }]);
    await settle();
    equal(host.querySelector('.living-view-line'), null, 'a block of this message the engine refused leaves nothing');
    heardViews('lv-block', [{ id: 'map', messageId: 'r1', at: Date.now(), changedBy: ['r0', 'r1'] }]);
    await settle();
    equal(host.querySelectorAll('.living-view-line').length, 1);
    equal(host.querySelector('.living-view-line')!.textContent, t('views.updated', { name: viewName('map') }));
    deepEqual(viewBlocks('~~~ faber-view\nroot = null\n~~~').map((b) => [b.id, b.closed]), [['main', true]], 'tilde fence, default id');
    // Inside another fence it is that block's text, as the engine reads it; a shorter fence does not close a longer one.
    deepEqual(viewBlocks('````md\n```faber-view map\nroot = null\n```\n````\n'), [], 'nested in a fence: text');
    deepEqual(viewBlocks('````faber-view\nroot = null\n```\n').map((b) => b.closed), [false], 'closed only by four marks or more');
    equal(withoutViews(closed), 'Here is the map.\n\n\nAll set.', 'Copy takes the words, never the block');
  } finally { dispose(); host.remove(); heardViews('lv-block', []); }
});

check('living views: while held, only the newest views event per conversation is kept', () => {
  const delivered: AppEvent[] = [];
  const hold = createHold((e) => delivered.push(e));
  hold.hold(true);
  const views = sampleViews(0);
  hold.push({ type: 'views', conversationId: 'a', views: views.slice(0, 1) });
  hold.push({ type: 'views', conversationId: 'b', views });
  hold.push({ type: 'views', conversationId: 'a', views: views.slice(0, 2) });
  equal(hold.waiting, 2);
  hold.hold(false);
  deepEqual(delivered.map((e) => e.type === 'views' && [e.conversationId, e.views.length]), [['a', 2], ['b', 3]]);
});
