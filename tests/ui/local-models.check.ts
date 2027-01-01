import { batch, createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Choice, type LocalChoice, type LocalDownload, type LocalModel, type LocalModelsView, type LocalUse } from '../../ui/api.ts';
import { bytes, compact, percent, t } from '../../ui/i18n.ts';
import { heardLocalDownload, localSpeed, localStateLine, localVerdict, localWaitLine, setLocalDownloads, setLocalStatus } from '../../ui/local-model.ts';
import { LocalModelsSection } from '../../ui/LocalModels.tsx';
import { LocalMeter } from '../../ui/LocalUse.tsx';
import { ModelMenu } from '../../ui/ModelMenu.tsx';
import { availableChoice, modelOptions, noteLocal, prettyModel, vendorName } from '../../ui/models.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const model = (id: string, name: string): LocalModel => ({ id, name, file: `D:\\models\\${name}.gguf`, context: 65_536, parallel: 2, idleMinutes: 10, thinking: 2048, threads: 8, cacheK: 'q8_0', extra: '' });

const coming: LocalDownload = { id: 'd', name: 'Big Q4_K_M', engine: false, state: 'running', size: 5e9, done: 1e9, speed: 2e7 };

const use: LocalUse = { id: 'local-a', processor: 31.6, memory: 20 * 1024 ** 3, memoryTotal: 32 * 1024 ** 3, card: { percent: 57.2, memory: 6 * 1024 ** 3, memoryTotal: 8 * 1024 ** 3 } };

async function page(change: Partial<LocalModelsView> = {}, locals?: LocalChoice[]) {
  const before = { ...api };
  let view: LocalModelsView = { models: [model('local-a', 'Qwen')], found: ['D:\\models\\Other.gguf'], chosen: null, engine: 'C:\\engine\\llama-server.exe', driver: true, status: null, about: { 'local-a': { size: 5e9, context: 262_144, experts: true } }, ownEngine: { size: 6e8, here: false, old: false, used: false }, folder: 'D:\\models', downloads: [], ...change };
  const saved: LocalModel[] = [];
  const calls: string[] = [];
  let refuse: string | undefined;
  api.localModels = async () => structuredClone(view);
  api.saveLocalModel = async (next) => {
    if (refuse) throw { key: refuse };
    saved.push(structuredClone(next));
    view = { ...view, models: view.models.map((m) => (m.id === next.id ? structuredClone(next) : m)) };
  };
  api.addLocalModel = async (path) => {
    calls.push(`add ${path ?? 'asked'}`);
    if (!path) return null;
    const added = model('local-b', 'Other');
    view = { ...view, models: [...view.models, added], found: [] };
    return { model: added, imported: true };
  };
  api.removeLocalModel = async (id) => { calls.push(`remove ${id}`); view = { ...view, models: view.models.filter((m) => m.id !== id) }; };
  api.stopLocalModel = async () => { calls.push('stop'); view = { ...view, status: null }; };
  api.searchLocalModels = async (words) => { calls.push(`search ${words}`); return [{ repo: 'maker/Big-GGUF', downloads: 1200, likes: 3 }, { repo: 'maker/Small-GGUF', downloads: 90, likes: 1 }]; };
  api.localModelVersions = async (repo) => { calls.push(`versions ${repo}`); return [{ name: 'Q8_0', size: 9e9, fit: 'no', best: false }, { name: 'Q4_K_M', size: 5e9, fit: 'good', best: true }, { name: 'Q2_K', size: 3e9, fit: 'good', best: false }]; };
  api.downloadLocalModel = async (repo, version) => { calls.push(`download ${repo} ${version}`); view = { ...view, downloads: [coming] }; };
  api.localDownload = async (id, action) => { calls.push(`${action} ${id}`); };
  api.localUse = async () => (view.status ? use : null);
  api.modelInstructions = async () => [];
  api.installLocalEngine = async () => { calls.push('engine'); };
  const root = document.createElement('div');
  root.className = 'settings';
  root.dataset.motion = 'none';
  document.body.append(root);
  const dispose = render(() => createComponent(LocalModelsSection, { locals }), root);
  await tick();
  const button = (text: string) => {
    const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === text);
    ok(found, `button ${text}`);
    return found!;
  };
  return {
    root, saved, calls, button,
    set: (next: Partial<LocalModelsView>) => { view = { ...view, ...next }; },
    refuse: (key?: string) => { refuse = key; },
    field: (name: string) => root.querySelector<HTMLInputElement>(`#local-${name}-local-a`)!,
    write: async (input: HTMLInputElement, value: string) => { input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); await tick(); },
    close: () => { dispose(); root.remove(); setLocalStatus(undefined); setLocalDownloads({}); Object.assign(api, before); },
  };
}

