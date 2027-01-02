import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import themes from '../../assets/themes.json';
import catalog from '../../src/projects/tools/tools.json';
import { api, type AppEvent, type AppState, type OpenHit, type OutsideTool, type ToolInventoryList, type ToolRow, type Vendor } from '../../ui/api.ts';
import { App } from '../../ui/App.tsx';
import { Catalog, forgetCatalogView } from '../../ui/Catalog.tsx';
import { asks, CREATE, dropAsk, keepSkill, keptSkill, NEW, setAsks } from '../../ui/skill-draft.ts';
import { nameWithin } from '../../ui/CatalogKits.tsx';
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
type Options = {
  /** Room for the panel beside the folders. */
  wide?: boolean; /** Stay on the first screen instead of listing every item. */ front?: boolean; kits?: { id: string; items: string[] }[]; keepView?: boolean; rows?: ToolRow[]; hits?: OpenHit[]; failSearch?: string; conversations?: { id: string; title: string }[]; inventory?: ToolInventoryList[]; vendors?: Vendor[]; failList?: boolean; failInventory?: boolean; failInstall?: boolean; failToggle?: boolean; failRemove?: boolean; failRestore?: boolean; failReplace?: boolean };
const cards = (root: Element) => [...root.querySelectorAll<HTMLButtonElement>('[data-catalog-card]')];
const byId = (root: Element, id: string) => cards(root).find((card) => card.dataset.catalogCard === id)!;
function button(root: Element, key: Key) {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === t(key));
  ok(found, `button ${key}`); return found;
}
const tap = async (element: HTMLElement) => { element.click(); await tick(); };
const place = (root: Element, id: string) => tap(root.querySelector<HTMLButtonElement>(`[data-catalog-view="${id}"]`)!);
const goBack = (root: Element) => tap(root.querySelector<HTMLButtonElement>('.catalog-return .btn')!);
const removeHere = async (root: Element) => { await tap(root.querySelector<HTMLButtonElement>('[data-catalog-remove]')!); await tap(root.querySelector<HTMLButtonElement>('[data-catalog-confirm]')!); };
/** Every fixture's source says "fixture": the search that lists them all. */
const everything = async (root: Element) => { if (root.querySelector('[data-catalog-view=installed][aria-pressed=true]')) await place(root, 'kits'); search(root, 'fixture'); await tick(); };
/** How the AI uses the skill whose page is open. */
const mode = (root: Element) => root.querySelector<HTMLInputElement>('.skill-modes input:checked')?.value;
const pickMode = (root: Element, value: string) => tap(root.querySelector<HTMLInputElement>(`.skill-modes input[value=${value}]`)!);
/** The same choice, on an item's row. */
const rowMode = (root: Element, id: string) => root.querySelector<HTMLSelectElement>(`[data-catalog-card="${id}"] ~ .catalog-act select`);
const pickRowMode = async (root: Element, id: string, value: string) => { const box = rowMode(root, id)!; box.value = value; box.dispatchEvent(new Event('change', { bubbles: true })); await tick(); };
/** Opens what the AIs already have, outside the Catalog. */
const outside = async (root: Element) => { await place(root, 'installed'); search(root, ''); const fold = root.querySelector<HTMLDetailsElement>('[data-catalog-outside]')!; fold.open = true; await tick(); await tick(); };
const forProject = async (root: Element, id: string) => { const picker = root.querySelector<HTMLSelectElement>('[data-catalog-scope]')!; picker.value = id; picker.dispatchEvent(new Event('change', { bubbles: true })); await tick(); await tick(); };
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
  api.skillDrafts = async () => [];
  api.skillRead = async (_id, path = 'SKILL.md') => ({ files: [{ path: 'SKILL.md', size: 12 }], path, text: '# Rules', body: '# Rules' });
  api.skillMode = async (id, value) => { calls.enabled.push(value !== 'off'); if (options.failToggle) throw 'error.tools.toggle'; const row = store.find((r) => r.id === id)!; row.enabled = value !== 'off'; row.mode = value ?? 'auto'; };
  api.openLink = async (url) => { calls.links.push(url); };
  api.mcpServers = async () => [];
  api.toolsSearch = async (query) => { calls.search.push(query); if (options.failSearch) throw options.failSearch; return structuredClone(options.hits ?? []); };
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:720px;height:600px;display:flex;flex-direction:column';
  if (options.wide) root.style.width = '1180px';
  root.dataset.motion = 'reduced';
  for (const [key, value] of Object.entries(themes.css.base)) root.style.setProperty(`--${key}`, value);
  document.body.append(root);
  if (!options.keepView) forgetCatalogView();
  const mount = () => render(() => createComponent(Catalog, { projects: [project], vendors: options.vendors ?? ['claude'], conversations: options.conversations }), root);
  let dispose = mount();
  await tick();
  if (!options.front && !options.keepView && !options.kits) await everything(root);
  // `leave` and `enter` are the person going to Chat and back: the fixture's engine stays.
  return { root, leave: () => dispose(), enter: async () => { dispose = mount(); await tick(); }, calls, store, publish: () => listener?.({ type: 'catalog' }), close: () => { dispose(); root.remove(); Object.assign(api, before); useLanguage(language); } };
}

async function expandGuide(guide: HTMLDetailsElement) {
  ok(guide, 'the guide is listed');
  await tap(guide.querySelector('summary')!);
  for (let i = 0; !guide.querySelector('pre') && i < 80; i++) await tick();
  ok(guide.querySelector('pre'), 'the bundled file opened');
}

check('catalog: source narrows discovery, survives Back and keeps the original of a personal version', async () => {
  const rows = sample();
  rows[1].own = { copy: true, name: '', versions: [] };
  rows[2].repo = 'browser/tools';
  const view = await panel({ rows, front: true });
  try {
    const select = () => view.root.querySelector<HTMLSelectElement>('[data-catalog-source]')!;
    const choose = async (value: string) => {
      ok(select(), 'Discover offers a source picker');
      select().value = value;
      select().dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
    };
    await choose('repo:fixture');
    equal(cards(view.root).length, 2);
    const copy = byId(view.root, 'ponytail');
    ok(copy.textContent?.includes('fixture/simple') && copy.textContent.includes(t('skill.tag.copy')));
    await tap(copy);
    ok(view.root.querySelector('.catalog-meta')?.textContent?.includes('fixture/simple'));
    await goBack(view.root);
    equal(select().value, 'repo:fixture');
    search(view.root, 'MCP'); await tick();
    equal(cards(view.root).length, 0);
    ok(view.root.querySelector('[data-catalog-none]'));
    await choose('');
    equal(cards(view.root).length, 1);
    ok(byId(view.root, 'chrome-devtools').textContent?.includes('MCP'));
    search(view.root, ''); await choose('faber');
    equal(cards(view.root).length, 0);
    const guide = view.root.querySelector<HTMLDetailsElement>('[data-catalog-guide="frontend-craft"]')!;
    ok(guide);
    for (const element of view.root.querySelectorAll('details[data-catalog-guide]')) {
      ok(!element.textContent?.includes('catalog.guide.'), 'every guide has a title');
    }
    await expandGuide(guide);
    ok(guide.textContent?.includes('Frontend craft'));
    await tap(guide.querySelector<HTMLButtonElement>('[data-guide-copy]')!);
    const body = view.root.querySelector<HTMLTextAreaElement>('[data-skill-field=body]')!;
    ok(view.root.querySelector<HTMLInputElement>('[data-skill-field=name]')?.value.endsWith('(Faber)'));
    ok(body.value.startsWith('# Frontend craft'), 'an independent editable skill without the file header');
    ok(view.root.querySelector<HTMLTextAreaElement>('[data-skill-field=use]')?.value.includes('Use before'));
    await tap(view.root.querySelector<HTMLButtonElement>('[data-skill-discard]')!);
    equal(select().value, 'faber');
    equal(view.root.querySelectorAll('[data-catalog-pipeline]').length, 5);
    equal(view.calls.search.length, 0);
    equal(view.calls.install.length, 0);
  } finally { view.close(); }
});

