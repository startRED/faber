import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import catalog from '../../src/projects/tools/tools.json';
import { api, type ToolRow, type Vendor } from '../../ui/api.ts';
import { Catalog, forgetCatalogView } from '../../ui/Catalog.tsx';
import { LANGUAGES, catalogName, lang, t, useLanguage } from '../../ui/i18n.ts';
import type { Key } from '../../ui/locales/en.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 25));
const tap = async (element: HTMLElement) => { element.click(); await tick(); };
const cards = (root: Element) => [...root.querySelectorAll<HTMLButtonElement>('[data-catalog-card]')];
function button(root: Element, key: Key) {
  const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === t(key));
  ok(found, `button ${key}`); return found;
}
const kind = async (root: Element, id: string) => { const choice = root.querySelector<HTMLSelectElement>('[data-catalog-kind]')!; choice.value = id; choice.dispatchEvent(new Event('change', { bubbles: true })); await tick(); };
const fixture = (): ToolRow => ({
  id: 'fixture-plugin', job: 'code', repo: 'fixture/plugin', home: 'https://github.com/fixture/plugin',
  license: 'MIT', version: 'fixture-pin', installed: false, server: false, requiresNode: true,
  nodeAvailable: true, claudePluginsAvailable: false,
  pluginParts: [
    { id: 'review', kind: 'skill' }, { id: 'inspect', kind: 'command' },
    { id: 'reviewer', kind: 'agent' }, { id: 'reader', kind: 'server' },
  ],
});
async function panel(row = fixture(), options: { plugin?: boolean; vendors?: Vendor[]; keepView?: boolean } = {}) {
  const before = { ...api }, language = lang();
  const skill = { ...row, id: 'fixture-skill', pluginParts: undefined, requiresNode: false };
  const rows = options.plugin === false ? [skill] : [row, skill];
  let removed: ToolRow | undefined;
  let failInstall = false;
  const calls: string[] = [];
  api.on = async () => () => {};
  api.toolsClearRemoved = async () => {};
  api.toolsList = async () => structuredClone(rows);
  api.toolsKits = async () => [];
  api.toolsInventory = async () => [{ vendor: 'claude', issues: [], rows: row.installed ? [{
    name: row.id, kind: 'plugin', source: 'catalog', location: row.home, catalogId: row.id, enabled: row.enabled,
  }] : [] }];
  api.toolsInstall = async (id) => {
    calls.push(`install:${id}`);
    if (failInstall) throw 'error.tools.install';
    Object.assign(row, { installed: true, enabled: true });
  };
  api.toolsSetEnabled = async (id, enabled) => { calls.push(`toggle:${id}:${enabled}`); row.enabled = enabled; };
  api.toolsRemove = async (id) => { calls.push(`remove:${id}`); removed = structuredClone(row); row.installed = false; };
  api.toolsRestore = async (id) => { calls.push(`restore:${id}`); Object.assign(row, removed); };
  api.mcpServers = async () => [];
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:720px;height:600px;overflow:auto';
  root.dataset.motion = 'reduced';
  document.body.append(root);
  if (!options.keepView) forgetCatalogView();
  const dispose = render(() => createComponent(Catalog, { projects: [{ id: 'fixture-project', name: 'Fixture project', path: 'C:/fixture/project' }], vendors: options.vendors ?? ['claude', 'codex'] }), root);
  await tick();
  return { root, row, calls, fail: (next: boolean) => { failInstall = next; }, close: () => { dispose(); root.remove(); Object.assign(api, before); useLanguage(language); } };
}

