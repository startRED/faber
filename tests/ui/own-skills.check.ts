import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type SkillDraft, type SkillMode, type SkillProposal, type ToolRow } from '../../ui/api.ts';
import { Catalog, forgetCatalogView } from '../../ui/Catalog.tsx';
import { t } from '../../ui/i18n.ts';
import { forgetAsks, keepRequest, keepSkill, keptSkill, NEW } from '../../ui/skill-draft.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 25));
const digest = (n: number) => String(n).repeat(64);
const catalogRow = (id: string): ToolRow => ({ id, job: 'lean', license: 'MIT', repo: `fixture/${id}`, home: `https://github.com/fixture/${id}`, version: 'abc123', installed: true, enabled: true, mode: 'auto', server: false });
const mine = (id: string, name: string): ToolRow => ({ ...catalogRow(id), job: 'mine', repo: '', home: '', own: { name, copy: false, use: 'writing an ad', versions: [{ digest: digest(1), at: 1 }] } });

/** The Catalog over a small engine that keeps skills in memory. */
async function panel(options: { rows?: ToolRow[]; drafts?: SkillDraft[]; answer?: (ask: Parameters<typeof api.skillAsk>[0]) => Promise<SkillProposal | null> } = {}) {
  const before = { ...api }, store = structuredClone(options.rows ?? [catalogRow('ponytail')]);
  const texts = new Map(store.map((row) => [row.id, '# Rules\n\nBe short.\nSay why.\n'])), originals = new Map(texts);
  const calls = { save: [] as Parameters<typeof api.skillSave>[0][], mode: [] as [string, SkillMode | undefined, string | undefined][], ask: [] as Parameters<typeof api.skillAsk>[0][], other: [] as string[], used: [] as string[] };
  let fail: string | undefined, removed: ToolRow | undefined;
  api.on = async () => () => {}; api.toolsClearRemoved = async () => {}; api.toolsKits = async () => [];
  api.toolsList = async () => structuredClone(store);
  api.skillDrafts = async () => structuredClone(options.drafts ?? []);
  api.skillRemoved = async () => (removed && !store.some((row) => row.id === removed!.id && row.own) ? [{ id: removed.id, name: removed.own!.copy ? '' : removed.own!.name, at: 1 }] : []);
  api.skillDraftDrop = async (id) => { calls.other.push(`drop:${id}`); };
  api.skillRead = async (id, path = 'SKILL.md', version) => ({ files: [{ path: 'SKILL.md', size: 30 }, { path: 'examples.md', size: 9 }], path, text: path === 'SKILL.md' ? texts.get(id)! : 'examples', ...(path === 'SKILL.md' ? { use: store.find((row) => row.id === id)?.own?.use ?? 'coding', body: version === 'original' ? originals.get(id)! : texts.get(id)! } : {}) });
  api.skillSave = async (edit) => {
    calls.save.push(structuredClone(edit));
    if (fail) throw fail;
    const id = edit.id ?? 'my-shop', at = store.findIndex((row) => row.id === id), row = at < 0 ? mine(id, edit.name) : store[at]!;
    const versions = [{ digest: digest(calls.save.length + 1), at: 2 }, ...(row.own && at >= 0 ? row.own.versions : [])];
    const next = { ...row, own: { name: edit.name, copy: at >= 0 && !row.id.startsWith('my-'), use: edit.use, versions } };
    if (at < 0) store.push(next); else store[at] = next;
    texts.set(id, edit.body);
    return id;
  };
  api.skillMode = async (id, value, project) => { calls.mode.push([id, value, project]); if (fail) throw fail; const row = store.find((one) => one.id === id)!; if (project) row.modes = { ...row.modes, [project]: value! }; else Object.assign(row, { mode: value, enabled: value !== 'off' }); };
  api.skillRemove = async (id) => { calls.other.push(`remove:${id}`); const at = store.findIndex((row) => row.id === id); removed = structuredClone(store[at]); if (store[at]!.own!.copy) delete store[at]!.own; else store.splice(at, 1); };
  api.skillRestore = async (id, version) => { calls.other.push(`restore:${id}${version ? `@${version[0]}` : ''}`); if (removed) { const at = store.findIndex((row) => row.id === id); if (at < 0) store.push(removed); else store[at] = removed; } };
  api.skillKeep = async (id) => { calls.other.push(`keep:${id}`); delete store.find((row) => row.id === id)!.own!.original; };
  api.skillAsk = async (ask) => { calls.ask.push(structuredClone(ask)); return (options.answer ?? (async () => ({ name: ask.name, use: 'writing for the shop', body: '# Rules\n\nBe very short.\nSay why.\n', note: 'Shorter now.' })))(ask); };
  api.skillAskStop = async () => { calls.other.push('stop'); };
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:0;top:0;width:1100px;height:700px;display:flex;flex-direction:column';
  root.dataset.motion = 'reduced';
  document.body.append(root);
  forgetCatalogView(); forgetAsks(); keepRequest(''); for (const key of [NEW, ...store.map((row) => row.id)]) keepSkill(key, undefined);
  const mount = () => render(() => createComponent(Catalog, { projects: [{ id: 'shop', name: 'Shop', path: 'C:/shop' }, { id: 'game', name: 'Game', path: 'C:/game' }], vendors: ['claude'], onUse: (text) => { calls.used.push(text); } }), root);
  let dispose = mount();
  await tick();
  const one = <T extends HTMLElement>(selector: string) => { const found = root.querySelector<T>(selector); ok(found, selector); return found; };
  const tap = async (selector: string) => { one(selector).click(); await tick(); };
  return {
    root, calls, store, one, tap, texts,
    fail: (key?: string) => { fail = key; },
    write: (field: string, value: string) => { const box = one<HTMLInputElement>(`[data-skill-field=${field}]`); box.value = value; box.dispatchEvent(new Event('input', { bubbles: true })); },
    pick: async (selector: string, value: string) => { const box = one<HTMLSelectElement>(selector); box.value = value; box.dispatchEvent(new Event('change', { bubbles: true })); await tick(); },
    open: async (id: string) => { await tap('[data-catalog-view=installed]'); await tap(`[data-catalog-card="${id}"]`); },
    again: async () => { dispose(); dispose = mount(); await tick(); },
    close: () => { dispose(); root.remove(); Object.assign(api, before); forgetAsks(); keepRequest(''); keepSkill(NEW, undefined); for (const row of store) keepSkill(row.id, undefined); forgetCatalogView(); },
  };
}