check('catalog: guide copies protect the draft in progress and offer a way back to it', async () => {
  const view = await panel({ front: true });
  try {
    search(view.root, 'frontend-craft'); await tick();
    await expandGuide(view.root.querySelector<HTMLDetailsElement>('[data-catalog-guide="frontend-craft"]')!);
    const copy = () => view.root.querySelector<HTMLButtonElement>('[data-guide-copy]');
    setAsks(CREATE, { state: 'working', request: 'another skill' });
    await tick();
    ok(copy()?.disabled, 'an AI is still writing');
    equal(keptSkill(NEW), undefined);
    dropAsk(CREATE);
    keepSkill(NEW, { name: 'Existing', use: 'Always', body: 'Precious', base: null, files: {} });
    await tap(copy()!);
    equal(keptSkill(NEW)?.body, 'Precious');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-guide-resume]')!);
    ok(view.root.querySelector('[data-skill-started]')?.textContent?.includes('Existing'));
  } finally { keepSkill(NEW, undefined); view.close(); }
});

check('catalog: a ready proposal opens once from a guide, even when storage is full', async () => {
  const view = await panel({ front: true });
  const write = Storage.prototype.setItem;
  try {
    await place(view.root, 'code');
    search(view.root, 'frontend-craft'); await tick();
    const guide = () => view.root.querySelector<HTMLDetailsElement>('[data-catalog-guide="frontend-craft"]')!;
    await expandGuide(guide());
    setAsks(CREATE, { state: 'ready', request: 'new', proposal: { name: 'New', body: 'First draft', use: 'when needed', note: '' } });
    await tick();
    await tap(guide().querySelector<HTMLButtonElement>('[data-guide-resume]')!);
    equal(asks[CREATE], undefined, 'the ready proposal was handed to the editor');
    equal(view.root.querySelector<HTMLTextAreaElement>('[data-skill-field=body]')?.value, 'First draft');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-skill-discard]')!);
    await expandGuide(guide());
    Storage.prototype.setItem = () => { throw new Error('full'); };
    await tap(guide().querySelector<HTMLButtonElement>('[data-guide-copy]')!);
    ok(view.root.querySelector<HTMLTextAreaElement>('[data-skill-field=body]')?.value.startsWith('# Frontend craft'));
  } finally { Storage.prototype.setItem = write; keepSkill(NEW, undefined); view.close(); }
});

check('catalog: a separate ready proposal survives until the manual draft is finished', async () => {
  const view = await panel({ front: true });
  try {
    keepSkill(NEW, { name: 'Manual', use: 'Always', body: 'Mine', files: {}, base: null });
    setAsks(CREATE, { state: 'ready', request: 'new', proposal: { name: 'AI', body: 'Proposed', use: 'Later', note: '' } });
    await tick();
    const read = () => tap(view.root.querySelector<HTMLButtonElement>('[data-skill-ready] button')!);
    await read();
    equal(keptSkill(NEW)?.body, 'Mine');
    equal(asks[CREATE]?.proposal?.body, 'Proposed');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-skill-discard]')!);
    await read();
    equal(view.root.querySelector<HTMLTextAreaElement>('[data-skill-field=body]')?.value, 'Proposed');
  } finally { keepSkill(NEW, undefined); view.close(); }
});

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
        ok(view.root.querySelector('.catalog-page')?.textContent?.includes(t('catalog.license.nonCommercial')));
        const notices = [...view.root.querySelectorAll<HTMLElement>('.catalog-page [data-license-notice]')];
        const info = view.root.querySelector<HTMLElement>('.catalog-page [data-runtime-info]')!;
        let previous = info.getBoundingClientRect().bottom;
        for (const notice of notices) {
          const box = notice.getBoundingClientRect();
          ok(box.top >= previous && box.height > 0, 'licence notices have separate readable lines');
          previous = box.bottom;
        }
        deepEqual(view.calls.install, []);
        await goBack(view.root);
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
    equal(card.parentElement?.querySelector('[data-catalog-install]'), null);
    await tap(card);
    ok(view.root.querySelector('.catalog-page [data-runtime-memory-unavailable]'));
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
  search(view.root, 'roblox'); await tick();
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
    search(view.root, ''); await tick();
    equal(view.root.querySelectorAll('[data-catalog-pipeline]').length, 0, 'default browsing stays focused on tools');
    search(view.root, 'rObLoX');
    equal(view.root.querySelectorAll('[data-catalog-pipeline]').length, 5);
    equal(view.root.querySelector('.catalog-empty'), null, 'pipeline-only results suppress the no-match state');
    const seen = new Set<string>();
    for (const id of ['concept', 'production', 'art3d', 'playtest', 'launch']) {
      const card = view.root.querySelector<HTMLButtonElement>(`[data-catalog-pipeline="${id}"]`);
      ok(card, `search shows ${id}`);
      await tap(card!);
      equal(document.activeElement, view.root.querySelector('.catalog-page h1'));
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
    await place(view.root, 'installed');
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
  const view = await panel({ hits, front: true, kits: [{ id: 'essential', items: ['ponytail'] }], rows: sample().map((row) => ({ ...row, installed: false })) });
  try {
    ok(view.root.querySelector('.catalog-intro')?.textContent, 'one sentence under the name says what this place gives');
    const form = view.root.querySelector<HTMLFormElement>('form[role=search]')!;
    const input = form.querySelector<HTMLInputElement>('input[type=search]')!;
    equal(input.labels?.[0]?.textContent, t('catalog.ask'), 'the field is named by the question');
    equal(view.root.querySelector('.catalog-list input'), input, 'and it is the first field of the screen');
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
    ok(!!(cards(view.root)[0].compareDocumentPosition(view.root.querySelector('[data-shelf="open"]')!) & Node.DOCUMENT_POSITION_FOLLOWING), 'what Faber checked comes first');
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
    equal(card.textContent, `${catalogName('systematic-debugging')}${t('catalog.kind.skill')} · fixture/debugging${t('tools.systematic-debugging.short')}`, 'kind and source are visible, while licence and version stay on the page');
    equal(card.parentElement!.querySelectorAll('button:not(.catalog-card)').length, 1, 'one button');
    await tap(card);
    const page = view.root.querySelector('.catalog-page')!.textContent!;
    ok(page.includes('fixture/debugging') && page.includes('MIT') && page.includes(t('catalog.version')), 'where it comes from, its licence and the checked version are on its page');
  } finally { view.close(); }
});