check('plugins: one catalog entry owns its parts, install, off, remove and Undo', async () => {
  const view = await panel();
  try {
    equal(cards(view.root).length, 2);
    await kind(view.root, 'skills');
    equal(cards(view.root).length, 1); equal(cards(view.root)[0].dataset.catalogCard, 'fixture-skill');
    await kind(view.root, 'plugins');
    equal(cards(view.root).length, 1); equal(cards(view.root)[0].dataset.catalogCard, view.row.id);
    equal(view.root.querySelector<HTMLSelectElement>('[data-catalog-kind]')?.value, 'plugins');
    await tap(cards(view.root)[0]);
    deepEqual([...view.root.querySelectorAll<HTMLElement>('[data-plugin-part]')].map((part) => part.dataset.pluginPart), ['review', 'inspect', 'reviewer', 'reader']);
    for (const key of ['catalog.accessSkill', 'catalog.accessCommand', 'catalog.accessAgent', 'catalog.accessPluginServer', 'catalog.pluginProjectsOnly', 'catalog.pluginCodexCommands', 'catalog.pluginClaudeUnavailable'] as const) ok(view.root.textContent?.includes(t(key)), key);
    await tap(button(view.root, 'catalog.install'));
    equal(view.row.installed, true);
    await tap(button(view.root, 'catalog.back'));
    await tap(button(view.root, 'catalog.installed'));
    equal(cards(view.root).length, 1);
    equal(view.root.querySelectorAll('[data-inventory-source=catalog]').length, 1, 'parts do not become extra installed rows');
    await tap(view.root.querySelector<HTMLButtonElement>('[data-inventory-source=catalog] button')!);
    const toggle = view.root.querySelector<HTMLInputElement>('[role=switch]')!;
    toggle.focus(); await tap(toggle);
    equal(view.row.enabled, false);
    equal(view.root.querySelector('[role=switch]'), toggle, 'the whole-plugin switch keeps its native input');
    equal(document.activeElement, toggle);
    await tap(button(view.root, 'catalog.remove'));
    await tap(button(view.root, 'catalog.remove'));
    equal(view.row.installed, false);
    await tap(button(view.root, 'catalog.undo'));
    equal(view.row.installed, true); equal(view.row.enabled, false);
    equal(view.root.querySelector<HTMLInputElement>('[role=switch]')?.checked, false);
    deepEqual(view.calls, ['install:fixture-plugin', 'toggle:fixture-plugin:false', 'remove:fixture-plugin', 'restore:fixture-plugin']);
  } finally { view.close(); }
});

check('plugins: bundled servers share one project picker and keep namespaced choices', async () => {
  const row = fixture(); row.installed = true; row.enabled = true;
  row.pluginParts!.push({ id: 'writer', kind: 'server' });
  const view = await panel(row);
  const chosen: [string, string, boolean][] = [];
  api.mcpServers = async () => [{ vendor: 'claude', rows: [
    { name: 'faber-fixture-plugin--reader', source: 'catalog', enabled: true, status: 'connected' },
    { name: 'faber-fixture-plugin--writer', source: 'catalog', enabled: true, status: 'connected' },
    { name: 'faber-another-server', source: 'catalog', enabled: true, status: 'connected' },
  ] }];
  api.setMcpServer = async (projectId, name, enabled) => { chosen.push([projectId, name, enabled]); };
  try {
    await kind(view.root, 'plugins'); await tap(cards(view.root)[0]);
    equal(view.root.querySelectorAll('#set-mcp-project-select').length, 1);
    equal(view.root.querySelectorAll('[data-mcp-row]').length, 2);
    equal(view.root.querySelector('[data-mcp-row=faber-another-server]'), null);
    await tap(view.root.querySelector<HTMLInputElement>('[data-mcp-row="faber-fixture-plugin--reader"] [role=switch]')!);
    deepEqual(chosen, [['fixture-project', 'faber-fixture-plugin--reader', false]]);
    await tap(view.root.querySelector<HTMLInputElement>('#catalog-enabled-switch')!);
    for (const toggle of view.root.querySelectorAll<HTMLInputElement>('[data-mcp-row] [role=switch]')) {
      equal(toggle.checked, false); equal(toggle.disabled, true);
    }
    equal(chosen.length, 1, 'global Off preserves the per-project server choices');
  } finally { view.close(); }
});

check('plugins: a bundled server needs Node and install failures retain Retry', async () => {
  const row = fixture(); row.nodeAvailable = false;
  const view = await panel(row);
  try {
    await kind(view.root, 'plugins');
    await tap(cards(view.root)[0]);
    equal(button(view.root, 'catalog.install').disabled, true);
    ok(view.root.textContent?.includes(t('catalog.pluginNodeHelp')));
  } finally { view.close(); }
  const retry = await panel();
  try {
    await kind(retry.root, 'plugins'); await tap(cards(retry.root)[0]);
    retry.fail(true); await tap(button(retry.root, 'catalog.install'));
    ok(retry.root.querySelector('[role=alert]'));
    equal(retry.row.installed, false);
    retry.fail(false); await tap(button(retry.root, 'catalog.retry'));
    equal(retry.row.installed, true);
  } finally { retry.close(); }
});

check('plugins: parts and delivery limits are localized in all five languages', async () => {
  const language = lang();
  try {
    for (const locale of LANGUAGES) {
      useLanguage(locale.code);
      const view = await panel();
      try {
        await kind(view.root, 'plugins'); await tap(cards(view.root)[0]);
        for (const kind of ['skill', 'command', 'agent', 'server'] as const) ok(view.root.textContent?.includes(t(`catalog.part.${kind}`)), `${locale.code}: ${kind}`);
        ok(view.root.textContent?.includes(t('catalog.pluginCodexCommands')));
        ok(view.root.textContent?.includes(t('catalog.pluginClaudeUnavailable')));
      } finally { view.close(); }
    }
  } finally { useLanguage(language); }
});