check('own skills: writing one by hand says what is missing, keeps the words on the way out and saves', async () => {
  const view = await panel();
  try {
    await view.tap('[data-catalog-create]'); await view.tap('[data-skill-way=edit]');
    ok(view.one<HTMLButtonElement>('[data-skill-save]').disabled, 'nothing to save yet');
    view.write('use', 'writing\nan ad'); await tick();
    await view.tap('[data-skill-save]');
    equal(document.activeElement, view.one('[data-skill-field=name]'), 'the keyboard goes to what is missing');
    ok(view.root.textContent?.includes(t('error.tools.own.name'))); deepEqual(view.calls.save, []);
    view.write('use', `${'a'.repeat(120)} late`); await tick();
    equal(view.one('[data-skill-seen]').textContent, `${'a'.repeat(120)}…`, 'what the AI has in view, without what comes too late');
    view.write('use', 'writing\nan ad'); await tick(); equal(view.root.querySelector('[data-skill-seen]'), null);
    view.write('name', 'Shop voice'); view.write('body', '# Ads'); await tick();
    await view.tap('.catalog-return .btn');
    ok(view.one('[data-skill-started]').textContent?.includes('Shop voice'), 'the page before says one was begun');
    await view.again();
    await view.tap('[data-skill-started] .btn.secondary');
    equal(view.one<HTMLTextAreaElement>('[data-skill-field=body]').value, '# Ads', 'the words are still there');
    view.one('[data-skill-field=body]').dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })); await tick();
    deepEqual(view.calls.save, [{ base: null, name: 'Shop voice', use: 'writing an ad', body: '# Ads' }], 'Ctrl S saves, and a line break in "when" is a space');
    ok(view.root.querySelector('[data-catalog-detail=my-shop]') && view.root.querySelector('[data-skill-saved]'), 'its page opens and says it is saved');
    equal(keptSkill(NEW), undefined, 'nothing is left waiting');
    await view.tap('[data-catalog-use]'); deepEqual(view.calls.used, ['@my-shop ']);
  } finally { view.close(); }
});

