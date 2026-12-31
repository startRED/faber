import { availableChoice, bars, modelOptions, modelRole, noteAntigravity, noteProfiles, prettyModel, scoreOf, vendorName } from '../../ui/models.ts';
import { createComponent, createSignal } from 'solid-js';
import { render } from 'solid-js/web';
import { ModelMenu } from '../../ui/ModelMenu.tsx';
import { type Choice, type Effort, type ModelProfile, type Vendor } from '../../ui/api.ts';
import type { ComposerAccounts } from '../../ui/setup.ts';
import { t } from '../../ui/i18n.ts';
import { check, deepEqual, equal, ok } from './check.ts';

const gpt = (models: Parameters<typeof modelOptions>[1]) =>
  modelOptions(['codex'], models).filter((o) => o.choice.vendor === 'codex').map((o) => o.label);

// The owner, 2026-11-22: the third AI is called by its app's name; Gemini is only the name of some of its models (R581).
check('models: the third AI is named Antigravity, never Gemini', () => {
  equal(vendorName('gemini'), 'Antigravity');
});

check('models: Antigravity shows only the account models and their supported efforts', () => {
  const listed = [
    { id: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)', isDefault: false },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)', isDefault: true },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)', isDefault: false },
    { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)', isDefault: false },
  ];
  const options = modelOptions(['gemini'], [], listed);
  deepEqual(options.map((o) => o.label), [t('model.autoChoose'), 'Gemini 4 Neon', 'Orchestrator (Neon)', 'Claude Opus 5.5']);
  deepEqual(availableChoice(options, { vendor: 'gemini', model: 'gemini-4-neon', effort: 'high' }), {
    vendor: 'gemini', model: 'gemini-4-neon', effort: 'medium',
  });
  const opus = options.find((o) => o.choice.model === 'claude-opus-5-5')!;
  deepEqual(opus.efforts, ['low']);
  deepEqual(opus.choice, { vendor: 'gemini', model: 'claude-opus-5-5', effort: 'low' });
  deepEqual(modelOptions(['codex'], [], listed).map((o) => o.choice.vendor), ['auto']);
});