const adjust = async (view: Awaited<ReturnType<typeof page>>, id = 'local-a') => { view.root.querySelector<HTMLButtonElement>(`[data-model="${id}"] [data-adjust]`)!.click(); await tick(); };

check('local models: the page of a model offers the efforts its engine tells apart, and says when they are not known', async () => {
  const view = await page({}, [{ id: 'local-a', name: 'Qwen', efforts: ['low', 'high', 'xhigh'], effort: 'high' }]);
  try {
    await adjust(view);
    const levels = [...view.root.querySelectorAll<HTMLButtonElement>('[data-opt="local-effort"] .seg-ctl button')];
    deepEqual(levels.map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [[t('effort.low'), 'false'], [t('effort.high'), 'true'], [t('effort.xhigh'), 'false']]);
    levels[2]!.click(); await tick();
    equal(view.saved.at(-1)!.effort, 'xhigh');
  } finally { view.close(); }
  const other = await page();
  try {
    await adjust(other);
    equal(other.root.querySelector('[data-opt="local-effort"] button'), null);
    ok(other.root.textContent!.includes(t('local.effort.unknown')));
  } finally { other.close(); }
});

check('local models: a changed field saves the whole model, an emptied one is automatic, and a refused one goes back', async () => {
  const view = await page();
  try {
    equal(view.root.querySelector('[data-opt="local-pace"]'), null, 'the settings stay closed until asked for');
    await adjust(view);
    view.root.querySelector<HTMLButtonElement>('#local-advanced')!.click(); await tick();
    equal(view.field('context').value, '65536');
    await view.write(view.field('context'), '32768');
    deepEqual(view.saved.at(-1), { ...model('local-a', 'Qwen'), context: 32_768 });
    await view.write(view.field('thinking'), '');
    equal(view.saved.at(-1)!.thinking, null, 'empty is the engine’s own choice');
    equal(view.saved.at(-1)!.context, 32_768, 'an earlier change is kept');

    const threads = view.write(view.field('parallel'), '5');
    await view.write(view.field('context'), '16384');
    await threads; await tick();
    deepEqual([view.saved.at(-1)!.parallel, view.saved.at(-1)!.context], [5, 16_384], 'two fields changed in a row never undo each other');

    await view.write(view.field('context'), '50000');
    equal(view.saved.at(-1)!.context, 50_000, 'the arrows’ step is no limit');
    const read = api.localModels;
    api.localModels = async () => { throw { key: 'error.store.read' }; };
    await view.write(view.field('parallel'), '7');
    await view.write(view.field('context'), '16384');
    deepEqual([view.saved.at(-1)!.parallel, view.saved.at(-1)!.context], [7, 16_384], 'a read that failed brings no old value back');
    api.localModels = read;

    const count = view.saved.length;
    await view.write(view.field('parallel'), '2.5');
    equal(view.field('parallel').value, '7', 'whole numbers only');
    await view.write(view.field('context'), '');
    equal(view.field('context').value, '16384', 'a conversation always has a size');
    await view.write(view.field('context'), '12');
    equal(view.field('context').value, '16384', 'a number the engine would refuse is not sent');
    equal(view.saved.length, count);
    equal(view.root.querySelector('[role="alert"]')?.textContent, t('error.localModel.value'));

    const idle = view.root.querySelector<HTMLSelectElement>('#local-idleMinutes-local-a')!;
    deepEqual([...idle.options].map((o) => o.value), ['5', '10', '30', '60', '0']);
    idle.value = '30'; idle.dispatchEvent(new Event('change', { bubbles: true })); await tick();
    equal(view.saved.at(-1)!.idleMinutes, 30);

    view.refuse('error.localModel.name');
    view.button(t('local.rename')).click(); await tick();
    const name = view.root.querySelector<HTMLInputElement>('#local-name')!;
    equal(document.activeElement, name);
    name.value = '';
    name.form!.requestSubmit(); await tick();
    ok(name.isConnected, 'a refused name stays to be put right');
    equal(view.root.querySelector('[role="alert"]')?.textContent, t('error.localModel.name'));
  } finally { view.close(); }
});