check('catalog: the first screen names every subject with its count, and a subject opens all of its items', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ ...sample()[0], id: `fixture-${i}`, tier: undefined, job: i < 20 ? 'debugging' : 'design' })) as ToolRow[];
  const view = await panel({ rows, front: true });
  try {
    equal(cards(view.root).length, 0, 'no item is listed before the person asks for a subject');
    const subject = (id: string) => view.root.querySelector<HTMLButtonElement>(`.catalog-subjects [data-catalog-view=${id}]`)!;
    equal(subject('code').querySelector('small')?.textContent, '20', 'the place says how many it has'); equal(subject('design').querySelector('small')?.textContent, '10');
    await tap(subject('code'));
    equal(cards(view.root).length, 20);
    equal(document.activeElement, view.root.querySelector('.catalog-bar h2'), 'the keyboard lands on the subject it opened');
    search(view.root, 'fixture-25'); await tick();
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard), ['fixture-25'], 'words look in every subject, not only the open one');
    search(view.root, ''); await tick(); await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-up]')!);
    ok(subject('design'), 'and one press goes back to the first screen');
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
    await place(view.root, 'installed');
    equal(view.root.querySelector('[data-shelf="open"]'), null, 'Installed lists only what the person has');
    await everything(view.root);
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
  const conversations = [{ id: 'c1', title: 'Fix the login page' }];
  const by = async (root: Element, id: string) => { await tap(byId(root, id)); const said = root.querySelector('.catalog-facts [data-installed-by]'); const found = { by: said?.getAttribute('data-installed-by'), text: said?.textContent }; await goBack(root); return found; };
  const rows = sample();
  rows[0].installed = true; rows[0].installedBy = { conv: 'c1', fullAccess: false };
  rows[1].installedBy = { fullAccess: false };
  rows[2].installed = true; rows[2].installedBy = { conv: 'gone', fullAccess: true };
  const view = await panel({ rows, conversations });
  try {
    deepEqual(await by(view.root, 'systematic-debugging'), { by: 'ai', text: t('catalog.by.ai', { title: 'Fix the login page' }) });
    deepEqual(await by(view.root, 'ponytail'), { by: 'you', text: t('catalog.by.you') });
    equal((await by(view.root, 'chrome-devtools')).text, t('catalog.by.aiSomewhere'), 'a deleted conversation is not named');
  } finally { view.close(); }
  const full = sample();
  full[1].installedBy = { conv: 'c1', fullAccess: true };
  full[2].installed = true;
  const fullView = await panel({ rows: full, conversations });
  try {
    equal((await by(fullView.root, 'ponytail')).text, t('catalog.by.aiFull', { title: 'Fix the login page' }));
    equal((await by(fullView.root, 'systematic-debugging')).by, undefined, 'an item not installed has no origin');
    equal((await by(fullView.root, 'chrome-devtools')).by, undefined, 'an install the log does not name gets no guessed origin');
  } finally { fullView.close(); }
});

check('catalog: the origin follows installs, removals and Undo made on this screen', async () => {
  const rows = sample();
  rows[1].installedBy = { conv: 'c1', fullAccess: false };
  const view = await panel({ rows, conversations: [{ id: 'c1', title: 'Fix the login page' }] });
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'ponytail')!);
    equal(view.root.querySelector('.catalog-page [data-installed-by]')?.textContent, t('catalog.by.ai', { title: 'Fix the login page' }));
    await removeHere(view.root);
    await tap(button(view.root, 'catalog.undo'));
    equal(view.root.querySelector('.catalog-page [data-installed-by]'), null, 'Undo writes no line, so the old AI origin is not shown');
    await goBack(view.root);
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === 'systematic-debugging')!);
    await tap(button(view.root, 'catalog.install'));
    equal(view.root.querySelector('.catalog-page [data-installed-by]')?.textContent, t('catalog.by.you'), "an install here is the person's");
  } finally { view.close(); }
});

check('catalog: a list offers to select all of it beside its heading; the first screen does not', async () => {
  const view = await panel({ front: true });
  try {
    equal(view.root.querySelector('[data-catalog-pick-shown]'), null, 'the first screen lists no item to select');
    search(view.root, 'fixture'); await tick();
    const all = view.root.querySelector<HTMLButtonElement>('[data-catalog-pick-shown]')!;
    ok(!!(all.compareDocumentPosition(view.root.querySelector('.catalog-rows')!) & Node.DOCUMENT_POSITION_FOLLOWING), 'in sight before the cards');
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
    const action = tile?.querySelector<HTMLButtonElement>('[data-catalog-fix]');
    ok(action, 'a damaged held item offers its repair action');
    await tap(action!);
    deepEqual(view.calls.install, [], 'the existing copy cannot be replaced before reviewing and confirming its details');
    ok(view.root.querySelector('.catalog-page'), 'repair opens the existing item details');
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
    equal(mode(view.root), 'off');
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
    equal(view.root.querySelector('[data-catalog-filter=needs]')?.getAttribute('aria-pressed'), 'true', 'what needs the person opens by itself');
    deepEqual(cards(view.root).map((card) => card.dataset.catalogCard).sort(), ['ponytail', 'systematic-debugging']);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-update-all]')!);
    ok(view.root.textContent?.includes(t('catalog.confirmUpdateMany', { n: 2 })), 'one question names what is replaced and what stays');
    deepEqual(view.calls.prepare, []); deepEqual(view.calls.replace, [], 'nothing is replaced before the answer');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-batch=confirm-update]')!); await tick();
    deepEqual(view.calls.prepare.sort(), ['ponytail', 'systematic-debugging'], 'each item gets a fresh plan of its own');
    equal(view.calls.replace.length, 2);
    equal(view.store[1].enabled, false, 'the off choice stays');
    ok(view.root.querySelector('[data-catalog-none]')?.textContent?.includes(t('catalog.none.needs')));
    equal(view.root.querySelector('[data-batch]'), null, 'done items leave the selection');
    deepEqual(view.calls.install, []);
  } finally { view.close(); }
});

