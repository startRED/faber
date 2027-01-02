import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type ProjectAtlas as Atlas } from '../../ui/api.ts';
import { kindOf } from '../../ui/atlas-layout.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { ProjectAtlas } from '../../ui/ProjectAtlas.tsx';
import { check, equal, ok } from './check.ts';
import { inApp, settle, talked } from './door.ts';

const file = (path: string, area: number, uses: number[] = []) => ({ path, area, uses, bytes: 900 });
const ATLAS: Atlas = {
  areas: [{ at: 'src/bosses', files: 2, uses: [{ to: 1, count: 3 }] }, { at: 'src/items', files: 40 }, { at: 'art', files: 3 }, { at: '', files: 1 }],
  files: [file('src/bosses/titan.js', 0, [2]), file('src/bosses/guard.js', 0), file('src/items/blade.js', 1), file('art/titan.png', 2), file('package.json', 3)],
  total: 46, cut: false, left: ['backups'],
  notes: [
    { path: '.faber/notes/index.md', links: ['.faber/notes/balance.md'], missing: [], files: [], stale: false, text: '- [[balance]]' },
    { path: '.faber/notes/balance.md', links: [], missing: ['drops'], files: ['src/items/blade.js'], stale: false, text: '- The blade does 42 (`src/items/blade.js`).\n- Nothing else yet.' },
  ],
  work: [{ id: 'talk', title: 'Stronger blade', at: 1_700_000_000_000, files: ['src/items/blade.js'], recap: 'The blade went to 60.' }],
};

