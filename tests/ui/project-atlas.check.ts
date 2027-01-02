import { createComponent, createSignal, Show } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type ProjectAtlas as Atlas } from '../../ui/api.ts';
import { kindOf } from '../../ui/atlas-layout.ts';
import { t, useLanguage } from '../../ui/i18n.ts';
import { ProjectAtlas } from '../../ui/ProjectAtlas.tsx';
import { check, equal, ok } from './check.ts';
import { inApp, settle, talked } from './door.ts';

const file = (path: string, uses: number[] = [], at = 0) => ({ path, uses, bytes: 900, at });
const NOW = Date.now();
const ATLAS: Atlas = {
  files: [file('src/bosses/titan.js', [2]), file('src/bosses/guard.js'), file('src/items/blade.js', [], NOW - 1000), file('art/titan.png'), file('art/wing 2.png'), file('package.json'), file('story/plan.md'), file('vendor/lib.js')],
  foreign: [{ at: 'vendor', files: 1 }], cut: false, left: ['backups'],
  notes: [
    { path: '.faber/notes/index.md', links: ['.faber/notes/balance.md'], missing: [], files: [], stale: false, text: '- [[balance]]' },
    { path: '.faber/notes/balance.md', links: [], missing: ['drops'], files: ['src/items/blade.js'], stale: false, text: '- Files: `src/items/blade.js`\n- The blade does 42 (`src/items/blade.js`).\n- Nothing else yet.' },
  ],
  work: [{ id: 'talk', title: 'Stronger blade', at: 1_700_000_000_000, files: ['src/items/blade.js'], recap: 'The blade went to 60.', copy: true }],
};
/** What each file of the project says when it is opened. */
const TEXTS: Record<string, string> = {
  '.faber/notes/balance.md': '# Balance\n\n- Files: `src/items/blade.js`\n- The blade does 42 (`src/items/blade.js`).\n- See [[plan]].\n\n## Checks\n\n`tests/blade.js`\n',
  'story/plan.md': '# The plan\n\n**Bold** steps.\n\n![wing](../art/wing%202.png)\n',
  'src/items/blade.js': "const damage = 42; // strong\n/* two\nlines */\n",
};
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