check('models: every GPT model is listed by its own name, with no generic ChatGPT entry', () => {
  const models = [
    { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', isDefault: true },
    { id: 'gpt-6-luna', label: 'GPT-6-Luna', isDefault: false },
  ];
  deepEqual(gpt(models), ['GPT-6.1 Sol', 'GPT-6 Luna']);
  ok(modelOptions(['codex'], models).every((o) => o.choice.vendor === 'auto' || o.choice.model));
});

check('models: before the account lists its models, Auto stands in for them', () => {
  deepEqual(gpt([]), []);
  deepEqual(modelOptions(['codex'], []).map((o) => o.choice.vendor), ['auto']);
});

check('models: current models include Auto profiles and the account default, leaving older ids folded', () => {
  noteProfiles(measured('gpt-6.1-sol', 'gpt-6-luna', 'gpt-6.2-astra'));
  const options = modelOptions(['claude', 'codex'], [
    { id: 'gpt-5', label: 'GPT-5', isDefault: false },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', isDefault: false },
    { id: 'gpt-6-luna', label: 'GPT-6 Luna', isDefault: false },
    { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra', isDefault: false },
    { id: 'account-model', label: 'Account model', isDefault: true },
  ]);
  deepEqual(options.filter((option) => option.current).map((option) => option.choice.model), ['fable', 'opus', 'sonnet', 'haiku', 'gpt-6.1-sol', 'gpt-6-luna', 'gpt-6.2-astra', 'account-model']);
  equal(options.find((option) => option.choice.model === 'gpt-5')?.current, false);
  noteProfiles();
});

const measured = (...ids: string[]): ModelProfile[] => ids.map((model) => ({ vendor: 'codex', model, effort: 'medium', iq: 1, agent: 1, secs: 1, cost: 1 }));

// A model that arrives tomorrow must not be filed under "Older models" until the next release, nor a superseded one stay up.
check('models: only a model the account lists a newer one of is older, so a brand-new one is current', () => {
  const listed = ['gpt-6.3-sol', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-astra', 'gpt-6.10-terra', 'gpt-6.9-terra']
    .map((id) => ({ id, label: id, isDefault: false }));
  const older = () => modelOptions(['codex'], listed).filter((o) => o.current === false).map((o) => o.choice.model);
  try {
    deepEqual(older(), [], 'before the scores arrive nothing is folded');
    noteProfiles(measured('gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-sol'));
    // Auto can still pick 6.1-sol and 6.2-astra; 6.3-sol has no score yet.
    deepEqual(older(), ['gpt-6-sol', 'gpt-6-astra', 'gpt-6.9-terra']);
  } finally { noteProfiles(); }
});

check('models: a reply is signed with the name the account lists, not one made from its id', () => {
  noteAntigravity([
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', isDefault: false },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)', isDefault: true },
    { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)', isDefault: false },
  ]);
  try {
    equal(prettyModel('gemini-pro-orchestrator'), 'Orchestrator (Carbon)');
    equal(prettyModel('gemini-4-neon'), 'Gemini 4 Neon');
    equal(prettyModel('gemini-4-neon-medium'), 'Gemini 4 Neon', 'without the effort suffix');
    // The same id signs Claude Code's replies, which keep their own name.
    equal(prettyModel('claude-opus-5-5'), 'Opus 5.5');
    equal(prettyModel('gemini-pro-orchestrator-neon'), 'Orchestrator (Neon)', 'an old conversation keeps its name');
  } finally { noteAntigravity(); }
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

check('models: grouped menu folds older models, searches partial names, and keeps model and effort in one chip', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:16px;top:12px;width:min(720px,calc(100vw - 32px))';
  root.dataset.motion = 'none';
  document.body.append(root);
  noteProfiles(measured('gpt-6.1-sol'));
  const options = modelOptions(['claude', 'codex'], [
    { id: 'gpt-5', label: 'GPT-5', isDefault: false },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', isDefault: true },
    ...Array.from({ length: 5 }, (_, index) => ({ id: `older-${index}`, label: `Older ${index}`, isDefault: false })),
  ]);
  noteProfiles();
  const [choice, setChoice] = createSignal<Choice>({ vendor: 'auto' });
  const [locked, setLocked] = createSignal(false);
  const dispose = render(() => createComponent(ModelMenu, { options, get choice() { return choice(); }, get disabled() { return locked(); }, onChoice: setChoice }), root);
  const chip = () => root.querySelector<HTMLButtonElement>('.model-chip')!;
  const menu = () => root.querySelector<HTMLDivElement>('.model-menu')!;
  const button = (label: string) => [...menu().querySelectorAll<HTMLButtonElement>('.model-option')].find((item) => item.textContent === label)!;
  try {
    equal(root.querySelectorAll('.chip').length, 1);
    chip().click(); await settle();
    ok(menu().matches(':popover-open'), 'the menu uses the top layer');
    equal(menu().dataset.direction, 'down', 'opens down when there is room');
    ok(menu().getBoundingClientRect().top >= chip().getBoundingClientRect().bottom);
    ok(menu().getBoundingClientRect().right <= innerWidth, 'fits a narrow window');
    equal(menu().querySelector('.model-option')?.textContent, t('model.autoChoose'));
    deepEqual([...menu().querySelectorAll('.model-group')].map((item) => item.textContent), ['Claude', 'Codex']);
    ok(menu().querySelector('.model-group .mk.claude'));
    ok(menu().querySelector('.model-group .mk.codex'));
    const older = menu().querySelector('details')!;
    equal(older.open, false);
    ok(!button('GPT-5').checkVisibility(), 'older entries are initially folded');
    menu().dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    equal(document.activeElement, older.querySelector('summary'), 'keyboard navigation skips folded models');
    equal(menu().querySelector('section[aria-label="Codex"] .model-option')?.textContent, 'GPT-6.1 Sol', 'current comes before older models even if the account listed it last');
    older.querySelector('summary')!.click(); await settle();
    ok(button('GPT-5').checkVisibility());
    const search = menu().querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'Pt-5'; search.dispatchEvent(new Event('input', { bubbles: true }));
    equal(menu().querySelectorAll('section .model-option').length, 1);
    button('GPT-5').click(); await settle();
    deepEqual(choice(), { vendor: 'codex', model: 'gpt-5', effort: 'medium' });
    equal(root.querySelectorAll('.chip').length, 1);
    ok(chip().textContent?.includes(t('effort.medium')));
    equal(document.activeElement, chip());
    chip().click(); await settle();
    ok(menu().querySelector('details')?.open, 'reopening reveals the selected older model');
    const effort = [...menu().querySelectorAll<HTMLButtonElement>('.model-efforts button')].find((item) => item.textContent === t('effort.high'))!;
    effort.click(); equal(choice().effort, 'high');
    ok(chip().textContent?.includes(t('effort.high')));
    button('GPT-5').click(); await settle();
    equal(choice().effort, 'high', 'picking the same model preserves effort');
    chip().click(); await settle();
    button('Claude Sonnet').click(); await settle();
    equal(choice().effort, 'medium', 'a different model resets effort');
    chip().click(); await settle();
    button(t('model.autoChoose')).click(); await settle();
    deepEqual(choice(), { vendor: 'auto' });
    ok(!chip().textContent?.includes(t('effort.medium')), 'Auto has no manual effort');
    chip().click(); await settle();
    const input = menu().querySelector<HTMLInputElement>('input')!;
    input.value = 'missing'; input.dispatchEvent(new Event('input', { bubbles: true }));
    equal(menu().querySelector('[role="status"]')?.textContent, t('model.noMatches'));
    menu().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    equal(chip().getAttribute('aria-expanded'), 'false');
    equal(document.activeElement, chip());
    chip().click(); await settle(); setLocked(true);
    equal(chip().disabled, true); equal(root.querySelector('.model-menu'), null);
  } finally { dispose(); root.remove(); }
});

// The owner, 2026-12-05: he picked Opus while a reply ran on Fable and nothing said the change waits for the next reply.
check('models: a choice made while a reply runs says it applies from the next reply, until a reply runs on it', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  type Running = { vendor?: 'claude'; model?: string; effort?: string; reason?: string } | undefined;
  const [choice, setChoice] = createSignal<Choice>({ vendor: 'claude', model: 'fable', effort: 'high' });
  const [running, setRunning] = createSignal<Running>({ vendor: 'claude', model: 'claude-fable-5-2', effort: 'high', reason: 'reason.chosen' });
  const conversation = { vendors: ['claude' as const], openAccounts: () => {}, get running() { return running(); } };
  const dispose = render(() => createComponent(ModelMenu, { options: modelOptions(['claude'], []), get choice() { return choice(); }, conversation, onChoice: setChoice }), root);
  const line = () => root.querySelector('.model-next')?.textContent;
  try {
    equal(line(), undefined, 'the reply runs on the chosen model');
    setChoice({ vendor: 'claude', model: 'opus', effort: 'high' });
    equal(line(), t('model.nextReply'), 'another model waits for the next reply');
    setChoice({ vendor: 'auto' });
    equal(line(), t('model.nextReply'), 'Auto too, while a hand-picked reply runs');
    setRunning({ vendor: 'claude', model: 'claude-opus-5-5[1m]', effort: 'medium', reason: 'reason.autoConducting' });
    equal(line(), undefined, 'the next reply runs on what Auto picked');
    setChoice({ vendor: 'claude', model: 'opus', effort: 'high' });
    equal(line(), t('model.nextReply'), 'another effort waits too');
    setRunning(undefined);
    equal(line(), undefined, 'nothing runs, nothing waits');
  } finally { dispose(); root.remove(); }
});

check('models: a small menu has no search, supports keyboard navigation and dismisses without changing choice', async () => {
  const root = document.createElement('div');
  root.style.cssText = 'position:fixed;left:16px;bottom:12px';
  document.body.append(root);
  let picks = 0;
  const dispose = render(() => createComponent(ModelMenu, { options: modelOptions(['claude']), choice: { vendor: 'auto' }, onChoice: () => { picks++; } }), root);
  const chip = root.querySelector<HTMLButtonElement>('.model-chip')!;
  try {
    chip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); await settle();
    const menu = root.querySelector<HTMLDivElement>('.model-menu')!;
    equal(menu.dataset.direction, 'up', 'opens above a bottom composer');
    equal(menu.querySelector('input'), null);
    const rows = menu.querySelectorAll('button');
    equal(document.activeElement, rows[0]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })); equal(document.activeElement, rows[1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true })); equal(document.activeElement, rows[rows.length - 1]);
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })); equal(document.activeElement, rows[0]);
    menu.hidePopover(); await settle();
    equal(chip.getAttribute('aria-expanded'), 'false'); equal(picks, 0);
  } finally { dispose(); root.remove(); }
});

