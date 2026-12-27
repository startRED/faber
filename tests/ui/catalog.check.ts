import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import catalog from '../../src/projects/tools/tools.json';
import { api, type AppEvent, type AppState, type OpenHit, type ToolInventoryList, type ToolRow, type Vendor } from '../../ui/api.ts';
import { App } from '../../ui/App.tsx';
import { Catalog, forgetCatalogView } from '../../ui/Catalog.tsx';
import { catalogName, LANGUAGES, lang, t, useLanguage } from '../../ui/i18n.ts';

check('catalog: shipped servers carry licences, pinned trees and explicit Chat declarations', () => {
  equal(catalog.servers.length, 4);
  for (const row of catalog.servers) {
    ok(row.license.length > 0, `${row.id}: licence is shown by the existing card and detail`);
    equal(typeof row.chatSafe, 'boolean');
    ok(row.server.tree.length > 0);
    for (const pin of row.server.tree) {
      ok(pin.integrity.startsWith('sha512-'));
      ok(pin.url.startsWith('https://registry.npmjs.org/'));
    }
  }
  equal(catalog.servers.filter(row => row.chatSafe).map(row => row.id).sort().join(','), 'context7,sequential-thinking');
});
import type { Key } from '../../ui/locales/en.ts';
import { check, deepEqual, equal, frames, ok } from './check.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

check('catalog: every shipped item resolves to its shared name in every language', () => {
  const before = lang();
  try {
    for (const locale of LANGUAGES) {
      useLanguage(locale.code);
      for (const row of [...catalog.skills, ...catalog.servers, ...(catalog.runtimes ?? []), ...(catalog.plugins ?? [])]) {
        const key = `catalog.name.${row.id}` as Key;
        ok(Object.hasOwn(locale.messages, key), `${locale.code}: ${row.id} has a hand-written name`);
        const name = locale.messages[key];
        ok(typeof name === 'string' && name.trim().length > 0);
        equal(catalogName(row.id), name, `${locale.code}: names resolve without a storage-id fallback`);
      }
      ok(!Object.keys(locale.messages).some((key) => key.startsWith('kit.name.')), 'the work log has no second list of names');
    }
  } finally { useLanguage(before); }
});
const project = { id: 'catalog-project', name: 'Fixture project', path: 'C:/fixture/project' };
const sample = (): ToolRow[] => [
  { id: 'systematic-debugging', job: 'debugging', tier: catalog.skills.find((row) => row.id === 'systematic-debugging')!.tier as ToolRow['tier'], license: 'MIT', repo: 'fixture/debugging', home: 'https://github.com/fixture/debugging', version: 'abc123', installed: false, server: false },
  { id: 'ponytail', job: 'lean', tier: catalog.skills.find((row) => row.id === 'ponytail')!.tier as ToolRow['tier'], license: 'MIT', repo: 'fixture/simple', home: 'https://github.com/fixture/simple', version: 'def456', installed: true, enabled: false, server: false },
  { id: 'chrome-devtools', job: 'measure', license: 'Apache-2.0', repo: 'fixture/browser', home: 'https://github.com/fixture/browser', version: '1.0.0', installed: false, server: true, nodeAvailable: true },
];
const sources: ToolInventoryList[] = [{ vendor: 'claude', rows: [
  { name: 'ponytail', kind: 'skill', source: 'catalog', location: 'https://github.com/fixture/simple', enabled: false, catalogId: 'ponytail' },
  { name: 'personal-skill', kind: 'skill', source: 'user', location: 'C:/person/.claude/skills/personal-skill' },
  { name: 'team-plugin', kind: 'plugin', source: 'project', location: 'C:/person/.claude/plugins/installed_plugins.json' },
], issues: [{ source: 'user', kind: 'plugin', reason: 'unsupported' }] }];
type Options = { kits?: { id: string; items: string[] }[]; keepView?: boolean; rows?: ToolRow[]; hits?: OpenHit[]; failSearch?: string; conversations?: { id: string; title: string }[]; inventory?: ToolInventoryList[]; vendors?: Vendor[]; failList?: boolean; failInventory?: boolean; failInstall?: boolean; failToggle?: boolean; failRemove?: boolean; failRestore?: boolean; failReplace?: boolean };
const cards = (root: Element) => [...root.querySelectorAll<HTMLButtonElement>('[data-catalog-card]')];
const byId = (root: Element, id: string) => cards(root).find((card) => card.dataset.catalogCard === id)!;
function button(root: Element, key: Key) {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === t(key));
  ok(found, `button ${key}`); return found;
}
const tap = async (element: HTMLElement) => { element.click(); await tick(); };
const place = (root: Element, id: string) => tap(root.querySelector<HTMLButtonElement>(`[data-catalog-view="${id}"]`)!);
const kind = async (root: Element, id: string) => { const choice = root.querySelector<HTMLSelectElement>('[data-catalog-kind]')!; choice.value = id; choice.dispatchEvent(new Event('change', { bubbles: true })); await tick(); };
const tickAll = async (root: Element) => { for (const box of root.querySelectorAll<HTMLInputElement>('.catalog-pick')) box.click(); await tick(); };
function search(root: Element, value: string) {
  const input = root.querySelector<HTMLInputElement>('input[type=search]')!;
  input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
}
function keyboard(key: string, extra: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra }));
}
async function panel(options: Options = {}) {
  const before = { ...api }, language = lang(), store = structuredClone(options.rows ?? sample());
  const removed = new Map<string, ToolRow>();
  let listener: ((event: AppEvent) => void) | undefined;
  const calls = { list: 0, inventory: 0, install: [] as string[], remove: [] as string[], enabled: [] as boolean[], links: [] as string[], prepare: [] as string[], replace: [] as unknown[], search: [] as string[] };
  api.toolsClearRemoved = async () => {};
  api.on = async (receive) => { listener = receive; return () => {}; };
  api.toolsKits = async () => options.kits ?? [];
  api.toolsList = async () => { calls.list++; if (options.failList) throw 'error.tools.install'; return structuredClone(store); };
  api.toolsInventory = async () => { calls.inventory++; if (options.failInventory) throw 'error.tools.install'; return structuredClone(options.inventory ?? []); };
  api.toolsInstall = async (id) => { calls.install.push(id); if (options.failInstall) throw 'error.tools.install'; Object.assign(store.find((r) => r.id === id)!, { installed: true, hasCopy: true, enabled: store.find((r) => r.id === id)!.enabled !== false, status: undefined }); };
  api.toolsPrepareReplacement = async (id) => { calls.prepare.push(id); return { plan: { id, revision: calls.prepare.length }, from: 'old-pin', to: 'new-pin', enabled: store.find((r) => r.id === id)!.enabled !== false }; };
  api.toolsReplace = async (plan) => { calls.replace.push(plan); if (options.failReplace) throw 'error.tools.install'; const id = (plan as { id: string }).id; Object.assign(store.find((r) => r.id === id)!, { installed: true, hasCopy: true, status: undefined }); };
  api.toolsRemove = async (id) => { calls.remove.push(id); if (options.failRemove) throw 'error.tools.remove'; const row = store.find((r) => r.id === id)!; removed.set(id, structuredClone(row)); row.installed = false; };
  api.toolsRestore = async (id) => { Object.assign(store.find((r) => r.id === id)!, removed.get(id)); if (options.failRestore) throw 'error.tools.restore'; };
  api.toolsSetEnabled = async (id, enabled) => { calls.enabled.push(enabled); if (options.failToggle) throw 'error.tools.toggle'; store.find((r) => r.id === id)!.enabled = enabled; };
  api.openLink = async (url) => { calls.links.push(url); };
  api.mcpServers = async () => [];
  api.toolsSearch = async (query) => { calls.search.push(query); if (options.failSearch) throw options.failSearch; return structuredClone(options.hits ?? []); };
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:720px;height:600px;display:flex;flex-direction:column';
  root.dataset.motion = 'reduced';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  if (!options.keepView) forgetCatalogView();
  const mount = () => render(() => createComponent(Catalog, { projects: [project], vendors: options.vendors ?? ['claude'], conversations: options.conversations }), root);
  let dispose = mount();
  await tick();
  // `leave` and `enter` are the person going to Chat and back: the fixture's engine stays.
  return { root, leave: () => dispose(), enter: async () => { dispose = mount(); await tick(); }, calls, store, publish: () => listener?.({ type: 'catalog' }), close: () => { dispose(); root.remove(); Object.assign(api, before); useLanguage(language); } };
}

// Native visual audits reuse this fixture; this module is absent from production builds.
Object.assign(window, { __faberCatalogReplacementPreview: async () => {
  const rows = sample(); rows[1].status = 'error.tools.reinstall';
  const view = await panel({ rows });
  view.root.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;background:var(--bg);z-index:10000';
  await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
  await tap(button(view.root, 'catalog.replace'));
  return true;
} });

const audioRows = (): ToolRow[] => [
  { ...sample()[0], id: 'faster-whisper', job: 'audio', runtime: { kind: 'python', source: 'https://example.com/audio.whl', sha256: 'a'.repeat(64), size: 1024, weights_license: 'MIT', capability: 'align', command: '.venv/bin/python' }, uvAvailable: true },
  { ...sample()[0], id: 'utmosv2', job: 'audio', license: 'CC-BY-NC-4.0', runtime: { kind: 'python', source: 'https://example.com/qa.whl', sha256: 'a'.repeat(64), size: 1024, weights_license: 'MIT', capability: 'qa', command: '.venv/bin/python', min_vram_mb: 4096 }, uvAvailable: true },
  { ...sample()[0], id: 'audiobox-aesthetics', job: 'audio', runtime: { kind: 'python', source: 'https://example.com/aes.whl', sha256: 'a'.repeat(64), size: 2048, weights_license: 'CC-BY-4.0', capability: 'qa', command: '.venv/bin/python', min_vram_mb: 4096 }, uvAvailable: true },
];

Object.assign(window, { __faberAudioCatalogPreview: async () => {
  const view = await panel({ rows: audioRows() });
  view.root.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;background:var(--bg);z-index:10000';
  return true;
} });

check('catalog runtimes: licence warnings precede installation in every language', async () => {
  const language = lang();
  try {
    for (const locale of LANGUAGES) {
      useLanguage(locale.code);
      const rows = audioRows(), view = await panel({ rows });
      try {
        const mit = cards(view.root).find((card) => card.dataset.catalogCard === 'faster-whisper')!;
        const nc = cards(view.root).find((card) => card.dataset.catalogCard === 'utmosv2')!;
        const by = cards(view.root).find((card) => card.dataset.catalogCard === 'audiobox-aesthetics')!;
        equal(mit.querySelector('[data-license-notice]'), null);
        ok(nc.textContent?.includes(t('catalog.license.nonCommercial')), locale.code);
        ok(by.textContent?.includes(t('catalog.license.attribution')), locale.code);
        ok(by.textContent?.includes(t('catalog.runtimeMemory', { n: 4096 })));
        await tap(nc);
        ok(view.root.querySelector('.catalog-detail')?.textContent?.includes(t('catalog.license.nonCommercial')));
        const notices = [...view.root.querySelectorAll<HTMLElement>('.catalog-detail [data-license-notice]')];
        const info = view.root.querySelector<HTMLElement>('.catalog-detail [data-runtime-info]')!;
        const install = button(view.root, 'catalog.install').getBoundingClientRect();
        let previous = info.getBoundingClientRect().bottom;
        for (const notice of notices) {
          const box = notice.getBoundingClientRect();
          ok(box.top >= previous && box.bottom <= install.top, 'licence notices have separate readable lines before Install');
          previous = box.bottom;
        }
        deepEqual(view.calls.install, []);
        await tap(button(view.root, 'catalog.back'));
        // The model's licence is independent of the code's.
        view.store[1].license = 'MIT'; view.store[1].runtime!.weights_license = 'CC-BY-NC-4.0'; view.publish(); await tick();
        ok(cards(view.root).find((card) => card.dataset.catalogCard === 'utmosv2')?.textContent?.includes(t('catalog.license.nonCommercial')));
      } finally { view.close(); }
    }
  } finally { useLanguage(language); }
});

check('catalog runtimes: missing uv links to its own installer and cannot install', async () => {
  const rows = audioRows(); rows[0].uvAvailable = false;
  const view = await panel({ rows });
  try {
    const card = cards(view.root).find((card) => card.dataset.catalogCard === 'faster-whisper')!;
    ok(card.textContent?.includes(t('catalog.uvHelp')));
    await tap(card);
    ok(button(view.root, 'catalog.install').disabled);
    await tap(button(view.root, 'catalog.getUv'));
    deepEqual(view.calls.links, ['https://docs.astral.sh/uv/getting-started/installation/']);
    deepEqual(view.calls.install, []);
  } finally { view.close(); }
});