check('local models: a file taken off the list comes back with its LM Studio settings; removing leaves the list', async () => {
  const view = await page();
  try {
    view.button(t('local.add')).click(); await tick();
    deepEqual(view.calls, ['add D:\\models\\Other.gguf']);
    ok(view.root.querySelector('[role="status"]')?.textContent?.includes('LM Studio'));
    equal(view.root.querySelectorAll('[data-model]').length, 2);
    view.button(t('local.file')).click(); await tick();
    equal(view.root.querySelector('[role="alert"]'), null, 'choosing no file is no error');
    await adjust(view, 'local-b');
    view.button(t('local.remove')).click(); await tick();
    ok(view.calls.includes('remove local-b'));
    equal(view.root.querySelectorAll('[data-model]').length, 1, 'the page of a model that left goes back to the list');
  } finally { view.close(); }
});

check('local models: a loaded one can give its memory back, and one that stopped shows what it said', async () => {
  const view = await page({ status: { id: 'local-a', state: 'writing', read: 350, write: 21.7 } });
  try {
    ok(view.root.textContent!.includes(t('local.state.writing')));
    const figures = view.root.querySelector('.local-use')!;
    deepEqual([...figures.querySelectorAll('.local-speeds dd')].map((el) => el.textContent), [`22 ${t('local.perSecond')}`, `350 ${t('local.perSecond')}`]);
    deepEqual([...figures.querySelectorAll('.local-share')].map((el) => el.textContent), [0.57, 0.32].map((share) => percent(share)));
    ok(figures.textContent!.includes(t('local.use.of', { used: bytes(6 * 1024 ** 3), total: bytes(8 * 1024 ** 3) })));
    view.button(t('local.unload')).click(); await tick();
    deepEqual(view.calls, ['stop']);
    equal(view.root.querySelector('.local-use'), null, 'nothing is measured once it is not loaded');
    setLocalStatus({ id: 'local-a', state: 'failed', detail: 'out of memory' }); await tick();
    equal(view.root.querySelector('.local-log')?.textContent, 'out of memory');
  } finally { view.close(); }
});

check('local models: without an engine or the program that drives them the page says what to do', async () => {
  const view = await page({ engine: null, driver: false, models: [], found: [] });
  try {
    ok(view.root.textContent!.includes(t('local.noDriver')));
    ok(view.root.textContent!.includes(t('local.noEngine')));
    ok(view.root.textContent!.includes(t('local.none')));
    view.button(t('local.engine.install', { size: bytes(6e8) })).click(); await tick();
    deepEqual(view.calls, ['engine']);
  } finally { view.close(); }
});

check('local models: what matters most is one choice, never past what the model was made for, and the numbers wait under Advanced', async () => {
  const view = await page({ about: { 'local-a': { size: 5e9, context: 65_536, experts: false } } });
  try {
    await adjust(view);
    const paces = [...view.root.querySelectorAll('[data-opt="local-pace"] .seg-ctl button')];
    deepEqual(paces.map((b) => b.textContent), [`${t('local.pace.faster')} ${compact(32_000)}`, `${t('local.pace.balanced')} ${compact(64_000)}`]);
    equal(paces[1]!.getAttribute('aria-pressed'), 'true');
    (paces[0] as HTMLButtonElement).click(); await tick();
    deepEqual(view.saved.at(-1), { ...model('local-a', 'Qwen'), context: 32_768 }, 'every other setting stays');
    equal(view.root.querySelector('#local-advanced')!.getAttribute('aria-expanded'), 'false');
    const request = () => view.root.querySelector<HTMLInputElement>('#local-request-local-a-switch')!;
    equal(request().checked, true, 'the request goes along until the person says no');
    request().click(); await tick();
    equal(view.saved.at(-1)!.briefOnly, true);
    equal(request().checked, false);
    request().click(); await tick();
    equal(view.saved.at(-1)!.briefOnly, false);
    equal(view.root.querySelector('[data-opt^="local-expertCache"]'), null, 'only a mixture of experts has them');
  } finally { view.close(); }
});