check('own skills: customizing a catalog one saves the person\'s version, and an earlier one can be put back', async () => {
  const view = await panel();
  try {
    await view.open('ponytail'); await view.tap('[data-skill-edit]');
    equal(view.root.querySelector('[data-skill-field=name]'), null, 'a catalog skill keeps its name');
    await view.tap('[data-skill-original-open]'); view.write('body', '# Rules\n\nBe kind.\nSay why.\n'); await tick();
    await view.tap('.skill-field.grow button[aria-pressed]:last-of-type');
    deepEqual([...view.root.querySelectorAll('[data-line=add]')].map((line) => line.textContent?.includes('Be kind.')), [true], 'what changed shows against the original');
    await view.tap('[data-skill-chip="examples.md"]'); view.write('file', 'better'); await tick();
    await view.tap('[data-skill-save]');
    deepEqual(view.calls.save, [{ id: 'ponytail', base: null, name: view.calls.save[0]!.name, use: 'coding', body: '# Rules\n\nBe kind.\nSay why.\n', files: { 'examples.md': 'better' } }]);
    await view.tap('[data-skill-edit]'); view.write('body', 'Third'); await tick(); await view.tap('[data-skill-save]');
    equal(view.calls.save[1]!.base, digest(2), 'the next save names the version it was opened at');
    equal(view.root.querySelectorAll('[data-skill-version]').length, 1);
    await view.tap('[data-skill-version] .link'); await view.tap('.catalog-strip .btn');
    deepEqual(view.calls.other, ['restore:ponytail@2']);
  } finally { view.close(); }
});

check('own skills: over a catalog one the person writes their lines first, with the original folded and whole under them', async () => {
  const view = await panel();
  try {
    const original = view.texts.get('ponytail')!;
    await view.open('ponytail'); await view.tap('[data-skill-edit]');
    equal(view.root.querySelector('[data-skill-field=body]'), null, 'the original is folded'); equal(view.root.querySelector('[data-skill-field=use]'), null, 'and so is when to use it');
    view.write('mine', 'Cream background.\n\n'); await tick();
    equal(view.one<HTMLTextAreaElement>('[data-skill-field=mine]').value, 'Cream background.\n\n', 'what is typed stays as typed');
    await view.tap('[data-skill-save]');
    equal(view.calls.save[0]!.body, `Cream background.\n\n\n\n${original}`, 'saved above the original, which loses nothing'); equal(view.calls.save[0]!.use, 'coding');
    await view.tap('[data-skill-edit]'); view.write('mine', ''); await tick();
    await view.tap('[data-skill-original-open]'); equal(view.one<HTMLTextAreaElement>('[data-skill-field=body]').value, original);
    await view.tap('[data-skill-use-open]'); equal(view.one<HTMLTextAreaElement>('[data-skill-field=use]').value, 'coding');
  } finally { view.close(); }
});

check('own skills: a save that meets another version keeps the words and offers the saved one', async () => {
  const view = await panel();
  try {
    await view.open('ponytail'); await view.tap('[data-skill-edit]');
    await view.tap('[data-skill-original-open]'); view.write('body', 'Mine'); await tick(); view.fail('error.tools.own.changed'); await view.tap('[data-skill-save]');
    ok(view.one('.skill-editor [role=alert]').textContent?.includes(t('error.tools.own.changed')));
    equal(view.one<HTMLTextAreaElement>('[data-skill-field=body]').value, 'Mine', 'nothing typed is lost');
    equal(keptSkill('ponytail')?.body, 'Mine');
    await view.tap('.skill-editor [role=alert] .btn');
    equal(keptSkill('ponytail'), undefined); ok(view.root.querySelector('[data-catalog-detail=ponytail]'));
  } finally { view.close(); }
});

check('own skills: what an AI proposes is read first, and enters only when the person takes it', async () => {
  const view = await panel();
  try {
    await view.open('ponytail'); await view.tap('[data-skill-edit]');
    await view.tap('.skill-ideas button');
    equal(view.calls.ask[0]!.request, t('skill.idea.shorter')); equal(view.calls.ask[0]!.id, 'ponytail');
    ok(view.one('[data-skill-offer]').textContent?.includes('Be very short.'), 'the change is shown');
    ok(view.one('[data-skill-ask]').textContent?.includes('Shorter now.'), 'with what the AI says it did');
    deepEqual(view.calls.save, [], 'an answer saves nothing');
    await view.tap('[data-skill-refuse]'); await view.tap('[data-skill-original-open]');
    equal(view.one<HTMLTextAreaElement>('[data-skill-field=body]').value, view.texts.get('ponytail')!, 'refused, the text is as it was');
    await view.tap('.skill-ideas button'); await view.tap('[data-skill-take]');
    ok(view.one<HTMLTextAreaElement>('[data-skill-field=body]').value.includes('Be very short.'));
    deepEqual(view.calls.save, [], 'taking it is not saving it');
    await view.tap('[data-skill-save]'); equal(view.calls.save.length, 1);
  } finally { view.close(); }
});