// The person must see which model runs and why to pick it (owner, 2026-12-22): the exact version, what it is for, and its scores.
check('models: every row names its exact version, says what it is for and shows its scores', async () => {
  const p = (model: string, effort: Effort, iq: number, secs: number, cost: number): ModelProfile => ({ vendor: 'claude', model, effort, iq, agent: iq, secs, cost });
  noteProfiles([p('claude-fable-5-2', 'medium', 54, 509, 4.6), p('claude-opus-5-6', 'high', 61, 630, 2.1), p('claude-opus-5-6', 'medium', 59, 515, 1.5),
    p('claude-sonnet-5-6', 'medium', 49, 530, 0.73), p('claude-haiku-5-5', 'medium', 22, 306, 0.46)]);
  const root = document.createElement('div');
  document.body.append(root);
  // As the message box of a conversation: its foot, at the width that wraps the longest line of a model.
  root.className = 'composer';
  root.style.cssText = 'position: fixed; left: 0; bottom: 0; width: 760px';
  const [choice, setChoice] = createSignal<Choice>({ vendor: 'claude', model: 'opus', effort: 'medium' });
  const conversation = { id: 'c', vendors: ['claude' as const, 'codex' as const], openAccounts: () => {} };
  const options = modelOptions(['claude']);
  const dispose = render(() => createComponent(ModelMenu, { options, get choice() { return choice(); }, conversation, onChoice: setChoice }), root);
  try {
    deepEqual(options.slice(1).map((o) => o.version), ['5.2', '5.6', '5.6', '5.5']);
    deepEqual(options.slice(1).map((o) => modelRole(o, options)),
      [t('model.role.outdone', { model: 'Claude Opus 5.6' }), t('model.role.best'), t('model.role.everyday'), t('model.role.light')]);
    equal(modelRole(options[3]!, options.filter((o) => !/fable|haiku/.test(o.choice.model ?? ''))), t('model.role.near'), 'cheapest but close to the best is not only for simple tasks');
    root.querySelector<HTMLButtonElement>('.model-chip')!.click();
    await new Promise((resolve) => setTimeout(resolve, 30));
    root.querySelector<HTMLButtonElement>('.model-group.codex')!.click();
    equal(root.querySelector('.model-empty')?.textContent, t('model.noneYet', { name: 'Codex' }), 'an AI whose list has not come is not a failed search');
    root.querySelector<HTMLButtonElement>('.model-group.claude')!.click();
    const rows = () => [...root.querySelectorAll<HTMLElement>('.model-content .model-option')];
    equal(rows().length, 4);
    const menu = root.querySelector<HTMLElement>('.model-menu')!;
    deepEqual([menu.scrollTop, menu.scrollHeight - menu.clientHeight], [0, 0], 'four models fit whole: the search and Auto are not cut off');
    deepEqual(rows().map((row) => /Fable|Opus|Sonnet|Haiku/.exec(row.textContent!)![0]), ['Opus', 'Fable', 'Sonnet', 'Haiku'], 'the smartest comes first');
    ok(rows()[0]!.textContent!.startsWith('Claude Opus 5.6'));
    const iq = () => rows()[0]!.querySelector('.model-bars b')!.textContent;
    equal(iq(), '59');
    ok(rows().every((row) => row.querySelectorAll('.model-bars > span').length === 3 && row.getAttribute('aria-description')));
    setChoice({ vendor: 'claude', model: 'opus', effort: 'high' });
    equal(iq(), '61', 'the chosen model is scored at its own effort');
    const fuller = bars(scoreOf(options[4]!)!);
    ok(fuller.speed > bars(scoreOf(options[1]!)!).speed && fuller.saving > bars(scoreOf(options[1]!)!).saving, 'the quick and cheap one has the fuller bars');
    equal(scoreOf({ label: 'New', choice: { vendor: 'claude', model: 'new' } }), undefined, 'an unmeasured model shows no invented score');
  } finally { dispose(); root.remove(); noteProfiles(); }
});