check('local models: the test shows what it is doing, can be stopped, and ends in a verdict', async () => {
  const view = await page();
  let end!: (result: Awaited<ReturnType<typeof api.testLocalModel>>) => void;
  api.testLocalModel = (id) => { view.calls.push(`test ${id}`); return new Promise((resolve) => { end = resolve; }); };
  try {
    ok(view.root.textContent!.includes(t('local.short.untested')));
    view.button(t('local.test')).click(); await tick();
    setLocalStatus({ id: 'local-a', state: 'loading' }); await tick();
    equal(view.root.querySelector('.local-state')!.textContent, t('local.testing', { state: t('local.state.loading') }));
    equal(view.button(t('local.add')).disabled, true, 'one thing at a time');
    view.button(t('local.testStop')).click(); await tick();
    deepEqual(view.calls, ['test local-a', 'stop']);
    const tested = { ...model('local-a', 'Qwen'), measured: { read: 380.6, write: 24.2, tools: true } };
    view.set({ models: [tested] });
    end({ model: tested, faster: true, smaller: false, plain: false }); await tick();
    ok(view.root.querySelector('[data-model="local-a"] .st-hint')!.textContent!.endsWith(t('local.short.good')));
    equal(view.root.querySelector(':scope > .local-models > [role="status"]')?.textContent, t('local.tested.faster', { name: 'Qwen', n: '' }));
  } finally { view.close(); }
});

check('local models: a verdict says what a person would feel, and a model that ignores its tools is not called good for work', () => {
  equal(localVerdict({ read: 50, write: 10, tools: true }).line, t('local.verdict.slow', { read: 50, write: 10 }));
  const slow = localVerdict({ read: 20, write: 3, tools: true });
  deepEqual(slow, { line: t('local.verdict.tooSlow', { read: 20, write: 3 }), warn: true });
  const talker = localVerdict({ read: 900, write: 60, tools: false });
  ok(talker.warn && talker.line.endsWith(t('local.verdict.noTools')));
});

check('local models: a search shows the version for this PC first, and its download says how far it is', async () => {
  const view = await page();
  try {
    view.button(t('local.popular')).click(); await tick();
    deepEqual(view.calls, ['search ']);
    equal(view.root.querySelectorAll('.local-offer').length, 2);
    view.root.querySelector<HTMLButtonElement>('[data-offer="maker/Big-GGUF"] .local-offer-head')!.click(); await tick();
    const shown = () => [...view.root.querySelectorAll<HTMLElement>('.local-version')].map((v) => v.dataset.version);
    deepEqual(shown(), ['Q4_K_M']);
    view.button(t('local.otherVersions', { n: 2 })).click(); await tick();
    deepEqual(shown(), ['Q4_K_M', 'Q8_0', 'Q2_K']);
    equal(view.root.querySelector<HTMLButtonElement>('[data-version="Q8_0"] .btn')!.disabled, true, 'one that does not fit is not offered');
    view.root.querySelector<HTMLButtonElement>('[data-version="Q4_K_M"] .btn')!.click(); await tick();
    equal(view.calls.at(-1), 'download maker/Big-GGUF Q4_K_M');

    const line = () => view.root.querySelector('[data-download="d"]')!.textContent!;
    ok(line().includes(t('local.get.runningAt', { done: bytes(1e9), size: bytes(5e9), speed: bytes(2e7) })));
    view.button(t('local.pause')).click(); await tick();
    equal(view.calls.at(-1), 'pause d');
    heardLocalDownload({ ...coming, state: 'paused', error: 'error.localModel.network' }); await tick();
    ok(line().includes(t('error.localModel.network')));
    view.button(t('local.resume')).click(); await tick();
    equal(view.calls.at(-1), 'resume d');
    view.set({ downloads: [], models: [model('local-a', 'Qwen'), model('local-d', 'Big')] });
    heardLocalDownload({ ...coming, state: 'installing' }); await tick();
    equal(view.root.querySelectorAll('[data-download="d"] button').length, 0, 'it can no longer be stopped');
    // The one in line starts in the same moment: neither hides the other.
    batch(() => { heardLocalDownload({ ...coming, state: 'done', done: 5e9 }); heardLocalDownload({ ...coming, id: 'next', state: 'checking' }); });
    await tick();
    equal(view.root.querySelector('[data-download="d"]'), null);
    ok(view.root.querySelector('[data-model="local-d"]'), 'it is on the list, ready');
    ok(view.root.textContent!.includes(t('local.arrived', { name: coming.name })));
  } finally { view.close(); }
});