check('own skills: a request goes on with the page closed, can be stopped, and says why it failed', async () => {
  let answer!: (made: SkillProposal | null) => void, refuse!: (why: unknown) => void;
  const view = await panel({ answer: () => new Promise((resolve, reject) => { answer = resolve; refuse = reject; }) });
  try {
    await view.tap('[data-catalog-create]');
    const box = view.one<HTMLTextAreaElement>('.skill-tell textarea');
    box.value = 'Ads with short lines'; box.dispatchEvent(new Event('input', { bubbles: true })); await tick();
    await view.tap('[data-skill-write]');
    ok(view.root.textContent?.includes(t('skill.create.working')));
    await view.tap('.catalog-return .btn');
    answer({ name: 'Shop ads', use: 'writing an ad', body: '# Ads', note: 'Written.' }); await tick();
    ok(view.root.querySelector('[data-skill-ready]'), 'it says a draft is ready');
    await view.tap('[data-skill-ready] .btn');
    equal(view.one<HTMLInputElement>('[data-skill-field=name]').value, 'Shop ads');
    deepEqual(view.calls.save, [], 'a draft is the person\'s to save');
    const request = view.one<HTMLTextAreaElement>('[data-skill-ask] textarea');
    request.value = 'Add prices'; request.dispatchEvent(new Event('input', { bubbles: true })); await tick();
    await view.tap('[data-skill-propose]'); await view.tap('[data-skill-ask-stop]');
    deepEqual(view.calls.other, ['stop']); equal(view.root.querySelector('[data-skill-offer]'), null);
    await view.tap('.skill-ideas button'); refuse('error.tools.own.noModel'); await tick();
    ok(view.one('[data-skill-ask] [role=alert]').textContent?.includes(t('error.tools.own.noModel')));
    equal(view.one<HTMLInputElement>('[data-skill-field=name]').value, 'Shop ads', 'a failure changes nothing');
  } finally { view.close(); }
});

check('own skills: what an agent left waits under what needs the person, and is dropped or taken by them', async () => {
  const draft = (id: string): SkillDraft => ({ id, name: 'Shop ads', use: 'writing an ad', body: '# Ads', note: 'From your notes.', conversation: 'c1', at: 1 } as SkillDraft);
  const view = await panel({ drafts: [draft('d1'), draft('d2')] });
  try {
    ok(view.one('[data-catalog-waiting]').textContent?.includes('2'), 'the first screen says so');
    await view.tap('[data-catalog-waiting] .btn');
    equal(view.one('[data-catalog-filter=needs]').getAttribute('aria-pressed'), 'true');
    await view.tap('[data-skill-draft=d1] .btn.ghost');
    deepEqual(view.calls.other, ['drop:d1']); equal(view.root.querySelector('[data-skill-draft=d1]'), null);
    await view.tap('[data-skill-draft=d2] .catalog-card');
    equal(view.one('h1').textContent, 'Shop ads', 'a new skill opens under its name');
    equal(view.one('[data-skill-offer] .skill-text h1').textContent, 'Ads', 'and is read as text, not as changes');
    await view.tap('[data-skill-take]'); await view.tap('[data-skill-save]');
    equal(view.calls.save[0]!.name, 'Shop ads'); deepEqual(view.calls.other, ['drop:d1', 'drop:d2'], 'a saved draft waits no more');
  } finally { view.close(); }
});

