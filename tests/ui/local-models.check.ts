import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Choice, type LocalModel, type LocalModelsView } from '../../ui/api.ts';
import { t } from '../../ui/i18n.ts';
import { localStateLine, localWaitLine, setLocalStatus } from '../../ui/local-model.ts';
import { LocalModelsSection } from '../../ui/LocalModels.tsx';
import { ModelMenu } from '../../ui/ModelMenu.tsx';
import { availableChoice, modelOptions, noteLocal, prettyModel, vendorName } from '../../ui/models.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const model = (id: string, name: string): LocalModel => ({ id, name, file: `D:\\models\\${name}.gguf`, context: 65_536, parallel: 2, idleMinutes: 10, thinking: 2048, threads: 8, cacheK: 'q8_0', extra: '' });

async function page(change: Partial<LocalModelsView> = {}) {
  const before = { ...api };
  let view: LocalModelsView = { models: [model('local-a', 'Qwen')], found: ['D:\\models\\Other.gguf'], chosen: null, engine: 'C:\\engine\\llama-server.exe', driver: true, status: null, ...change };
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
  const root = document.createElement('div');
  root.className = 'settings';
  root.dataset.motion = 'none';
  document.body.append(root);
  const dispose = render(() => createComponent(LocalModelsSection, {}), root);
  await tick();
  const button = (text: string) => {
    const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === text);
    ok(found, `button ${text}`);
    return found!;
  };
  return {
    root, saved, calls, button,
    refuse: (key?: string) => { refuse = key; },
    field: (name: string) => root.querySelector<HTMLInputElement>(`#local-${name}-local-a`)!,
    write: async (input: HTMLInputElement, value: string) => { input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); await tick(); },
    close: () => { dispose(); root.remove(); setLocalStatus(undefined); Object.assign(api, before); },
  };
}

check('local models: a changed field saves the whole model, an emptied one is automatic, and a refused one goes back', async () => {
  const view = await page();
  try {
    equal(view.root.querySelector('.local-form'), null, 'the settings stay closed until asked for');
    view.button(t('local.adjust')).click(); await tick();
    equal(view.field('context').value, '65536');
    await view.write(view.field('context'), '32768');
    deepEqual(view.saved.at(-1), { ...model('local-a', 'Qwen'), context: 32_768 });
    await view.write(view.field('thinking'), '');
    equal(view.saved.at(-1)!.thinking, null, 'empty is the engine’s own choice');
    equal(view.saved.at(-1)!.context, 32_768, 'an earlier change is kept');

    const threads = view.write(view.field('idleMinutes'), '5');
    await view.write(view.field('context'), '16384');
    await threads; await tick();
    deepEqual([view.saved.at(-1)!.idleMinutes, view.saved.at(-1)!.context], [5, 16_384], 'two fields changed in a row never undo each other');

    await view.write(view.field('context'), '50000');
    equal(view.saved.at(-1)!.context, 50_000, 'the arrows’ step is no limit');
    const read = api.localModels;
    api.localModels = async () => { throw { key: 'error.store.read' }; };
    await view.write(view.field('idleMinutes'), '7');
    await view.write(view.field('context'), '16384');
    deepEqual([view.saved.at(-1)!.idleMinutes, view.saved.at(-1)!.context], [7, 16_384], 'a read that failed brings no old value back');
    api.localModels = read;

    const count = view.saved.length;
    await view.write(view.field('idleMinutes'), '2.5');
    equal(view.field('idleMinutes').value, '7', 'whole numbers only');
    await view.write(view.field('context'), '');
    equal(view.field('context').value, '16384', 'a conversation always has a size');
    await view.write(view.field('context'), '12');
    equal(view.field('context').value, '16384', 'a number the engine would refuse is not sent');
    equal(view.saved.length, count);
    equal(view.root.querySelector('[role="alert"]')?.textContent, t('error.localModel.value'));

    view.refuse('error.localModel.name');
    await view.write(view.field('name'), '');
    equal(view.field('name').value, 'Qwen', 'a refused name goes back');
    equal(view.root.querySelector('[role="alert"]')?.textContent, t('error.localModel.name'));
  } finally { view.close(); }
});

