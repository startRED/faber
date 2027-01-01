import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { api, type Choice, type LocalChoice, type ModelInstruction } from '../../ui/api.ts';
import { t } from '../../ui/i18n.ts';
import { draft, newDraft, openDraft, setDraft, setFollows, setInstructions } from '../../ui/instructions.ts';
import { InstructionsSection } from '../../ui/Instructions.tsx';
import { ModelMenu } from '../../ui/ModelMenu.tsx';
import { modelOptions } from '../../ui/models.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
const LOCALS: LocalChoice[] = [{ id: 'local-a', name: 'Qwen', context: 1000, efforts: ['low', 'high'], effort: 'high' }];
const options = () => modelOptions(['claude'], [], undefined, LOCALS);
const one = (id: string, more: Partial<ModelInstruction> = {}): ModelInstruction => ({ id, name: `Name ${id}`, text: `# Head\nText of ${id}`, rules: '', models: ['local:local-a'], on: true, ...more });

/** The commands as the engine answers them: each change gives the whole list back. */
function engine(kept: ModelInstruction[]) {
  const before = { ...api };
  const it = { kept, refuse: undefined as string | undefined, file: { name: 'mine', text: 'From the file' } as { name: string; text: string } | null };
  const answer = () => { if (it.refuse) throw { key: it.refuse }; return structuredClone(it.kept); };
  api.modelInstructions = async () => answer();
  api.saveModelInstruction = async (next) => {
    if (it.refuse) throw { key: it.refuse };
    it.kept = it.kept.some((o) => o.id === next.id) ? it.kept.map((o) => (o.id === next.id ? structuredClone(next) : o)) : [...it.kept, structuredClone(next)];
    return answer();
  };
  api.removeModelInstruction = async (id) => { it.kept = it.kept.filter((o) => o.id !== id); return answer(); };
  api.readInstructionFile = async () => it.file;
  return { it, restore: () => { Object.assign(api, before); setInstructions(undefined); setDraft(undefined); } };
}

async function page(kept: ModelInstruction[]) {
  const { it, restore } = engine(kept);
  const root = document.createElement('div');
  root.className = 'settings';
  document.body.append(root);
  const show = () => render(() => createComponent(InstructionsSection, { options: options(), locals: LOCALS }), root);
  let dispose = show();
  await tick();
  const button = (text: string) => {
    const found = [...root.querySelectorAll<HTMLButtonElement>('button')].find((el) => el.textContent?.trim() === text);
    ok(found, `button ${text}`);
    return found!;
  };
  return {
    it, root, button,
    again: async () => { dispose(); dispose = show(); await tick(); },
    write: async (id: string, value: string) => { const field = root.querySelector<HTMLInputElement>(`#${id}`)!; field.value = value; field.dispatchEvent(new InputEvent('input', { bubbles: true })); await tick(); },
    tickModel: async (name: string) => { [...root.querySelectorAll<HTMLLabelElement>('.ins-check')].find((l) => l.textContent === name)!.querySelector('input')!.click(); await tick(); },
    close: () => { dispose(); root.remove(); restore(); },
  };
}

check('instructions: the first one is written, given to the models picked by hand, and saved', async () => {
  const view = await page([]);
  try {
    ok(view.root.textContent!.includes(t('ins.lead.empty')));
    view.button(t('ins.new')).click(); await tick();
    equal(document.activeElement?.id, 'ins-name');
    equal(view.root.querySelectorAll('.ins-check input:checked').length, 0, 'no model is picked for the person');
    equal(view.button(t('ins.save')).disabled, true);
    await view.write('ins-name', 'How to work');
    await view.write('ins-text', 'Ask before you delete.');
    await view.write('ins-rules', 'Short answers.\nTest first.');
    await view.tickModel('Qwen');
    await view.tickModel('Opus');
    view.button(t('ins.save')).click(); await tick();
    const { id: _, ...saved } = view.it.kept[0]!;
    deepEqual(saved, { name: 'How to work', text: 'Ask before you delete.', rules: 'Short answers.\nTest first.', models: ['local:local-a', 'claude:opus'], on: true });
    equal(view.root.querySelector('[role="status"]')?.textContent, t('ins.saved', { name: 'How to work' }));
    deepEqual([...view.root.querySelectorAll('.ins-who li')].map((li) => li.textContent), ['Qwen', 'Claude Opus']);
    ok(view.root.querySelector('.ins-weight')!.textContent!.includes(t('ins.rules.count', { n: 2 })));
  } finally { view.close(); }
});

check('instructions: a file brings its text ready to check, and one put in place of a text can be taken back', async () => {
  const view = await page([]);
  try {
    view.button(t('ins.file.choose')).click(); await tick();
    equal(view.root.querySelector<HTMLInputElement>('#ins-name')!.value, 'mine');
    const text = () => view.root.querySelector<HTMLTextAreaElement>('#ins-text')!.value;
    equal(text(), 'From the file');
    equal(view.it.kept.length, 0, 'nothing is saved before the person says so');
    await view.write('ins-text', 'My own words');
    view.button(t('ins.replace')).click(); await tick();
    equal(text(), 'From the file');
    view.button(t('ins.undo')).click(); await tick();
    equal(text(), 'My own words');
    view.it.file = null;
    view.button(t('ins.replace')).click(); await tick();
    equal(text(), 'My own words', 'picking no file changes nothing');
  } finally { view.close(); }
});