check('catalog runtimes: GPU memory warning blocks installation and refreshes when memory fits', async () => {
  const rows = audioRows(); rows[1].runtimeFits = false;
  const view = await panel({ rows });
  try {
    const card = cards(view.root).find((card) => card.dataset.catalogCard === 'utmosv2')!;
    ok(card.querySelector('[data-runtime-memory-unavailable]'));
    equal(card.parentElement?.querySelector('[data-catalog-quick-install]'), null);
    await tap(card);
    ok(view.root.querySelector('.catalog-detail [data-runtime-memory-unavailable]'));
    ok(button(view.root, 'catalog.install').disabled);
    deepEqual(view.calls.install, []);
    view.store[1].runtimeFits = true; view.publish(); await tick();
    equal(view.root.querySelector('[data-runtime-memory-unavailable]'), null);
    equal(button(view.root, 'catalog.install').disabled, false);
  } finally { view.close(); }
});

let closePipelinePreview: (() => void) | undefined;
Object.assign(window, { __faberCatalogPipelinePreview: async (detail: boolean) => {
  closePipelinePreview?.();
  const view = await panel();
  closePipelinePreview = view.close;
  useLanguage('pt-BR');
  view.root.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;background:var(--bg);z-index:10000';
  await tap(view.root.querySelector<HTMLButtonElement>('[data-pipeline-filter]')!);
  if (detail) await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-pipeline="production"]')!);
  const screen = view.root.querySelector('.catalog')!;
  equal(screen.scrollWidth, screen.clientWidth, 'the catalog fits this viewport');
  return true;
} });

check('catalog pipeline: searches, copies to Projects and returns focus without installing', async () => {
  const view = await panel();
  const oldClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  let copied = '';
  let rejectCopy = true;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => {
    if (rejectCopy) throw new Error('Clipboard unavailable');
    copied = text;
  } } });
  try {
    equal(view.root.querySelectorAll('[data-catalog-pipeline]').length, 0, 'default browsing stays focused on tools');
    search(view.root, 'rObLoX');
    equal(view.root.querySelectorAll('[data-catalog-pipeline]').length, 5);
    equal(view.root.querySelector('.catalog-empty'), null, 'pipeline-only results suppress the no-match state');
    const seen = new Set<string>();
    for (const id of ['concept', 'production', 'art3d', 'playtest', 'launch']) {
      const card = view.root.querySelector<HTMLButtonElement>(`[data-catalog-pipeline="${id}"]`);
      ok(card, `search shows ${id}`);
      await tap(card!);
      equal(document.activeElement, view.root.querySelector('.catalog-detail h1'));
      const prompt = view.root.querySelector<HTMLTextAreaElement>('[data-pipeline-prompt]');
      ok(prompt?.readOnly && prompt.value.includes('Roblox'), 'the starter prompt is visible and selectable');
      seen.add(prompt!.value);
      if (id === 'concept') {
        await tap(view.root.querySelector<HTMLButtonElement>('[data-pipeline-copy]')!);
        ok(view.root.querySelector('[data-pipeline-copy-state]')?.textContent, 'a failure keeps the prompt available');
        equal(copied, '');
        rejectCopy = false;
      }
      await tap(view.root.querySelector<HTMLButtonElement>('[data-pipeline-copy]')!);
      equal(copied, prompt!.value);
      keyboard('Escape'); await tick();
      equal(document.activeElement?.getAttribute('data-catalog-pipeline'), id);
    }
    equal(seen.size, 5, 'each card copies a different request');
    search(view.root, 'trailer');
    equal(view.root.querySelectorAll('[data-catalog-pipeline]').length, 1);
    ok(view.root.querySelector('[data-catalog-pipeline="launch"]'), 'search finds a topic mentioned inside a pipeline');
    search(view.root, '');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-pipeline-filter]')!);
    equal(view.root.querySelectorAll('[data-catalog-pipeline]').length, 5);
    equal(cards(view.root).length, 0, 'pipelines are distinct from installable tools');
    await tap(button(view.root, 'catalog.installed'));
    equal(view.root.querySelectorAll('[data-catalog-pipeline]').length, 0);
    deepEqual(view.calls.install, []);
    equal(view.calls.list, 1, 'switching between workflows does not reread tools');
  } finally {
    if (oldClipboard) Object.defineProperty(navigator, 'clipboard', oldClipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
    view.close();
  }
});

const hits: OpenHit[] = [
  { id: 'acme/tools/fixture-helper', source: 'acme/tools', installs: 40, server: false },
  { id: 'io.example/fixture-server', source: '', installs: 3, server: true },
];
const askPublic = (root: Element) => tap(root.querySelector<HTMLButtonElement>('[data-catalog-ask]')!);

check('catalog: the screen says what it is for and starts with the question; public sites wait for their own button', async () => {
  const view = await panel({ hits });
  try {
    ok(view.root.querySelector('h1 + .catalog-intro')?.textContent, 'one sentence under the name says what this place gives');
    const form = view.root.querySelector<HTMLFormElement>('form[role=search]')!;
    const input = form.querySelector<HTMLInputElement>('input[type=search]')!;
    equal(input.labels?.[0]?.textContent, t('catalog.ask'), 'the field is named by the question');
    equal([...view.root.querySelectorAll('.catalog-list button, .catalog-list input')][0], input, 'the search box is the first control of the screen');
    for (const shelf of view.root.querySelectorAll('[data-shelf]')) ok(!!(form.compareDocumentPosition(shelf) & Node.DOCUMENT_POSITION_FOLLOWING));
    equal(view.root.querySelector('[data-catalog-ask]'), null, 'nothing offers public sites before words are typed');
    search(view.root, 'fixture'); await tick();
    form.requestSubmit(); await tick();
    equal(document.activeElement, cards(view.root)[0], 'Enter goes to the first result');
    deepEqual(view.calls.search, [], 'opening, typing and Enter never reach the public sites');
    equal(view.root.querySelector('[data-shelf="open"]'), null);
    view.root.querySelector<HTMLElement>('[data-catalog-ask]')!.focus();
    await askPublic(view.root);
    deepEqual(view.calls.search, ['fixture'], 'one press sends its words once');
    equal(document.activeElement, view.root.querySelector('[data-shelf="open"] h2'), 'the keyboard goes on from what came');
    deepEqual([...view.root.querySelectorAll<HTMLElement>('[data-shelf]')].map((shelf) => shelf.dataset.shelf), ['kit', 'open'], 'what Faber checked comes first');
    equal(view.root.querySelector('[data-shelf="open"] h2')?.textContent, t('catalog.shelf.open'));
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard).sort(), ['chrome-devtools', 'ponytail', 'systematic-debugging'], 'a search finds what the person has beside what they do not');
    search(view.root, 'other'); await tick();
    equal(view.root.querySelector('[data-shelf="open"]'), null, 'changed words hide the answer to the earlier ones');
    search(view.root, 'fixture'); await tick();
    ok(view.root.querySelector('[data-shelf="open"]'), 'the same words show it again without asking twice');
    equal(view.calls.search.length, 1);
  } finally { view.close(); }
});

check('catalog: a card says what the item does and offers one thing to do; its page has the rest', async () => {
  const view = await panel();
  try {
    const card = byId(view.root, 'systematic-debugging');
    equal(card.textContent, `${catalogName('systematic-debugging')}${t('tools.systematic-debugging')}`, 'no source, licence, seal or "not installed" repeated on every card');
    equal(card.parentElement!.querySelectorAll('button:not(.catalog-card)').length, 1, 'one button');
    await tap(card);
    const page = view.root.querySelector('.catalog-detail')!.textContent!;
    ok(page.includes('fixture/debugging') && page.includes('MIT') && page.includes(t('catalog.seal.checked')), 'where it comes from, its licence and the check are on its page');
  } finally { view.close(); }
});

check('catalog: the first screen shows a few of each subject, and a subject opens all of its items', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ ...sample()[0], id: `fixture-${i}`, tier: undefined, job: i < 20 ? 'debugging' : 'design' })) as ToolRow[];
  const view = await panel({ rows });
  try {
    const group = (id: string) => view.root.querySelector<HTMLElement>(`[data-subject="${id}"]`)!;
    equal(cards(group('code')).length, 4); equal(cards(group('design')).length, 4);
    equal(view.root.querySelector('[data-catalog-view=code]')?.getAttribute('data-n'), '20', 'the place says how many it has');
    await tap(group('code').querySelector<HTMLButtonElement>('[data-see-all]')!);
    equal(cards(view.root).length, 20);
    equal(view.root.querySelector('[data-catalog-view=code]')?.getAttribute('aria-pressed'), 'true');
    equal(document.activeElement, view.root.querySelector('.catalog-bar h2'), 'the keyboard lands on the subject it opened');
    search(view.root, 'fixture-25'); await tick();
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard), ['fixture-25'], 'words look in every subject, not only the open one');
  } finally { view.close(); }
});

check('catalog: open world hits are marked unchecked and offer no install control', async () => {
  const view = await panel({ hits });
  try {
    search(view.root, 'fixture'); await tick(); await askPublic(view.root);
    const open = view.root.querySelector('[data-shelf="open"]')!;
    const items = [...open.querySelectorAll<HTMLElement>('[data-open-hit]')];
    deepEqual(items.map((item) => item.dataset.openHit), hits.map((hit) => hit.id));
    for (const item of items) {
      equal(item.querySelector('[data-seal]')?.getAttribute('data-seal'), 'unchecked');
      equal(item.querySelector('[data-seal]')?.textContent, t('catalog.seal.unchecked'));
    }
    ok(open.querySelector('.hint')?.textContent === t('catalog.shelf.openNote'), 'one line above them says Faber has not checked them and cannot install them');
    await tap(button(view.root, 'catalog.installed'));
    equal(view.root.querySelector('[data-shelf="open"]'), null, 'Installed lists only what the person has');
    await tap(button(view.root, 'catalog.all'));
    ok(items[1].textContent?.includes(t('catalog.kind.server')) && items[0].textContent?.includes(t('catalog.kind.skill')));
    equal(open.querySelectorAll('button, input, a, [role=switch]').length, 0, 'no install, switch, select or link on an unchecked hit');
    deepEqual(view.calls.install, []);
  } finally { view.close(); }
  const nothing = await panel({ hits });
  try {
    search(nothing.root, 'nowhere'); await tick(); await askPublic(nothing.root);
    equal(cards(nothing.root).length, 0);
    ok(nothing.root.querySelector('[data-shelf="open"] [data-open-hit]'));
    equal(nothing.root.querySelector('.catalog-empty'), null, 'public hits replace the empty no-match state');
  } finally { nothing.close(); }
  for (const [failure, key] of [['error.tools.searchOff', 'error.tools.searchOff'], ['error.tools.searchUnavailable', 'error.tools.searchUnavailable']] as const) {
    const failed = await panel({ failSearch: failure });
    try {
      search(failed.root, 'fixture'); await tick(); await askPublic(failed.root);
      equal(failed.root.querySelector('.catalog-wider [role=status]')?.textContent, t(key), 'a refused or failed public search says why, beside the local shelves');
      const again = failed.root.querySelector<HTMLButtonElement>('[data-catalog-ask]')!;
      equal(again.textContent, t('catalog.retry'), 'and can be tried again');
      await tap(again);
      equal(failed.calls.search.length, 2);
      ok(cards(failed.root).length === 3, 'the local shelves stay');
    } finally { failed.close(); }
  }
});

check('catalog: an installed item says who installed it, you or the AI in a named conversation', async () => {
  const rows = sample();
  rows[0].installed = true; rows[0].installedBy = { conv: 'c1', fullAccess: false };
  rows[1].installedBy = { fullAccess: false };
  rows[2].installed = true; rows[2].installedBy = { conv: 'gone', fullAccess: true };
  const view = await panel({ rows, conversations: [{ id: 'c1', title: 'Fix the login page' }] });
  try {
    const by = (id: string) => view.root.querySelector(`[data-catalog-card="${id}"] .catalog-by`);
    equal(by('ponytail'), null, 'who installed it is a matter of the Installed list');
    await place(view.root, 'installed');
    equal(by('systematic-debugging')?.getAttribute('data-installed-by'), 'ai');
    equal(by('systematic-debugging')?.textContent, t('catalog.by.ai', { title: 'Fix the login page' }));
    equal(by('ponytail')?.getAttribute('data-installed-by'), 'you');
    equal(by('ponytail')?.textContent, t('catalog.by.you'));
    equal(by('chrome-devtools')?.textContent, t('catalog.by.aiSomewhere'), 'a deleted conversation is not named');
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'systematic-debugging')!);
    equal(view.root.querySelector('.catalog-detail .catalog-by')?.textContent, t('catalog.by.ai', { title: 'Fix the login page' }), 'the detail repeats the origin');
    await tap(button(view.root, 'catalog.back'));
  } finally { view.close(); }
  const full = sample();
  full[1].installedBy = { conv: 'c1', fullAccess: true };
  full[2].installed = true;
  const fullView = await panel({ rows: full, conversations: [{ id: 'c1', title: 'Fix the login page' }] });
  try {
    await place(fullView.root, 'installed');
    equal(fullView.root.querySelector('[data-catalog-card="ponytail"] .catalog-by')?.textContent, t('catalog.by.aiFull', { title: 'Fix the login page' }));
    equal(fullView.root.querySelector('[data-catalog-card="systematic-debugging"] .catalog-by'), null, 'an item not installed has no origin');
    equal(fullView.root.querySelector('[data-catalog-card="chrome-devtools"] .catalog-by'), null, 'an install the log does not name gets no guessed origin');
  } finally { fullView.close(); }
});