interface Seen { said: string[]; reads: (string | undefined)[]; asked: string[]; leases: string[] }
async function open(atlas: Atlas | 'fail' | ((n: number) => Atlas), run: (root: HTMLElement, seen: Seen, props: { stamp: (n: number) => void; project: (id: string) => void }) => Promise<void>, width = 1200) {
  const before = { ...api };
  const seen: Seen = { said: [], reads: [], asked: [], leases: [] };
  api.projectAtlas = async (_, conversation) => { seen.reads.push(conversation); if (atlas === 'fail') throw new Error('gone'); return structuredClone(typeof atlas === 'function' ? atlas(seen.reads.length) : atlas); };
  api.readFileAt = async (id, path) => {
    seen.asked.push(`${id} ${path}`);
    const text = TEXTS[path];
    return { path, text: text ?? '', first: 1, total: text?.split('\n').length ?? 0, binary: false, tooLarge: false, ...(text === undefined ? { error: 'error.file.missing' } : {}) } as Awaited<ReturnType<typeof api.readFileAt>>;
  };
  api.mediaEnter = async (id) => { seen.leases.push(`in ${id}`); return id; };
  api.mediaLeave = async (id) => { seen.leases.push(`out ${id}`); };
  api.mediaGrant = async (id, path) => { seen.asked.push(`${id} ${path}`); return PIXEL; };
  api.mediaRelease = async () => {};
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  root.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:760px;display:flex`;
  document.body.append(root);
  useLanguage('en');
  const [stamp, setStamp] = createSignal(0);
  const [project, setProject] = createSignal('p');
  const [on, setOn] = createSignal(true);
  const dispose = render(() => createComponent(Show, { keyed: true, get when() { return on(); }, get children() {
    return createComponent(ProjectAtlas, { get projectId() { return project(); }, get stamp() { return stamp(); }, name: 'Game', working: ['art/new.png'], onAsk: (text: string, copy?: string) => seen.said.push(copy ? `${copy}: ${text}` : text), onOpen: (id: string) => seen.said.push(`open ${id}`), onClose: () => { seen.said.push('close'); setOn(false); } });
  } }), root);
  try { await settle(80); await run(root, seen, { stamp: setStamp, project: setProject }); } finally { dispose(); root.remove(); Object.assign(api, before); localStorage.removeItem('faber.atlas.seen.p'); localStorage.removeItem('faber.atlas.seen.q'); }
}
const button = (root: HTMLElement, words: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === words || b.getAttribute('aria-label') === words)!;
const panel = (root: HTMLElement) => root.querySelector('.atlas-side')!.textContent ?? '';
const press = (el: Element, key: string, more: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
const tap = async (el: Element | null | undefined) => { (el as HTMLElement).click(); await settle(60); };
const region = (root: HTMLElement, name: string) => [...root.querySelectorAll<HTMLButtonElement>('.atlas-part')].find((one) => one.querySelector('.atlas-part-name')?.textContent === name)!;
const tile = (root: HTMLElement, path: string) => root.querySelector<HTMLButtonElement>(`.atlas-tile[aria-label="${path}"]`);
const way = (root: HTMLElement) => [...root.querySelectorAll('.atlas-way button')].map((one) => one.textContent).join(' > ');
const write = async (root: HTMLElement, text: string) => { const input = root.querySelector<HTMLInputElement>('.atlas-search input')!; input.value = text; input.dispatchEvent(new InputEvent('input', { bubbles: true })); await settle(); };

check('project map: the whole project is on one screen, and a part says what it is, what it touches and what was done there', async () => {
  await open(ATLAS, async (root, { said }) => {
    for (const path of ['src/bosses/titan.js', 'src/items/blade.js', 'story/plan.md']) ok(tile(root, path), path);
    const stage = root.querySelector('.atlas-stage')!.getBoundingClientRect();
    for (const one of root.querySelectorAll('.atlas-part, .atlas-tile')) { const box = one.getBoundingClientRect(); ok(box.left >= stage.left && box.right <= stage.right && box.top >= stage.top && box.bottom <= stage.bottom); }
    ok(['8 files', 'Stronger blade', 'Balance', 'backups', 'vendor'].every((word) => panel(root).includes(word)), panel(root));
    equal([...root.querySelectorAll('.atlas-part.busy .atlas-part-name')].map((one) => one.textContent).join(), 'art', 'a new file lights the folder it is in');
    ok(region(root, 'vendor').classList.contains('foreign'), 'what others made is told apart');
    await tap(region(root, 'src'));
    equal(way(root), 'Game > src');
    await tap(region(root, 'items'));
    equal(way(root), 'Game > src > items');
    ok(['src/items', 'The blade does 42', 'The blade went to 60.'].every((word) => panel(root).includes(word)), panel(root));
    ok(!panel(root).includes('Nothing else yet') && !panel(root).includes('Files: src'), 'only the lines that say something of it');
    await tap(button(root, t('map.ask')));
    ok(said[0]?.includes('src/items'));
  });
});

check('project map: a document opens beside the map as a page, with its pictures, and its links are steps one can take back', async () => {
  await open(ATLAS, async (root, { asked }) => {
    await tap(button(root, 'Balance'));
    const page = () => root.querySelector('.atlas-reader .md');
    equal(page()?.querySelector('h1')?.textContent, 'Balance');
    ok(!page()!.textContent!.includes('Files:'), 'what the note lists of its files is above it already');
    ok(page()!.textContent!.includes('tests/blade.js'), 'its own sections stay whole');
    ok(panel(root).includes('drops'), 'a part it names that is gone is told');
    ok(!region(root, 'src').classList.contains('dim') && region(root, 'story').classList.contains('dim'), 'the files it speaks of stay lit');
    await tap([...page()!.querySelectorAll('a')].find((one) => one.textContent === 'plan'));
    await settle(200);
    equal([page()?.querySelector('h1')?.textContent, page()?.querySelector('strong')?.textContent].join(), 'The plan,Bold');
    ok(page()!.querySelector('img'), 'a picture of the document is drawn');
    ok(asked.includes('map:p art/wing 2.png') && asked.includes('map:p story/plan.md'), asked.join());
    await tap(button(root, t('atlas.before')));
    equal(page()?.querySelector('h1')?.textContent, 'Balance');
    await tap([...page()!.querySelectorAll('a')].find((one) => one.textContent === 'src/items/blade.js'));
    equal([...root.querySelectorAll('.file-line')].map((one) => one.textContent).join('|'), 'const damage = 42; // strong|/* two|lines */| ');
    equal([...root.querySelectorAll('.file-line .tk-c')].map((one) => one.textContent).join('|'), '// strong|/* two|lines */', 'code has its colours, line by line');
    await tap(button(root, t('atlas.shut')));
    ok(!root.querySelector('.atlas-reader') && panel(root).includes('Stronger blade'));
  });
});

check('project map: a picture shows as itself, the next one is an arrow away, and a text opens after it', async () => {
  await open(ATLAS, async (root) => {
    await tap(tile(root, 'art/titan.png')); await settle(200);
    ok(root.querySelector('.atlas-reader figure img'), 'the picture');
    ok(root.querySelector('.atlas-strip')!.textContent!.includes(t('atlas.picAt', { n: 1, total: 2 })));
    press(root.querySelector('.atlas-strip')!, 'ArrowRight'); await settle(100);
    equal(root.querySelector('.atlas-bar h2')?.textContent, 'wing 2.png');
    await tap(tile(root, 'story/plan.md'));
    equal(root.querySelector('.atlas-reader h1')?.textContent, 'The plan');
    await tap(button(root, t('atlas.before')));
    equal(root.querySelector('.atlas-bar h2')?.textContent, 'wing 2.png', 'looking through pictures was one step');
  });
});

check('project map: the kinds, the time, the notes and the search each leave only what was asked for', async () => {
  await open(ATLAS, async (root, { said }) => {
    const drawn = () => [...root.querySelectorAll('.atlas-tile')].map((one) => one.getAttribute('aria-label')).sort().join();
    for (const [words, files] of [[t('atlas.kind.look'), 'art/titan.png,art/wing 2.png'], [t('atlas.sinceToday'), 'src/items/blade.js'], [t('atlas.withNotes'), 'src/items/blade.js']] as const) {
      await tap(button(root, words));
      equal(drawn(), files, words);
      ok(panel(root).includes(words), 'the panel lists them');
      await tap(button(root, words));
    }
    await write(root, 'titan');
    equal(drawn(), 'art/titan.png,src/bosses/titan.js');
    await tap(tile(root, 'src/bosses/titan.js'));
    await tap(button(root, t('atlas.shut')));
    equal([root.querySelector<HTMLInputElement>('.atlas-search input')!.value, drawn()].join(), 'titan,art/titan.png,src/bosses/titan.js', 'closing a result goes back to the search');
    await write(root, 'zzz');
    ok(panel(root).includes(t('atlas.nothing')) && root.querySelector('.atlas-map.none'));
    await write(root, '');
    await tap(root.querySelector('.atlas-works button'));
    await tap(button(root, t('atlas.openConversation')));
    equal(said.at(-1), 'open talk');
  });
});

check('project map: the copy a conversation works in is a version of the map, read and opened from there', async () => {
  await open(ATLAS, async (root, { reads, asked, leases, said }) => {
    await tap(root.querySelector('.atlas-works button'));
    await tap(button(root, t('atlas.seeCopy')));
    equal(reads.at(-1), 'talk');
    await tap(tile(root, 'story/plan.md'));
    ok(asked.includes('map:talk story/plan.md'), asked.join());
    ok(!leases.includes('in map:p') || leases.includes('out map:p'), 'the pictures of the other folder are let go');
    await tap(button(root, t('atlas.ask')));
    ok(said.at(-1)?.startsWith('talk: '), 'what is asked goes to the conversation of that copy');
  });
});

check('project map: the keyboard goes in, keeps its place and leaves one step at a time', async () => {
  await open(ATLAS, async (root, { said }) => {
    const src = region(root, 'src');
    src.focus(); await tap(src);
    equal(document.activeElement?.textContent, 'src', 'the focus is where the person is now');
    const listed = [...root.querySelectorAll<HTMLButtonElement>('.atlas-side .atlas-chip')].find((one) => one.textContent === 'Balance')!;
    listed.focus(); await tap(listed);
    ok(root.querySelector('.atlas-reader')!.contains(document.activeElement), 'a file opened from the words has the keyboard');
    press(document.activeElement!, 'Escape'); await settle();
    ok(!root.querySelector('.atlas-reader') && root.querySelector('.atlas')!.contains(document.activeElement));
    await tap(tile(root, 'src/items/blade.js'));
    const escape = async () => { press(root.querySelector('.atlas-way button')!, 'Escape'); await settle(); };
    await escape(); ok(!root.querySelector('.atlas-reader') && way(root) === 'Game > src');
    await escape(); equal(way(root), 'Game');
    press(root.querySelector('.atlas-way button')!, 'ArrowLeft', { altKey: true }); await settle();
    equal(way(root), 'Game > src', 'Alt and the arrow go back in the trail');
    press(root.querySelector('.atlas-way button')!, 'ArrowRight', { altKey: true }); await settle();
    await tap(button(root, t('atlas.kind.code')));
    await escape(); ok(button(root, t('atlas.kind.code')).getAttribute('aria-pressed') === 'false');
    equal(said.length, 0); await escape(); equal(said.join(), 'close');
    ok(Number(localStorage.getItem('faber.atlas.seen.p')) > 0, 'the time of this visit is kept for the next one');
  });
});

check('project map: what changed since the last visit is told, and a file that changes while it is open is read again', async () => {
  localStorage.setItem('faber.atlas.seen.p', String(NOW - 60_000));
  const later = (n: number): Atlas => ({ ...ATLAS, files: [...(n > 1 ? [file('a-new-one.md')].map((one) => ({ ...one, uses: [] })) : []), ...ATLAS.files.map((one) => ({ ...one, uses: one.uses.map((to) => to + (n > 1 ? 1 : 0)), bytes: one.path === 'story/plan.md' ? 900 + n : 900 }))] });
  await open(later, async (root, { asked }, { stamp }) => {
    await tap(root.querySelector('.atlas-news'));
    equal(root.querySelectorAll('.atlas-tile').length, 1);
    await tap(root.querySelector('.atlas-foot [aria-pressed="true"]'));
    await tap(tile(root, 'story/plan.md'));
    const before = asked.filter((one) => one.endsWith('story/plan.md')).length;
    const picture = tile(root, 'art/titan.png');
    stamp(1); await settle(200);
    equal(asked.filter((one) => one.endsWith('story/plan.md')).length, before + 1);
    equal(tile(root, 'art/titan.png'), picture, 'a picture that did not change is not drawn again');
  });
});

check('project map: another project opens from its start, and nothing of the first stays', async () => {
  await open(ATLAS, async (root, { leases }, { project }) => {
    await tap(region(root, 'src'));
    project('q'); await settle(100);
    equal(way(root), 'Game');
    ok(root.querySelector('.atlas-tile') && leases.filter((one) => one === 'in map:p').length === leases.filter((one) => one === 'out map:p').length, leases.join());
  });
});

check('project map: a folder with no room on the map is a name beside it, and a note is read again after each answer', async () => {
  const wide: Atlas = { ...ATLAS, files: [...ATLAS.files, ...Array.from({ length: 90 }, (_, n) => file(`part-${n}/a.js`)), file('odd/50%20off.md')] };
  await open(wide, async (root, { asked }, { stamp }) => {
    const names = [...root.querySelectorAll('.atlas-rest .atlas-chip')].map((one) => one.textContent);
    ok(names.length > 0 && names.length + [...root.querySelectorAll('.atlas-part[data-deep="1"]')].length >= 90, `${names.length}`);
    await write(root, 'off.md'); await tap(tile(root, 'odd/50%20off.md'));
    ok(asked.includes('map:p odd/50%2520off.md'), 'a percent sign of the name is no space');
    await tap(button(root, t('atlas.shut'))); await write(root, ''); await tap(button(root, 'Balance'));
    const before = asked.length;
    stamp(1); await settle(200);
    ok(asked.slice(before).includes('map:p .faber/notes/balance.md'));
  });
});

check('project map: a narrow window puts the map above its words, and a file takes the whole of it', async () => {
  for (const width of [800, 420]) await open(ATLAS, async (root) => {
    ok(root.querySelector('.atlas-stage')!.getBoundingClientRect().bottom <= root.querySelector('.atlas-side')!.getBoundingClientRect().top + 1, `${width}`);
    ok(root.querySelector('.atlas')!.scrollWidth <= width && root.querySelector('.atlas-side')!.scrollWidth <= width, `${width}`);
    await tap(button(root, 'Balance'));
    ok(root.querySelector('.atlas-reader')!.getBoundingClientRect().height > 560 && root.querySelector('.atlas')!.scrollWidth <= width, `${width}`);
  }, width);
});

check('project map: an empty folder and one that cannot be read say so', async () => {
  await open({ files: [], foreign: [], cut: false, left: [], notes: [], work: [] }, async (root) => ok(root.textContent?.includes(t('atlas.empty'))));
  await open('fail', async (root, { reads }) => {
    ok(root.textContent?.includes(t('map.failed')));
    button(root, t('atlas.again')).click(); await settle();
    equal(reads.length, 2);
  });
});

check('project map: a file says what it is for by its name alone', () => {
  equal(['src/a.ts', 'ui/app.css', 'art/x.png', 'docs/a.md', 'package.json', 'tests/a.test.ts', 'qa/x.py', 'LICENSE', 'game.tmod'].map(kindOf).join(), 'code,look,look,words,words,test,test,words,words');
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