check('instructions: what is being written survives leaving the page, a refusal and the way back', async () => {
  const view = await page([one('a')]);
  try {
    view.root.querySelector<HTMLButtonElement>('.ins-open')!.click(); await tick();
    await view.write('ins-text', 'Changed');
    await view.again();
    equal(view.root.querySelector<HTMLTextAreaElement>('#ins-text')!.value, 'Changed', 'another section was opened meanwhile');
    view.it.refuse = 'error.instruction.long';
    view.button(t('ins.save')).click(); await tick();
    equal(view.root.querySelector('[role="alert"]')?.textContent, t('error.instruction.long'));
    equal(view.root.querySelector<HTMLTextAreaElement>('#ins-text')!.value, 'Changed');
    view.it.refuse = undefined;
    view.root.querySelector<HTMLButtonElement>('.set-back')!.click(); await tick();
    ok(draft(), 'the way back never drops what is not saved');
    ok(view.root.textContent!.includes(t('ins.unsaved')));
    view.button(t('ins.discard')).click(); await tick();
    equal(view.it.kept[0]!.text, one('a').text);
    equal(document.activeElement, view.root.querySelector('.ins-open'), 'focus goes back to the one that was open');
  } finally { view.close(); }
});

check('instructions: one is switched off for everybody, and deleted only with a second click', async () => {
  const view = await page([one('a'), one('b', { models: ['codex:gpt-gone'] })]);
  try {
    const box = view.root.querySelector<HTMLInputElement>('.ins-row .sw2')!;
    box.click(); await tick();
    equal(view.it.kept[0]!.on, false);
    ok(view.root.querySelector('.ins-row')!.classList.contains('off'));
    view.it.refuse = 'error.store.write';
    box.click(); await tick();
    equal(box.checked, false, 'a refused switch goes back');
    view.it.refuse = undefined;
    view.root.querySelectorAll<HTMLButtonElement>('.ins-open')[1]!.click(); await tick();
    equal(view.root.querySelectorAll('.ins-check input:checked').length, 1, 'a model no account offers now can still be taken off');
    view.button(t('ins.delete')).click(); await tick();
    equal(view.it.kept.length, 2);
    view.button(t('ins.deleteSure')).click(); await tick();
    deepEqual(view.it.kept.map((o) => o.id), ['a']);
  } finally { view.close(); }
});

check('instructions: a text that takes much of a small conversation says so', async () => {
  const view = await page([one('a', { text: 'x'.repeat(900) })]);
  try {
    view.root.querySelector<HTMLButtonElement>('.ins-open')!.click(); await tick();
    ok(view.root.querySelector('.ins-size .set-problem')!.textContent!.includes('Qwen'));
    await view.write('ins-rules', 'y'.repeat(601));
    ok(view.root.querySelector('.ins-count')!.classList.contains('set-problem'));
  } finally { view.close(); }
});

check('instructions: the model menu switches one for the chosen model alone', async () => {
  const { it, restore } = engine([one('a', { models: ['claude:opus'] }), one('b', { on: false, models: ['claude:haiku'] })]);
  const root = document.createElement('div');
  document.body.append(root);
  const [choice, setChoice] = createSignal<Choice>({ vendor: 'local', model: 'local-a', effort: 'high' });
  let opened = 0;
  const dispose = render(() => createComponent(ModelMenu, { options: options(), get choice() { return choice(); }, conversation: { vendors: ['claude'], openAccounts: () => {}, openInstructions: () => { opened++; } }, onChoice: setChoice }), root);
  try {
    root.querySelector<HTMLButtonElement>('.model-chip')!.click(); await tick();
    const boxes = () => [...root.querySelectorAll<HTMLInputElement>('.model-instructions .sw2')];
    deepEqual(boxes().map((b) => b.checked), [false, false]);
    boxes()[0]!.click(); await tick();
    deepEqual(it.kept[0]!.models, ['claude:opus', 'local:local-a'], 'the others go on following it');
    boxes()[1]!.click(); await tick();
    deepEqual([it.kept[1]!.on, it.kept[1]!.models], [true, ['claude:haiku', 'local:local-a']], 'one that was off for everybody goes on');
    boxes()[0]!.click(); await tick();
    deepEqual([it.kept[0]!.on, it.kept[0]!.models], [true, ['claude:opus']]);
    root.querySelector<HTMLButtonElement>('.model-instructions header button')!.click(); await tick();
    equal(opened, 1);
    equal(root.querySelector('.model-menu'), null);
  } finally { dispose(); root.remove(); restore(); }
});

check('instructions: another one never takes the place of a text that is not saved, and a switch elsewhere stays', async () => {
  const saved = one('a');
  const view = await page([saved]);
  try {
    view.root.querySelector<HTMLButtonElement>('.ins-open')!.click(); await tick();
    await view.write('ins-text', 'Half written');
    await setFollows(saved, 'local:local-a', false);
    openDraft(() => newDraft());
    await view.again();
    equal(view.root.querySelector<HTMLTextAreaElement>('#ins-text')!.value, 'Half written');
    ok(view.root.querySelector('[role="alert"]')!.textContent!.includes(t('ins.unsaved')));
    view.button(t('ins.save')).click(); await tick();
    deepEqual([view.it.kept[0]!.text, view.it.kept[0]!.models], ['Half written', []]);
    equal(view.root.querySelector('[role="status"]')?.textContent, t('ins.savedIdle', { name: 'Name a' }), 'nobody follows it');
    openDraft(() => newDraft());
    equal(draft()!.now.text, '', 'with nothing to lose it opens');
  } finally { view.close(); }
});