check('catalog: the origin follows installs, removals and Undo made on this screen', async () => {
  const rows = sample();
  rows[1].installedBy = { conv: 'c1', fullAccess: false };
  const view = await panel({ rows, conversations: [{ id: 'c1', title: 'Fix the login page' }] });
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
    equal(view.root.querySelector('.catalog-detail .catalog-by')?.textContent, t('catalog.by.ai', { title: 'Fix the login page' }));
    await tap(button(view.root, 'catalog.remove')); await tap(button(view.root, 'catalog.remove'));
    await tap(button(view.root, 'catalog.undo'));
    equal(view.root.querySelector('.catalog-detail .catalog-by'), null, 'Undo writes no line, so the old AI origin is not shown');
    await tap(button(view.root, 'catalog.back'));
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'systematic-debugging')!);
    await tap(button(view.root, 'catalog.install'));
    equal(view.root.querySelector('.catalog-detail .catalog-by')?.textContent, t('catalog.by.you'), "an install here is the person's");
  } finally { view.close(); }
});

check('catalog: a list offers to select all of it beside its heading; the first screen does not', async () => {
  const view = await panel();
  try {
    equal(view.root.querySelector('[data-catalog-pick-shown]'), null, 'selecting a taste of every subject means nothing');
    search(view.root, 'fixture'); await tick();
    const all = view.root.querySelector<HTMLButtonElement>('[data-catalog-pick-shown]')!;
    ok(!!(all.compareDocumentPosition(view.root.querySelector('.catalog-grid')!) & Node.DOCUMENT_POSITION_FOLLOWING), 'in sight before the cards');
    await tap(all);
    ok(view.root.querySelector('[data-catalog-batch]')?.textContent?.includes(t('catalog.picked', { n: 3 })));
    await tap(all); equal(view.root.querySelector('[data-catalog-batch]'), null, 'and clears them again');
  } finally { view.close(); }
});

check('catalog manual replacement: a quick repair opens details before any installation', async () => {
  const rows = sample();
  rows[1].status = 'error.tools.reinstall';
  const view = await panel({ rows });
  try {
    const tile = view.root.querySelector('[data-catalog-card="ponytail"]')?.parentElement;
    const action = tile?.querySelector<HTMLButtonElement>('.catalog-quick');
    ok(action, 'a damaged held item offers its repair action');
    await tap(action!);
    deepEqual(view.calls.install, [], 'the existing copy cannot be replaced before reviewing and confirming its details');
    ok(view.root.querySelector('.catalog-detail'), 'repair opens the existing item details');
  } finally { view.close(); }
});

check('catalog manual replacement: confirmation, cancellation and failed-plan retry preserve the off choice', async () => {
  const rows = sample(); rows[1].status = 'error.tools.reinstall';
  const options: Options = { rows, failReplace: true }, view = await panel(options);
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
    await tap(button(view.root, 'catalog.replace'));
    ok(view.root.querySelector('[data-catalog-replacement]'));
    ok(view.root.textContent?.includes('old-pin') && view.root.textContent?.includes('new-pin'));
    deepEqual(view.calls.install, []); deepEqual(view.calls.replace, []);
    await tap(button(view.root, 'catalog.cancel'));
    equal(view.root.querySelector('[data-catalog-replacement]'), null);
    await tap(button(view.root, 'catalog.replace'));
    await tap(button(view.root, 'catalog.confirmReplaceAction'));
    equal(view.calls.replace.length, 1); ok(view.root.querySelector('[role=alert]'));
    equal(view.store[1].enabled, false);
    options.failReplace = false;
    await tap(button(view.root, 'catalog.retry'));
    equal(view.calls.prepare.length, 3, 'Retry prepares a fresh confirmation, never reuses a failed plan');
    equal(view.calls.replace.length, 1);
    await tap(button(view.root, 'catalog.confirmReplaceAction'));
    equal(view.calls.replace.length, 2); equal(view.store[1].enabled, false);
    equal(view.root.querySelector<HTMLInputElement>('[role=switch]')?.checked, false);
    deepEqual(view.calls.install, []);
  } finally { view.close(); }
});

check('catalog manual replacement: batch installation excludes existing and removed copies', async () => {
  const rows = sample(); rows[1].status = 'error.tools.reinstall'; rows[2].removedEnabled = false;
  const view = await panel({ rows });
  try {
    await tickAll(view.root);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=install]')!);
    deepEqual(view.calls.install, ['systematic-debugging']);
    deepEqual(view.calls.prepare, []); deepEqual(view.calls.replace, []);
    equal(view.store[2].removedEnabled, false);
  } finally { view.close(); }
});

// Two installed copies whose checked pins moved: ponytail is off, systematic-debugging is on.
const moved = (): ToolRow[] => {
  const rows = sample();
  Object.assign(rows[0], { installed: true, hasCopy: true, enabled: true, status: 'error.tools.update' });
  Object.assign(rows[1], { hasCopy: true, status: 'error.tools.update' });
  return rows;
};
const checkUpdates = async (root: Element) => { if (!root.querySelector('[data-catalog-check]')) await place(root, 'installed'); await tap(root.querySelector<HTMLButtonElement>('[data-catalog-check]')!); await tick(); };

check('catalog updates: one check lists the moved pins and Update all replaces each after one question', async () => {
  const view = await panel({ rows: moved() });
  const looks: number[] = [];
  api.updateCheck = async () => { looks.push(1); return { phase: 'ready' }; };
  try {
    const reads = view.calls.list;
    await checkUpdates(view.root);
    equal(view.calls.list, reads + 1, 'the check reads the inventory again');
    equal(looks.length, 1, 'and asks the app updater once, since newer checked pins come with a newer Faber');
    const line = view.root.querySelector('[data-catalog-looked]')?.textContent ?? '';
    ok(line.includes(t('catalog.updatesFound', { n: 2 })) && line.includes(t('catalog.appUpdateReady')), line);
    equal(view.root.querySelector('[data-updates-filter]')?.getAttribute('aria-pressed'), 'true', 'the Updates filter opens by itself');
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard).sort(), ['ponytail', 'systematic-debugging']);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-update-all]')!);
    ok(view.root.textContent?.includes(t('catalog.confirmUpdateMany', { n: 2 })), 'one question names what is replaced and what stays');
    deepEqual(view.calls.prepare, []); deepEqual(view.calls.replace, [], 'nothing is replaced before the answer');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=confirm-update]')!); await tick();
    deepEqual(view.calls.prepare.sort(), ['ponytail', 'systematic-debugging'], 'each item gets a fresh plan of its own');
    equal(view.calls.replace.length, 2);
    equal(view.store[1].enabled, false, 'the off choice stays');
    ok(view.root.querySelector('[data-catalog-updates]')?.textContent?.includes(t('catalog.upToDate')));
    equal(view.root.querySelector('[data-batch]'), null, 'done items leave the selection');
    deepEqual(view.calls.install, []);
  } finally { view.close(); }
});

check('catalog updates: an older copy that still works shows its own switch, and keeps its update after a change', async () => {
  const rows = moved(); rows[1].older = true;
  const view = await panel({ rows });
  try {
    const card = (id: string) => `[data-catalog-card="${id}"]`;
    equal(view.root.querySelector(`${card('systematic-debugging')} ~ [role=switch]`), null, 'a copy that cannot be used is only replaced');
    const quick = view.root.querySelector<HTMLInputElement>(`${card('ponytail')} ~ [role=switch]`)!;
    equal(quick.checked, false);
    ok(view.root.querySelector(card('ponytail'))?.textContent?.includes(t('error.tools.update')));
    quick.click(); await tick();
    deepEqual(view.calls.enabled, [true]);
    await tap(view.root.querySelector<HTMLButtonElement>(card('ponytail'))!);
    const detail = view.root.querySelector<HTMLInputElement>('#catalog-enabled-switch')!;
    ok(detail.checked && !detail.disabled);
    ok(view.root.querySelector('.catalog-meta')?.textContent?.includes(t('error.tools.update')), 'the update is still offered');
  } finally { view.close(); }
});

check('catalog updates: a failed item stays selected with its retry and the others stay updated', async () => {
  const view = await panel({ rows: moved() });
  api.updateCheck = async () => ({ phase: 'none' });
  const replace = api.toolsReplace;
  api.toolsReplace = async (plan) => { if ((plan as { id: string }).id === 'ponytail') throw 'error.tools.install'; await replace(plan); };
  try {
    await checkUpdates(view.root);
    ok(!view.root.querySelector('[data-catalog-looked]')?.textContent?.includes(t('catalog.appUpdateReady')));
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-update-all]')!);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=confirm-update]')!); await tick();
    ok(view.root.querySelector('.catalog-batch-error')?.textContent?.includes(t('catalog.batchFailed', { n: 1 })));
    equal(view.store[0].status, undefined, 'the item that succeeded is not undone');
    equal(view.store[1].status, 'error.tools.update');
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard), ['ponytail'], 'only the failed item is still waiting');
    equal(view.root.querySelector<HTMLInputElement>('.catalog-pick')?.checked, true, 'and it stays selected');
    api.toolsReplace = replace;
    await tap(button(view.root, 'catalog.retry')); await tick();
    equal(view.store[1].status, undefined);
  } finally { view.close(); }
});

check('catalog updates: Stop lets the item in hand finish and keeps the rest selected', async () => {
  const view = await panel({ rows: moved() });
  api.updateCheck = async () => ({ phase: 'none' });
  const prepare = api.toolsPrepareReplacement;
  let release!: () => void;
  api.toolsPrepareReplacement = async (id) => { if (!release) await new Promise<void>((resolve) => { release = resolve; }); return prepare(id); };
  try {
    await checkUpdates(view.root);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-update-all]')!);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=confirm-update]')!);
    const stop = view.root.querySelector<HTMLButtonElement>('[data-batch=stop]');
    ok(stop, 'a running batch offers Stop');
    ok([...view.root.querySelectorAll<HTMLInputElement>('.catalog-pick')].every((box) => box.disabled), 'the selection is held while it runs, so Stop never disappears');
    await tap(stop!);
    release(); await tick(); await tick();
    equal(view.calls.replace.length, 1, 'the item in hand finishes; the next one never starts');
    ok(view.root.querySelector('.catalog-batch-error')?.textContent?.includes(t('catalog.batchStopped', { n: 1 })));
    equal(view.root.querySelectorAll('.catalog-pick:checked').length, 1, 'the one not reached stays selected');
  } finally { view.close(); }
});

check('catalog updates: the check finds a pin that moved after the Catalog opened, and the selection bar updates it', async () => {
  const view = await panel({ rows: sample() });
  api.updateCheck = async () => ({ phase: 'none' });
  try {
    equal(view.root.querySelector('[data-catalog-view=updates]'), null, 'nothing waits when the Catalog opens');
    await kind(view.root, 'servers'); search(view.root, 'words that match nothing'); await tick();
    view.store[1].status = 'error.tools.update';
    await checkUpdates(view.root);
    equal(view.root.querySelector('[data-catalog-looked]')?.textContent?.trim(), t('catalog.updatesFound', { n: 1 }), 'the count comes from the new read');
    equal(view.root.querySelector('[data-catalog-view=updates]')?.getAttribute('data-n'), '1');
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard), ['ponytail'], 'and what it found is listed, whatever was chosen before');
    await tap(view.root.querySelector<HTMLInputElement>('.catalog-pick')!);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=update]')!);
    deepEqual(view.calls.replace, []);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=confirm-update]')!); await tick();
    deepEqual(view.calls.prepare, ['ponytail']); equal(view.calls.replace.length, 1);
    equal(view.store[1].enabled, false, 'the off choice stays');
  } finally { view.close(); }
});