check('own skills: a changed original is compared, and the person keeps theirs or goes back to it with Undo', async () => {
  const row = catalogRow('ponytail'); row.own = { name: 'Ponytail', copy: true, use: 'coding', versions: [{ digest: digest(1), at: 1 }], original: 'changed' };
  const view = await panel({ rows: [row] });
  try {
    view.texts.set('ponytail', '# Mine\n');
    await view.tap('[data-catalog-view=installed]');
    await view.tap('[data-catalog-compare]');
    const side = (n: number) => [...view.root.querySelectorAll(`.skill-facing tbody td:nth-child(${n})[data-side=differs]`)].map((el) => el.textContent).join(' ');
    ok(side(1).includes('Mine') && !side(1).includes('Be short.'), 'theirs is at the left'); ok(side(2).includes('Be short.'), 'the original at the right');
    equal(view.one('[data-skill-places]').textContent, t('skill.compare.place'));
    for (const more of view.root.querySelectorAll<HTMLButtonElement>('[data-compare-whole]')) { more.click(); await tick(); }
    equal(view.root.querySelector('[data-compare-whole]'), null, 'every line can be read');
    await view.tap('[data-compare-keep]');
    deepEqual(view.calls.other, ['keep:ponytail']); equal(view.root.querySelector('[data-catalog-compare]'), null);
    await view.tap('[data-catalog-card=ponytail]'); await view.tap('[data-skill-compare-open]');
    await view.tap('[data-compare-keep]'); ok(view.root.querySelector('[data-skill-original]'), 'with nothing new to answer, keeping theirs only goes back');
    await view.tap('[data-skill-original]');
    deepEqual(view.calls.other, ['keep:ponytail', 'remove:ponytail']);
    const undo = [...view.root.querySelectorAll<HTMLButtonElement>('.catalog-notice .btn')].find((el) => el.textContent === t('catalog.undo'))!;
    equal(document.activeElement, undo); undo.click(); await tick();
    ok(view.store[0]!.own, 'Undo brings their version back');
  } finally { view.close(); }
});

check('own skills: the choice of how the AI uses one is for every project or for one, and a full "always" says so', async () => {
  const view = await panel({ rows: [catalogRow('ponytail'), mine('my-shop', 'Shop voice')] });
  const select = '[data-catalog-card=ponytail] ~ .catalog-act select';
  try {
    await view.tap('[data-catalog-view=installed]');
    await view.pick(select, 'always'); deepEqual(view.calls.mode.pop(), ['ponytail', 'always', undefined]);
    await view.pick('[data-catalog-scope]', 'shop');
    ok(view.one('[data-catalog-scope-note]').textContent?.includes('Shop'), 'it says the change is for that project');
    ok(view.root.querySelector('[data-always-place=ponytail]'), 'the project follows the choice for all');
    await view.tap('[data-always-place=ponytail] .iconbtn'); deepEqual(view.calls.mode.pop(), ['ponytail', 'auto', 'shop'], 'taken out in this project only');
    await view.pick(select, 'off'); deepEqual(view.calls.mode.pop(), ['ponytail', 'off', 'shop']);
    ok(view.one('[data-catalog-filter=off]').textContent?.includes('1'));
    await view.tap('[data-catalog-card=ponytail]');
    equal(view.one<HTMLInputElement>('.skill-modes input:checked').value, 'always', 'its page has the choice for all');
    equal(view.one<HTMLSelectElement>('[data-mode-project=shop] select').value, 'off', 'and the project that differs');
    await view.pick('[data-mode-add]', 'game'); deepEqual(view.calls.mode.pop(), ['ponytail', 'always', 'game']);
    await view.tap('[data-mode-project=game] .iconbtn'); deepEqual(view.calls.mode.pop(), ['ponytail', undefined, 'game']);
    await view.tap('.catalog-return .btn'); await view.pick('[data-catalog-scope]', '');
    view.fail('error.tools.own.always'); await view.pick('[data-catalog-card=my-shop] ~ .catalog-act select', 'always');
    equal(view.one<HTMLSelectElement>('[data-catalog-card=my-shop] ~ .catalog-act select').value, 'auto', 'the row shows what is true');
    const alert = view.one('.catalog-notice[role=alert]');
    ok(alert.textContent?.includes(t('error.tools.own.always'))); equal(alert.querySelector('button'), null, 'trying the same again would not help');
  } finally { view.close(); }
});