async function open(atlas: Atlas | 'fail', run: (root: HTMLElement, said: string[], reads: () => number) => Promise<void>, width = 1200) {
  const before = api.projectAtlas;
  let reads = 0;
  api.projectAtlas = async () => { reads += 1; if (atlas === 'fail') throw new Error('gone'); return structuredClone(atlas); };
  const said: string[] = [];
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  root.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:760px;display:flex`;
  document.body.append(root);
  useLanguage('en');
  const dispose = render(() => createComponent(ProjectAtlas, { projectId: 'p', name: 'Game', working: ['art/new.png'], onAsk: (text: string) => said.push(text), onOpen: (id: string) => said.push(`open ${id}`), onClose: () => said.push('close') }), root);
  try { await settle(80); await run(root, said, () => reads); } finally { dispose(); root.remove(); api.projectAtlas = before; }
}
const button = (root: HTMLElement, words: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === words)!;
const panel = (root: HTMLElement) => root.querySelector('.atlas-side')!.textContent ?? '';
const press = (el: Element, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const tap = async (root: HTMLElement, el: Element) => {
  const box = el.getBoundingClientRect();
  const at = { clientX: box.left + box.width / 2, clientY: box.top + 2, button: 0, bubbles: true, pointerId: 1 };
  el.dispatchEvent(new PointerEvent('pointerdown', at));
  el.dispatchEvent(new PointerEvent('pointerup', at));
  await settle();
};

check('project map: the whole project is on one screen, and a part says what it is, what it touches and what was done there', async () => {
  await open(ATLAS, async (root, said) => {
    equal([root.querySelectorAll('.atlas-area').length, root.querySelectorAll('circle.atlas-dot').length, root.querySelectorAll('.atlas-note').length].join(), '4,5,1', 'the index is the way in, not a place');
    const stage = root.querySelector('.atlas-stage')!.getBoundingClientRect();
    for (const area of root.querySelectorAll('.atlas-area')) { const box = area.getBoundingClientRect(); ok(box.left >= stage.left && box.right <= stage.right && box.top >= stage.top && box.bottom <= stage.bottom); }
    ok(['46', 'Stronger blade', 'Balance', 'bosses', 'backups'].every((word) => panel(root).includes(word)), panel(root));
    equal(root.querySelectorAll('.atlas-area.busy').length, 1, 'a new file lights the part its folder is');
    await tap(root, root.querySelector('[data-area="1"]')!);
    ok(['items', 'src/items', 'The blade does 42', t('atlas.usedBy'), 'bosses', 'The blade went to 60.'].every((word) => panel(root).includes(word)), panel(root));
    ok(!panel(root).includes('Nothing else yet'), 'only the lines that name its files');
    equal(root.querySelectorAll('.atlas-area.dim').length, 2, 'what it does not touch steps back');
    button(root, t('map.ask')).click();
    ok(said[0]?.includes('src/items'));
  });
});

check('project map: a note, a file, a conversation, the kinds and the search each light their places', async () => {
  await open(ATLAS, async (root, said) => {
    root.querySelector<HTMLButtonElement>('.atlas-note')!.click(); await settle();
    ok(panel(root).includes('drops') && root.querySelectorAll('.atlas-ties .lit').length === 1);
    [...root.querySelectorAll<HTMLElement>('.atlas-words code')].find((one) => one.textContent === 'src/items/blade.js')!.click(); await settle();
    equal(root.querySelector('.atlas-about h2')?.textContent, 'blade.js', 'a file named in a note is a place on the map');
    ok(panel(root).includes('titan.js') && root.querySelectorAll('.atlas-links.files path').length === 1);
    button(root, t('atlas.all')).click(); await settle();
    root.querySelector<HTMLButtonElement>('.atlas-works button')!.click(); await settle();
    button(root, t('atlas.openConversation')).click();
    equal(said.at(-1), 'open talk');
    button(root, t('atlas.all')).click(); await settle();
    const look = button(root, t('atlas.kind.look')); look.click(); await settle();
    equal(root.querySelectorAll('circle.atlas-dot:not(.dim)').length, 1); look.click();
    const last = button(root, t('atlas.newest')); last.click(); await settle();
    equal(root.querySelector<SVGElement>('circle.atlas-dot:not(.dim)')?.dataset.file, '2'); last.click();
    const input = root.querySelector<HTMLInputElement>('.atlas-search input')!;
    input.value = 'titan'; input.dispatchEvent(new InputEvent('input', { bubbles: true })); await settle();
    equal(root.querySelectorAll('circle.atlas-dot:not(.dim)').length, 2);
    input.value = 'zzz'; input.dispatchEvent(new InputEvent('input', { bubbles: true })); await settle();
    ok(panel(root).includes(t('atlas.nothing')));
  });
});

check('project map: the keyboard picks a part, moves closer and leaves one step at a time', async () => {
  await open(ATLAS, async (root, said) => {
    const area = root.querySelector<SVGElement>('[data-area="0"]')!;
    area.focus(); press(area, 'Enter'); await settle();
    equal(area.getAttribute('aria-pressed'), 'true');
    button(root, t('atlas.closer')).click(); await settle();
    const scale = () => Number(/scale\(([\d.]+)\)/.exec(root.querySelector('.atlas-map > g[transform]')!.getAttribute('transform')!)![1]);
    ok(scale() > 1.3);
    press(area, 'Escape'); await settle(); equal(area.getAttribute('aria-pressed'), 'false');
    press(area, 'Escape'); await settle(); equal(scale(), 1);
    equal(said.length, 0); press(area, 'Escape'); equal(said.join(), 'close');
  });
});

check('project map: a window with no room at the sides keeps the notes above the map, and nothing scrolls sideways', async () => {
  for (const width of [900, 420]) await open(ATLAS, async (root) => {
    const note = root.querySelector('.atlas-note')!.getBoundingClientRect();
    for (const area of root.querySelectorAll('.atlas-area')) ok(area.getBoundingClientRect().top >= note.bottom, `${width}`);
    ok(root.querySelector('.atlas')!.scrollWidth <= width && root.querySelector('.atlas-side')!.scrollWidth <= width, `${width}`);
  }, width);
});

check('project map: an empty folder and one that cannot be read say so', async () => {
  await open({ areas: [], files: [], total: 0, cut: false, left: [], notes: [], work: [] }, async (root) => ok(root.textContent?.includes(t('atlas.empty'))));
  await open('fail', async (root, _, reads) => {
    ok(root.textContent?.includes(t('map.failed')));
    button(root, t('atlas.again')).click(); await settle();
    equal(reads(), 2);
  });
});

check('project map: a file says what it is for by its name alone', () => {
  equal(['src/a.ts', 'ui/app.css', 'art/x.png', 'docs/a.md', 'package.json', 'tests/a.test.ts', 'qa/x.py', 'LICENSE'].map(kindOf).join(), 'code,look,look,words,words,test,test,words');
});

check('project map: the page of a project opens it, and closing goes back to its door', async () => {
  const before = api.projectAtlas;
  api.projectAtlas = async () => structuredClone(ATLAS);
  try {
    await inApp(talked('door-atlas', 'project'), async (root) => {
      ok(!root.querySelector('.atlas'));
      root.querySelector<HTMLButtonElement>('.crumb-project')!.click(); await settle(120);
      root.querySelector<HTMLButtonElement>('.atlas-door')!.click(); await settle(120);
      ok(root.querySelector('.atlas-map') && root.querySelector('.main')!.classList.contains('covered'));
      press(root.querySelector('.atlas')!, 'Escape'); await settle(200);
      ok(!root.querySelector('.atlas'));
      equal(document.activeElement, root.querySelector('.atlas-door'));
    });
  } finally { api.projectAtlas = before; }
});