check('catalog updates: an item already at its checked pin is not replaced again, so its backup stays', async () => {
  const view = await panel({ rows: moved() });
  api.updateCheck = async () => ({ phase: 'none' });
  const prepare = api.toolsPrepareReplacement;
  api.toolsPrepareReplacement = async (id) => { const plan = await prepare(id); return id === 'ponytail' ? { ...plan, from: plan.to } : plan; };
  try {
    await checkUpdates(view.root);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-update-all]')!);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=confirm-update]')!); await tick();
    deepEqual(view.calls.replace.map((plan) => (plan as { id: string }).id), ['systematic-debugging']);
    equal(view.root.querySelector('.catalog-batch-error'), null);
    ok(view.root.querySelector('[data-catalog-updates]')?.textContent?.includes(t('catalog.upToDate')));
  } finally { view.close(); }
});

check('catalog updates: with nothing moved the check says so and offers no update', async () => {
  const rows = sample();
  const view = await panel({ rows });
  api.updateCheck = async () => { throw 'error.update.check'; };
  try {
    await checkUpdates(view.root);
    equal(view.root.querySelector('[data-catalog-looked]')?.textContent?.trim(), t('catalog.upToDate'), 'a failed app check does not hide the catalog answer');
    equal(view.root.querySelector('[data-updates-filter]'), null);
    await tickAll(view.root);
    equal(view.root.querySelector('[data-batch=update]'), null);
    deepEqual(view.calls.prepare, []);
  } finally { view.close(); }
});

check('catalog manual replacement: an explicitly missing copy installs afresh and keeps its off choice', async () => {
  const rows = sample(); rows[1].hasCopy = false; rows[1].installed = false; rows[1].status = 'error.tools.reinstall';
  const view = await panel({ rows });
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
    await tap(button(view.root, 'catalog.install'));
    deepEqual(view.calls.install, ['ponytail']); deepEqual(view.calls.prepare, []);
    equal(view.root.querySelector<HTMLInputElement>('[role=switch]')?.checked, false);
  } finally { view.close(); }
});

check('catalog manual replacement: Escape cancels the question and returns focus to its heading', async () => {
  const rows = sample(); rows[1].status = 'error.tools.reinstall';
  const view = await panel({ rows });
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
    await tap(button(view.root, 'catalog.replace'));
    equal(document.activeElement, button(view.root, 'catalog.cancel'));
    keyboard('Escape'); await tick();
    equal(view.root.querySelector('[data-catalog-replacement]'), null);
    equal(document.activeElement, view.root.querySelector('.catalog-detail h1'));
    deepEqual(view.calls.replace, []);
  } finally { view.close(); }
});

check('catalog manual replacement: leaving details discards a late preparation', async () => {
  const rows = sample(); rows[1].status = 'error.tools.reinstall';
  const view = await panel({ rows });
  try {
    let finish!: (value: Awaited<ReturnType<typeof api.toolsPrepareReplacement>>) => void;
    api.toolsPrepareReplacement = () => new Promise((resolve) => { finish = resolve; });
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
    await tap(button(view.root, 'catalog.replace')); await tap(button(view.root, 'catalog.back'));
    finish({ plan: { id: 'ponytail' }, from: 'old', to: 'new', enabled: false }); await tick();
    equal(view.root.querySelector('[data-catalog-replacement]'), null);
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
    equal(view.root.querySelector('[data-catalog-replacement]'), null);
    deepEqual(view.calls.replace, []);
  } finally { view.close(); }
});

check('catalog: the AIs with nothing installed share one line instead of an empty heading each', async () => {
  const view = await panel({ inventory: [...sources, { vendor: 'codex', rows: [], issues: [] }, { vendor: 'gemini', rows: [], issues: [{ source: 'user', kind: 'plugin', reason: 'unsupported' }] }] });
  try {
    await tap(button(view.root, 'catalog.installed'));
    deepEqual([...view.root.querySelectorAll('[data-inventory-vendor]')].map((section) => section.getAttribute('data-inventory-vendor')), ['claude']);
    equal(view.root.querySelector('[data-inventory-none]')?.textContent, t('catalog.noneFound', { names: 'Codex, Antigravity' }));
  } finally { view.close(); }
});

check('catalog: reinstall status follows catalog-owned inventory and reported servers without changing external rows', async () => {
  const rows = sample();
  rows[1].status = rows[2].status = 'error.tools.reinstall';
  rows[2].installed = true;
  const view = await panel({ rows, inventory: sources });
  api.mcpServers = async () => [{ vendor: 'claude', rows: [
    { name: 'faber-chrome-devtools', source: 'catalog', enabled: true, status: 'connected' },
    { name: 'person-browser', source: 'user', status: 'connected' },
  ] }];
  try {
    await tap(button(view.root, 'catalog.installed'));
    ok(view.root.querySelector('[data-inventory-source=catalog]')?.textContent?.includes(t('error.tools.reinstall')));
    ok(!view.root.querySelector('[data-inventory-source=user]')?.textContent?.includes(t('error.tools.reinstall')));
    const picker = view.root.querySelector<HTMLSelectElement>('.catalog-project select')!;
    picker.value = project.id; picker.dispatchEvent(new Event('change', { bubbles: true })); await tick();
    const server = view.root.querySelector('[data-mcp-row=faber-chrome-devtools]')!;
    ok(server.textContent?.includes(t('error.tools.reinstall')));
    equal(server.querySelector<HTMLInputElement>('[role=switch]')?.disabled, true);
    equal(server.querySelector<HTMLInputElement>('[role=switch]')?.checked, false);
    ok(!view.root.querySelector('[data-mcp-row=person-browser]')?.textContent?.includes(t('error.tools.reinstall')));
    view.store[1].status = view.store[2].status = undefined;
    view.publish(); await tick();
    ok(!view.root.textContent?.includes(t('error.tools.reinstall')), 'publication refreshes cards, inventory and server hints together');
  } finally { view.close(); }
});

check('catalog: background publication preserves Remove Undo and its previous off choice', async () => {
  const view = await panel();
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
    await tap(button(view.root, 'catalog.remove')); await tap(button(view.root, 'catalog.remove'));
    view.publish(); await tick();
    ok(view.root.querySelector('[role=status]')?.textContent?.includes(t('catalog.removed', { name: catalogName('ponytail') })));
    await tap(button(view.root, 'catalog.undo'));
    equal(view.store[1].installed, true); equal(view.store[1].enabled, false);
    equal(view.root.querySelector<HTMLInputElement>('[role=switch]')?.checked, false);
  } finally { view.close(); }
});

check('catalog: a publication read started before a successful toggle cannot restore its old choice', async () => {
  const rows = sample(); rows[0].installed = true; rows[0].enabled = true;
  const view = await panel({ rows });
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[0].id)!);
    const previous = structuredClone(view.store);
    let publish!: (rows: ToolRow[]) => void;
    api.toolsList = () => new Promise((resolve) => { publish = resolve; });
    view.publish();
    const toggle = view.root.querySelector<HTMLInputElement>('[role=switch]')!;
    toggle.focus(); await tap(toggle);
    equal(view.store[0].enabled, false); equal(toggle.checked, false);
    publish(previous); await tick();
    equal(view.root.querySelector('[role=switch]'), toggle, 'the native input and focus survive');
    equal(document.activeElement, toggle);
    equal(toggle.checked, false, 'the late pre-action snapshot cannot undo a saved choice');
    equal(view.store[0].enabled, false);
  } finally { view.close(); }
});

check('catalog: search covers translated descriptions and jobs without case, and kind filters share one list', async () => {
  const view = await panel();
  try {
    equal(cards(view.root).length, 3);
    for (const query of [t('tools.systematic-debugging').toUpperCase(), t('catalog.job.debugging').toUpperCase(), 'FIXTURE/DEBUGGING']) {
      search(view.root, query); equal(cards(view.root).length, 1); equal(cards(view.root)[0].dataset.catalogCard, 'systematic-debugging');
    }
    search(view.root, ''); await kind(view.root, 'skills'); equal(cards(view.root).length, 2);
    await kind(view.root, 'servers'); equal(cards(view.root).length, 1); equal(cards(view.root)[0].dataset.catalogCard, 'chrome-devtools');
    await kind(view.root, 'all'); await tap(button(view.root, 'catalog.installed')); equal(cards(view.root).length, 1); equal(cards(view.root)[0].dataset.catalogCard, 'ponytail');
    equal(button(view.root, 'catalog.installed').getAttribute('aria-pressed'), 'true');
    equal(view.calls.list, 1, 'browsing does not reread the store');
  } finally { view.close(); }
});

check('catalog: the subjects hold the full curated list without duplicates, and a search reaches all of it in five languages', async () => {
  const rows: ToolRow[] = [...catalog.skills, ...catalog.servers].map((item, index) => ({
    ...item, tier: 'tier' in item ? item.tier as ToolRow['tier'] : 'more',
    server: 'server' in item, installed: index < 49, home: `https://github.com/${item.repo}`,
  }));
  const offered = rows.filter((row) => row.tier !== 'retired');
  const newcomer = await panel({ rows: rows.map((row) => ({ ...row, installed: false })) });
  try {
    ok(cards(newcomer.root).length <= 4 * newcomer.root.querySelectorAll('[data-subject]').length, 'the first screen stays short');
    equal(new Set(cards(newcomer.root).map((card) => card.dataset.catalogCard)).size, cards(newcomer.root).length, 'and shows nothing twice');
  } finally { newcomer.close(); }
  const view = await panel({ rows });
  try {
    ok(rows.length > 100, 'exercise the shipped catalog rather than a short synthetic list');
    const seen: string[] = [];
    for (const subject of view.root.querySelectorAll<HTMLElement>('.catalog-filters [data-n]')) {
      const n = Number(subject.dataset.n), pages = Math.ceil(n / 48);
      await tap(subject);
      for (let page = 0; page < pages; page++) {
        const pageCards = cards(view.root);
        equal(pageCards.length, Math.min(48, n - page * 48), 'the place holds as many as it says');
        seen.push(...pageCards.map((card) => card.dataset.catalogCard!));
        if (pages === 1) continue;
        equal(button(view.root, 'catalog.previous').disabled, page === 0);
        equal(button(view.root, 'catalog.next').disabled, page === pages - 1);
        if (page < pages - 1) await tap(button(view.root, 'catalog.next'));
      }
    }
    equal(new Set(seen).size, seen.length, 'each item is in exactly one subject and page');
    deepEqual([...seen].sort(), offered.map((row) => row.id).sort());
    const target = rows.find((row) => row.id === 'flutter-apply-architecture-best-practices')!;
    for (const language of ['en', 'pt-BR', 'es', 'fr', 'de'] as const) {
      useLanguage(language);
      for (const query of [target.id.toUpperCase(), catalogName(target.id).toUpperCase(), t(`tools.${target.id}` as Key).toUpperCase()]) {
        search(view.root, query); await tick();
        equal(cards(view.root).length, 1);
        equal(cards(view.root)[0].dataset.catalogCard, target.id, 'search reaches items beyond the first page');
        equal(view.root.querySelector('.catalog-pages'), null, 'search resets pagination');
      }
    }
    search(view.root, ''); await kind(view.root, 'skills');
    equal(cards(view.root).length, 48);
    await kind(view.root, 'servers');
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard).sort(), offered.filter((row) => row.server).map((row) => row.id).sort(), 'the tools filter lists every server on offer');
    await kind(view.root, 'all');
    search(view.root, target.id); await tick(); await tap(cards(view.root)[0]);
    ok(view.root.textContent?.includes(t(`tools.${target.id}.needs` as Key)), 'prerequisites are readable before installation');
    await tap(button(view.root, 'catalog.back'));
    search(view.root, 'marketing-seo-audit'); await tick(); await tap(cards(view.root)[0]);
    ok(view.root.textContent?.includes(t('catalog.cliName', { name: 'seo-audit' })), 'details show the pinned name used by the AI tool');
    await tap(button(view.root, 'catalog.back'));
    search(view.root, '');
    await tap(button(view.root, 'catalog.installed')); await tap(button(view.root, 'catalog.next'));
    equal(cards(view.root).length, 1);
    await tap(cards(view.root)[0]);
    await tap(button(view.root, 'catalog.remove')); await tap(button(view.root, 'catalog.remove'));
    await tap(button(view.root, 'catalog.back'));
    equal(cards(view.root).length, 48, 'removing the last item on a page returns to the remaining page');
    equal(view.root.querySelector('.catalog-pages'), null);
    equal(view.calls.list, 1, 'filtering and paging keep the one local snapshot');
    equal(view.calls.inventory, 2, 'only entering Installed and the removal refresh external discovery');
  } finally { view.close(); }
});