check('catalog updates: an older copy that still works shows its own switch, and keeps its update after a change', async () => {
  const rows = moved(); rows[1].older = true;
  const view = await panel({ rows });
  try {
    const card = (id: string) => `[data-catalog-card="${id}"]`;
    equal(rowMode(view.root, 'systematic-debugging'), null, 'a copy that cannot be used is only replaced');
    equal(rowMode(view.root, 'ponytail')?.value, 'off');
    ok(view.root.querySelector(card('ponytail'))?.textContent?.includes(t('error.tools.update')));
    await pickRowMode(view.root, 'ponytail', 'auto');
    deepEqual(view.calls.enabled, [true]);
    await tap(view.root.querySelector<HTMLButtonElement>(card('ponytail'))!);
    equal(mode(view.root), 'auto'); ok(!view.root.querySelector<HTMLFieldSetElement>('.skill-modes')!.disabled);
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
    equal(getComputedStyle(view.root.querySelector('.catalog-row .catalog-icon')!).visibility, 'hidden', 'the tick takes the picture\'s place, with nothing of it left under the box');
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
    search(view.root, ''); await tick(); equal(view.root.querySelector('[data-catalog-waiting]'), null, 'nothing waits when the Catalog opens');
    search(view.root, 'words that match nothing'); await tick();
    view.store[1].status = 'error.tools.update';
    await checkUpdates(view.root);
    equal(view.root.querySelector('[data-catalog-looked]')?.textContent?.trim(), t('catalog.updatesFound', { n: 1 }), 'the count comes from the new read');
    equal(view.root.querySelector('[data-catalog-filter=needs] span')?.textContent, '1');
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
    ok(view.root.querySelector('[data-catalog-none]')?.textContent?.includes(t('catalog.none.needs')));
  } finally { view.close(); }
});

check('catalog updates: with nothing moved the check says so and offers no update', async () => {
  const rows = sample();
  const view = await panel({ rows });
  api.updateCheck = async () => { throw 'error.update.check'; };
  try {
    await checkUpdates(view.root);
    equal(view.root.querySelector('[data-catalog-looked]')?.textContent?.trim(), t('catalog.upToDate'), 'a failed app check does not hide the catalog answer');
    equal(view.root.querySelector('[data-catalog-update-all]'), null);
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
    equal(mode(view.root), 'off');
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
    equal(document.activeElement, view.root.querySelector('.catalog-page h1'));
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
    await tap(button(view.root, 'catalog.replace')); await goBack(view.root);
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
    await outside(view.root);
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
    await outside(view.root);
    ok(view.root.querySelector('[data-inventory-source=catalog]')?.textContent?.includes(t('error.tools.reinstall')));
    ok(!view.root.querySelector('[data-inventory-source=user]')?.textContent?.includes(t('error.tools.reinstall')));
    await forProject(view.root, project.id);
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
    await removeHere(view.root);
    view.publish(); await tick();
    ok(view.root.querySelector('[role=status]')?.textContent?.includes(t('catalog.removed', { name: catalogName('ponytail') })));
    await tap(button(view.root, 'catalog.undo'));
    equal(view.store[1].installed, true); equal(view.store[1].enabled, false);
    equal(mode(view.root), 'off');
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
    const off = view.root.querySelector<HTMLInputElement>('.skill-modes input[value=off]')!;
    off.focus(); await tap(off);
    equal(view.store[0].enabled, false); equal(mode(view.root), 'off');
    publish(previous); await tick();
    equal(view.root.querySelector('.skill-modes input[value=off]'), off, 'the native input survives');
    equal(document.activeElement, off, 'and the keyboard stays on it');
    equal(mode(view.root), 'off', 'the late pre-action snapshot cannot undo a saved choice');
    equal(view.store[0].enabled, false);
  } finally { view.close(); }
});

check('catalog: search covers translated descriptions and jobs without case', async () => {
  const view = await panel();
  try {
    equal(cards(view.root).length, 3);
    for (const query of [t('tools.systematic-debugging').toUpperCase(), t('catalog.job.debugging').toUpperCase(), 'FIXTURE/DEBUGGING']) {
      search(view.root, query); equal(cards(view.root).length, 1); equal(cards(view.root)[0].dataset.catalogCard, 'systematic-debugging');
    }
    search(view.root, ''); await place(view.root, 'installed'); deepEqual(cards(view.root).map((card) => card.dataset.catalogCard), ['ponytail'], 'their own shelf has only what is installed');
    equal(view.root.querySelector('[data-catalog-view=installed]')?.getAttribute('aria-pressed'), 'true');
    equal(view.calls.list, 1, 'browsing does not reread the store');
  } finally { view.close(); }
});

check('catalog: the subjects hold the full curated list without duplicates, and a search reaches all of it in five languages', async () => {
  const rows: ToolRow[] = [...catalog.skills, ...catalog.servers].map((item, index) => ({
    ...item, tier: 'tier' in item ? item.tier as ToolRow['tier'] : 'more',
    server: 'server' in item, installed: index < 49, home: `https://github.com/${item.repo}`,
  }));
  const offered = rows.filter((row) => row.tier !== 'retired');
  const newcomer = await panel({ front: true, rows: rows.map((row) => ({ ...row, installed: false })) });
  try {
    equal(cards(newcomer.root).length, 0, 'the first screen stays short: subjects, no item');
  } finally { newcomer.close(); }
  const view = await panel({ rows, front: true });
  try {
    ok(rows.length > 100, 'exercise the shipped catalog rather than a short synthetic list');
    const seen: string[] = [];
    for (const id of [...view.root.querySelectorAll<HTMLElement>('.catalog-subjects [data-catalog-view]')].map((subject) => subject.dataset.catalogView!)) {
      const subject = view.root.querySelector<HTMLElement>(`.catalog-subjects [data-catalog-view="${id}"]`)!;
      const n = Number(subject.querySelector('small')!.textContent), pages = Math.ceil(n / 48);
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
      await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-up]')!);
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
    search(view.root, target.id); await tick(); await tap(cards(view.root)[0]);
    ok(view.root.textContent?.includes(t(`tools.${target.id}.needs` as Key)), 'prerequisites are readable before installation');
    await goBack(view.root);
    search(view.root, 'marketing-seo-audit'); await tick(); await tap(cards(view.root)[0]);
    ok(view.root.textContent?.includes(t('catalog.cliName', { name: 'seo-audit' })), 'details show the pinned name used by the AI tool');
    await goBack(view.root);
    search(view.root, '');
    await place(view.root, 'installed'); await tap(button(view.root, 'catalog.next'));
    equal(cards(view.root).length, 1);
    await tap(cards(view.root)[0]);
    await removeHere(view.root);
    if (view.root.querySelector('.catalog-page')) await goBack(view.root);
    equal(cards(view.root).length, 48, 'removing the last item on a page returns to the remaining page');
    equal(view.root.querySelector('.catalog-pages'), null);
    equal(view.calls.list, 1, 'filtering and paging keep the one local snapshot');
    equal(view.calls.inventory, 0, 'what lives outside the Catalog is read only when its line is opened');
  } finally { view.close(); }
});