check('local models: an answer about a model closed meanwhile never takes the place of the one that is open', async () => {
  const view = await page();
  try {
    const versions = api.localModelVersions;
    let late: (() => void) | undefined;
    api.localModelVersions = async (repo) => {
      if (repo === 'maker/Big-GGUF') await new Promise<void>((resolve) => { late = resolve; });
      return versions(repo);
    };
    view.button(t('local.popular')).click(); await tick();
    for (const name of ['Big', 'Small']) { view.root.querySelector<HTMLButtonElement>(`[data-offer="maker/${name}-GGUF"] .local-offer-head`)!.click(); await tick(); }
    ok(view.root.querySelector('[data-offer="maker/Small-GGUF"] .local-version'));
    late!(); await tick();
    ok(view.root.querySelector('[data-offer="maker/Small-GGUF"] .local-version'), 'still there');
  } finally { view.close(); }
});

check('local models: the wait line says how far the reading is, and only for the model that answers', () => {
  try {
    setLocalStatus({ id: 'local-a', state: 'loading' });
    equal(localWaitLine('local-a'), t('local.wait.loading'));
    equal(localWaitLine('local-b'), '');
    setLocalStatus({ id: 'local-a', state: 'reading', progress: 0.4 });
    equal(localWaitLine('local-a'), t('local.wait.reading', { n: 40 }));
    setLocalStatus({ id: 'local-a', state: 'reading', progress: 0.4, read: 51.4 });
    equal(localWaitLine('local-a'), `${t('local.wait.reading', { n: 40 })} · ${t('local.speed', { n: 51 })}`);
    setLocalStatus({ id: 'local-a', state: 'writing' });
    equal(localWaitLine('local-a'), '', 'its own words say it writes');
    equal(localStateLine(undefined), t('local.state.off'));
  } finally { setLocalStatus(undefined); }
});