check('catalog: return stays reachable after reading a small-window detail', async () => {
  const view = await panel({ vendors: [] });
  const describe = (element: Element | null) => element ? { tag: element.tagName, id: element.id.slice(0, 80), class: element.getAttribute('class')?.slice(0, 80), detail: !!element.closest('.catalog-detail') } : null;
  const events: Array<Record<string, unknown>> = [];
  let passStarted = performance.now();
  // Keep this scenario's last native events, without collecting text or input values.
  const record = (event: Event) => {
    if (!(event.target instanceof Element)) return;
    if (events.length === 24) events.shift();
    events.push({ type: event.type, at: performance.now() - passStarted, target: describe(event.target), active: describe(document.activeElement), connected: event.target.isConnected, trusted: event.isTrusted, ...(event.type === 'scroll' ? { scrollTop: event.target.scrollTop } : {}) });
  };
  for (const type of ['focus', 'focusin', 'scroll']) view.root.addEventListener(type, record, true);
  try {
    view.root.style.height = '480px';
    // This isolated component must sit above the running test app's caption.
    view.root.style.zIndex = '10000';
    for (const locale of LANGUAGES) {
      useLanguage(locale.code);
      for (const enlarged of [false, true]) {
        view.root.style.setProperty('--fs-sm', enlarged ? '24px' : themes.css.base['fs-sm']);
        view.root.style.setProperty('--fs-ui', enlarged ? '28px' : themes.css.base['fs-ui']);
        events.length = 0; passStarted = performance.now();
        const beforeOpen = { active: describe(document.activeElement), connected: view.root.isConnected };
        await tap(byId(view.root, 'systematic-debugging'));
        // WebKit reveals the newly focused heading in a later rendering step; reading starts once it has (on macOS
        // CI the reveal undid the scroll below on 2026-10-28, failing queues that never touched the catalog).
        await frames();
        const heading = view.root.querySelector<HTMLElement>('.catalog-detail h1')!;
        const headingBounds = heading.getBoundingClientRect();
        const returnBounds = view.root.querySelector('.catalog-return')!.getBoundingClientRect();
        equal(document.activeElement, heading);
        ok(headingBounds.top >= returnBounds.bottom && headingBounds.bottom <= 480, 'the focused heading is visible below the sticky return control');
        const surface = view.root.querySelector<HTMLElement>('[data-catalog]')!;
        surface.scrollTop = surface.scrollHeight;
        const afterSet = { at: performance.now() - passStarted, scrollTop: surface.scrollTop, active: describe(document.activeElement), connected: surface.isConnected };
        await tick();
        try { ok(surface.scrollTop > 0, 'the detail was scrolled'); } catch {
          throw new Error(`the detail was scrolled ${JSON.stringify({ locale: locale.code, enlarged, motion: view.root.dataset.motion, scrollTop: surface.scrollTop, clientHeight: surface.clientHeight, scrollHeight: surface.scrollHeight, at: performance.now() - passStarted, active: describe(document.activeElement), connected: surface.isConnected, focused: document.hasFocus(), visibility: document.visibilityState, beforeOpen, afterSet, events })}`);
        }
        const back = button(view.root, 'catalog.back');
        const bounds = back.getBoundingClientRect(), viewport = surface.getBoundingClientRect();
        ok(bounds.top >= viewport.top && bounds.bottom <= viewport.bottom, `${locale.code}: return stays inside the reading viewport`);
        ok(bounds.right <= viewport.right, `${locale.code}: the whole return label fits`);
        const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
        equal(hit?.closest('button'), back, `return is not covered: ${hit?.outerHTML.slice(0, 180)}`);
        await tap(back);
        equal(view.root.querySelector('.catalog-detail'), null);
        equal((document.activeElement as HTMLElement).dataset.catalogCard, 'systematic-debugging');
      }
    }
  } finally {
    for (const type of ['focus', 'focusin', 'scroll']) view.root.removeEventListener(type, record, true);
    view.close();
  }
});

check('catalog: details open their original source in the system browser and install, switch, cancel removal and undo preserve state', async () => {
  const view = await panel();
  try {
    await tap(byId(view.root, 'systematic-debugging'));
    ok(view.root.querySelector('.catalog-detail'));
    ok(view.root.textContent?.includes(t('catalog.whenSkill')) && view.root.textContent?.includes(t('catalog.accessSkill')));
    ok(view.root.textContent?.includes('abc123') && view.root.textContent?.includes('MIT'));
    await tap(view.root.querySelector<HTMLButtonElement>('.catalog-detail dl button')!);
    deepEqual(view.calls.links, ['https://github.com/fixture/debugging']);
    await tap(button(view.root, 'catalog.install')); equal(view.store[0].installed, true);
    const toggle = view.root.querySelector<HTMLInputElement>('[role=switch]')!;
    ok(toggle.labels?.length, 'the switch has a screen-reader name');
    toggle.focus(); await tap(toggle); equal(toggle.checked, false); equal(document.activeElement, toggle);
    await tap(toggle); equal(toggle.checked, true); await tap(toggle); equal(toggle.checked, false);
    await tap(button(view.root, 'catalog.remove')); await tap(button(view.root, 'catalog.cancel')); equal(view.calls.remove.length, 0);
    await tap(button(view.root, 'catalog.remove')); await tap(button(view.root, 'catalog.remove'));
    equal(view.store[0].installed, false); ok(view.root.textContent?.includes(t('catalog.removed', { name: catalogName('systematic-debugging') })));
    await tap(button(view.root, 'catalog.undo'));
    equal(view.store[0].installed, true); equal(view.store[0].enabled, false);
    equal(view.root.querySelector<HTMLInputElement>('[role=switch]')?.checked, false, 'undo restores the off choice');
    deepEqual(view.calls.install, ['systematic-debugging']); deepEqual(view.calls.enabled, [false, true, false]);
  } finally { view.close(); }
});

check('catalog: a failed removal of another item preserves the previous Undo item and its on choice', async () => {
  const rows = sample(); rows[0].installed = true; rows[0].enabled = true;
  const options: Options = { rows }, view = await panel(options);
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[0].id)!);
    await tap(button(view.root, 'catalog.remove')); await tap(button(view.root, 'catalog.remove'));
    await tap(button(view.root, 'catalog.back'));
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[1].id)!);
    options.failRemove = true;
    await tap(button(view.root, 'catalog.remove')); await tap(button(view.root, 'catalog.remove'));
    ok(view.root.querySelector('[role=alert]'));
    equal(view.store[1].installed, true); equal(view.store[1].enabled, false);
    ok(view.root.querySelector('[role=status]')?.textContent?.includes(t('catalog.removed', { name: catalogName(rows[0].id) })));
    await tap(button(view.root, 'catalog.undo'));
    await tap(button(view.root, 'catalog.back'));
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[0].id)!);
    equal(view.store[0].installed, true); equal(view.store[0].enabled, true);
    equal(view.root.querySelector<HTMLInputElement>('#catalog-enabled-switch')?.checked, true, 'the screen and restored store agree');
    equal(view.root.querySelector('[role=status]'), null, 'Undo clears only its own removal');
  } finally { view.close(); }
});

check('catalog: Retry after a failed Undo refreshes the restored on/off state and clears the removal notice', async () => {
  for (const enabled of [true, false]) {
    const rows = sample(); rows[0].installed = true; rows[0].enabled = enabled;
    const options: Options = { rows, failRestore: true }, view = await panel(options);
    try {
      await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[0].id)!);
      await tap(button(view.root, 'catalog.remove')); await tap(button(view.root, 'catalog.remove'));
      await tap(button(view.root, 'catalog.undo'));
      ok(view.root.querySelector('[role=alert]'));
      ok(view.root.querySelector('[role=status]'), 'a failed Undo keeps its recovery action');
      equal(view.root.querySelector('#catalog-enabled-switch'), null, 'the failed acknowledgement has not changed the screen');
      options.failRestore = false; await tap(button(view.root, 'catalog.retry'));
      equal(view.root.querySelector('[role=alert], [role=status]'), null);
      equal(view.root.querySelector<HTMLInputElement>('#catalog-enabled-switch')?.checked, enabled);
      equal(view.store[0].installed, true); equal(view.store[0].enabled, enabled);
    } finally { view.close(); }
  }
});

check('catalog: shortcuts focus search, details focus their heading, Escape unwinds confirmation then detail and restores the card', async () => {
  const view = await panel();
  try {
    const card = cards(view.root).find((el) => el.dataset.catalogCard === 'ponytail')!;
    card.focus(); keyboard('f', { code: 'KeyF', ctrlKey: true }); await tick();
    equal(document.activeElement, view.root.querySelector('input[type=search]'));
    equal(view.root.querySelector('input')?.getAttribute('aria-keyshortcuts'), null, 'caps and matching both come from the shared shortcut list');
    await tap(card); equal(document.activeElement, view.root.querySelector('.catalog-detail h1'));
    await tap(button(view.root, 'catalog.remove')); keyboard('Escape'); await tick();
    ok(view.root.querySelector('.catalog-detail')); equal(view.root.textContent?.includes(t('catalog.confirmRemove', { name: catalogName('ponytail') })), false);
    keyboard('Escape'); await tick();
    equal(view.root.querySelector('.catalog-detail'), null);
    equal(document.activeElement, view.root.querySelector('[data-catalog-card=ponytail]'));
  } finally { view.close(); }
});

check('catalog: first-run, empty, no matches and missing Node are actionable without an AI', async () => {
  const view = await panel({ rows: [], vendors: [], inventory: [{ vendor: 'claude', rows: [], issues: [] }] });
  try {
    ok(view.root.textContent?.includes(t('catalog.noAi')) && view.root.textContent?.includes(t('catalog.empty')));
    await tap(button(view.root, 'catalog.installed')); ok(view.root.textContent?.includes(t('catalog.emptyInstalled')));
    ok(view.root.textContent?.includes(t('catalog.noneFound', { names: 'Claude' })));
    search(view.root, 'nothing-here'); await tick(); ok(view.root.textContent?.includes(t('catalog.noMatch')));
  } finally { view.close(); }
  const rows = sample(); rows[2].nodeAvailable = false;
  const node = await panel({ rows });
  try {
    await tap(cards(node.root).find((el) => el.dataset.catalogCard === 'chrome-devtools')!);
    ok(node.root.textContent?.includes(t('catalog.needsNode')) && node.root.textContent?.includes(t('catalog.nodeHelp', { version: '20.19' })));
    equal(button(node.root, 'catalog.install').disabled, true);
    await tap(button(node.root, 'catalog.getNode')); deepEqual(node.calls.links, ['https://nodejs.org/en/download']);
    equal(node.calls.install.length, 0);
  } finally { node.close(); }
});

check('catalog: failed listing, installation and switching expose retry and keep saved choices', async () => {
  const options: Options = { failList: true, failInstall: true, failToggle: true }, view = await panel(options);
  try {
    ok(view.root.querySelector('[role=alert]')); options.failList = false;
    await tap(button(view.root, 'catalog.retry')); equal(cards(view.root).length, 3);
    await tap(byId(view.root, 'systematic-debugging')); await tap(button(view.root, 'catalog.install'));
    equal(view.store[0].installed, false); ok(view.root.textContent?.includes(t('error.tools.install')));
    options.failInstall = false; await tap(button(view.root, 'catalog.retry')); equal(view.store[0].installed, true);
    const toggle = view.root.querySelector<HTMLInputElement>('[role=switch]')!;
    await tap(toggle); equal(toggle.checked, true); equal(view.store[0].enabled, true);
    options.failToggle = false; await tap(button(view.root, 'catalog.retry')); equal(toggle.checked, false);
  } finally { view.close(); }
});

check('catalog: installed source inventory is read-only for personal and project items and a failed read has retry', async () => {
  const options: Options = { inventory: sources, failInventory: true }, view = await panel(options);
  try {
    equal(view.calls.inventory, 0, 'the inventory starts unmounted');
    await tap(button(view.root, 'catalog.installed')); ok(view.root.querySelector('[data-catalog-inventory] [role=alert]'));
    options.failInventory = false; await tap(button(view.root, 'catalog.retry'));
    for (const source of ['catalog', 'user', 'project']) {
      const row = view.root.querySelector(`[data-inventory-source=${source}]`)!;
      ok(row.textContent?.includes(t(`set.mcp.source.${source}` as Key)));
      equal(row.querySelectorAll('input, [role=switch]').length, 0);
      equal(row.querySelectorAll('button').length, source === 'catalog' ? 1 : 0, 'external installs cannot be removed or switched');
    }
    equal(view.root.querySelector('[data-inventory-source=catalog] button')?.textContent, catalogName('ponytail'));
    ok(view.root.textContent?.includes('personal-skill') && view.root.textContent?.includes('team-plugin'));
    ok(view.root.querySelector('[data-inventory-issue]')?.textContent?.includes(t('catalog.issue.unsupported')));
    const picker = view.root.querySelector<HTMLSelectElement>('.catalog-project select')!;
    picker.value = project.id; picker.dispatchEvent(new Event('change', { bubbles: true })); await tick();
    equal(picker.value, project.id); ok(view.calls.inventory >= 3);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-inventory-source=catalog] button')!);
    equal(view.root.querySelector('.catalog-detail h1')?.textContent, catalogName('ponytail'));
  } finally { view.close(); }
});