check('models: an AI missing from the list says what is known of it, never a program that is not there before it was looked for', async () => {
  const root = document.createElement('div');
  document.body.append(root);
  const [accounts, setAccounts] = createSignal<ComposerAccounts>({});
  const [vendors, setVendors] = createSignal<Vendor[]>(['claude']);
  const conversation = { get vendors() { return vendors(); }, get accounts() { return accounts(); }, openAccounts: () => {} };
  const dispose = render(() => createComponent(ModelMenu, { options: modelOptions(['claude']), choice: { vendor: 'claude' }, conversation, onChoice: () => {} }), root);
  try {
    root.querySelector<HTMLButtonElement>('.model-chip')!.click();
    const said = (vendor: string) => root.querySelector(`.model-group.${vendor} small`)?.textContent;
    deepEqual([said('claude'), said('gemini')], [undefined, t('setup.checking')]);
    setAccounts({ claude: 'signedIn', codex: 'notInstalled', gemini: 'signedOut' });
    deepEqual([said('claude'), said('codex'), said('gemini')], [undefined, t('model.notInstalled'), t('setup.signedOut')]);
    setAccounts({ claude: 'signedIn', gemini: 'unknown' });
    equal(said('gemini'), t('setup.noAnswer'), 'a program that did not answer in time is not signed out');
    setAccounts({ claude: 'signedOut', gemini: 'signedIn' });
    setVendors(['claude', 'gemini']);
    deepEqual([said('claude'), said('gemini')], [t('setup.signedOut'), undefined]);
  } finally { dispose(); root.remove(); }
});