check('plugins: the Plugins filter appears only when the catalog lists a plugin', async () => {
  const none = await panel(fixture(), { plugin: false });
  try {
    deepEqual([...none.root.querySelectorAll<HTMLOptionElement>('[data-catalog-kind] option')].map((option) => option.value), ['all', 'skills', 'servers'], 'no kind that would list nothing');
  } finally { none.close(); }
  const some = await panel();
  try { ok(some.root.querySelector('[data-catalog-kind] option[value=plugins]')); await kind(some.root, 'plugins'); } finally { some.close(); }
  const again = await panel(fixture(), { keepView: true });
  try { equal(again.root.querySelector<HTMLSelectElement>('[data-catalog-kind]')?.value, 'plugins', 'the kind chosen before is the one the control shows'); } finally { again.close(); }
});

check('plugins: the Claude Code limit shows only for commands or subagents and only with Claude connected', async () => {
  const skills = fixture(); skills.pluginParts = [{ id: 'review', kind: 'skill' }];
  const view = await panel(skills);
  try {
    await kind(view.root, 'plugins'); await tap(cards(view.root)[0]);
    ok(!view.root.textContent?.includes(t('catalog.pluginClaudeUnavailable')), 'a skills-only plugin has nothing to lose');
  } finally { view.close(); }
  const codexOnly = await panel(fixture(), { vendors: ['codex'] });
  try {
    await kind(codexOnly.root, 'plugins'); await tap(cards(codexOnly.root)[0]);
    ok(!codexOnly.root.textContent?.includes(t('catalog.pluginClaudeUnavailable')), 'no Claude Code, no Claude Code limit');
    ok(codexOnly.root.textContent?.includes(t('catalog.pluginCodexCommands')));
  } finally { codexOnly.close(); }
  const unread = fixture(); unread.claudePluginsAvailable = undefined;
  const probing = await panel(unread);
  try {
    await kind(probing.root, 'plugins'); await tap(cards(probing.root)[0]);
    ok(!probing.root.textContent?.includes(t('catalog.pluginClaudeUnavailable')), 'a CLI not read yet says nothing');
  } finally { probing.close(); }
});

check('plugins: a part reaching the work log reads as its plugin name, then the part', () => {
  equal(catalogName('fixture-plugin--careful-reader'), `${catalogName('fixture-plugin')} · careful reader`);
  equal(catalogName('debug'), catalogName('debug'));
  ok(!catalogName('fixture-plugin--reader').includes('--'));
});

check('plugins: every shipped catalog plugin shows its own name, description, parts and access', async () => {
  const shipped = catalog.plugins ?? [];
  ok(shipped.length > 0, 'the catalog ships a plugin');
  for (const entry of shipped) {
    for (const locale of LANGUAGES) {
      ok(Object.hasOwn(locale.messages, `catalog.name.${entry.id}`), `${locale.code}: ${entry.id} has a hand-written name`);
      ok(Object.hasOwn(locale.messages, `tools.${entry.id}`), `${locale.code}: ${entry.id} has a hand-written description`);
    }
    const view = await panel({
      ...fixture(), id: entry.id, job: entry.job, repo: entry.repo, license: entry.license, version: entry.commit,
      home: `https://github.com/${entry.repo}/tree/${entry.commit}/${entry.path}`, requiresNode: false,
      pluginParts: entry.parts.map((part) => ({ id: part.id, kind: part.kind as 'skill' })),
    });
    try {
      await kind(view.root, 'plugins');
      const card = cards(view.root)[0];
      equal(card.dataset.catalogCard, entry.id);
      ok(card.textContent?.includes(catalogName(entry.id)), `${entry.id}: its hand-written name`);
      await tap(card);
      ok(view.root.textContent?.includes(t(`tools.${entry.id}` as Key)), `${entry.id}: its hand-written description`);
      deepEqual([...view.root.querySelectorAll<HTMLElement>('[data-plugin-part]')].map((part) => part.dataset.pluginPart), entry.parts.map((part) => part.id));
      if (entry.parts.some((part) => part.kind === 'skill')) ok(view.root.textContent?.includes(t('catalog.accessSkill')), `${entry.id}: what its skill may do`);
    } finally { view.close(); }
  }
});