check('catalog: German reduced-motion cards fit 720px, never travel on hover, paginate at 48 and leave no hidden DOM or reads', async () => {
  const rows = Array.from({ length: 55 }, (_, i) => ({ ...sample()[0], id: `fixture-${i}-${'long-name'.repeat(6)}` }));
  const view = await panel({ rows });
  try {
    useLanguage('de'); await place(view.root, 'code'); equal(cards(view.root).length, 48);
    const outer = view.root.getBoundingClientRect();
    for (const item of view.root.querySelectorAll<HTMLElement>('.catalog-search, .catalog-kind, .catalog-tile, .catalog-place')) {
      const box = item.getBoundingClientRect(); ok(box.left >= outer.left - 1 && box.right <= outer.right + 1, `${item.className} stays inside 720px`);
    }
    equal(getComputedStyle(cards(view.root)[0]).transform, 'none');
    equal(getComputedStyle(cards(view.root)[0]).transitionDuration, '0s');
    equal(getComputedStyle(cards(view.root)[0].parentElement!).transitionDuration, '0s');
    let hoverRules = 0;
    const inspect = (rules: CSSRuleList) => { for (const rule of rules) {
      if (rule instanceof CSSStyleRule && /\.catalog-(?:card|tile):hover/.test(rule.selectorText)) { hoverRules++; ok(!rule.style.transform || rule.style.transform === 'none', 'hover does not translate or scale a card'); }
      if ('cssRules' in rule) inspect((rule as CSSGroupingRule).cssRules);
    } };
    for (const sheet of document.styleSheets) { let rules: CSSRuleList; try { rules = sheet.cssRules; } catch { continue; } inspect(rules); }
    ok(hoverRules > 0, 'the hover rule is actually inspected');
    await tap(button(view.root, 'catalog.next')); equal(cards(view.root).length, 7);
    await tap(button(view.root, 'catalog.previous')); equal(cards(view.root).length, 48);
    equal(view.calls.list, 1);
  } finally { view.close(); }
  const reads = view.calls.list; await tick(); equal(view.root.querySelector('[data-catalog]'), null); equal(view.calls.list, reads);
});

check('catalog: full-motion cards never inherit a moving press in either button look', async () => {
  const view = await panel();
  try {
    view.root.dataset.motion = 'full';
    let pressRules = 0;
    for (const base of ['sala', 'oficina']) {
      view.root.dataset.base = base;
      const card = cards(view.root)[0];
      // Synthetic events cannot hold :active; match each transform selector as if this card were pressed.
      const inspect = (rules: CSSRuleList) => { for (const rule of rules) {
        if (rule instanceof CSSStyleRule && rule.selectorText.includes(':active') && rule.style.transform) {
          pressRules++;
          if (card.matches(rule.selectorText.replaceAll(':active', ''))) equal(rule.style.transform, 'none', `a pressed card stays still in ${base}`);
        }
        if ('cssRules' in rule) inspect((rule as CSSGroupingRule).cssRules);
      } };
      for (const sheet of document.styleSheets) { let rules: CSSRuleList; try { rules = sheet.cssRules; } catch { continue; } inspect(rules); }
    }
    ok(pressRules > 0, 'the shipped press transforms were inspected');
  } finally { view.close(); }
});

check('catalog: installed inventories also cap each AI at 48 rows per page', async () => {
  const inventory: ToolInventoryList[] = [{ vendor: 'codex', issues: [], rows: Array.from({ length: 51 }, (_, i) => ({ name: `own-${i}`, kind: 'skill', source: 'user', location: `C:/person/.agents/skills/own-${i}` })) }];
  const view = await panel({ inventory });
  try {
    await tap(button(view.root, 'catalog.installed')); equal(view.root.querySelectorAll('[data-inventory-source]').length, 48);
    await tap(button(view.root.querySelector('[data-catalog-inventory]')!, 'catalog.next'));
    equal(view.root.querySelectorAll('[data-inventory-source]').length, 3); equal(view.calls.inventory, 1);
  } finally { view.close(); }
});

check('catalog: the sidebar opens a browse-only tab and Chat unmounts it without starting a tool', async () => {
  const view = await panel(), before = { ...api }, place = localStorage.getItem('faber.place');
  const initial: AppState = { vendors: ['claude'], models: [], quotas: [], projects: [], conversations: [], version: '0.0.0', running: { revision: 0, items: [] },
    settings: { setup: 'done', tutorialDone: true, language: 'en' }, look: { vars: {}, scheme: 'dark', motion: 'none', effects: { ambient: false, texture: false, glow: false }, checks: [], notices: [],
      appearance: { base: 'sala', ground: 'sala', accent: '#ffffff', textFont: 'archivo', textSize: 14, density: 1, corners: 1, motion: 'none', effects: { ambient: false, texture: false, glow: false } } } };
  initial.settings.appearance = initial.look.appearance;
  api.state = async () => initial; api.setClock = async () => {}; api.recents = async () => ({ folders: [], environments: [] });
  api.notesSeen = async () => Number.MAX_SAFE_INTEGER; api.saveNotesSeen = async () => {};
  api.updateStatus = async () => ({ phase: 'none' }); api.onUpdate = async () => () => {};
  let started = 0; api.warm = async () => { started++; }; api.send = async () => { started++; return 'unused'; };
  api.commands = async () => []; api.promptHistory = async () => [];
  localStorage.setItem('faber.place', JSON.stringify({ area: 'chat' }));
  const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0'; document.body.append(host);
  const dispose = render(() => createComponent(App, { initial, inbox: { take: () => {} } }), host);
  try {
    await tick(); ok(host.querySelector('.composer textarea'), 'Chat starts with its composer');
    const tab = host.querySelector<HTMLButtonElement>('[data-catalog-tab]')!;
    const tabsTop = host.querySelector('.areas')!.getBoundingClientRect().top;
    ok(tab.textContent!.includes(t('area.catalog')) && tab.getBoundingClientRect().height > 0, 'the Catalog is a named row in sight'); await tap(tab);
    ok(host.querySelector('[data-screen=catalog]')); equal(tab.getAttribute('aria-pressed'), 'true');
    const stage = host.querySelector('.main')!.getBoundingClientRect(), catalog = host.querySelector('[data-catalog]')!.getBoundingClientRect();
    ok(catalog.height >= stage.height - 60, 'Catalog fills the main stage, including when the wide screen has no topbar');
    ok(host.querySelector('.main.covered'), 'the work waits beneath the layer');
    equal(host.querySelector('.areas')!.getBoundingClientRect().top, tabsTop, 'the navigation keeps its place when Catalog opens');
    ok(host.querySelector('.newchat'), 'New conversation remains available');
    ok(host.querySelector('.side-search')?.getClientRects().length, 'the search and the list of conversations stay beside it');
    const reads = view.calls.list;
    await tap(button(host.querySelector('.areas')!, 'area.chat'));
    await new Promise((done) => setTimeout(done, 260)); equal(host.querySelector('[data-catalog]'), null, 'the layer leaves after its exit'); equal(view.calls.list, reads); equal(started, 0);
    for (let attempt = 0; attempt < 2; attempt++) {
      await tap(host.querySelector<HTMLButtonElement>('[data-catalog-tab]')!);
      equal(host.querySelector('#running'), null, 'Catalog hides an already open running column too');
      keyboard('k', { ctrlKey: true }); await tick();
      const input = host.querySelector<HTMLInputElement>('.pal input')!;
      ok(input, 'Ctrl+K opens commands from Catalog');
      input.value = t('run.toggle'); input.dispatchEvent(new Event('input', { bubbles: true }));
      const action = [...host.querySelectorAll<HTMLElement>('.pal [role=option]')].find((el) => el.querySelector('.pal-t')?.textContent === t('run.toggle'));
      ok(action, 'the running action is available'); await tap(action);
      await new Promise((done) => setTimeout(done, 260)); equal(host.querySelector('[data-catalog]'), null, 'the action returns to work');
      ok(host.querySelector('[data-screen="chat.new"] .composer textarea'), 'the last work area returns');
      // A new conversation has no top bar (board 2-04), so the open column itself is the sign.
      ok(host.querySelector('#running'), 'the running column opens even if it was already open behind Catalog');
      ok(host.querySelector('#running')?.getBoundingClientRect().width, 'the column is visible');
    }
    equal(started, 0, 'navigation starts no tool');
  } finally { dispose(); host.remove(); Object.assign(api, before); view.close(); if (place === null) localStorage.removeItem('faber.place'); else localStorage.setItem('faber.place', place); }
});

check('catalog: Installed search includes external skills, linked entries, plugin records and reported servers before showing empty states', async () => {
  const external: ToolInventoryList[] = [{ vendor: 'claude', issues: [], rows: [
    { name: 'personal-skill', kind: 'skill', source: 'user', location: 'C:/person/skills/personal-skill', linked: true },
    { name: 'project-plugin', kind: 'plugin', source: 'project', location: 'pluginRecord' },
  ] }];
  const view = await panel({ rows: [], inventory: external });
  api.mcpServers = async () => [{ vendor: 'claude', rows: [{ name: 'project-reader', source: 'project', status: 'connected' }] }];
  try {
    await tap(button(view.root, 'catalog.installed'));
    equal(view.root.textContent?.includes(t('catalog.emptyInstalled')), false, 'personal installs prevent a false empty state');
    search(view.root, 'PERSONAL-SKILL'); await tick();
    equal(view.root.querySelectorAll('[data-inventory-source]').length, 1);
    ok(view.root.querySelector('[data-inventory-linked]')?.textContent?.includes(t('catalog.linked')));
    equal(view.root.textContent?.includes(t('catalog.noMatch')), false);
    search(view.root, t('catalog.pluginRecord')); await tick();
    equal(view.root.querySelectorAll('[data-inventory-source]').length, 1);
    ok(view.root.querySelector('[data-inventory-source]')?.textContent?.includes('project-plugin'));
    equal(view.root.querySelector('.catalog-location')?.textContent, t('catalog.pluginRecord'));
    const picker = view.root.querySelector<HTMLSelectElement>('.catalog-project select')!;
    picker.value = project.id; picker.dispatchEvent(new Event('change', { bubbles: true }));
    search(view.root, 'project-reader'); await tick();
    ok(view.root.querySelector('[data-mcp-row=project-reader]'));
    equal(view.root.textContent?.includes(t('catalog.noMatch')), false, 'reported external servers also count as a match');
    search(view.root, 'no-external-match'); await tick();
    equal(view.root.querySelectorAll('[data-inventory-source], [data-mcp-row]').length, 0);
    ok(view.root.textContent?.includes(t('catalog.noMatch')));
  } finally { view.close(); }
});