check('local models: the picker lists them by name under This PC with their efforts, and hides the group when there are none', async () => {
  noteLocal([{ id: 'local-a', name: 'Qwen' }]);
  equal(prettyModel('local-a'), 'Qwen');
  equal(prettyModel('local-gone'), t('model.thisPc'), 'a reply of a removed model never shows an id');
  equal(vendorName('local'), t('model.thisPc'));
  const options = modelOptions(['claude'], [], undefined, [{ id: 'local-a', name: 'Qwen', efforts: ['low', 'high'], effort: 'high' }, { id: 'local-b', name: 'Small' }]);
  deepEqual(availableChoice(options, { vendor: 'local', model: 'local-a', effort: 'medium' }), { vendor: 'local', model: 'local-a', effort: 'high' }, 'an effort it does not have becomes its own');
  deepEqual(availableChoice(options, { vendor: 'local', model: 'local-a', effort: 'low' }).effort, 'low');
  deepEqual(availableChoice(options, { vendor: 'local', model: 'local-z' }), { vendor: 'local', model: 'local-z' }, 'one that left never becomes a subscription');
  deepEqual(availableChoice(options, { vendor: 'claude', model: 'gone' }), { vendor: 'auto' });
  const chosen = { vendor: 'gemini', model: 'gemini-4-neon', effort: 'high' } as const;
  deepEqual(availableChoice(modelOptions(['claude']), chosen), chosen, 'nor does one of Antigravity before its account answered');
  deepEqual(availableChoice(modelOptions(['claude', 'gemini']), { ...chosen, model: 'gone' }), { vendor: 'auto' });
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:16px;top:12px;width:min(720px,calc(100vw - 32px))';
  root.dataset.motion = 'none';
  document.body.append(root);
  const [choice, setChoice] = createSignal<Choice>({ vendor: 'auto' });
  const [shown, setShown] = createSignal(options);
  const dispose = render(() => createComponent(ModelMenu, { get options() { return shown(); }, get choice() { return choice(); }, conversation: { vendors: ['claude'], openAccounts: () => {} }, onChoice: setChoice }), root);
  const group = () => [...root.querySelectorAll<HTMLButtonElement>('.model-vendors .model-group')].find((b) => b.textContent === t('model.thisPc'));
  try {
    root.querySelector<HTMLButtonElement>('.model-chip')!.click(); await tick();
    group()!.click(); await tick();
    [...root.querySelectorAll<HTMLButtonElement>('.model-content .model-option')].find((b) => b.textContent!.startsWith('Qwen'))!.click(); await tick();
    deepEqual(choice(), { vendor: 'local', model: 'local-a', effort: 'high' }, 'it starts with the effort of its own settings');
    ok(root.querySelector('.model-chip')!.textContent!.includes('Qwen'));
    ok(root.querySelector('.model-chip .model-effort')!.textContent!.includes(t('effort.high')));
    root.querySelector<HTMLButtonElement>('.model-chip')!.click(); await tick();
    [...root.querySelectorAll<HTMLButtonElement>('.model-efforts button')].find((b) => b.textContent === t('effort.low'))!.click(); await tick();
    deepEqual(choice(), { vendor: 'local', model: 'local-a', effort: 'low' });
    setChoice({ vendor: 'local', model: 'local-b' }); await tick();
    equal(root.querySelector('.model-efforts'), null, 'one whose engine tells no levels apart has none to choose');
    root.querySelector<HTMLButtonElement>('.model-chip')!.click(); await tick();
    setChoice({ vendor: 'auto' });
    setShown(modelOptions(['claude']));
    root.querySelector<HTMLButtonElement>('.model-chip')!.click(); await tick();
    equal(group(), undefined);
  } finally { dispose(); root.remove(); noteLocal(); }
});