check('own skills: what the AI reads is shown file by file, also as its exact text', async () => {
  const view = await panel();
  try {
    await view.open('ponytail'); await view.tap('[data-sheet=read]');
    equal(view.one('.skill-text h1, .skill-text h2').textContent, 'Rules');
    await view.tap('.skill-sheet header button:last-of-type');
    ok(view.one('.skill-text pre').textContent?.includes('# Rules'));
    await view.tap('[data-skill-file="examples.md"]'); ok(view.one('.skill-text').textContent?.includes('examples'));
  } finally { view.close(); }
});

check('own skills: a deleted one can come back after its Undo is gone', async () => {
  const view = await panel({ rows: [mine('my-shop', 'Shop ads')] });
  try {
    await view.open('my-shop'); await view.tap('[data-skill-edit]'); view.write('body', 'Half an idea'); await tick();
    await view.tap('.catalog-return .btn'); await view.tap('[data-skill-remove]'); await tick();
    await view.again();
    await view.tap('[data-catalog-view=installed]'); await view.tap('[data-catalog-filter=own]');
    equal(view.root.querySelector('[data-catalog-card="my-shop"]'), null);
    const search = view.one<HTMLInputElement>('.catalog-search input');
    const look = async (words: string) => { search.value = words; search.dispatchEvent(new Event('input', { bubbles: true })); await tick(); };
    await view.tap('[data-catalog-filter=all]'); await look('nothing like it'); equal(view.root.querySelector('[data-skill-deleted]'), null);
    await look('shop ads'); view.one<HTMLDetailsElement>('[data-skill-deleted]').open = true;
    ok(view.one('[data-skill-deleted]').textContent?.includes('Shop ads'));
    await view.tap('[data-skill-bring-back="my-shop"]'); await tick();
    equal(view.calls.other.at(-1), 'restore:my-shop');
    view.one('[data-catalog-detail="my-shop"]');
    equal(keptSkill('my-shop')?.body, 'Half an idea', 'with what was typed and not saved');
    await view.tap('[data-skill-remove]'); await tick();
    keepSkill('my-shop', { name: '', use: '', body: 'Typed since', files: {}, base: null });
    [...view.root.querySelectorAll<HTMLButtonElement>('.catalog-notice .btn')].find((el) => el.textContent === t('catalog.undo'))!.click(); await tick();
    equal(keptSkill('my-shop')?.body, 'Typed since', 'never over newer words');
    keepSkill('my-shop', undefined);
  } finally { view.close(); }
});

check('own skills: words not saved yet survive a delete that is undone, and nothing is typed while a save runs', async () => {
  const view = await panel({ rows: [mine('my-shop', 'Shop ads')] });
  try {
    await view.open('my-shop'); await view.tap('[data-skill-edit]'); view.write('body', 'Half an idea'); await tick();
    await view.tap('.catalog-return .btn'); await view.tap('[data-skill-remove]'); await tick();
    equal(keptSkill('my-shop'), undefined);
    [...view.root.querySelectorAll<HTMLButtonElement>('.catalog-notice .btn')].find((el) => el.textContent === t('catalog.undo'))!.click(); await tick();
    await view.tap('[data-skill-edit]');
    equal(view.one<HTMLTextAreaElement>('[data-skill-field=body]').value, 'Half an idea');
    let end = () => {}; const saves = api.skillSave;
    api.skillSave = async (edit) => { await new Promise<void>((done) => { end = done; }); return saves(edit); };
    view.one('[data-skill-save]').click(); await tick();
    equal(view.one('.skill-write').inert, true); end(); await tick();
    equal(view.calls.save[0]!.body, 'Half an idea'); equal(view.root.querySelector('.skill-write'), null);
  } finally { view.close(); }
});

check('own skills: a link in what the AI reads has the look\'s colour, wraps and opens in the browser', async () => {
  const view = await panel();
  const opened: string[] = [], before = api.openLink;
  api.openLink = async (url: string) => { opened.push(url); };
  try {
    await view.open('ponytail'); await view.tap('[data-sheet=read]');
    const box = view.one('.skill-text');
    box.style.width = '300px';
    const link = document.createElement('a');
    link.href = link.textContent = `https://example.com/${'a'.repeat(120)}`;
    box.append(link);
    ok(getComputedStyle(link).color !== 'rgb(0, 0, 238)', 'not the browser blue');
    ok(box.scrollWidth <= box.clientWidth, `the link runs ${box.scrollWidth - box.clientWidth} px past its box`);
    link.click();
    deepEqual(opened, [link.href]);
  } finally { api.openLink = before; view.close(); }
});