check('catalog: cards act in place and a selection installs, switches and removes several items at once', async () => {
  const view = await panel();
  const pick = (id: string) => view.root.querySelector<HTMLInputElement>(`[data-catalog-card="${id}"] ~ .catalog-pick`)!;
  const batch = (action: string) => view.root.querySelector<HTMLButtonElement>(`[data-batch="${action}"]`);
  try {
    const quick = view.root.querySelector<HTMLInputElement>('[data-catalog-card="ponytail"] ~ [role=switch]')!;
    equal(quick.checked, false);
    quick.focus();
    quick.click();
    equal(quick.getAttribute('aria-disabled'), 'true', 'the switch declines another press during its save');
    equal(document.activeElement, quick, 'saving preserves focus');
    quick.click();
    equal(quick.checked, true, 'a second click does not undo the pending selection');
    ok(view.root.querySelector('.catalog-notice[role=status]')?.textContent?.includes(t('catalog.working')));
    await tick();
    deepEqual(view.calls.enabled, [true]); equal(view.store[1].enabled, true, 'the card switch saves the same choice as the detail');
    equal(view.root.querySelector('[data-catalog-batch]'), null, 'no bar before anything is selected');
    await tickAll(view.root);
    ok(view.root.querySelector('[data-catalog-batch]')?.textContent?.includes(t('catalog.picked', { n: 3 })));
    equal(batch('on'), null, 'an action that fits nothing selected is not offered');
    await tap(batch('install')!);
    deepEqual(view.calls.install, ['systematic-debugging', 'chrome-devtools']);
    ok(view.store.every((row) => row.installed), 'every selected item that was missing is installed');
    ok(view.root.querySelector('[data-catalog-batch]')?.textContent?.includes(t('catalog.picked', { n: 1 })), 'done items leave the selection; the one Install did not fit stays');
    pick('chrome-devtools').click(); await tick();
    await tap(batch('off')!);
    deepEqual(view.calls.enabled, [true, false, false]); ok(view.store.filter((row) => row.id !== 'systematic-debugging').every((row) => row.enabled === false));
    pick('ponytail').click(); pick('systematic-debugging').click(); await tick();
    await tap(batch('remove')!); equal(view.calls.remove.length, 0, 'removing several asks first');
    ok(view.root.textContent?.includes(t('catalog.confirmRemoveMany', { n: 2 })));
    keyboard('Escape'); await tick(); ok(batch('remove'), 'Escape leaves the question and keeps the selection');
    keyboard('Escape'); await tick(); equal(view.root.querySelector('[data-catalog-batch]'), null, 'a second Escape clears the selection');
    pick('ponytail').click(); pick('systematic-debugging').click(); await tick();
    await tap(batch('remove')!); await tap(batch('confirm-remove')!);
    deepEqual(view.calls.remove, ['systematic-debugging', 'ponytail']);
    equal(view.root.querySelector('[role=status]')?.textContent?.includes(t('catalog.undo')) ?? false, false, 'a group removal offers no single-item Undo');
  } finally { view.close(); }
  const failing = await panel({ failInstall: true });
  try {
    failing.root.querySelector<HTMLInputElement>('[data-catalog-card="chrome-devtools"] ~ .catalog-pick')!.click(); await tick();
    await tap(failing.root.querySelector<HTMLButtonElement>('[data-batch="install"]')!);
    ok(failing.root.querySelector('[role=alert]')?.textContent?.includes(t('catalog.batchFailed', { n: 1 })));
    ok(failing.root.querySelector('[data-catalog-batch] [role=alert]'), 'the failure shows in the bar beside the selection');
    failing.calls.install.length = 0;
    await tap(button(failing.root.querySelector('[data-catalog-batch]')!, 'catalog.retry'));
    deepEqual(failing.calls.install, ['chrome-devtools'], 'Try again repeats the same action on the failed item');
  } finally { failing.close(); }
});

check('catalog: the filter and the search are still there when the Catalog is opened again', async () => {
  const first = await panel();
  try {
    // Earlier checks leave a card selected, which is kept like the rest: go back to the list first.
    const back = [...first.root.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === t('catalog.back'));
    if (back) await tap(back);
    await place(first.root, 'installed'); await kind(first.root, 'skills');
    search(first.root, 'pony');
  } finally { first.close(); }
  const again = await panel({ keepView: true });
  try {
    equal(button(again.root, 'catalog.installed').getAttribute('aria-pressed'), 'true', 'the place comes back');
    equal(again.root.querySelector<HTMLSelectElement>('[data-catalog-kind]')!.value, 'skills', 'the kind comes back');
    equal(again.root.querySelector<HTMLInputElement>('.catalog-search input')!.value, 'pony', 'the search comes back');
  } finally {
    await kind(again.root, 'all'); await tap(button(again.root, 'catalog.all'));
    search(again.root, '');
    again.close();
  }
});

check('catalog_remove: an agent removal is shown with the existing Undo when Catalog opens', async () => {
  const rows = sample();
  rows[0].removedEnabled = false;
  const view = await panel({ rows });
  try {
    ok(view.root.querySelector('[role=status]')?.textContent?.includes(t('catalog.removed', { name: catalogName(rows[0].id) })));
    ok(button(view.root, 'catalog.undo'));
  } finally { view.close(); }
});

check('catalog_remove: Undo keeps the next agent removal available without reopening Catalog', async () => {
  const rows = sample();
  rows[0].removedEnabled = false;
  rows[1].installed = false; rows[1].removedEnabled = true;
  const view = await panel({ rows });
  const restored: string[] = [];
  api.toolsRestore = async (id) => {
    restored.push(id);
    const row = view.store.find((row) => row.id === id)!;
    row.installed = true; row.enabled = row.removedEnabled ?? undefined;
    delete row.removedEnabled;
  };
  try {
    await tap(button(view.root, 'catalog.undo'));
    ok(view.root.querySelector('[role=status]')?.textContent?.includes(t('catalog.removed', { name: catalogName(rows[1].id) })), 'the next pending removal remains reachable');
    await tap(button(view.root, 'catalog.undo'));
    deepEqual(restored, [rows[0].id, rows[1].id]);
    equal(view.store[0].enabled, false); equal(view.store[1].enabled, true);
    ok(!view.root.querySelector('[role=status]'), 'all restored receipts leave no Undo notice');
  } finally { view.close(); }
});

check('catalog computer control: one card before install, replace and Undo, and a batch never switches it on', async () => {
  const rows = audioRows();
  const row = rows[0];
  Object.assign(row!, { id: 'computer-control', job: 'computer', server: true, installed: false, hasCopy: false, status: undefined,
    runtimeAvailable: true, runtimeFits: true, uvAvailable: true, runtime: { ...row!.runtime!, kind: 'python', capability: 'computer', weights_license: '' } });
  const view = await panel({ rows: [row!] });
  const state = api.state, save = api.saveSettings;
  const saved: unknown[] = [];
  api.state = async () => ({ settings: { seeOtherWindows: false } }) as Awaited<ReturnType<typeof api.state>>;
  api.saveSettings = async (patch) => { saved.push(patch); return {} as Awaited<ReturnType<typeof api.saveSettings>>; };
  try {
    const card = byId(view.root, 'computer-control');
    equal(card.parentElement?.querySelector('[data-catalog-quick-install], .catalog-quick.secondary'), null, 'no one-press install');
    await tickAll(view.root);
    equal(view.root.querySelector('[data-batch=install]'), null, 'a batch never installs it');
    await tap(card);
    await tap(button(view.root, 'catalog.install'));
    ok(view.root.querySelector('[data-computer-card]'));
    deepEqual(view.calls.install, [], 'nothing installs before the card is answered');
    deepEqual(saved, [], 'the card never switches the setting by itself');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-computer-allow]')!);
    deepEqual(saved, [{ seeOtherWindows: true }]);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-computer-on]')!);
    deepEqual(view.calls.install, ['computer-control']);
    await tap(view.root.querySelector<HTMLInputElement>('#catalog-enabled-switch')!);
    deepEqual(view.calls.enabled, [false], 'switching it off asks nothing');
    await tap(view.root.querySelector<HTMLInputElement>('#catalog-enabled-switch')!);
    ok(view.root.querySelector('[data-computer-card]'));
    deepEqual(view.calls.enabled, [false], 'switching it on shows the card first');
    await tap(button(view.root, 'catalog.remove'));
    await tap([...view.root.querySelectorAll<HTMLButtonElement>('.catalog-notice .btn.danger')].at(-1)!);
    await tap(button(view.root, 'catalog.undo'));
    ok(view.root.querySelector('[data-computer-card]'), 'Undo shows the card first');
    ok(view.store[0]!.installed === false, 'and restores nothing before it is answered');
  } finally { view.close(); api.state = state; api.saveSettings = save; }
});

/** Holds each install until the test lets it end, as a download of minutes does. */
function slowInstalls(view: { calls: { install: string[] }; store: ToolRow[] }) {
  const waiting = new Map<string, { end: () => void; fail: () => void }>();
  api.toolsInstall = async (id) => {
    view.calls.install.push(id);
    await new Promise<void>((resolve, reject) => waiting.set(id, { end: resolve, fail: () => reject('error.tools.install') }));
    Object.assign(view.store.find((row) => row.id === id)!, { installed: true, hasCopy: true });
  };
  return { end: async (id: string) => { waiting.get(id)!.end(); await tick(); }, fail: async (id: string) => { waiting.get(id)!.fail(); await tick(); } };
}
/** Three items nobody has, so any two of them make a batch. */
const missing = () => sample().map((row) => ({ ...row, installed: false }));
const quick = (root: Element, id: string) => root.querySelector<HTMLButtonElement>(`[data-catalog-card="${id}"] ~ button.catalog-quick`);

check('catalog background: a batch goes on after the person leaves, and the Catalog shows it and its result on return', async () => {
  const view = await panel({ rows: missing() });
  const slow = slowInstalls(view);
  const bar = () => view.root.querySelector('[data-catalog-batch]');
  try {
    await tickAll(view.root);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=install]')!);
    deepEqual(view.calls.install, ['systematic-debugging']);
    view.leave();
    await slow.end('systematic-debugging');
    deepEqual(view.calls.install, ['systematic-debugging', 'ponytail'], 'the second starts with the Catalog closed');
    await view.enter();
    ok(bar()?.textContent?.includes(t('catalog.batchWorking', { n: 2, total: 3 })), 'the bar is back, at the item in hand');
    ok(view.root.querySelector('[data-batch=stop]'), 'with its Stop');
    equal(quick(view.root, 'ponytail')?.textContent?.trim(), t('catalog.downloading'));
    equal(quick(view.root, 'ponytail')?.disabled, true);
    equal(quick(view.root, 'chrome-devtools')?.disabled, true, 'one that waits its turn cannot be started twice');
    equal(quick(view.root, 'systematic-debugging'), null, 'the finished one offers no Install');
    await slow.end('ponytail');
    equal(quick(view.root, 'ponytail'), null, 'an item that ends is shown installed without another visit');
    view.leave();
    await slow.fail('chrome-devtools');
    await view.enter();
    ok(bar()?.querySelector('[role=alert]')?.textContent?.includes(t('catalog.batchFailed', { n: 1 })), 'what failed while away is told on return');
    ok(bar()?.textContent?.includes(t('catalog.picked', { n: 1 })), 'and stays selected');
    deepEqual(view.calls.install, ['systematic-debugging', 'ponytail', 'chrome-devtools'], 'nothing is downloaded twice');
    await tap(button(bar()!, 'catalog.retry'));
    equal(view.calls.install.length, 4, 'Try again repeats only the failed one');
    await slow.end('chrome-devtools');
    equal(bar(), null);
  } finally { view.close(); }
});

check('catalog background: Stop pressed after coming back ends the batch at the item in hand', async () => {
  const view = await panel({ rows: missing() });
  const slow = slowInstalls(view);
  try {
    await tickAll(view.root);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=install]')!);
    view.leave(); await view.enter();
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=stop]')!);
    await slow.end('systematic-debugging');
    deepEqual(view.calls.install, ['systematic-debugging']);
    ok(view.root.querySelector('.catalog-batch-error')?.textContent?.includes(t('catalog.batchStopped', { n: 2 })));
    equal(view.root.querySelectorAll('.catalog-pick:checked').length, 2);
  } finally { view.close(); }
});

check('catalog background: an install still running says Downloading with its size and offers no second Install', async () => {
  const rows = [...missing(), { ...audioRows()[0], runtimeDownloadSize: 5706 * 1024 * 1024 }];
  const view = await panel({ rows });
  const slow = slowInstalls(view);
  const main = () => view.root.querySelector<HTMLButtonElement>('.catalog-actions .btn.primary')!;
  try {
    await tap(byId(view.root, 'faster-whisper'));
    await tap(button(view.root, 'catalog.install'));
    equal(main().textContent?.trim(), t('catalog.downloadingSize', { n: 5706 }), 'the size, not "Saving"');
    view.leave(); await view.enter();
    equal(main().textContent?.trim(), t('catalog.downloadingSize', { n: 5706 }), 'coming back finds it running');
    equal(main().disabled, true);
    await tap(button(view.root, 'catalog.back'));
    equal(quick(view.root, 'faster-whisper')?.textContent?.trim(), t('catalog.downloading'));
    equal(quick(view.root, 'faster-whisper')?.disabled, true);
    ok(view.root.querySelector('.catalog-notice[role=status]')?.textContent?.includes(t('catalog.keepsDownloading', { names: catalogName('faster-whisper') })), 'the list says what is on its way');
    // A long download is no reason to hold the rest of the Catalog.
    await tap(quick(view.root, 'ponytail')!);
    deepEqual(view.calls.install, ['faster-whisper', 'ponytail']);
    await slow.end('ponytail');
    const box = view.root.querySelector<HTMLInputElement>('[data-catalog-card="ponytail"] ~ [role=switch]')!;
    await tap(box);
    deepEqual(view.calls.enabled, [true]);
    search(view.root, 'whisper'); await tick();
    const field = view.root.querySelector<HTMLInputElement>('input[type=search]')!; field.focus();
    await slow.end('faster-whisper');
    equal(document.activeElement, field, 'the end of a download takes no focus from someone typing');
    equal(quick(view.root, 'faster-whisper'), null);
    ok(view.root.querySelector('[data-catalog-card="faster-whisper"] ~ [role=switch]'), 'installed and on');
  } finally { view.close(); }
});