check('local models: the top bar says how fast the model is only while it is loaded, and its panel is what looks at the PC', async () => {
  const before = { ...api };
  let looks = 0;
  let answer: LocalUse | null = use;
  const calls: string[] = [];
  api.localUse = async () => { looks++; return answer; };
  api.stopLocalModel = async () => { calls.push('stop'); setLocalStatus({ id: 'local-a', state: 'off' }); };
  const root = document.createElement('div');
  root.dataset.motion = 'none';
  document.body.append(root);
  const [busy, setBusy] = createSignal(true);
  const dispose = render(() => createComponent(LocalMeter, { id: 'local-a', name: 'Qwen', get busy() { return busy(); }, onFail: () => calls.push('failed'), onFreed: () => calls.push('freed') }), root);
  const chip = () => root.querySelector<HTMLButtonElement>('[data-testid="local-meter"]');
  const free = () => root.querySelector<HTMLButtonElement>('.ctx-act .btn')!;
  // A closed panel leaves the page after its exit.
  const gone = async () => {
    for (let i = 0; i < 50 && root.querySelector('.ctx-panel'); i++) await tick();
    equal(root.querySelector('.ctx-panel'), null, 'the panel left');
  };
  try {
    equal(chip(), null, 'not loaded');
    setLocalStatus({ id: 'local-b', state: 'writing', write: 9 }); await tick();
    equal(chip(), null, 'another model is not this conversation’s');
    setLocalStatus({ id: 'local-a', state: 'loading' }); await tick();
    equal(chip()!.textContent, t('local.face.loading'));
    setLocalStatus({ id: 'local-a', state: 'reading', progress: 0.4, read: 350 }); await tick();
    equal(chip()!.textContent, t('local.face.reading', { n: 40 }));
    setLocalStatus({ id: 'local-a', state: 'writing', read: 350, write: 8.24 }); await tick();
    equal(chip()!.textContent, localSpeed(8.24), 'a slow one keeps its decimal');
    equal(looks, 0, 'nobody looks at the PC while the panel is closed');

    const [start, stop] = [window.setInterval, window.clearInterval];
    const timers = new Set<unknown>();
    window.setInterval = ((run: () => void, ms: number) => { const id = start(run, ms); timers.add(id); return id; }) as typeof window.setInterval;
    window.clearInterval = ((id: number) => { timers.delete(id); stop(id); }) as typeof window.clearInterval;
    try {
      chip()!.click(); await tick();
      equal(looks, 1);
      equal(timers.size, 1, 'it looks again while it is open');
      const other = document.createElement('button');
      root.append(other);
      // Sent by hand: a page in a window without the focus gets no focus events.
      chip()!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: other })); await tick();
      equal(chip()!.getAttribute('aria-expanded'), 'false', 'focus that goes on closes it');
      await gone();
      equal(timers.size, 0, 'closed, there is no timer');
      other.remove();
    } finally { window.setInterval = start; window.clearInterval = stop; }
    chip()!.click(); await tick();
    equal(root.querySelectorAll('.local-loads > div').length, 4);
    equal(free().disabled, true, 'it is answering');
    setLocalStatus({ id: 'local-a', state: 'ready', read: 350, write: 8.24 }); await tick();
    equal(chip()!.textContent, localSpeed(8.24), 'the last speed stays between two steps');
    equal(free().disabled, true, 'the reply goes on after this step');
    setBusy(false); await tick();
    free().click(); await tick();
    deepEqual(calls, ['stop', 'freed']);
    equal(chip(), null);

    // A PC that does not count its card still shows the rest, and an answer about another model shows nothing.
    answer = { id: 'local-a', processor: 10, memory: 1, memoryTotal: 2 };
    setLocalStatus({ id: 'local-a', state: 'ready' }); await tick();
    equal(chip()!.textContent, t('local.face.ready'));
    chip()!.click(); await tick();
    deepEqual([...root.querySelectorAll('.local-loads dt')].map((el) => el.textContent), [t('local.use.processor'), t('local.use.memory')]);
    chip()!.click(); await gone();
    answer = { ...use, id: 'local-b' };
    chip()!.click(); await tick();
    equal(root.querySelector('.local-loads'), null);
  } finally { dispose(); root.remove(); setLocalStatus(undefined); Object.assign(api, before); }
});

check('local models: a .basalt file asks for its own program and shows only what that one takes', async () => {
  const pack = { ...model('local-b', 'Pack'), file: 'D:\\models\\Pack.basalt' };
  const missing = await page({ models: [pack], found: [] });
  try {
    ok(missing.root.querySelector('[data-opt="local-basalt"]')!.textContent!.includes(t('local.basalt.line')));
    equal(missing.button(t('local.test')).disabled, true, 'the other engine cannot read it');
  } finally { missing.close(); }
  const view = await page({ models: [pack], found: [], engine: null, basalt: 'F:\\Basalt\\bin\\basalt.exe' });
  try {
    ok(!view.root.textContent!.includes('basalt.exe'), 'a program that is ready stays one word');
    view.root.querySelector<HTMLButtonElement>('[aria-controls="local-programs"]')!.click(); await tick();
    ok(view.root.textContent!.includes('F:\\Basalt\\bin\\basalt.exe'));
    equal(view.button(t('local.test')).disabled, false);
    view.button(t('local.adjust')).click(); await tick();
    view.root.querySelector<HTMLButtonElement>('#local-advanced')!.click(); await tick();
    ok(view.root.querySelector('#local-context-local-b'));
    for (const field of ['threads', 'gpuLayers', 'cacheV']) equal(view.root.querySelector(`#local-${field}-local-b`), null, field);
  } finally { view.close(); }
});