check('catalog: return stays reachable after reading a small-window detail', async () => {
  const view = await panel({ vendors: [] });
  const describe = (element: Element | null) => element ? { tag: element.tagName, id: element.id.slice(0, 80), class: element.getAttribute('class')?.slice(0, 80), detail: !!element.closest('.catalog-page') } : null;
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
        const heading = view.root.querySelector<HTMLElement>('.catalog-page h1')!;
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
        const back = view.root.querySelector<HTMLButtonElement>('.catalog-return .btn')!;
        const bounds = back.getBoundingClientRect(), viewport = surface.getBoundingClientRect();
        ok(bounds.top >= viewport.top && bounds.bottom <= viewport.bottom, `${locale.code}: return stays inside the reading viewport`);
        ok(bounds.right <= viewport.right, `${locale.code}: the whole return label fits`);
        const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
        equal(hit?.closest('button'), back, `return is not covered: ${hit?.outerHTML.slice(0, 180)}`);
        await tap(back);
        equal(view.root.querySelector('.catalog-page'), null);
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
    ok(view.root.querySelector('.catalog-page'));
    ok(view.root.textContent?.includes(t('catalog.whenSkill')) && view.root.textContent?.includes(t('catalog.accessSkill')));
    ok(view.root.textContent?.includes('abc123') && view.root.textContent?.includes('MIT'));
    await tap([...view.root.querySelectorAll<HTMLButtonElement>('.catalog-facts button')].find((el) => el.textContent?.includes('fixture/debugging'))!);
    deepEqual(view.calls.links, ['https://github.com/fixture/debugging']);
    await tap(button(view.root, 'catalog.install')); equal(view.store[0].installed, true);
    const off = view.root.querySelector<HTMLInputElement>('.skill-modes input[value=off]')!;
    ok(off.labels?.length, 'each choice has a screen-reader name');
    off.focus(); await tap(off); equal(mode(view.root), 'off'); equal(document.activeElement, off);
    await pickMode(view.root, 'auto'); equal(mode(view.root), 'auto'); await pickMode(view.root, 'off'); equal(mode(view.root), 'off');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-remove]')!); await tap(button(view.root, 'catalog.cancel')); equal(view.calls.remove.length, 0);
    await removeHere(view.root);
    equal(view.store[0].installed, false); ok(view.root.textContent?.includes(t('catalog.removed', { name: catalogName('systematic-debugging') })));
    await tap(button(view.root, 'catalog.undo'));
    equal(view.store[0].installed, true); equal(view.store[0].enabled, false);
    equal(mode(view.root), 'off', 'undo restores the off choice');
    deepEqual(view.calls.install, ['systematic-debugging']); deepEqual(view.calls.enabled, [false, true, false]);
  } finally { view.close(); }
});

check('catalog: a failed removal of another item preserves the previous Undo item and its on choice', async () => {
  const rows = sample(); rows[0].installed = true; rows[0].enabled = true;
  const options: Options = { rows }, view = await panel(options);
  try {
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[0].id)!);
    await removeHere(view.root);
    await goBack(view.root);
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[1].id)!);
    options.failRemove = true;
    await removeHere(view.root);
    ok(view.root.querySelector('[role=alert]'));
    equal(view.store[1].installed, true); equal(view.store[1].enabled, false);
    ok(view.root.querySelector('[role=status]')?.textContent?.includes(t('catalog.removed', { name: catalogName(rows[0].id) })));
    await tap(button(view.root, 'catalog.undo'));
    await goBack(view.root);
    await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[0].id)!);
    equal(view.store[0].installed, true); equal(view.store[0].enabled, true);
    equal(mode(view.root), 'auto', 'the screen and restored store agree');
    equal(view.root.querySelector('[role=status]'), null, 'Undo clears only its own removal');
  } finally { view.close(); }
});

check('catalog: Retry after a failed Undo refreshes the restored on/off state and clears the removal notice', async () => {
  for (const enabled of [true, false]) {
    const rows = sample(); rows[0].installed = true; rows[0].enabled = enabled;
    const options: Options = { rows, failRestore: true }, view = await panel(options);
    try {
      await tap(cards(view.root).find((card) => card.dataset.catalogCard === rows[0].id)!);
      await removeHere(view.root);
      await tap(button(view.root, 'catalog.undo'));
      ok(view.root.querySelector('[role=alert]'));
      ok(view.root.querySelector('[role=status]'), 'a failed Undo keeps its recovery action');
      equal(mode(view.root), undefined, 'the failed acknowledgement has not changed the screen');
      options.failRestore = false; await tap(button(view.root, 'catalog.retry'));
      equal(view.root.querySelector('[role=alert], [role=status]'), null);
      equal(mode(view.root), enabled ? 'auto' : 'off');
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
    await tap(card); equal(document.activeElement, view.root.querySelector('.catalog-page h1'));
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-remove]')!); keyboard('Escape'); await tick();
    ok(view.root.querySelector('.catalog-page')); equal(view.root.textContent?.includes(t('catalog.confirmRemove', { name: catalogName('ponytail') })), false);
    keyboard('Escape'); await tick();
    equal(view.root.querySelector('.catalog-page'), null);
    equal(document.activeElement, view.root.querySelector('[data-catalog-card=ponytail]'));
  } finally { view.close(); }
});

check('catalog: first-run, empty, no matches and missing Node are actionable without an AI', async () => {
  const view = await panel({ rows: [], vendors: [], inventory: [{ vendor: 'claude', rows: [], issues: [] }] });
  try {
    ok(view.root.textContent?.includes(t('catalog.noAi')));
    await outside(view.root); ok(view.root.textContent?.includes(t('catalog.emptyInstalled')));
    ok(view.root.textContent?.includes(t('catalog.noneFound', { names: 'Claude' })));
    search(view.root, 'nothing-here'); await tick(); ok(view.root.textContent?.includes(t('catalog.noMatchMine', { words: 'nothing-here' })));
    await place(view.root, 'kits'); search(view.root, 'nothing-here'); await tick(); ok(view.root.querySelector('[data-catalog-create-from]'), 'no result offers to write a skill for it');
  } finally { view.close(); }
  const opened = await panel({ vendors: [] });
  try {
    byId(opened.root, 'ponytail').click(); await tick();
    const line = opened.root.querySelector('.catalog-no-ai')!.getBoundingClientRect(), bar = opened.root.querySelector('.catalog-return')!.getBoundingClientRect();
    ok(line.height > 0 && line.bottom <= bar.top, `the back bar (${bar.top}) covers the line about connecting an AI (${line.bottom})`);
  } finally { opened.close(); }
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
    await pickMode(view.root, 'off'); equal(mode(view.root), 'auto', 'a choice that was not saved is not shown as made'); equal(view.store[0].enabled, true);
    options.failToggle = false; await tap(button(view.root, 'catalog.retry')); equal(mode(view.root), 'off');
  } finally { view.close(); }
});

check('catalog: installed source inventory is read-only for personal and project items and a failed read has retry', async () => {
  const options: Options = { inventory: sources, failInventory: true }, view = await panel(options);
  try {
    equal(view.calls.inventory, 0, 'the inventory starts unmounted');
    await outside(view.root); ok(view.root.querySelector('[data-catalog-inventory] [role=alert]'));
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
    await forProject(view.root, project.id);
    ok(view.calls.inventory >= 3);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-inventory-source=catalog] button')!);
    equal(view.root.querySelector('.catalog-page h1')?.textContent, catalogName('ponytail'));
  } finally { view.close(); }
});