check('catalog background: an install that fails while the person is away says which one, with Try again', async () => {
  const view = await panel({ rows: missing() });
  const slow = slowInstalls(view);
  try {
    await tap(quick(view.root, 'ponytail')!);
    view.leave();
    await slow.fail('ponytail');
    await view.enter();
    const alert = view.root.querySelector('.catalog-notice[role=alert]');
    ok(alert?.textContent?.includes(catalogName('ponytail')) && alert.textContent.includes(t('error.tools.install')));
    await tap(button(alert!, 'catalog.retry'));
    deepEqual(view.calls.install, ['ponytail', 'ponytail']);
    equal(view.root.querySelector('.catalog-notice[role=alert]'), null, 'the old failure leaves when it is tried again');
    await slow.end('ponytail');
    equal(quick(view.root, 'ponytail'), null);
  } finally { view.close(); }
});

check('catalog background: a failure stays until its item is seen, tried again or installed by a batch', async () => {
  const view = await panel({ rows: missing() });
  const slow = slowInstalls(view);
  const alert = () => view.root.querySelector('.catalog-notice[role=alert]');
  try {
    await tap(quick(view.root, 'ponytail')!);
    await slow.fail('ponytail');
    await tap(byId(view.root, 'systematic-debugging'));
    ok(alert()?.textContent?.includes(catalogName('ponytail')), 'opening another item does not hide what failed');
    await tap(button(view.root, 'catalog.back'));
    ok(alert()?.textContent?.includes(catalogName('ponytail')), 'nor does going back');
    await tap(byId(view.root, 'ponytail')); await tap(button(view.root, 'catalog.back'));
    equal(alert(), null, 'its own page was the answer');
    await tap(quick(view.root, 'ponytail')!);
    await slow.fail('ponytail');
    await tickAll(view.root);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=install]')!);
    equal(button(alert()!, 'catalog.retry').disabled, true, 'the batch has it: no second start');
    await slow.end('systematic-debugging'); await slow.end('ponytail');
    equal(alert(), null, 'installed by the batch, it no longer says it failed');
    await slow.end('chrome-devtools');
  } finally { view.close(); }
});

check('catalog: an item page tells what that item does, never what another one does', async () => {
  const language = lang();
  const server = (id: string): ToolRow => ({ ...sample()[2], id, nodeAvailable: false });
  const file = (id: string, command: string): ToolRow => ({ ...audioRows()[0], id, runtime: { ...audioRows()[0].runtime!, kind: 'file', command } });
  const rows = [server('chrome-devtools'), server('playwright-mcp'), server('context7'), server('sequential-thinking'), server('new-server'), audioRows()[0],
    file('fluidsynth', 'payload/fluidsynth/bin/fluidsynth.exe'), file('kenney-ui-audio', 'payload')];
  try {
    for (const locale of LANGUAGES) {
      useLanguage(locale.code);
      const view = await panel({ rows });
      const page = async (id: string) => { search(view.root, id); await tick(); await tap(byId(view.root, id)); const text = view.root.querySelector('.catalog-detail')!.textContent!; await tap(button(view.root, 'catalog.back')); return text; };
      try {
        const pages = new Map<string, string>();
        for (const row of rows) pages.set(row.id, await page(row.id));
        for (const id of ['context7', 'sequential-thinking', 'new-server', 'faster-whisper', 'fluidsynth', 'kenney-ui-audio']) {
          ok(!/chrome/i.test(pages.get(id)!), `${locale.code}: ${id} has nothing to do with Chrome`);
          ok(![t('catalog.whenSkill'), t('catalog.accessSkill')].some((text) => pages.get(id)!.includes(text)), `${locale.code}: ${id} is no instruction file`);
        }
        for (const id of ['chrome-devtools', 'playwright-mcp']) ok(pages.get(id)!.includes(t('catalog.chromeHelp')) && pages.get(id)!.includes(t('catalog.nodeHelp', { version: '20.19' })), `${locale.code}: ${id} needs Chrome`);
        for (const id of ['context7', 'sequential-thinking']) {
          ok(t(`tools.${id}` as Key).includes('Node.js 24') && pages.get(id)!.includes(t('catalog.nodeHelp', { version: '24' })), `${locale.code}: ${id} asks for the Node its own line names`);
        }
        ok(pages.get('context7')!.includes(t('tools.context7.access')) && /online|internet|en ligne/i.test(t('tools.context7.access')), `${locale.code}: the access section says its questions go online`);
        for (const id of ['faster-whisper', 'fluidsynth']) ok(pages.get(id)!.includes(t('catalog.accessProgram')), `${locale.code}: ${id} is a program the agent may run`);
        ok(pages.get('kenney-ui-audio')!.includes(t('catalog.accessFiles')) && !pages.get('kenney-ui-audio')!.includes(t('catalog.accessProgram')), `${locale.code}: a sound pack is no program`);
      } finally { view.close(); }
    }
  } finally { useLanguage(language); }
});

check('catalog: the Tools filter lists the programs too, and each subject counts what the filter shows', async () => {
  const view = await panel({ rows: [...sample(), ...audioRows()] });
  const counted = (id: string) => view.root.querySelector(`[data-catalog-view="${id}"]`)?.getAttribute('data-n');
  try {
    equal(counted('audio'), '3'); equal(counted('code'), '2');
    await kind(view.root, 'servers');
    equal(counted('audio'), '3');
    equal(view.root.querySelector('[data-catalog-view=code]'), null, 'a subject with no tool is not offered');
    await place(view.root, 'audio');
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard), ['faster-whisper', 'utmosv2', 'audiobox-aesthetics']);
    await kind(view.root, 'skills');
    equal(cards(view.root).length, 0);
    equal(view.root.querySelector('[data-catalog-view=audio]')?.getAttribute('aria-pressed'), 'true', 'the place the person is in stays in the list');
    equal(counted('code'), '2');
  } finally { view.close(); }
});

check('catalog: its titles wear the same display style as every other page', async () => {
  const view = await panel();
  view.root.style.setProperty('--display-weight', '380'); view.root.style.setProperty('--display-stretch', '80%');
  const style = () => { const { fontWeight, fontStretch } = getComputedStyle(view.root.querySelector('h1')!); return `${fontWeight} ${fontStretch}`; };
  try {
    equal(style(), '380 80%');
    await tap(byId(view.root, 'ponytail')); equal(style(), '380 80%', 'an item page');
    await tap(button(view.root, 'catalog.back')); await place(view.root, 'pipelines');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-pipeline]')!); equal(style(), '380 80%', 'a ready-made request');
  } finally { view.close(); }
});

const shelf = () => [...sample(), { ...sample()[0], id: 'animate', job: 'design' }, { ...sample()[0], id: 'pricing', job: 'marketing', tier: 'retired' as const, installed: true }];
const kitsOf = { rows: shelf(), kits: [{ id: 'essential', items: ['systematic-debugging', 'ponytail'] }, { id: 'web', items: ['systematic-debugging', 'animate'] }] };
const kitCard = (root: Element, id: string) => root.querySelector<HTMLElement>(`[data-kit="${id}"]`)!;
const kitButton = (root: Element, id: string, action: string) => kitCard(root, id).querySelector<HTMLButtonElement>(`[data-kit-${action}]`);

check('catalog kits: the Catalog opens on them, and one button installs only what is missing', async () => {
  const view = await panel(kitsOf);
  try {
    equal(view.root.querySelector('[data-catalog-view=kits]')?.getAttribute('aria-pressed'), 'true');
    equal(cards(view.root).length, 0, 'the items wait under All extras');
    deepEqual([...view.root.querySelectorAll<HTMLElement>('[data-kit]')].map((kit) => kit.dataset.kit), ['essential', 'web']);
    await tap(kitButton(view.root, 'essential', 'install')!); await tick();
    deepEqual(view.calls.install, ['systematic-debugging']);
    ok(kitCard(view.root, 'essential').hasAttribute('data-whole'));
    equal(kitButton(view.root, 'essential', 'install'), null);
    ok(!kitCard(view.root, 'web').hasAttribute('data-whole') && kitButton(view.root, 'web', 'install'));
  } finally { view.close(); }
});

check('catalog kits: the places stay where they are when the lists come, so a click made meanwhile reaches its own', async () => {
  const view = await panel(kitsOf);
  try {
    view.leave();
    let come = () => {};
    const waits = new Promise<void>((done) => { come = done; }), list = api.toolsList;
    api.toolsList = async () => { await waits; return list(); };
    await view.enter();
    const left = () => view.root.querySelector('[data-catalog-view="all"]')!.getBoundingClientRect().left;
    const before = left();
    come(); await tick(); await tick();
    ok(view.root.querySelector('[data-kit]') ?? view.root.querySelector('.kit-lead'), 'the kits came');
    equal(left(), before, 'All extras did not move');
  } finally { view.close(); }
});

check('catalog kits: a search answers with the kit of that work first', async () => {
  const view = await panel({ ...kitsOf, kits: [...kitsOf.kits, { id: 'roblox', items: ['animate'] }] });
  try {
    search(view.root, 'Roblox'); await tick();
    deepEqual([...view.root.querySelectorAll<HTMLElement>('[data-kit]')].map((kit) => kit.dataset.kit), ['roblox']);
    search(view.root, ''); await tick();
    equal(view.root.querySelectorAll('.kit-found').length, 0);
  } finally { view.close(); }
});

check('catalog kits: removing one asks first and keeps what another whole kit needs', async () => {
  const rows = shelf().map((row) => ({ ...row, installed: true, enabled: true }));
  const view = await panel({ ...kitsOf, rows });
  try {
    await tap(kitButton(view.root, 'web', 'remove')!);
    deepEqual(view.calls.remove, [], 'nothing leaves before the answer');
    ok(view.root.querySelector('.catalog-batch')?.textContent?.includes(t('catalog.kit.confirmRemove', { name: t('catalog.kit.web'), n: 1 })), 'the question names the kit');
    await tap(view.root.querySelector<HTMLButtonElement>('.catalog-batch-actions button')!);
    equal(view.root.querySelector('.catalog-batch'), null, 'Cancel leaves nothing picked');
    await tap(kitButton(view.root, 'web', 'remove')!);
    await tap([...view.root.querySelectorAll<HTMLButtonElement>('.catalog-batch button')].find((el) => el.classList.contains('danger'))!); await tick();
    deepEqual(view.calls.remove, ['animate']);
    ok(kitCard(view.root, 'essential').hasAttribute('data-whole'));
  } finally { view.close(); }
});

check('catalog kits: an item opened from a kit goes back to the kit, and the kit to all of them', async () => {
  const view = await panel(kitsOf);
  try {
    await tap(kitCard(view.root, 'web').querySelector<HTMLButtonElement>('[data-catalog-kit]')!);
    ok(view.root.querySelector('[data-kit-detail=web]'));
    await tap(byId(view.root, 'animate')); ok(view.root.querySelector('.catalog-detail'));
    await tap(button(view.root, 'catalog.back')); ok(view.root.querySelector('[data-kit-detail=web]'), 'back to where it was opened');
    await tap(button(view.root, 'catalog.back')); equal(view.root.querySelectorAll('[data-kit]').length, 2);
  } finally { view.close(); }
});

check('catalog kits: Escape on a kit page answers its question before leaving the page', async () => {
  const view = await panel({ ...kitsOf, rows: shelf().map((row) => ({ ...row, installed: true, enabled: true })) });
  try {
    await tap(kitCard(view.root, 'web').querySelector<HTMLButtonElement>('[data-catalog-kit]')!);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-kit-detail] [data-kit-remove]')!);
    ok(view.root.querySelector('.catalog-batch'));
    keyboard('Escape'); await tick();
    ok(view.root.querySelector('[data-kit-detail=web]')); equal(view.root.querySelector('.catalog-batch'), null);
    keyboard('Escape'); await tick();
    equal(view.root.querySelector('[data-kit-detail]'), null); deepEqual(view.calls.remove, []);
  } finally { view.close(); }
});

check('catalog kits: what left the catalog is offered to nobody and leaves in one go for who has it', async () => {
  const view = await panel(kitsOf);
  try {
    await place(view.root, 'all');
    equal(byId(view.root, 'pricing'), undefined);
    await place(view.root, 'installed');
    ok(byId(view.root, 'pricing'), 'still there to use or remove');
    await place(view.root, 'kits');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-left] button')!);
    await tap([...view.root.querySelectorAll<HTMLButtonElement>('.catalog-batch button')].find((el) => el.classList.contains('danger'))!); await tick();
    deepEqual(view.calls.remove, ['pricing']);
    equal(view.root.querySelector('[data-catalog-left]'), null);
  } finally { view.close(); }
});