check('local models: a file found here is added with its LM Studio settings and opens; removing leaves the list', async () => {
  const view = await page();
  try {
    view.button(t('local.add')).click(); await tick();
    deepEqual(view.calls, ['add D:\\models\\Other.gguf']);
    ok(view.root.querySelector('[role="status"]')?.textContent?.includes('LM Studio'));
    equal(view.root.querySelectorAll('.local-model[data-model]').length, 2);
    ok(view.root.querySelector('[data-model="local-b"] .local-form'), 'the new one opens, ready to adjust');
    view.button(t('local.choose')).click(); await tick();
    equal(view.root.querySelector('[role="alert"]'), null, 'choosing no file is no error');
    view.button(t('local.removeDo')).click(); await tick();
    ok(view.calls.includes('remove local-b'));
    equal(view.root.querySelectorAll('.local-model[data-model]').length, 1);
  } finally { view.close(); }
});

check('local models: a loaded one can give its memory back, and one that stopped shows what it said', async () => {
  const view = await page({ status: { id: 'local-a', state: 'writing', speed: 21.7 } });
  try {
    ok(view.root.textContent!.includes(t('local.state.writingAt', { n: 22 })));
    view.button(t('local.unload')).click(); await tick();
    deepEqual(view.calls, ['stop']);
    ok(view.root.textContent!.includes(t('local.state.off')));
    setLocalStatus({ id: 'local-a', state: 'failed', detail: 'out of memory' }); await tick();
    equal(view.root.querySelector('.local-log')?.textContent, 'out of memory');
  } finally { view.close(); }
});

check('local models: without an engine or the program that drives them the page says what to do', async () => {
  const view = await page({ engine: null, driver: false, models: [], found: [] });
  try {
    ok(view.root.textContent!.includes(t('local.noDriver')));
    ok(view.root.textContent!.includes(t('local.noEngine')));
  } finally { view.close(); }
});

check('local models: the wait line says how far the reading is, and only for the model that answers', () => {
  try {
    setLocalStatus({ id: 'local-a', state: 'loading' });
    equal(localWaitLine('local-a'), t('local.wait.loading'));
    equal(localWaitLine('local-b'), '');
    setLocalStatus({ id: 'local-a', state: 'reading', progress: 0.4 });
    equal(localWaitLine('local-a'), t('local.wait.reading', { n: 40 }));
    setLocalStatus({ id: 'local-a', state: 'writing' });
    equal(localWaitLine('local-a'), '', 'its own words say it writes');
    equal(localStateLine(undefined), t('local.state.off'));
  } finally { setLocalStatus(undefined); }
});

check('local models: the picker lists them by name under This PC, with no effort, and hides the group when there are none', async () => {
  noteLocal([{ id: 'local-a', name: 'Qwen' }]);
  equal(prettyModel('local-a'), 'Qwen');
  equal(prettyModel('local-gone'), t('model.thisPc'), 'a reply of a removed model never shows an id');
  equal(vendorName('local'), t('model.thisPc'));
  const options = modelOptions(['claude'], [], undefined, [{ id: 'local-a', name: 'Qwen' }]);
  deepEqual(availableChoice(options, { vendor: 'local', model: 'local-a' }), { vendor: 'local', model: 'local-a' });
  deepEqual(availableChoice(options, { vendor: 'local', model: 'local-z' }), { vendor: 'local', model: 'local-z' }, 'one that left never becomes a subscription');
  deepEqual(availableChoice(options, { vendor: 'claude', model: 'gone' }), { vendor: 'auto' });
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
    [...root.querySelectorAll<HTMLButtonElement>('.model-content .model-option')].find((b) => b.textContent === 'Qwen')!.click(); await tick();
    deepEqual(choice(), { vendor: 'local', model: 'local-a' }, 'its thinking is one of its own settings');
    ok(root.querySelector('.model-chip')!.textContent!.includes('Qwen'));
    equal(root.querySelector('.model-chip .model-effort'), null);
    setChoice({ vendor: 'auto' });
    setShown(modelOptions(['claude']));
    root.querySelector<HTMLButtonElement>('.model-chip')!.click(); await tick();
    equal(group(), undefined);
  } finally { dispose(); root.remove(); noteLocal(); }
});