check('catalog: German reduced-motion cards fit 720px, never travel on hover, paginate at 48 and leave no hidden DOM or reads', async () => {
  const rows = Array.from({ length: 55 }, (_, i) => ({ ...sample()[0], id: `fixture-${i}-${'long-name'.repeat(6)}` }));
  const view = await panel({ rows });
  try {
    useLanguage('de'); equal(cards(view.root).length, 48);
    const outer = view.root.getBoundingClientRect();
    for (const item of view.root.querySelectorAll<HTMLElement>('.catalog-search, .catalog-row, .catalog-tab, .catalog-act')) {
      const box = item.getBoundingClientRect(); ok(box.left >= outer.left - 1 && box.right <= outer.right + 1, `${item.className} stays inside 720px`);
    }
    equal(getComputedStyle(cards(view.root)[0]).transform, 'none');
    equal(getComputedStyle(cards(view.root)[0]).transitionDuration, '0s');
    equal(getComputedStyle(cards(view.root)[0].parentElement!).transitionDuration, '0s');
    let hoverRules = 0;
    const inspect = (rules: CSSRuleList) => { for (const rule of rules) {
      if (rule instanceof CSSStyleRule && /\.catalog-(?:card|row|name)[^,]*:hover|:hover[^,]*\.catalog-/.test(rule.selectorText)) { hoverRules++; ok(!rule.style.transform || rule.style.transform === 'none', 'hover does not translate or scale a card'); }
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
    await outside(view.root); equal(view.root.querySelectorAll('[data-inventory-source]').length, 48);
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

check('catalog: Installed search includes external skills, plugin records and reported servers', async () => {
  const external: ToolInventoryList[] = [{ vendor: 'claude', issues: [], rows: [
    { name: 'project-skill', kind: 'skill', source: 'project', location: 'C:/work/.claude/skills/project-skill' },
    { name: 'project-plugin', kind: 'plugin', source: 'project', location: 'pluginRecord' },
  ] }];
  const view = await panel({ rows: [], inventory: external });
  api.mcpServers = async () => [{ vendor: 'claude', rows: [{ name: 'project-reader', source: 'project', status: 'connected' }] }];
  try {
    await outside(view.root);
    search(view.root, 'PROJECT-SKILL'); await tick();
    equal(view.root.querySelectorAll('[data-inventory-source]').length, 1);
    search(view.root, t('catalog.pluginRecord')); await tick();
    equal(view.root.querySelectorAll('[data-inventory-source]').length, 1);
    ok(view.root.querySelector('[data-inventory-source]')?.textContent?.includes('project-plugin'));
    equal(view.root.querySelector('.catalog-location')?.textContent, t('catalog.pluginRecord'));
    await forProject(view.root, project.id);
    search(view.root, 'project-reader'); await tick();
    ok(view.root.querySelector('[data-mcp-row=project-reader]'));
    search(view.root, 'no-external-match'); await tick();
    equal(view.root.querySelectorAll('[data-inventory-source], [data-mcp-row]').length, 0);
    ok(view.root.textContent?.includes(t('catalog.noMatchMine', { words: 'no-external-match' })));
  } finally { view.close(); }
});

check('catalog: what is outside Faber is listed, comes in by one click, and asks for what only the person can write', async () => {
  const view = await panel({ rows: [] });
  const row = (name: string, more: Partial<OutsideTool> = {}): OutsideTool => ({ id: `skill::${name}`, kind: 'skill', name, vendors: ['claude'], programs: false, needs: [], ...more });
  let list = [row('writer', { note: 'Use when writing', programs: true }), row('maps', { id: 'server::maps', kind: 'server', vendors: ['codex'], needs: ['MAPS_TOKEN'] }), row('search', { id: 'server::search', kind: 'server', here: 'own-search' }), row('Stop', { id: 'hooks::claude', kind: 'hooks', programs: true })];
  const asked: string[] = [];
  const saved: unknown[] = [];
  api.outsideTools = async () => structuredClone(list);
  api.ownMcpServers = async () => [];
  api.saveOwnMcpServer = async (server, edit) => void saved.push([server, edit]);
  api.outsideBring = async (id) => {
    asked.push(id);
    if (id === 'server::maps') return { form: { name: 'maps', revision: '', command: 'node', args: ['maps.js'], env: { MAPS_TOKEN: '' } } };
    list = list.map((one) => (one.id === id ? { ...one, here: 'my-writer' } : one));
    return { skill: 'my-writer' };
  };
  try {
    await place(view.root, 'installed'); search(view.root, '');
    view.root.querySelector<HTMLDetailsElement>('[data-catalog-away]')!.open = true; await tick(); await tick();
    const at = (id: string) => view.root.querySelector<HTMLElement>(`[data-outside-tool="${id}"]`)!;
    deepEqual(asked, [], 'looking brings nothing');
    ok(at('skill::writer').textContent!.includes(t('catalog.outside.programs')));
    ok(at('server::maps').textContent!.includes(t('catalog.outside.needs', { names: 'MAPS_TOKEN' })));
    ok(at('server::search').textContent!.includes(t('catalog.outside.here')) && !at('server::search').querySelector('[data-outside-bring]'));
    ok(at('hooks::claude').textContent!.includes(t('catalog.outside.stays')) && !at('hooks::claude').querySelector('button'));
    await tap(at('skill::writer').querySelector<HTMLElement>('[data-outside-bring]')!); await tick(); await tick();
    ok(at('skill::writer').textContent!.includes(t('catalog.outside.here')));
    equal(view.root.querySelector('[data-outside-said]')?.textContent, t('catalog.outside.brought', { name: 'writer' }));
    await tap(at('server::maps').querySelector<HTMLElement>('[data-outside-bring]')!); await tick(); await tick();
    const form = view.root.querySelector<HTMLFormElement>('[data-catalog-servers] form')!;
    ok(form, 'the form opens, filled but for the key');
    deepEqual([...form.querySelectorAll<HTMLInputElement>('input:not([type=radio]):not([type=checkbox]), textarea')].map((one) => one.value), ['maps', '', 'node', 'maps.js', 'MAPS_TOKEN=']);
    deepEqual([asked, saved], [['skill::writer', 'server::maps'], []]);
  } finally { view.close(); }
});

check('catalog: cards act in place and a selection installs, switches and removes several items at once', async () => {
  const view = await panel();
  const pick = (id: string) => view.root.querySelector<HTMLInputElement>(`[data-catalog-card="${id}"] ~ .catalog-pick`)!;
  const batch = (action: string) => view.root.querySelector<HTMLButtonElement>(`[data-batch="${action}"]`);
  try {
    const choice = rowMode(view.root, 'ponytail')!;
    equal(choice.value, 'off');
    choice.focus();
    await pickRowMode(view.root, 'ponytail', 'auto');
    equal(document.activeElement, rowMode(view.root, 'ponytail'), 'saving preserves focus');
    deepEqual(view.calls.enabled, [true]); equal(view.store[1].enabled, true, 'the row saves the same choice as the page');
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
  const first = await panel({ front: true });
  try {
    await place(first.root, 'installed'); await tap(first.root.querySelector<HTMLButtonElement>('[data-catalog-filter=off]')!);
    search(first.root, 'pony');
  } finally { first.close(); }
  const again = await panel({ keepView: true });
  try {
    equal(again.root.querySelector('[data-catalog-view=installed]')?.getAttribute('aria-pressed'), 'true', 'the place comes back');
    equal(again.root.querySelector('[data-catalog-filter=off]')?.getAttribute('aria-pressed'), 'true', 'the filter comes back');
    equal(again.root.querySelector<HTMLInputElement>('.catalog-search input')!.value, 'pony', 'the search comes back');
  } finally { again.close(); forgetCatalogView(); }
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
    ok(!view.root.querySelector('.catalog-notice[role=status]'), 'all restored receipts leave no Undo notice');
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
    equal(card.parentElement?.querySelector('[data-catalog-install]'), null, 'no one-press install');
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
    await removeHere(view.root);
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
const quick = (root: Element, id: string) => root.querySelector<HTMLButtonElement>(`[data-catalog-card="${id}"] ~ .catalog-act button`);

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
  const main = () => view.root.querySelector<HTMLButtonElement>('[data-catalog-get]')!;
  try {
    await tap(byId(view.root, 'faster-whisper'));
    await tap(button(view.root, 'catalog.install'));
    equal(main().textContent?.trim(), t('catalog.downloadingSize', { n: 5706 }), 'the size, not "Saving"');
    view.leave(); await view.enter();
    equal(main().textContent?.trim(), t('catalog.downloadingSize', { n: 5706 }), 'coming back finds it running');
    equal(main().disabled, true);
    await goBack(view.root);
    equal(quick(view.root, 'faster-whisper')?.textContent?.trim(), t('catalog.downloading'));
    equal(quick(view.root, 'faster-whisper')?.disabled, true);
    ok(view.root.querySelector('.catalog-notice[role=status]')?.textContent?.includes(t('catalog.keepsDownloading', { names: catalogName('faster-whisper') })), 'the list says what is on its way');
    // A long download is no reason to hold the rest of the Catalog.
    await tap(quick(view.root, 'ponytail')!);
    deepEqual(view.calls.install, ['faster-whisper', 'ponytail']);
    await slow.end('ponytail');
    await pickRowMode(view.root, 'ponytail', 'auto');
    deepEqual(view.calls.enabled, [true]);
    search(view.root, 'whisper'); await tick();
    const field = view.root.querySelector<HTMLInputElement>('input[type=search]')!; field.focus();
    await slow.end('faster-whisper');
    equal(document.activeElement, field, 'the end of a download takes no focus from someone typing');
    equal(quick(view.root, 'faster-whisper'), null);
    ok(view.root.querySelector('[data-catalog-card="faster-whisper"] ~ .catalog-act [role=switch]'), 'installed and on');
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
    await goBack(view.root);
    ok(alert()?.textContent?.includes(catalogName('ponytail')), 'nor does going back');
    await tap(byId(view.root, 'ponytail')); await goBack(view.root);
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
      const page = async (id: string) => { search(view.root, id); await tick(); await tap(byId(view.root, id)); const text = view.root.querySelector('.catalog-page')!.textContent!; await goBack(view.root); return text; };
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

check('catalog: their own shelf filters by what they wrote, what needs them and what is off, each with its count', async () => {
  const rows = [...sample(), { ...sample()[0], id: 'animate', job: 'design', installed: true, status: 'error.tools.reinstall', hasCopy: true },
    { ...sample()[0], id: 'my-shop', job: 'mine', installed: true, own: { name: 'Shop voice', copy: false, use: 'writing an ad', versions: [{ digest: 'a'.repeat(64), at: 1 }] } }] as ToolRow[];
  const view = await panel({ rows, front: true });
  const shown = () => cards(view.root).map((card) => card.dataset.catalogCard).sort();
  const filter = (id: string) => view.root.querySelector<HTMLButtonElement>(`[data-catalog-filter=${id}]`)!;
  try {
    await place(view.root, 'installed');
    deepEqual(['own', 'needs', 'off'].map((id) => filter(id).querySelector('span')?.textContent), ['1', '1', '1']);
    equal(view.root.querySelector<HTMLElement>('[data-subject]')?.dataset.subject, 'needs', 'what needs the person comes first');
    await tap(filter('own')); deepEqual(shown(), ['my-shop']);
    await tap(filter('needs')); deepEqual(shown(), ['animate']);
    await tap(filter('off')); deepEqual(shown(), ['ponytail']);
    await tap(filter('all')); equal(shown().length, 3);
  } finally { view.close(); }
});

check('catalog: its titles wear the same display style as every other page', async () => {
  const view = await panel();
  view.root.style.setProperty('--display-weight', '380'); view.root.style.setProperty('--display-stretch', '80%');
  const style = () => { const { fontWeight, fontStretch } = getComputedStyle(view.root.querySelector('h1')!); return `${fontWeight} ${fontStretch}`; };
  try {
    equal(style(), '380 80%');
    await tap(byId(view.root, 'ponytail')); equal(style(), '380 80%', 'an item page');
    await goBack(view.root); search(view.root, 'roblox'); await tick();
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-pipeline]')!); equal(style(), '380 80%', 'a ready-made request');
  } finally { view.close(); }
});

const shelf = () => [...sample(), { ...sample()[0], id: 'animate', job: 'design' }, { ...sample()[0], id: 'pricing', job: 'marketing', tier: 'retired' as const, installed: true }];
const kitsOf = { rows: shelf(), kits: [{ id: 'essential', items: ['systematic-debugging', 'ponytail'] }, { id: 'web', items: ['systematic-debugging', 'animate'] }] };
const kitCard = (root: Element, id: string) => root.querySelector<HTMLElement>(`[data-kit="${id}"]`)!;
/** The kit's folder chosen, so the panel beside the folders is its own. */
const chooseKit = (root: Element, id: string) => tap(kitCard(root, id).querySelector<HTMLButtonElement>('[data-catalog-kit]')!);
const kitButton = (root: Element, id: string, action: string) => root.querySelector<HTMLButtonElement>(`[data-kit-pane="${id}"] [data-kit-${action}]`);
/** Its own page: straight from the folder when the window has no room for the panel. */
const openKit = async (root: Element, id: string) => { await chooseKit(root, id); const page = root.querySelector<HTMLButtonElement>(`[data-kit-page="${id}"]`); if (page) await tap(page); };

check('catalog kits: the Catalog opens on them, and one button installs only what is missing', async () => {
  const view = await panel({ ...kitsOf, wide: true });
  try {
    equal(view.root.querySelector('[data-catalog-view=kits]')?.getAttribute('aria-pressed'), 'true');
    equal(cards(view.root).length, 0, 'the items wait in their subjects');
    deepEqual([...view.root.querySelectorAll<HTMLElement>('[data-kit]')].map((kit) => kit.dataset.kit), ['essential', 'web']);
    await tap(kitButton(view.root, 'essential', 'install')!); await tick();
    deepEqual(view.calls.install, ['systematic-debugging']);
    ok(kitCard(view.root, 'essential').hasAttribute('data-whole'));
    equal(kitButton(view.root, 'essential', 'install'), null);
    equal(view.root.querySelector<HTMLElement>('[data-kit-pane]')?.dataset.kitPane, 'essential', 'the panel stays on what was just installed');
    await chooseKit(view.root, 'web');
    ok(!kitCard(view.root, 'web').hasAttribute('data-whole') && kitButton(view.root, 'web', 'install'));
  } finally { view.close(); }
});

check('catalog kits: what the person unticks stays out, and nothing ticked is nothing to install', async () => {
  const view = await panel({ ...kitsOf, wide: true });
  const box = (id: string) => view.root.querySelector<HTMLInputElement>(`[data-kit-item="${id}"] input`)!;
  try {
    await chooseKit(view.root, 'web');
    ok(box('animate').checked && box('systematic-debugging').checked);
    await tap(box('systematic-debugging'));
    await tap(kitButton(view.root, 'web', 'install')!); await tick();
    deepEqual(view.calls.install, ['animate']);
    ok(kitButton(view.root, 'web', 'install')!.disabled, 'what is left is unticked');
    await tap(box('systematic-debugging')); ok(!kitButton(view.root, 'web', 'install')!.disabled);
    await tap(view.root.querySelector<HTMLButtonElement>('[data-kit-read=animate]')!); ok(view.root.querySelector('[data-catalog-detail=animate]'));
    await goBack(view.root); ok(view.root.querySelector('[data-kit-pane=web]'), 'back to the same kit');
  } finally { view.close(); }
});

check('catalog: the three places of Always fill, free up and never list a skill twice', async () => {
  const view = await panel({ rows: shelf().map((row) => ({ ...row, installed: true, enabled: true })), front: true });
  try {
    await place(view.root, 'installed');
    equal(view.root.querySelectorAll('[data-always-add]').length, 3);
    const add = view.root.querySelector<HTMLSelectElement>('[data-always-add]')!;
    add.value = 'animate'; add.dispatchEvent(new Event('change', { bubbles: true })); await tick(); await tick();
    ok(view.root.querySelector('[data-always-place=animate]')); equal(byId(view.root, 'animate'), undefined, 'it left the list below');
    equal(view.root.querySelectorAll('[data-always-add]').length, 2);
    equal(document.activeElement?.closest<HTMLElement>('[data-always-place]')?.dataset.alwaysPlace, 'animate', 'the keyboard follows it');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-always-place=animate] .iconbtn')!); await tick();
    ok(byId(view.root, 'animate')); equal(view.root.querySelectorAll('[data-always-add]').length, 3);
  } finally { view.close(); }
});

check('catalog kits: a kit does not repeat its own name on what comes in it', () => {
  for (const [name, kit, short] of [['Rede no Roblox', 'Roblox', 'Rede'], ['Roblox-Sicherheit', 'Roblox', 'Sicherheit'], ['Unity physics', 'Unity', 'Physics'], ['C++ in Unreal Engine', 'Unreal Engine', 'C++'], ['Testes do Godot sem janela', 'Godot', 'Testes do Godot sem janela'], ['Base do Blender', '3D com Blender', 'Base do Blender']] as const) equal(nameWithin(name, kit), short);
});

check('catalog kits: the places stay where they are when the lists come, so a click made meanwhile reaches its own', async () => {
  const view = await panel(kitsOf);
  try {
    view.leave();
    let come = () => {};
    const waits = new Promise<void>((done) => { come = done; }), list = api.toolsList;
    api.toolsList = async () => { await waits; return list(); };
    await view.enter();
    const left = () => view.root.querySelector('[data-catalog-view=installed]')!.getBoundingClientRect().left;
    const before = left();
    come(); await tick(); await tick();
    ok(view.root.querySelector('[data-kit]'), 'the kits came');
    equal(left(), before, 'their own shelf did not move');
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
    // A whole kit waits folded under what is done, and is removed from its page.
    await openKit(view.root, 'web');
    const remove = () => tap(view.root.querySelector<HTMLButtonElement>('[data-kit-detail=web] [data-kit-remove]')!);
    await remove();
    deepEqual(view.calls.remove, [], 'nothing leaves before the answer');
    ok(view.root.querySelector('.catalog-batch')?.textContent?.includes(t('catalog.kit.confirmRemove', { name: t('catalog.kit.web'), n: 1 })), 'the question names the kit');
    await tap(view.root.querySelector<HTMLButtonElement>('.catalog-batch-actions button')!);
    equal(view.root.querySelector('.catalog-batch'), null, 'Cancel leaves nothing picked');
    await remove();
    await tap([...view.root.querySelectorAll<HTMLButtonElement>('.catalog-batch button')].find((el) => el.classList.contains('danger'))!); await tick();
    deepEqual(view.calls.remove, ['animate']);
    if (view.root.querySelector('[data-kit-detail]')) await goBack(view.root);
    ok(kitCard(view.root, 'essential').hasAttribute('data-whole'));
  } finally { view.close(); }
});

check('catalog kits: an item opened from a kit goes back to the kit, and the kit to all of them', async () => {
  const view = await panel(kitsOf);
  try {
    await openKit(view.root, 'web');
    ok(view.root.querySelector('[data-kit-detail=web]'));
    await tap(byId(view.root, 'animate')); ok(view.root.querySelector('.catalog-page'));
    await goBack(view.root); ok(view.root.querySelector('[data-kit-detail=web]'), 'back to where it was opened');
    await goBack(view.root); equal(view.root.querySelectorAll('[data-kit]').length, 2);
  } finally { view.close(); }
});

check('catalog kits: Escape on a kit page answers its question before leaving the page', async () => {
  const view = await panel({ ...kitsOf, rows: shelf().map((row) => ({ ...row, installed: true, enabled: true })) });
  try {
    await openKit(view.root, 'web');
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
    await everything(view.root);
    equal(byId(view.root, 'pricing'), undefined);
    search(view.root, ''); await place(view.root, 'installed');
    ok(byId(view.root, 'pricing'), 'still there to use or remove');
    await place(view.root, 'kits');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-catalog-left] button')!);
    await tap([...view.root.querySelectorAll<HTMLButtonElement>('.catalog-batch button')].find((el) => el.classList.contains('danger'))!); await tick();
    deepEqual(view.calls.remove, ['pricing']);
    equal(view.root.querySelector('[data-catalog-left]'), null);
  } finally { view.close(); }
});
